import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { brokenSnippets, check, show, withTree } from './helpers.mjs';
import { Diagnostics } from '../src/diag.mjs';
import { Project } from '../src/project.mjs';
import { SqlParser } from '../src/sql/parser.mjs';

const BRANCH = `create or replace table BRANCH (
  code char(3) not null,
  name varchar(40) not null,
  constraint BRANCH_PK primary key (code)
);
`;
const ACCOUNT = `create or replace table ACCOUNT (
  account_no varchar(12) not null,
  branch char(3) not null,
  status varchar(10) not null default 'ACTIVE',
  balance decimal(19, 2) not null default 0,
  closed_on date,
  constraint ACCOUNT_PK primary key (account_no),
  constraint ACCOUNT_BRANCH_FK foreign key (branch) references BRANCH (code),
  constraint ACCOUNT_STATUS_CK check (status in ('ACTIVE', 'CLOSED'))
);
`;
const VIEW = `create or replace view V_ACCOUNT for system name V_ACCOUNT as
  select a.account_no, b.name as brname, a.balance
    from ACCOUNT a
    join BRANCH b on b.code = a.branch;
`.replace(' for system name V_ACCOUNT', '');

const PROGRAM = `**free
ctl-opt main(balance) datfmt(*iso) reqprexp(*no) option(*srcstmt: *nodebugio);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc balance;
  dcl-pi *n extpgm('BALANCE');
    accountNo varchar(12) const;
    total     packed(19: 2);
  end-pi;

  dcl-ds row qualified;
    name   varchar(40);
    amount packed(19: 2);
  end-ds;
  dcl-s closedOn date(*iso);
  dcl-s closedNull int(5);

  total = 0;
  exec sql
    select b.name, a.balance, a.closed_on
      into :row.name, :row.amount, :closedOn:closedNull
      from ACCOUNT a
      join BRANCH b on b.code = a.branch
     where a.account_no = :accountNo;
  if sqlcode <> 0;
    return;
  endif;
  if closedNull = 0 and closedOn < d'2026-01-01';
    return;
  endif;

  exec sql declare found cursor for
    select name, balance
      from V_ACCOUNT v
      join BRANCH b on b.name = v.brname
     order by balance desc;
  exec sql open found;
  dow sqlcode = 0;
    exec sql fetch next from found into :row;
    if sqlcode <> 0;
      leave;
    endif;
    total += row.amount;
  enddo;
  exec sql close found;

  exec sql
    update ACCOUNT
       set balance = :total, closed_on = null
     where account_no = :accountNo;
  if sqlcode <> 0;
    total = -1;
  endif;
end-proc;
`;

const config = { setOption: { COMMIT: '*CS', NAMING: '*SQL', DATFMT: '*ISO' } };
const files = { 'sql/install-order.txt': 'branch.table\naccount.table\nv_account.view\n', 'sql/branch.table': BRANCH, 'sql/account.table': ACCOUNT, 'sql/v_account.view': VIEW, 'src/balance.pgm.sqlrpgle': PROGRAM };

brokenSnippets('embedded SQL', { files, target: 'src/balance.pgm.sqlrpgle', config }, [
  ['host variable that is not declared', 'where a.account_no = :accountNo;', 'where a.account_no = :acountNo;', 'SQL-UNDEF'],
  ['host structure field that does not exist', ':row.name, :row.amount, :closedOn', ':row.title, :row.amount, :closedOn', 'SQL-UNDEF'],
  ['column that does not exist', 'select b.name, a.balance, a.closed_on', 'select b.name, a.amount, a.closed_on', 'SQL-UNDEF'],
  ['table that does not exist', '      from ACCOUNT a\n', '      from ACCOUNTS a\n', 'SQL-UNDEF'],
  ['column name in two tables', '     order by balance desc', '       and account_no = :accountNo and code = brname and name = :accountNo\n     order by balances desc', 'SQL-UNDEF', { line: 1 }],
  ['more columns than host variables', 'into :row.name, :row.amount, :closedOn:closedNull', 'into :row.name, :row.amount', 'SQL-COLUMNS', { cascade: true, line: -1 }],
  ['nullable column without a null indicator', ':closedOn:closedNull', ':closedOn', 'SQL-NULLIND', { cascade: true }],
  ['null indicator of the wrong type', 'dcl-s closedNull int(5);', 'dcl-s closedNull int(10);', 'SQL-INDICATOR', { line: 5 }],
  ['number received in a character field', '    amount packed(19: 2);\n  end-ds;', '    amount varchar(20);\n  end-ds;', 'SQL-TYPE', { cascade: true, line: 8 }],
  ['decimals lost in the host variable', '    amount packed(19: 2);\n  end-ds;', '    amount packed(19: 0);\n  end-ds;', 'SQL-TRUNC', { cascade: true, line: 8 }],
  ['SELECT INTO without a test of SQLCODE', '  if sqlcode <> 0;\n    return;\n  endif;\n  if closedNull', '  if closedNull', 'SQL-STATUS', { line: -6 }],
  ['SELECT INTO that ignores a missing row', '  if sqlcode <> 0;\n    return;\n  endif;\n  if closedNull', '  if sqlcode < 0;\n    return;\n  endif;\n  if closedNull', 'SQL-NOTFOUND', { line: -6 }],
  ['cursor that is not declared', 'exec sql open found;', 'exec sql open lines;', 'SQL-CURSOR', { cascade: true }],
  ['cursor that is never closed', '  exec sql close found;\n', '', 'SQL-CURSOR', { in: 'src/balance.pgm.sqlrpgle' }],
  ['UPDATE without WHERE', '     where account_no = :accountNo;\n  if sqlcode <> 0;\n    total', '    ;\n  if sqlcode <> 0;\n    total', 'SQL-NOWHERE', { line: -2 }],
  ['NULL stored in a NOT NULL column', 'closed_on = null', 'branch = null', 'SQL-NOTNULL'],
  ['value outside the check constraint', 'closed_on = null', "status = 'OPEN'", 'SQL-DOMAIN'],
  ['literal longer than the column', 'closed_on = null', "branch = 'BDG1'", 'SQL-LENGTH'],
  ['comparison with NULL', 'where a.account_no = :accountNo;', 'where a.closed_on = null;', 'SQL-NULLCMP', { cascade: true }],
  ['SET OPTION with another isolation level', 'commit = *cs', 'commit = *none', 'SQL-OPTION'],
  ['COMMIT outside the transaction owner', '  exec sql close found;', '  exec sql close found;\n  exec sql commit;', 'TXN-OWNER', { line: 1, also: ['SQL-STATUS'] }],
  ['keyword that the precompiler rejects next to SQLTYPE', 'dcl-s closedNull int(5);', 'dcl-s closedNull int(5);\n  dcl-s note sqltype(clob: 1000) inz;', 'RPG-KEYWORD', { line: 1, also: ['RPG-UNUSED'] }],
  ['function that Db2 for i does not have', 'select b.name, a.balance, a.closed_on', 'select b.name, date_trunc(a.balance), a.closed_on', 'SQL-FUNCTION', { cascade: true }],
  ['statement form of another database product', '       set balance = :total, closed_on = null', '       set balance = :total::numeric, closed_on = null', 'SQL-SYNTAX', { cascade: true }],
  ['SQL syntax error', 'order by balance desc', 'order balance desc', 'SQL-SYNTAX', { cascade: true }],
  ['SQLSTATE of another database product', '    total = -1;', "    if sqlstate = '40001';\n      total = -1;\n    endif;", 'SQL-STATE', { line: 0 }],
  ['source line beyond column 100', '  exec sql close found;', `  exec sql${' '.repeat(90)}close found;`, 'SQL-LINELEN'],
]);

brokenSnippets('table DDL', { files, target: 'sql/account.table', config }, [
  ['foreign key to a missing table', 'references BRANCH (code)', 'references BRANCHES (code)', 'SQL-UNDEF'],
  ['foreign key with another type', 'branch char(3) not null', 'branch char(4) not null', 'SQL-FK', { line: 5 }],
  ['duplicate column', '  closed_on date,', '  closed_on date,\n  status char(1),', 'SQL-DUP', { line: 1, also: ['SQL-DOMAIN', 'SQL-LENGTH'] }],
  ['primary key column that does not exist', 'primary key (account_no)', 'primary key (account)', 'SQL-UNDEF'],
  ['second object in one file', "check (status in ('ACTIVE', 'CLOSED'))\n);\n", "check (status in ('ACTIVE', 'CLOSED'))\n);\ncreate index ACCOUNT_IX on ACCOUNT (status);\n", 'SQL-FILE', { line: 2, in: 'sql/account.table' }],
  ['default outside the check constraint', "default 'ACTIVE'", "default 'NEW'", 'SQL-DOMAIN'],
  ['decimal with more decimals than digits', 'decimal(19, 2)', 'decimal(2, 19)', 'SQL-TYPE', { cascade: true }],
]);

brokenSnippets('view DDL', { files, target: 'sql/v_account.view', config }, [
  ['view column from a missing table column', 'a.balance', 'a.amount', 'SQL-UNDEF', { cascade: true }],
  ['view on a missing table', 'from ACCOUNT a', 'from ACCOUNTX a', 'SQL-UNDEF', { cascade: true }],
]);

test('a sequence and an identity column say whether they cache and keep the order', () => {
  const log = (options) => `create or replace table LOGROW (\n  id bigint not null generated always as identity${options},\n  constraint LOGROW_PK primary key (id)\n);\n`;
  const found = (tree) => check(tree).map((d) => `${d.rule} ${d.line} ${d.message}`);
  assert.deepEqual(found({ 'sql/logrow.table': log(' (start with 1 no cache order)'), 'sql/next.sqlseq': 'create sequence NEXT as bigint start with 1 cache 20 no order;\n' }), []);
  assert.deepEqual(found({ 'sql/logrow.table': log(' (start with 1 no cache)') }), ['SQL-SEQUENCE 2 Identity column id does not say whether it uses ORDER']);
  assert.equal(found({ 'sql/logrow.table': log(''), 'sql/next.sqlseq': 'create sequence NEXT as bigint start with 1;\n' }).length, 4);
});

test('a row to lock is not searched by a column that a program changes', () => {
  const closing = (search) => `**free
ctl-opt nomain datfmt(*iso);
exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;
dcl-proc closeOne export;
  dcl-pi *n;
    branch varchar(3) const;
  end-pi;
  dcl-s accountNo varchar(12);
  exec sql
    select account_no into :accountNo from ACCOUNT
     where ${search}
      with rs use and keep exclusive locks;
  if sqlcode <> 0;
    return;
  endif;
  exec sql update ACCOUNT set status = 'CLOSED' where account_no = :accountNo;
  if sqlcode <> 0;
    return;
  endif;
end-proc;
`;
  const rule = (search) => check({ ...files, 'src/close.sqlrpgle': closing(search) }, { config }).filter((d) => d.rule === 'SQL-LOCKSEARCH').map((d) => `${d.line} ${d.message}`);
  assert.deepEqual(rule("branch = :branch and status = 'ACTIVE'"), ['11 The row to lock is searched by status, which src/close.sqlrpgle:16 changes; find it by its key and judge status after the lock']);
  assert.deepEqual(rule('branch = :branch'), []);
});

test('an SQL error must not look like a missing row', () => {
  const lookup = (after, loop = 'leave;\n    endif;\n  enddo;') => `**free
ctl-opt nomain datfmt(*iso);
exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;
dcl-pr rowRead ind;
  code int(10) const;
end-pr;
dcl-pr say;
  code int(10) const;
end-pr;
dcl-proc rowRead export;
  dcl-pi *n ind;
    code int(10) const;
  end-pi;
  return (code >= 0 and code <> 100);
end-proc;
dcl-proc say export;
  dcl-pi *n;
    code int(10) const;
  end-pi;
  dsply (%char(code));
end-proc;
dcl-proc lookUp export;
  dcl-pi *n ind;
    accountNo varchar(12) const;
  end-pi;
  dcl-s name varchar(40);
  exec sql declare names cursor for select name from BRANCH;
  exec sql open names;
  dow sqlcode >= 0;
    exec sql fetch next from names into :name;
    if not rowRead(sqlcode);
      ${loop}
  exec sql close names;
  exec sql select b.name into :name from ACCOUNT a join BRANCH b on b.code = a.branch where a.account_no = :accountNo;
  if not rowRead(sqlcode);
    ${after}return *off;
  endif;
  return (name <> '');
end-proc;
`;
  const found = (...parts) => check({ ...files, 'src/look.sqlrpgle': lookup(...parts) }, { config: { ...config, statusProcedures: ['rowRead'], rowProcedures: ['rowRead'] } }).filter((d) => d.rule === 'SQL-ERRORLOST').map((d) => d.line);
  const told = 'leave;\n    endif;\n  enddo;\n  if sqlcode < 0;\n    return *off;\n  endif;';
  assert.deepEqual(found(''), [30, 36]);
  assert.deepEqual(found('say(sqlcode);\n    ', told), []);
});

test('a qualified host variable must not be the end of a longer name', () => {
  const nested = PROGRAM.replace('  dcl-s closedOn date(*iso);', '  dcl-ds report qualified;\n    total packed(19: 2);\n    row   likeds(row) dim(9);\n  end-ds;\n  dcl-s closedOn date(*iso);').replace('total = 0;', 'total = report.total;');
  const found = check({ ...files, 'src/balance.pgm.sqlrpgle': nested }, { config }).map((d) => `${d.line} ${d.rule} ${d.message}`);
  assert.deepEqual(found.map((x) => x.split(',')[0]), ['26 SQL-HOST :row.name also ends the name report.row.name', '26 SQL-HOST :row.amount also ends the name report.row.amount']);
});

test('a script that empties a table empties the ones that refer to it before', () => {
  const found = (script) => check({ ...files, 'sql/reset.sql': script }, { config }).filter((d) => d.rule === 'SQL-FK').map((d) => `${d.line} ${d.message}`);
  assert.deepEqual(found('delete from ACCOUNT;\ndelete from BRANCH;\n'), []);
  assert.deepEqual(found('delete from BRANCH;\ndelete from ACCOUNT;\n'), ['1 The rows of ACCOUNT still refer to BRANCH: empty it before']);
  assert.deepEqual(found('delete from BRANCH;\n'), ['1 The rows of ACCOUNT still refer to BRANCH: this script does not empty it']);
});

test('a table name longer than 10 characters needs a system name', () => {
  const long = { 'sql/journal_entry.table': 'create or replace table JOURNAL_ENTRY (\n  id integer not null,\n  constraint JOURNAL_ENTRY_PK primary key (id)\n);\n' };
  assert.deepEqual(check(long).map((d) => d.rule), ['SQL-NAMELEN']);
});

test('view columns must equal the contract in name, order and nullability', () => {
  const contract = (columns) => ({ types: { text: 'VARCHAR', money: 'DECIMAL(19,2)' }, views: { V_ACCOUNT: columns.map((c) => ({ nullable: false, ...c })) } });
  const run = (doc) => withTree(files, (root) => {
    mkdirSync(path.join(root, 'contracts'));
    writeFileSync(path.join(root, 'contracts/read-views.json'), JSON.stringify(doc));
    const diags = new Diagnostics();
    new Project({ root, diags, config, contracts: path.join(root, 'contracts') }).run();
    return diags.sorted().filter((d) => d.severity === 'error').map((d) => `${d.file} ${d.rule}`);
  });
  const cols = [{ name: 'account_no', type: 'text' }, { name: 'brname', type: 'text' }, { name: 'balance', type: 'money' }];
  assert.deepEqual(run(contract(cols)), []);
  assert.deepEqual(run(contract([cols[1], cols[0], cols[2]])).every((x) => x.endsWith('SQL-CONTRACT')), true);
  assert.notEqual(run(contract([cols[1], cols[0], cols[2]])).length, 0);
  assert.notEqual(run(contract(cols.slice(0, 2))).length, 0);
});

test('findings show the exact position inside a multi-line statement', () => {
  const found = check({ ...files, 'src/balance.pgm.sqlrpgle': PROGRAM.replace('a.closed_on\n', 'a.closed_at\n') }, { config }).filter((d) => d.rule === 'SQL-UNDEF');
  assert.equal(found.length, 1, show(found));
  assert.deepEqual([found[0].line, found[0].col], [21, 33]);
});

test('a shared procedure may test for the missing row', () => {
  const procedure = `
dcl-proc rowRead;
  dcl-pi *n ind;
    code int(10) const;
  end-pi;

  return (code >= 0 and code <> 100);
end-proc;
`;
  const shared = { ...files, 'src/balance.pgm.sqlrpgle': PROGRAM.replace('  if sqlcode <> 0;\n    return;', '  if not rowRead(sqlcode);\n    total = sqlcode;\n    return;') + procedure };
  const withRows = (rowProcedures) => check(shared, { config: { ...config, statusProcedures: ['rowRead'], rowProcedures } });
  assert.equal(show(withRows(['rowRead'])), '');
  assert.deepEqual(withRows([]).map((d) => d.rule), ['SQL-NOTFOUND']);
});

test('a name without quotes is no reserved word of Db2 for i', () => {
  const names = (sql) => {
    const diags = new Diagnostics();
    new SqlParser(sql, { file: 'x.sql' }, diags).script();
    return diags.items.map((d) => `${d.rule} ${d.message.split(' ')[0]}`);
  };
  const found = (word) => [`SQL-RESERVED ${word}`];
  assert.deepEqual(names('create view V as select code as label from BRANCH;'), found('label'));
  assert.deepEqual(names('create view V as select code label from BRANCH;'), found('label'));
  assert.deepEqual(names('create view V as select b.code from BRANCH as user;'), found('user'));
  assert.deepEqual(names('create view V as with DATA as (select code from BRANCH) select code from DATA;'), [...found('DATA'), ...found('DATA')]);
  assert.deepEqual(names('create view V (position) as select code from BRANCH;'), found('position'));
  assert.deepEqual(names('create table T (comment varchar(10));'), found('comment'));
  assert.deepEqual(names('create sequence PARTITION as bigint;'), found('PARTITION'));
  // Quoted, a data type, or ID, which the examples of IBM use as the name of a column.
  assert.deepEqual(names('create table T (id integer not null, "LABEL" date, made_at timestamp);'), []);
});
