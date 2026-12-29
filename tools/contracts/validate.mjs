#!/usr/bin/env node
/**
 * Validates the contracts: OpenAPI document, catalogue, read views, SPEC.md tables, core seed, scenarios and
 * expected outcomes. Prints one line per check and every problem found. Exit code 1 when a check fails.
 *
 * Usage (once: npm ci --prefix tools/contracts)
 *   node tools/contracts/validate.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Validator } from "@seriousme/openapi-schema-validator";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { APPROVAL_NOTES, buildDocument, isCurrent, loadSources, parseFieldType, render, ROOT } from "./build-openapi.mjs";

const CONTRACTS = join(ROOT, "contracts");
const SHAPE_ERRORS = new Set(["VALIDATION_FAILED", "AMOUNT_INVALID", "AMOUNT_SCALE", "FORBIDDEN", "IDEMPOTENCY_KEY_REQUIRED", "IDEMPOTENCY_KEY_REUSED"]);
/** View columns that stay inside the server. */
const INTERNAL_COLUMNS = new Set(["V_USER.user_status", "V_JOURNAL.journal_no", "V_JOURNAL_LINE.journal_no", "V_GL_MOVEMENT.*", "V_REQUEST.*", "V_LOAN_INSTALMENT.account_no", "V_BATCH_STEP.run_id", "V_RECON_CHECK.recon_id"]);
const VIEW_TYPES = {
  text: ["string"], date: ["BusinessDate"], timestamp: ["Timestamp"], money: ["Money"], accrual: ["Accrual"], rate: ["Rate"], int: ["integer"], bigint: ["integer"],
};

// Helpers

/** Exact decimal arithmetic on text amounts, in hundredths. */
const cents = (text) => {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  if (!match) throw new Error(`Not a two-decimal amount: ${text}`);
  return BigInt(match[2] + match[3]) * (match[1] ? -1n : 1n);
};
const add = (map, key, value) => map.set(key, (map.get(key) ?? 0n) + value);
const duplicates = (values) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
const missing = (values, known) => values.filter((value) => !known.has(value));
const difference = (left, right) => [...left].filter((value) => !right.has(value));
const camel = (text) => text.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
const snake = (text) => text.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
/** Value rules of PARAMETER_UPDATE in SPEC.md section 5. */
const PARAMETER_VALUES = {
  RATE: (value) => /^\d+(\.\d{1,6})?$/.test(value) && Number(value) <= 100,
  INTEGER: (value, { min, max }) => /^\d{1,9}$/.test(value) && min <= Number(value) && Number(value) <= max,
  MONEY_IDR: (value) => /^\d{1,12}(\.0+)?$/.test(value),
};
const fitsParameter = (parameter, value) => PARAMETER_VALUES[parameter.type]?.(value, parameter) ?? false;
const explain = (errors) => errors.map((error) => `${error.instancePath || "/"} ${error.message}${error.params?.additionalProperty ? ` (${error.params.additionalProperty})` : ""}`);

function* walk(node, path = "") {
  if (node === null || typeof node !== "object") return;
  yield [path, node];
  for (const [key, value] of Object.entries(node)) yield* walk(value, `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`);
}

const pointer = (document, target) =>
  target.slice(2).split("/").reduce((node, part) => node?.[decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~")], document);

function* operationsOf(document) {
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of ["get", "post", "put", "patch", "delete"]) if (item[method]) yield { path, method, item, operation: item[method] };
  }
}

const fieldPermissions = (operation) => Object.values(operation["x-permission-fields"] ?? {}).map((entry) => entry.permission);

/** Compiles component schemas on demand. Unknown keywords fail, apart from the documented extensions. */
export function schemaCompiler(document) {
  const ajv = new Ajv({ strict: true, strictTypes: false, strictRequired: false, allErrors: true });
  addFormats(ajv);
  ajv.addVocabulary(["x-view", "x-columns", "x-derived", "discriminator", "components"]);
  ajv.addFormat("int32", true);
  ajv.addFormat("int64", true);
  ajv.addFormat("password", true);
  ajv.addSchema({ $id: "contract", components: { schemas: document.components.schemas } });
  const rebase = (schema) => JSON.parse(JSON.stringify(schema).replaceAll('"$ref":"#/', '"$ref":"contract#/'));
  const compile = (schema) => {
    const check = ajv.compile(rebase(schema));
    return (value) => (check(value) ? [] : explain(check.errors));
  };
  return { compile, component: (name) => compile({ $ref: `#/components/schemas/${name}` }) };
}

// OpenAPI

export async function checkOpenApiDocument({ text }) {
  const { valid, errors } = await new Validator().validate(text);
  if (valid) return [];
  return typeof errors === "string" ? [errors] : explain(errors);
}

export function checkOpenApiConsistency({ document, catalogue }) {
  const problems = [];
  const permissions = new Set(catalogue.roles.roles.flatMap((role) => role.permissions));
  const used = new Set(Object.keys(document.components.securitySchemes).map((name) => `#/components/securitySchemes/${name}`));
  for (const [path, node] of walk(document)) {
    const targets = typeof node.$ref === "string" ? [node.$ref] : path.endsWith("/discriminator") ? Object.values(node.mapping) : [];
    for (const target of targets) {
      used.add(target);
      if (pointer(document, target) === undefined) problems.push(`${path} points to the missing ${target}`);
    }
  }
  for (const [kind, entries] of Object.entries(document.components)) {
    for (const name of Object.keys(entries)) if (!used.has(`#/components/${kind}/${name}`)) problems.push(`components/${kind}/${name} is not used`);
  }

  const all = [...operationsOf(document)];
  const tags = new Set(document.tags.map((tag) => tag.name));
  for (const id of duplicates(all.map(({ operation }) => operation.operationId))) problems.push(`operationId ${id} is not unique`);
  for (const { path, method, item, operation } of all) {
    const where = `${method.toUpperCase()} ${path}`;
    const permission = operation["x-permission"];
    const open = permission === "public";
    if (!open && permission !== "authenticated" && !permissions.has(permission)) problems.push(`${where} needs the unknown permission ${permission}`);
    if (open !== (operation.security?.length === 0)) problems.push(`${where} mixes public access and bearer security`);
    const others = [...(operation["x-permission-alternatives"] ?? []), operation["x-permission-own"], ...fieldPermissions(operation)].filter(Boolean);
    for (const other of missing(others, permissions)) problems.push(`${where} names the unknown permission ${other}`);
    for (const tag of missing(operation.tags, tags)) problems.push(`${where} uses the undeclared tag ${tag}`);
    const declared = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((entry) => (entry.$ref ? pointer(document, entry.$ref) : entry)).filter((entry) => entry?.in === "path").map((entry) => entry.name);
    const expected = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    if (declared.sort().join() !== expected.sort().join()) problems.push(`${where} declares path parameters [${declared}] instead of [${expected}]`);
  }
  return problems;
}

export function checkOpenApiSchemas({ document }) {
  const problems = [];
  const schemas = schemaCompiler(document);
  for (const name of Object.keys(document.components.schemas)) {
    try {
      schemas.component(name);
    } catch (error) {
      problems.push(`Schema ${name}: ${error.message}`);
    }
  }
  if (problems.length) return problems;
  for (const [path, node] of walk(document)) {
    const samples = [...("example" in node && node.schema ? [node.example] : []), ...(Array.isArray(node.examples) ? node.examples : [])];
    for (const sample of samples) for (const problem of schemas.compile(node.schema ?? node)(sample)) problems.push(`Example at ${path}: ${problem}`);
  }
  return problems;
}

export function checkReadViews({ document, readViews }) {
  const problems = [];
  const covered = new Set();
  const typeNames = (schema) => (schema.oneOf ?? [schema]).flatMap((part) => (part.$ref ? [part.$ref.split("/").pop()] : [part.type].flat()));
  const baseType = (name) => document.components.schemas[name]?.type ?? name;
  for (const [path, node] of walk(document.components.schemas)) {
    const view = node["x-view"];
    if (!view) continue;
    const columns = new Map(readViews.views[view]?.map((column) => [column.name, column]));
    if (!columns.size) problems.push(`${path} names the unknown view ${view}`);
    const { "x-columns": renamed = {}, "x-derived": derived = [], properties } = node;
    for (const name of missing([...Object.keys(renamed), ...derived], new Set(Object.keys(properties)))) problems.push(`${path} maps the unknown property ${name}`);
    for (const [name, schema] of Object.entries(properties)) {
      const column = columns.get(renamed[name] ?? snake(name));
      if (column) covered.add(`${view}.${column.name}`);
      if (derived.includes(name)) continue;
      if (!column) {
        problems.push(`${path}/${name} has no column in ${view}`);
        continue;
      }
      const types = typeNames(schema);
      const value = types.find((type) => type !== "null");
      const flag = column.values?.join() === "Y,N";
      if (flag && value !== "boolean") problems.push(`${path}/${name} is ${value} but ${view}.${column.name} is a flag`);
      else if (!flag && !VIEW_TYPES[column.type].includes(value) && !(column.type === "text" && baseType(value) === "string" && !["Money", "Accrual", "Rate", "BusinessDate", "Timestamp"].includes(value))) {
        problems.push(`${path}/${name} is ${value} but ${view}.${column.name} is ${column.type}`);
      }
      if (types.includes("null") !== column.nullable) problems.push(`${path}/${name} and ${view}.${column.name} differ in nullability`);
    }
  }
  for (const [view, columns] of Object.entries(readViews.views)) {
    if (INTERNAL_COLUMNS.has(`${view}.*`)) continue;
    for (const { name } of columns) if (!covered.has(`${view}.${name}`) && !INTERNAL_COLUMNS.has(`${view}.${name}`)) problems.push(`${view}.${name} is not part of any response (${camel(name)})`);
  }
  return problems;
}

// Catalogue

export function checkCatalogueShapes({ document, catalogue }) {
  const { limits } = catalogue;
  const { fees, ...limitSet } = limits;
  const sets = {
    branches: catalogue.branches, currencies: catalogue.currencies, products: catalogue.products, limits: limitSet, fees: { fees }, calendar: catalogue.calendar,
    parameters: catalogue.parameters, roles: catalogue.roles, operations: catalogue.operations, errors: catalogue.errors, "txn-codes": catalogue["txn-codes"],
  };
  const schemas = schemaCompiler(document);
  const { mapping } = document.components.schemas.ParameterSet.discriminator;
  const names = document.components.schemas.ParameterSetName.enum;
  const problems = difference(new Set(names), new Set(Object.keys(sets))).map((name) => `Set ${name} has no catalogue source`);
  for (const [name, content] of Object.entries(sets)) {
    if (!mapping[name]) problems.push(`Set ${name} has no schema`);
    else problems.push(...schemas.component(mapping[name].split("/").pop())({ set: name, ...content }).map((problem) => `${name}: ${problem}`));
  }
  return problems;
}

export function checkCatalogueReferences({ document, catalogue }) {
  const problems = [];
  const { operations, approverRoles } = catalogue.operations;
  const roles = new Map(catalogue.roles.roles.map((role) => [role.code, role]));
  const setOf = (list, key = "code") => new Set(list.map((entry) => entry[key]));
  const txnCodes = setOf(catalogue["txn-codes"].txnCodes);
  const currencies = setOf(catalogue.currencies.currencies);
  const channels = setOf(catalogue.channels.channels);
  const adapterChannels = setOf(catalogue.channels.channels.filter((channel) => !channel.branchCounter && channel.code !== "BATCH"));
  const permissionsOf = (service) => new Set(catalogue.roles.roles.filter((role) => Boolean(role.service) === service).flatMap((role) => role.permissions));
  const [staffPermissions, servicePermissions] = [permissionsOf(false), permissionsOf(true)];
  const codes = setOf(operations);
  const gl = new Map(catalogue["gl-accounts"].accounts.map((account) => [account.code, account]));
  const granted = new Set([...roles.values()].flatMap((role) => role.permissions));

  const unique = [
    ["operation code", operations.map((entry) => entry.code)], ["operation path", operations.map((entry) => entry.path)], ["RPG name", operations.map((entry) => entry.rpg)],
    ["error code", catalogue.errors.errors.map((entry) => entry.code)], ["error symbol", catalogue.errors.errors.map((entry) => entry.symbol)],
    ["transaction code", catalogue["txn-codes"].txnCodes.map((entry) => entry.code)], ["GL code", catalogue["gl-accounts"].accounts.map((entry) => entry.code)],
    ["role", [...catalogue.roles.roles.map((entry) => entry.code)]], ["product", catalogue.products.products.map((entry) => entry.code)],
    ["branch", catalogue.branches.branches.map((entry) => entry.code)], ["parameter", catalogue.parameters.parameters.map((entry) => entry.key)], ["holiday", catalogue.calendar.holidays.map((entry) => entry.date)],
  ];
  for (const [label, values] of unique) for (const value of duplicates(values)) problems.push(`Duplicate ${label} ${value}`);

  const policies = Object.keys(APPROVAL_NOTES);
  const policyLists = [
    ["The conventions of operations.json", [...catalogue.operations.conventions.approval.matchAll(/\b([A-Z_]+) = /g)].map((match) => match[1]), policies],
    ["OperationSet", document.components.schemas.OperationSet.properties.operations.items.properties.approval.enum, policies],
    ["Approval.policyReason", document.components.schemas.Approval.properties.policyReason.enum, policies.filter((policy) => policy !== "NEVER")],
  ];
  for (const [label, found, expected] of policyLists) if ([...found].sort().join() !== [...expected].sort().join()) problems.push(`${label} lists the approval policies ${found.join(", ")} instead of ${expected.join(", ")}`);

  for (const operation of operations) {
    if (!policies.includes(operation.approval)) problems.push(`${operation.code}: unknown approval policy ${operation.approval}`);
    if (!granted.has(operation.permission)) problems.push(`${operation.code}: no role has ${operation.permission}`);
    for (const code of missing(operation.txnCodes, txnCodes)) problems.push(`${operation.code}: unknown transaction code ${code}`);
    for (const [name, type] of Object.entries(operation.payload)) {
      try {
        parseFieldType(type);
      } catch (error) {
        problems.push(`${operation.code}.${name}: ${error.message}`);
      }
    }
    if (operation.serviceChannels) {
      if (!servicePermissions.has(operation.permission)) problems.push(`${operation.code}: serviceChannels, but the service role lacks ${operation.permission}`);
      for (const channel of missing(operation.serviceChannels, adapterChannels)) problems.push(`${operation.code}: ${channel} is no channel of the service identity`);
    }
    if (!operation.serviceChannels?.length && !staffPermissions.has(operation.permission)) problems.push(`${operation.code}: no staff role and no service channel can use it`);
    const approvers = approverRoles[operation.code];
    if ((operation.approval === "NEVER") === Boolean(approvers?.length)) problems.push(`${operation.code}: approverRoles do not fit the policy ${operation.approval}`);
    for (const role of approvers ?? []) if (!roles.get(role)?.permissions.includes("approval:decide")) problems.push(`${operation.code}: approver ${role} is unknown or lacks approval:decide`);
  }
  for (const code of missing(Object.keys(approverRoles), codes)) problems.push(`approverRoles names the unknown operation ${code}`);
  for (const parameter of catalogue.parameters.parameters) {
    const { key, type, value, min, max } = parameter;
    const bounds = [min, max].filter((bound) => bound !== undefined).length;
    if (bounds !== (type === "INTEGER" ? 2 : 0)) problems.push(`Parameter ${key}: min and max belong to every INTEGER and to no other type`);
    else if (!fitsParameter(parameter, value)) problems.push(`Parameter ${key}: value ${value} does not fit ${type}${bounds ? ` from ${min} to ${max}` : ""}`);
  }
  const produced = new Set(operations.flatMap((operation) => operation.txnCodes));
  for (const code of difference(txnCodes, produced)) if (code !== "OPN") problems.push(`No operation produces transaction code ${code}`);

  const wanted = new Set([...operationsOf(document)].flatMap(({ operation }) => [operation["x-permission"], ...(operation["x-permission-alternatives"] ?? []), operation["x-permission-own"], ...fieldPermissions(operation)]));
  for (const permission of difference(granted, wanted)) problems.push(`Permission ${permission} protects no endpoint`);

  for (const [currency, table] of Object.entries(catalogue.limits.roleAuthority)) {
    if (!currencies.has(currency)) problems.push(`roleAuthority names the unknown currency ${currency}`);
    for (const role of missing(Object.keys(table), new Set(roles.keys()))) problems.push(`roleAuthority names the unknown role ${role}`);
  }
  for (const role of missing(Object.keys(catalogue.limits.tillDifferenceAuthority), new Set(roles.keys()))) problems.push(`tillDifferenceAuthority names the unknown role ${role}`);
  for (const limit of catalogue.limits.channelLimits) {
    if (!channels.has(limit.channel) || !currencies.has(limit.currency) || (limit.operation !== "*" && !codes.has(limit.operation))) problems.push(`Channel limit with an unknown code: ${JSON.stringify(limit)}`);
    if (cents(limit.perTransaction) > cents(limit.daily)) problems.push(`Channel limit ${limit.channel} allows more per transaction than per day`);
  }
  for (const rail of catalogue.limits.rails) {
    if (!gl.get(rail.settlementGl)?.centralised) problems.push(`Rail ${rail.rail} needs a centralised settlement GL, not ${rail.settlementGl}`);
    if (cents(rail.minAmount) > cents(rail.maxAmount)) problems.push(`Rail ${rail.rail} has an empty amount range`);
  }
  for (const fee of catalogue.limits.fees) if (!codes.has(fee.code) && fee.code !== "PAYROLL_LINE") problems.push(`Fee for the unknown operation ${fee.code}`);
  for (const product of catalogue.products.products) {
    if (!gl.get(product.controlGl)?.control) problems.push(`${product.code}: ${product.controlGl} is not a control GL`);
    const tiers = (product.rateTiers ?? []).map((tier) => cents(tier.minBalance));
    if (tiers.some((value, index) => index > 0 && value <= tiers[index - 1])) problems.push(`${product.code}: rate tiers do not ascend`);
  }
  const controls = setOf(catalogue.products.products, "controlGl");
  for (const account of gl.values()) if (Boolean(account.control) !== controls.has(account.code)) problems.push(`GL ${account.code}: control flag and products disagree`);
  return problems;
}

/** Compares the tables and backticked symbols of SPEC.md with the catalogue and the code lists of the contract. */
export function checkSpecification({ document, catalogue, specification }) {
  const problems = [];
  const lists = document.components.schemas;
  const section = (title, level = "##") => specification.split(new RegExp(`^${level} ${title}.*$`, "m"))[1]?.split(/^##/m)[0] ?? "";
  const table = (text) => text.split("\n").filter((line) => line.startsWith("| ")).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim())).slice(2);
  const compare = (label, found, expected) => {
    for (const value of difference(new Set(found), new Set(expected))) problems.push(`SPEC.md ${label} ${value} is unknown to the contract`);
    for (const value of difference(new Set(expected), new Set(found))) problems.push(`${label} ${value} is missing in SPEC.md`);
  };
  const gl = new Set(catalogue["gl-accounts"].accounts.map((account) => account.code));

  const lines = table(section("Journal lines by transaction code", "###"));
  compare("transaction code", lines.map(([code]) => code), lists.TxnCode.enum.filter((code) => code !== "OPN"));
  for (const [code, text] of lines) for (const value of text.match(/\b[1-5]\d{3}\b/g) ?? []) if (!gl.has(value)) problems.push(`SPEC.md ${code} uses the unknown GL ${value}`);
  const batch = table(section("8\\. "));
  compare("batch kind", batch.map(([kind]) => kind), lists.BatchKind.enum);
  compare("batch step", batch.flatMap(([, steps]) => steps.split(", ")), lists.BatchStepName.enum);
  compare("reconciliation check", table(section("9\\. ")).map(([check]) => check), lists.CheckCode.enum);
  compare("risk rule", table(section("10\\. ")).map(([rule]) => rule), lists.RiskRule.enum);
  compare("exception type", [...lists.CheckCode.enum, ...[...specification.matchAll(/`([A-Z_]+)` exception/g)].map((match) => match[1])], lists.ExceptionType.enum);

  const symbols = new Set([...specification.matchAll(/`([A-Z][A-Z_]+)`/g)].map((match) => match[1]));
  const engineOnly = new Set(["FAULT_INJECTED", "INTERNAL_ERROR"]);
  for (const { symbol } of catalogue.errors.errors) if (!symbols.has(symbol) && !engineOnly.has(symbol)) problems.push(`SPEC.md never mentions the error ${symbol}`);
  for (const [, method, path] of specification.matchAll(/`(GET|POST) (\/api\/[^`?]*)/g)) if (!document.paths[path]?.[method.toLowerCase()]) problems.push(`SPEC.md names ${method} ${path}, which the contract lacks`);
  const operationNames = specification.split(/^## 5\..*$/m)[1]?.split(/^## 6/m)[0] ?? "";
  for (const code of lists.OperationCode.enum) if (!operationNames.includes(code) && !["APPROVE", "REJECT", "BATCH_RUN"].includes(code)) problems.push(`SPEC.md section 5 does not describe ${code}`);
  return problems;
}

// Seed

const isBusinessDay = (calendar, text) => {
  const day = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][new Date(`${text}T00:00:00Z`).getUTCDay()];
  return !calendar.weekend.includes(day) && !calendar.holidays.some((holiday) => holiday.date === text);
};

export function checkSeed({ document, catalogue, seed }) {
  const problems = [];
  const schemas = schemaCompiler(document);
  const by = (list, key) => new Map(list.map((entry) => [entry[key], entry]));
  const expect = (condition, message) => condition || problems.push(message);
  const shape = (label, entries, checks) => {
    const compiled = Object.entries(checks).map(([field, name]) => [field, schemas.component(name)]);
    for (const entry of entries) for (const [field, check] of compiled) for (const problem of check(entry[field])) problems.push(`${label(entry)}.${field}: ${problem}`);
  };
  const products = by(catalogue.products.products, "code");
  const branches = by(catalogue.branches.branches, "code");
  const roles = by(catalogue.roles.roles, "code");
  const gl = by(catalogue["gl-accounts"].accounts, "code");
  const scale = new Map(catalogue.currencies.currencies.map((currency) => [currency.code, currency.postingScale]));
  const customers = by(seed.customers, "cifNo");
  const accounts = by(seed.accounts, "accountNo");

  const lists = { users: "userId", customers: "cifNo", accounts: "accountNo", termDeposits: "accountNo", loans: "accountNo", virtualAccounts: "vaNo", billers: "billerCode", merchants: "merchantId", journals: "reference" };
  for (const [name, key] of Object.entries(lists)) for (const value of duplicates(seed[name].map((entry) => entry[key]))) problems.push(`Duplicate ${name} entry ${value}`);
  shape((entry) => `User ${entry.userId}`, seed.users, { userId: "UserId", role: "RoleCode" });
  shape((entry) => `Customer ${entry.cifNo}`, seed.customers, { cifNo: "CifNo", type: "CustomerType", riskRating: "RiskRating", status: "CustomerStatus", openedOn: "BusinessDate" });
  shape((entry) => `Account ${entry.accountNo}`, seed.accounts, { accountNo: "AccountNo", status: "AccountStatus", restriction: "Restriction", currency: "CurrencyCode", ledgerBalance: "Money", accruedInterest: "Accrual", accruedPosted: "Money" });
  shape((entry) => `Term deposit ${entry.accountNo}`, seed.termDeposits, { principal: "Money", rate: "Rate", maturityDate: "BusinessDate", instruction: "MaturityInstruction", status: "TermDepositStatus" });
  shape((entry) => `Loan ${entry.accountNo}`, seed.loans, { principal: "Money", rate: "Rate", penaltyRate: "Rate", payment: "Money", status: "LoanStatus" });
  shape((entry) => `Rate ${entry.currency} ${entry.rateDate}`, seed.fxRates, { currency: "CurrencyCode", rateDate: "BusinessDate", buy: "Rate", mid: "Rate", sell: "Rate" });
  shape((entry) => `Journal ${entry.reference}`, seed.journals, { reference: "JournalReference", txnCode: "TxnCode", channel: "ChannelCode", businessDate: "BusinessDate", postedAt: "Timestamp" });
  shape(() => "Seed", [seed], { businessDate: "BusinessDate", dayState: "DayState" });
  if (problems.length) return problems;

  for (const date of [seed.businessDate, seed.previousBusinessDate]) expect(isBusinessDay(catalogue.calendar, date), `${date} is not a business day`);
  for (const user of seed.users) expect(branches.has(user.branch) && (roles.get(user.role).scope === "BANK") === (user.branch === "000"), `User ${user.userId}: branch ${user.branch} does not fit ${user.role}`);
  for (const role of roles.keys()) expect(seed.users.some((user) => user.role === role), `No seeded user has the role ${role}`);
  for (const customer of seed.customers) expect(branches.has(customer.branch) && customer.cifNo.startsWith(customer.branch), `Customer ${customer.cifNo}: branch ${customer.branch}`);
  for (const account of seed.accounts) {
    const product = products.get(account.productCode);
    expect(customers.has(account.cifNo), `Account ${account.accountNo}: unknown customer ${account.cifNo}`);
    expect(product?.currencies.includes(account.currency), `Account ${account.accountNo}: ${account.productCode} does not support ${account.currency}`);
    expect(account.accountNo.startsWith(account.branch + product?.class), `Account ${account.accountNo}: number does not hold branch and product class`);
  }

  const ledger = new Map();
  const books = new Map();
  let number = 0;
  for (const journal of seed.journals) {
    const current = Number(journal.reference.slice(2));
    expect(number === 0 || current === number + 1, `Journal ${journal.reference} breaks the sequence`);
    number = current;
    expect(branches.has(journal.originBranch) && isBusinessDay(catalogue.calendar, journal.businessDate), `Journal ${journal.reference}: origin branch or date`);
    expect(journal.lines.length >= 2, `Journal ${journal.reference} has fewer than two lines`);
    const balance = new Map();
    for (const line of journal.lines) {
      const amount = cents(line.amount);
      const signed = line.drCr === "D" ? amount : -amount;
      const account = accounts.get(line.accountNo);
      const where = `Journal ${journal.reference} GL ${line.gl}`;
      expect(gl.has(line.gl) && branches.has(line.branch) && scale.has(line.currency), `${where}: unknown GL, branch or currency`);
      expect(amount > 0n && (scale.get(line.currency) > 0 || amount % 100n === 0n), `${where}: amount ${line.amount}`);
      expect(!gl.get(line.gl)?.centralised || line.branch === "000", `${where}: centralised GL outside branch 000`);
      expect(Boolean(gl.get(line.gl)?.control) === Boolean(line.accountNo), `${where}: control GL and account number belong together`);
      if (line.accountNo) {
        expect(account && account.branch === line.branch && account.currency === line.currency && products.get(account.productCode).controlGl === line.gl, `${where}: line does not match account ${line.accountNo}`);
        add(ledger, line.accountNo, gl.get(line.gl).class === "ASSET" ? signed : -signed);
      }
      add(balance, `${line.branch}/${line.currency}`, signed);
      add(books, `${line.branch}/${line.gl}/${line.currency}`, signed);
    }
    for (const [key, value] of balance) expect(value === 0n, `Journal ${journal.reference} is out of balance at ${key}`);
  }
  expect(seed.nextReferenceNumber === number + 1, `nextReferenceNumber is ${seed.nextReferenceNumber} instead of ${number + 1}`);

  const payable = new Map();
  for (const account of seed.accounts) {
    expect((ledger.get(account.accountNo) ?? 0n) === cents(account.ledgerBalance), `Account ${account.accountNo}: ledger balance differs from its journals`);
    add(payable, `${account.branch}/2100/${account.currency}`, -cents(account.accruedPosted));
  }
  const tillCash = new Map();
  for (const till of seed.tills) {
    expect(seed.users.some((user) => user.userId === till.userId && user.branch === till.branch), `Till of ${till.userId}: unknown user or other branch`);
    if (till.status === "OPEN") add(tillCash, `${till.branch}/1020/${till.currency}`, cents(till.opening) + cents(till.cashIn) - cents(till.cashOut));
  }
  for (const [code, expected] of [["2100", payable], ["1020", tillCash]]) {
    for (const key of new Set([...expected.keys(), ...[...books.keys()].filter((entry) => entry.includes(`/${code}/`))])) {
      expect((books.get(key) ?? 0n) === (expected.get(key) ?? 0n), `GL ${key} differs from its sub-ledger`);
    }
  }
  const kindOf = (accountNo) => products.get(accounts.get(accountNo)?.productCode)?.kind;
  const transactional = (accountNo) => ["SAVINGS", "GIRO"].includes(kindOf(accountNo));
  for (const deposit of seed.termDeposits) {
    expect(kindOf(deposit.accountNo) === "TERM_DEPOSIT" && transactional(deposit.linkedAccountNo), `Term deposit ${deposit.accountNo}: account kinds`);
    expect(deposit.principal === accounts.get(deposit.accountNo)?.ledgerBalance && deposit.maturityDate > deposit.startDate, `Term deposit ${deposit.accountNo}: principal or dates`);
  }
  for (const loan of seed.loans) {
    expect(kindOf(loan.accountNo) === "LOAN" && transactional(loan.settlementAccountNo), `Loan ${loan.accountNo}: account kinds`);
    expect(loan.instalments.length === loan.termMonths && loan.instalments.every((entry, index) => entry.number === index + 1), `Loan ${loan.accountNo}: instalment numbers`);
    expect(loan.instalments.reduce((sum, entry) => sum + cents(entry.principal), 0n) === cents(loan.principal), `Loan ${loan.accountNo}: instalments do not add up to the principal`);
    expect(loan.instalments.slice(0, -1).every((entry) => cents(entry.principal) + cents(entry.interest) === cents(loan.payment)), `Loan ${loan.accountNo}: instalments differ from the payment`);
  }
  for (const entry of seed.virtualAccounts) expect(transactional(entry.accountNo), `Virtual account ${entry.vaNo}: target ${entry.accountNo}`);
  for (const rate of seed.fxRates) expect(Number(rate.buy) < Number(rate.mid) && Number(rate.mid) < Number(rate.sell), `Rate ${rate.currency} ${rate.rateDate}: buy, mid and sell do not ascend`);
  for (const [currency] of scale) if (currency !== "IDR") expect(seed.fxRates.some((rate) => rate.currency === currency && rate.rateDate <= seed.businessDate), `No rate for ${currency} on the business date`);
  return problems;
}

/**
 * Every branch that has accounts needs an active user for each permission a branch-scoped role brings to a command,
 * and for each approver role of an operation that can originate there. Bank-scoped approvers may sit in any branch.
 */
export function checkStaffing({ catalogue, seed }) {
  const problems = [];
  const { operations, approverRoles } = catalogue.operations;
  const roles = new Map(catalogue.roles.roles.map((role) => [role.code, role]));
  const active = seed.users.filter((user) => (user.status ?? "ACTIVE") === "ACTIVE");
  const branchPermissions = new Set([...roles.values()].filter((role) => role.scope === "BRANCH").flatMap((role) => role.permissions));
  // SPEC.md section 3: a branch-scoped maker gives the origin branch, any other maker takes it from the debited account.
  const originates = (operation) => branchPermissions.has(operation.permission) || "fromAccountNo" in operation.payload || operation.code === "ATM_WITHDRAWAL";
  for (const branch of [...new Set(seed.accounts.map((account) => account.branch))].sort()) {
    const staff = active.filter((user) => user.branch === branch);
    const held = new Set(staff.flatMap((user) => roles.get(user.role).permissions));
    for (const permission of new Set(operations.map((operation) => operation.permission))) {
      if (!branchPermissions.has(permission) || held.has(permission)) continue;
      problems.push(`Branch ${branch} has no active user with ${permission} (${operations.filter((operation) => operation.permission === permission).map((operation) => operation.code).join(", ")})`);
    }
    const wanted = new Map();
    for (const operation of operations.filter(originates)) for (const role of approverRoles[operation.code] ?? []) wanted.set(role, [...(wanted.get(role) ?? []), operation.code]);
    for (const [role, codes] of wanted) {
      const candidates = roles.get(role)?.scope === "BRANCH" ? staff : active;
      if (!candidates.some((user) => user.role === role)) problems.push(`Branch ${branch} has no active ${role} to approve ${codes.join(", ")}`);
    }
  }
  return problems;
}

/** Command examples name seeded records, so they can be sent to a fresh sandbox. Identifiers that only an earlier command creates, such as AP1, are not checked. */
export function checkCommandExamples({ document, catalogue, seed }) {
  const problems = [];
  const setOf = (list, key = "code") => new Set(list.map((entry) => entry[key]));
  const accounts = setOf(seed.accounts, "accountNo");
  const today = new Set([seed.businessDate]);
  const known = {
    accountNo: accounts, fromAccountNo: accounts, toAccountNo: accounts, payoutAccountNo: accounts, settlementAccountNo: accounts, loanAccountNo: accounts,
    cifNo: setOf(seed.customers, "cifNo"), vaNo: setOf(seed.virtualAccounts, "vaNo"), billerCode: setOf(seed.billers, "billerCode"), merchantId: setOf(seed.merchants, "merchantId"),
    tellerId: setOf(seed.users, "userId"), reference: setOf(seed.journals, "reference"), businessDate: today, rateDate: today,
    branch: setOf(catalogue.branches.branches), currency: setOf(catalogue.currencies.currencies), productCode: setOf(catalogue.products.products),
    gl: setOf(catalogue["gl-accounts"].accounts.filter((account) => account.manual)), key: setOf(catalogue.parameters.parameters, "key"),
  };
  for (const { operation } of operationsOf(document)) {
    const code = operation["x-operation"];
    if (!code) continue;
    const { example } = operation.requestBody.content["application/json"];
    for (const [path, node] of walk(example)) {
      for (const [name, value] of Object.entries(node)) {
        if (code === "EXTERNAL_TRANSFER" && name === "toAccountNo") continue;
        if (known[name] && !known[name].has(value)) problems.push(`Example of ${code}: ${path}/${name} ${value} is not in the core seed or catalogue`);
      }
    }
    const parameter = code === "PARAMETER_UPDATE" && catalogue.parameters.parameters.find((entry) => entry.key === example.key);
    if (parameter && !fitsParameter(parameter, example.value)) problems.push(`Example of ${code}: ${example.value} does not fit ${example.key}`);
  }
  return problems;
}

// Scenarios

export function checkScenarios({ document, catalogue, seed, scenarioSchema, scenarios }) {
  const problems = [];
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);
  const matches = ajv.compile(scenarioSchema);
  const schemas = schemaCompiler(document);
  const operations = new Map(catalogue.operations.operations.map((entry) => [entry.code, entry]));
  const commands = new Map([...operationsOf(document)].filter(({ operation }) => operation["x-operation"]).map(({ operation }) => [operation["x-operation"], operation]));
  const users = new Set(seed.users.map((user) => user.userId));
  const errors = new Set(document.components.schemas.ErrorSymbol.enum);
  const statuses = new Set(document.components.schemas.CommandStatus.enum);
  const resultFields = new Set(Object.keys(document.components.schemas.CommandDetail.properties));
  const branches = new Set(catalogue.branches.branches.map((entry) => entry.code));
  const gl = new Set(catalogue["gl-accounts"].accounts.map((entry) => entry.code));
  const requests = new Map();
  for (const [code, command] of commands) requests.set(code, schemas.compile(command.requestBody.content["application/json"].schema));

  for (const id of duplicates(scenarios.map(({ content }) => content.id))) problems.push(`Duplicate scenario id ${id}`);
  for (const { file, content } of scenarios) {
    if (!matches(content)) {
      problems.push(...explain(matches.errors).map((problem) => `${file}: ${problem}`));
      continue;
    }
    if (file !== `${content.id}.json`) problems.push(`${file}: file name and id ${content.id} differ`);
    for (const id of duplicates(content.steps.map((step) => step.id))) problems.push(`${file}: duplicate step ${id}`);
    const earlier = new Map();
    for (const step of content.steps) {
      const where = `${file} ${step.id}`;
      const symbols = [step.expect.error, ...Object.keys(step.expect.counts ?? {}).map((key) => key.split(":")[1]).filter((part) => part && part !== "replayed")].filter(Boolean);
      if (!users.has(step.actor)) problems.push(`${where}: unknown actor ${step.actor}`);
      if (!operations.has(step.operation)) problems.push(`${where}: unknown operation ${step.operation}`);
      for (const symbol of missing(symbols, errors)) problems.push(`${where}: unknown error ${symbol}`);
      for (const key of Object.keys(step.expect.counts ?? {})) if (!statuses.has(key.split(":")[0])) problems.push(`${where}: unknown status in ${key}`);
      if (step.expect.counts && !step.repeat) problems.push(`${where}: counts need repeat`);
      if (step.expect.error && !["REJECTED", "FAILED", undefined].includes(step.expect.status)) problems.push(`${where}: ${step.expect.status} cannot carry an error`);
      const payload = JSON.parse(JSON.stringify(step.payload), (_, value) => {
        if (typeof value !== "string") return value;
        return value.replace(/\$\{([^}]*)\}/g, (_match, expression) => {
          const [id, field, name] = expression.split(".");
          if (!earlier.has(id)) problems.push(`${where}: ${expression} does not name an earlier step`);
          if (!["reference", "approvalId"].includes(field) && !(field === "result" && resultFields.has(name))) problems.push(`${where}: ${expression} is not a result field`);
          return "PLACEHOLDER";
        });
      });
      earlier.set(step.id, step);
      if (requests.has(step.operation) && !symbols.some((symbol) => SHAPE_ERRORS.has(symbol))) problems.push(...requests.get(step.operation)(payload).map((problem) => `${where}: payload ${problem}`));
    }
    for (const key of Object.keys(content.anchors?.gl ?? {})) {
      const [branch, code, currency, ...rest] = key.split("/");
      if (rest.length || !branches.has(branch) || !gl.has(code) || !catalogue.currencies.currencies.some((entry) => entry.code === currency)) problems.push(`${file}: anchor ${key} is not branch/gl/currency`);
    }
    for (const value of [...Object.values(content.anchors?.ledger ?? {}), ...Object.values(content.anchors?.gl ?? {})]) if (!/^-?\d+\.\d{2}$/.test(value)) problems.push(`${file}: anchor value ${value} needs two decimals`);
  }
  return problems;
}

/** The operation of a step. A decision also has the operation of the request it decides on. */
function operationsOfStep(step, steps) {
  const request = /^\$\{([^.}]+)\.approvalId\}$/.exec(step.payload.approvalId ?? "");
  return [step.operation, steps.find(({ id }) => id === request?.[1])?.operation].filter(Boolean);
}

/** Without the permission for the operation no value of the request helps. With it, a refusal names the value that asked for more. */
function checkForbiddenField(outcome, permitted) {
  if (outcome.error !== "FORBIDDEN" || permitted === (outcome.field !== null)) return [];
  return [permitted ? "FORBIDDEN names no field, but the user has the permission for the operation" : `FORBIDDEN names ${outcome.field}, but the user lacks the permission for the operation`];
}

/** Compares error field and result names of one expected step with the catalogue and with x-result. */
function checkStepFields(step, outcome, steps, commands) {
  const problems = [];
  const operations = operationsOfStep(step, steps).map((code) => commands.get(code)).filter(Boolean);
  if (outcome.field) {
    const known = new Set(["requestKey", "channel", ...Object.keys(step.payload), ...operations.flatMap(({ payload }) => Object.keys(payload))]);
    if (!known.has(outcome.field.split(/[.[]/)[0])) problems.push(`field ${outcome.field} is not part of the request`);
    if (!outcome.error) problems.push(`field ${outcome.field} without an error`);
  }
  const returnsFields = ["POSTED", "COMPLETED"].includes(outcome.status) || (outcome.status === "FAILED" && step.operation === "BATCH_RUN");
  const named = returnsFields ? (step.operation === "REJECT" ? operations.slice(0, 1) : operations).flatMap(({ result }) => result) : [];
  const allowed = new Set([...named.map((name) => name.replace("?", "")), ...(outcome.status === "POSTED" ? ["riskFlags"] : [])]);
  for (const name of missing(outcome.result ?? [], allowed)) problems.push(`x-result does not name the result field ${name}`);
  for (const name of missing(named.filter((entry) => !entry.endsWith("?")), new Set(outcome.result))) problems.push(`the result field ${name} is missing`);
  return problems;
}

export function checkExpected({ document, catalogue, seed, stateSchema, scenarios, expected }) {
  const permissions = new Map(catalogue.operations.operations.map((entry) => [entry.code, entry.permission]));
  const granted = new Map(catalogue.roles.roles.map((role) => [role.code, role.permissions]));
  const roleOf = new Map(seed.users.map((user) => [user.userId, user.role]));
  const permitted = (step) => granted.get(roleOf.get(step.actor))?.includes(permissions.get(step.operation)) ?? false;
  const results = new Map([...operationsOf(document)].filter(({ operation }) => operation["x-operation"]).map(({ operation }) => [operation["x-operation"], operation["x-result"]]));
  const commands = new Map(catalogue.operations.operations.map((entry) => [entry.code, { payload: entry.payload, result: results.get(entry.code) ?? [] }]));
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);
  const matches = ajv.compile(stateSchema);
  const byId = new Map(scenarios.map(({ content }) => [content.id, content]));
  return expected.flatMap(({ file, content }) => {
    const problems = matches(content) ? [] : explain(matches.errors).map((problem) => `${file}: ${problem}`);
    const scenario = byId.get(content.scenario);
    if (!scenario) problems.push(`${file}: unknown scenario ${content.scenario}`);
    else if (scenario.steps.map((step) => step.id).join() !== content.steps?.map((step) => step.id).join()) problems.push(`${file}: steps differ from the scenario`);
    else for (const [index, step] of scenario.steps.entries()) if (!step.repeat) problems.push(...[...checkStepFields(step, content.steps[index], scenario.steps, commands), ...checkForbiddenField(content.steps[index], permitted(step))].map((problem) => `${file} ${step.id}: ${problem}`));
    if (content.engine?.provenance !== "ORACLE") problems.push(`${file}: expected outcomes come from the oracle, not ${content.engine?.provenance}`);
    return problems;
  });
}

// Command line

const readJson = (...path) => JSON.parse(readFileSync(join(CONTRACTS, ...path), "utf8"));
const readFolder = (...path) => {
  const folder = join(CONTRACTS, ...path);
  return existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".json")).sort().map((file) => ({ file, content: readJson(...path, file) })) : [];
};

export function loadContext() {
  const sources = loadSources();
  const document = buildDocument(sources);
  return {
    document,
    text: render(document),
    catalogue: sources.catalogue,
    readViews: readJson("read-views.json"),
    specification: readFileSync(join(CONTRACTS, "SPEC.md"), "utf8"),
    seed: readJson("fixtures", "seed-core.json"),
    scenarioSchema: sources.scenario,
    stateSchema: sources.normalisedState,
    scenarios: readFolder("fixtures", "scenarios"),
    expected: readFolder("fixtures", "expected"),
  };
}

export const CHECKS = [
  ["nexus400.yaml is current", ({ text }) => (isCurrent(text) ? [] : ["Run node tools/contracts/build-openapi.mjs"])],
  ["OpenAPI 3.1 document", checkOpenApiDocument],
  ["OpenAPI references, permissions and parameters", checkOpenApiConsistency],
  ["OpenAPI schemas and examples", checkOpenApiSchemas],
  ["Response schemas against read views", checkReadViews],
  ["Catalogue shapes", checkCatalogueShapes],
  ["Catalogue cross references", checkCatalogueReferences],
  ["SPEC.md tables and symbols", checkSpecification],
  ["Core seed", checkSeed],
  ["Staff of every branch with accounts", checkStaffing],
  ["Command examples against the core seed", checkCommandExamples],
  ["Scenarios", checkScenarios, ({ scenarios }) => scenarios.length],
  ["Expected outcomes", checkExpected, ({ expected }) => expected.length],
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const context = loadContext();
  let failed = 0;
  for (const [label, check, count] of CHECKS) {
    const problems = await check(context);
    const amount = count?.(context);
    const state = problems.length ? "FAIL" : amount === 0 ? "NONE" : "PASS";
    console.log(`${state}  ${label}${amount === undefined ? "" : ` (${amount} files)`}`);
    for (const problem of problems) console.log(`      ${problem}`);
    failed += problems.length > 0;
  }
  console.log(failed ? `${failed} of ${CHECKS.length} checks failed` : `${CHECKS.length} checks, no problem found`);
  process.exit(failed ? 1 : 0);
}
