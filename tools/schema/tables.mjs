#!/usr/bin/env node
/**
 * Keeps the lists of docs/schema.md equal to the migrations of PostgreSQL and the DDL of Db2 for i. The text around them is
 * written by hand.
 *
 *   node tools/schema/tables.mjs            writes the lists into docs/schema.md
 *   node tools/schema/tables.mjs --check    ends with 1 when a list is not the one that the sources give
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DOCUMENT = 'docs/schema.md';
const MIGRATIONS = 'server/src/main/resources/db/migration';
const SANDBOX = 'server/src/main/resources/db/sandbox';
const DDL = 'native/ibmi/qsqlsrc';
const VIEWS = 'contracts/read-views.json';

const text = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const withoutComments = (sql) => sql.replace(/--.*$/gm, '');

/** The entries of a column list, split at the commas that are outside of parentheses. */
export function entriesOf(body) {
  const entries = [];
  let depth = 0;
  let entry = '';
  for (const character of body) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) {
      entries.push(entry);
      entry = '';
    } else entry += character;
  }
  return [...entries, entry].map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Tables of one SQL text. Table and column names are given in lower case, so that both databases can be compared. */
export function tablesOf(sql) {
  const statement = /create (?:or replace )?table (?:if not exists )?(\w+)(?: for system name (\w+))? \(([\s\S]*?)\n\)/gi;
  return [...withoutComments(sql).matchAll(statement)].map(([, name, systemName, body]) => {
    const table = { name: name.toLowerCase(), systemName: systemName ?? name, columns: new Map(), key: [] };
    for (const entry of entriesOf(body)) {
      const key = /^(?:constraint \w+ )?primary key \(([^)]*)\)/i.exec(entry);
      if (key) table.key = key[1].split(',').map((column) => column.trim());
      if (/^(constraint|primary|foreign|unique|check)\b/i.test(entry)) continue;
      const [, column, type] = /^(\w+) (?:for column \w+ )?(\w+(?: ?\([\d, ]+\))?)/i.exec(entry);
      table.columns.set(column.toLowerCase(), type.toLowerCase().replaceAll(' ', ''));
      if (/ primary key\b/i.test(entry)) table.key = [column];
    }
    return table;
  });
}

/** What a later migration may do to a table without changing a list: nullability, defaults, checks and triggers. */
const UNLISTED = /^(alter column \w+ (drop|set) (not null|default\b.*)|add constraint \w+ (check|unique|foreign key)\b.*|(disable|enable) trigger \w+)$/i;

/** The first change of a table that the lists would not show, or nothing. */
export function unreadChange(sql) {
  return [...withoutComments(sql).matchAll(/alter table (?:only )?\w+\s+([^;]*);/gi)].flatMap(([, changes]) => entriesOf(changes)).find((change) => !UNLISTED.test(change));
}

function postgres() {
  const sources = [MIGRATIONS, SANDBOX].flatMap((directory) => readdirSync(path.join(ROOT, directory)).sort().map((file) => ({ file, sql: text(`${directory}/${file}`) })));
  for (const { file, sql } of sources) {
    const change = unreadChange(sql);
    if (change) throw new Error(`${file} changes a table, which this script does not read: ${change}`);
  }
  return sources.map(({ file, sql }) => ({ file, tables: tablesOf(sql), triggers: triggersOf(sql) }));
}

function db2() {
  const objects = text(`${DDL}/install-order.txt`).split('\n').filter((line) => /^\w+\.\w+$/.test(line)).map((file) => ({ file, sql: text(`${DDL}/${file}`) }));
  const tables = objects.filter(({ file }) => file.endsWith('.table')).flatMap(({ file, sql }) => tablesOf(sql).map((table) => ({ ...table, file, label: /label on table \w+ is '([^']*)'/i.exec(sql)[1] })));
  return { tables, views: objects.filter(({ file }) => file.endsWith('.view')).map(({ sql }) => viewsOf(sql)).flat(), triggers: objects.flatMap(({ sql }) => triggersOf(sql)) };
}

const viewsOf = (sql) => [...sql.matchAll(/create (?:or replace )?view (\w+)/gi)].map(([, name]) => name.toLowerCase());

const triggersOf = (sql) => [...withoutComments(sql).matchAll(/create (?:or replace )?(?:constraint )?trigger (\w+)\s+(before|after) ([\w ]+?) on (\w+)/gi)]
  .map(([, name, time, events, table]) => ({ name, when: `${time} ${events}`.toLowerCase(), table: table.toLowerCase() }));

const code = (value) => `\`${value}\``;
const codes = (values) => values.map(code).join(', ');
const row = (cells) => `| ${cells.join(' | ')} |`;
const grid = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

function sharedTables(sources, native) {
  const counterpart = new Map(native.tables.map((table) => [table.name, table]));
  return sources.filter(({ file, tables }) => file.startsWith('V') && tables.length).map(({ file, tables }) => {
    const rows = tables.map(({ name, key }) => {
      const other = counterpart.get(name);
      return [code(name), other?.label ?? 'See below', codes(key), other ? code(other.systemName) : 'none'];
    });
    return `[${file}](../${MIGRATIONS}/${file})\n\n${grid(['Table', 'Holds', 'Primary key', 'Db2 system name'], rows)}`;
  }).join('\n\n');
}

function oneSided(sources, native) {
  const shared = new Set(sources.flatMap(({ tables }) => tables).map(({ name }) => name));
  return grid(['Table', 'Holds', 'Primary key', 'Db2 system name'], native.tables.filter(({ name }) => !shared.has(name)).map(({ name, label, key, systemName }) => [code(name), label, codes(key), code(systemName)]));
}

function columnDifferences(sources, native) {
  const counterpart = new Map(native.tables.map((table) => [table.name, table]));
  const missing = (one, other) => codes([...one.columns.keys()].filter((column) => !other.columns.has(column))) || '-';
  const rows = sources.flatMap(({ tables }) => tables).filter(({ name }) => counterpart.has(name))
    .map((table) => [code(table.name), missing(table, counterpart.get(table.name)), missing(counterpart.get(table.name), table)])
    .filter(([, left, right]) => left !== '-' || right !== '-');
  return grid(['Table', 'Only in PostgreSQL', 'Only in Db2 for i'], rows);
}

/** Exact decimal types with the columns that have them, the same in both databases or the script stops. */
function scales(sources, native) {
  const decimals = (tables) => tables.flatMap(({ name, columns }) => [...columns].filter(([, type]) => /^(numeric|decimal)/.test(type)).map(([column, type]) => ({ column: `${name}.${column}`, scale: type.replace(/^\w+/, '') })));
  const ours = decimals(sources.flatMap(({ tables }) => tables));
  const theirs = new Map(decimals(native.tables).map(({ column, scale }) => [column, scale]));
  for (const { column, scale } of ours) if (theirs.has(column) && theirs.get(column) !== scale) throw new Error(`${column} is ${scale} in PostgreSQL and ${theirs.get(column)} in Db2 for i`);
  const groups = Map.groupBy(ours, ({ scale }) => scale);
  return grid(['Precision and scale', 'Columns in PostgreSQL'], [...groups].map(([scale, columns]) => [code(scale), scale === '(19,2)' ? `every amount and balance, ${columns.length} columns` : codes(columns.map(({ column }) => column))]));
}

const triggerList = (sources, native) => grid(['Table', 'PostgreSQL', 'Db2 for i'], [...new Set([...sources, native].flatMap(({ triggers }) => triggers).map(({ table }) => table))].map((table) => {
  const named = (triggers) => triggers.filter((trigger) => trigger.table === table).map(({ name, when }) => `${code(name)} ${when}`).join('<br>') || '-';
  return [code(table), named(sources.flatMap(({ triggers }) => triggers)), named(native.triggers)];
}));

function viewList(native) {
  const views = Object.entries(JSON.parse(text(VIEWS)).views).map(([name, columns]) => ({ name: name.toLowerCase(), columns: columns.length }));
  const ours = new Set(readdirSync(path.join(ROOT, MIGRATIONS)).flatMap((file) => viewsOf(text(`${MIGRATIONS}/${file}`))));
  const theirs = new Set(native.views);
  for (const { name } of views) if (!ours.has(name) || !theirs.has(name)) throw new Error(`${name} is not defined in both databases`);
  for (const name of [...ours, ...theirs]) if (!views.some((view) => view.name === name)) throw new Error(`${name} is not part of ${VIEWS}`);
  return `${views.length} views: ${codes(views.map(({ name }) => name))}.`;
}

/** The document with every list replaced. A list stands between "<!-- list: name -->" and "<!-- end -->". */
export function withLists(document, lists) {
  const found = new Set();
  const result = document.replace(/(<!-- list: ([\w-]+) -->\n)[\s\S]*?(<!-- end -->)/g, (whole, head, name, tail) => {
    if (!(name in lists)) throw new Error(`there is no list ${name}`);
    found.add(name);
    return `${head}\n${lists[name]}\n\n${tail}`;
  });
  for (const name of Object.keys(lists)) if (!found.has(name)) throw new Error(`the document has no place for the list ${name}`);
  return result;
}

function main(check) {
  const sources = postgres();
  const native = db2();
  const lists = {
    tables: sharedTables(sources, native), 'native-tables': oneSided(sources, native), columns: columnDifferences(sources, native),
    scales: scales(sources, native), triggers: triggerList(sources, native), views: viewList(native),
  };
  const present = text(DOCUMENT);
  const wanted = withLists(present, lists);
  if (check && wanted !== present) {
    console.error(`${DOCUMENT} does not show the tables of the sources. Run node tools/schema/tables.mjs.`);
    return 1;
  }
  if (!check) writeFileSync(path.join(ROOT, DOCUMENT), wanted);
  console.log(`${DOCUMENT} shows ${sources.flatMap(({ tables }) => tables).length} tables of PostgreSQL and ${native.tables.length} of Db2 for i.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.includes('--check'));
