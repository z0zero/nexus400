import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { RpgError } from '../../rpgcheck/src/rpg/decimal.mjs';
import { Engine } from '../src/engine.mjs';
import { FaultRun } from '../src/faults.mjs';
import { EVIDENCE_CLASS, NOTICE } from '../src/notice.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { Contracts, differences, runScenario } from '../src/scenario.mjs';
import { translateEmbedded } from '../src/sql/embedded.mjs';
import { translate } from '../src/sql/schema.mjs';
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

test('a production job looks for the fault data area once, a sandbox reads it at every fault point', () => {
  const reads = (area) => {
    const job = engine.session();
    try {
      let count = 0;
      const { host } = job.machine;
      const others = host.dataArea;
      host.dataArea = (name) => { if (!name.endsWith('/NXFAULT')) return others(name); count++; return area(count); };
      const counts = [];
      for (const key of ['ONCE-0000000001', 'ONCE-0000000002']) {
        assert.equal(job.execute({ operation: 'CASH_DEPOSIT', channel: 'TELLER', userId: 'TELLER01', requestKey: key, payload: { accountNo: '001400000001', amount: '100000.00' } }).envelope.status, 'POSTED');
        counts.push(count);
      }
      return counts;
    } finally { job.close(); }
  };
  assert.deepEqual(reads(() => null), [1, 1]);
  const [first, second] = reads(() => ' '.repeat(24));
  assert.ok(first > 1 && second > first);
  // A data area that another job holds is not a missing one.
  const [locked, later] = reads((n) => { if (n === 1) throw new RpgError(431, 'locked'); return null; });
  assert.deepEqual([locked, later], [2, 2]);
});

test('a reset empties a used schema, keeps the profiles and loads the data again', () => {
  const job = engine.session();
  try {
    const { model } = engine.project;
    const rows = () => Object.fromEntries(model.objects.filter((o) => o.kind === 'table').map((o) => [o.name, Number(job.query(`select count(*)::text as n from ${o.name}`)[0].n)]));
    const run = (name) => { const file = model.parsed.find((f) => path.basename(f.file) === name); for (const s of file.stmts) job.client.script(translate(model, s, file)); };
    const seeded = rows();
    const deposit = () => job.execute({ operation: 'CASH_DEPOSIT', channel: 'TELLER', userId: 'TELLER01', requestKey: 'RESET-0000000001', payload: { accountNo: '001400000001', amount: '100000.00' } }).envelope;
    job.client.script("insert into ibmi_profile (profile_name, user_id) values ('JSMITH', 'TELLER01'); commit");
    const first = deposit();
    assert.equal(first.status, 'POSTED');
    // NXRESET disables these triggers with CHGPFTRG.
    const triggers = (state) => ['journal', 'journal_line', 'audit_log', 'audit_seal'].forEach((t) => job.client.script(`alter table ${t} ${state} trigger user`));
    triggers('disable');
    run('reset.sql');
    assert.deepEqual(Object.entries(rows()).filter(([, n]) => n), [['IBMI_PROFILE', 1]]);
    triggers('enable');
    run('seed-catalog.sql');
    run('seed-core.sql');
    job.client.script('commit');
    assert.deepEqual(rows(), { ...seeded, IBMI_PROFILE: 1 });
    assert.equal(deposit().reference, first.reference);
  } finally { job.close(); }
});

// The server hands over a parsed document, so only a program that calls the gate itself can send such a name.
test('a field name that is written with escapes is refused and audited, without the name of the field', () => {
  const job = engine.session();
  try {
    const send = (name) => job.execute({ operation: 'CASH_DEPOSIT', channel: 'TELLER', userId: 'TELLER01', requestKey: 'ESCAPED-00000001', payload: `{"accountNo":"001400000001","${name}":"100000.00"}` }).envelope;
    const refused = send('\\u0061mount');
    assert.deepEqual([refused.status, refused.error.symbol, refused.error.field ?? null], ['REJECTED', 'VALIDATION_FAILED', null]);
    assert.deepEqual(job.query(`select outcome from v_audit where correlation_id = '${refused.correlationId}'`).map((r) => r.outcome), ['REJECTED']);
    assert.equal(send('amount').status, 'POSTED');
  } finally { job.close(); }
});

test('the README names every program that the gate does not bring in, and counts the CL programs and display files', () => {
  const readme = readFileSync(path.join(REPO, 'tools/rpgrun/README.md'), 'utf8');
  const { project, modules } = engine;
  const others = project.modules.filter((m) => m.program && !modules.includes(m)).map((m) => m.name);
  assert.ok(others.length > 10);
  assert.deepEqual(others.filter((name) => !new RegExp(`\\b${name}\\b`).test(readme)), []);
  const section = /^### Not interpreted at all$([\s\S]*?)^### /m.exec(readme)[1];
  assert.deepEqual(['CL programs', 'display files'].map((what) => Number(new RegExp(`(\\d+) ${what}`).exec(section)[1])), ['.clle', '.dspf'].map((e) => project.of(e).length));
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

test('a refused command answers and is audited in spite of a lock conflict at any statement', () => {
  const run = new FaultRun(engine, contracts, { scenario: 'SC-001-bandung-transfer', step: 'transfer' });
  try {
    run.payload = { ...run.payload, amount: '999999999.00' };
    const clean = run.execute();
    assert.equal(clean.answer.key, 'REJECTED:INSUFFICIENT_FUNDS');
    assert.ok(clean.seen.some((s) => s.pos.file.endsWith('nxaudit.sqlrpgle') && engine.parsed(s).t === 'insert'));
    assert.deepEqual(run.disturb(clean, ['conflict', 'conflict in a trigger']).findings, []);
  } finally { run.close(); }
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
