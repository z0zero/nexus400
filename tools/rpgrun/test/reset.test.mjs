// The business day that CL program NXRESET opens, by its own statement and by the copy in openDay. SPEC section 11.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { parseCl } from '../../rpgcheck/src/cl/parser.mjs';
import { Diagnostics } from '../../rpgcheck/src/diag.mjs';
import { Resolver } from '../../rpgcheck/src/sql/resolve.mjs';
import { SqlParser } from '../../rpgcheck/src/sql/parser.mjs';
import { Engine } from '../src/engine.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { openDay } from '../src/scenario.mjs';
import { translate } from '../src/sql/schema.mjs';
import { REPO } from './helpers.mjs';

const FILE = 'native/ibmi/qclsrc/nxreset.pgm.clle';
const FIRST = '2026-01-02';
const calendar = JSON.parse(readFileSync(path.join(REPO, 'contracts/catalog/calendar.json'), 'utf8'));
const holidays = new Set(calendar.holidays.map((h) => h.date));

let server;
let engine;
before(() => { server = new PgServer(); engine = new Engine({ root: path.join(REPO, 'native/ibmi'), server }); });
after(() => server.stop());

const shifted = (day, days) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const isBusinessDay = (day) => ![0, 6].includes(new Date(day).getUTCDay()) && !holidays.has(day);
function businessDayBefore(day) {
  let found = shifted(day, -1);
  while (!isBusinessDay(found)) found = shifted(found, -1);
  return found;
}

/** The length that the CL program declares for &SQL, and the text that it builds for a day. */
function statement(day) {
  const { commands } = parseCl(readFileSync(path.join(REPO, FILE), 'utf8'), FILE, new Diagnostics());
  const parameter = (command, keyword) => command.parms.find((p) => p.kw === keyword).values;
  const about = (name) => commands.find((c) => c.name === name && c.parms.some((p) => p.kw === 'VAR' && p.values[0].v === '&SQL'));
  const text = parameter(about('CHGVAR'), 'VALUE').filter((v) => v.v !== '*CAT').map((v) => (v.v === '&DAY' ? day : v.v)).join('');
  return { length: Number(parameter(about('DCL'), 'LEN')[0].v), text };
}

test('the program and its copy open a business day with the business day before it, and refuse every other day of the calendar', () => {
  const job = engine.session();
  try {
    const { model } = engine.project;
    const diags = new Diagnostics();
    const opened = (act) => { act(); return Object.values(job.query('select business_date::text, previous_date::text from v_business_day')[0]); };
    let expected;
    for (let day = FIRST; day <= calendar.coverage.to; day = shifted(day, 1)) {
      const { length, text } = statement(day);
      assert.ok(text.length <= length, `${text.length} characters in &SQL`);
      const parsed = new SqlParser(text, { file: FILE, line: 1, col: 1 }, diags).single();
      new Resolver(model, diags).statement(parsed);
      assert.deepEqual(diags.items, []);
      const ways = [() => job.client.script(translate(model, { ...parsed, span: [0, text.length] }, { file: FILE, text })), () => openDay(job, day)];
      if (isBusinessDay(day)) expected = [day, businessDayBefore(day)];
      // SQLSTATE 23502 is SQL0407, a null for a column that takes none.
      else for (const open of ways) assert.throws(open, { code: '23502' }, day);
      for (const open of ways) assert.deepEqual(opened(isBusinessDay(day) ? open : () => {}), expected);
    }
  } finally { job.close(); }
});

test('the program tells a day that is no business day from another failure', () => {
  const { commands } = parseCl(readFileSync(path.join(REPO, FILE), 'utf8'), FILE, new Diagnostics());
  const next = commands[commands.findIndex((c) => c.name === 'RUNSQL') + 1];
  assert.equal(next.name, 'MONMSG');
  assert.deepEqual(next.parms.find((p) => p.kw === 'MSGID').values.map((v) => v.v), ['SQL0407']);
});
