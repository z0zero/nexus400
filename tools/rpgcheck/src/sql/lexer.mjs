/**
 * @typedef {{k: 'id'|'qid'|'num'|'str'|'op'|'host'|'eof', v: string, u: string, file: string, line: number, col: number, end: number, sp: boolean}} SqlToken
 */

/**
 * SQL tokens with positions in the original source.
 * @param {string} text
 * @param {{file: string, line?: number, col?: number, embedded?: boolean}} at position of the first character
 * @param {import('../diag.mjs').Diagnostics} diags
 * @returns {SqlToken[]}
 */
export function lexSql(text, at, diags) {
  const out = [];
  let i = 0;
  let line = at.line ?? 1;
  let lineStart = -((at.col ?? 1) - 1);
  let sp = true;
  const n = text.length;
  const pos = (p = i) => ({ file: at.file, line, col: p - lineStart + 1 });
  const push = (k, v, start, p = pos(start)) => { out.push({ k, v, u: v.toUpperCase(), ...p, end: i, sp }); sp = false; };
  while (i < n) {
    const c = text[i];
    if (c === '\n') { i++; line++; lineStart = i; sp = true; continue; }
    if (/\s/.test(c)) { i++; sp = true; continue; }
    if ((c === '-' && text[i + 1] === '-') || (at.embedded && c === '/' && text[i + 1] === '/')) {
      while (i < n && text[i] !== '\n') i++;
      sp = true;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const p = pos();
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') { line++; lineStart = i + 1; } i++; }
      if (i >= n) diags.error('SQL-LEX', p, 'Comment is not closed');
      i += 2;
      sp = true;
      continue;
    }
    if (c === "'" || c === '"') {
      const start = i;
      const p = pos();
      let v = '';
      i++;
      for (;;) {
        if (i >= n) { diags.error('SQL-LEX', p, c === "'" ? 'Character constant is not closed' : 'Delimited identifier is not closed'); break; }
        if (text[i] === c) {
          if (text[i + 1] === c) { v += c; i += 2; continue; }
          i++;
          break;
        }
        if (text[i] === '\n') { line++; lineStart = i + 1; }
        v += text[i++];
      }
      push(c === "'" ? 'str' : 'qid', v, start, p);
      continue;
    }
    if (c === ':' && at.embedded && /[A-Za-z$#@]/.test(text[i + 1] ?? '')) {
      const start = i;
      i++;
      while (i < n && /[A-Za-z0-9_$#@]/.test(text[i])) i++;
      let v = text.slice(start + 1, i);
      if (text[i] === '.' && /[A-Za-z$#@]/.test(text[i + 1] ?? '')) {
        const s = i;
        i++;
        while (i < n && /[A-Za-z0-9_$#@]/.test(text[i])) i++;
        v += text.slice(s, i);
        if (text[i] === '.' && /[A-Za-z$#@]/.test(text[i + 1] ?? '')) {
          diags.error('SQL-HOST', pos(start), `Host variable :${v}${text.slice(i).match(/^[.A-Za-z0-9_$#@]+/)[0]} has more than one level of qualification`);
          while (i < n && /[.A-Za-z0-9_$#@]/.test(text[i])) i++;
        }
      }
      if (text[i] === '(') {
        diags.error('SQL-HOST', pos(start), `Host variable :${v} has an index; SQL accepts only a scalar, a structure or a structure array in a blocked FETCH or INSERT`);
        let depth = 0;
        do { if (text[i] === '(') depth++; if (text[i] === ')') depth--; i++; } while (i < n && depth > 0);
      }
      push('host', v, start);
      continue;
    }
    if (/[A-Za-z$#@_]/.test(c)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$#@]/.test(text[i])) i++;
      const v = text.slice(start, i);
      if (/^(X|G|N|UX|BX)$/i.test(v) && text[i] === "'") {
        const p = pos(start);
        i++;
        while (i < n && text[i] !== "'") i++;
        i++;
        push('str', text.slice(start, i), start, p);
        continue;
      }
      push('id', v, start);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const start = i;
      const m = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(text.slice(i, i + 100));
      i += m[0].length;
      push('num', m[0], start);
      continue;
    }
    const two = text.slice(i, i + 2);
    if (['<>', '<=', '>=', '!=', '||', '=>', '**'].includes(two)) { const s = i; i += 2; push('op', two, s); continue; }
    if ('+-*/=<>(),.;:?%|'.includes(c)) { const s = i; i++; push('op', c, s); continue; }
    diags.error('SQL-LEX', pos(), `Character ${JSON.stringify(c)} is not valid in SQL`);
    i++;
  }
  sp = true;
  push('eof', '', n);
  return out;
}
