import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entriesOf, tablesOf, withLists } from './tables.mjs';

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

test('a list is replaced between its marks and nothing else is touched', () => {
  const document = 'before\n<!-- list: one -->\nold\n<!-- end -->\nafter\n';
  assert.equal(withLists(document, { one: 'new' }), 'before\n<!-- list: one -->\n\nnew\n\n<!-- end -->\nafter\n');
});

test('a list without a place and a place without a list are errors', () => {
  assert.throws(() => withLists('text', { one: 'new' }), /no place for the list one/);
  assert.throws(() => withLists('<!-- list: two -->\n<!-- end -->', { one: 'new' }), /no list two/);
});
