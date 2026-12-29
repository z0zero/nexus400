/** Semantic checks of a parsed display file and the bridge to RPG programs that use it. */

const F = 1;
const R = 2;
const D = 4;
const C = 8;
/** Keyword: levels at which it is valid, and whether option indicators are refused (n) or required (r). */
const KEYWORDS = {
  DSPSIZ: [F, 'n'], INDARA: [F, 'n'], PRINT: [F | R], REF: [F, 'n'], VLDCMDKEY: [F | R, 'n'], HELP: [F | R], PAGEDOWN: [F | R], PAGEUP: [F | R], ROLLUP: [F | R], ROLLDOWN: [F | R], ALTHELP: [F, 'n'], ALTPAGEDWN: [F, 'n'], ALTPAGEUP: [F, 'n'], CHGINPDFT: [F | R | D, 'n'], MSGLOC: [F, 'n'], CCSID: [F | R | D, 'n'], ERRSFL: [F], INDTXT: [F | R | D, 'n'], WDWBORDER: [F | R], OPENPRT: [F, 'n'], PASSRCD: [F, 'n'],
  SFL: [R, 'n'], SFLCTL: [R, 'n'], SFLDSP: [R], SFLDSPCTL: [R], SFLCLR: [R, 'r'], SFLDLT: [R, 'r'], SFLINZ: [R], SFLEND: [R, 'r'], SFLSIZ: [R, 'n'], SFLPAG: [R, 'n'], SFLNXTCHG: [R], SFLMSG: [R], SFLMSGID: [R], SFLMSGRCD: [R, 'n'], SFLCSRRRN: [R, 'n'], SFLMODE: [R, 'n'], SFLFOLD: [R], SFLDROP: [R], SFLLIN: [R, 'n'], SFLRNA: [R, 'n'],
  OVERLAY: [R], PUTOVR: [R], CSRLOC: [R], RTNCSRLOC: [R, 'n'], BLINK: [R], ALARM: [R], KEEP: [R], ASSUME: [R, 'n'], PROTECT: [R], LOCK: [R], CLRL: [R, 'n'], ERASE: [R], ERASEINP: [R], FRCDTA: [R], INVITE: [R], UNLOCK: [R], RTNDTA: [R, 'n'], INZRCD: [R], INZINP: [R], LOGINP: [R, 'n'], LOGOUT: [R], MDTOFF: [R], SETOF: [R, 'n'], SETOFF: [R, 'n'], WINDOW: [R], RMVWDW: [R], USRDFN: [R, 'n'], TEXT: [R | D | C, 'n'], RETKEY: [R], CHANGE: [R | D, 'n'], SLNO: [R, 'n'],
  SFLRCDNBR: [D, 'n'], SFLROLVAL: [D, 'n'], SFLSCROLL: [D, 'n'], SFLMSGKEY: [D, 'n'], SFLPGMQ: [D, 'n'], DSPATR: [D | C], COLOR: [D | C], EDTCDE: [D | C, 'n'], EDTWRD: [D | C, 'n'], ERRMSG: [D], ERRMSGID: [D], CHECK: [D], VALUES: [D, 'n'], COMP: [D, 'n'], CMP: [D, 'n'], RANGE: [D, 'n'], DFT: [D | C, 'n'], DFTVAL: [D], MSGID: [D], MSGCON: [C, 'n'], SYSNAME: [C, 'n'], USER: [C, 'n'], DATE: [C, 'n'], TIME: [C, 'n'], REFFLD: [D, 'n'], ALIAS: [D, 'n'], COLHDG: [D, 'n'], OVRDTA: [D], OVRATR: [D | C], PUTRETAIN: [D | C], CNTFLD: [D, 'n'], FLDCSRPRG: [D, 'n'], DUP: [D], BLANKS: [D, 'n'], CHKMSGID: [D, 'n'], WRDWRAP: [D, 'n'], DATFMT: [D, 'n'], DATSEP: [D, 'n'], TIMFMT: [D, 'n'], TIMSEP: [D, 'n'], MAPVAL: [D, 'n'], HTML: [C], "'": [C, 'n'],
};
const ATTRS = new Set(['BL', 'CS', 'HI', 'ND', 'PC', 'RI', 'UL', 'MDT', 'OID', 'PR', 'SP']);
const COLORS = new Set(['GRN', 'WHT', 'RED', 'TRQ', 'YLW', 'PNK', 'BLU']);
const CHECKS = new Set(['AB', 'ME', 'MF', 'M10', 'M10F', 'M11', 'M11F', 'VN', 'VNE', 'ER', 'FE', 'LC', 'RB', 'RZ', 'RL', 'RLTB']);
const COMPARES = new Set(['EQ', 'NE', 'LT', 'NL', 'GT', 'NG', 'LE', 'GE']);

export function checkDds(d, diags) {
  const err = (rule, pos, m) => diags.error(rule, pos, m);
  const size = d.keywords.find((k) => k.name === 'DSPSIZ');
  const dims = size?.args?.filter((a) => a.k === 'word' && /^\d+$/.test(a.v)).map((a) => Number(a.v)) ?? [24, 80];
  if (size && !(dims.length === 2 && ((dims[0] === 24 && dims[1] === 80) || (dims[0] === 27 && dims[1] === 132))) && !size.args?.some((a) => a.v === '*DS3' && size.args.length === 1)) err('DDS-SIZE', size.pos, 'DSPSIZ must be one size, 24 80 or 27 132, in this project');
  d.rows = dims[0] ?? 24;
  d.cols = dims[1] ?? 80;
  d.indara = d.keywords.some((k) => k.name === 'INDARA');

  checkKeywords(d.keywords, F, null, d, diags);
  const keys = new Map();
  for (const k of [...d.keywords, ...d.records.flatMap((r) => r.keywords)]) {
    const m = /^(CA|CF)(\d\d)$/.exec(k.name);
    if (!m) continue;
    if (Number(m[2]) < 1 || Number(m[2]) > 24) err('DDS-KEYWORD', k.pos, `${k.name}: function keys are 01 to 24`);
    const old = keys.get(m[2]);
    if (old && old.kind !== m[1]) err('DDS-FKEY', k.pos, `F${Number(m[2])} is both CA and CF in this file`);
    keys.set(m[2], { kind: m[1], ind: k.args?.[0]?.v, pos: k.pos });
    if (k.args && !/^\d\d$/.test(k.args[0]?.v ?? '')) err('DDS-KEYWORD', k.pos, `${k.name} needs a two-digit response indicator`);
  }
  d.keys = keys;

  for (const r of d.records) checkRecord(d, r, diags);
  subfiles(d, diags);
  return d;
}

function checkKeywords(list, level, owner, d, diags) {
  const where = { [F]: 'file', [R]: 'record', [D]: 'field', [C]: 'constant' }[level];
  for (const k of list) {
    if (/^C[AF]\d\d$/.test(k.name)) { if (level & (D | C)) diags.error('DDS-LEVEL', k.pos, `${k.name} is a file or record keyword`); continue; }
    const def = KEYWORDS[k.name];
    if (!def) { diags.error('DDS-KEYWORD', k.pos, `${k.name === 'MSGSFL' ? 'MSGSFL is not a DDS keyword; a message subfile uses SFLMSGRCD, SFLMSGKEY and SFLPGMQ' : `Keyword ${k.name} is not known for display files or outside the subset`}`); continue; }
    if (!(def[0] & level)) diags.error('DDS-LEVEL', k.pos, `${k.name} is not valid at ${where} level`);
    if (def[1] === 'n' && k.cond.length && !k.fieldLine) diags.error('DDS-OPTION', k.pos, `${k.name} takes no option indicators`);
    if (def[1] === 'r' && !k.cond.length) diags.error('DDS-OPTION', k.pos, `${k.name} needs an option indicator, or it is in effect on every output`);
    keywordArgs(k, owner, d, diags);
  }
}

function keywordArgs(k, owner, d, diags) {
  const bad = (m, pos = k.pos) => diags.error('DDS-ARGS', pos, m);
  const words = k.args?.filter((a) => a.k === 'word').map((a) => a.v) ?? [];
  const need = (n) => { if ((k.args?.length ?? 0) < n) { bad(`${k.name} needs ${n === 1 ? 'a value' : `${n} values`}`); return false; } return true; };
  switch (k.name) {
    case 'DSPATR': if (need(1)) for (const w of words) if (!ATTRS.has(w) && !w.startsWith('&')) bad(`DSPATR(${w}) is not a display attribute`); break;
    case 'COLOR': if (need(1) && !COLORS.has(words[0])) bad(`COLOR(${words[0]}) is not a colour`); break;
    case 'CHECK': if (need(1)) for (const w of words) if (!CHECKS.has(w)) bad(`CHECK(${w}) is not a validity or keyboard code`); break;
    case 'COMP': case 'CMP': if (need(2) && !COMPARES.has(words[0])) bad(`${k.name}(${words[0]}) is not a relational operator`); break;
    case 'EDTCDE': if (need(1) && !/^([1-4A-DJ-QW-Z5-9])$/.test(words[0])) bad(`EDTCDE(${words[0]}) is not an edit code`); break;
    case 'VALUES': if (need(1) && owner?.len) for (const a of k.args) if (a.v.length > owner.len) bad(`VALUES entry ${a.v} is longer than ${owner.name}`); break;
    case 'ERRMSG': if (need(1)) { if (k.args[0].k !== 'str') bad('ERRMSG needs a text in quotes'); responseMatch(k, k.args[1], diags); } break;
    case 'ERRMSGID': if (need(2)) { if (!/^[A-Z][A-Z0-9]{2}[0-9A-F]{4}$/.test(words[0])) bad(`${words[0]} is not a message identifier`); responseMatch(k, k.args.find((a) => /^\d\d$/.test(a.v)), diags); } break;
    case 'SFLPAG': case 'SFLSIZ': if (need(1)) { const n = Number(words[0]); if (!/^\d+$/.test(words[0] ?? '') || n < 1 || n > 9999) bad(`${k.name}(${words[0]}) must be 1 to 9999`); } break;
    case 'SFLEND': if (words[0] && !['*PLUS', '*MORE', '*SCRBAR'].includes(words[0])) bad(`SFLEND(${words[0]}) must be *PLUS, *MORE or *SCRBAR`); break;
    case 'CSRLOC': case 'RTNCSRLOC': if (need(2)) for (const w of words) if (!w.startsWith('*')) hidden(w.replace('&', ''), k, owner, diags); break;
    case 'SFLRCDNBR': if (owner && !(owner.dec === 0 && owner.len <= 4 && [' ', 'S', 'Y'].includes(owner.type))) bad(`SFLRCDNBR needs a zoned field with 0 decimals and at most 4 digits, ${owner.name} has ${owner.len} digits`); break;
    default:
  }
}

function hidden(name, k, record, diags) {
  const f = record?.fields?.find((x) => x.name === name);
  if (!f) diags.error('DDS-ARGS', k.pos, `${k.name} names field ${name}, which is not in record format ${record?.name}`);
  else if (f.usage !== 'H') diags.error('DDS-ARGS', k.pos, `${k.name} needs a hidden field (usage H), ${name} has usage ${f.usage}`);
}

/** The indicator that shows a message should also be the one that is reset after the input. */
function responseMatch(k, resp, diags) {
  const opt = k.cond.flatMap((c) => c.inds);
  if (!opt.length) diags.error('DDS-OPTION', k.pos, `${k.name} needs an option indicator, or the message shows on every output`);
  else if (resp && !opt.some((o) => o.n === Number(resp.v))) diags.warning('DDS-OPTION', k.pos, `${k.name} is conditioned by indicator ${opt.map((o) => o.n).join(', ')} but resets ${resp.v}`);
}

function checkRecord(d, r, diags) {
  const err = (rule, pos, m) => diags.error(rule, pos, m);
  checkKeywords(r.keywords, R, r, d, diags);
  r.isSfl = r.keywords.some((k) => k.name === 'SFL');
  r.sflctl = r.keywords.find((k) => k.name === 'SFLCTL') ?? null;
  r.overlay = r.keywords.some((k) => ['OVERLAY', 'PUTOVR', 'CLRL'].includes(k.name)) || r.fields.some((f) => f.keywords.some((k) => k.name.startsWith('ERRMSG')));
  const win = r.keywords.find((k) => k.name === 'WINDOW');
  const winSize = win?.args?.filter((a) => a.k === 'word' && /^\d+$/.test(a.v)).map((a) => Number(a.v)) ?? [];
  const rows = winSize.length >= 4 ? winSize[2] : d.rows;
  const cols = winSize.length >= 4 ? winSize[3] : d.cols;
  const names = new Set();
  let prev = null;
  for (const f of r.fields) {
    const isConst = f.usage === 'C';
    checkKeywords(f.keywords, isConst ? C : D, f, d, diags);
    if (f.name) { if (names.has(f.name)) err('DDS-DUP', f.pos, `Field ${f.name} is defined twice in ${r.name}`); names.add(f.name); }
    const has = (n) => f.keywords.some((k) => k.name === n);
    const input = f.usage === 'I' || f.usage === 'B';
    if (r.isSfl && (has('ERRMSG') || has('ERRMSGID'))) err('DDS-SUBFILE', f.pos, `ERRMSG is not allowed in subfile record ${r.name}; use SFLMSG on the control record or DSPATR(RI)`);
    if (has('EDTCDE') && has('EDTWRD')) err('DDS-KEYWORD', f.pos, 'EDTCDE and EDTWRD exclude each other');
    if (has('SFLMSGKEY')) { f.len ??= 4; f.usage = 'H'; }
    if (has('SFLPGMQ')) { f.len ??= Number(f.keywords.find((k) => k.name === 'SFLPGMQ').args?.[0]?.v ?? 10); f.usage = 'H'; }
    if (!isConst) {
      if (['L', 'T', 'Z'].includes(f.type)) { if (f.len) err('DDS-LENGTH', f.pos, `Field ${f.name}: a date, time or timestamp takes no length`); } else if (!f.len) err('DDS-LENGTH', f.pos, `Field ${f.name} has no length`);
      if (f.dec !== null && f.len > 63) err('DDS-LENGTH', f.pos, `Numeric field ${f.name} is longer than 63 digits`);
      if (f.dec !== null && f.dec > f.len) err('DDS-LENGTH', f.pos, `Field ${f.name} has more decimals than digits`);
      if (['S', 'Y'].includes(f.type) && f.dec === null) err('DDS-TYPE', f.pos, `Field ${f.name} of type ${f.type} needs decimal positions`);
      if (['A', 'X', 'M', 'W', 'I'].includes(f.type) && f.dec !== null) err('DDS-TYPE', f.pos, `Field ${f.name} of type ${f.type} is character and takes no decimal positions`);
      if ((has('EDTCDE') || has('EDTWRD')) && (f.dec === null || ![' ', 'Y'].includes(f.type))) err('DDS-TYPE', f.pos, `Field ${f.name}: EDTCDE and EDTWRD need a numeric field with Y or blank in column 35`);
      for (const n of ['CHECK', 'VALUES', 'RANGE', 'COMP', 'CMP', 'CHANGE', 'BLANKS', 'DUP', 'CHKMSGID']) if (has(n) && !input) err('DDS-USAGE', f.pos, `${n} needs an input-capable field, ${f.name} has usage ${f.usage}`);
      if (['VALUES', 'RANGE', 'COMP', 'CMP'].filter(has).length > 1) err('DDS-KEYWORD', f.pos, `Field ${f.name} can have only one of VALUES, RANGE and COMP`);
    } else {
      const c = f.keywords.find((k) => k.name === "'" || k.name === 'DFT');
      f.text = c?.args?.[0]?.v ?? null;
      const sys = f.keywords.find((k) => ['DATE', 'TIME', 'USER', 'SYSNAME', 'MSGCON'].includes(k.name));
      if (!c && !sys) err('DDS-CONSTANT', f.pos, 'Constant has no text');
      f.len = c ? f.text.length : sys ? { DATE: sys.args?.some((a) => a.v === '*YY') ? 8 : 6, TIME: 6, USER: 10, SYSNAME: 8, MSGCON: Number(sys.args?.[0]?.v ?? 1) }[sys.name] : 0;
      if (c && !f.text.trim()) diags.warning('DDS-CONSTANT', f.pos, 'Constant is blank');
    }
    if (['H', 'P', 'M'].includes(f.usage)) {
      if (f.row !== null || f.col !== null) { if (f.usage !== 'M') err('DDS-POSITION', f.pos, `Field ${f.name} has usage ${f.usage} and takes no location`); }
      continue;
    }
    f.display = displayLength(f);
    if (f.col?.plus) {
      if (!prev) { err('DDS-POSITION', f.pos, 'The first field of a record needs a line and a position'); continue; }
      f.startCol = prev.startCol + prev.display + f.col.plus;
      f.startRow = prev.startRow;
      if (f.row !== null && f.row !== prev.startRow) err('DDS-POSITION', f.pos, 'A plus position keeps the line of the previous field');
    } else {
      if (f.row === null || f.col === null) { err('DDS-POSITION', f.pos, `${f.name ?? `Constant '${f.text}'`} needs a line and a position`); continue; }
      f.startRow = f.row;
      f.startCol = f.col;
    }
    prev = f;
    const label = f.name ?? `Constant '${(f.text ?? '').slice(0, 20)}'`;
    if (f.startRow < 1 || f.startRow > rows || f.startCol < 1 || f.startCol > cols) { err('DDS-BOUNDS', f.pos, `${label} starts at ${f.startRow},${f.startCol}, outside ${rows}x${cols}`); continue; }
    if (f.startRow === 1 && f.startCol === 1 && !win) err('DDS-BOUNDS', f.pos, `${label} starts at 1,1, which is reserved for the attribute character`);
    const end = f.startCol + f.display - 1;
    if (end > cols) {
      if (isConst || f.display < cols) err('DDS-BOUNDS', f.pos, `${label} ends at column ${end}, past column ${cols}`);
      else if ((f.startRow - 1) * cols + end > rows * cols) err('DDS-BOUNDS', f.pos, `${label} runs past the last line`);
    }
  }
  overlaps(r, cols, diags);
  const placed = r.fields.filter((f) => f.startRow);
  r.firstRow = placed.length ? Math.min(...placed.map((f) => f.startRow)) : null;
  r.lastRow = placed.length ? Math.max(...placed.map((f) => f.startRow + Math.floor((f.startCol + f.display - 2) / cols))) : null;
}

/** Characters a field takes on the screen, without its attribute characters. */
export function displayLength(f) {
  if (f.usage === 'C') return f.len;
  if (f.type === 'L') return 10;
  if (f.type === 'T') return 8;
  if (f.type === 'Z') return 26;
  if (f.dec === null) return f.len ?? 0;
  const code = f.keywords.find((k) => k.name === 'EDTCDE')?.args?.[0]?.v;
  const word = f.keywords.find((k) => k.name === 'EDTWRD')?.args?.[0]?.v;
  const input = f.usage === 'I' || f.usage === 'B';
  if (word !== undefined) return word.length;
  if (code) {
    if (code === 'Y') return f.len + (f.len <= 4 ? 1 : 2);
    if (code === 'X') return f.len;
    if (code === 'Z') return f.len;
    const int = f.len - f.dec;
    const commas = '12ABJKNO'.includes(code) && int > 0 ? Math.floor((int - 1) / 3) : 0;
    const sign = 'ABCD'.includes(code) ? 2 : 'JKLMNOPQ'.includes(code) ? 1 : 0;
    return f.len + commas + (f.dec > 0 ? 1 : 0) + sign;
  }
  if (input && f.type === 'S') return f.len + 1;
  if (input && f.dec > 0 && ['N', 'Y', ' '].includes(f.type)) return f.len + 1;
  return f.len;
}

function exclusive(a, b) {
  // Two fields never show together when one needs an indicator that the other needs off.
  if (a.cond.length !== 1 || b.cond.length !== 1) return false;
  return a.cond[0].inds.some((x) => b.cond[0].inds.some((y) => x.n === y.n && x.not !== y.not));
}

function overlaps(r, cols, diags) {
  const fs = r.fields.filter((f) => f.startRow && f.display);
  const span = (f) => { const s = (f.startRow - 1) * cols + f.startCol; return [s - 1, s + f.display - 1]; };
  fs.sort((a, b) => span(a)[0] - span(b)[0]);
  for (let i = 0; i < fs.length; i++) {
    for (let j = i + 1; j < fs.length; j++) {
      const [, ae] = span(fs[i]);
      const [bs] = span(fs[j]);
      if (bs > ae) break;
      if (exclusive(fs[i], fs[j])) continue;
      const n = (f) => f.name ?? `'${(f.text ?? '').slice(0, 20)}'`;
      diags.error('DDS-OVERLAP', fs[j].pos, `${n(fs[j])} at ${fs[j].startRow},${fs[j].startCol} overlaps ${n(fs[i])}, which ends at column ${fs[i].startCol + fs[i].display - 1} and needs one column for the attribute`);
    }
  }
}

function subfiles(d, diags) {
  const err = (pos, m, rule = 'DDS-SUBFILE') => diags.error(rule, pos, m);
  d.records.forEach((r, i) => {
    if (r.isSfl) {
      const next = d.records[i + 1];
      if (next?.sflctl?.args?.[0]?.v !== r.name) err(r.pos, `Subfile record ${r.name} must be followed directly by its control record with SFLCTL(${r.name})`);
      if (r.keywords.some((k) => k.name === 'SFLMSGRCD')) {
        const kinds = r.fields.map((f) => f.keywords[0]?.name);
        if (kinds[0] !== 'SFLMSGKEY' || kinds[1] !== 'SFLPGMQ' || kinds.length !== 2) err(r.pos, `Message subfile ${r.name} needs exactly the fields SFLMSGKEY and SFLPGMQ, in this order`);
      }
    }
    if (!r.sflctl) {
      for (const k of r.keywords) if (/^SFL/.test(k.name) && !['SFL', 'SFLMSGRCD', 'SFLNXTCHG'].includes(k.name)) err(k.pos, `${k.name} belongs on a subfile control record`);
      return;
    }
    const target = d.records.find((x) => x.name === r.sflctl.args?.[0]?.v);
    if (!target) err(r.sflctl.pos, `SFLCTL names ${r.sflctl.args?.[0]?.v ?? 'nothing'}, which is not a record format`);
    else if (!target.isSfl) err(r.sflctl.pos, `${target.name} has no SFL keyword`);
    const kw = (n) => r.keywords.find((k) => k.name === n);
    for (const n of ['SFLDSP', 'SFLPAG', 'SFLSIZ']) if (!kw(n)) err(r.pos, `Control record ${r.name} needs ${n}`);
    if (!kw('SFLDSPCTL')) err(r.pos, `Control record ${r.name} needs SFLDSPCTL to show its own fields and accept input`);
    const n = (k) => Number(kw(k)?.args?.[0]?.v ?? 0);
    if (kw('SFLSIZ') && n('SFLSIZ') < n('SFLPAG')) err(kw('SFLSIZ').pos, `SFLSIZ(${n('SFLSIZ')}) is smaller than SFLPAG(${n('SFLPAG')})`);
    const dsp = kw('SFLDSP');
    const message = target?.keywords.some((k) => k.name === 'SFLMSGRCD');
    if (dsp && !dsp.cond.length && !message) err(dsp.pos, 'SFLDSP without an option indicator fails with CPF5029 when the subfile is empty');
    const clr = kw('SFLCLR');
    if (dsp && clr && dsp.cond.length && clr.cond.length && same(dsp.cond, clr.cond)) err(clr.pos, 'SFLCLR and SFLDSP are selected by the same indicator state');
    if (target && target.firstRow) {
      const height = target.lastRow - target.firstRow + 1;
      const last = target.firstRow + height * n('SFLPAG') - 1 + (kw('SFLEND')?.args?.[0]?.v === '*MORE' ? 1 : 0);
      if (last > d.rows) err(kw('SFLPAG').pos, `Subfile ${target.name} needs lines ${target.firstRow} to ${last}, the screen has ${d.rows}`, 'DDS-BOUNDS');
      target.area = [target.firstRow, last];
      for (const f of r.fields) if (f.startRow >= target.firstRow && f.startRow <= last) err(f.pos, `${f.name ?? `Constant '${f.text}'`} on line ${f.startRow} of ${r.name} is inside the subfile area, lines ${target.firstRow} to ${last}`, 'DDS-OVERLAP');
      r.area = [Math.min(r.firstRow ?? target.firstRow, target.firstRow), Math.max(r.lastRow ?? last, last)];
    }
    if (target && !target.area && message) { const row = Number(target.keywords.find((k) => k.name === 'SFLMSGRCD').args?.[0]?.v ?? 24); if (row < 1 || row > d.rows) err(target.pos, `SFLMSGRCD(${row}) is outside the screen`, 'DDS-BOUNDS'); target.area = [row, row + n('SFLPAG') - 1]; r.area = target.area; }
  });
}

const same = (a, b) => JSON.stringify(a.map((c) => c.inds)) === JSON.stringify(b.map((c) => c.inds));

/** RPG type of a display file field. Numbers are zoned in the program whatever the keyboard shift is. */
export function rpgType(f) {
  if (f.type === 'L') return { b: 'date' };
  if (f.type === 'T') return { b: 'time' };
  if (f.type === 'Z') return { b: 'timestamp', tz: 6 };
  if (f.dec !== null && f.dec !== undefined) return { b: 'zoned', d: f.len || 1, s: f.dec };
  return { b: 'char', len: f.len || 1 };
}
