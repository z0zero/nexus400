// Rules of SPEC sections 1, 4 and 5 about answers and stored records that the compared documents do not show.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { REPO } from './helpers.mjs';

let server;
let engine;
let job;
let keys = 0;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server }); job = engine.session(); });
after(() => { job.close(); server.stop(); });

const newKey = () => `ANSWER-${String(++keys).padStart(8, '0')}`;
const command = (userId, operation, payload, { channel = 'TELLER', key = newKey() } = {}) => job.execute({ operation, userId, channel, requestKey: key, payload }).envelope;
const outcome = ({ status, error }) => [error?.symbol ?? status, error?.field ?? null];
const one = (query) => job.query(query)[0];
const storedPayload = (approvalId) => one(`select payload_json as p from v_approval where approval_id = '${approvalId}'`).p;

const refusals = (userId, operation, cases) => {
  for (const [payload, symbol, field] of cases) assert.deepEqual(outcome(command(userId, operation, payload)), [symbol, field], JSON.stringify(payload).slice(0, 200));
};

test('of several wrong fields the answer names an unknown one, then the first of the catalogue, and an amount last', () => {
  const good = { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000.00' };
  refusals('TELLER01', 'TRANSFER_INTERNAL', [
    [{ amount: 'x', toAccountNo: 5, note: 'a', remark: 'b' }, 'VALIDATION_FAILED', 'note'],
    [{ amount: 'x', toAccountNo: 5 }, 'VALIDATION_FAILED', 'fromAccountNo'],
    [{ ...good, amount: 'x', narrative: 'a'.repeat(141) }, 'VALIDATION_FAILED', 'narrative'],
    [{ ...good, amount: 'x' }, 'AMOUNT_INVALID', 'amount'],
    [{ ...good, amount: '9'.repeat(3000) }, 'AMOUNT_INVALID', 'amount'],
    [{ ...good, toAccountNo: 'a'.repeat(3000) }, 'VALIDATION_FAILED', 'toAccountNo'],
  ]);
});

test('an unknown field is named only when a field could have its name, and one without a value does not count', () => {
  const good = { cifNo: '0019999999', riskRating: 'LOW' };
  refusals('CSR01', 'CIF_UPDATE', [
    ...['note', 'a'.repeat(40), 'X1'].map((name) => [{ ...good, [name]: 1 }, 'VALIDATION_FAILED', name]),
    ...['', 'a b', 'a'.repeat(41), 'né', 'a"b', 'a\\b', '<b>'].map((name) => [{ [name]: 1, ...good }, 'VALIDATION_FAILED', null]),
    ...[null, '', ' \t\r\n '].map((value) => [{ ...good, note: value }, 'CUSTOMER_NOT_FOUND', 'cifNo']),
    [{ ...good, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`empty${i}`, null])) }, 'CUSTOMER_NOT_FOUND', 'cifNo'],
    [{ ...good, note: '\\t' }, 'VALIDATION_FAILED', 'note'],
  ]);
});

test('a wrong field of a list is a path with the index from zero, and the list comes before its lines', () => {
  const line = { accountNo: '001400000001', amount: '1000.00' };
  const payroll = (...lines) => ({ fromAccountNo: '001410000001', batchName: 'Synthetic', lines });
  refusals('BACKOFC01', 'PAYROLL_BATCH', [
    [{ ...payroll(), lines: 'x' }, 'VALIDATION_FAILED', 'lines'],
    [{ ...payroll(), lines: {} }, 'VALIDATION_FAILED', 'lines'],
    [payroll(), 'VALIDATION_FAILED', 'lines'],
    [payroll({}, ...Array(500).fill(line)), 'VALIDATION_FAILED', 'lines'],
    [{ ...payroll({}), batchName: 7 }, 'VALIDATION_FAILED', 'batchName'],
    [payroll(line, 'x'), 'VALIDATION_FAILED', 'lines[1]'],
    [payroll(line, null), 'VALIDATION_FAILED', 'lines[1]'],
    [payroll(line, [line]), 'VALIDATION_FAILED', 'lines[1]'],
    [payroll(line, { ...line, text: 'a'.repeat(9000) }), 'VALIDATION_FAILED', 'lines[1]'],
    [payroll(line, { note: 1 }), 'VALIDATION_FAILED', 'lines[1].note'],
    [payroll({ ...line, amount: 'x' }, { ...line, accountNo: {} }), 'VALIDATION_FAILED', 'lines[1].accountNo'],
    [payroll(line, { ...line, accountNo: 'a'.repeat(3000) }), 'VALIDATION_FAILED', 'lines[1].accountNo'],
    [payroll(line, { ...line, amount: 5 }, { ...line, amount: 'x' }), 'AMOUNT_INVALID', 'lines[1].amount'],
    [payroll(...Array(12).fill(line), { ...line, accountNo: 'NOPE' }), 'ACCOUNT_NOT_FOUND', 'lines[12].accountNo'],
  ]);
});

test('a stored request shows money with two decimals and text as it was entered, and both spellings are one request', () => {
  const payload = { fromAccountNo: ' 003410000001 ', rail: 'RTGS', toBank: 'Bank "A" \\ B', toAccountNo: '7700000001', beneficiaryName: ' 007.50 é ', amount: '0300000000' };
  const key = newKey();
  const asked = command('TELLER31', 'EXTERNAL_TRANSFER', payload, { key });
  assert.equal(asked.status, 'PENDING_APPROVAL');
  assert.deepEqual(JSON.parse(storedPayload(asked.approvalId)), { amount: '300000000.00', beneficiaryName: '007.50 é', fromAccountNo: '003410000001', rail: 'RTGS', toAccountNo: '7700000001', toBank: 'Bank "A" \\ B' });
  const again = command('TELLER31', 'EXTERNAL_TRANSFER', { ...payload, amount: '300000000.0' }, { key });
  assert.deepEqual([again.replayed, again.approvalId], [true, asked.approvalId]);
  assert.deepEqual(outcome(command('TELLER31', 'EXTERNAL_TRANSFER', { ...payload, amount: '300000000.001' }, { key })), ['IDEMPOTENCY_KEY_REUSED', 'requestKey']);

  const lines = [{ accountNo: '001400000001', amount: '1000' }, { amount: '02000.5', accountNo: '001400000002' }];
  const refused = command('BACKOFC01', 'PAYROLL_BATCH', { fromAccountNo: '001410000001', batchName: '0100', lines });
  assert.deepEqual(outcome(refused), ['AMOUNT_SCALE', 'lines[1].amount']);
  const payroll = command('BACKOFC01', 'PAYROLL_BATCH', { fromAccountNo: '001410000001', batchName: '0100', lines: [lines[0], { ...lines[1], amount: '02000' }] });
  assert.deepEqual(JSON.parse(storedPayload(payroll.approvalId)), { batchName: '0100', fromAccountNo: '001410000001', lines: [{ accountNo: '001400000001', amount: '1000.00' }, { accountNo: '001400000002', amount: '2000.00' }] });
});

test('a parameter is kept in the one form of its type', () => {
  for (const [key, value, kept] of [['tax.interest.ratePercent', '010.5', '10.500000'], ['tax.interest.ratePercent', '0', '0.000000'], ['risk.largeCash.idr', '0400000000', '400000000.00'], ['fx.rate.maxAgeDays', '007', '7'], ['fx.rate.maxAgeDays', '000', '0']]) {
    const asked = command('ADMIN01', 'PARAMETER_UPDATE', { key, value, reason: 'Rate review' });
    assert.equal(JSON.parse(storedPayload(asked.approvalId)).value, value);
    assert.equal(command('ADMIN02', 'APPROVE', { approvalId: asked.approvalId }).status, 'COMPLETED');
    assert.equal(one(`select parameter_value as v from v_parameter where parameter_key = '${key}'`).v, kept);
  }
});

test('a customer without an e-mail address or phone has none, and an empty text is not stored', () => {
  const customer = { name: 'Synthetic Person', type: 'INDIVIDUAL', branch: '001', riskRating: 'LOW' };
  const contacts = ({ result }) => one(`select email, phone from v_customer where cif_no = '${result.cifNo}'`);
  assert.deepEqual(contacts(command('CSR01', 'CIF_CREATE', { ...customer, email: ' ' })), { email: null, phone: null });
  const known = command('CSR01', 'CIF_CREATE', { ...customer, phone: '000-0000' });
  assert.deepEqual(contacts(known), { email: null, phone: '000-0000' });
  assert.equal(command('CSR01', 'CIF_UPDATE', { cifNo: known.result.cifNo, email: 'person@example.invalid' }).status, 'COMPLETED');
  assert.deepEqual(contacts(known), { email: 'person@example.invalid', phone: '000-0000' });
});

test('an approval is decided before its journal is posted, and approving gives no reason', () => {
  const asked = command('TELLER31', 'EXTERNAL_TRANSFER', { rail: 'RTGS', fromAccountNo: '003410000001', toBank: 'Synthetic Bank', toAccountNo: '7700000001', beneficiaryName: 'Synthetic Beneficiary', amount: '300000000.00' });
  assert.equal(command('BRMGR31', 'APPROVE', { approvalId: asked.approvalId }).status, 'POSTED');
  const times = one(`select (a.requested_at <= a.decided_at and a.decided_at <= j.posted_at)::text as ordered, a.decision_reason from v_approval a join v_journal j on j.reference = a.reference where a.approval_id = '${asked.approvalId}'`);
  assert.deepEqual(times, { ordered: 'true', decision_reason: null });
});

test('the request to close an empty account has an amount of zero', () => {
  const opened = command('CSR01', 'ACCOUNT_OPEN', { cifNo: '0010000003', productCode: 'SAV-REG', currency: 'IDR', branch: '001' });
  const { approvalId } = command('CSR01', 'ACCOUNT_CLOSE', { accountNo: opened.result.accountNo, reason: 'Customer request' });
  assert.equal(one(`select amount::text as amount from v_approval where approval_id = '${approvalId}'`).amount, '0.00');
});
