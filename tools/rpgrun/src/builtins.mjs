import * as D from '../../rpgcheck/src/rpg/decimal.mjs';
import { asText, ccsidOf, clear, date, dayOf, elementOf, fromDay, isNumType, kindOf, load, now, parseTimestamp, Ref, save, setLength, sizeOf, timestampParts, timestampText } from './memory.mjs';
import { BLANK, convert, decode, encode, slice, Text } from './text.mjs';

const { RpgError, STATUS } = D;
const whole = (n) => D.num(BigInt(n), 0, 10, true);
const range = (ok, message) => { if (!ok) throw new RpgError(STATUS.RANGE, message); };

function characterNumber(s) {
  const t = decode(s).replaceAll(' ', '');
  if (!/^[+-]?(\d+[.,]?\d*|[.,]\d+)[+-]?$/.test(t)) throw new RpgError(STATUS.CHARNUM, `'${decode(s)}' is not a number`);
  const minus = t.startsWith('-') || t.endsWith('-');
  return D.literal(`${minus ? '-' : ''}${t.replace(/[+-]/g, '')}`);
}

const UNIT = { '*D': '*DAYS', '*M': '*MONTHS', '*Y': '*YEARS', '*H': '*HOURS', '*MN': '*MINUTES', '*S': '*SECONDS', '*MS': '*MSECONDS' };
const unitOf = (a) => UNIT[a.name] ?? a.name;
const MICROSECONDS = { '*DAYS': 86_400_000_000n, '*HOURS': 3_600_000_000n, '*MINUTES': 60_000_000n, '*SECONDS': 1_000_000n, '*MSECONDS': 1n };

/** Bytes of a value in the CCSID of another. A character that is lost would change the result, so it stops the run. */
function matching(m, v, cs) {
  const out = convert(v, cs);
  if (cs !== 'hex' && v.cs !== 'hex' && decode(out) !== decode(v)) m.fail('A character without an equivalent in the job CCSID');
  return out;
}

const trimSet = (m, a, s, frame) => (a[1] ? matching(m, m.text(a[1], frame), s.cs).b : Buffer.from([BLANK[s.cs === 'hex' ? 'job' : s.cs]]));

/** Case conversion of the letters whose other form has the same length. */
function letters(s, up) {
  const out = [...decode(s)].map((c) => { const x = up ? c.toUpperCase() : c.toLowerCase(); return x.length === c.length && encode(x, s.cs).length === encode(c, s.cs).length ? x : c; }).join('');
  return encode(out, s.cs);
}

const BUILTINS = {
  '%ABS': (c) => { const v = c.number(0); return { ...v, v: v.v < 0n ? -v.v : v.v }; },
  '%DEC': decimal,
  '%DECH': decimal,
  '%INT': integer,
  '%INTH': integer,
  '%UNS': integer,
  '%UNSH': integer,
  '%DIV': (c) => { const [x, y] = c.division(); return D.num(x.v / y.v, 0, 19, true); },
  '%REM': (c) => { const [x, y] = c.division(); return D.num(x.v % y.v, 0, 19, true); },
  '%CHAR': characters,
  '%EDITC': (c) => {
    const v = c.number(0);
    if (c.a[1].t !== 'str' || c.a[1].v !== 'X' || c.a.length > 2 || v.v < 0n) c.m.fail('%EDITC is interpreted for edit code X and values from zero', c.e.pos);
    return encode(v.v.toString().padStart(v.d, '0'));
  },
  '%LEN': (c) => {
    if (c.isPlace(0)) {
      const r = c.m.place(c.a[0], c.frame);
      if (c.a[1]) return c.a[1].name === '*MAX' && r.t.b === 'varchar' ? whole(r.t.len) : c.m.fail('This form of %LEN', c.e.pos);
      if (isNumType(r.t)) return whole(load(r).d);
      if (r.t.b === 'ds' && !r.t.dim) return whole(sizeOf(r.t));
    }
    const v = asText(c.value(0));
    return v instanceof Text ? whole(v.length) : v?.k === 'n' ? whole(v.d) : c.m.fail(`%LEN of a ${kindOf(v)}`, c.e.pos);
  },
  '%SIZE': (c) => { const r = c.m.place(c.a[0], c.frame); return whole(sizeOf(c.a[1] ? r.t : elementOf(r.t))); },
  '%ELEM': (c) => whole(c.m.place(c.a[0], c.frame).count),
  '%SUBST': (c) => {
    const r = c.isPlace(0) ? c.m.place(c.a[0], c.frame) : null;
    const fixed = r?.t.b === 'char' && !r.t.dim;
    const s = fixed ? null : c.text(0);
    const size = fixed ? r.t.len : s.length;
    const from = c.int(1);
    const n = c.int(2, size - from + 1);
    range(from >= 1 && n >= 0 && from + n - 1 <= size, `%SUBST: start ${from} length ${n} is outside a value of ${size} bytes`);
    // Only the named bytes are read, because a *VARSIZE parameter may have less storage than it declares.
    return fixed ? new Text(new Ref(r.m, r.at + from - 1, r.t, r.end).bytes(n), ccsidOf(r.t)) : slice(s, from - 1, from - 1 + n);
  },
  '%LEFT': (c) => { const [s, n] = [c.text(0), c.int(1)]; range(n >= 0 && n <= s.length, `%LEFT: length ${n} of ${s.length} bytes`); return slice(s, 0, n); },
  '%RIGHT': (c) => { const [s, n] = [c.text(0), c.int(1)]; range(n >= 0 && n <= s.length, `%RIGHT: length ${n} of ${s.length} bytes`); return slice(s, s.length - n, s.length); },
  '%SCAN': (c) => {
    const s = c.text(1);
    const x = matching(c.m, c.text(0), s.cs);
    const from = c.int(2, 1);
    range(from >= 1 && from <= Math.max(s.length, 1), `%SCAN: start ${from} is outside a value of ${s.length} bytes`);
    const area = c.a[3] ? s.b.subarray(0, from - 1 + c.int(3)) : s.b;
    return whole(x.length ? area.indexOf(x.b, from - 1) + 1 : 0);
  },
  '%CHECK': (c) => {
    const s = c.text(1);
    const set = matching(c.m, c.text(0), s.cs).b;
    for (let i = c.int(2, 1) - 1; i < s.length; i++) if (!set.includes(s.b[i])) return whole(i + 1);
    return whole(0);
  },
  '%CHECKR': (c) => {
    const s = c.text(1);
    const set = matching(c.m, c.text(0), s.cs).b;
    for (let i = c.int(2, s.length) - 1; i >= 0; i--) if (!set.includes(s.b[i])) return whole(i + 1);
    return whole(0);
  },
  '%TRIM': (c) => trim(c, true, true),
  '%TRIML': (c) => trim(c, true, false),
  '%TRIMR': (c) => trim(c, false, true),
  '%UPPER': (c) => (c.a.length > 1 ? c.m.fail('%UPPER of a part', c.e.pos) : letters(c.text(0), true)),
  '%LOWER': (c) => (c.a.length > 1 ? c.m.fail('%LOWER of a part', c.e.pos) : letters(c.text(0), false)),
  '%XLATE': (c) => {
    const s = c.text(2);
    const [from, to] = [matching(c.m, c.text(0), s.cs).b, matching(c.m, c.text(1), s.cs).b];
    const at = c.int(3, 1) - 1;
    return new Text(Buffer.from(s.b.map((b, i) => { const k = i < at ? -1 : from.indexOf(b); return k >= 0 && k < to.length ? to[k] : b; })), s.cs);
  },
  '%SCANRPL': (c) => {
    if (c.a.length > 3) c.m.fail('%SCANRPL of a part', c.e.pos);
    const s = c.text(2);
    const [from, to] = [matching(c.m, c.text(0), s.cs).b, matching(c.m, c.text(1), s.cs).b];
    const out = [];
    let at = 0;
    for (let i = s.b.indexOf(from); from.length && i >= 0; i = s.b.indexOf(from, at)) { out.push(s.b.subarray(at, i), to); at = i + from.length; }
    return new Text(Buffer.concat([...out, s.b.subarray(at)]), s.cs);
  },
  '%REPLACE': (c) => {
    const s = c.text(1);
    const x = matching(c.m, c.text(0), s.cs);
    const from = c.int(2, 1);
    const n = c.int(3, x.length);
    range(from >= 1 && from <= s.length + 1 && n >= 0 && from + n - 1 <= s.length, `%REPLACE: start ${from} length ${n} is outside a value of ${s.length} bytes`);
    return new Text(Buffer.concat([s.b.subarray(0, from - 1), x.b, s.b.subarray(from - 1 + n)]), s.cs);
  },
  '%MAX': (c) => c.all().reduce((x, y) => (c.m.order(x, y, c.e) < 0 ? y : x)),
  '%MIN': (c) => c.all().reduce((x, y) => (c.m.order(x, y, c.e) > 0 ? y : x)),
  '%XFOOT': (c) => c.m.list(c.a[0], c.frame).reduce((x, y) => D.arithmetic('+', x, y)),
  '%LOOKUP': (c) => {
    const x = c.value(0);
    const r = c.m.array(c.a[1], c.frame);
    const from = c.int(2, 1);
    const n = c.int(3, r.t.dim - from + 1);
    if (from < 1 || from > r.t.dim || n < 0 || from + n - 1 > r.t.dim) throw new RpgError(STATUS.INDEX, `%LOOKUP from ${from} for ${n} elements is outside 1 to ${r.t.dim}`);
    for (let i = from; i < from + n; i++) if (c.m.order(x, load(r.element(i)), c.e) === 0) return whole(i);
    return whole(0);
  },
  '%DAYS': duration,
  '%MONTHS': duration,
  '%YEARS': duration,
  '%HOURS': duration,
  '%MINUTES': duration,
  '%SECONDS': duration,
  '%MSECONDS': duration,
  '%DIFF': (c) => {
    const [x, y] = [c.value(0), c.value(1)];
    const unit = unitOf(c.a[2]);
    if (x?.k === 'd' && y?.k === 'd' && ['*DAYS', '*MONTHS', '*YEARS'].includes(unit)) return D.num(BigInt(D.difference(x.v, y.v, unit)), 0, 19, true);
    if (x?.k === 'z' && y?.k === 'z' && MICROSECONDS[unit]) return D.num((x.v - y.v) / MICROSECONDS[unit], 0, 19, true);
    return c.m.fail(`%DIFF of a ${kindOf(x)} and a ${kindOf(y)} in ${unit}`, c.e.pos);
  },
  '%SUBDT': (c) => {
    const x = c.value(0);
    const unit = unitOf(c.a[1]);
    if (x?.k !== 'd' && x?.k !== 'z') c.m.fail(`%SUBDT of a ${kindOf(x)}`, c.e.pos);
    const parts = x.k === 'z' ? timestampParts(x.v) : null;
    const calendar = { '*DAYS': 'd', '*MONTHS': 'm', '*YEARS': 'y' }[unit];
    if (calendar) return whole(D.fromDays(parts ? parts.day : x.v)[calendar]);
    const time = { '*HOURS': 'h', '*MINUTES': 'mi', '*SECONDS': 's', '*MSECONDS': 'micros' }[unit];
    return parts && time ? whole(parts[time]) : c.m.fail(`%SUBDT with ${unit}`, c.e.pos);
  },
  '%DATE': (c) => {
    if (!c.a.length) return date(dayOf(now().v));
    const v = c.value(0);
    if (v?.k === 'd') return v;
    if (v?.k === 'z') return date(dayOf(v.v));
    const format = c.a[1]?.name ?? '*ISO';
    if (v instanceof Text && format === '*ISO') return date(D.parseIso(decode(v).trimEnd()));
    if (v instanceof Text && format === '*ISO0') return date(D.parseIso(decode(v).trimEnd().replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')));
    if (v?.k === 'n' && format === '*ISO') return date(D.parseIso(v.v.toString().padStart(8, '0').replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')));
    return c.m.fail(`%DATE of a ${kindOf(v)} with ${format}`, c.e.pos);
  },
  '%TIMESTAMP': (c) => {
    if (!c.a.length) return now();
    const v = c.value(0);
    if (v?.k === 'z') return v;
    if (v?.k === 'd') return { k: 'z', v: fromDay(v.v) };
    return v instanceof Text && c.a.length === 1 ? parseTimestamp(decode(v).trimEnd()) : c.m.fail(`%TIMESTAMP of a ${kindOf(v)}`, c.e.pos);
  },
  '%STATUS': (c) => whole(c.m.status),
  '%ERROR': (c) => c.m.error,
  '%PARMS': (c) => whole(c.frame.parmCount),
  '%PARMNUM': (c) => { const sym = c.frame.scope.lookup(c.a[0].u); return whole((c.frame.proc?.sig?.parms ?? []).findIndex((p) => p.name?.toUpperCase() === sym?.name.toUpperCase()) + 1); },
  '%ADDR': (c) => { if (c.a.length > 1) c.m.fail('%ADDR with *DATA', c.e.pos); const r = c.m.place(c.a[0], c.frame); return { k: 'p', ref: new Ref(r.m, r.at, r.t, r.at + sizeOf(r.t)) }; },
};

function decimal(c) {
  const { a, e, m, frame } = c;
  const half = e.name === '%DECH';
  const to = a[1] && a[1].t !== 'special' ? { b: 'packed', d: c.constant(1), s: a[2] ? c.constant(2) : 0 } : null;
  const v = m.eval(a[0], frame, frame.module.a.resDecPos && to ? to.s + (half ? 1 : 0) : c.minDec);
  if (v?.k === 'd') return D.num(BigInt(D.isoText(v.v).replaceAll('-', '')), 0, 8);
  const n = c.numeric(v);
  return to ? D.store(n, to, half) : { ...n, int: false };
}

function integer(c) {
  const v = c.numeric(c.m.eval(c.a[0], c.frame, c.minDec));
  return D.store(v, { b: c.e.name.startsWith('%INT') ? 'int' : 'uns', d: 20 }, c.e.name.endsWith('H'));
}

function characters(c) {
  const v = c.value(0);
  const format = c.a[1]?.name;
  if (c.a[1] && c.a[1].t !== 'special') c.m.fail('%CHAR with a CCSID', c.e.pos);
  if (v?.k === 'n') return encode(D.text(v, { leadingZero: c.frame.module.a.decedit.startsWith('0') }));
  if (v?.k === 'd' && (!format || format === '*ISO')) return encode(D.isoText(v.v));
  if (v?.k === 'd' && format === '*ISO0') return encode(D.isoText(v.v).replaceAll('-', ''));
  if (v?.k === 'z' && (!format || format === '*ISO')) return encode(timestampText(v.v));
  if (v?.k === 'z' && format === '*ISO0') return encode(timestampText(v.v).replace(/\D/g, ''));
  const s = asText(v);
  if (s instanceof Text && !format) return s.cs === 'utf8' ? c.m.fail('%CHAR of UTF-8 data', c.e.pos) : s;
  return c.m.fail(`%CHAR of a ${kindOf(v)}${format ? ` with ${format}` : ''}`, c.e.pos);
}

function trim(c, left, right) {
  const s = c.text(0);
  const set = trimSet(c.m, c.a, s, c.frame);
  let [from, to] = [0, s.length];
  if (left) while (from < to && set.includes(s.b[from])) from++;
  if (right) while (to > from && set.includes(s.b[to - 1])) to--;
  return slice(s, from, to);
}

function duration(c) { return { k: 'u', unit: `*${c.e.name.slice(1)}`, n: c.int(0) }; }

/** What a built-in function sees of its call. */
class Call {
  constructor(m, e, frame, minDec) { this.m = m; this.e = e; this.a = e.args ?? []; this.frame = frame; this.minDec = minDec; }
  value(i) { return this.m.eval(this.a[i], this.frame, this.minDec); }
  all() { return this.a.map((_, i) => this.value(i)); }
  number(i) { return this.m.number(this.a[i], this.frame, this.minDec); }
  int(i, otherwise) { return this.a[i] ? this.m.integer(this.a[i], this.frame) : otherwise; }
  text(i) { return this.m.text(this.a[i], this.frame); }
  isPlace(i) { return this.m.names(this.a[i], this.frame); }
  numeric(v) { const s = asText(v); return v?.k === 'n' ? v : s instanceof Text ? characterNumber(s) : this.m.fail(`${this.e.name} of a ${kindOf(v)}`, this.e.pos); }

  constant(i) {
    const { a } = this.frame.module;
    return Number(a.decls.constValue(this.a[i], this.frame.scope)?.num ?? this.m.fail(`${this.e.name} needs constant digits and decimals`, this.e.pos));
  }

  division() {
    const [x, y] = [this.number(0), this.number(1)];
    if (x.s || y.s) this.m.fail(`${this.e.name} of numbers with decimals`, this.e.pos);
    if (y.v === 0n) throw new RpgError(STATUS.DIVIDE, 'Divide by zero');
    return [x, y];
  }
}

export function builtin(m, e, frame, minDec) {
  const f = BUILTINS[e.name] ?? m.fail(`${e.name}`, e.pos);
  return f(new Call(m, e, frame, minDec));
}

/** %SUBST and %LEN on the left side of an assignment. */
export function setBuiltin(m, target, source, frame) {
  const v = m.eval(source, frame);
  const [first, from, len] = target.args;
  const r = m.place(first, frame);
  if (target.name === '%LEN' && r.t.b === 'varchar') {
    const n = v?.k === 'n' ? Number(D.rescale(v.v, v.s, 0)) : m.fail('%LEN needs a number', target.pos);
    if (n < 0 || n > r.t.len) throw new RpgError(STATUS.RANGE, `%LEN: ${n} is outside 0 to ${r.t.len}`);
    const old = load(r).length;
    setLength(r, n);
    if (n > old) m.fail('%LEN that uncovers old content', target.pos);
    return;
  }
  if (target.name !== '%SUBST') m.fail(`Assignment to ${target.name}`, target.pos);
  const area = load(r);
  if (!(area instanceof Text)) m.fail('%SUBST of this target', target.pos);
  const at = m.integer(from, frame);
  const n = len ? m.integer(len, frame) : area.length - at + 1;
  range(at >= 1 && n >= 0 && at + n - 1 <= area.length, `%SUBST: start ${at} length ${n} is outside a value of ${area.length} bytes`);
  if (!n) return;
  const part = new Ref(area.b, at - 1, { b: 'char', len: n, ccsid: area.cs === 'utf8' ? 1208 : undefined });
  if (v?.k === 'f' && v.name === '*BLANKS') clear(part); else save(part, v);
}
