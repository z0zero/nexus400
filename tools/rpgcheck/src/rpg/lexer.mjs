import { OPCODES } from './keywords.mjs';
/**
 * Lexer for fully free-form RPG (`**FREE`). Produces a flat token list per file; compiler directives
 * and embedded SQL statements are single tokens because both follow their own grammar.
 *
 * @typedef {'id'|'num'|'str'|'typed'|'special'|'bif'|'op'|'semi'|'dir'|'sql'|'eof'} Kind
 * @typedef {{k: Kind, v: string, u: string, file: string, line: number, col: number, sp: boolean, nl: boolean}} Token
 */

const NAME_START = /[A-Za-z$#@]/;
const NAME_CHAR = /[A-Za-z0-9_$#@]/;

/** Hyphenated words are single tokens only where a statement starts, otherwise `a-b` is a subtraction. */
const HYPHENATED_AT_START = /^(dcl-(?:subf|parm|proc|enum|ds|pr|pi|s|c|f)|end-(?:proc|enum|ds|pr|pi)|ctl-opt|on-error|on-exit|on-excp|for-each|when-is|when-in|eval-corr|data-into|data-gen|xml-into|xml-sax|snd-msg|assert-t|assert-f)(?![A-Za-z0-9_$#@-])/i;
const HYPHENATED_IN_DECL = /^end-(?:enum|ds|pr|pi)(?![A-Za-z0-9_$#@-])/i;

const DIRECTIVES = new Set(['copy', 'include', 'if', 'elseif', 'else', 'endif', 'define', 'undefine', 'eof', 'title', 'eject', 'space', 'set', 'restore', 'charcount', 'overload', 'free', 'end-free']);

/** Words after which an operand starts, so a following `*NAME` is a special word and not a product. */
const OPERAND_FOLLOWS = new Set(['IF', 'ELSEIF', 'WHEN', 'WHEN-IS', 'WHEN-IN', 'DOW', 'DOU', 'RETURN', 'AND', 'OR', 'NOT', 'IN', 'TO', 'DOWNTO', 'BY', 'EVAL', 'EVALR', 'CALLP', 'SELECT', 'ON-ERROR', 'ON-EXCP', 'SND-MSG', 'CLEAR', 'RESET', 'DSPLY', 'DCL-PI', 'DCL-PR', 'DCL-DS', 'DCL-S', 'DCL-SUBF', 'DCL-PARM', 'DCL-C', 'DUMP', 'COMMIT', 'FOR-EACH', 'SETLL', 'SETGT', 'READE', 'READPE', 'CHAIN', 'TEST', 'OUT', 'UNLOCK', 'BEGSR', 'EXSR']);

/**
 * @param {string} text
 * @param {string} file
 * @param {import('../diag.mjs').Diagnostics} diags
 * @returns {Token[]}
 */
export function lex(text, file, diags) {
  /** @type {Token[]} */
  const out = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  let lineStart = 0;
  let atStmtStart = true;
  let inDecl = false;
  let spaceBefore = false;
  let newLine = true;

  const pos = (at = i) => ({ file, line, col: at - lineStart + 1 });
  const push = (k, v, start, startLine = line, startCol = start - lineStart + 1) => {
    out.push({ k, v, u: v.toUpperCase(), file, line: startLine, col: startCol, sp: spaceBefore, nl: newLine });
    spaceBefore = false;
    newLine = false;
  };

  const first = text.split(/\r?\n/, 1)[0];
  if (!/^\*\*free\s*$/i.test(first)) {
    const where = first.match(/\*\*free/i);
    diags.error('RPG-FREE', { file, line: 1, col: 1 }, where
      ? '**FREE must start in column 1 of line 1 with the rest of the line blank'
      : 'Source must start with **FREE in column 1 of line 1');
    if (where && !first.slice(0, where.index).trim()) i = where.index + 6;
  } else {
    i = 6;
  }

  while (i < n) {
    const c = text[i];
    if (c === '\n') { i++; line++; lineStart = i; spaceBefore = true; newLine = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; spaceBefore = true; continue; }

    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }

    if (c === '/' && newLine) {
      const m = /^\/([A-Za-z-]+)/.exec(text.slice(i, i + 20));
      if (m && DIRECTIVES.has(m[1].toLowerCase())) {
        const eol = text.indexOf('\n', i);
        const end = eol < 0 ? n : eol;
        const raw = text.slice(i, end).replace(/\r$/, '').replace(/\s+\/\/.*$/, '').trimEnd();
        push('dir', raw, i);
        i = end;
        continue;
      }
    }

    if (c === '*' && text[i + 1] === '*' && i === lineStart) {
      diags.error('RPG-SYNTAX', pos(), '"**" in column 1 starts compile-time data, which this project does not use');
      break;
    }

    if (NAME_START.test(c)) {
      const typed = /^([DTZXGU])'/i.exec(text.slice(i, i + 2));
      if (typed) {
        const start = i;
        i += 1;
        const s = readString(start);
        push('typed', `${typed[1].toUpperCase()}:${s.value}`, start, s.line, s.col);
        atStmtStart = false;
        continue;
      }
      const start = i;
      const rest = text.slice(i, i + 24);
      const hy = atStmtStart ? HYPHENATED_AT_START.exec(rest) : inDecl ? HYPHENATED_IN_DECL.exec(rest) : null;
      if (hy) {
        i += hy[0].length;
        push('id', hy[0], start);
        if (atStmtStart && /^(dcl-|ctl-)/i.test(hy[0])) inDecl = true;
        atStmtStart = false;
        continue;
      }
      while (i < n && NAME_CHAR.test(text[i])) i++;
      const word = text.slice(start, i);
      if (atStmtStart && /^exec$/i.test(word)) {
        const m = /^[ \t]+sql\b/i.exec(text.slice(i));
        if (m) {
          readSql(start, i + m[0].length);
          atStmtStart = true;
          continue;
        }
        if (/^\s+sql\b/i.test(text.slice(i))) diags.error('SQL-EXEC', { file, line, col: start - lineStart + 1 }, 'EXEC SQL must be coded on one line');
      }
      push('id', word, start);
      atStmtStart = false;
      continue;
    }

    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const start = i;
      const m = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(i, i + 80));
      i += m[0].length;
      if (text[i] === ',' && /[0-9]/.test(text[i + 1] ?? '')) {
        diags.error('RPG-NUMLIT', { file, line, col: start - lineStart + 1 }, 'A comma in a numeric literal is a decimal separator, not a thousands separator; write the digits without it');
        while (i < n && /[0-9,.]/.test(text[i])) i++;
      } else if (NAME_START.test(text[i] ?? '')) {
        diags.error('RPG-LEX', pos(), `Name or literal "${text.slice(start, i + 1)}..." starts with a digit`);
        while (i < n && NAME_CHAR.test(text[i])) i++;
      }
      push('num', m[0], start);
      atStmtStart = false;
      continue;
    }

    if (c === "'") {
      const start = i;
      const s = readString(start);
      push('str', s.value, start, s.line, s.col);
      atStmtStart = false;
      continue;
    }

    if (c === '"') {
      diags.error('RPG-LEX', pos(), 'Character literals use apostrophes, not double quotes');
      const start = i;
      i++;
      while (i < n && text[i] !== '"' && text[i] !== '\n') i++;
      if (text[i] === '"') i++;
      push('str', text.slice(start + 1, i - 1), start);
      atStmtStart = false;
      continue;
    }

    if (c === '%') {
      const start = i;
      i++;
      while (i < n && NAME_CHAR.test(text[i])) i++;
      if (i === start + 1) diags.error('RPG-LEX', pos(start), 'A built-in function name must follow "%"');
      push('bif', text.slice(start, i), start);
      atStmtStart = false;
      continue;
    }

    if (c === '*') {
      const start = i;
      if (NAME_START.test(text[i + 1] ?? '') && specialAllowed(out[out.length - 1])) {
        i++;
        while (i < n && NAME_CHAR.test(text[i])) i++;
        push('special', text.slice(start, i), start);
        atStmtStart = false;
        continue;
      }
      if (text[i + 1] === '*') {
        i += text[i + 2] === '=' ? 3 : 2;
        push('op', text.slice(start, i), start);
        continue;
      }
      if (text[i + 1] === '=') { i += 2; push('op', '*=', start); continue; }
      i++;
      push('op', '*', start);
      continue;
    }

    if (c === ';') {
      push('semi', ';', i);
      i++;
      atStmtStart = true;
      inDecl = false;
      continue;
    }

    const two = text.slice(i, i + 2);
    if (['<>', '<=', '>=', '+=', '-=', '/='].includes(two)) { push('op', two, i); i += 2; atStmtStart = false; continue; }
    if ('+-/=<>():.'.includes(c)) { push('op', c, i); i++; atStmtStart = false; continue; }
    if (c === ',') {
      diags.error('RPG-LEX', pos(), 'Parameters are separated by ":" in RPG, not by ","');
      push('op', ':', i);
      i++;
      continue;
    }
    diags.error('RPG-LEX', pos(), `Character ${JSON.stringify(c)} is not allowed in free-form RPG`);
    i++;
  }
  spaceBefore = true;
  push('eof', '', Math.min(i, n));
  return out;

  function specialAllowed(prev) {
    if (!prev || atStmtStart) return true;
    const before = out[out.length - 2];
    // `status *STATUS;` in a program status structure and `dcl-c NAME *ON;` put a special word after a name.
    if (prev.k === 'id' && (!before || before.k === 'semi' || before.k === 'sql' || before.u === 'DCL-C' || before.u === 'DCL-SUBF')) return true;
    if (prev.k === 'num' || prev.k === 'str' || prev.k === 'typed' || prev.k === 'bif' || prev.k === 'special') return false;
    if (prev.k === 'op') return prev.v !== ')' || afterExtender();
    if (prev.k === 'id') return OPERAND_FOLLOWS.has(prev.u);
    return true;
  }

  /** `test(de) *iso field;` puts a special word after the extender of an operation code. */
  function afterExtender() {
    const n0 = out.length;
    const head = out[n0 - 4];
    const lead = out[n0 - 5];
    return !!head && head.k === 'id' && Object.hasOwn(OPCODES, head.u) && out[n0 - 3].v === '(' && (!lead || lead.k === 'semi' || lead.k === 'sql' || lead.k === 'dir');
  }

  function readString(start) {
    const at = { line, col: start - lineStart + 1 };
    i++;
    let value = '';
    for (;;) {
      if (i >= n) {
        diags.error('RPG-LEX', { file, ...at }, 'Character literal is not closed');
        break;
      }
      const ch = text[i];
      if (ch === "'") {
        if (text[i + 1] === "'") { value += "'"; i += 2; continue; }
        i++;
        break;
      }
      if (ch === '\n' || ch === '\r') {
        const cont = /([+-])[ \t]*$/.exec(value);
        if (!cont) {
          diags.error('RPG-LEX', { file, ...at }, 'Character literal is not closed on its line');
          break;
        }
        value = value.slice(0, cont.index);
        while (text[i] !== '\n') i++;
        i++;
        line++;
        lineStart = i;
        if (cont[1] === '+') while (text[i] === ' ' || text[i] === '\t') i++;
        continue;
      }
      value += ch;
      i++;
    }
    return { value, ...at };
  }

  function readSql(start, bodyStart) {
    const at = { line, col: start - lineStart + 1 };
    const bodyLine = line;
    const bodyCol = bodyStart - lineStart + 1;
    i = bodyStart;
    let quote = null;
    let closed = false;
    while (i < n) {
      const ch = text[i];
      if (ch === '\n') { line++; lineStart = i + 1; i++; continue; }
      if (quote) { if (ch === quote) quote = null; i++; continue; }
      if (ch === "'" || ch === '"') { quote = ch; i++; continue; }
      if ((ch === '-' && text[i + 1] === '-') || (ch === '/' && text[i + 1] === '/')) {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
          if (text[i] === '\n') { line++; lineStart = i + 1; }
          i++;
        }
        i += 2;
        continue;
      }
      if (ch === ';') { closed = true; break; }
      i++;
    }
    const body = text.slice(bodyStart, i);
    if (quote) diags.error('SQL-LEX', { file, ...at }, 'Quoted text in the embedded SQL statement is not closed');
    if (!closed) diags.error('SQL-EXEC', { file, ...at }, 'Embedded SQL statement does not end with ";"');
    else i++;
    const swallowed = /\n[ \t]*(exec[ \t]+sql|if|endif|dow|enddo|return|end-proc|dcl-[a-z]+)\b/i.exec(body.replace(/'[^']*'/g, (s) => s.replace(/[^\n]/g, ' ')));
    if (swallowed) diags.error('SQL-EXEC', { file, ...at }, `Embedded SQL statement contains the RPG line "${swallowed[1]}"; the ";" before it is missing`);
    out.push({ k: 'sql', v: body, u: '', file, line: at.line, col: at.col, sp: true, nl: true, bodyLine, bodyCol });
    spaceBefore = false;
    newLine = false;
    inDecl = false;
  }
}
