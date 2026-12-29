/** Proves that each check reports a defect: every case breaks one thing in an otherwise valid context. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import { buildDocument, loadSources, parseFieldType, render } from "./build-openapi.mjs";
import {
  checkCatalogueReferences, checkCatalogueShapes, checkCommandExamples, checkExpected, checkOpenApiConsistency, checkOpenApiDocument, checkOpenApiSchemas, checkReadViews, checkScenarios, checkSeed, checkSpecification, checkStaffing, loadContext,
} from "./validate.mjs";

const context = loadContext();
const step = { id: "s1", actor: "TELLER01", channel: "TELLER", operation: "TRANSFER_INTERNAL", requestKey: "test-key-1", payload: { fromAccountNo: "001400000001", toAccountNo: "001400000002", amount: "250000.00" }, expect: { status: "POSTED" } };
const scenario = (changes = {}, extra = {}) => ({ file: "SC-900-test.json", content: { id: "SC-900-test", title: "Test", seed: "core", tags: [], steps: [{ ...step, ...changes }], ...extra } });
const command = (document, path) => document.paths[`/api/v1/commands/${path}`].post;
const operation = (c, code) => c.catalogue.operations.operations.find((entry) => entry.code === code);
const expectedStep = (c, id, accepts) => c.expected.find(({ file }) => file.startsWith(id)).content.steps.find(accepts);
const parameter = (c, key) => c.catalogue.parameters.parameters.find((entry) => entry.key === key);

const cases = [
  ["an invalid document", checkOpenApiDocument, (c) => { const document = parse(c.text); delete document.info.title; c.text = render(document); }, /info/],
  ["a dangling reference", checkOpenApiConsistency, (c) => { delete c.document.components.schemas.Hold; }, /missing #\/components\/schemas\/Hold/],
  ["an unused schema", checkOpenApiConsistency, (c) => { c.document.components.schemas.Idle = { type: "object" }; }, /schemas\/Idle is not used/],
  ["an unknown permission", checkOpenApiConsistency, (c) => { command(c.document, "approve")["x-permission"] = "approval:other"; }, /unknown permission approval:other/],
  ["an undeclared path parameter", checkOpenApiConsistency, (c) => { c.document.paths["/api/v1/batch/runs/{runId}"].get.parameters = []; }, /path parameters/],
  ["an example outside its schema", checkOpenApiSchemas, (c) => { command(c.document, "cash-deposit").requestBody.content["application/json"].example.amount = 5; }, /cash-deposit.*amount/],
  ["an unknown schema keyword", checkOpenApiSchemas, (c) => { c.document.components.schemas.Hold.propertys = {}; }, /Schema Hold.*propertys/],
  ["a nullability mismatch", checkReadViews, (c) => { c.document.components.schemas.Hold.properties.releasedBy = { $ref: "#/components/schemas/UserId" }; }, /releasedBy.*nullability/],
  ["a type mismatch", checkReadViews, (c) => { c.document.components.schemas.Hold.properties.amount = { type: "string" }; }, /Hold\/properties|Hold\/amount/],
  ["a flag shown as text", checkReadViews, (c) => { c.document.components.schemas.AuditRecord.properties.replayed = { type: "string" }; }, /AuditRecord.*replayed is string but V_AUDIT\.replayed is a flag/],
  ["a column no response shows", checkReadViews, (c) => { c.readViews.views.V_HOLD.push({ name: "new_column", type: "text", nullable: false }); }, /V_HOLD\.new_column/],
  ["a catalogue shape change", checkCatalogueShapes, (c) => { c.catalogue.products.products[0].minBalance = "0"; }, /products:.*minBalance/],
  ["an unknown transaction code", checkCatalogueReferences, (c) => { c.catalogue.operations.operations[7].txnCodes = ["XXX"]; }, /unknown transaction code XXX/],
  ["an approver without permission", checkCatalogueReferences, (c) => { c.catalogue.operations.approverRoles.TD_OPEN = ["TELLER"]; }, /TD_OPEN: approver TELLER/],
  ["a missing approver list", checkCatalogueReferences, (c) => { delete c.catalogue.operations.approverRoles.REVERSAL; }, /REVERSAL: approverRoles/],
  ["an unknown approval policy", checkCatalogueReferences, (c) => { operation(c, "TILL_CLOSE").approval = "SOMETIMES"; }, /TILL_CLOSE: unknown approval policy SOMETIMES/],
  ["a policy the approval request cannot name", checkCatalogueReferences, (c) => { c.document.components.schemas.Approval.properties.policyReason.enum.pop(); }, /Approval\.policyReason lists the approval policies/],
  ["a till difference authority for an unknown role", checkCatalogueReferences, (c) => { c.catalogue.limits.tillDifferenceAuthority.CASHIER = "1.00"; }, /tillDifferenceAuthority names the unknown role CASHIER/],
  ["an empty approver list", checkCatalogueReferences, (c) => { c.catalogue.operations.approverRoles.TILL_OPEN = []; }, /TILL_OPEN: approverRoles/],
  ["a service channel the service role cannot use", checkCatalogueReferences, (c) => { operation(c, "CASH_DEPOSIT").serviceChannels = ["WEB"]; }, /CASH_DEPOSIT: serviceChannels, but the service role lacks cash:post/],
  ["a staff channel as service channel", checkCatalogueReferences, (c) => { operation(c, "VA_PAYMENT").serviceChannels.push("TELLER"); }, /VA_PAYMENT: TELLER is no channel of the service identity/],
  ["an operation nobody can use", checkCatalogueReferences, (c) => { delete operation(c, "INCOMING_CREDIT").serviceChannels; }, /INCOMING_CREDIT: no staff role and no service channel/],
  ["a parameter below its minimum", checkCatalogueReferences, (c) => { parameter(c, "retry.maxAttempts").value = "0"; }, /retry\.maxAttempts: value 0 does not fit INTEGER from 1 to 10/],
  ["a parameter above its maximum", checkCatalogueReferences, (c) => { parameter(c, "fx.rate.maxAgeDays").max = 2; }, /fx\.rate\.maxAgeDays: value 3/],
  ["an integer parameter without bounds", checkCatalogueReferences, (c) => { delete parameter(c, "risk.velocity.count").min; }, /risk\.velocity\.count: min and max/],
  ["a permission no endpoint asks for", checkCatalogueReferences, (c) => { delete command(c.document, "till-close")["x-permission-fields"]; }, /till:supervise protects no endpoint/],
  ["a duplicate error symbol", checkCatalogueReferences, (c) => { c.catalogue.errors.errors[1].symbol = "VALIDATION_FAILED"; }, /Duplicate error symbol VALIDATION_FAILED/],
  ["an unknown settlement GL", checkCatalogueReferences, (c) => { c.catalogue.limits.rails[0].settlementGl = "1199"; }, /BIFAST.*1199/],
  ["an unknown GL in the specification", checkSpecification, (c) => { c.specification = c.specification.replace("| ACS | D 5010", "| ACS | D 5011"); }, /ACS uses the unknown GL 5011/],
  ["a renamed batch step", checkSpecification, (c) => { c.specification = c.specification.replace("LOAN_DUE, OPEN_DAY", "LOANS_DUE, OPEN_DAY"); }, /LOANS_DUE is unknown/],
  ["an exception type the contract lacks", checkSpecification, (c) => { c.specification = c.specification.replaceAll("RAIL_MISMATCH", "RAIL_CONFLICT"); }, /RAIL_CONFLICT is unknown/],
  ["a branch without a maker", checkStaffing, (c) => { c.seed.users = c.seed.users.filter((user) => user.userId !== "CSR31"); }, /Branch 003 has no active user with account:status \(ACCOUNT_RESTRICT/],
  ["a branch whose only approver is inactive", checkStaffing, (c) => { c.seed.users.find((user) => user.userId === "BRMGR21").status = "INACTIVE"; }, /Branch 002 has no active BRANCH_MANAGER to approve .*ACCOUNT_CLOSE/],
  ["a bank without a bank-scoped approver", checkStaffing, (c) => { c.seed.users = c.seed.users.filter((user) => user.role !== "BACK_OFFICE"); }, /Branch 001 has no active BACK_OFFICE to approve/],
  ["an example with an unknown account", checkCommandExamples, (c) => { command(c.document, "va-open").requestBody.content["application/json"].example.accountNo = "001410000009"; }, /VA_OPEN: \/accountNo 001410000009/],
  ["an example outside the parameter range", checkCommandExamples, (c) => { parameter(c, "risk.velocity.count").max = 11; }, /12 does not fit risk\.velocity\.count/],
  ["an unbalanced seed journal", checkSeed, (c) => { c.seed.journals.at(-1).lines[0].amount = "250001.00"; }, /NX40018 is out of balance/],
  ["a wrong seed balance", checkSeed, (c) => { c.seed.accounts[0].ledgerBalance = "12500001.00"; }, /001400000001: ledger balance/],
  ["a seed journal on a holiday", checkSeed, (c) => { c.catalogue.calendar.holidays.push({ date: "2026-01-30", name: "Test", kind: "NATIONAL" }); }, /2026-01-30 is not a business day/],
  ["a scenario outside the schema", checkScenarios, (c) => { c.scenarios = [scenario({ channel: "BATCH" })]; }, /channel must be equal/],
  ["an unknown actor", checkScenarios, (c) => { c.scenarios = [scenario({ actor: "NOBODY" })]; }, /unknown actor NOBODY/],
  ["an unknown expected error", checkScenarios, (c) => { c.scenarios = [scenario({ expect: { error: "NO_MONEY" } })]; }, /unknown error NO_MONEY/],
  ["a payload outside the request schema", checkScenarios, (c) => { c.scenarios = [scenario({ payload: { ...step.payload, fee: "1.00" } })]; }, /payload.*fee/],
  ["a reference to a later step", checkScenarios, (c) => { c.scenarios = [scenario({ operation: "REVERSAL", payload: { reference: "${s2.reference}", reason: "Test" } })]; }, /s2\.reference does not name an earlier step/],
  ["a malformed anchor", checkScenarios, (c) => { c.scenarios = [scenario({}, { anchors: { gl: { "001/9999/IDR": "1.00" } } })]; }, /001\/9999\/IDR/],
  ["an expected outcome from another engine", checkExpected, (c) => { c.scenarios = [scenario()]; c.expected = [{ file: "SC-900-test.json", content: { scenario: "SC-900-test", engine: { provenance: "REFERENCE", name: "x" }, steps: [{ id: "s1" }] } }]; }, /come from the oracle/],
  ["an expected error field the request does not have", checkExpected, (c) => { expectedStep(c, "SC-022", ({ field }) => field === "amount").field = "Idempotency-Key"; }, /field Idempotency-Key is not part of the request/],
  ["a missing permission that blames a field", checkExpected, (c) => { expectedStep(c, "SC-022", ({ error }) => error === "FORBIDDEN").field = "amount"; }, /FORBIDDEN names amount, but the user lacks the permission/],
  ["a refused value that is not named", checkExpected, (c) => { expectedStep(c, "SC-040", ({ error }) => error === "FORBIDDEN").field = null; }, /FORBIDDEN names no field, but the user has the permission/],
  ["an expected result field the contract does not name", checkExpected, (c) => { expectedStep(c, "SC-001", ({ status }) => status === "POSTED").result = ["fee"]; }, /x-result does not name the result field fee/],
  ["a missing result field", checkExpected, (c) => { expectedStep(c, "SC-014", ({ status }) => status === "FAILED").result = null; }, /the result field runId is missing/],
];

for (const [label, check, damage, message] of cases) {
  test(`${check.name} reports ${label}`, async () => {
    const copy = structuredClone(context);
    damage(copy);
    const problems = await check(copy);
    assert.ok(problems.some((problem) => message.test(problem)), `expected ${message}, got:\n${problems.join("\n") || "no problem"}`);
  });
}

test("a valid scenario passes", () => {
  assert.deepEqual(checkScenarios({ ...context, scenarios: [scenario()] }), []);
});

test("money text follows the command rule", () => {
  const pattern = new RegExp(context.document.components.schemas.MoneyInput.pattern);
  for (const text of ["1", "250000.00", "0.5", "999999999999.99"]) assert.match(text, pattern);
  for (const text of ["", "-1", "+1", "1.", ".5", "1.234", "1e3", "1,000", " 1", "1000000000000"]) assert.doesNotMatch(text, pattern);
});

test("the build refuses a payload field without wording", () => {
  const sources = loadSources();
  sources.catalogue.operations.operations[0].payload.nickname = "text?";
  assert.throws(() => buildDocument(sources), /CIF_CREATE\.nickname/);
});

test("payload types reject malformed text", () => {
  assert.deepEqual(parseFieldType("enum(A,B)?"), { kind: "enum", argument: "A,B", optional: true });
  for (const text of ["number", "enum", "money(2)", "text??"]) assert.throws(() => parseFieldType(text));
});
