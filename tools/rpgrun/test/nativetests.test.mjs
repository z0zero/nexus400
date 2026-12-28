// The RPG programs that test the engine on an IBM i must themselves tell right from wrong.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { NativeTests } from '../src/nativetests.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { Contracts } from '../src/scenario.mjs';
import { REPO } from './helpers.mjs';

const TRANSFER = { scenario: 'SC-001', businessDate: '' };
const contracts = new Contracts(path.join(REPO, 'contracts'));
let server;
let tests;
before(() => { server = new PgServer(); tests = new NativeTests(new Engine({ root: path.join(REPO, 'native/ibmi'), server, tests: true })); });
after(() => server.stop());

test('NXTNEXT names every contract scenario with its business date', () => {
  const expected = contracts.ids.map((id) => ({ scenario: id.slice(0, 6), businessDate: contracts.scenario(id).seedOverrides?.businessDate ?? '' }));
  assert.deepEqual(tests.scenarios(), expected);
  assert.deepEqual(tests.scenarios('SC-029'), expected.filter((t) => t.scenario === 'SC-029'));
  assert.deepEqual(tests.scenarios('SC-999'), []);
});

test('NXTST01 passes a scenario, also one with its own business date and one in ten jobs', () => {
  assert.deepEqual(tests.run(TRANSFER), { outcome: 'passed', lines: ['ok - SC-001 Bandung transfer with reversal and re-entry'] });
  assert.equal(tests.run({ scenario: 'SC-033', businessDate: '2026-02-02' }).outcome, 'passed');
  assert.deepEqual(tests.run({ scenario: 'SC-005', businessDate: '' }, 10), { outcome: 'passed', lines: ['ok - SC-005 in 10 jobs'] });
});

test('NXTST01 reports a wrong balance, a missing fact and a surplus one', () => {
  const fact = (change) => tests.run(TRANSFER, 1, { prepare: (s) => s.client.script(change) });
  const balance = fact("update test_fact set fact_value = replace(fact_value, '12000000.00', '12000001.00')::bpchar where scenario = 'SC-001' and kind = 'ACCOUNT' and item = '001400000001'");
  assert.equal(balance.outcome, 'failed');
  assert.match(balance.lines[0], /^not ok - SC-001/);
  assert.ok(balance.lines.slice(1).some((l) => l.includes('001400000001')), balance.lines.join('\n'));
  assert.equal(fact("delete from test_fact where scenario = 'SC-001' and kind = 'JOURNAL' and item = 'J1'").outcome, 'failed');
  assert.equal(fact("insert into test_fact (scenario, side, kind, item, fact_value) values ('SC-001', 'E', 'JOURNAL', 'J9', 'TRF')").outcome, 'failed');
});

test('a scenario without data in the test tables ends the test program', () => {
  const r = tests.run({ scenario: 'SC-999', businessDate: '' });
  assert.equal(r.outcome, 'failed');
  assert.match(r.lines[0], /SC-999/);
});
