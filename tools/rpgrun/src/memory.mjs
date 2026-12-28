import { byteSize } from '../../rpgcheck/src/rpg/types.mjs';
import { num, parseIso, isoText, RpgError, rescale, STATUS, store, toDays } from '../../rpgcheck/src/rpg/decimal.mjs';
import { BLANK, convert, decode, encode, Text } from './text.mjs';

/**
 * Storage as bytes, so that overlays, based variables, group moves and fields without a valid initial
 * value behave as declared. A Ref names a place in it.
 */

/** Raised for a construct this interpreter does not know. It is never turned into an RPG status. */
export class NotInterpreted extends Error {
  constructor(message, pos) { super(pos ? `${pos.file}:${pos.line}:${pos.col} ${message}` : message); this.pos = pos; }
}

const fail = (message) => { throw new NotInterpreted(message); };

export const isNumType = (t) => t.b === 'packed' || t.b === 'zoned' || t.b === 'bindec' || t.b === 'int' || t.b === 'uns';
export const isText = (t) => t.b === 'char' || t.b === 'varchar';

export const elementOf = (t) => (t.dim ? (t.element ??= { ...t, dim: undefined, element: undefined, bytes: undefined }) : t);
export const sizeOf = (t) => (t.bytes ??= byteSize(t));
const prefixOf = (t) => t.prefix ?? (t.len > 65535 ? 4 : 2);

const CCSID = { '*UTF8': 'utf8', 1208: 'utf8', '*HEX': 'hex', 65535: 'hex', '*JOBRUN': 'job', '*JOBRUNMIX': 'job', 37: 'job' };
export function ccsidOf(t) {
  if (t.ccsid === undefined) return t.binary ? 'hex' : 'job';
  return CCSID[t.ccsid] ?? fail(`CCSID(${t.ccsid}) is outside the interpreted subset`);
}

export class Ref {
  /** @param {Buffer} m @param {number} at @param {any} t type @param {number} [end] end of the storage the name may reach */
  constructor(m, at, t, end = m.length) { this.m = m; this.at = at; this.t = t; this.end = end; }

  sub(u) {
    const s = this.t.ds?.subs.get(u);
    return s ? new Ref(this.m, this.at + (s.offset ?? 0), s.type, this.end) : null;
  }

  get count() { return this.t.dim ?? 1; }

  element(i) {
    const t = elementOf(this.t);
    return new Ref(this.m, this.at + (i - 1) * sizeOf(t), t, this.end);
  }

  as(t) { return new Ref(this.m, this.at, t, this.end); }

  bytes(n = sizeOf(this.t)) {
    if (this.at + n > this.end) fail(`Access to ${n} bytes reaches past the ${this.end - this.at} bytes of storage behind this name`);
    return this.m.subarray(this.at, this.at + n);
  }
}

export const allocate = (t) => new Ref(Buffer.alloc(sizeOf(t)), 0, t);

// ---------------------------------------------------------------- dates and times

const DAY = 86_400_000_000n;
export const date = (v) => ({ k: 'd', v });
/** Microseconds since 0001-01-01. */
export const timestamp = (v) => ({ k: 'z', v });

export function parseTimestamp(s) {
  const m = /^(\d{4}-\d\d-\d\d)[- T](\d\d)[.:](\d\d)[.:](\d\d)(?:[.,](\d{1,12}))?$/.exec(s);
  if (!m) throw new RpgError(STATUS.DATE, `'${s}' is not a valid timestamp`);
  const [h, mi, se] = [Number(m[2]), Number(m[3]), Number(m[4])];
  if (mi > 59 || se > 59 || h > 24 || (h === 24 && (mi || se))) throw new RpgError(STATUS.DATE, `'${s}' is not a valid timestamp`);
  return timestamp(BigInt(parseIso(m[1])) * DAY + BigInt(h * 3600 + mi * 60 + se) * 1_000_000n + BigInt((m[5] ?? '').padEnd(6, '0').slice(0, 6)));
}

export function timestampParts(v) {
  const day = Number(v / DAY);
  let rest = v % DAY;
  const micros = Number(rest % 1_000_000n);
  rest /= 1_000_000n;
  const s = Number(rest);
  return { day, h: Math.floor(s / 3600), mi: Math.floor(s / 60) % 60, s: s % 60, micros };
}

const two = (n) => String(n).padStart(2, '0');

/** @param {string} [seps] the two separators between date and time and within the time */
export function timestampText(v, digits = 6, seps = '-.') {
  const p = timestampParts(v);
  const fraction = digits ? `.${String(p.micros).padStart(6, '0').padEnd(digits, '0').slice(0, digits)}` : '';
  return `${isoText(p.day)}${seps[0]}${two(p.h)}${seps[1]}${two(p.mi)}${seps[1]}${two(p.s)}${fraction}`;
}

export const fromDay = (days) => BigInt(days) * DAY;
export const dayOf = (v) => Number(v / DAY);
export const now = () => timestamp(BigInt(Date.now()) * 1000n + BigInt(Math.floor((performance.now() % 1) * 1000)) + fromDay(toDays(1970, 1, 1)));

// ---------------------------------------------------------------- pointers

/** A stored pointer is a number; the place it names is kept here. */
const places = [null];

function storePointer(r, v) {
  const b = r.bytes();
  b.fill(0);
  if (v.ref) { v.id ??= places.push(v.ref) - 1; b.writeUInt32BE(v.id, 12); }
}

// ---------------------------------------------------------------- load

/** Value of a scalar. A structure or an array is its own place. */
export function load(r) {
  const { t } = r;
  if (t.dim || t.b === 'ds') return r;
  switch (t.b) {
    case 'char': return new Text(r.bytes(), ccsidOf(t));
    case 'varchar': {
      const p = prefixOf(t);
      const head = r.bytes(p);
      const n = p === 2 ? head.readUInt16BE(0) : head.readUInt32BE(0);
      if (n > t.len) throw new RpgError(115, `The current length ${n} of a varying field exceeds ${t.len}`);
      return new Text(new Ref(r.m, r.at + p, t, r.end).bytes(n), ccsidOf(t));
    }
    case 'ind': {
      const [b] = r.bytes();
      if (b !== 0xf0 && b !== 0xf1) fail(`An indicator holds X'${b.toString(16)}', neither *ON nor *OFF; its structure was not initialised`);
      return b === 0xf1;
    }
    case 'packed': return loadPacked(r.bytes(), t);
    case 'zoned': return loadZoned(r.bytes(), t);
    case 'int': case 'uns': return num(loadInteger(r.bytes(), t), 0, { 3: 3, 5: 5, 10: 10, 20: t.b === 'uns' ? 20 : 19 }[t.d], true);
    case 'bindec': { const b = r.bytes(); return num(BigInt(b.length === 2 ? b.readInt16BE() : b.readInt32BE()), t.s ?? 0, t.d); }
    case 'date': return date(parseIso(decode(new Text(r.bytes(), 'job'))));
    case 'timestamp': return parseTimestamp(decode(new Text(r.bytes(), 'job')));
    case 'ptr': return { k: 'p', ref: places[r.bytes().readUInt32BE(12)] ?? null };
    default: return fail(`Type ${t.b} is outside the interpreted subset`);
  }
}

function loadInteger(b, t) {
  const signed = t.b === 'int';
  switch (b.length) {
    case 1: return BigInt(signed ? b.readInt8() : b.readUInt8());
    case 2: return BigInt(signed ? b.readInt16BE() : b.readUInt16BE());
    case 4: return BigInt(signed ? b.readInt32BE() : b.readUInt32BE());
    default: return signed ? b.readBigInt64BE() : b.readBigUInt64BE();
  }
}

const invalid = (what, b) => { throw new RpgError(STATUS.DECIMALDATA, `${what} data X'${b.toString('hex').toUpperCase()}' is not valid`); };

function loadPacked(b, t) {
  const h = b.toString('hex');
  const digits = h.slice(0, -1);
  const sign = h[h.length - 1];
  if (/[a-f]/.test(digits) || sign < 'a') invalid('Packed', b);
  const v = BigInt(digits);
  return num(sign === 'd' || sign === 'b' ? -v : v, t.s ?? 0, t.d);
}

function loadZoned(b, t) {
  let v = 0n;
  for (const x of b) { const d = x & 15; if (d > 9) invalid('Zoned', b); v = v * 10n + BigInt(d); }
  const zone = b[b.length - 1] >> 4;
  if (zone < 10) invalid('Zoned', b);
  return num(zone === 13 || zone === 11 ? -v : v, t.s ?? 0, t.d);
}

// ---------------------------------------------------------------- save

const kindOf = (v) => (v instanceof Text ? 'character value' : typeof v === 'boolean' ? 'indicator' : v instanceof Ref ? 'structure or array' : { n: 'number', d: 'date', z: 'timestamp', u: 'duration', f: 'figurative constant', p: 'pointer' }[v?.k] ?? 'missing value');
export { kindOf };

const ON = encode('1');
const OFF = encode('0');
export const asText = (v) => (typeof v === 'boolean' ? (v ? ON : OFF) : v);

/** Stores a value, with the conversion of an assignment. */
export function save(r, v, half = false) {
  const { t } = r;
  if (v?.k === 'f') v = figure(v, t);
  if (isNumType(t)) {
    if (v?.k !== 'n') fail(`Cannot store a ${kindOf(v)} in ${t.b}`);
    saveNumber(r, store(v, t, half));
    return;
  }
  switch (t.b) {
    case 'char': {
      const s = textFor(v, t);
      const b = r.bytes();
      const n = Math.min(s.length, t.len);
      s.b.copy(b, 0, 0, n);
      if (n < t.len) b.fill(BLANK[ccsidOf(t)], n);
      return;
    }
    case 'varchar': {
      const s = textFor(v, t);
      const p = prefixOf(t);
      const n = Math.min(s.length, t.len);
      s.b.copy(new Ref(r.m, r.at + p, t, r.end).bytes(n), 0, 0, n);
      setLength(r, n);
      return;
    }
    case 'ind': {
      const s = asText(v);
      if (!(s instanceof Text) || s.length !== 1 || !['0', '1'].includes(decode(s))) fail(`Cannot store ${s instanceof Text ? `'${s}'` : `a ${kindOf(v)}`} in an indicator`);
      r.bytes()[0] = decode(s) === '1' ? 0xf1 : 0xf0;
      return;
    }
    case 'date':
      if (v?.k === 'z') v = date(dayOf(v.v));
      if (v?.k !== 'd') fail(`Cannot store a ${kindOf(v)} in a date`);
      encode(isoText(v.v)).b.copy(r.bytes());
      return;
    case 'timestamp':
      if (v?.k === 'd') v = timestamp(fromDay(v.v));
      if (v?.k !== 'z') fail(`Cannot store a ${kindOf(v)} in a timestamp`);
      encode(timestampText(v.v, t.tz ?? 6)).b.copy(r.bytes());
      return;
    case 'ptr':
      if (v?.k !== 'p') fail(`Cannot store a ${kindOf(v)} in a pointer`);
      storePointer(r, v);
      return;
    default: fail(`Type ${t.b} is outside the interpreted subset`);
  }
}

function textFor(v, t) {
  let s = asText(v);
  if (s instanceof Ref && s.t.b === 'ds' && !s.t.dim) s = new Text(s.bytes(), 'hex');
  if (!(s instanceof Text)) fail(`Cannot store a ${kindOf(v)} in ${t.b}(${t.len})`);
  return convert(s, ccsidOf(t));
}

export function setLength(r, n) {
  const p = prefixOf(r.t);
  if (p === 2) r.bytes(2).writeUInt16BE(n); else r.bytes(4).writeUInt32BE(n);
}

function saveNumber(r, n) {
  const { t } = r;
  const b = r.bytes();
  const digits = (n.v < 0n ? -n.v : n.v).toString();
  switch (t.b) {
    case 'packed': b.write(`${digits.padStart(b.length * 2 - 1, '0')}${n.v < 0n ? 'd' : 'f'}`, 'hex'); return;
    case 'zoned': {
      const s = digits.padStart(t.d, '0');
      for (let i = 0; i < t.d; i++) b[i] = 0xf0 | Number(s[i]);
      if (n.v < 0n) b[t.d - 1] = 0xd0 | (b[t.d - 1] & 15);
      return;
    }
    case 'bindec': if (b.length === 2) b.writeInt16BE(Number(n.v)); else b.writeInt32BE(Number(n.v)); return;
    default:
      if (b.length === 8) { if (t.b === 'int') b.writeBigInt64BE(n.v); else b.writeBigUInt64BE(n.v); } else if (t.b === 'int') b.writeIntBE(Number(n.v), 0, b.length); else b.writeUIntBE(Number(n.v), 0, b.length);
  }
}

const filled = (t, byte) => new Text(Buffer.alloc(t.len, byte), ccsidOf(t));

/** Value of a figurative constant for one type. */
export function figure({ name, text }, t) {
  const cs = isText(t) ? ccsidOf(t) : null;
  switch (name) {
    case '*BLANKS': return isText(t) ? (t.b === 'varchar' ? new Text(Buffer.alloc(0), cs) : filled(t, BLANK[cs])) : fail(`*BLANKS in ${t.b}`);
    case '*ZEROS': if (isNumType(t)) return num(0n, 0, 1, true); if (t.b === 'ind') return false; return isText(t) ? filled(t, encode('0', cs).b[0]) : fail(`*ZEROS in ${t.b}`);
    case '*ON': return true;
    case '*OFF': return false;
    case '*NULL': return t.b === 'ptr' ? { k: 'p', ref: null } : fail(`*NULL in ${t.b}`);
    case '*ALL': { if (!isText(t) || t.b !== 'char') fail(`*ALL in ${t.b}`); const one = encode(text, cs).b; return new Text(Buffer.alloc(t.len, one), cs); }
    case '*LOVAL': case '*HIVAL': {
      const high = name === '*HIVAL';
      if (t.b === 'date') return date(high ? toDays(9999, 12, 31) : 0);
      if (t.b === 'timestamp') return timestamp(high ? fromDay(toDays(9999, 12, 31) + 1) - 1n : 0n);
      if (t.b === 'packed' || t.b === 'zoned') { const max = 10n ** BigInt(t.d) - 1n; return num(high ? max : -max, t.s ?? 0, t.d); }
      if (t.b === 'int' || t.b === 'uns') { const bits = BigInt(sizeOf(elementOf(t)) * 8); const low = t.b === 'int' ? -(2n ** (bits - 1n)) : 0n; return num(high ? low + 2n ** bits - 1n : low, 0, 20, true); }
      return t.b === 'char' ? filled(t, high ? 0xff : 0) : fail(`${name} in ${t.b}`);
    }
    default: return fail(`${name} is outside the interpreted subset`);
  }
}

// ---------------------------------------------------------------- initial values

/** Gives every field of the type its default: blanks, zero, *OFF, the first date, a null pointer. */
export function clear(r) {
  const { t } = r;
  t.image ??= imageOf(t);
  t.image.copy(r.bytes());
}

function imageOf(t) {
  const r = allocate(t);
  if (t.dim) { const one = elementOf(t); for (let i = 1; i <= t.dim; i++) clear(r.element(i).as(one)); return r.m; }
  switch (t.b) {
    case 'ds': r.m.fill(BLANK.job); for (const s of t.ds.subs.values()) clear(r.sub(s.u ?? s.name.toUpperCase())); break;
    case 'char': case 'varchar': save(r, { k: 'f', name: '*BLANKS' }); break;
    case 'ind': save(r, false); break;
    case 'date': case 'timestamp': save(r, figure({ name: '*LOVAL' }, t)); break;
    case 'ptr': break;
    default: if (isNumType(t)) save(r, num(0n, 0, 1, true)); else fail(`Type ${t.b} is outside the interpreted subset`);
  }
  return r.m;
}

/** A data structure without INZ starts with blanks, whatever its subfields are. */
export const blank = (r) => r.bytes().fill(BLANK.job);

export function copy(from, to) {
  const a = from.bytes();
  const b = to.bytes();
  a.copy(b, 0, 0, Math.min(a.length, b.length));
  if (b.length > a.length && !to.t.dim) b.fill(BLANK.job, a.length);
}

export { rescale };
