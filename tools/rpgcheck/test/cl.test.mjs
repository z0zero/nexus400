import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Diagnostics } from '../src/diag.mjs';
import { Project } from '../src/project.mjs';
import { brokenSnippets, check, show, withTree } from './helpers.mjs';

const CLLE = `/* Starts the end-of-day batch for one library. */
             PGM        PARM(&LIB &DATE)

             DCL        VAR(&LIB) TYPE(*CHAR) LEN(10)
             DCL        VAR(&DATE) TYPE(*CHAR) LEN(10)
             DCL        VAR(&TEXT) TYPE(*CHAR) LEN(50)
             DCL        VAR(&COUNT) TYPE(*INT) VALUE(0)
             DCL        VAR(&READY) TYPE(*LGL) VALUE('0')
             MONMSG     MSGID(CPF0000 MCH0000) EXEC(GOTO CMDLBL(FAILED))

             CHKOBJ     OBJ(&LIB) OBJTYPE(*LIB)
             MONMSG     MSGID(CPF9801) EXEC(DO)
               CRTLIB     LIB(&LIB) TYPE(*TEST) +
                            TEXT('Nightly test library')
             ENDDO
             ADDLIBLE   LIB(&LIB)
             MONMSG     MSGID(CPF2103) /* Already in the list. */
             IF         COND(&DATE *EQ ' ') THEN(DO)
               CHGVAR     VAR(&TEXT) VALUE('No date for' *BCAT &LIB)
               GOTO       CMDLBL(FAILED)
             ENDDO
             ELSE       CMD(CHGVAR VAR(&READY) VALUE('1'))
             DOWHILE    COND(&COUNT *LT 3 *AND &READY)
               CHGVAR     VAR(&COUNT) VALUE(&COUNT + 1)
               CALLSUBR   SUBR(STEP)
             ENDDO
             CALL       PGM(CLOSE) PARM(&DATE)
             RETURN

 FAILED:     SNDPGMMSG  MSGID(CPF9898) MSGF(QCPFMSG) MSGDTA(&TEXT) +
                          MSGTYPE(*ESCAPE)
             MONMSG     MSGID(CPF0000)

             SUBR       SUBR(STEP)
               DLYJOB     DLY(1)
             ENDSUBR
             ENDPGM
`;
const CLOSE = `             PGM        PARM(&DATE)
             DCL        VAR(&DATE) TYPE(*CHAR) LEN(10)
             DSPJOBLOG  OUTPUT(*PRINT)
             MONMSG     MSGID(CPF0000)
             SNDPGMMSG  MSG(&DATE)
             ENDPGM
`;
const files = { 'cl/start.pgm.clle': CLLE, 'cl/close.pgm.clle': CLOSE };

brokenSnippets('CL', { files, target: 'cl/start.pgm.clle' }, [
  ['program without ENDPGM', '             ENDSUBR\n             ENDPGM\n', '             ENDSUBR\n', 'CL-PGM', { in: 'cl/start.pgm.clle' }],
  ['variable that is not declared', 'VALUE(&COUNT + 1)', 'VALUE(&COUNTER + 1)', 'CL-UNDEF'],
  ['DCL after an executable command', '             ADDLIBLE   LIB(&LIB)', '             DCL        VAR(&LATE) TYPE(*CHAR) LEN(1)\n             ADDLIBLE   LIB(&LIB)', 'CL-ORDER', { also: ['CL-UNUSED', 'CL-MONMSG'] }],
  ['variable name longer than 10 characters', 'VAR(&READY) TYPE(*LGL)', 'VAR(&READYTOSTART) TYPE(*LGL)', 'CL-DCL', { cascade: true }],
  ['length outside the type', 'TYPE(*INT) VALUE(0)', 'TYPE(*INT) LEN(3) VALUE(0)', 'CL-DCL'],
  ['initial value longer than the variable', 'TYPE(*CHAR) LEN(50)', "TYPE(*CHAR) LEN(5) VALUE('Failed')", 'CL-TRUNC', { cascade: true }],
  ['unknown command', 'CHKOBJ     OBJ(&LIB) OBJTYPE(*LIB)', 'CHKOBJT    OBJ(&LIB) OBJTYPE(*LIB)', 'CL-COMMAND'],
  ['unknown parameter', 'LIB(&LIB) TYPE(*TEST) +', 'LIB(&LIB) KIND(*TEST) +', 'CL-PARM'],
  ['required parameter missing', 'CHKOBJ     OBJ(&LIB) OBJTYPE(*LIB)', 'CHKOBJ     OBJ(&LIB)', 'CL-PARM'],
  ['value outside a closed list', 'TYPE(*TEST) +', 'TYPE(*TRIAL) +', 'CL-VALUE'],
  ['continuation character missing', 'LIB(&LIB) TYPE(*TEST) +', 'LIB(&LIB) TYPE(*TEST)', 'CL-SYNTAX', { line: 1, cascade: true }],
  ['comment behind a continuation character', 'LIB(&LIB) TYPE(*TEST) +', 'LIB(&LIB) TYPE(*TEST) + /* test */', 'CL-CONTINUE', { cascade: true }],
  ['quote that is not closed', "TEXT('Nightly test library')", "TEXT('Nightly test library)", 'CL-QUOTE', { cascade: true }],
  ['parenthesis that is not closed', 'CHKOBJ     OBJ(&LIB) OBJTYPE(*LIB)', 'CHKOBJ     OBJ(&LIB OBJTYPE(*LIB)', 'CL-SYNTAX', { cascade: true }],
  ['group without ENDDO', '               CALLSUBR   SUBR(STEP)\n             ENDDO\n', '               CALLSUBR   SUBR(STEP)\n', 'CL-BLOCK', { line: -2, cascade: true }],
  ['jump to a missing label', '               GOTO       CMDLBL(FAILED)', '               GOTO       CMDLBL(FAIL)', 'CL-LABEL'],
  ['subroutine that does not exist', 'CALLSUBR   SUBR(STEP)', 'CALLSUBR   SUBR(STEPS)', 'CL-LABEL', { also: ['CL-UNUSED'] }],
  ['MONMSG after ENDDO', '             ENDDO\n             ADDLIBLE   LIB(&LIB)', '             ENDDO\n             MONMSG     MSGID(CPF9999)\n             ADDLIBLE   LIB(&LIB)', 'CL-MONMSG', { line: 1 }],
  ['program-level MONMSG that runs another command', 'EXEC(GOTO CMDLBL(FAILED))', 'EXEC(RETURN)', 'CL-MONMSG'],
  ['message identifier of the wrong form', 'MONMSG     MSGID(CPF2103)', 'MONMSG     MSGID(CPF21)', 'CL-MSGID'],
  ['operator of another language', "COND(&DATE *EQ ' ')", "COND(&DATE == ' ')", 'CL-OPERATOR', { cascade: true }],
  ['number compared with text', 'COND(&COUNT *LT 3 *AND &READY)', "COND(&COUNT *LT '3' *AND &READY)", 'CL-TYPE'],
  ['escape without a message identifier', 'MSGID(CPF9898) MSGF(QCPFMSG) MSGDTA(&TEXT) +', 'MSG(&TEXT) +', 'CL-MESSAGE'],
  ['called program that does not exist', 'CALL       PGM(CLOSE)', 'CALL       PGM(CLOSED)', 'LINK-PGM'],
  ['called with too many parameters', 'PGM(CLOSE) PARM(&DATE)', 'PGM(CLOSE) PARM(&DATE &LIB)', 'LINK-PARM'],
  ['called with a shorter variable', 'VAR(&DATE) TYPE(*CHAR) LEN(10)', 'VAR(&DATE) TYPE(*CHAR) LEN(8)', 'LINK-PARM', { line: 22 }],
  ['variable name without the ampersand', '             ADDLIBLE   LIB(&LIB)', '             ADDLIBLE   LIB(LIB)', 'CL-NAME'],
  ['qualified name without a library', 'CALL       PGM(CLOSE)', 'CALL       PGM(/CLOSE)', 'CL-NAME', { cascade: true }],
  ['arithmetic operator between texts', "VALUE('No date for' *BCAT &LIB)", "VALUE('No date for' * &LIB)", 'CL-TYPE'],
  ['label that nothing uses', '             RETURN\n', ' DONE:       RETURN\n', 'CL-UNUSED'],
]);

const CORE_COPY = `**free
dcl-pr nxAdd int(10);
  a int(10) const;
  b int(10) const;
end-pr;
dcl-pr nxTwice int(10);
  a int(10) const;
end-pr;
`;
const CORE = `**free
ctl-opt nomain;
/include 'inc/core.rpgleinc'
dcl-proc nxAdd export;
  dcl-pi *n int(10);
    a int(10) const;
    b int(10) const;
  end-pi;
  return a + b;
end-proc;
dcl-proc nxTwice export;
  dcl-pi *n int(10);
    a int(10) const;
  end-pi;
  return nxAdd(a: a);
end-proc;
`;
const MAIN = `**free
ctl-opt main(entry);
/include 'inc/core.rpgleinc'
dcl-proc entry;
  dcl-pi *n extpgm('ENTRY');
    total int(10);
  end-pi;
  total = nxTwice(nxAdd(1: 2));
end-proc;
`;
const BND = `STRPGMEXP PGMLVL(*CURRENT) SIGNATURE('CORE 1.1')
  EXPORT SYMBOL('NXADD')
  EXPORT SYMBOL('NXTWICE')
ENDPGMEXP
STRPGMEXP PGMLVL(*PRV) SIGNATURE('CORE 1.0')
  EXPORT SYMBOL('NXADD')
ENDPGMEXP
`;
const linked = { files: { 'inc/core.rpgleinc': CORE_COPY, 'core/core.rpgle': CORE, 'pgm/entry.pgm.rpgle': MAIN, 'srv/core.bnd': BND }, config: { servicePrograms: { CORE: 'core' } } };

brokenSnippets('binder source', { ...linked, target: 'srv/core.bnd' }, [
  ['symbol that no module exports', "  EXPORT SYMBOL('NXTWICE')", "  EXPORT SYMBOL('NXTHRICE')", 'BND-SYMBOL', { also: ['LINK-EXPORT'] }],
  ['symbol in another case', "  EXPORT SYMBOL('NXTWICE')", "  EXPORT SYMBOL('nxTwice')", 'BND-SYMBOL', { also: ['LINK-EXPORT'] }],
  ['two current levels', 'PGMLVL(*PRV)', 'PGMLVL(*CURRENT)', 'BND-SYNTAX', { in: 'srv/core.bnd' }],
  ['signature longer than 16 bytes', "'CORE 1.1'", "'CORE LIBRARY RELEASE 1.1'", 'BND-SYNTAX'],
  ['old level that is not a prefix of the current one', "  EXPORT SYMBOL('NXADD')\n  EXPORT SYMBOL('NXTWICE')", "  EXPORT SYMBOL('NXTWICE')\n  EXPORT SYMBOL('NXADD')", 'BND-ORDER', { in: 'srv/core.bnd' }],
  ['parameter that EXPORT does not have', "  EXPORT SYMBOL('NXTWICE')", "  EXPORT SYMBLO('NXTWICE')", 'BND-SYNTAX', { cascade: true }],
  ['export block that is not closed', "ENDPGMEXP\nSTRPGMEXP PGMLVL(*PRV)", 'STRPGMEXP PGMLVL(*PRV)', 'BND-SYNTAX', { in: 'srv/core.bnd' }],
  ['command that is not binder language', 'ENDPGMEXP\nSTRPGMEXP PGMLVL(*PRV)', 'ENDPGMEXP\nDLTPGM\nSTRPGMEXP PGMLVL(*PRV)', 'BND-SYNTAX', { line: 1 }],
]);

brokenSnippets('module links', { ...linked, target: 'inc/core.rpgleinc' }, [
  ['prototype that differs from the exported procedure', 'dcl-pr nxTwice int(10);\n  a int(10) const;', 'dcl-pr nxTwice int(10);\n  a int(20) const;', 'RPG-SIGNATURE', { in: 'core/core.rpgle' }],
  ['export name changed by EXTPROC of the prototype', 'dcl-pr nxTwice int(10);', "dcl-pr nxTwice int(10) extproc('nxDouble');", 'LINK-EXPORT', { in: 'pgm/entry.pgm.rpgle', also: ['BND-SYMBOL'] }],
  ['procedure that no module exports', "dcl-proc entry;\n  dcl-pi *n extpgm('ENTRY');\n    total int(10);\n  end-pi;\n  total = nxTwice(", "dcl-pr nxHalf int(10);\n  a int(10) const;\nend-pr;\ndcl-proc entry;\n  dcl-pi *n extpgm('ENTRY');\n    total int(10);\n  end-pi;\n  total = nxHalf(", 'LINK-UNDEF', { file: 'pgm/entry.pgm.rpgle', line: 7 }],
]);

const BUILD = `             PGM
             DCL        VAR(&OBJ) TYPE(*CHAR) LEN(10)
             MONMSG     MSGID(CPF0000)
             CRTSRVPGM  SRVPGM(MYLIB/CORE) MODULE(MYLIB/CORE) +
                          EXPORT(*SRCFILE) SRCSTMF('srv/core.bnd')
             CHGVAR     VAR(&OBJ) VALUE('ENTRY')
             CALLSUBR   SUBR(BIND)
             RETURN
             SUBR       SUBR(BIND)
             CRTPGM     PGM(MYLIB/&OBJ) MODULE(MYLIB/&OBJ) +
                          BNDSRVPGM((MYLIB/CORE))
             ENDSUBR
             ENDPGM
`;
brokenSnippets('binding', { files: { ...linked.files, 'cl/build.pgm.clle': BUILD }, config: linked.config, target: 'cl/build.pgm.clle' }, [
  ['service program that is not bound', ' +\n                          BNDSRVPGM((MYLIB/CORE))', '', 'LINK-BIND'],
  ['other service program', 'BNDSRVPGM((MYLIB/CORE))', 'BNDSRVPGM((MYLIB/COPE))', 'LINK-BIND', { line: -1 }],
]);

// START is bound into MENU, which adopts its owner. The library list must not choose what it calls.
const ownObject = "dcl-pr ownObject varchar(21);\n  name varchar(10) const;\nend-pr;\n";
const adopting = {
  config: { ownObject: 'ownObject', servicePrograms: { CORE: 'core' } },
  files: {
    'core/own.rpgle': `**free\nctl-opt nomain;\n${ownObject}dcl-proc ownObject export;\n  dcl-pi *n varchar(21);\n    name varchar(10) const;\n  end-pi;\n  return 'MYLIB/' + name;\nend-proc;\n`,
    'srv/core.bnd': "STRPGMEXP PGMLVL(*CURRENT) SIGNATURE('CORE 1')\n  EXPORT SYMBOL('OWNOBJECT')\nENDPGMEXP\n",
    'pgm/menu.pgm.rpgle': `**free
ctl-opt main(menu);
${ownObject}dcl-s target char(21);
dcl-pr callTarget extpgm(target);
  code char(3) const options(*nopass);
end-pr;
dcl-s due char(21);
dcl-pr callDue extpgm(due);
  code char(3) const options(*nopass);
end-pr;
dcl-pr sendMessage extpgm('QSYS/QMHSNDPM');
  id char(7) const;
end-pr;
dcl-proc menu;
  dcl-pi *n extpgm('MENU') end-pi;
  start('ORDER');
  due = ownObject('ORDER');
  callDue('NEW');
  sendMessage('BNK0001');
end-proc;
dcl-proc start;
  dcl-pi *n;
    program varchar(10) const;
    code    char(3) const options(*nopass);
  end-pi;
  target = ownObject(program);
  if %parms() >= %parmnum(code);
    callTarget(code);
  else;
    callTarget();
  endif;
end-proc;
`,
    'pgm/order.pgm.rpgle': "**free\nctl-opt main(order);\ndcl-proc order;\n  dcl-pi *n extpgm('ORDER');\n    code char(3) const options(*nopass);\n  end-pi;\n  if %parms() > 0 and code = '';\n    return;\n  endif;\nend-proc;\n",
    'cl/night.pgm.clle': "             PGM\n             MONMSG     MSGID(CPF0000)\n             CALL       PGM(MYLIB/MENU)\n             ENDPGM\n",
    'cl/build.pgm.clle': `             PGM
             DCL        VAR(&LIB) TYPE(*CHAR) LEN(10) VALUE('MYLIB')
             MONMSG     MSGID(CPF0000)
             CRTPGM     PGM(&LIB/MENU) MODULE(&LIB/MENU) +
                          BNDSRVPGM((&LIB/CORE)) USRPRF(*OWNER)
             CRTPGM     PGM(&LIB/ORDER) MODULE(&LIB/ORDER)
             CRTBNDCL   PGM(&LIB/NIGHT) SRCFILE(&LIB/QCLSRC) +
                          USRPRF(*OWNER)
             ENDPGM
`,
  },
};
brokenSnippets('calls of a program that adopts its owner', { ...adopting, target: 'pgm/menu.pgm.rpgle' }, [
  ['system program without a library', "'QSYS/QMHSNDPM'", "'QMHSNDPM'", 'LINK-LIBL'],
  ['library list', "'QSYS/QMHSNDPM'", "'*LIBL/QMHSNDPM'", 'LINK-LIBL'],
  ['variable without a library', "due = ownObject('ORDER');", "due = 'ORDER';", 'LINK-LIBL'],
  ['variable that is not set', "  due = ownObject('ORDER');\n", '', 'LINK-LIBL', { in: 'pgm/menu.pgm.rpgle', also: ['RPG-UNUSED'] }],
  ['variable that names no program', "due = ownObject('ORDER');", "due = ownObject('ORDERS');", 'LINK-PGM'],
  ['prototype that does not fit the program', 'dcl-pr callDue extpgm(due);\n  code char(3) const', 'dcl-pr callDue extpgm(due);\n  code char(5) const', 'RPG-SIGNATURE'],
  ['starting procedure that is given no program', "start('ORDER');", "start('ORDRE');", 'LINK-PGM'],
  ['EXTPGM with a variable that is not defined', 'extpgm(due)', 'extpgm(dues)', 'RPG-UNDEF', { also: ['LINK-LIBL'] }],
  ['CL call through the library list', 'PGM(MYLIB/MENU)', 'PGM(MENU)', 'LINK-LIBL', { file: 'cl/night.pgm.clle' }],
]);

const MESSAGES = `             PGM        PARM(&LIB)
             DCL        VAR(&LIB) TYPE(*CHAR) LEN(10)
             MONMSG     MSGID(CPF0000) EXEC(GOTO CMDLBL(FAILED))
             CRTMSGF    MSGF(&LIB/BANKMSG) TEXT('Messages')
             ADDMSGD    MSGID(BNK0001) MSGF(&LIB/BANKMSG) +
                          MSG('Account &1 is closed.') FMT((*CHAR 12))
             SNDPGMMSG  MSGID(BNK0001) MSGF(&LIB/BANKMSG) MSGDTA('1')
             RETURN
 FAILED:     SNDPGMMSG  MSGID(CPF9898) MSGF(QCPFMSG) MSGDTA('Failed') +
                          MSGTYPE(*ESCAPE)
             MONMSG     MSGID(CPF0000)
             ENDPGM
`;
brokenSnippets('messages', { files: { 'cl/msgs.pgm.clle': MESSAGES }, target: 'cl/msgs.pgm.clle' }, [
  ['message added to a file that is not created', 'MSGID(BNK0001) MSGF(&LIB/BANKMSG) +', 'MSGID(BNK0001) MSGF(&LIB/BANKMSGS) +', 'CL-MESSAGE'],
  ['message that is not added', "MSGID(BNK0001) MSGF(&LIB/BANKMSG) MSGDTA('1')", "MSGID(BNK0002) MSGF(&LIB/BANKMSG) MSGDTA('1')", 'LINK-MESSAGE'],
  ['replacement variable without a format', 'is closed.', 'is closed since &2.', 'CL-MESSAGE', { line: -1 }],
  ['message text that is too long', 'is closed.', `is closed${' and closed'.repeat(12)}.`, 'CL-MESSAGE'],
]);

test('error constants and message texts must equal the catalogue', () => {
  const files = {
    'catalog/errors.json': JSON.stringify({ errors: [{ code: 'BNK0001', symbol: 'CLOSED', en: 'Account &1 is closed.' }, { code: 'BNK0002', symbol: 'MISSING', en: 'Missing.' }] }),
    'src/e.pgm.rpgle': "**free\nctl-opt main(e);\ndcl-c ERR_CLOSED 'CLOSED';\ndcl-c ERR_MISSING 'MISING';\ndcl-proc e;\n  dcl-pi *n extpgm('E');\n    symbol varchar(20);\n  end-pi;\n  symbol = ERR_CLOSED;\n  if symbol = '';\n    symbol = ERR_MISSING;\n  endif;\nend-proc;\n",
    'cl/msgs.pgm.clle': MESSAGES,
  };
  const found = withTree(files, (root) => {
    const diags = new Diagnostics();
    new Project({ root, diags, config: { errorConstantPrefix: 'ERR_', messageCatalog: { BANKMSG: 'en' } }, contracts: root }).run();
    return diags.sorted().filter((d) => d.rule === 'LINK-CONTRACT').map((d) => `${d.file}:${d.line} ${d.message}`);
  });
  assert.deepEqual(found, ["cl/msgs.pgm.clle:5 Message file BANKMSG has no message BNK0002", "src/e.pgm.rpgle:4 ERR_MISSING has the value 'MISING' instead of 'MISSING'"]);
});

test('service programs that bind in a circle', () => {
  const copy = '**free\ndcl-pr a1 int(10) end-pr;\ndcl-pr b1 int(10) end-pr;\n';
  const mod = (own, other) => `**free\nctl-opt nomain;\n/include 'inc/ab.rpgleinc'\ndcl-proc ${own} export;\n  dcl-pi *n int(10) end-pi;\n  return ${other}();\nend-proc;\n`;
  const bnd = (s) => `STRPGMEXP PGMLVL(*CURRENT) SIGNATURE('V1')\n  EXPORT SYMBOL('${s}')\nENDPGMEXP\n`;
  const found = check({ 'inc/ab.rpgleinc': copy, 'a/moda.rpgle': mod('a1', 'b1'), 'b/modb.rpgle': mod('b1', 'a1'), 'srv/a.bnd': bnd('A1'), 'srv/b.bnd': bnd('B1') }, { config: { servicePrograms: { A: 'a', B: 'b' } } });
  assert.deepEqual(found.map((d) => d.rule), ['LINK-CYCLE'], show(found));
});

test('an SQL procedure must match the program it runs', () => {
  const tree = (type) => ({ 'src/probe.pgm.rpgle': "**free\nctl-opt main(probe);\ndcl-proc probe;\n  dcl-pi *n extpgm('PROBE');\n    state varchar(7);\n    level int(10);\n  end-pi;\n  state = 'OPEN';\n  level = 1;\nend-proc;\n", 'sql/probe.sqlprc': `create or replace procedure PROBE (\n  out p_state varchar(7),\n  out p_level ${type}\n)\n  language rpgle\n  specific PROBE\n  no sql\n  program type main\n  external name 'LIB/PROBE'\n  parameter style general;\n` });
  assert.equal(show(check(tree('integer')).filter((d) => d.severity === 'error')), '');
  const inMode = { ...tree('integer') };
  inMode['sql/probe.sqlprc'] = inMode['sql/probe.sqlprc'].replace('out p_state', 'in p_state');
  assert.deepEqual(check(inMode).filter((d) => d.rule === 'LINK-PARM').map((d) => `${d.severity} ${d.line}`), ['warning 2']);
  inMode['sql/probe.sqlprc'] = tree('integer')['sql/probe.sqlprc'].replace('language rpgle', 'language rpgel');
  assert.deepEqual(check(inMode).filter((d) => d.rule === 'SQL-SYNTAX').map((d) => d.line), [5]);
  assert.deepEqual(check(tree('bigint')).filter((d) => d.severity === 'error').map((d) => `${d.rule} ${d.line}`), ['LINK-PARM 3']);
});
