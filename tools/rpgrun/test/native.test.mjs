import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { FaultRun } from '../src/faults.mjs';
import { EVIDENCE_CLASS, NOTICE } from '../src/notice.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { Contracts, differences, runScenario } from '../src/scenario.mjs';
import { translateEmbedded } from '../src/sql/embedded.mjs';
import { REPO } from './helpers.mjs';

const NATIVE = path.join(REPO, 'native/ibmi');
const CLI = path.join(REPO, 'tools/rpgrun/cli.mjs');
const contracts = new Contracts(path.join(REPO, 'contracts'));
let server;
let engine;
before(() => { server = new PgServer(); engine = new Engine({ root: NATIVE, server }); });
after(() => server.stop());

test('every embedded statement reachable from NXCMD has a PostgreSQL form that the server accepts', () => {
  const session = engine.session();
  const kinds = new Set(['selectInto', 'valuesInto', 'set', 'declareCursor', 'insert', 'update', 'delete']);
  let count = 0;
  for (const info of engine.modules.flatMap((m) => m.env.embedded?.statements ?? [])) {
    if (!kinds.has(info.sql.t)) continue;
    const { text, params } = translateEmbedded(engine.project.model, info);
    // Null parameters may break a constraint, but a wrong statement ends with class 42.
    try { session.client.run(text, params.map(() => null)); } catch (e) { assert.ok(!/^(42|XRUN)/.test(e.code), `${info.stmt.pos.file}:${info.stmt.pos.line} ${e.code} ${e.message}`); }
    count++;
  }
  session.close();
  assert.ok(count > 90, `${count} statements`);
});

test('a scenario runs through NXCMD and gives the expected document', () => {
  const r = runScenario(engine, contracts, 'SC-001-bandung-transfer');
  assert.deepEqual(r.detail, []);
  assert.equal(r.outcome, 'match');
  assert.equal(r.document.journals.length, 3);
});

test('a scenario starts from the seed, whatever ran before it', () => {
  assert.equal(runScenario(engine, contracts, 'SC-001-bandung-transfer').outcome, 'match');
});

test('a wrong program is found', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rpgrun-test-'));
  try {
    cpSync(NATIVE, dir, { recursive: true });
    const file = path.join(dir, 'qrpglesrc/ops/nxtrf.rpgle');
    const text = readFileSync(file, 'utf8');
    const wrong = text.replace('nxDraftAccount(draft: credited: NX_CREDIT: amount);', 'nxDraftAccount(draft: debited: NX_CREDIT: amount);');
    assert.notEqual(wrong, text);
    writeFileSync(file, wrong);
    const other = new PgServer();
    try {
      const r = runScenario(new Engine({ root: dir, server: other }), contracts, 'SC-001-bandung-transfer');
      assert.equal(r.outcome, 'differs');
      assert.ok(r.detail.includes('accounts.0.ledger: expected "12000000.00", got "12500000.00"'), r.detail.join('\n'));
    } finally { other.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failing statement ends in a new attempt, in INTERNAL_ERROR without a trace, or changes nothing', () => {
  const run = new FaultRun(engine, contracts, { scenario: 'SC-001-bandung-transfer', step: 'transfer' });
  const clean = run.execute();
  assert.equal(clean.answer.key, 'POSTED');
  const last = (kind, file) => clean.seen.findLastIndex((s) => s.pos.file.endsWith(file) && engine.parsed(s).t === kind);
  // NXCTX reads the conditions of a statement that failed in NXJRN.
  assert.deepEqual(run.outcome('conflict in a trigger', last('insert', 'nxjrn.sqlrpgle'), clean), []);
  assert.deepEqual(run.outcome('error', last('commit', 'nxctx.sqlrpgle'), clean), []);
  assert.deepEqual(run.outcome('error', last('selectInto', 'nxjson.sqlrpgle'), clean), []);
  assert.deepEqual(run.judge('conflict', clean, { ...clean, content: { ...clean.content, JOURNAL: [] } }).map((x) => x.slice(0, 9)), ['JOURNAL: ']);
  run.close();
});

test('the comparison names each place that differs', () => {
  assert.deepEqual(differences({ a: 1, b: [1, { c: null }] }, { a: 1, b: [1, { c: 'x' }], d: 2 }), ['b.1.c: expected null, got "x"', 'd: expected undefined, got 2']);
  assert.deepEqual(differences({ a: [1] }, { a: [1] }), []);
});

test('the command line marks every line and file and leaves nothing behind', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rpgrun-test-'));
  try {
    const out = path.join(dir, 'out/result.json');
    const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, RPGRUN_DIR: path.join(dir, 'pg') } });
    const r = cli('run-scenarios', 'SC-002', '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.trim().split('\n').every((l) => l.includes(NOTICE)), r.stdout);
    const report = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(report.evidenceClass, EVIDENCE_CLASS);
    assert.equal(report.notice, NOTICE);
    assert.ok(!JSON.stringify(report).includes('"provenance"'));
    assert.deepEqual(readdirSync(path.join(dir, 'pg')), []);
    assert.equal(cli('run-scenarios', 'SC-999').status, 2);
    assert.equal(cli('run-scenarios', '--unknown').status, 2);
    assert.equal(cli().status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
