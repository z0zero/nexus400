#!/usr/bin/env node
/**
 * Compares what two engines answer: the envelope of every command, and the queries of the REST contract that a scenario can have
 * changed. The normalised documents compare what the bank did; this compares what a client sees. leftOut() names what it does not see.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { comparable, EXPLANATIONS, OWN, ranked } from '../../web/e2e-server/comparable.ts';
import { differences } from '../../web/src/pages/parity/compare.ts';
import { readJson } from '../evidence/record.mjs';
import { interpreted, server, simulation } from './banks.mjs';
import { scenarioNames } from './engines.mjs';

const USAGE = `Usage: node tools/parity/answers.mjs [SCENARIO...] [--of simulation|interpreted] [--server URL] [--examples N] [--json]

  Runs the scenarios on one engine and on a server with the sandbox on, and lists every kind of difference between their
  answers. The data of the server is replaced. Scenarios are named by their start, such as SC-001. It ends with a list of
  what it did not compare.

Exit codes: 0 the answers are the same, 1 they differ, 2 wrong usage.
`;

/** Reads everything that has no owner. The others see their own records only, or no risk flags. */
const READER = 'AUDITOR01';
const TELLER = 'TELLER01';
const ADMIN = 'ADMIN01';
const PAGE = 200;
const LONGEST_STATEMENT = 366;

/** No command changes the first three. The last one is the normalised document, which run.mjs compares. */
export const NOT_ASKED = ['auth/me', 'system/info', 'gl/accounts', 'sandbox/state'];

/** What this tool cannot find, whatever it reports. The same answers are therefore no proof that nothing else differs. */
export const leftOut = (engine) => `Not compared:
  the values of ${[...OWN].join(', ')} and of every clock time, only whether there is one
  ${[...EXPLANATIONS].join(', ')}, which section 4 of contracts/SPEC.md leaves to the engine, except the rule of a RISK_FLAGGED event
  the numbers of journals, requests, orders and other records, only their order
  HTTP status and headers
  ${engine === 'interpreted' ? 'every query, because the interpreted RPG answers commands only' : `the queries ${NOT_ASKED.join(', ')}, the filters of the lists, and what other users see than the ones asked for: ${READER} for all records, ${TELLER} for journals, approvals and tills, ${ADMIN} for the settings, and everybody for the own requests`}`;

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
const SETS = ['branches', 'currencies', 'channels', 'roles', 'products', 'gl-accounts', 'txn-codes', 'limits', 'calendar', 'operations', 'errors', 'parameters'];
const REPORTS = ['gl/trial-balance', 'reports/balance-sheet', 'reports/income-statement', 'reports/branch-cash', 'reports/deposit-maturity', 'reports/loan-portfolio', 'overview'];

/** Every query of the contract that reads the bank, as [reader, resource, parameters]. Records are taken from the collections. */
export async function answersOf(bank, { steps }) {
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
  await each(SETS, (set) => ask(ADMIN, 'params/{set}', { set }));
  await each(steps.filter(({ requestKey, distinctKeys }) => requestKey?.length >= 8 && !distinctKeys), ({ actor, requestKey }) => ask(actor, 'requests/{requestKey}', { requestKey }));
  return answers;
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

async function run(bank, scenario, queries) {
  await bank.reset(scenario.seedOverrides);
  const envelopes = await envelopesOf(bank, scenario);
  return { envelopes, answers: queries ? await answersOf(bank, scenario) : null };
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
  // Numbers are compared by their rank among all answers, so both banks have to answer the same questions.
  const queries = banks.every((bank) => bank.read);
  try {
    for (const name of names) {
      const scenario = readJson(`contracts/fixtures/scenarios/${name}.json`);
      const [left, right] = [ranked(await run(banks[0], scenario, queries)), ranked(await run(banks[1], scenario, queries))];
      const operation = Object.fromEntries(scenario.steps.map((step) => [step.id, step.operation]));
      for (const step of new Set([...Object.keys(left.envelopes), ...Object.keys(right.envelopes)])) compare(kinds, name, { kind: 'COMMAND', where: `${operation[step] ?? operation[step.replace(/-\d+$/, '')]} ${step}` }, left.envelopes[step], right.envelopes[step]);
      if (queries) for (const query of new Set([...Object.keys(left.answers), ...Object.keys(right.answers)])) compare(kinds, name, { kind: query.split(' ')[1], where: query }, left.answers[query], right.answers[query]);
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
  (args.values.json ? console.error : console.log)(leftOut(args.values.of));
  return found.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
