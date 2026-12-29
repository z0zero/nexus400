import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCl } from '../src/cl/parser.mjs';
import { Diagnostics } from '../src/diag.mjs';
import { Machine } from '../src/rpg/interp.mjs';
import { literal } from '../src/rpg/decimal.mjs';
import { loadModules } from '../src/rpg/vectors.mjs';

const NATIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../native/ibmi');

// Procedures that need no SQL are interpreted. The interpreter is not an IBM compiler.
const diags = new Diagnostics();
const modules = loadModules(NATIVE, [path.join(NATIVE, 'qrpglesrc/core/nxsort.rpgle')], diags);

/** Key order, dropped nulls and escapes of the canonical text, stated independently of the RPG code. */
function sortedJson(value) {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const byBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
  return `{${Object.keys(value).filter((k) => value[k] !== null).sort(byBytes).map((k) => `${JSON.stringify(k)}:${sortedJson(value[k])}`).join(',')}}`;
}

const machine = new Machine(modules);

function sortJson(source) {
  const bytes = Buffer.from(source);
  const [from, to] = [0, 1].map((index) => machine.parameterCell('NXSORTJSON', index));
  const number = (n) => literal(String(n));
  from.subs.get('LENGTH').v = number(bytes.length);
  bytes.forEach((code, index) => { from.subs.get('CODE').items[index].v = number(code); });
  if (!machine.callExport('NXSORTJSON', [from, to])) return null;
  const length = Number(to.subs.get('LENGTH').v.v);
  return Buffer.from(to.subs.get('CODE').items.slice(0, length).map((c) => Number(c.v.v))).toString();
}

const accepted = {
  'keys in any order': '{"toAccountNo":"001400000002","amount":"250000.00","fromAccountNo":"001400000001"}',
  'blanks between tokens': ' {\t"b" : 1 ,\r\n "a" : [ 1 , 2 ] }\n',
  'null members and null elements': '{"narrative":null,"a":[null,{"x":null,"y":1}],"z":{"only":null}}',
  'a name that begins another name': '{"ab":1,"a":2,"a ":3,"a!":4}',
  'nested lists': '{"narrative":"Funding","lines":[{"gl":"1130","drCr":"D","branch":"000"},{"gl":"2200","amount":"1.00"}]}',
  'escapes with a short form': '{"a":"quote \\" back \\\\ slash \\/ line\\nfeed\\ttab\\b\\f\\r"}',
  'escapes written as code points': '{"a":"\\u0041\\u00e9\\u20AC\\ud83d\\ude00\\u0007\\u001f\\u0009\\u0022\\u005c"}',
  'characters of two to four bytes': '{"a":"é € 😀","é":1,"z":2}',
  'literals and numbers': '{"c":true,"b":false,"a":-12}',
  'empty object and list': '{"a":{},"b":[]}',
};
for (const [name, source] of Object.entries(accepted)) {
  test(`sorted JSON: ${name}`, () => assert.equal(sortJson(source), sortedJson(JSON.parse(source))));
}

const refused = {
  'an empty document': '',
  'a string without an end': '{"a":"b',
  'an object without an end': '{"a":1',
  'a member without a value': '{"a":}',
  'half of a surrogate pair': '{"a":"\\ud83d"}',
  'the other half of a surrogate pair': '{"a":"\\ude00"}',
  'nine levels': `${'{"a":'.repeat(9)}1${'}'.repeat(9)}`,
  '65 members': `{${Array.from({ length: 65 }, (_, i) => `"k${i}":1`).join(',')}}`,
};
for (const [name, source] of Object.entries(refused)) {
  test(`sorted JSON is refused for ${name}`, () => assert.equal(sortJson(source), null));
}

test('eight levels and 64 members are accepted', () => {
  const deep = `${'{"a":'.repeat(8)}1${'}'.repeat(8)}`;
  const wide = `{${Array.from({ length: 64 }, (_, i) => `"k${i}":1`).join(',')}}`;
  assert.equal(sortJson(deep), deep);
  assert.equal(sortJson(wide), sortedJson(JSON.parse(wide)));
});

test('the schema can be built again: what has no OR REPLACE is created only when it is missing', () => {
  const TYPES = { '.sqlseq': '*DTAARA', '.index': '*FILE' };
  const { commands } = parseCl(readFileSync(path.join(NATIVE, 'qclsrc/nxddl.pgm.clle'), 'utf8'), 'nxddl', new Diagnostics());
  const value = (c, kw) => c.parms.find((p) => p.kw === kw)?.values[0]?.v;
  const main = commands.slice(0, commands.findIndex((c) => c.name === 'SUBR'));
  let count = 0;
  main.forEach((c, i) => {
    if (c.name !== 'CHGVAR' || value(c, 'VAR') !== '&OBJECT') return;
    count++;
    const file = value(c, 'VALUE');
    if (/^create or replace /m.test(readFileSync(path.join(NATIVE, 'qsqlsrc', file), 'utf8'))) { assert.equal(main[i + 1].name, 'CALLSUBR', file); return; }
    const { name, ext } = path.parse(file);
    const [check, monitor] = main.slice(i + 1, i + 3);
    assert.deepEqual([check.name, value(check, 'OBJ'), value(check, 'OBJTYPE')], ['CHKOBJ', `&DTALIB/${name.toUpperCase()}`, TYPES[ext]]);
    assert.deepEqual([monitor.name, value(monitor, 'MSGID'), monitor.parms.find((p) => p.kw === 'EXEC').command.name], ['MONMSG', 'CPF9801', 'CALLSUBR']);
  });
  assert.ok(count > 100);
});
