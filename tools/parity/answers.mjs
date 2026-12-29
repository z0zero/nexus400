#!/usr/bin/env node
/**
 * Compares everything that two engines answer: the complete envelope of every command, and every query of the REST contract
 * that a scenario can have changed. The normalised documents compare what the bank did; this compares what a client sees.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { differences } from '../../web/src/pages/parity/compare.ts';
import { readJson } from '../evidence/record.mjs';
import { interpreted, server, simulation } from './banks.mjs';
import { scenarioNames } from './engines.mjs';

const USAGE = `Usage: node tools/parity/answers.mjs [SCENARIO...] [--of simulation|interpreted] [--server URL] [--examples N] [--json]

  Runs the scenarios on one engine and on a server with the sandbox on, and lists every kind of difference between their
  answers. The data of the server is replaced. Scenarios are named by their start, such as SC-001. The interpreted RPG
  answers commands only.

Exit codes: 0 the answers are the same, 1 they differ, 2 wrong usage.
`;

/** Reads everything that has no owner. The others see their own records only, or no risk flags. */
const READER = 'AUDITOR01';
const TELLER = 'TELLER01';
const PAGE = 200;
const LONGEST_STATEMENT = 366;

const PLACEHOLDER = /\$\{([^.}]+)\.([^}]+)\}/g;

function resolved(value, results) {
  if (Array.isArray(value)) return value.map((item) => resolved(item, results));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolved(item, results)]));
  if (typeof value !== 'string') return value;
  return value.replace(PLACEHOLDER, (_, step, where) => String(where.split('.').reduce((found, part) => found?.[part], results.get(step))));
}

/** The commands of a scenario, one after the other, so that both engines see the same order. */
export async function envelopesOf(bank, { steps }) {
  const results = new Map();
  const envelopes = {};
  for (const step of steps) {
    const payload = resolved(step.payload, results);
    for (let turn = 1; turn <= (step.repeat ?? 1); turn += 1) {
      const requestKey = step.distinctKeys ? `${step.requestKey}-${turn}` : step.requestKey;
      const envelope = await bank.send({ operation: step.operation, channel: step.channel, userId: step.actor, requestKey, payload, fault: step.fault });
      results.set(step.id, envelope);
      envelopes[step.repeat ? `${step.id}-${turn}` : step.id] = envelope;
    }
  }
  return envelopes;
}

/** All pages of a collection as one answer. */
async function wholeOf(bank, user, resource, params) {
  const first = await bank.read(user, resource, { ...params, size: PAGE });
  for (let page = 1; first.items?.length < first.total; page += 1) first.items.push(...(await bank.read(user, resource, { ...params, size: PAGE, page })).items);
  return first;
}

const COLLECTIONS = [
  'customers', 'accounts', 'journals', 'approvals', 'tills', 'term-deposits', 'loans', 'payments/orders', 'payments/virtual-accounts', 'payments/billers', 'payments/merchants',
  'suspense', 'fx/rates', 'fx/rates/history', 'gl/snapshots', 'batch/runs', 'recon/runs', 'recon/exceptions', 'risk/flags', 'audit', 'audit/seals',
];
const REPORTS = ['gl/trial-balance', 'reports/balance-sheet', 'reports/income-statement', 'reports/branch-cash', 'reports/deposit-maturity', 'reports/loan-portfolio', 'overview'];

/** Every query of the contract except the constant ones, as [reader, resource, parameters]. Records are taken from the collections. */
async function answersOf(bank, { steps }) {
  const answers = {};
  const ask = async (user, resource, params = {}) => {
    const answer = resource.endsWith('/holds') || resource.endsWith('/accounts') || resource.startsWith('gl/ledger') || COLLECTIONS.includes(resource) ? await wholeOf(bank, user, resource, params) : await bank.read(user, resource, params);
    answers[`${user} ${resource} ${JSON.stringify(params)}`] = answer;
    return answer;
  };
  const each = (rows, work) => Promise.all(rows.map(work));
  const all = Object.fromEntries(await each(COLLECTIONS, async (resource) => [resource, (await ask(READER, resource)).items]));
  const { businessDate } = await ask(READER, 'system/business-day');
  const dates = [...new Set(all.journals.map((journal) => journal.businessDate).concat(businessDate))].sort();
  const range = { from: [dates[0], new Date(Date.parse(businessDate) - (LONGEST_STATEMENT - 1) * 86_400_000).toISOString().slice(0, 10)].sort().at(-1), to: businessDate };
  const today = { from: businessDate, to: businessDate };
  const branches = readJson('contracts/catalog/branches.json').branches.map(({ code }) => code);
  await each(REPORTS, async (resource) => {
    await ask(READER, resource);
    await each(branches, (branch) => ask(READER, resource, { branch }));
  });
  await each(dates, (date) => each(['gl/trial-balance', 'reports/balance-sheet', 'reports/branch-cash', 'tills'], (resource) => ask(READER, resource, { businessDate: date })));
  await each(all.customers, async ({ cifNo }) => { await ask(READER, 'customers/{cifNo}', { cifNo }); await ask(READER, 'customers/{cifNo}/accounts', { cifNo }); });
  await each(all.accounts, async ({ accountNo }) => {
    await ask(READER, 'accounts/{accountNo}', { accountNo });
    await ask(READER, 'accounts/{accountNo}/holds', { accountNo });
    await each([range, today], (days) => ask(READER, 'accounts/{accountNo}/statement', { accountNo, ...days }));
  });
  await each(all.journals, async ({ reference }) => { await ask(READER, 'journals/{reference}', { reference }); await ask(TELLER, 'journals/{reference}', { reference }); });
  await each(all.approvals, async ({ approvalId }) => { await ask(READER, 'approvals/{approvalId}', { approvalId }); await ask(TELLER, 'approvals/{approvalId}', { approvalId }); });
  await each(all['term-deposits'], ({ accountNo }) => ask(READER, 'term-deposits/{accountNo}', { accountNo }));
  await each(all.loans, ({ accountNo }) => ask(READER, 'loans/{accountNo}', { accountNo }));
  await each(all['batch/runs'], ({ runId }) => ask(READER, 'batch/runs/{runId}', { runId }));
  await each(readJson('contracts/catalog/gl-accounts.json').accounts, ({ code: gl }) => each([range, today], (days) => ask(READER, 'gl/ledger/{gl}', { gl, ...days })));
  await each(['approvals', 'tills'], (resource) => ask(TELLER, resource));
  await ask(READER, 'params/{set}', { set: 'parameters' });
  await each(steps.filter(({ requestKey, distinctKeys }) => requestKey?.length >= 8 && !distinctKeys), ({ actor, requestKey }) => ask(actor, 'requests/{requestKey}', { requestKey }));
  return answers;
}

/** Cannot be equal: clocks, random identifiers, what is made from them, and the words of an adapter. That there is a value still counts. */
const OWN = new Set(['correlationId', 'executionMode', 'durationMs', 'executionMs', 'digest', 'previousDigest', 'payloadDigest', 'adapterMessage']);
const TIME = /^\d{4}-\d{2}-\d{2}T/;

/** Texts that SPEC section 4 leaves to the engine. The detail of a RISK_FLAGGED event is a rule, not a text. */
const EXPLANATIONS = new Set(['detail', 'errorDetail', 'summary']);
const isExplanation = (record, name) => EXPLANATIONS.has(name) && record.type !== 'RISK_FLAGGED';

export function comparable(value, name) {
  if (Array.isArray(value)) return named(value.map((item) => comparable(item)));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !isExplanation(value, key)).map(([key, item]) => [key, comparable(item, key)]));
  return value !== null && value !== undefined && (OWN.has(name) || TIME.test(value)) ? '(own)' : value;
}

/** What tells the rows of a list apart. The first set of fields that does is used, and the order is compared for itself. */
const NAMES = [['reference', 'lineNo'], ['auditNo'], ['stepNo'], ['checkNo'], ['step'], ['check'], ['flagId'], ['exceptionId'], ['approvalId'], ['orderId'], ['suspenseId'], ['holdId'], ['tillId'], ['runId'], ['reconId'], ['vaNo'], ['billerCode'], ['merchantId'],
  ['businessDate', 'kind', 'branch', 'gl', 'currency'], ['gl', 'currency'], ['gl'], ['branch', 'currency'], ['currency', 'rateDate'], ['type', 'reference'], ['key'], ['bucket'], ['channel'], ['txnCode'], ['lineNo'], ['number'], ['accountNo'], ['cifNo'], ['reference'], ['branch'], ['currency'], ['businessDate']];

function named(rows) {
  const names = NAMES.find((fields) => rows.length && rows.every((row) => typeof row === 'object' && row && fields.every((field) => field in row)) && new Set(rows.map((row) => fields.map((field) => row[field]).join())).size === rows.length);
  if (!names) return rows;
  const keyed = rows.map((row) => [names.map((field) => row[field]).join('/').replaceAll('.', ','), row]);
  return { '(order)': keyed.map(([key]) => key).join(' '), ...Object.fromEntries(keyed) };
}

/** A place without the names of the records in it, so that the same difference counts as one kind. */
const kindOf = (place) => place.replaceAll(/\[\d+\]/g, '[]').split('.').map((part) => (/^[a-z]\w*(\[\])?$|^\(order\)$/.test(part) ? part : '*')).join('.');

function compare(kinds, scenario, source, left, right) {
  for (const { path: place, expected, actual } of differences(comparable(left), comparable(right))) {
    const kind = `${source.kind} ${kindOf(place)}`;
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind).push({ scenario, where: `${source.where} ${place}`, engine: expected, server: actual });
  }
}

/** Numbers come from sequences, and a rolled back command may leave a gap. So only their order counts. */
const NUMBERED = /\b(NX|AP|PO|SU|EX|HD|RF|BR|RC|TL)([1-9]\d*)\b|(?<="(?:auditNo|firstAuditNo|lastAuditNo)":)()(\d+)/g;

export function ranked(answers) {
  const text = JSON.stringify(answers);
  const numbers = Map.groupBy([...text.matchAll(NUMBERED)].map(([, kind = '', number, , auditNo]) => ({ kind, number: Number(number ?? auditNo) })), ({ kind }) => kind);
  const ranks = new Map([...numbers].map(([kind, found]) => [kind, [...new Set(found.map(({ number }) => number))].sort((a, b) => a - b)]));
  return JSON.parse(text.replace(NUMBERED, (_, kind = '', number, __, auditNo) => `${kind}${ranks.get(kind).indexOf(Number(number ?? auditNo)) + 1}`));
}

async function run(bank, scenario) {
  await bank.reset(scenario.seedOverrides);
  const envelopes = await envelopesOf(bank, scenario);
  return { envelopes, answers: bank.read ? await answersOf(bank, scenario) : null };
}

async function main() {
  let args;
  try { args = parseArgs({ allowPositionals: true, options: { of: { type: 'string', default: 'simulation' }, server: { type: 'string', default: 'http://127.0.0.1:8080' }, examples: { type: 'string', default: '3' }, json: { type: 'boolean' } } }); } catch (e) { console.error(`${e.message}\n${USAGE}`); return 2; }
  const wanted = args.positionals;
  const names = scenarioNames().filter((name) => !wanted.length || wanted.some((start) => name.startsWith(start)));
  const engine = { simulation, interpreted }[args.values.of];
  if (!names.length || !engine) { console.error(USAGE); return 2; }
  const kinds = new Map();
  const banks = [await engine(), await server(args.values.server)];
  try {
    for (const name of names) {
      const scenario = readJson(`contracts/fixtures/scenarios/${name}.json`);
      const [left, right] = [ranked(await run(banks[0], scenario)), ranked(await run(banks[1], scenario))];
      const operation = Object.fromEntries(scenario.steps.map((step) => [step.id, step.operation]));
      for (const step of new Set([...Object.keys(left.envelopes), ...Object.keys(right.envelopes)])) compare(kinds, name, { kind: 'COMMAND', where: `${operation[step] ?? operation[step.replace(/-\d+$/, '')]} ${step}` }, left.envelopes[step], right.envelopes[step]);
      if (left.answers) for (const query of new Set([...Object.keys(left.answers), ...Object.keys(right.answers)])) compare(kinds, name, { kind: query.split(' ')[1], where: query }, left.answers[query], right.answers[query]);
      console.error(name);
    }
  } finally {
    await Promise.all(banks.map((bank) => bank.close()));
  }
  const found = [...kinds].sort((a, b) => b[1].length - a[1].length);
  if (args.values.json) console.log(JSON.stringify(Object.fromEntries(found), null, 1));
  else for (const [kind, places] of found) {
    console.log(`${String(places.length).padStart(6)}  ${kind}  in ${new Set(places.map(({ scenario }) => scenario)).size} scenarios`);
    for (const { scenario, where, engine: left, server: right } of places.slice(0, Number(args.values.examples))) console.log(`          ${scenario.slice(0, 6)} ${where}: ${args.values.of} ${JSON.stringify(left)}, server ${JSON.stringify(right)}`);
  }
  return found.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
