import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokenSnippets, check, show } from './helpers.mjs';

const COPY = `**free
/if defined(LEDGER_INC)
/eof
/endif
/define LEDGER_INC

dcl-c MAX_LINES 20;
dcl-s amount_t packed(19: 2) template;
dcl-ds line_t qualified template;
  account varchar(12);
  amount  like(amount_t);
  posted  ind;
end-ds;

dcl-pr postLine ind;
  line  likeds(line_t);
  total like(amount_t);
end-pr;

dcl-pr feeOf like(amount_t);
  amount  like(amount_t) const;
  percent packed(5: 2) const;
  waived  ind const options(*nopass);
end-pr;
`;

const MODULE = `**free
ctl-opt nomain datfmt(*iso) reqprexp(*require) option(*srcstmt: *nodebugio);

/include 'inc/ledger.rpgleinc'

dcl-enum kind qualified;
  debit  'D';
  credit 'C';
end-enum;

dcl-s runningTotal like(amount_t) inz(0);

dcl-proc postLine export;
  dcl-pi *n ind;
    line  likeds(line_t);
    total like(amount_t);
  end-pi;

  dcl-s fee like(amount_t);
  dcl-s names char(10) dim(MAX_LINES);
  dcl-s i int(10);
  dcl-s today date(*iso) inz(d'2026-01-30');
  dcl-s side char(1);

  if line.account = '';
    return *off;
  endif;
  for i = 1 to %elem(names);
    names(i) = 'ROW ' + %char(i);
  endfor;
  today = today + %days(3);
  side = kind.debit;
  select;
    when side = kind.credit;
      fee = 0;
    when %subdt(today: *days) = 1;
      fee = feeOf(line.amount: 1.25: *on);
    other;
      fee = feeOf(line.amount: 0.5);
  endsl;
  monitor;
    eval(h) line.amount = line.amount * 1.015;
  on-error;
    clearLine(line);
  endmon;
  total += line.amount + fee;
  runningTotal = total;
  line.posted = (runningTotal <> 0 and names(1) <> '' and %lookup('ROW 1': names) > 0);
  return line.posted;
end-proc;

dcl-proc feeOf export;
  dcl-pi *n like(amount_t);
    amount  like(amount_t) const;
    percent packed(5: 2) const;
    waived  ind const options(*nopass);
  end-pi;

  if %parms() >= %parmnum(waived) and waived;
    return 0;
  endif;
  return(h) amount * percent / 100;
end-proc;

dcl-proc clearLine;
  dcl-pi *n;
    line likeds(line_t);
  end-pi;

  clear line;
end-proc;
`;

const base = { files: { 'inc/ledger.rpgleinc': COPY, 'src/ledger.rpgle': MODULE }, target: 'src/ledger.rpgle', config: { allowPtfFeatures: ['DCL-ENUM'] } };

brokenSnippets('RPG', base, [
  ['source without **FREE in column 1', '**free\nctl-opt nomain', ' **free\nctl-opt nomain', 'RPG-FREE', { also: ['RPG-SYNTAX', 'RPG-LEX'] }],
  ['missing semicolon', 'runningTotal = total;', 'runningTotal = total', 'RPG-SEMICOLON'],
  ['unknown statement', 'runningTotal = total;', 'runningTotal = total;\n  frobnicate total;', 'RPG-OPCODE', { line: 1 }],
  ['unclosed character literal', "names(i) = 'ROW ' + %char(i);", "names(i) = 'ROW + %char(i);", 'RPG-LEX', { also: ['RPG-SEMICOLON'] }],
  ['copy member that does not exist', "/include 'inc/ledger.rpgleinc'", "/include 'inc/ledgers.rpgleinc'", 'RPG-COPY', { cascade: true }],
  ['undefined variable', 'runningTotal = total;', 'runningTotal = totl;', 'RPG-UNDEF'],
  ['undefined subfield', "if line.account = '';", "if line.acount = '';", 'RPG-UNDEF'],
  ['undefined procedure', 'clearLine(line);', 'clearRow(line);', 'RPG-UNDEF', { also: ['RPG-UNUSED'] }],
  ['duplicate variable', '  dcl-s side char(1);', '  dcl-s side char(1);\n  dcl-s SIDE char(2);', 'RPG-DUP', { line: 1 }],
  ['LIKE of an unknown template', 'dcl-s fee like(amount_t);', 'dcl-s fee like(money_t);', 'RPG-LIKE', { also: ['RPG-UNDEF'] }],
  ['packed length above 63', 'dcl-s fee like(amount_t);', 'dcl-s fee packed(64: 2);', 'RPG-SIZE', { also: ['RPG-PRECISION'] }],
  ['integer with an invalid digit count', 'dcl-s i int(10);', 'dcl-s i int(8);', 'RPG-SIZE'],
  ['declaration after a calculation', '  side = kind.debit;', '  side = kind.debit;\n  dcl-s late int(10);', 'RPG-ORDER', { line: 1, also: ['RPG-UNUSED', 'RPG-SYNTAX'] }],
  ['END-PROC with another name', '  clear line;\nend-proc;', '  clear line;\nend-proc clearLines;', 'RPG-ENDNAME', { line: 1 }],
  ['missing END-PROC', '  clear line;\nend-proc;\n', '  clear line;\n', 'RPG-BLOCK', { also: ['RPG-SYNTAX'], line: 1, in: 'src/ledger.rpgle' }],
  ['IF closed by ENDDO', '    return *off;\n  endif;', '    return *off;\n  enddo;', 'RPG-BLOCK', { line: -1 }],
  ['value procedure without RETURN', '  return line.posted;\n', '', 'RPG-RETURN', { in: 'src/ledger.rpgle' }],
  ['RETURN without a value', '    return *off;', '    return;', 'RPG-RETURN'],
  ['too few parameters', 'feeOf(line.amount: 0.5)', 'feeOf(line.amount)', 'RPG-ARITY'],
  ['too many parameters', 'feeOf(line.amount: 0.5)', 'feeOf(line.amount: 0.5: *off: 1)', 'RPG-ARITY'],
  ['character argument for a number', 'feeOf(line.amount: 0.5)', "feeOf(line.amount: '0.5')", 'RPG-ARG'],
  ['literal with too many decimals for a parameter', 'feeOf(line.amount: 0.5)', 'feeOf(line.amount: 0.505)', 'RPG-TRUNC'],
  ['expression passed by reference', 'clearLine(line);', "clearLine('X');", 'RPG-ARG'],
  ['prototype and interface differ in length', '    percent packed(5: 2) const;\n    waived  ind const options(*nopass);\n  end-pi;', '    percent packed(7: 2) const;\n    waived  ind const options(*nopass);\n  end-pi;', 'RPG-SIGNATURE', { in: 'src/ledger.rpgle' }],
  ['prototype and interface differ in passing', '    amount  like(amount_t) const;\n    percent packed(5: 2) const;\n    waived  ind const options(*nopass);\n  end-pi;', '    amount  like(amount_t);\n    percent packed(5: 2) const;\n    waived  ind const options(*nopass);\n  end-pi;', 'RPG-SIGNATURE', { in: 'src/ledger.rpgle' }],
  ['character literal longer than the target', 'side = kind.debit;', "side = 'DR';", 'RPG-TRUNC'],
  ['number assigned to a character field', 'side = kind.debit;', 'side = 1;', 'RPG-TYPE'],
  ['number joined to text without %CHAR', "'ROW ' + %char(i)", "'ROW ' + i", 'RPG-TYPE'],
  ['number used as a condition', "if line.account = '';", 'if i;', 'RPG-TYPE'],
  ['NOT applied before the comparison', "if line.account = '';", 'if not i = 1;', 'RPG-TYPE'],
  ['unknown built-in function', '%lookup(', '%lookupx(', 'RPG-BIF', { also: ['RPG-UNSUPPORTED'] }],
  ['built-in function with a missing argument', "%subdt(today: *days)", '%subdt(today)', 'RPG-BIFARGS', { also: ['RPG-BIFTYPE'] }],
  ['invalid date literal', "d'2026-01-30'", "d'2026-02-30'", 'RPG-LITERAL'],
  ['constant index beyond the array', 'names(1) <>', 'names(21) <>', 'RPG-INDEX'],
  ['loop that never ends', 'for i = 1 to %elem(names);', 'for i = 1 to %elem(names) by 0;', 'RPG-LITERAL'],
  ['edit code that does not exist', '%char(i)', "%editc(i: 'R')", 'RPG-BIFTYPE'],
  ['LEAVE outside a loop', '  runningTotal = total;', '  runningTotal = total;\n  leave;', 'RPG-BLOCK', { line: 1, also: ['RPG-DEAD', 'RPG-RETURN'] }],
  ['statement after RETURN', '    return *off;', '    return *off;\n    side = *blank;', 'RPG-DEAD', { line: 1 }],
  ['unused procedure', 'dcl-proc clearLine;', 'dcl-proc neverCalled;\nend-proc;\n\ndcl-proc clearLine;', 'RPG-UNUSED'],
  ['unused variable', '  dcl-s side char(1);', '  dcl-s side char(1);\n  dcl-s spare char(1);', 'RPG-UNUSED', { line: 1 }],
  ['parameter declared CONST is changed', '  return(h) amount * percent / 100;', '  amount = 1;\n  return(h) amount * percent / 100;', 'RPG-TARGET'],
  ['address of a CONST parameter is taken', '  return(h) amount * percent / 100;', '  dcl-s where pointer;\n\n  where = %addr(amount);\n  return(h) amount * percent / 100;', 'RPG-TARGET', { line: 2, also: ['RPG-ORDER', 'RPG-UNUSED'] }],
  ['constant is changed', '  runningTotal = total;', '  MAX_LINES = 5;', 'RPG-TARGET'],
  ['floating point literal', 'fee = 0;', 'fee = 1E2;', 'RPG-FLOAT'],
  ['empty error handler', '    clearLine(line);\n', '', 'RPG-EMPTY', { line: -1, also: ['RPG-UNUSED'] }],
  ['EXEC SQL in a source for the plain compiler', '  runningTotal = total;', '  exec sql commit;', 'SQL-EXEC', { also: ['RPG-UNUSED'] }],
  ['COMMIT operation outside the transaction owner', '  runningTotal = total;', '  commit;', 'TXN-OWNER', { also: ['RPG-UNUSED'] }],
  ['calculation in a NOMAIN module', 'dcl-proc postLine export;', 'runningTotal = 1;\n\ndcl-proc postLine export;', 'RPG-MAIN'],
  ['empty statement', '      fee = 0;', '      ;', 'RPG-EMPTY'],
  ['control option value that does not exist', '*srcstmt: *nodebugio', '*srcstmnt: *nodebugio', 'RPG-KEYWORD'],
  ['date format without the asterisk', 'datfmt(*iso)', 'datfmt(iso)', 'RPG-KEYWORD'],
  ['contradicting control options', '*srcstmt: *nodebugio', '*srcstmt: *nosrcstmt', 'RPG-KEYWORD'],
  ['constant parameter passed by reference', '  return(h) amount * percent / 100;', '  changeIt(amount);\n  return(h) amount * percent / 100;\nend-proc;\n\ndcl-proc changeIt;\n  dcl-pi *n;\n    value like(amount_t);\n  end-pi;\n\n  value = 0;', 'RPG-ARG', { also: ['RPG-TARGET'] }],
  ['exported procedure without a prototype', 'dcl-proc clearLine;', 'dcl-proc clearLine export;', 'RPG-NOPROTO'],
  ['unbalanced parentheses', 'fee = 0;', 'fee = (0;', 'RPG-SYNTAX'],
]);

brokenSnippets('copy member', { ...base, target: 'inc/ledger.rpgleinc' }, [
  ['guard that defines another name', '/define LEDGER_INC', '/define LEDGERS_INC', 'RPG-GUARD', { line: -3 }],
  ['parameters swapped between prototype and interface', '  amount  like(amount_t) const;\n  percent packed(5: 2) const;', '  percent like(amount_t) const;\n  amount  packed(5: 2) const;', 'RPG-SIGNATURE', { in: 'src/ledger.rpgle' }],
  ['parameter with another name in the prototype', '  percent packed(5: 2) const;', '  rate    packed(5: 2) const;', 'RPG-PARMNAME', { in: 'src/ledger.rpgle' }],
]);

test('a file with a directive /IF that is never closed', () => {
  const found = check({ 'src/a.rpgle': '**free\nctl-opt nomain;\n/if defined(X)\ndcl-s a char(1);\n' });
  assert.deepEqual(found.map((d) => [d.rule, d.line, d.col]), [['RPG-DIRECTIVE', 3, 1]]);
});

test('names are case-insensitive and /EOF ends a guarded copy member', () => {
  const twice = MODULE.replace("/include 'inc/ledger.rpgleinc'", "/include 'inc/ledger.rpgleinc'\n/include 'inc/ledger.rpgleinc'");
  assert.equal(show(check({ ...base.files, 'src/ledger.rpgle': twice.replace('runningTotal = total;', 'RUNNINGTOTAL = Total;') }, base)), '');
});

test('an object name longer than 10 characters', () => {
  const found = check({ 'inc/ledger.rpgleinc': COPY, 'src/ledgermodule.rpgle': MODULE }, base);
  assert.deepEqual(found.map((d) => d.rule), ['OBJ-NAME']);
});
