#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Engine } from './src/engine.mjs';
import { FaultRun, representatives } from './src/faults.mjs';
import { NativeTests } from './src/nativetests.mjs';
import { EVIDENCE_CLASS, NOTICE } from './src/notice.mjs';
import { PgServer } from './src/pg/server.mjs';
import { Contracts, NotImplemented, runScenario } from './src/scenario.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const USAGE = `Usage: node tools/rpgrun/cli.mjs run-scenarios [id...] [options]
       node tools/rpgrun/cli.mjs run-tests [number...] [options]
       node tools/rpgrun/cli.mjs run-faults [operation...] [options]

  run-scenarios runs contract scenarios through the interpreted NXCMD and compares the normalised state
  with contracts/fixtures/expected. An id may be shortened, such as SC-001. Without ids all scenarios run.
  run-tests runs the scenario tests of native/ibmi/tests/scenario, which NXTEST runs on an IBM i.
  run-faults takes one accepted command per operation and kind of batch and lets each of its SQL statements fail once.

  --json             Machine-readable output
  --log              Show the job log of scenarios that differ
  --require-all      Scenarios of operations that are not implemented fail the run
  --out FILE         Result file, default scenarios.json, tests.json or faults.json in tools/rpgrun/results
  --root DIR         Native sources, default native/ibmi
  --contracts DIR    Contract directory, default contracts

  RPGRUN_PG_BIN      Directory with initdb and postgres 16 or later
  RPGRUN_DIR         Directory for the temporary database cluster

Exit codes: 0 nothing differs, 1 a scenario differs, a test fails or a fault has a finding, 2 wrong usage or a missing requirement,
3 a scenario was stopped by a construct the interpreter does not know, 4 with --require-all: not implemented.
`;

const say = (line = '') => console.log(line ? `${line}  [${NOTICE}]` : '');

const EXIT = { match: 0, passed: 0, 'not implemented': 0, differs: 1, failed: 1, stopped: 3 };

const countOf = (results) => (outcome) => results.filter((r) => r.outcome === outcome).length;

function write(file, report) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
}

function runFaults(operations, o) {
  const contracts = new Contracts(o.contracts);
  const all = representatives(contracts);
  for (const x of operations) if (!all.some((r) => r.operation === x)) throw new RangeError(`No scenario accepts a command ${x}`);
  const server = new PgServer();
  const results = [];
  try {
    const engine = new Engine({ root: o.root, server });
    for (const { operation, kind, scenario, step } of all.filter((r) => !operations.length || operations.includes(r.operation))) {
      const r = { operation, ...(kind && { kind }), scenario, step, outcome: 'not implemented', statements: 0, runs: 0, findings: [] };
      try {
        Object.assign(r, new FaultRun(engine, contracts, { scenario, step }).run());
        r.outcome = r.findings.length ? 'finding' : 'as specified';
      } catch (e) { if (!(e instanceof NotImplemented)) throw e; }
      results.push(r);
      if (o.json) continue;
      say(`${r.outcome.toUpperCase().padEnd(15)} ${operation} (${scenario}, ${step}: ${r.statements} statements, ${r.runs} faults)`);
      for (const f of r.findings) {
        say(`    ${f.at} ${f.statement}, statement ${f.execution} of the command, ${f.fault}`);
        for (const p of f.problem) say(`        ${p}`);
      }
    }
  } finally {
    server.stop();
  }
  const count = countOf(results);
  const summary = { commands: results.length, asSpecified: count('as specified'), finding: count('finding'), notImplemented: count('not implemented'), faults: results.reduce((n, r) => n + r.runs, 0) };
  const report = { notice: NOTICE, evidenceClass: EVIDENCE_CLASS, summary, operations: results };
  write(o.out, report);
  if (o.json) console.log(JSON.stringify(report, null, 1));
  else say(`${summary.asSpecified} as specified, ${summary.finding} with findings, ${summary.notImplemented} not implemented, of ${summary.commands} commands, ${summary.faults} faults`);
  return summary.finding ? 1 : o['require-all'] && summary.notImplemented ? 4 : 0;
}

/** NXTEST with *ALL also spreads the steps with many requests over ten jobs. */
const IN_JOBS = ['SC-004', 'SC-005'];

function runTests(wanted, o) {
  const server = new PgServer();
  const results = [];
  try {
    const tests = new NativeTests(new Engine({ root: o.root, server, tests: true }));
    const all = tests.scenarios();
    for (const w of wanted) if (!all.some((t) => t.scenario === w)) throw new RangeError(`There is no test ${w}`);
    const selected = all.filter((t) => !wanted.length || wanted.includes(t.scenario));
    for (const [t, jobs] of [...selected.map((x) => [x, 1]), ...selected.filter((x) => IN_JOBS.includes(x.scenario)).map((x) => [x, 10])]) {
      const r = { scenario: t.scenario, jobs, ...tests.run(t, jobs) };
      results.push(r);
      if (!o.json) for (const l of r.lines) say(l);
    }
  } finally {
    server.stop();
  }
  const count = countOf(results);
  const summary = { tests: results.length, passed: count('passed'), failed: count('failed'), stopped: count('stopped') };
  const report = { notice: NOTICE, evidenceClass: EVIDENCE_CLASS, summary, tests: results };
  write(o.out, report);
  if (o.json) console.log(JSON.stringify(report, null, 1));
  else say(`${summary.passed} passed, ${summary.failed} failed, ${summary.stopped} stopped, of ${summary.tests} tests`);
  return Math.max(...results.map((r) => EXIT[r.outcome]));
}

const COMMANDS = {
  'run-scenarios': { run: runScenarios, file: 'scenarios.json' },
  'run-tests': { run: runTests, file: 'tests.json' },
  'run-faults': { run: runFaults, file: 'faults.json' },
};

function runScenarios(ids, o) {
  const contracts = new Contracts(o.contracts);
  const selected = contracts.select(ids);
  const server = new PgServer();
  const results = [];
  try {
    const engine = new Engine({ root: o.root, server });
    for (const id of selected) {
      const r = runScenario(engine, contracts, id);
      results.push(r);
      if (o.json) continue;
      say(`${r.outcome.toUpperCase().padEnd(15)} ${id} (${r.commands} commands, ${r.statements} statements, ${r.milliseconds} ms)`);
      for (const d of r.detail) say(`    ${d}`);
      if (o.log && r.outcome !== 'match') for (const l of r.log ?? []) say(`    log ${l.type} ${l.text}${l.pos ? ` at ${l.pos.file}:${l.pos.line}` : ''}`);
    }
  } finally {
    server.stop();
  }
  const count = countOf(results);
  const summary = { scenarios: results.length, match: count('match'), differs: count('differs'), notImplemented: count('not implemented'), stopped: count('stopped') };
  const report = { notice: NOTICE, evidenceClass: EVIDENCE_CLASS, summary, scenarios: results.map((r) => ({ evidenceClass: EVIDENCE_CLASS, ...r })) };
  write(o.out, report);
  if (o.json) console.log(JSON.stringify({ ...report, scenarios: report.scenarios.map(({ document: _d, log: _l, ...r }) => r) }, null, 1));
  else say(`${summary.match} match, ${summary.differs} differ, ${summary.notImplemented} not implemented, ${summary.stopped} stopped, of ${summary.scenarios} scenarios`);
  const worst = Math.max(...results.map((r) => EXIT[r.outcome]));
  return worst || (o['require-all'] && summary.notImplemented ? 4 : 0);
}

function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: { json: { type: 'boolean' }, log: { type: 'boolean' }, 'require-all': { type: 'boolean' }, help: { type: 'boolean' }, out: { type: 'string' }, root: { type: 'string', default: path.join(REPO, 'native/ibmi') }, contracts: { type: 'string', default: path.join(REPO, 'contracts') } },
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 2; }
  const { values: o, positionals: [name, ...selected] } = args;
  if (o.help) { console.log(USAGE); return 0; }
  const command = Object.hasOwn(COMMANDS, name ?? '') ? COMMANDS[name] : null;
  if (!command) { console.error(USAGE); return 2; }
  o.out ??= path.join(HERE, 'results', command.file);
  for (const k of ['out', 'root', 'contracts']) o[k] = path.resolve(o[k]);
  try { return command.run(selected, o); } catch (e) { console.error(e instanceof RangeError ? e.message : e.stack); return 2; }
}

process.exitCode = main();
