import { intermediate, intPrecision } from './types.mjs';

/**
 * Exact decimal numbers with a declared precision. An operand is described by its declaration and not
 * by its value, because RPG fixes the precision of every intermediate result at compile time.
 *
 * @typedef {{k: 'n', v: bigint, s: number, d: number, int: boolean}} Num
 */

/** Program status codes, ILE RPG Reference, "Program Status Codes". */
export const STATUS = { RANGE: 100, DIVIDE: 102, OVERFLOW: 103, CHARNUM: 105, DATE: 112, DATEOVERFLOW: 113, INDEX: 121, CALL: 202, DECIMALDATA: 907 };

export class RpgError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const pow = (n) => 10n ** BigInt(n);
const abs = (v) => (v < 0n ? -v : v);

/** @returns {Num} */
export const num = (v, s, d, int = false) => ({ k: 'n', v, s, d, int });

/** A numeric literal has the precision that is written. */
export function literal(text) {
  const m = /^([+-]?)(\d*)(?:[.,](\d*))?$/.exec(text);
  if (!m || (!m[2] && !m[3])) throw new RangeError(`${text} is not a decimal literal`);
  const dec = m[3] ?? '';
  const int = m[2].replace(/^0+(?=\d)/, '');
  const v = BigInt(`${int}${dec}` || '0');
  const d = Math.max((int === '0' && dec ? '' : int).length + dec.length, 1);
  return num(m[1] === '-' ? -v : v, dec.length, d, dec.length === 0 && d <= 18);
}

/** Changes the number of decimals. Digits are cut, or half-adjusted away from zero. */
export function rescale(v, from, to, half = false) {
  if (to >= from) return v * pow(to - from);
  const unit = pow(from - to);
  // Half-adjust adds 5 with the sign of the value one position to the right of the last digit kept.
  const adjusted = half ? v + (v < 0n ? -1n : 1n) * 5n * pow(from - to - 1) : v;
  return adjusted / unit;
}

export function compare(a, b) {
  const s = Math.max(a.s, b.s);
  const x = rescale(a.v, a.s, s);
  const y = rescale(b.v, b.s, s);
  return x < y ? -1 : x > y ? 1 : 0;
}

const overflow = (what) => { throw new RpgError(STATUS.OVERFLOW, `${what}: the target is too small to hold the result`); };

/** Integer operands use 8-byte integer arithmetic, except for division. */
export function arithmetic(op, a, b, minDec = 0) {
  if (a.int && b.int && op !== '/') {
    const v = op === '+' ? a.v + b.v : op === '-' ? a.v - b.v : a.v * b.v;
    if (v < -(2n ** 63n) || v >= 2n ** 63n) overflow(`Integer ${op}`);
    return num(v, 0, 19, true);
  }
  const p = intermediate(op, a, b, minDec);
  let v;
  if (op === '/') {
    if (b.v === 0n) throw new RpgError(STATUS.DIVIDE, 'Divide by zero');
    const shift = p.s + b.s - a.s;
    v = shift >= 0 ? (a.v * pow(shift)) / b.v : a.v / (b.v * pow(-shift));
  } else if (op === '*') v = rescale(a.v * b.v, a.s + b.s, p.s);
  else {
    const s = Math.max(a.s, b.s);
    const x = rescale(a.v, a.s, s);
    const y = rescale(b.v, b.s, s);
    v = rescale(op === '+' ? x + y : x - y, s, p.s);
  }
  if (abs(v) >= pow(p.d)) overflow(`Intermediate result of ${op}`);
  return num(v, p.s, p.d);
}

/** Stores a number in a declared numeric type. A value that does not fit always raises an error. */
export function store(n, type, half = false) {
  const s = type.s ?? 0;
  const v = rescale(n.v, n.s, s, half);
  if (type.b === 'int' || type.b === 'uns') {
    const bits = BigInt({ 3: 8, 5: 16, 10: 32, 20: 64 }[type.d]);
    const [lo, hi] = type.b === 'int' ? [-(2n ** (bits - 1n)), 2n ** (bits - 1n)] : [0n, 2n ** bits];
    if (v < lo || v >= hi) overflow(`${type.b}(${type.d})`);
    return num(v, 0, intPrecision(type), true);
  }
  if (abs(v) >= pow(type.d)) overflow(`${type.b}(${type.d}: ${s})`);
  return num(v, s, type.d);
}

/** Text of %CHAR: no leading zeros before the decimal point except the one of DECEDIT('0.'). */
export function text(n, { leadingZero = true } = {}) {
  const digits = abs(n.v).toString().padStart(n.s + 1, '0');
  let int = digits.slice(0, digits.length - n.s);
  const dec = n.s ? `.${digits.slice(digits.length - n.s)}` : '';
  if (int === '0' && dec && !leadingZero) int = '';
  return `${n.v < 0n ? '-' : ''}${int}${dec}`;
}

// ---------------------------------------------------------------- dates, as days since 0001-01-01

export function toDays(y, m, d) {
  const a = m <= 2 ? y - 1 : y;
  const era = Math.floor(a / 400);
  const yoe = a - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 306;
}

export function fromDays(n) {
  const z = n + 306;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d: doy - Math.floor((153 * mp + 2) / 5) + 1 };
}

const LAST_DAY = toDays(9999, 12, 31);
export const monthLength = (y, m) => [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

export function parseIso(t) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t);
  if (!m) throw new RpgError(STATUS.DATE, `'${t}' is not a valid *ISO date`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > monthLength(y, mo)) throw new RpgError(STATUS.DATE, `'${t}' is not a valid *ISO date`);
  return toDays(y, mo, d);
}

export function isoText(n) {
  const { y, m, d } = fromDays(n);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Adds a duration. A day that the target month lacks becomes the last day of that month. */
export function addDuration(n, unit, count) {
  let out;
  if (unit === '*DAYS') out = n + count;
  else {
    const { y, m, d } = fromDays(n);
    const months = y * 12 + (m - 1) + (unit === '*YEARS' ? count * 12 : count);
    const ny = Math.floor(months / 12);
    const nm = months - ny * 12 + 1;
    if (ny < 1 || ny > 9999) throw new RpgError(STATUS.DATEOVERFLOW, 'Date overflow');
    out = toDays(ny, nm, Math.min(d, monthLength(ny, nm)));
  }
  if (out < 0 || out > LAST_DAY) throw new RpgError(STATUS.DATEOVERFLOW, 'Date overflow');
  return out;
}

/** %DIFF: whole units, the remainder is dropped. */
export function difference(a, b, unit) {
  if (unit === '*DAYS') return a - b;
  const x = fromDays(a);
  const y = fromDays(b);
  let months = (x.y - y.y) * 12 + (x.m - y.m);
  if (months > 0 && x.d < y.d) months--;
  if (months < 0 && x.d > y.d) months++;
  return unit === '*MONTHS' ? months : Math.trunc(months / 12);
}

/** Collating order of CCSID 37 for the characters used in identifiers and texts. */
const EBCDIC = (() => {
  const m = new Map();
  const put = (start, chars) => [...chars].forEach((c, i) => m.set(c, start + i));
  put(0x40, ' '); put(0x4b, '.<(+|&'); m.set('&', 0x50); put(0x5a, '!$*);'); put(0x60, '-/'); put(0x6b, ',%_>?'); put(0x79, '`:#@\'="');
  put(0x81, 'abcdefghi'); put(0x91, 'jklmnopqr'); put(0xa1, '~stuvwxyz'); m.set('^', 0xb0); put(0xba, '[]');
  put(0xc0, '{ABCDEFGHI'); put(0xd0, '}JKLMNOPQR'); m.set('\\', 0xe0); put(0xe2, 'STUVWXYZ'); put(0xf0, '0123456789');
  return m;
})();

/** Compares character values after padding the shorter one with blanks. */
export function compareText(a, b) {
  const n = Math.max(a.length, b.length);
  const x = a.padEnd(n);
  const y = b.padEnd(n);
  if (x === y) return 0;
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) { const p = EBCDIC.get(x[i]); const q = EBCDIC.get(y[i]); if (p === undefined || q === undefined) throw new RangeError(`No collating position for ${JSON.stringify(x[i])} or ${JSON.stringify(y[i])}`); return p < q ? -1 : 1; }
  return 0;
}
