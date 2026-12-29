import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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

/**
 * A system that knows which objects and subsystem entries exist, and runs one step of NXBUILD on it.
 * @param {Set<string>} system what exists; the step adds to it
 * @param {number} [refused] the number of the change that is refused, as for a profile without authority to the command
 * @returns {boolean} whether the step ended without an error
 */
function runStep(commands, system, refused) {
  const value = (c, kw) => c.parms.find((p) => p.kw === kw)?.values[0]?.v;
  const entry = (c) => [value(c, 'SBSD'), value(c, 'JOBQ') ?? value(c, 'SEQNBR')].join(' ');
  let changes = 0;
  /** Message identifier of the escape message, or null. */
  const run = (c) => {
    if (c.name === 'CHKOBJ') return system.has(`${value(c, 'OBJTYPE')} ${value(c, 'OBJ')}`) ? null : 'CPF9801';
    if (changes++ === refused) return 'CPF0001';
    const type = { CRTJOBQ: '*JOBQ', CRTJOBD: '*JOBD', CRTSBSD: '*SBSD' }[c.name];
    if (type) { const name = `${type} ${c.parms[0].values[0].v}`; if (system.has(name)) return 'CPF3323'; system.add(name); return null; }
    assert.match(c.name, /^(ADD|CHG)(JOBQE|RTGE)$/);
    // Both commands report every failure with CPF1697, also an entry that is there already or that is missing.
    if (!system.has(`*SBSD ${value(c, 'SBSD')}`) || system.has(entry(c)) !== c.name.startsWith('CHG')) return 'CPF1697';
    system.add(entry(c));
    return null;
  };
  for (let i = 0; i < commands.length; i++) {
    if (commands[i].name === 'ENDDO') continue;
    const message = run(commands[i]);
    const monitor = commands[i + 1]?.name === 'MONMSG' ? commands[++i] : null;
    const action = monitor?.parms.find((p) => p.kw === 'EXEC')?.command;
    if (message && value(monitor ?? { parms: [] }, 'MSGID') !== message) return false;
    if (message && action && action.name !== 'DO' && run(action)) return false;
    if (!message && action?.name === 'DO') i = commands.findIndex((c, at) => at > i && c.name === 'ENDDO');
  }
  return true;
}

test('the build can be repeated after a stop at any command of the subsystem step', () => {
  const { commands } = parseCl(readFileSync(path.join(NATIVE, 'qclsrc/nxbuild.pgm.clle'), 'utf8'), 'nxbuild', new Diagnostics());
  const starts = (c) => c.name === 'CHGVAR' && c.parms[0].values[0].v === '&STEP';
  const from = commands.findIndex((c) => starts(c) && c.parms[1].values[0].v === 'creating the subsystem') + 1;
  const step = commands.slice(from, commands.findIndex((c, at) => at > from && starts(c)));
  const complete = new Set();
  assert.ok(runStep(step, complete));
  assert.equal(complete.size, 7);
  for (let refused = 0; ; refused++) {
    const system = new Set();
    if (runStep(step, system, refused)) { assert.ok(refused >= complete.size); break; }
    assert.ok(runStep(step, system), `repeated after a stop at change ${refused + 1}`);
    assert.deepEqual([...system].sort(), [...complete].sort(), `repeated after a stop at change ${refused + 1}`);
  }
  assert.ok(runStep(step, complete), 'repeated after a complete build');
});

/**
 * restricted-commands.txt is Table 153 of the IBM i 7.5 Security reference (SC41-5302), appendix "Commands shipped with public
 * authority *EXCLUDE". A profile without *ALLOBJ cannot run them until somebody grants it.
 */
test('the README names every command of the build that IBM ships with public authority *EXCLUDE', () => {
  const read = (...file) => readFileSync(path.join(...file), 'utf8');
  const restricted = new Set(read(import.meta.dirname, 'restricted-commands.txt').trim().split('\n'));
  assert.ok(restricted.size > 500);
  const names = (commands) => commands.flatMap((c) => [c.name, ...names(c.parms.flatMap((p) => (p.command ? [p.command] : [])))]);
  const sources = readdirSync(path.join(NATIVE, 'qclsrc'));
  const used = new Set([
    ...sources.flatMap((f) => names(parseCl(read(NATIVE, 'qclsrc', f), f, new Diagnostics()).commands)),
    ...[...read(NATIVE, 'build/build.sh').matchAll(/^\s*cl "([A-Z]+) /gm)].map((m) => m[1]),
  ]);
  const found = [...used].filter((c) => restricted.has(c));
  assert.ok(found.length);
  const section = /^## First run on a real system$([\s\S]*?)^## /m.exec(read(NATIVE, 'README.md'))[1];
  assert.deepEqual(found.filter((c) => !section.includes(`\`${c}\``)), []);
});
