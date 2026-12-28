/**
 * DDS for display files. Column rules: DDS for display files 7.5,
 * https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rzakcpdf.pdf, "Positional entries for display files".
 */

const NAME = /^[A-Z$#@][A-Z0-9_$#@]{0,9}$/;

/**
 * @param {string} text
 * @param {string} file
 * @param {import('../diag.mjs').Diagnostics} diags
 */
export function parseDds(text, file, diags) {
  const dspf = { file, keywords: [], records: [], indicators: new Map() };
  let record = null;
  let item = null;
  let condition = [];
  let pending = null;
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));

  const seeIndicator = (n, how, pos) => {
    const e = dspf.indicators.get(n) ?? { option: null, response: null };
    e[how] ??= pos;
    dspf.indicators.set(n, e);
  };

  lines.forEach((raw, i) => {
    const line = i + 1;
    const at = (col) => ({ file, line, col });
    const err = (rule, col, m) => diags.error(rule, at(col), m);
    if (!raw.trim()) return;
    if (raw.includes('\t')) { err('DDS-COLUMN', raw.indexOf('\t') + 1, 'Tab characters break the column layout'); return; }
    if (raw.trimEnd().length > 80) err('DDS-WIDTH', 81, `Line has ${raw.trimEnd().length} characters, DDS ends at column 80`);
    const l = raw.slice(0, 80).padEnd(80);
    if (l[6] === '*') return;
    if (!['A', ' '].includes(l[5])) { err('DDS-COLUMN', 6, `Column 6 must be A or blank, found ${JSON.stringify(l[5])}`); return; }
    if (!/^[ 0-9]{5}$/.test(l.slice(0, 5))) err('DDS-COLUMN', 1, 'Columns 1 to 5 hold a sequence number or blanks');

    // ---- columns 7-16, option indicators
    if (![' ', 'A', 'O'].includes(l[6])) err('DDS-COLUMN', 7, `Column 7 must be blank, A, O or *, found ${JSON.stringify(l[6])}`);
    const inds = [];
    for (const [flag, start] of [[7, 8], [10, 11], [13, 14]]) {
      const f = l[flag];
      const v = l.slice(start, start + 2);
      if (f === '*') { err('DDS-UNSUPPORTED', flag + 1, 'Display size condition names are outside the subset; use one display size'); return; }
      if (f !== ' ' && f !== 'N') err('DDS-COLUMN', flag + 1, `Column ${flag + 1} must be blank or N`);
      if (v === '  ') { if (f === 'N') err('DDS-COLUMN', start + 1, 'N without an indicator number'); continue; }
      if (!/^\d\d$/.test(v) || v === '00') { err('DDS-COLUMN', start + 1, `Option indicator ${JSON.stringify(v)} must be 01 to 99, two digits`); continue; }
      inds.push({ n: Number(v), not: f === 'N' });
      seeIndicator(Number(v), 'option', at(start + 1));
    }
    if (l[6] === 'A' || l[6] === 'O') condition.push({ op: l[6] === 'A' ? 'AND' : 'OR', inds }); else if (inds.length || !condition.open) condition = Object.assign([{ op: 'AND', inds }], { open: false });
    const nameType = l[16];
    const name = l.slice(18, 28);
    const body = l.slice(16, 80).trim();
    // An indicator-only line continues with an A or O line.
    if (!body) { if (!inds.length) err('DDS-EMPTY', 7, 'Line has no specification'); condition.open = true; return; }
    condition.open = false;

    const ref = l[28];
    const lenText = l.slice(29, 34);
    const dtype = l[34];
    const decText = l.slice(35, 37);
    const usage = l[37];
    const rowText = l.slice(38, 41);
    const colText = l.slice(41, 44);
    const words = l.slice(44, 80);
    if (l[17] !== ' ') err('DDS-COLUMN', 18, 'Column 18 is reserved and must be blank');

    if (pending && l.slice(16, 44).trim()) { diags.error('DDS-CONTINUE', pending.pos, 'Keyword continuation is not followed by a continuation line'); pending = null; }

    const start = { cond: condition.filter((c) => c.inds.length), pos: at(45) };

    if (nameType === 'R') {
      const nm = name.trimEnd();
      if (name[0] === ' ' || !NAME.test(nm)) err('DDS-NAME', 19, `Record format name ${JSON.stringify(name.trim())} must start in column 19 and be a valid name of at most 10 characters`);
      if (l.slice(28, 44).trim()) err('DDS-COLUMN', 29, 'Columns 29 to 44 must be blank on a record format line');
      record = { name: name.trim(), pos: at(19), keywords: [], fields: [], index: dspf.records.length };
      if (dspf.records.some((r) => r.name === record.name)) err('DDS-DUP', 19, `Record format ${record.name} is already defined`);
      if (start.cond.length) err('DDS-COLUMN', 8, 'A record format line takes no option indicators');
      dspf.records.push(record);
      item = record;
    } else if (nameType !== ' ') {
      err(nameType === 'H' ? 'DDS-UNSUPPORTED' : 'DDS-COLUMN', 17, nameType === 'H' ? 'Help specifications are outside the subset' : `Column 17 must be R or blank, found ${JSON.stringify(nameType)}`);
      return;
    } else if (name.trim() || rowText.trim() || colText.trim() || l.slice(28, 38).trim()) {
      if (!record) { err('DDS-ORDER', 19, 'Field before the first record format'); return; }
      const f = { name: name.trim() || null, pos: at(name.trim() ? 19 : 45), keywords: [], cond: start.cond, ref: ref === 'R', record };
      if (name.trim()) {
        if (name[0] === ' ' || !NAME.test(name.trimEnd())) err('DDS-NAME', 19, `Field name ${JSON.stringify(name.trim())} must start in column 19 and be a valid name of at most 10 characters`);
        if (ref === 'R') err('DDS-UNSUPPORTED', 29, 'Referenced fields need a field reference file and are outside the subset');
        else if (ref !== ' ') err('DDS-COLUMN', 29, `Column 29 must be blank, found ${JSON.stringify(ref)}`);
        if (lenText.trim() && !/^ *\d+$/.test(lenText)) err('DDS-COLUMN', 30, `Length ${JSON.stringify(lenText)} must be a right-aligned number in columns 30 to 34`);
        f.len = lenText.trim() ? Number(lenText) : null;
        if (!' AXMNSYWIDFLTZ'.includes(dtype)) err('DDS-COLUMN', 35, `Data type ${JSON.stringify(dtype)} is not valid in a display file`);
        f.type = dtype;
        if (decText.trim() && !/^( \d|\d\d)$/.test(decText)) err('DDS-COLUMN', 36, `Decimal positions ${JSON.stringify(decText)} must be a right-aligned number in columns 36 and 37`);
        f.dec = decText.trim() ? Number(decText) : null;
        if (!' OIBHMP'.includes(usage)) err('DDS-COLUMN', 38, `Usage ${JSON.stringify(usage)} must be O, I, B, H, M or P`);
        f.usage = usage === ' ' ? 'O' : usage;
      } else {
        if (l.slice(16, 38).trim()) err('DDS-COLUMN', 17, 'Columns 17 to 38 must be blank for a constant');
        f.usage = 'C';
      }
      const num = (t, col, what, plus) => {
        if (!t.trim()) return null;
        if (plus && /^ *\+\d+$/.test(t)) return { plus: Number(t.trim().slice(1)) };
        if (!/^ *\d+$/.test(t)) { err('DDS-COLUMN', col, `${what} ${JSON.stringify(t)} must be a right-aligned number in columns ${col} to ${col + 2}`); return null; }
        return Number(t);
      };
      f.row = num(rowText, 39, 'Line', false);
      f.col = num(colText, 42, 'Position', true);
      record.fields.push(f);
      item = f;
    } else if (!words.trim()) { err('DDS-EMPTY', 45, 'Line has no keyword'); return; }

    // ---- columns 45-80, keywords
    let chunk = words;
    if (pending) {
      chunk = pending.mode === '+' ? words.trimStart() : words;
      const lead = pending.mode === '+' ? words.length - words.trimStart().length : 0;
      pending.map.push({ from: pending.text.length, line, col: 45 + lead });
      pending.text += chunk.trimEnd();
    } else if (words.trim()) pending = { text: words.trimEnd(), map: [{ from: 0, line, col: 45 }], cond: start.cond, owner: nameType === ' ' && !l.slice(18, 44).trim() ? item : item, pos: at(45) };
    if (!pending) return;
    const last = pending.text[pending.text.length - 1];
    if (last === '+' || last === '-') { pending.text = pending.text.slice(0, -1); pending.mode = last; return; }
    const p = pending;
    pending = null;
    const place = (off) => { let m = p.map[0]; for (const x of p.map) if (x.from <= off) m = x; return { file, line: m.line, col: m.col + off - m.from }; };
    for (const k of keywords(p.text, place, diags)) {
      k.cond = p.cond;
      k.fieldLine = !!l.slice(18, 44).trim();
      (p.owner ? p.owner.keywords : dspf.keywords).push(k);
      const resp = responseIndicator(k);
      if (resp) seeIndicator(resp, 'response', k.pos);
    }
  });
  if (pending) diags.error('DDS-CONTINUE', pending.pos, 'Keyword continuation runs past the end of the file');
  return dspf;
}

/** Splits columns 45-80 into keywords. A quoted string is the constant of an unnamed field. */
function keywords(text, place, diags) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === ' ') { i++; continue; }
    const pos = place(i);
    if (text[i] === "'") {
      const r = quoted(text, i);
      if (!r) { diags.error('DDS-QUOTE', pos, 'Constant has no closing quote'); return out; }
      out.push({ name: "'", args: [{ k: 'str', v: r.v }], pos });
      i = r.end;
      continue;
    }
    const m = /^[A-Z][A-Z0-9]*/.exec(text.slice(i));
    if (!m) { diags.error('DDS-KEYWORD', pos, `Unexpected ${JSON.stringify(text.slice(i, i + 10))} in the keyword columns`); return out; }
    const k = { name: m[0], args: null, pos };
    i += m[0].length;
    if (text[i] === '(') {
      const r = args(text, i + 1, place, diags);
      if (!r) { diags.error('DDS-KEYWORD', pos, `${k.name} has no closing parenthesis`); return out; }
      k.args = r.list;
      i = r.end;
    } else if (i < text.length && text[i] !== ' ') { diags.error('DDS-KEYWORD', place(i), `Unexpected ${JSON.stringify(text[i])} after ${k.name}`); return out; }
    out.push(k);
  }
  return out;
}

function quoted(text, i) {
  let v = '';
  let j = i + 1;
  for (;;) {
    if (j >= text.length) return null;
    if (text[j] === "'") { if (text[j + 1] === "'") { v += "'"; j += 2; continue; } return { v, end: j + 1 }; }
    v += text[j++];
  }
}

function args(text, i, place, diags) {
  const list = [];
  for (;;) {
    while (text[i] === ' ') i++;
    if (i >= text.length) return null;
    if (text[i] === ')') return { list, end: i + 1 };
    const pos = place(i);
    if (text[i] === "'") { const r = quoted(text, i); if (!r) { diags.error('DDS-QUOTE', pos, 'Text has no closing quote'); return null; } list.push({ k: 'str', v: r.v, pos }); i = r.end; continue; }
    if (text[i] === '(') { const r = args(text, i + 1, place, diags); if (!r) return null; list.push({ k: 'list', list: r.list, pos }); i = r.end; continue; }
    const m = /^[^\s()']+/.exec(text.slice(i));
    list.push({ k: 'word', v: m[0], pos });
    i += m[0].length;
  }
}

const RESPONSE = /^(C[AF]\d\d|HELP|PAGEDOWN|PAGEUP|ROLLUP|ROLLDOWN|VLDCMDKEY|CHANGE|BLANKS|DUP|CLEAR|HOME|PRINT|SETOF|SETOFF|INDTXT|LOGINP)$/;

function responseIndicator(k) {
  if (RESPONSE.test(k.name)) { const a = k.args?.[0]; return a?.k === 'word' && /^\d\d$/.test(a.v) ? Number(a.v) : null; }
  if (k.name === 'ERRMSG' || k.name === 'SFLMSG') { const a = k.args?.[1]; return a?.k === 'word' && /^\d\d$/.test(a.v) ? Number(a.v) : null; }
  if (k.name === 'ERRMSGID' || k.name === 'SFLMSGID') { const a = k.args?.find((x) => x.k === 'word' && /^\d\d$/.test(x.v)); return a ? Number(a.v) : null; }
  return null;
}
