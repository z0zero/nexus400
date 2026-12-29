// Paths of the payment operations that no contract scenario reaches. The expected values come from
// contracts/SPEC.md. A second job acts between two statements of the first one.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { overtaken, REPO } from './helpers.mjs';

const PAYER = '001400000001';
// The simulated rail decides by the last digits of the receiving account.
const ACCEPTED = '7700000001';
const REFUSED = '7700000999';
const SILENT = '7700000888';

let server;
let engine;
let keys = 0;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server }); });
after(() => server.stop());

const command = (job, userId, operation, payload, { channel = 'TELLER', key = `PATH-${String(++keys).padStart(8, '0')}` } = {}) => job.execute({ operation, userId, channel, requestKey: key, payload }).envelope;
const transfer = (toAccountNo, more = {}) => ({ rail: 'BIFAST', fromAccountNo: PAYER, toBank: 'Synthetic Bank', toAccountNo, beneficiaryName: 'Synthetic Beneficiary', amount: '1000000.00', ...more });
const newestOrder = (job) => job.query('select order_id, order_status, reference, settlement_reference, adapter_message from v_payment_order order by created_at desc limit 1')[0];
const exceptions = (job) => job.query("select exception_type || ' ' || exception_status || ' ' || coalesce(resolved_by, '-') as x from v_exception order by exception_id").map((r) => r.x);
const lastJournal = (job) => Number(job.query('select max(journal_no)::text as n from v_journal')[0].n);
const journalsAfter = (job, no) => job.query(`select txn_code, origin_branch, channel, maker, checker, narrative, request_key, reversal_of, reference from v_journal where journal_no > ${no} order by journal_no`);
const codes = (journals) => journals.map((j) => j.txn_code);

/** Back office asks for the outcome and a second person approves it. */
function resolve(job, orderId, outcome) {
  const asked = command(job, 'BACKOFC01', 'ORDER_RESOLVE', { orderId, outcome });
  return [asked, command(job, 'BACKOFC02', 'APPROVE', { approvalId: asked.approvalId })];
}

/** Runs `use(job, value)` for a job whose rail answer arrives after `act(other job)`, which gives the value. */
const late = (act, use) => overtaken(engine, { file: 'nxrail.sqlrpgle', procedure: 'nxAskRail', kind: 'selectInto' }, act, use);

test('a refusal after staff settled the order is a mismatch, and a correction takes both journals back', () => {
  late((other) => resolve(other, newestOrder(other).order_id, 'SETTLED'), (job, staff) => {
    const start = lastJournal(job);
    const answer = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(REFUSED));
    assert.deepEqual(staff().map((e) => e.status), ['PENDING_APPROVAL', 'POSTED']);
    const settled = newestOrder(job);
    assert.deepEqual([answer.status, answer.result.orderStatus, answer.reference], ['POSTED', 'SENT', settled.reference]);
    assert.deepEqual([settled.order_status, settled.adapter_message], ['SETTLED', 'Rejected by the receiving bank.']);
    assert.deepEqual(exceptions(job), ['RAIL_MISMATCH OPEN -']);
    assert.deepEqual(codes(journalsAfter(job, start)), ['EXO', 'EXS']);

    const refusal = (userId, outcome) => command(job, userId, 'ORDER_RESOLVE', { orderId: settled.order_id, outcome }).error?.symbol;
    assert.equal(refusal('TELLER01', 'REJECTED'), 'FORBIDDEN');
    assert.equal(refusal('BACKOFC01', 'SETTLED'), 'ORDER_NOT_IN_DOUBT');

    const [, approved] = resolve(job, settled.order_id, 'REJECTED');
    assert.deepEqual([approved.status, approved.result.orderStatus, approved.result.approvalStatus], ['POSTED', 'REJECTED', 'APPROVED']);
    const [sent, settlement, ...reversals] = journalsAfter(job, start);
    assert.deepEqual(reversals.map((j) => [j.txn_code, j.reversal_of]), [['REV', settlement.reference], ['REV', sent.reference]]);
    assert.deepEqual([...new Set([sent, settlement, ...reversals].map((j) => j.narrative))], ['Synthetic Beneficiary']);
    const corrected = newestOrder(job);
    assert.deepEqual([corrected.order_status, corrected.settlement_reference, approved.reference], ['REJECTED', reversals[1].reference, reversals[1].reference]);
    assert.deepEqual(exceptions(job), ['RAIL_MISMATCH RESOLVED BACKOFC01']);
    assert.deepEqual(job.query('select resolution_note from v_exception'), [{ resolution_note: null }]);
    assert.equal(refusal('BACKOFC01', 'REJECTED'), 'ORDER_NOT_IN_DOUBT');

    const reconciled = command(job, 'OPER01', 'RECONCILE', {});
    assert.equal(reconciled.status, 'COMPLETED');
    assert.ok(reconciled.result.checks.length > 0);
    assert.deepEqual(reconciled.result.checks.filter((c) => c.result !== 'PASS'), []);
  });
});

test('an acceptance after staff refunded the order is a mismatch that nobody can settle again', () => {
  late((other) => resolve(other, newestOrder(other).order_id, 'REJECTED'), (job, staff) => {
    const start = lastJournal(job);
    const answer = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(ACCEPTED));
    assert.deepEqual(staff().map((e) => e.status), ['PENDING_APPROVAL', 'POSTED']);
    assert.deepEqual([answer.status, answer.result.orderStatus], ['POSTED', 'SENT']);
    const order = newestOrder(job);
    assert.deepEqual([order.order_status, order.adapter_message], ['REJECTED', 'Accepted by the receiving bank.']);
    assert.deepEqual(exceptions(job), ['RAIL_MISMATCH OPEN -']);
    assert.deepEqual(codes(journalsAfter(job, start)), ['EXO', 'REV']);
    for (const outcome of ['SETTLED', 'REJECTED']) assert.equal(command(job, 'BACKOFC01', 'ORDER_RESOLVE', { orderId: order.order_id, outcome }).error?.symbol, 'ORDER_NOT_IN_DOUBT');
  });
});

for (const [name, toAccountNo, outcome] of [['the same acceptance', ACCEPTED, 'SETTLED'], ['the same refusal', REFUSED, 'REJECTED'], ['no answer', SILENT, 'SETTLED']]) {
  test(`${name} after staff resolved the order changes nothing more`, () => {
    late((other) => resolve(other, newestOrder(other).order_id, outcome), (job, staff) => {
      const start = lastJournal(job);
      assert.equal(command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(toAccountNo)).status, 'POSTED');
      assert.deepEqual(staff().map((e) => e.status), ['PENDING_APPROVAL', 'POSTED']);
      assert.equal(newestOrder(job).order_status, outcome);
      assert.deepEqual(exceptions(job), []);
      assert.equal(journalsAfter(job, start).length, 2);
    });
  });
}

for (const [dayState, orderStatus] of [['CLOSING', 'SENT'], ['CLOSING', 'IN_DOUBT'], ['OPEN', 'IN_DOUBT']]) {
  test(`an answer for an order that is ${orderStatus} on a day that is ${dayState} is kept for staff`, () => {
    late((other) => {
      other.client.script(`update business_day set day_state = '${dayState}'`);
      other.client.script(`update payment_order set status = '${orderStatus}'`);
      other.client.script('commit');
    }, (job, acted) => {
      const start = lastJournal(job);
      const answer = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(ACCEPTED));
      acted();
      assert.deepEqual([answer.status, answer.result.orderStatus], ['POSTED', 'SENT']);
      const order = newestOrder(job);
      assert.deepEqual([order.order_status, order.adapter_message], [orderStatus, 'Accepted by the receiving bank.']);
      assert.deepEqual(exceptions(job), []);
      assert.deepEqual(codes(journalsAfter(job, start)), ['EXO']);
    });
  });
}

/** Lets the business day stay locked for `conflicts` attempts of the second transaction and returns the number of times the rail was asked. */
function busyDay(job, conflicts) {
  const seen = { asked: 0, conflicts: 0 };
  let committed = false;
  job.machine.sql.intercept = (s) => {
    const sql = engine.parsed(s);
    if (sql.t === 'commit') committed = true;
    if (!committed) return null;
    if (/\bPAYMENT_ORDER o\b/.test(s.text)) seen.asked++;
    if (sql.q?.isolation !== 'RS' || !/\bBUSINESS_DAY\b/.test(s.text) || seen.conflicts >= conflicts) return null;
    seen.conflicts++;
    return { code: -913, state: '57033' };
  };
  return seen;
}

for (const [conflicts, orderStatus, codesAfter] of [[2, 'SETTLED', ['EXO', 'EXS']], [3, 'SENT', ['EXO']]]) {
  test(`an answer that meets ${conflicts} lock conflicts leaves the order ${orderStatus}, and the rail is asked once`, () => {
    const job = engine.session();
    try {
      const start = lastJournal(job);
      const seen = busyDay(job, conflicts);
      const answer = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(ACCEPTED), { key: 'REQ-BUSY-DAY-001' });
      job.machine.sql.intercept = null;
      assert.deepEqual(seen, { asked: 1, conflicts });
      assert.deepEqual([answer.status, answer.result.orderStatus], ['POSTED', orderStatus]);
      const order = newestOrder(job);
      assert.deepEqual([order.order_status, order.adapter_message], [orderStatus, 'Accepted by the receiving bank.']);
      assert.deepEqual(codes(journalsAfter(job, start)), codesAfter);
      const replayed = command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(ACCEPTED), { key: 'REQ-BUSY-DAY-001' });
      assert.deepEqual([replayed.replayed, replayed.result.orderStatus], [true, orderStatus]);
    } finally { job.close(); }
  });
}

const DEPOSIT = { accountNo: PAYER, amount: '50000.00', narrative: 'Synthetic deposit' };

test('a till that is closed after it was found takes no cash', () => {
  overtaken(engine, { file: 'nxcash.sqlrpgle', procedure: 'lockUserTill', kind: 'selectInto' }, (other) => command(other, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' }), (job, closing) => {
    const refused = command(job, 'TELLER01', 'CASH_DEPOSIT', DEPOSIT);
    assert.equal(closing().status, 'POSTED');
    assert.equal(refused.error?.symbol, 'TILL_NOT_OPEN');
    assert.deepEqual(job.query('select status, cash_in::text from till'), [{ status: 'CLOSED', cash_in: '0.00' }]);
  });
});

test('cash goes to the newest till of the user, also after the ninth', () => {
  const job = engine.session();
  try {
    job.client.script('alter sequence till_seq restart with 9');
    assert.equal(command(job, 'TELLER01', 'TILL_CLOSE', { countedAmount: '100000000.00' }).status, 'POSTED');
    assert.equal(command(job, 'TELLER01', 'TILL_OPEN', { amount: '1000000.00' }).status, 'POSTED');
    assert.equal(command(job, 'TELLER01', 'TILL_CLOSE', { countedAmount: '1000000.00' }).status, 'POSTED');
    assert.equal(command(job, 'TELLER01', 'TILL_OPEN', { amount: '1000000.00' }).status, 'POSTED');
    assert.equal(command(job, 'TELLER01', 'CASH_DEPOSIT', DEPOSIT).status, 'POSTED');
    assert.deepEqual(job.query("select till_id, cash_in::text from till where status = 'OPEN'"), [{ till_id: 'TL10', cash_in: '50000.00' }]);
  } finally { job.close(); }
});

test('a loan into the account of another customer is refused without a look at that customer', () => {
  const job = engine.session();
  try {
    const reads = [];
    job.machine.sql.intercept = (s) => { if (/\bCUSTOMER\b/.test(s.text)) reads.push(/\bjoin CUSTOMER\b/.test(s.text) ? 'owner' : 'borrower'); return null; };
    const loan = (settlementAccountNo) => { reads.length = 0; return command(job, 'LOANOFC01', 'LOAN_ORIGINATE', { cifNo: '0010000001', productCode: 'LN-ANN', principal: '10000000.00', termMonths: 12, settlementAccountNo }); };
    assert.equal(loan('001400000002').error?.symbol, 'PRODUCT_NOT_ELIGIBLE');
    assert.deepEqual(new Set(reads), new Set(['borrower']));
    assert.equal(loan(PAYER).status, 'PENDING_APPROVAL');
    assert.ok(reads.includes('owner'));
    assert.equal(loan('001499999999').error?.symbol, 'ACCOUNT_NOT_FOUND');
  } finally { job.close(); }
});

test('an order ends only under the lock of its payer, on which ACCOUNT_CLOSE relies', () => {
  const job = engine.session();
  const other = engine.session({ database: job.database });
  try {
    command(job, 'TELLER01', 'EXTERNAL_TRANSFER', transfer(SILENT));
    const { order_id: orderId, order_status: before } = newestOrder(job);
    const { approvalId } = command(job, 'BACKOFC01', 'ORDER_RESOLVE', { orderId, outcome: 'SETTLED' });
    const approve = () => command(job, 'BACKOFC02', 'APPROVE', { approvalId });
    job.client.script("set lock_timeout = '50ms'");
    job.client.script('commit');

    other.client.run(`select account_no from account where account_no = '${PAYER}' for update`);
    assert.equal(approve().error?.symbol, 'CONCURRENCY_EXHAUSTED');
    assert.equal(newestOrder(job).order_status, before);
    other.client.script('rollback');
    assert.equal(approve().status, 'POSTED');
    assert.equal(newestOrder(job).order_status, 'SETTLED');
  } finally { other.close(); job.close(); }
});

test('the journal of the rail carries the maker, checker and key of the approved request', () => {
  const job = engine.session();
  try {
    const start = lastJournal(job);
    const asked = command(job, 'TELLER31', 'EXTERNAL_TRANSFER', transfer(ACCEPTED, { rail: 'RTGS', fromAccountNo: '003410000001', amount: '300000000.00' }), { key: 'REQ-LARGE-000001' });
    const approved = command(job, 'BRMGR31', 'APPROVE', { approvalId: asked.approvalId }, { key: 'REQ-APPROVE-00001' });
    const [sent, settlement] = journalsAfter(job, start);
    assert.deepEqual([asked.status, approved.status, approved.reference], ['PENDING_APPROVAL', 'POSTED', sent.reference]);
    assert.deepEqual([approved.result.orderStatus, approved.result.approvalStatus], ['SETTLED', 'APPROVED']);
    assert.deepEqual([settlement.txn_code, settlement.maker, settlement.checker, settlement.request_key], ['EXS', 'TELLER31', 'BRMGR31', 'REQ-LARGE-000001']);
    assert.deepEqual([settlement.origin_branch, settlement.channel], [sent.origin_branch, sent.channel]);
    const stored = (key) => JSON.parse(job.query(`select result_json from v_request where request_key = '${key}'`)[0].result_json);
    assert.equal(stored('REQ-APPROVE-00001').result.orderStatus, 'SETTLED');
    assert.equal(stored('REQ-LARGE-000001').status, 'PENDING_APPROVAL');
  } finally { job.close(); }
});

test('an incoming credit for an account that cannot take it waits in suspense', () => {
  const job = engine.session();
  try {
    for (const [toAccountNo, reason] of [
      ['001400000002', null],
      ['001400000002X', 'ACCOUNT_NOT_FOUND'],
      ['0014000000020000', 'ACCOUNT_NOT_FOUND'],
      ['001400000002'.padEnd(140, '9'), 'ACCOUNT_NOT_FOUND'],
      ['éééééé', 'ACCOUNT_NOT_FOUND'],
      ['001500000001', 'PRODUCT_NOT_ELIGIBLE'],
      ['001420000001', 'CURRENCY_MISMATCH'],
    ]) {
      const answer = command(job, 'SVCCHNL', 'INCOMING_CREDIT', { rail: 'BIFAST', toAccountNo, amount: '1000.00', senderBank: '銀'.repeat(140), senderName: '😀'.repeat(140) }, { channel: 'RAIL' });
      assert.equal(answer.status, 'POSTED', `${toAccountNo}: ${JSON.stringify(answer.error)}`);
      const suspenseId = answer.result?.suspenseId;
      assert.equal(suspenseId ? job.query(`select reason from v_suspense where suspense_id = '${suspenseId}'`)[0].reason : null, reason, toAccountNo);
    }
    // The narrative is cut to its 140 characters, whatever their length in bytes is.
    assert.deepEqual(job.query("select distinct char_length(narrative)::text as n from v_journal where txn_code in ('EXI', 'SUS')").map((r) => r.n), ['140']);
  } finally { job.close(); }
});

test('a payroll of 500 lines is one balanced journal, and a refusal names its line', () => {
  const job = engine.session();
  try {
    const start = lastJournal(job);
    const employees = ['001400000001', '002400000001', '001400000002', '003400000001', '001400000003'];
    const lines = Array.from({ length: 500 }, (_, i) => ({ accountNo: employees[i % employees.length], amount: `${1000 + i}.00` }));
    const payroll = { fromAccountNo: '001410000001', batchName: 'Synthetic', lines };
    const asked = command(job, 'BACKOFC01', 'PAYROLL_BATCH', payroll);
    const approved = command(job, 'BRMGR01', 'APPROVE', { approvalId: asked.approvalId });
    assert.deepEqual([asked.status, approved.status], ['PENDING_APPROVAL', 'POSTED']);
    // One debit, 500 credits, two lines for the fee and three between the branches.
    assert.deepEqual(job.query(`select sum(case dr_cr when 'D' then amount else -amount end)::text as difference, count(*)::text as lines from v_journal_line where journal_no > ${start}`), [{ difference: '0.00', lines: '506' }]);
    const wrong = { ...payroll, lines: [...lines.slice(0, 41), { accountNo: '001400000002', amount: '1.50' }, { accountNo: 'NOPE', amount: '1.00' }] };
    const { error } = command(job, 'BACKOFC01', 'PAYROLL_BATCH', wrong);
    assert.deepEqual([error.symbol, error.field], ['AMOUNT_SCALE', 'lines[41].amount']);
  } finally { job.close(); }
});
