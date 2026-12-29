import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { Diagnostics } from '../src/diag.mjs';
import { Machine, NotInterpreted } from '../src/rpg/interp.mjs';
import { NOTICE, loadModules, runTestProgram, runVectorFile, sendProgramMessage } from '../src/rpg/vectors.mjs';
import { arithmetic, isoText, literal, rescale, RpgError, store, text } from '../src/rpg/decimal.mjs';
import { intermediate } from '../src/rpg/types.mjs';
import { withTree } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const NATIVE = path.join(REPO, 'native/ibmi');
const VECTORS = path.join(REPO, 'tools/rules/vectors.json');
const CLI = path.join(HERE, '../cli.mjs');

const show = (v) => (v?.k === 'n' ? text(v) : v?.k === 'd' ? isoText(v.v) : v);

/** Runs a procedure `probe` that returns `type` and has the given declarations and calculations. */
function probe(type, declarations, calculations, more = '') {
  const source = `**free\nctl-opt nomain datfmt(*iso);\ndcl-pr probe ${type} end-pr;\ndcl-proc probe export;\n  dcl-pi *n ${type} end-pi;\n${declarations}\n${calculations}\nend-proc;\n${more}`;
  return withTree({ 'src/probe.rpgle': source }, (root) => {
    const diags = new Diagnostics();
    const modules = loadModules(root, [path.join(root, 'src/probe.rpgle')], diags);
    const errors = diags.items.filter((d) => d.severity === 'error');
    assert.deepEqual(errors.map((d) => `${d.line}:${d.col} ${d.rule} ${d.message}`), []);
    return show(new Machine(modules, { programs: { QMHSNDPM: sendProgramMessage } }).callExport('PROBE', []));
  });
}
const status = (code) => (x) => { assert.ok(x instanceof RpgError, String(x)); assert.equal(x.status, code, x.message); return true; };

test('precision of intermediate results follows the worked example of the reference', () => {
  // ILE RPG Reference, "Example of Default Precision Rules": FLD2(15 2) / (((FLD3(5 2) / 100) * FLD4(9 4)) + FLD5(9 4)).
  const at = (p) => [p.d, p.s];
  const quotient = intermediate('/', { d: 5, s: 2 }, { d: 3, s: 0 });
  assert.deepEqual(at(quotient), [63, 60]);
  const product = intermediate('*', quotient, { d: 9, s: 4 });
  assert.deepEqual(at(product), [63, 55]);
  const sum = intermediate('+', product, { d: 9, s: 4 });
  assert.deepEqual(at(sum), [63, 54]);
  assert.deepEqual(at(intermediate('/', { d: 15, s: 2 }, sum)), [63, 0]);
});

test('the default precision can lose every decimal of a quotient', () => {
  const lost = arithmetic('/', literal('100'), { k: 'n', v: 3n * 10n ** 60n, s: 60, d: 63, int: false });
  assert.equal(text(lost), '33');
  assert.equal(text(rescaleTo(arithmetic('/', literal('1'), literal('3')), 5)), '0.33333');
});
const rescaleTo = (n, s) => ({ ...n, v: rescale(n.v, n.s, s), s });

test('half-adjust rounds away from zero in both directions, and a plain store cuts', () => {
  const t = { b: 'packed', d: 9, s: 2 };
  assert.deepEqual(['1.005', '-1.005', '1.0049', '-1.0049'].map((x) => text(store(literal(x), t, true))), ['1.01', '-1.01', '1.00', '-1.00']);
  assert.deepEqual(['1.009', '-1.009'].map((x) => text(store(literal(x), t))), ['1.00', '-1.00']);
});

test('EVAL(H) and extender-free EVAL differ by one unit', () => {
  const d = '  dcl-s a packed(9: 2) inz(10.25);\n  dcl-s r packed(9: 1);';
  assert.equal(probe('packed(9: 1)', d, '  eval(h) r = a;\n  return r;'), '10.3');
  assert.equal(probe('packed(9: 1)', d, '  r = a;\n  return r;'), '10.2');
});

test('RETURN(H) rounds the expression itself', () => {
  assert.equal(probe('packed(9: 2)', '  dcl-s a packed(9: 3) inz(-7.125);', '  return(h) a;'), '-7.13');
});

test('%DEC cuts, %DECH rounds, %INT cuts toward zero and %INTH rounds', () => {
  assert.equal(probe('packed(9: 2)', '', '  return %dec(2.679: 5: 2);'), '2.67');
  assert.equal(probe('packed(9: 2)', '', '  return %dech(2.675: 5: 2);'), '2.68');
  assert.equal(probe('int(10)', '', '  return %int(-2.9);'), '-2');
  assert.equal(probe('int(10)', '', '  return %inth(-2.5);'), '-3');
});

test('%REM has the sign of the dividend and %DIV cuts toward zero', () => {
  assert.equal(probe('int(10)', '  dcl-s a int(10) inz(-7);', '  return %rem(a: 3);'), '-1');
  assert.equal(probe('int(10)', '  dcl-s a int(10) inz(-7);', '  return %div(a: 3);'), '-2');
});

test('an assignment that does not fit raises status 103 and does not drop digits', () => {
  assert.throws(() => probe('packed(3: 0)', '  dcl-s a int(10) inz(1000);\n  dcl-s r packed(3: 0);', '  r = a;\n  return r;'), status(103));
  assert.throws(() => probe('int(5)', '  dcl-s a int(10) inz(40000);', '  return a;'), status(103));
});

test('division by zero raises status 102', () => {
  assert.throws(() => probe('packed(9: 2)', '  dcl-s z packed(9: 2) inz(0);', '  return 1 / z;'), status(102));
});

test('integer operands use integer arithmetic, a quotient of them does not', () => {
  assert.equal(probe('packed(9: 2)', '  dcl-s a int(10) inz(7);\n  dcl-s b int(10) inz(2);', '  return a / b;'), '3.50');
  assert.throws(() => probe('int(20)', '  dcl-s a int(20) inz(9223372036854775807);', '  return a + 1;'), status(103));
});

test('text that is no number raises status 105 in %DEC', () => {
  assert.throws(() => probe('packed(9: 2)', "  dcl-s t char(5) inz('1x');", '  return %dec(t: 9: 2);'), status(105));
});

test('a structure without INZ raises status 907 when its number is read', () => {
  const ds = (inz) => `  dcl-ds row qualified${inz};\n    n packed(5: 0);\n  end-ds;`;
  assert.throws(() => probe('packed(5: 0)', ds(''), '  return row.n;'), status(907));
  assert.equal(probe('packed(5: 0)', ds(' inz'), '  return row.n;'), '0');
});

test('an array index outside the array raises status 121 and a substring outside the text status 100', () => {
  assert.throws(() => probe('int(10)', '  dcl-s a int(10) dim(3);\n  dcl-s i int(10) inz(4);', '  return a(i);'), status(121));
  assert.throws(() => probe('char(1)', "  dcl-s t char(3) inz('abc');\n  dcl-s i int(10) inz(4);", '  return %subst(t: i: 1);'), status(100));
});

test('AND stops at the first false operand, so a guarded index is safe', () => {
  assert.equal(probe('int(10)', '  dcl-s a int(10) dim(3);\n  dcl-s i int(10) inz(4);', '  if i <= %elem(a) and a(i) > 0;\n    return 1;\n  endif;\n  return 0;'), '0');
});

test('adding months ends on the last day and %DIFF counts whole months only', () => {
  const add = (from, months) => probe('date(*iso)', `  dcl-s d date(*iso) inz(d'${from}');`, `  return d + %months(${months});`);
  assert.equal(add('2000-03-31', 1), '2000-04-30');
  assert.equal(add('2024-01-31', 1), '2024-02-29');
  assert.equal(add('2023-01-31', 1), '2023-02-28');
  assert.equal(add('2026-01-15', -13), '2024-12-15');
  const months = (a, b) => probe('int(10)', `  dcl-s a date(*iso) inz(d'${a}');\n  dcl-s b date(*iso) inz(d'${b}');`, '  return %diff(b: a: *months);');
  assert.equal(months('2000-03-31', '2000-04-30'), '0');
  assert.equal(months('2000-03-30', '2000-04-30'), '1');
});

test('a day count crosses a leap day', () => {
  assert.equal(probe('int(10)', "  dcl-s a date(*iso) inz(d'2024-02-28');\n  dcl-s b date(*iso) inz(d'2024-03-01');", '  return %diff(b: a: *days);'), '2');
});

test('FOR leaves its index one step past the limit', () => {
  assert.equal(probe('int(10)', '  dcl-s i int(10);', '  for i = 1 to 5;\n  endfor;\n  return i;'), '6');
  assert.equal(probe('int(10)', '  dcl-s i int(10);\n  dcl-s n int(10) inz(0);', '  for i = 10 downto 1 by 3;\n    n += 1;\n  endfor;\n  return n;'), '4');
});

test('%CHAR of a number writes no padding, and *BLANK pads a comparison', () => {
  assert.equal(probe('varchar(20)', '  dcl-s a packed(9: 2) inz(-12.5);', '  return %char(a);'), '-12.50');
  assert.equal(probe('ind', "  dcl-s t varchar(5) inz('ab');", "  return t = 'ab   ';"), true);
});

test('character comparison follows EBCDIC, where letters come before digits', () => {
  assert.equal(probe('ind', "  dcl-s a char(1) inz('Z');\n  dcl-s b char(1) inz('1');", '  return a < b;'), true);
});

test('MONITOR handles the listed status only', () => {
  const body = (code) => `  monitor;\n    return 1 / z;\n  on-error ${code};\n    return -1;\n  endmon;`;
  assert.equal(probe('packed(9: 2)', '  dcl-s z packed(9: 2) inz(0);', body('102')), '-1.00');
  assert.throws(() => probe('packed(9: 2)', '  dcl-s z packed(9: 2) inz(0);', body('103')), status(102));
});

test('an error in a called procedure reaches the caller as status 202', () => {
  const helper = 'dcl-proc quotient;\n  dcl-pi *n packed(9: 2);\n    z packed(9: 2) const;\n  end-pi;\n  return 1 / z;\nend-proc;\n';
  assert.throws(() => probe('packed(9: 2)', '', '  return quotient(0);', helper), status(202));
  assert.equal(probe('packed(9: 2)', '', '  monitor;\n    return quotient(0);\n  on-error 202;\n    return 5;\n  endmon;', helper), '5.00');
});

test('a construct outside the subset is refused, not guessed', () => {
  assert.throws(() => probe('timestamp', '', '  return %timestamp();'), NotInterpreted);
});

test('the rule modules pass every golden vector', () => {
  const run = runVectorFile({ root: NATIVE, vectors: VECTORS });
  assert.deepEqual(run.results.filter((r) => r.status !== 'pass'), []);
  assert.equal(run.results.length, JSON.parse(readFileSync(VECTORS, 'utf8')).vectors.length);
});

test('a wrong expected value is reported as a failure', () => {
  const doc = JSON.parse(readFileSync(VECTORS, 'utf8'));
  const v = doc.vectors.find((x) => x.rule === 'periodicRate');
  v.expected.periodicRate = '0.010000000001';
  withTree({ 'vectors.json': JSON.stringify({ ...doc, vectors: [v] }) }, (root) => {
    const out = spawnSync('node', [CLI, 'run-vectors', '--vectors', path.join(root, 'vectors.json')], { encoding: 'utf8' });
    assert.equal(out.status, 1);
    assert.match(out.stdout, /expected 0\.010000000001/);
    assert.ok(out.stdout.startsWith(NOTICE) && out.stdout.trimEnd().endsWith(NOTICE));
  });
});

test('the RPG test program of the rules reports the same vectors as TAP', () => {
  const run = runTestProgram({ root: NATIVE, file: path.join(NATIVE, 'tests/rules/nxrulet.pgm.rpgle') });
  assert.equal(run.escape, null);
  assert.equal(run.lines[0], 'TAP version 13');
  assert.deepEqual(run.lines.filter((l) => l.startsWith('not ok') || l.startsWith('Bail')), []);
});

test('exit codes of the command line', () => {
  const clean = { 'src/ok.rpgle': "**free\nctl-opt nomain;\ndcl-pr one int(10) end-pr;\ndcl-proc one export;\n  dcl-pi *n int(10) end-pi;\n  return 1;\nend-proc;\n", '.static-allow.json': '{"config": {}, "allow": []}' };
  const run = (files, args = []) => withTree(files, (root) => spawnSync('node', [CLI, 'check', '--root', root, '--contracts', path.join(root, 'none'), ...args], { encoding: 'utf8' }));
  assert.equal(run(clean).status, 0);
  const broken = run({ ...clean, 'src/ok.rpgle': clean['src/ok.rpgle'].replace('return 1', 'return x') }, ['--json']);
  assert.equal(broken.status, 1);
  assert.ok(JSON.parse(broken.stdout).findings.some((f) => f.rule === 'RPG-UNDEF' && f.line === 6 && f.col === 10));
  assert.equal(spawnSync('node', [CLI, 'no-such-command']).status, 2);
  assert.match(execFileSync('node', [CLI, 'graph'], { encoding: 'utf8' }), /NXCORE/);
});
