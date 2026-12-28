/**
 * @typedef {{b: string, len?: number, d?: number, s?: number, ds?: DsType, dim?: number, prefix?: number, lit?: any, fig?: string, tz?: number}} Type
 * @typedef {{name: string, u: string, type: Type, pos: object, offset?: number}} Sub
 * @typedef {{name: string|null, root: string, qualified: boolean, subs: Map<string, Sub>, size: number, template: boolean}} DsType
 */

export const NUMERIC = new Set(['packed', 'zoned', 'bindec', 'int', 'uns', 'float', 'numlit']);
export const CHARLIKE = new Set(['char', 'varchar', 'ind']);

export const isNum = (t) => !!t && (NUMERIC.has(t.b) || t.fig === '*ZEROS');
export const isChar = (t) => !!t && CHARLIKE.has(t.b);
export const isDateLike = (t) => !!t && ['date', 'time', 'timestamp'].includes(t.b);

const INT_DIGITS = { 3: 1, 5: 2, 10: 4, 20: 8 };
/** Decimal digits an integer format contributes to a packed intermediate (length attribute of the format). */
export const intPrecision = (t) => ({ 3: 3, 5: 5, 10: 10, 20: t.b === 'uns' ? 20 : 19 })[t.d];

export function byteSize(t) {
  if (!t) return 0;
  let one;
  switch (t.b) {
    case 'char': one = t.len; break;
    case 'varchar': one = t.len + (t.prefix ?? (t.len > 65535 ? 4 : 2)); break;
    case 'ind': one = 1; break;
    case 'packed': one = Math.floor(t.d / 2) + 1; break;
    case 'zoned': one = t.d; break;
    case 'bindec': one = t.d <= 4 ? 2 : 4; break;
    case 'int': case 'uns': one = INT_DIGITS[t.d] ?? 0; break;
    case 'float': one = t.d; break;
    case 'date': one = 10; break;
    case 'time': one = 8; break;
    case 'timestamp': one = t.tz === 0 ? 19 : 20 + (t.tz ?? 6); break;
    case 'ptr': one = 16; break;
    case 'ds': one = t.ds.size; break;
    default: one = 0;
  }
  return one * (t.dim ?? 1);
}

export function showType(t) {
  if (!t) return 'unknown';
  const dim = t.dim ? ` dim(${t.dim})` : '';
  if (t.fig) return t.fig;
  switch (t.b) {
    case 'char': case 'varchar': return `${t.b}(${t.len})${dim}`;
    case 'packed': case 'zoned': case 'bindec': return `${t.b}(${t.d}${t.s ? `:${t.s}` : ''})${dim}`;
    case 'numlit': return `numeric literal ${t.lit ?? ''}`.trim();
    case 'int': case 'uns': case 'float': return `${t.b}(${t.d})${dim}`;
    case 'timestamp': return `timestamp${t.tz !== undefined && t.tz !== 6 ? `(${t.tz})` : ''}${dim}`;
    case 'ds': return `data structure ${t.ds.name ?? '*N'}${dim}`;
    default: return `${t.b}${dim}`;
  }
}

/** Broad class used for operand and assignment compatibility. */
export function classOf(t) {
  if (!t) return null;
  if (t.fig) {
    if (t.fig === '*BLANKS' || t.fig === '*ALL') return 'char';
    if (t.fig === '*ZEROS') return 'zeros';
    if (t.fig === '*ON' || t.fig === '*OFF') return 'ind';
    if (t.fig === '*NULL') return 'ptr';
    return 'any';
  }
  if (NUMERIC.has(t.b)) return 'num';
  if (t.b === 'char' || t.b === 'varchar') return 'char';
  return t.b;
}

/** Whether a value of type `from` may be compared with or assigned to `to` without a conversion function. */
export function compatible(to, from) {
  const a = classOf(to);
  const b = classOf(from);
  if (!a || !b || a === 'any' || b === 'any') return true;
  if (a === b) return true;
  if (a === 'zeros') return b === 'num' || b === 'char' || b === 'ind' || b === 'ds';
  if (b === 'zeros') return a === 'num' || a === 'char' || a === 'ind' || a === 'ds';
  // An indicator is character data of length 1.
  if ((a === 'ind' && b === 'char') || (a === 'char' && b === 'ind')) return true;
  if ((a === 'ds' && b === 'char') || (a === 'char' && b === 'ds')) return true;
  // %DIFF yields a value usable as a number and as a duration.
  if ((a === 'duration' && b === 'num') || (a === 'num' && b === 'duration')) return true;
  return false;
}

/** Two declarations describe the same data: used for prototype matching and by-reference parameters. */
export function sameType(a, b) {
  if (!a || !b) return true;
  if ((a.dim ?? 0) !== (b.dim ?? 0)) return false;
  if (a.b !== b.b) return false;
  switch (a.b) {
    case 'char': return a.len === b.len;
    case 'varchar': return a.len === b.len && (a.prefix ?? defPrefix(a.len)) === (b.prefix ?? defPrefix(b.len));
    case 'packed': case 'zoned': case 'bindec': return a.d === b.d && (a.s ?? 0) === (b.s ?? 0);
    case 'int': case 'uns': case 'float': return a.d === b.d;
    case 'timestamp': return (a.tz ?? 6) === (b.tz ?? 6);
    case 'ds': return a.ds.root === b.ds.root;
    default: return true;
  }
}

const defPrefix = (len) => (len > 65535 ? 4 : 2);

/** Digits and decimals of an operand inside a decimal expression. */
export function precisionOf(t) {
  if (!t) return null;
  if (t.b === 'packed' || t.b === 'zoned' || t.b === 'bindec' || t.b === 'numlit') return { d: t.d, s: t.s ?? 0 };
  if (t.b === 'int' || t.b === 'uns') return { d: intPrecision(t), s: 0 };
  if (t.b === 'duration') return { d: 15, s: 0 };
  if (t.fig === '*ZEROS') return { d: 1, s: 0 };
  return null;
}

/**
 * Precision of a decimal intermediate, ILE RPG Reference table 145, with the optional
 * "result decimal position" floor of EXPROPTS(*RESDECPOS) or extender R.
 * @param {'+'|'-'|'*'|'/'} op
 * @returns {{d: number, s: number, natural: number}} natural = decimals before any adjustment
 */
export function intermediate(op, a, b, minDec = 0) {
  const MAX = 63;
  let d;
  let s;
  let natural;
  if (op === '+' || op === '-') {
    const t = Math.min(Math.max(a.d - a.s, b.d - b.s) + 1, MAX);
    natural = Math.max(a.s, b.s);
    s = Math.min(natural, MAX - t);
    if (s < Math.min(minDec, natural)) s = Math.min(minDec, natural);
    d = Math.min(t + s, MAX);
  } else if (op === '*') {
    natural = a.s + b.s;
    d = Math.min(a.d + b.d, MAX);
    s = Math.min(natural, MAX - Math.min((a.d - a.s) + (b.d - b.s), MAX));
    if (s < Math.min(minDec, natural)) s = Math.min(minDec, natural);
  } else {
    d = MAX;
    s = Math.max(MAX - ((a.d - a.s) + b.s), 0);
    natural = MAX;
    if (s < minDec) s = Math.min(minDec, MAX);
  }
  return { d, s, natural };
}
