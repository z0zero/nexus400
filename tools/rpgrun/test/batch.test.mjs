// Batch runs that no contract scenario reaches. The expected values come from contracts/SPEC.md.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { FaultRun } from '../src/faults.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { Contracts, openDay } from '../src/scenario.mjs';
import { overtaken, REPO } from './helpers.mjs';

const contracts = new Contracts(path.join(REPO, 'contracts'));
const DEPOSIT = '001500000001';
const TODAY = '2026-01-30';

let server;
let engine;
let keys = 0;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server }); });
after(() => server.stop());

const command = (job, userId, operation, payload, more = {}) => job.execute({ operation, userId, channel: 'TELLER', requestKey: `BATCH-${String(++keys).padStart(8, '0')}`, payload, ...more }).envelope;
const batch = (job, kind, businessDate, more) => command(job, 'OPER01', 'BATCH_RUN', { kind, businessDate, ...more });
const closeTill = (job) => assert.equal(command(job, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' }).status, 'POSTED');
const items = (envelope, step) => envelope.result.steps.find((s) => s.step === step).itemCount;
const exceptions = (job) => job.query("select exception_type || ' ' || exception_status as x from v_exception order by exception_id").map((r) => r.x);
const accruals = (job) => job.query("select j.business_date::text || ' ' || l.branch_code || '/' || l.gl_code || ' ' || l.dr_cr || ' ' || l.amount as x from v_journal j join v_journal_line l on l.journal_no = j.journal_no where j.txn_code = 'ACT' and j.request_key is null order by l.journal_no, l.line_no").map((r) => r.x);
const deposit = (job) => Object.values(job.query(`select accrued_interest::text as a, accrued_posted::text as b from v_account where account_no = '${DEPOSIT}'`)[0]);

test('an accrual that shrinks because the day lies before the seeded ones changes the sides of its journal', () => {
  const job = engine.session();
  try {
    openDay(job, '2026-01-28');
    const seeded = accruals(job).length;
    closeTill(job);
    // 10000000 at 3.25 percent: 27 days until 2026-01-29 give 24041.095890, and the seed has booked 24932.
    assert.equal(batch(job, 'EOD', '2026-01-28').status, 'COMPLETED');
    assert.deepEqual(accruals(job).slice(seeded), ['2026-01-28 001/2100 D 891.00', '2026-01-28 001/5020 C 891.00']);
    assert.deepEqual(deposit(job), ['24041.095890', '24041.00']);
    // The next day brings it back to the figures of the seed, with the usual sides.
    assert.equal(batch(job, 'SOD', '2026-01-29').status, 'COMPLETED');
    assert.equal(batch(job, 'EOD', '2026-01-29').status, 'COMPLETED');
    assert.deepEqual(accruals(job).slice(seeded + 2), ['2026-01-29 001/5020 D 891.00', '2026-01-29 001/2100 C 891.00']);
    assert.deepEqual(deposit(job), ['24931.506849', '24932.00']);
    assert.equal(command(job, 'OPER01', 'RECONCILE', {}).status, 'COMPLETED');
  } finally { job.close(); }
});

/** An end of day in which another job acts between the search of a step and its first lock. */
const overtakenEod = (procedure, act, use) => overtaken(engine, { file: 'nxbeod.sqlrpgle', procedure, kind: 'open' }, act, use);

const PAYMENT = { rail: 'BIFAST', fromAccountNo: '001400000001', toBank: 'Synthetic Bank', beneficiaryName: 'Synthetic Beneficiary', amount: '1000000.00' };

test('no answer at once and none until the end of day open the same exception at head office', () => {
  const job = engine.session();
  try {
    command(job, 'TELLER01', 'EXTERNAL_TRANSFER', { ...PAYMENT, toAccountNo: '7700000888' });
    command(job, 'TELLER01', 'EXTERNAL_TRANSFER', { ...PAYMENT, toAccountNo: '7700000001' }, { fault: 'AFTER_OUTGOING_COMMIT' });
    closeTill(job);
    // The step counts the day and each order.
    const run = batch(job, 'EOD', TODAY);
    assert.deepEqual([run.status, items(run, 'PRECHECK')], ['COMPLETED', 2]);
    const found = job.query('select exception_type, exception_status, branch_code, amount::text as amount, currency, detail from v_exception order by exception_id');
    const expected = { exception_type: 'RAIL_TIMEOUT', exception_status: 'OPEN', branch_code: '000', amount: '1000000.00', currency: 'IDR', detail: 'No answer from the rail.' };
    assert.deepEqual(found.map((r) => ({ ...r })), [expected, expected]);
  } finally { job.close(); }
});

test('an order that was answered after the search of the end of day keeps its status', () => {
  const settle = (other) => other.client.script("update payment_order set status = 'SETTLED', resolved_at = created_at, settlement_journal_no = (select max(journal_no) from journal where txn_code = 'ACT')");
  overtakenEod('sweepOrders', settle, (job, settled) => {
    const sent = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', { ...PAYMENT, toAccountNo: '7700000001' }, { fault: 'AFTER_OUTGOING_COMMIT' });
    assert.equal(sent.result.orderStatus, 'SENT');
    closeTill(job);
    const run = batch(job, 'EOD', TODAY);
    settled();
    assert.equal(run.status, 'COMPLETED');
    assert.equal(items(run, 'PRECHECK'), 1);
    assert.deepEqual(job.query('select order_status from v_payment_order').map((r) => r.order_status), ['SETTLED']);
    // The invented settlement has no entry in the clearing account, which the reconciliation reports.
    assert.deepEqual(exceptions(job), ['CLEARING OPEN']);
  });
});

test('a request that was rejected after the search of the end of day does not expire', () => {
  let approvalId;
  const reject = (other) => command(other, 'BRMGR01', 'REJECT', { approvalId, reason: 'Not agreed' });
  overtakenEod('nxExpireApprovals', reject, (job, rejected) => {
    ({ approvalId } = command(job, 'CSR01', 'ACCOUNT_RESTRICT', { accountNo: '001400000002', restriction: 'DEBIT', reason: 'Customer request' }));
    closeTill(job);
    const run = batch(job, 'EOD', TODAY);
    assert.equal(rejected().result?.approvalStatus, 'REJECTED');
    assert.equal(run.status, 'COMPLETED');
    assert.equal(items(run, 'EXPIRE_APPROVALS'), 0);
    assert.deepEqual(Object.values(job.query('select approval_status, checker from v_approval')[0]), ['REJECTED', 'BRMGR01']);
  });
});

test('an account that was used after the search of the end of day stays active', () => {
  const use = (other) => other.client.script("update account set last_customer_txn_on = date '2026-01-30' where account_no = '002400000002'");
  overtakenEod('nxDormancy', use, (job, used) => {
    job.client.script("update account set last_customer_txn_on = date '2025-01-01' where account_no = '002400000002'");
    closeTill(job);
    const run = batch(job, 'EOD', TODAY);
    used();
    assert.equal(run.status, 'COMPLETED');
    assert.equal(items(run, 'DORMANCY'), 0);
    assert.deepEqual(job.query("select account_status from v_account where account_no = '002400000002'").map((r) => r.account_status), ['ACTIVE']);
  });
});

test('a command that is refused while the audit records are hashed is audited and belongs to the next seal', () => {
  let refused;
  const refuse = (other) => {
    other.client.script("set lock_timeout = '50ms'");
    refused = command(other, 'TELLER01', 'CASH_DEPOSIT', { accountNo: '001400000001', amount: '1.00' });
    return refused.error.symbol;
  };
  overtaken(engine, { file: 'nxbseal.sqlrpgle', procedure: 'digestRecords', kind: 'open' }, refuse, (job, symbol) => {
    closeTill(job);
    assert.equal(batch(job, 'EOD', TODAY).status, 'COMPLETED');
    assert.equal(symbol(), 'BUSINESS_DAY_CLOSED');
    const [record] = job.query(`select audit_no::text as n from v_audit where correlation_id = '${refused.correlationId}'`);
    const [seal] = job.query('select last_audit_no::text as n from v_audit_seal order by business_date desc limit 1');
    assert.ok(record && Number(record.n) > Number(seal.n), JSON.stringify([record, seal]));
  });
});

test('the run lock is held over every commit and attempt of a batch command and is free afterwards', () => {
  const held = [];
  const job = engine.session({ trace: ({ pos }) => { if (pos.file.endsWith('nxctx.sqlrpgle') && commits.has(pos.line)) held.push(job.system.locks.get('NXBCHRUN') ?? 0); } });
  const commits = new Set(engine.modules.find((m) => m.file.endsWith('nxctx.sqlrpgle')).env.embedded.statements.filter((i) => i.sql.t === 'commit').map((i) => i.stmt.pos.line));
  try {
    closeTill(job);
    held.length = 0;
    // The commit of the gate that completes the run meets a conflict, so the gate starts again.
    let stored = 0;
    job.machine.sql.intercept = (s) => (s.pos.file.endsWith('nxidem.sqlrpgle') && engine.parsed(s).t === 'insert' && ++stored === 1 ? { code: -913, state: '57033' } : null);
    assert.equal(batch(job, 'EOD', TODAY).status, 'COMPLETED');
    assert.equal(stored, 2);
    assert.ok(held.length > 10 && held.every((n) => n === 1), held.join());
    assert.equal(job.system.locks.get('NXBCHRUN'), 0);
  } finally { job.close(); }
});

test('the start of a step and the record of a failure are repeated after a lock conflict', () => {
  const run = new FaultRun(engine, contracts, { scenario: 'SC-014-batch-restart', step: 'eod-fails' });
  try {
    const clean = run.execute();
    assert.equal(clean.answer.key, 'FAILED:BATCH_STEP_FAILED');
    const places = clean.seen.map((s, i) => ({ i, s })).filter(({ s }) => s.pos.file.endsWith('nxbctl.sqlrpgle') && engine.parsed(s).t === 'update');
    assert.ok(places.length > 5);
    for (const { i } of [places[0], places.at(-2), places.at(-1)]) assert.deepEqual(run.outcome('conflict', i, clean), []);
  } finally { run.close(); }
});
