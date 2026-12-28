import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotInterpreted } from '../src/memory.mjs';
import { SystemStandIn } from '../src/system.mjs';
import { probe, status } from './helpers.mjs';

test('lengths and positions count bytes, so a UTF-8 character can take several', () => {
  assert.equal(probe('int(10)', "  dcl-s t varchar(20) ccsid(*utf8) inz('é');", '  return %len(t);'), '2');
  assert.equal(probe('int(10)', "  dcl-s t varchar(20) inz('é');", '  return %len(t);'), '1');
  assert.equal(probe('ind', "  dcl-s t varchar(20) ccsid(*utf8) inz('é');\n  dcl-s j varchar(20) inz('é');", '  return (t = j);'), true);
});

test('comparison pads with blanks and follows the order of CCSID 37', () => {
  assert.equal(probe('ind', "  dcl-s a varchar(5) inz('x  ');\n  dcl-s b char(1) inz('x');", '  return (a = b);'), true);
  assert.equal(probe('ind', "  dcl-s a char(1) inz('a');\n  dcl-s b char(1) inz('B');\n  dcl-s c char(1) inz('1');", '  return (a < b and b < c);'), true);
});

test('a structure without INZ holds blanks, which are no valid packed number', () => {
  const ds = (inz) => `  dcl-ds d qualified ${inz};\n    n packed(5: 0);\n  end-ds;`;
  assert.throws(() => probe('packed(5: 0)', ds(''), '  return d.n;'), status(907));
  assert.equal(probe('packed(5: 0)', ds('inz'), '  return d.n;'), '0');
});

test('LIKEDS takes over initial values only with INZ(*LIKEDS)', () => {
  const more = "dcl-ds base_t qualified template inz;\n  code char(2) inz('AB');\nend-ds;";
  assert.equal(probe('char(2)', '  dcl-ds d likeds(base_t) inz(*likeds);', '  return d.code;', more), 'AB');
  assert.equal(probe('char(2)', '  dcl-ds d likeds(base_t) inz;', '  return d.code;', more), '  ');
});

test('a reference parameter shares storage and a CONST parameter of another type is a copy', () => {
  const more = `dcl-proc change;
  dcl-pi *n;
    given  int(10) const;
    target int(10);
  end-pi;
  target += 1;
  target += given;
end-proc;`;
  assert.equal(probe('int(10)', '  dcl-s n int(10) inz(5);', '  change(n: n);\n  return n;', more), '12');
  assert.equal(probe('int(10)', '  dcl-s n int(10) inz(5);\n  dcl-s p packed(5: 0) inz(5);', '  change(p: n);\n  return n;', more), '11');
});

test('global and STATIC storage lasts from call to call', () => {
  const more = `dcl-s calls int(10);
dcl-proc count;
  dcl-pi *n int(10) end-pi;
  dcl-s own int(10) static;
  dcl-s fresh int(10);
  own += 1;
  fresh += 1;
  calls += 1;
  return own * 100 + calls * 10 + fresh;
end-proc;`;
  assert.equal(probe('int(10)', '  dcl-s last int(10);', '  last = count();\n  last = count();\n  return count();', more), '331');
});

test('MONITOR sees the status of the failure and 202 for a failed call', () => {
  const body = (failing) => `  monitor;\n    ${failing}\n  on-error *all;\n    return %status();\n  endmon;\n  return n;`;
  const n = '  dcl-s n int(10);\n  dcl-s p packed(3: 0) inz(999);\n  dcl-s t varchar(5) inz(\'1x\');';
  assert.equal(probe('int(10)', n, body('p += 1;')), '103');
  assert.equal(probe('int(10)', n, body('n = 1 / n;')), '102');
  assert.equal(probe('int(10)', n, body('n = %int(t);')), '105');
  assert.equal(probe('int(10)', n, body('n = %len(%subst(t: 4: 1));')), '100');
  assert.equal(probe('int(10)', n, body('n = fails();'), 'dcl-proc fails;\n  dcl-pi *n int(10) end-pi;\n  dcl-s z int(10);\n  return 1 / z;\nend-proc;'), '202');
});

test('a FOR loop stores the index one step past the limit', () => {
  assert.equal(probe('int(10)', '  dcl-s i int(10);', '  for i = 1 to 3;\n  endfor;\n  return i;'), '4');
});

test('%SUBST assigns a part, and a *VARSIZE parameter is read only where the program looks', () => {
  assert.equal(probe('char(6)', "  dcl-s t char(6) inz('abcdef');", "  %subst(t: 3: 2) = 'X';\n  return t;"), 'abX ef');
  const more = 'dcl-proc second;\n  dcl-pi *n char(1);\n    data char(1000) const options(*varsize);\n  end-pi;\n  return %subst(data: 2: 1);\nend-proc;\ndcl-proc far;\n  dcl-pi *n char(1);\n    data char(1000) const options(*varsize);\n  end-pi;\n  return %subst(data: 900: 1);\nend-proc;';
  assert.equal(probe('char(1)', "  dcl-s t varchar(5) inz('abc');", '  return second(%trim(t));', more), 'b');
  assert.throws(() => probe('char(1)', "  dcl-s t varchar(5) inz('abc');", '  return far(%trim(t));', more), NotInterpreted);
});

test('dates, durations and timestamps', () => {
  assert.equal(probe('date(*iso)', "  dcl-s d date(*iso) inz(d'2026-01-31');", '  return d + %months(1);'), '2026-02-28');
  assert.equal(probe('int(10)', "  dcl-s a timestamp inz(z'2026-01-31-23.59.59.000000');\n  dcl-s b timestamp inz(z'2026-02-01-00.00.01.500000');", '  return %diff(b: a: *mseconds);'), '2500000');
  assert.equal(probe('ind', "  dcl-s t varchar(10) inz('2026-02-30');", '  test(de) *iso t;\n  return %error();'), true);
});

test('a data area is read by its name at run time, and a missing one sets %ERROR', () => {
  const more = 'dcl-s areaName varchar(21);\ndcl-s point char(4) dtaara(areaName);';
  const run = (area) => probe('char(5)', '', `  areaName = 'LIB/${area}';\n  in(e) point;\n  if %error();\n    return 'none';\n  endif;\n  return point;`, more, new SystemStandIn({ library: 'LIB', areas: { A: 'ABCD' } }).host());
  assert.equal(run('A'), 'ABCD ');
  assert.equal(run('B'), 'none ');
});

test('%SPLIT follows the table of separators in the ILE RPG Reference', () => {
  const run = (call) => probe('varchar(60)', '  dcl-s part varchar(10);\n  dcl-s all varchar(60);', `  for-each part in ${call};\n    all += '<' + part + '>';\n  endfor;\n  return all;`);
  assert.equal(run("%split(' one  two ')"), '<one><two>');
  assert.equal(run("%split('..abc..def..': '.')"), '<abc><def>');
  assert.equal(run("%split('..abc..def..': '.': *allsep)"), '<><><abc><><def><><>');
  assert.equal(run("%split('Today is Monday. Tomorrow is Tuesday.': '. ')"), '<Today><is><Monday><Tomorrow><is><Tuesday>');
  assert.equal(run("%split('': '.': *allsep)"), '');
});

test('an object lock is counted, and a command that fails sets %ERROR', () => {
  const more = "dcl-s processor char(21) inz('QSYS/QCMDEXC');\ndcl-pr command extpgm(processor);\n  text char(100) const options(*varsize);\n  size packed(15: 5) const;\nend-pr;\ndcl-proc run;\n  dcl-pi *n ind;\n    text varchar(100) const;\n  end-pi;\n  callp(e) command(text: %len(text));\n  return not %error();\nend-proc;";
  const system = new SystemStandIn({ library: 'LIB', areas: { A: ' ' } });
  const run = (text) => probe('ind', '', `  return run('${text}');`, more, system.host());
  assert.equal(run('ALCOBJ OBJ((LIB/A *DTAARA *EXCLRD)) WAIT(0)'), true);
  assert.equal(run('DLCOBJ OBJ((LIB/A *DTAARA *EXCLRD))'), true);
  assert.equal(run('DLCOBJ OBJ((LIB/A *DTAARA *EXCLRD))'), false);
  assert.equal(run('ALCOBJ OBJ((LIB/B *DTAARA *EXCLRD)) WAIT(0)'), false);
  assert.throws(() => run('CLRPFM FILE(LIB/A)'), NotInterpreted);
});

test('an unknown construct stops the run with its place', () => {
  assert.throws(() => probe('float(8)', '', '  return 1;'), (x) => { assert.match(x.message, /RPG-FLOAT|float/); return true; });
  assert.throws(() => probe('char(10)', "  dcl-s n packed(5: 0) inz(12);", "  return %editc(n: 'J');"), (x) => { assert.ok(x instanceof NotInterpreted); assert.match(x.message, /^src\/probe\.rpgle:\d+:\d+ %EDITC/); return true; });
});
