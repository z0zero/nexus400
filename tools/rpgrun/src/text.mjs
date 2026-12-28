/**
 * Character values as bytes with a CCSID, because %LEN, %SUBST and overlays of RPG count bytes.
 * `job` stands for the job CCSID, here 37, and `utf8` for CCSID 1208.
 */

/** Code points of CCSID 37 by byte. The set of characters is the one of Latin-1. */
const FROM_37 = Buffer.from(
  '000102039c09867f978d8e0b0c0d0e0f101112139d8508871819928f1c1d1e1f80818283840a171b88898a8b8c050607909116939495960498999a9b14159e1a'
  + '20a0e2e4e0e1e3e5e7f1a22e3c282b7c26e9eaebe8edeeefecdf21242a293bac2d2fc2c4c0c1c3c5c7d1a62c255f3e3ff8c9cacbc8cdcecfcc603a2340273d22'
  + 'd8616263646566676869abbbf0fdfeb1b06a6b6c6d6e6f707172aabae6b8c6a4b57e737475767778797aa1bfd0dddeae5ea3a5b7a9a7b6bcbdbe5b5dafa8b4d7'
  + '7b414243444546474849adf4f6f2f3f57d4a4b4c4d4e4f505152b9fbfcf9faff5cf7535455565758595ab2d4d6d2d3d530313233343536373839b3dbdcd9da9f', 'hex');
const TO_37 = Buffer.alloc(256);
FROM_37.forEach((c, b) => { TO_37[c] = b; });

/** The substitution character of a conversion to an EBCDIC CCSID. */
const SUBSTITUTE = 0x3f;
export const BLANK = { job: 0x40, utf8: 0x20, hex: 0x00 };

export class Text {
  /** @param {Buffer} b @param {'job'|'utf8'|'hex'} cs */
  constructor(b, cs) { this.b = b; this.cs = cs; }
  get length() { return this.b.length; }
  toString() { return decode(this); }
}

/** @param {string} s @param {'job'|'utf8'} cs */
export function encode(s, cs = 'job') {
  if (cs === 'utf8') return new Text(Buffer.from(s, 'utf8'), 'utf8');
  const out = [];
  for (const c of s) { const p = c.codePointAt(0); out.push(p < 256 ? TO_37[p] : SUBSTITUTE); }
  return new Text(Buffer.from(out), 'job');
}

export function decode(t) {
  if (t.cs === 'utf8') return t.b.toString('utf8');
  const b = Buffer.allocUnsafe(t.b.length);
  for (let i = 0; i < b.length; i++) b[i] = FROM_37[t.b[i]];
  return b.toString('latin1');
}

/** Conversion between CCSIDs. Data of CCSID *HEX is never converted. */
export function convert(t, cs) {
  if (t.cs === cs || t.cs === 'hex' || cs === 'hex') return t;
  return encode(decode(t), cs);
}

/** Two operands in one CCSID. ILE RPG Reference, "Conversion between Character, Graphic and UCS-2 Data". */
export function common(a, b) {
  if (a.cs === b.cs || a.cs === 'hex' || b.cs === 'hex') return [a, b];
  return [convert(a, 'utf8'), convert(b, 'utf8')];
}

export function concat(a, b) {
  const [x, y] = common(a, b);
  return new Text(Buffer.concat([x.b, y.b]), x.cs === 'hex' ? y.cs : x.cs);
}

/** Compares by byte after padding the shorter value with blanks, so the order is the one of the CCSID. */
export function compare(a, b) {
  const [x, y] = common(a, b);
  const n = Math.min(x.b.length, y.b.length);
  const o = x.b.compare(y.b, 0, n, 0, n);
  if (o) return o;
  const longer = x.b.length > y.b.length ? x : y;
  const sign = longer === x ? 1 : -1;
  const pad = BLANK[longer.cs === 'hex' ? 'job' : longer.cs];
  for (let i = n; i < longer.b.length; i++) if (longer.b[i] !== pad) return longer.b[i] > pad ? sign : -sign;
  return 0;
}

export const slice = (t, from, to) => new Text(t.b.subarray(from, to), t.cs);

/** The characters of the job CCSID in the order of their bytes, from blank on. */
export const collating = () => [...decode(new Text(Buffer.from(Array.from({ length: 0xff - 0x40 }, (_, i) => i + 0x40)), 'job'))];
