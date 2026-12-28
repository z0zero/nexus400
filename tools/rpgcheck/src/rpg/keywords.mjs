/**
 * Keyword and operation-code tables for the free-form subset.
 * Source: ILE RPG Reference 7.5, https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/sc092508.pdf
 * (tables 113-119, 121, 122 and 124).
 */

export const TYPE_KEYWORDS = new Set(['CHAR', 'VARCHAR', 'PACKED', 'ZONED', 'BINDEC', 'INT', 'UNS', 'FLOAT', 'IND', 'DATE', 'TIME', 'TIMESTAMP', 'POINTER', 'OBJECT', 'GRAPH', 'VARGRAPH', 'UCS2', 'VARUCS2', 'SQLTYPE']);

const FIELD = ['ALT', 'ALTSEQ', 'ASCEND', 'BASED', 'CCSID', 'CTDATA', 'DESCEND', 'DIM', 'DTAARA', 'EXPORT', 'EXTFMT', 'FROMFILE', 'IMPORT', 'INZ', 'LIKE', 'NOOPT', 'NULLIND', 'PERRCD', 'STATIC', 'TEMPLATE', 'TOFILE', 'CONST'];

export const DECL_KEYWORDS = {
  'dcl-s': new Set(FIELD),
  'dcl-ds': new Set(['ALIAS', 'ALIGN', 'BASED', 'CCSID', 'DIM', 'DTAARA', 'EXPORT', 'EXT', 'EXTNAME', 'IMPORT', 'INZ', 'LEN', 'LIKEDS', 'LIKEREC', 'NOOPT', 'NULLIND', 'OCCURS', 'PREFIX', 'PSDS', 'QUALIFIED', 'STATIC', 'TEMPLATE', 'POS', 'OVERLAY', 'SAMEPOS']),
  subfield: new Set(['ALT', 'ALTSEQ', 'ASCEND', 'CCSID', 'CTDATA', 'DESCEND', 'DIM', 'EXTFLD', 'EXTFMT', 'FROMFILE', 'INZ', 'LIKE', 'LIKEDS', 'LIKEREC', 'NULLIND', 'OVERLAY', 'PACKEVEN', 'PERRCD', 'POS', 'SAMEPOS', 'TOFILE']),
  'dcl-pr': new Set(['CCSID', 'DIM', 'EXTPGM', 'EXTPROC', 'LIKE', 'LIKEDS', 'LIKEREC', 'OPDESC', 'OVERLOAD', 'RTNPARM', 'STATIC']),
  'dcl-pi': new Set(['CCSID', 'DIM', 'EXTPGM', 'EXTPROC', 'LIKE', 'LIKEDS', 'LIKEREC', 'OPDESC', 'REQPROTO', 'RTNPARM', 'STATIC']),
  parameter: new Set(['ASCEND', 'CCSID', 'CONST', 'DESCEND', 'DIM', 'LIKE', 'LIKEDS', 'LIKEFILE', 'LIKEREC', 'NOOPT', 'NULLIND', 'OPTIONS', 'VALUE']),
  'dcl-f': new Set(['ALIAS', 'BLOCK', 'COMMIT', 'DEVID', 'DISK', 'EXTDESC', 'EXTFILE', 'EXTMBR', 'HANDLER', 'IGNORE', 'INCLUDE', 'INDDS', 'INFDS', 'INFSR', 'KEYED', 'LIKEFILE', 'MAXDEV', 'OFLIND', 'PASS', 'PREFIX', 'PRINTER', 'QUALIFIED', 'RENAME', 'SFILE', 'SLN', 'STATIC', 'TEMPLATE', 'TIMFMT', 'DATFMT', 'USAGE', 'USROPN', 'WORKSTN']),
  'dcl-proc': new Set(['EXPORT', 'PGMINFO', 'REQPROTO', 'SERIALIZE']),
  'dcl-enum': new Set(['QUALIFIED', 'LIKE', 'CCSID']),
};

export const CTL_KEYWORDS = new Set(['ACTGRP', 'ALLOC', 'ALTSEQ', 'ALWNULL', 'ALWUPD', 'ASSERT', 'AUT', 'BNDDIR', 'CCSID', 'CCSIDCVT', 'CHARCOUNT', 'CHARCOUNTTYPES', 'COPYNEST', 'COPYRIGHT', 'CURSYM', 'CVTOPT', 'DATEDIT', 'DATEYY', 'DATFMT', 'DCLOPT', 'DEBUG', 'DECEDIT', 'DECPREC', 'DFTACTGRP', 'DFTNAME', 'ENBPFRCOL', 'EXPROPTS', 'EXTBININT', 'FIXNBR', 'FLTDIV', 'FORMSALIGN', 'FTRANS', 'GENLVL', 'INDENT', 'INTPREC', 'LANGID', 'MAIN', 'NOMAIN', 'OPENOPT', 'OPTIMIZE', 'OPTION', 'PGMINFO', 'PRFDTA', 'REQPREXP', 'SRTSEQ', 'STGMDL', 'TEXT', 'THREAD', 'TIMFMT', 'TRUNCNBR', 'USRPRF', 'VALIDATE']);

const pair = (...names) => names.flatMap((n) => [`*${n}`, `*NO${n}`]);
/** Special values of CTL-OPT keywords with a closed list. Keywords that also accept names or literals are absent. */
export const CTL_VALUES = {
  DATFMT: ['*ISO', '*USA', '*EUR', '*JIS', '*MDY', '*DMY', '*YMD', '*JUL'], TIMFMT: ['*ISO', '*USA', '*EUR', '*JIS', '*HMS'],
  ALWNULL: ['*NO', '*INPUTONLY', '*USRCTL'], CVTOPT: pair('DATETIME', 'GRAPHIC', 'VARCHAR', 'VARGRAPHIC'), DCLOPT: ['*NOCHGDSLEN'],
  DECEDIT: ['*JOBRUN', '.', ',', '0.', '0,'], DEBUG: ['*DUMP', '*INPUT', '*RETVAL', '*XMLSAX', '*NO', '*YES'], DFTACTGRP: ['*YES', '*NO'], EXPROPTS: ['*MAXDIGITS', '*RESDECPOS', '*ALWBLANKNUM', '*USEDECEDIT', '*STRICTKEYS'],
  FIXNBR: pair('ZONED', 'INPUTPACKED'), OPTIMIZE: ['*NONE', '*BASIC', '*FULL'], OPTION: pair('XREF', 'GEN', 'SECLVL', 'SHOWCPY', 'EXPDDS', 'EXT', 'SHOWSKP', 'SRCSTMT', 'DEBUGIO', 'UNREF'),
  REQPREXP: ['*NO', '*WARN', '*REQUIRE'], STGMDL: ['*INHERIT', '*SNGLVL', '*TERASPACE'], THREAD: ['*CONCURRENT', '*SERIALIZE'], TRUNCNBR: ['*YES', '*NO'], USRPRF: ['*USER', '*OWNER'], VALIDATE: ['*NODATETIME'],
};

/** Operation codes allowed in free form, with the extenders each accepts. */
export const OPCODES = {
  'ASSERT-F': 'A', 'ASSERT-T': 'A', ACQ: 'E', BEGSR: '', CALLP: 'EMR', CHAIN: 'ENHMR', CLEAR: '', CLOSE: 'E', COMMIT: 'E',
  'DATA-GEN': 'EH', 'DATA-INTO': 'EH', DEALLOC: 'EN', DELETE: 'EHMR', DOU: 'MR', DOW: 'MR', DSPLY: 'E', DUMP: 'A', ELSE: '', ELSEIF: 'MR',
  ENDDO: '', ENDFOR: '', ENDIF: '', ENDMON: '', ENDSL: '', ENDSR: '', EVAL: 'HMR', EVALR: 'MR', 'EVAL-CORR': 'EH', EXCEPT: '',
  EXFMT: 'E', EXSR: '', FEOD: 'EN', FOR: 'MR', 'FOR-EACH': 'H', FORCE: '', IF: 'MR', IN: 'E', ITER: '', LEAVE: '', LEAVESR: '', MONITOR: '',
  NEXT: 'E', 'ON-ERROR': '', 'ON-EXCP': 'C', 'ON-EXIT': '', OPEN: 'E', OTHER: '', OUT: 'E', POST: 'E', READ: 'EN', READC: 'E',
  READE: 'ENHMR', READP: 'EN', READPE: 'ENHMR', REL: 'E', RESET: 'E', RETURN: 'HMR', ROLBK: 'E', SELECT: '', SETGT: 'EHMR', SETLL: 'EHMR',
  'SND-MSG': 'E', SORTA: 'AD', TEST: 'EDTZ', UNLOCK: 'E', UPDATE: 'E', WHEN: 'MR', 'WHEN-IN': '', 'WHEN-IS': '', WRITE: 'E', 'XML-INTO': 'EH', 'XML-SAX': 'E',
};

/** END also closes any group, but the project requires the specific form. */
export const BLOCK_END = { IF: 'ENDIF', DOW: 'ENDDO', DOU: 'ENDDO', FOR: 'ENDFOR', 'FOR-EACH': 'ENDFOR', SELECT: 'ENDSL', MONITOR: 'ENDMON', BEGSR: 'ENDSR' };
export const BLOCK_ENDS = new Set([...Object.values(BLOCK_END), 'ELSE', 'ELSEIF', 'WHEN', 'WHEN-IS', 'WHEN-IN', 'OTHER', 'ON-ERROR', 'ON-EXCP', 'END']);

/** Features that arrived on 7.5 by PTF after GA; https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasl/rpgrelv7r5post.htm */
export const PTF_FEATURES = new Set(['DCL-ENUM', 'WHEN-IS', 'WHEN-IN', 'ASSERT-T', 'ASSERT-F', '%PASSED', '%OMITTED', '%LEFT', '%RIGHT', '%HIVAL', '%LOVAL', '%CONCAT', '%CONCATARR', '%CHARCOUNT']);
