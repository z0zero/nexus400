// RECONCILE. The scenarios only see checks that pass, so these tests change the data behind the back of the gate.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { REPO } from './helpers.mjs';

let server;
let engine;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server }); });
after(() => server.stop());

const reconcile = (job) => job.execute({ operation: 'RECONCILE', userId: 'OPER01', channel: 'TELLER', requestKey: 'RECON-00000001', payload: {} }).envelope;

/** The checks that fail after `change`, with their differences. */
function failing(change) {
  const job = engine.session();
  try {
    job.client.script(`set session_replication_role = replica; ${change}; set session_replication_role = origin`);
    const answer = reconcile(job);
    assert.equal(answer.status, 'COMPLETED');
    return Object.fromEntries(answer.result.checks.filter((c) => c.result === 'FAIL').map((c) => [c.check, c.difference]));
  } finally { job.close(); }
}

const line = (branch, gl, side, amount, currency = 'IDR') => `insert into journal_line (journal_no, line_no, business_date, branch_code, gl_code, currency, dr_cr, amount)
  select max(journal_no), 90 + ${side === 'D' ? 1 : 2}, max(business_date), '${branch}', '${gl}', '${currency}', '${side}', ${amount} from journal`;

test('the seed agrees', () => assert.deepEqual(failing('select 1'), {}));

test('each check finds its own difference', () => {
  assert.deepEqual(failing(line('001', '5010', 'D', 11)), { TRIAL_BALANCE: '11.00' });
  assert.deepEqual(failing(`${line('001', '1900', 'D', 12)}; ${line('001', '5010', 'C', 12)}`), { INTERBRANCH: '12.00' });
  assert.deepEqual(failing("update account set ledger_balance = ledger_balance + 13 where account_no = '001400000001'"), { SUBLEDGER: '13.00' });
  assert.deepEqual(failing("update till set cash_out = cash_out + 14 where status = 'OPEN' and till_id = (select min(till_id) from till where status = 'OPEN')"), { TILL: '14.00' });
  assert.deepEqual(failing("update account set accrued_posted = accrued_posted + 15 where account_no = '001400000001'"), { INTEREST_PAYABLE: '15.00' });
  assert.deepEqual(failing(`${line('001', '1210', 'D', 16)}; ${line('001', '5010', 'C', 16)}`), { LOAN_INTEREST: '16.00' });
  assert.deepEqual(failing(`${line('001', '2310', 'C', 17)}; ${line('001', '5010', 'D', 17)}`), { CLEARING: '17.00' });
  assert.deepEqual(failing(`${line('001', '2300', 'C', 18)}; ${line('001', '5010', 'D', 18)}`), { SUSPENSE: '18.00' });
});

test('differences of two groups add up and do not cancel each other', () => {
  assert.deepEqual(failing(`${line('001', '5010', 'D', 11)}; ${line('002', '5010', 'C', 11)}`), { TRIAL_BALANCE: '22.00' });
});

test('financial commands wait for one pass over the ledger, not for one per check', () => {
  const statements = new Map(engine.modules.flatMap((m) => (m.env.embedded?.statements ?? []).map((i) => [`${i.stmt.pos.file}:${i.stmt.pos.line}`, i.stmt.text])));
  const passes = [];
  const job = engine.session({ trace: ({ pos }) => { if (/\bJOURNAL_LINE\b/i.test(statements.get(`${pos.file}:${pos.line}`))) passes.push(pos.line); } });
  try {
    assert.equal(reconcile(job).status, 'COMPLETED');
    assert.equal(passes.length, 1);
    assert.equal(job.query('select count(*)::text as n from recon_ledger')[0].n, '0');
  } finally { job.close(); }
});
