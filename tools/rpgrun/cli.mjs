#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Engine } from './src/engine.mjs';
import { EVIDENCE_CLASS, NOTICE } from './src/notice.mjs';
import { PgServer } from './src/pg/server.mjs';
import { Contracts, runScenario } from './src/scenario.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const USAGE = `Usage: node tools/rpgrun/cli.mjs run-scenarios [id...] [options]

  Runs contract scenarios through the interpreted NXCMD and compares the normalised state with
  contracts/fixtures/expected. An id may be shortened, such as SC-001. Without ids all scenarios run.

  --json             Machine-readable output
  --log              Show the job log of scenarios that differ
  --require-all      Scenarios of operations that are not implemented fail the run
  --out FILE         Result file, default tools/rpgrun/results/scenarios.json
  --root DIR         Native sources, default native/ibmi
  --contracts DIR    Contract directory, default contracts

  RPGRUN_PG_BIN      Directory with initdb and postgres 16 or later
  RPGRUN_DIR         Directory for the temporary database cluster

Exit codes: 0 no scenario differs, 1 a scenario differs, 2 wrong usage or a missing requirement,
3 a scenario was stopped by a construct the interpreter does not know, 4 with --require-all: not implemented.
`;

const say = (line = '') => console.log(line ? `${line}  [${NOTICE}]` : '');

const EXIT = { match: 0, 'not implemented': 0, differs: 1, stopped: 3 };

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
  const count = (x) => results.filter((r) => r.outcome === x).length;
  const summary = { scenarios: results.length, match: count('match'), differs: count('differs'), notImplemented: count('not implemented'), stopped: count('stopped') };
  const report = { notice: NOTICE, evidenceClass: EVIDENCE_CLASS, summary, scenarios: results.map((r) => ({ evidenceClass: EVIDENCE_CLASS, ...r })) };
  mkdirSync(path.dirname(o.out), { recursive: true });
  writeFileSync(o.out, `${JSON.stringify(report, null, 1)}\n`);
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
      options: { json: { type: 'boolean' }, log: { type: 'boolean' }, 'require-all': { type: 'boolean' }, help: { type: 'boolean' }, out: { type: 'string', default: path.join(HERE, 'results/scenarios.json') }, root: { type: 'string', default: path.join(REPO, 'native/ibmi') }, contracts: { type: 'string', default: path.join(REPO, 'contracts') } },
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 2; }
  const { values: o, positionals: [command, ...ids] } = args;
  if (o.help) { console.log(USAGE); return 0; }
  if (command !== 'run-scenarios') { console.error(USAGE); return 2; }
  for (const k of ['out', 'root', 'contracts']) o[k] = path.resolve(o[k]);
  try { return runScenarios(ids, o); } catch (e) { console.error(e instanceof RangeError ? e.message : e.stack); return 2; }
}

process.exitCode = main();
