// NXBSEND and the screen helpers of NXSCREEN, which the batch and the 5250 programs use to reach the gate.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Engine } from '../src/engine.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { REPO } from './helpers.mjs';

const SEND = 'nxbsend.pgm.sqlrpgle';
const TODAY = '2026-01-30';

let server;
let engine;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server, callers: [SEND, 'nxscreen.sqlrpgle'] }); });
after(() => server.stop());

/** Runs the end of day with NXBSEND, as NXBRUN does. An SQL statement that matches `inUse` meets a lock. */
function send({ profile = true, inUse } = {}) {
  const job = engine.session();
  try {
    if (profile) job.client.script("insert into ibmi_profile (profile_name, user_id) values ('STANDIN', 'OPER01'); commit");
    job.execute({ operation: 'TILL_CLOSE', userId: 'TELLER01', channel: 'TELLER', requestKey: 'CALLER-TILL-CLOSE', payload: { countedAmount: '100000000.00' } });
    job.caller.machine.sql.intercept = (s) => (inUse?.test(s.text) ? { code: -913, state: '57033' } : null);
    const [, , outcome, code, state, text] = job.callProgram(SEND, ['EOD', TODAY, '', '', '', '']);
    return { answer: [outcome, code, state, text], messages: job.system.log.filter((m) => m.id?.startsWith('NXS')).map((m) => m.id) };
  } finally { job.close(); }
}

test('the profile of the job decides who runs the batch, and the answer tells the state of the run', () => {
  assert.deepEqual(send(), { answer: ['COMPLETED', '', 'COMPLETED', 'Run BR1 is COMPLETED, attempt 1.'], messages: [] });
});

test('a profile without an application user sends nothing', () => {
  assert.deepEqual(send({ profile: false }), { answer: ['UNKNOWN', '', '', 'The application user of the job is not known, see the job log.'], messages: ['NXS0008'] });
});

test('a lock conflict is not reported as a missing record', () => {
  assert.deepEqual(send({ inUse: /\bIBMI_PROFILE\b/ }), { answer: ['UNKNOWN', '', '', 'The application user of the job is not known, see the job log.'], messages: ['NXS0025'] });
  assert.deepEqual(send({ inUse: /\bV_BATCH_RUN\b/ }), { answer: ['COMPLETED', '', '', 'The run could not be read, SQL -913.'], messages: [] });
});

test('the gate commits and rolls back only its own transaction, not that of its caller', () => {
  const job = engine.session();
  const { client } = job.caller;
  const rows = () => Number(client.run('select count(*) from ibmi_profile').rows[0][0]);
  try {
    // A till is open, so the command is refused: the gate rolls back and then commits its audit record.
    client.run("insert into ibmi_profile (profile_name, user_id) values ('STANDIN', 'OPER01')");
    assert.deepEqual(job.callProgram(SEND, ['EOD', TODAY, '', '', '', '']).slice(2, 4), ['REJECTED', 'NXB1505']);
    assert.equal(rows(), 1);
    client.script('rollback');
    assert.equal(rows(), 0);
    assert.equal(job.query("select outcome from v_audit where operation = 'BATCH_RUN'").length, 1);
  } finally { job.close(); }
});

test('the gate waits for a row that its caller has changed and not committed, and gives up', () => {
  const job = engine.session();
  try {
    job.client.script("insert into ibmi_profile (profile_name, user_id) values ('STANDIN', 'OPER01')");
    job.caller.client.run("update business_day set day_state = day_state");
    assert.deepEqual(job.callProgram(SEND, ['EOD', TODAY, '', '', '', '']).slice(2, 4), ['FAILED', 'NXB1703']);
    assert.ok(job.system.log.some((m) => m.text.includes('-913')), JSON.stringify(job.system.log));
  } finally { job.close(); }
});
