import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Machine } from '../src/machine.mjs';
import { NotInterpreted } from '../src/memory.mjs';
import { PgServer } from '../src/pg/server.mjs';
import { SqlRuntime } from '../src/sql/runtime.mjs';
import { install } from '../src/sql/schema.mjs';
import { statusOf } from '../src/sql/status.mjs';
import { analysed, show } from './helpers.mjs';

/** A schema of one table with the features that decide about the outcome of a statement. */
const SCHEMA = {
  'qsqlsrc/install-order.txt': 'item.table\nitemguard.sqltrg\n',
  'qsqlsrc/item.table': `create or replace table ITEM (
  code varchar(10) not null,
  name char(6) not null,
  title varchar(8) ccsid 1208,
  amount decimal(9, 2) not null default 0,
  due date,
  constraint item_pk primary key (code),
  constraint item_amount check (amount >= 0)
);
`,
  'qsqlsrc/itemguard.sqltrg': `create or replace trigger ITEMGUARD
  before delete on ITEM
  referencing old as o
  for each row
  mode db2sql
begin atomic
  if o.code = 'KEEP' then
    signal sqlstate '75001' set message_text = 'This item stays';
  end if;
end;
`,
  'qsqlsrc/seed-catalog.sql': "insert into ITEM (code, name, title, amount, due) values ('a', 'Alpha', 'é', 10.50, '2026-01-31');\n",
  'qsqlsrc/seed-core.sql': "insert into ITEM (code, name, amount) values ('B', 'Beta', 2), ('1', 'One', 3), ('KEEP', 'Keep', 0);\n",
};

/** Rules about good programs, which the statements of these tests break on purpose. */
const ACCEPTED = ['SQL-STATUS', 'SQL-NULLIND', 'SQL-TRUNC', 'SQL-CURSOR', 'TXN-OWNER'];

let server;
let databases = 0;
before(() => { server = new PgServer(); });
after(() => server.stop());

/** Result of a procedure with embedded SQL on a fresh database. */
function run(type, declarations, calculations, more = '') {
  const source = `**free\nctl-opt nomain datfmt(*iso);\ndcl-pr probe ${type} end-pr;\nexec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;\n${more}\ndcl-proc probe export;\n  dcl-pi *n ${type} end-pi;\n${declarations}\n${calculations}\nend-proc;\n`;
  return analysed({ ...SCHEMA, 'src/probe.sqlrpgle': source }, (p) => {
    const name = `t${++databases}`;
    const admin = server.connect();
    admin.script(`create database ${name} template template0`);
    admin.close();
    const client = server.connect(name);
    try {
      install(client, p.model);
      return show(new Machine(p.modules, { sql: (m) => new SqlRuntime(m, { model: p.model, client }) }).callExport('probe'));
    } finally { client.close(); }
  }, ACCEPTED);
}

/** SQLCODE and SQLSTATE after a statement. */
const outcome = (declarations, ...statements) => run('varchar(40)', `  dcl-s cause char(5);\n${declarations}`, `${statements.map((s) => `  exec sql ${s};`).join('\n')}\n  return %char(sqlcode) + ' ' + sqlstate;`);

test('rows found, missing and too many', () => {
  const n = '  dcl-s name char(6);';
  assert.equal(outcome(n, "select name into :name from ITEM where code = 'a'"), '0 00000');
  assert.equal(outcome(n, "select name into :name from ITEM where code = 'zz'"), '100 02000');
  assert.equal(outcome(n, 'select name into :name from ITEM'), '-811 21000');
  assert.equal(outcome('', "update ITEM set amount = 1 where code = 'zz'"), '100 02000');
});

test('SQLERRD(3) counts changed rows and stops the run where it means something else', () => {
  assert.equal(run('int(10)', '', "  exec sql update ITEM set amount = 1 where code <> 'a';\n  return sqlerrd(3);"), '3');
  assert.equal(run('int(10)', '', "  exec sql update ITEM set amount = 1 where code = 'zz';\n  return sqlerrd(3);"), '0');
  assert.throws(() => run('int(10)', '  dcl-s n int(10);', '  exec sql select count(*) into :n from ITEM;\n  return sqlerrd(3);'), NotInterpreted);
});

test('days and formatted dates', () => {
  assert.equal(run('int(10)', '  dcl-s n int(10);', "  exec sql select days(due) into :n from ITEM where code = 'a';\n  return n;"), '739647');
  const at = "  dcl-s t varchar(40);\n  dcl-s at timestamp inz(z'2026-01-30-08.05.00.000120');";
  const formatted = "replace(varchar_format(:at, 'YYYY-MM-DD HH24:MI:SS.NNNNNN'), ' ', 'T')";
  assert.equal(run('varchar(40)', at, `  exec sql\n    select char(due, iso) concat ' ' concat\n           ${formatted}\n      into :t from ITEM where code = 'a';\n  return t;`), '2026-01-31 2026-01-30T08:05:00.000120');
});

test('a null value needs an indicator', () => {
  const d = '  dcl-s title varchar(8) ccsid(*utf8);\n  dcl-s missing int(5);';
  assert.equal(outcome(d, "select title into :title:missing from ITEM where code = 'B'"), '0 00000');
  assert.equal(outcome(d, "select title into :title from ITEM where code = 'B'"), '-305 22002');
  assert.equal(run('int(5)', d, "  exec sql select title into :title:missing from ITEM where code = 'B';\n  return missing;"), '-1');
});

test('constraints and values that do not fit', () => {
  assert.equal(outcome('', "insert into ITEM (code, name) values ('a', 'again')"), '-803 23505');
  // A key that differs only in trailing blanks is the same key.
  assert.equal(outcome('', "insert into ITEM (code, name) values ('a  ', 'again')"), '-803 23505');
  assert.equal(outcome('', "insert into ITEM (code, name, amount) values ('n', 'x', -1)"), '-545 23513');
  assert.equal(outcome("  dcl-s long varchar(20) inz('12345678901');", "insert into ITEM (code, name) values (:long, 'x')"), '-404 22001');
  assert.equal(outcome('  dcl-s small packed(3: 2);', "select amount into :small from ITEM where code = 'a'"), '-304 22003');
});

test('a value that is cut for the program is a warning, cut decimals are none', () => {
  assert.equal(outcome('  dcl-s short char(3);', "select name into :short from ITEM where code = 'a'"), '0 01004');
  assert.equal(run('packed(9: 0)', '  dcl-s whole packed(9: 0);', "  exec sql select amount into :whole from ITEM where code = 'a';\n  return whole;"), '10');
});

test('a JSON column that cannot be read follows its ON ERROR clause, or that of the table', () => {
  const read = (raw, text) => run('varchar(100)', '  dcl-s doc varchar(200) inz(\'{"lines":[{"a":"0123456789"},{"a":[]},{}]}\');\n  dcl-s found varchar(80);', `  exec sql
    select listagg(coalesce(raw, '-') concat '/' concat coalesce(text, '-'), ' ')
           within group (order by row_no)
      into :found
      from json_table(:doc, 'lax $.lines[*]' columns (
             row_no for ordinality,
             raw varchar(8) format json path 'lax $.a' ${raw},
             text varchar(8) path 'lax $.a' ${text}) error on error) as entry;
  return found + ' ' + sqlstate;`);
  assert.equal(read('empty object on error', 'null on error'), '{}/- []/- -/- 00000');
  assert.equal(read('empty array on error', 'null on error'), '[]/- []/- -/- 00000');
  assert.equal(read('', 'null on error'), ' 22001');
  assert.equal(read('null on error', ''), ' 22001');
});

test('a failed statement leaves the transaction open, a rollback undoes it', () => {
  const n = '  dcl-s n int(10);';
  const count = 'select count(*) into :n from ITEM';
  const add = "insert into ITEM (code, name) values ('n', 'x')";
  const go = (...s) => run('int(10)', n, `${s.map((x) => `  exec sql ${x};`).join('\n')}\n  return n;`);
  assert.equal(go(add, add, 'commit', count), '5');
  assert.equal(go(add, 'rollback', count), '4');
});

test('an error in a trigger hides its state behind -723', () => {
  assert.equal(outcome('', "delete from ITEM where code = 'KEEP'"), '-723 09000');
  assert.equal(run('char(5)', '  dcl-s cause char(5);', "  exec sql delete from ITEM where code = 'KEEP';\n  exec sql get diagnostics condition 2 :cause = returned_sqlstate;\n  return cause;"), '75001');
});

test('cursors: order of CCSID 37, end of data, open twice, closed by COMMIT', () => {
  const cursor = '  dcl-s code varchar(10);\n  dcl-s all varchar(60);\n  exec sql declare c1 cursor for select code from ITEM order by code;';
  assert.equal(run('varchar(60)', cursor, "  exec sql open c1;\n  dou sqlcode <> 0;\n    exec sql fetch next from c1 into :code;\n    if sqlcode = 0;\n      all += code + ' ';\n    endif;\n  enddo;\n  exec sql close c1;\n  return all;"), 'a B KEEP 1 ');
  assert.equal(outcome(cursor, 'open c1', 'open c1'), '-502 24502');
  assert.equal(outcome(cursor, 'open c1', 'commit', 'fetch next from c1 into :code'), '-501 24501');
  assert.equal(outcome(cursor.replace('cursor for', 'cursor with hold for'), 'open c1', 'commit', 'fetch next from c1 into :code'), '0 00000');
});

test('states that say something about the translation are no answer to the program', () => {
  for (const code of ['42601', '42883', 'XRUN1', '0A000']) assert.equal(statusOf({ code }), null);
  assert.deepEqual(statusOf({ code: '55P03', where: null }), { code: -913, state: '57033' });
  assert.deepEqual(statusOf({ code: '55P03', where: 'PL/pgSQL function jrnlcheck() line 3 at SQL statement' }), { code: -723, state: '09000', cause: '57033' });
  assert.deepEqual(statusOf({ code: '22001', where: 'PL/pgSQL function db2.fit(character,integer,integer) line 14 at RAISE' }), { code: -404, state: '22001' });
});
