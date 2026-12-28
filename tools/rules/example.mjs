/** The figures of an example, read from a scenario of the contract and the document that every engine must produce for it. */

import { gives, tokens } from "./formula.mjs";

const AMOUNT_FIELDS = ["amount", "countedAmount", "principal", "foreignAmount"];
const ACCOUNT_FIELDS = ["accountNo", "fromAccountNo", "toAccountNo"];
const INTERBRANCH = "1900";
const isDecimal = (text) => typeof text === "string" && /^\d+(\.\d+)?$/.test(text);
const trimmed = (text) => (text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text);

/** The currency of an account of the seed, or of one that an earlier step opened. */
function currencyOf(accountNo, scenario, seed) {
  const opened = /^\$\{([\w-]+)\.result\.accountNo\}$/.exec(accountNo ?? "");
  if (opened) return scenario.steps.find((step) => step.id === opened[1])?.payload.currency ?? null;
  return seed.accounts.find((account) => account.accountNo === accountNo)?.currency ?? null;
}

function amountOf(step, scenario, seed) {
  const { payload } = step;
  if (step.operation === "PAYROLL_BATCH") {
    const amounts = payload.lines.map((line) => line.amount);
    return amounts.every(isDecimal) ? { amount: `${amounts.reduce((sum, text) => sum + BigInt(text.split(".")[0]), 0n)}.00`, currency: "IDR" } : {};
  }
  const field = AMOUNT_FIELDS.find((name) => payload[name] !== undefined && payload[name] !== null);
  if (field === undefined) return {};
  const accounts = ACCOUNT_FIELDS.map((name) => currencyOf(payload[name], scenario, seed)).filter(Boolean);
  const currency = field === "foreignAmount" ? accounts.find((code) => code !== "IDR") : (payload.currency ?? accounts[0] ?? "IDR");
  return { amount: payload[field], currency };
}

function stepOf(id, scenario, expected, seed) {
  const step = scenario.steps.find((candidate) => candidate.id === id);
  const outcome = expected.steps.find((candidate) => candidate.id === id);
  if (!step || !outcome) throw new Error(`${scenario.id} has no step ${id}`);
  return {
    id,
    operation: step.operation,
    actor: step.actor,
    channel: step.channel,
    ...amountOf(step, scenario, seed),
    ...(step.repeat ? { repeat: step.repeat } : {}),
    ...(step.fault ? { fault: step.fault } : {}),
    ...(outcome.counts ? { counts: outcome.counts } : { status: outcome.status, error: outcome.error, replayed: outcome.replayed }),
  };
}

/** Expected documents sort their lines by branch. A reader wants debits before credits, and the inter-branch lines last, as the engine appends them. */
const rank = ({ gl, drCr }) => (gl === INTERBRANCH ? 2 : 0) + (drCr === "C" ? 1 : 0);

function journalOf(name, scenario, expected) {
  const label = /^J\d+$/.test(name) ? name : expected.steps.find((step) => step.id === name)?.journal;
  const journal = expected.journals.find((candidate) => candidate.label === label);
  if (!journal) throw new Error(`${scenario.id} has no journal ${name}`);
  const { txnCode, businessDate, lines } = journal;
  return { txnCode, businessDate, lines: [...lines].sort((left, right) => rank(left) - rank(right)) };
}

/** Every amount that the scenario or its expected document mentions. */
function amountsOf(...documents) {
  const found = new Set();
  const walk = (value) => {
    if (isDecimal(value) || (typeof value === "string" && isDecimal(value.replace(/^-/, "")))) found.add(trimmed(value.replace(/^-/, "")));
    else if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
  };
  documents.forEach(walk);
  return found;
}

function workOf([formula, result], known, name) {
  if (!gives(formula, result)) throw new Error(`${name}: ${formula} does not give ${result}`);
  const words = tokens(formula);
  if (![result, ...words].some((word) => isDecimal(word) && known.has(trimmed(word)))) throw new Error(`${name}: ${formula} has no figure of the scenario`);
  return { terms: words, result };
}

export function resolveExample(declared, { scenario, expected, seed }) {
  const known = amountsOf(scenario.steps, expected, seed.accounts);
  return {
    scenario: scenario.id.slice(0, 6),
    steps: declared.steps.map((id) => stepOf(id, scenario, expected, seed)),
    ...(declared.journal ? { journal: journalOf(declared.journal, scenario, expected) } : {}),
    ...(declared.gl ? { gl: declared.gl.map((key) => {
      const [branch, gl, currency] = key.split("/");
      const balance = expected.gl[key];
      if (balance === undefined) throw new Error(`${scenario.id} ends without a balance for ${key}`);
      return { branch, gl, currency, balance };
    }) } : {}),
    ...(declared.work ? { work: declared.work.map((work) => workOf(work, known, scenario.id.slice(0, 6))) } : {}),
  };
}
