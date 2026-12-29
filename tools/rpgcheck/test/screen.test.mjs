import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDds } from '../src/dds/parser.mjs';
import { checkDds, displayLength } from '../src/dds/check.mjs';
import { Diagnostics } from '../src/diag.mjs';
import { brokenSnippets, check, show } from './helpers.mjs';

const DDS = `     A                                      DSPSIZ(24 80 *DS3)
     A                                      INDARA
     A                                      CF03(03 'Exit')
     A          R ROWS                      SFL
     A            RNAME         20A  O  5  2
     A            RAMOUNT       13Y 2O  5 24EDTCDE(J)
     A          R HEAD                      SFLCTL(ROWS)
     A                                      SFLPAG(12)
     A                                      SFLSIZ(60)
     A                                      OVERLAY
     A  31                                  SFLDSP
     A  32                                  SFLDSPCTL
     A  33                                  SFLCLR
     A  34                                  SFLEND(*MORE)
     A                                  1 30'Account list'
     A                                      DSPATR(HI)
     A                                  3  2'Owner . . :'
     A            OWNER         30A  B  3 14CHECK(LC)
     A  61                                  ERRMSG('Owner is unknown.' 61)
     A          R FOOT
     A                                 23  2'F3=Exit'
     A                                      COLOR(BLU)
`;

const PROGRAM = `**free
ctl-opt datfmt(*iso) option(*srcstmt: *nodebugio);

dcl-f listd workstn indds(keys) sfile(ROWS: rowNo);

dcl-ds keys qualified len(99);
  exit         ind pos(3);
  showRows     ind pos(31);
  showHead     ind pos(32);
  clearRows    ind pos(33);
  lastRow      ind pos(34);
  unknownOwner ind pos(61);
end-ds;

dcl-s rowNo zoned(4: 0) inz(0);

keys.clearRows = *on;
write HEAD;
keys.clearRows = *off;
keys.showHead = *on;
keys.lastRow = *on;
dow not keys.exit;
  RNAME = 'Synthetic owner';
  RAMOUNT = 1250.50;
  rowNo += 1;
  write ROWS;
  keys.showRows = (rowNo > 0);
  write FOOT;
  exfmt HEAD;
  keys.unknownOwner = (OWNER = '');
enddo;
*inlr = *on;
return;
`;
const files = { 'dds/listd.dspf': DDS, 'src/list.pgm.rpgle': PROGRAM };

brokenSnippets('display file', { files, target: 'dds/listd.dspf' }, [
  ['record format letter in the wrong column', '     A          R FOOT', '     A         R FOOT ', 'DDS-COLUMN', { cascade: true }],
  ['field name that starts in the wrong column', '     A            OWNER         30A', '     A             OWNER        30A', 'DDS-NAME', { cascade: true }],
  ['length that is not right-aligned', 'RNAME         20A  O', 'RNAME        20 A  O', 'DDS-COLUMN', { cascade: true }],
  ['line longer than 80 columns', "ERRMSG('Owner is unknown.' 61)", "ERRMSG('Owner is unknown to this bank.' 61)", 'DDS-WIDTH', { cascade: true }],
  ['unknown keyword', 'COLOR(BLU)', 'COLOUR(BLU)', 'DDS-KEYWORD'],
  ['keyword at the wrong level', '     A                                      OVERLAY\n', '     A                                      OVERLAY EDTCDE(J)\n', 'DDS-LEVEL'],
  ['display attribute that does not exist', 'DSPATR(HI)', 'DSPATR(XX)', 'DDS-ARGS'],
  ['constant without a closing quote', "'F3=Exit'", "'F3=Exit", 'DDS-QUOTE', { also: ['DDS-CONSTANT'] }],
  ['field that ends past column 80', '30A  B  3 14', '30A  B  3 60', 'DDS-BOUNDS'],
  ['line outside the screen', "     A                                 23  2'F3=Exit'", "     A                                 25  2'F3=Exit'", 'DDS-BOUNDS'],
  ['overlapping fields', '20A  O  5  2', '20A  O  5  5', 'DDS-OVERLAP', { line: 1 }],
  ['field directly behind another field', '13Y 2O  5 24', '13Y 2O  5 22', 'DDS-OVERLAP'],
  ['more decimals than digits', '13Y 2O', ' 1Y 2O', 'DDS-LENGTH', { cascade: true }],
  ['edit code on a character field', '     A            RNAME         20A  O  5  2', '     A            RNAME         20A  O  5  2EDTCDE(J)', 'DDS-TYPE'],
  ['duplicate field', '     A            RAMOUNT       13Y 2O  5 24EDTCDE(J)', '     A            RNAME         13Y 2O  5 24EDTCDE(J)', 'DDS-DUP', { cascade: true }],
  ['subfile without its control record behind it', '     A          R HEAD                      SFLCTL(ROWS)', '     A          R HEAD                      SFLCTL(ROW)', 'DDS-SUBFILE', { cascade: true }],
  ['control record without a page size', '     A                                      SFLPAG(12)\n', '', 'DDS-SUBFILE', { in: 'dds/listd.dspf', cascade: true }],
  ['page larger than the subfile', 'SFLSIZ(60)', 'SFLSIZ(6)', 'DDS-SUBFILE'],
  ['subfile longer than the screen', 'SFLPAG(12)', 'SFLPAG(22)', 'DDS-BOUNDS'],
  ['SFLCLR without an indicator', '     A  33                                  SFLCLR', '     A                                      SFLCLR', 'DDS-OPTION', { also: ['DDS-INDICATOR'] }],
  ['message without an indicator', "     A  61                                  ERRMSG('Owner is unknown.' 61)", "     A                                      ERRMSG('Owner is unknown.' 61)", 'DDS-OPTION'],
  ['indicator that the program does not define', '     A  34                                  SFLEND(*MORE)', '     A  35                                  SFLEND(*MORE)', 'DDS-INDICATOR'],
  ['same function key as CA and CF', "     A                                      CF03(03 'Exit')", "     A                                      CF03(03 'Exit') CA03(03 'Exit')", 'DDS-FKEY'],
  ['two-digit function key indicator', "CF03(03 'Exit')", "CF03(3 'Exit')", 'DDS-KEYWORD', { cascade: true }],
]);

brokenSnippets('program with a display file', { files, target: 'src/list.pgm.rpgle' }, [
  ['display file that does not exist', 'dcl-f listd ', 'dcl-f lists ', 'RPG-FILE', { cascade: true }],
  ['record format that does not exist', 'write FOOT;', 'write FEET;', 'RPG-UNDEF', { cascade: true }],
  ['display field that does not exist', "RNAME = 'Synthetic owner';", "RNAMES = 'Synthetic owner';", 'RPG-UNDEF', { cascade: true }],
  ['EXFMT of a subfile record', 'exfmt HEAD;', 'exfmt HEAD;\n  exfmt ROWS;', 'RPG-FILE', { line: 1 }],
  ['subfile without SFILE', ' sfile(ROWS: rowNo)', '', 'RPG-FILE', { cascade: true, line: 22 }],
  ['indicator structure without a used indicator', '  lastRow      ind pos(34);\n', '', 'DDS-INDICATOR', { in: 'dds/listd.dspf', cascade: true }],
  ['name of a program field equal to a display field in another case', 'dcl-s rowNo zoned(4: 0) inz(0);', 'dcl-s rowNo zoned(4: 0) inz(0);\ndcl-s owner char(30);', 'RPG-DUP', { line: 1, cascade: true }],
]);

test('displayed length of edited numbers', () => {
  const f = (len, dec, code, usage = 'O', type = 'Y') => ({ len, dec, type, usage, keywords: code ? [{ name: 'EDTCDE', args: [{ k: 'word', v: code }] }] : [] });
  assert.equal(displayLength(f(13, 2, 'J')), 13 + 3 + 1 + 1);
  assert.equal(displayLength(f(13, 2, 'L')), 13 + 1 + 1);
  assert.equal(displayLength(f(8, 0, 'Y')), 10);
  assert.equal(displayLength(f(5, 0, 'Z')), 5);
  assert.equal(displayLength(f(9, 2, null, 'B')), 10);
});

test('fields conditioned by opposite indicators may share a place', () => {
  const diags = new Diagnostics();
  const dds = '     A          R ONE\n     A  40        AAA           10A  O  5  2\n     A N40        BBB           10A  O  5  2\n';
  checkDds(parseDds(dds, 'one.dspf', diags), diags);
  assert.deepEqual(diags.items, []);
});

test('program-described printer file', () => {
  const p = (line) => ({ 'src/print.pgm.rpgle': `**free\nctl-opt main(print);\ndcl-f qsysprt printer(132) usropn;\ndcl-ds row len(${line}) qualified;\n  text char(${line}) pos(1);\nend-ds;\ndcl-proc print;\n  open qsysprt;\n  row.text = 'done';\n  write qsysprt row;\n  close qsysprt;\nend-proc;\n` });
  assert.equal(show(check(p(132))), '');
  assert.deepEqual(check(p(133)).map((d) => `${d.rule} ${d.line}`), ['RPG-FILE 10']);
});
