import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf, tablesOf, unreadChange, withLists } from './tables.mjs';

test('a column list is split outside of parentheses', () => {
  assert.deepEqual(entriesOf('a numeric(19, 2) check (a in (1, 2)),\n  b date'), ['a numeric(19, 2) check (a in (1, 2))', 'b date']);
});

test('both dialects give the same names, types and keys', () => {
  const [postgres] = tablesOf(`create table loan (
    account_no varchar(12) primary key references account, -- the account, not its owner
    rate       numeric(9, 6) not null check (rate >= 0),
    check (rate < 100)
);`);
  const [db2] = tablesOf(`create or replace table LOAN for system name LOANX (
  account_no for column ACCTNO varchar(12) not null,
  rate decimal(9, 6) not null,
  constraint loan_pk primary key (account_no)
);`);
  assert.deepEqual([...postgres.columns.keys()], ['account_no', 'rate']);
  assert.deepEqual([...db2.columns.keys()], ['account_no', 'rate']);
  assert.deepEqual([postgres.key, db2.key], [['account_no'], ['account_no']]);
  assert.deepEqual([postgres.columns.get('rate'), db2.columns.get('rate')], ['numeric(9,6)', 'decimal(9,6)']);
  assert.deepEqual([postgres.name, db2.name, db2.systemName], ['loan', 'loan', 'LOANX']);
});

test('a later change of a table is accepted only when no list shows it', () => {
  assert.equal(unreadChange(`alter table customer
    alter column email drop not null,
    alter column email drop default,
    add constraint email_not_empty check (email <> '' and length(email) in (1, 2));
alter table journal disable trigger journal_no_truncate;`), undefined);
  assert.equal(unreadChange('alter table a add constraint b check (c > 0); alter table a alter column c drop not null, add column d date;'), 'add column d date');
  assert.equal(unreadChange('alter table a add constraint a_key primary key (b);'), 'add constraint a_key primary key (b)');
  assert.equal(unreadChange('alter table a alter column b type numeric(19, 6);'), 'alter column b type numeric(19, 6)');
});

test('a list is replaced between its marks and nothing else is touched', () => {
  const document = 'before\n<!-- list: one -->\nold\n<!-- end -->\nafter\n';
  assert.equal(withLists(document, { one: 'new' }), 'before\n<!-- list: one -->\n\nnew\n\n<!-- end -->\nafter\n');
});

test('a list without a place and a place without a list are errors', () => {
  assert.throws(() => withLists('text', { one: 'new' }), /no place for the list one/);
  assert.throws(() => withLists('<!-- list: two -->\n<!-- end -->', { one: 'new' }), /no list two/);
});
