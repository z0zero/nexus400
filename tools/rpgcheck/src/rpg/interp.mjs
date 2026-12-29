import { byteSize } from './types.mjs';
import { nameText } from './symbols.mjs';
import * as D from './decimal.mjs';

const { RpgError, STATUS } = D;

/** Raised for a construct outside the pure subset. It is never turned into an RPG status. */
export class NotInterpreted extends Error {
  constructor(message, pos) { super(pos ? `${pos.file}:${pos.line}:${pos.col} ${message}` : message); this.pos = pos; }
}

const LEAVE = Symbol('leave');
const ITER = Symbol('iter');
const LEAVESR = Symbol('leavesr');
const MAX_STEPS = 50_000_000;
const MAX_DEPTH = 400;

const isNumType = (t) => ['packed', 'zoned', 'bindec', 'int', 'uns'].includes(t.b);
const date = (v) => ({ k: 'd', v });
const figurative = (name) => ({ k: 'f', name });
const whole = (n) => D.num(BigInt(n), 0, 10, true);

/** Default value of a type for CLEAR and for a definition without INZ. */
function defaultValue(t) {
  if (isNumType(t)) return D.store(D.num(0n, 0, 1, true), t);
  switch (t.b) {
    case 'char': return ' '.repeat(t.len);
    case 'varchar': return '';
    case 'ind': return false;
    case 'date': return date(0);
    default: return undefined;
  }
}

/** Runs analysed modules without files, SQL or system calls. */
export class Machine {
  /**
   * @param {any[]} analyses results of analyzeModule
   * @param {{programs?: Record<string, (args: any[], machine: Machine) => void>, print?: (file: string, text: string) => void}} [hooks]
   */
  constructor(analyses, hooks = {}) {
    this.hooks = hooks;
    this.status = 0;
    this.steps = 0;
    this.stack = [];
    this.exports = new Map();
    this.modules = analyses.map((x) => ({ a: x.analyzer, exports: x.exports, globals: new Map(), statics: new Map(), files: new Map() }));
    for (const m of this.modules) for (const e of m.exports) this.exports.set(e.external, { module: m, proc: e.proc });
  }

  fail(message, pos) { throw new NotInterpreted(message, pos); }

  // ---------------------------------------------------------- storage

  /** A structure without INZ holds blanks, so its numbers and dates are invalid until they are set. */
  cell(type, { inz = true } = {}) {
    if (!type) this.fail('Type is not known');
    if (type.dim) { const one = { ...type, dim: undefined }; return { type, items: Array.from({ length: type.dim }, () => this.cell(one, { inz })) }; }
    if (type.b === 'ds') {
      const subs = new Map();
      for (const s of type.ds.subs.values()) subs.set(s.u ?? s.name.toUpperCase(), this.cell(s.type, { inz }));
      return { type, subs };
    }
    const v = defaultValue(type);
    return { type, v: inz || typeof v === 'string' ? v : undefined };
  }

  clear(c) {
    if (c.items) c.items.forEach((x) => this.clear(x));
    else if (c.subs) for (const x of c.subs.values()) this.clear(x);
    else c.v = defaultValue(c.type);
  }

  copy(from, to) {
    if (from.items) { if (!to.items) this.fail('Array assigned to a scalar'); from.items.forEach((x, i) => { if (to.items[i]) this.copy(x, to.items[i]); }); } else if (from.subs) for (const [k, x] of from.subs) this.copy(x, to.subs.get(k)); else to.v = from.v;
  }

  define(m, frame, sym) {
    const d = sym.decl;
    const type = sym.type;
    if (sym.subOf) return null;
    const kw = (n) => d?.kws?.find((k) => k.name === n);
    if (d?.t === 'ds') {
      const c = this.cell(type, { inz: !!kw('INZ') });
      const parent = kw('LIKEDS')?.args?.[0];
      if (!parent) this.structureInitials(frame, c, d);
      else if (kw('INZ')?.args?.[0]?.name === '*LIKEDS') this.inherit(frame, c, parent);
      return c;
    }
    const c = this.cell(type);
    const inz = kw('INZ')?.args?.[0];
    if (inz) this.assignAll(c, this.eval(inz, frame));
    return c;
  }

  /** INZ(*LIKEDS) takes the initial values of the parent structure. */
  inherit(frame, c, parent) {
    const sym = frame.scope.lookup(parent.u);
    if (sym?.decl?.t !== 'ds') this.fail('INZ(*LIKEDS) of this structure', parent.pos);
    const next = sym.decl.kws.find((k) => k.name === 'LIKEDS')?.args?.[0];
    if (next) this.inherit({ ...frame, scope: sym.scope }, c, next); else this.structureInitials({ ...frame, scope: sym.scope }, c, sym.decl);
  }

  structureInitials(frame, c, decl) {
    for (const one of c.items ?? [c]) {
      for (const s of decl.subs) {
        const kw = (n) => s.kws?.find((k) => k.name === n);
        const cell = s.name ? one.subs.get(s.name.toUpperCase()) : null;
        if (!cell || !kw('INZ')) continue;
        const v = kw('INZ').args?.[0];
        if (!v) this.clear(cell);
        else if (v.name === '*LIKEDS') this.inherit(frame, cell, kw('LIKEDS').args[0]);
        else this.assignAll(cell, this.eval(v, frame));
      }
    }
  }

  assignAll(c, v, half = false) {
    if (c.items) { c.items.forEach((x) => this.assignAll(x, v, half)); return; }
    c.v = this.convert(v, c.type, half);
  }

  global(m, sym) {
    let c = m.globals.get(sym);
    if (!c) { c = this.define(m, { module: m, scope: m.a.global, vars: new Map(), depth: 0 }, sym); m.globals.set(sym, c); }
    return c;
  }

  variable(frame, e) {
    const sym = frame.scope.lookup(e.u);
    if (!sym) this.fail(`${e.name} is not defined`, e.pos);
    if (sym.subOf) {
      const parent = this.symbolCell(frame, sym.subOf);
      return parent.subs.get(e.u);
    }
    if (sym.kind === 'const') return { type: sym.type, v: this.constant(frame, sym) };
    if (sym.kind !== 'var') this.fail(`${sym.kind} ${sym.name} is outside the interpreted subset`, e.pos);
    return this.symbolCell(frame, sym);
  }

  symbolCell(frame, sym) {
    if (frame.vars.has(sym)) return frame.vars.get(sym);
    if (sym.scope === frame.module.a.global) return this.global(frame.module, sym);
    if (sym.decl?.kws?.some((k) => k.name === 'STATIC')) {
      const st = frame.module.statics;
      if (!st.has(sym)) st.set(sym, this.define(frame.module, frame, sym));
      return st.get(sym);
    }
    if (sym.parm) throw new RpgError(222, `Parameter ${sym.name} was not passed`);
    const c = this.define(frame.module, frame, sym);
    frame.vars.set(sym, c);
    return c;
  }

  constant(frame, sym) { return this.eval(sym.decl.value, { ...frame, scope: sym.scope }); }

  // ---------------------------------------------------------- conversion

  convert(v, t, half = false) {
    if (v === undefined) this.fail('Value is not available');
    if (v?.k === 'f') return this.figure(v.name, t);
    if (isNumType(t)) {
      if (v?.k !== 'n') this.fail(`Cannot store a ${kind(v)} in ${t.b}`);
      return D.store(v, t, half);
    }
    switch (t.b) {
      case 'char': case 'varchar': {
        const s = typeof v === 'boolean' ? (v ? '1' : '0') : v;
        if (typeof s !== 'string') this.fail(`Cannot store a ${kind(v)} in ${t.b}`);
        return t.b === 'char' ? s.slice(0, t.len).padEnd(t.len) : s.slice(0, t.len);
      }
      case 'ind':
        if (typeof v === 'boolean') return v;
        if (v === '1' || v === '0') return v === '1';
        return this.fail(`Cannot store ${kind(v)} in an indicator`);
      case 'date':
        if (v?.k !== 'd') this.fail(`Cannot store a ${kind(v)} in a date`);
        return v;
      default: return this.fail(`Type ${t.b} is outside the interpreted subset`);
    }
  }

  figure(name, t) {
    switch (name) {
      case '*ZEROS': return isNumType(t) ? defaultValue(t) : t.b === 'ind' ? false : '0'.repeat(t.len);
      case '*BLANKS': return t.b === 'varchar' ? '' : t.b === 'char' ? ' '.repeat(t.len) : this.fail('*BLANKS needs character data');
      case '*ON': return this.convert(true, t);
      case '*OFF': return this.convert(false, t);
      case '*LOVAL': case '*HIVAL': {
        const high = name === '*HIVAL';
        if (t.b === 'date') return date(high ? D.toDays(9999, 12, 31) : 0);
        if (t.b === 'packed' || t.b === 'zoned') { const max = 10n ** BigInt(t.d) - 1n; return D.num(high ? max : -max, t.s ?? 0, t.d); }
        return this.fail(`${name} of ${t.b} is outside the interpreted subset`);
      }
      default: return this.fail(`${name} is outside the interpreted subset`);
    }
  }

  read(c, e) {
    if (c.items || c.subs) return c;
    if (c.v === undefined) throw new RpgError(c.type.b === 'date' ? STATUS.DATE : STATUS.DECIMALDATA, `${e ? nameText(e) : 'Field'} is used before it has a value; a data structure without INZ holds blanks`);
    return c.v;
  }

  // ---------------------------------------------------------- expressions

  place(e, frame) {
    if (e.t === 'paren') return this.place(e.e, frame);
    let c;
    if (e.t === 'name') c = this.variable(frame, e);
    else if (e.t === 'sub') {
      const base = e.base.t === 'name' ? frame.scope.lookup(e.base.u) : null;
      if (base?.kind === 'enum') { const k = base.consts.get(e.u); return { type: null, v: this.constant(frame, k) }; }
      const b = this.place(e.base, frame);
      if (b.items) this.fail(`${nameText(e.base)} needs an index`, e.pos);
      c = b.subs?.get(e.u);
      if (!c) this.fail(`${nameText(e)} is not a subfield`, e.pos);
    } else this.fail(`${e.t} is not a variable`, e.pos);
    if (e.args) {
      if (e.args[0]?.t === 'star') return c;
      if (!c.items) this.fail(`${nameText(e)} is not an array`, e.pos);
      const i = this.integer(e.args[0], frame);
      if (i < 1 || i > c.items.length) throw new RpgError(STATUS.INDEX, `Index ${i} of ${nameText(e)} is outside 1 to ${c.items.length}`);
      return c.items[i - 1];
    }
    return c;
  }

  integer(e, frame) {
    const v = this.eval(e, frame);
    if (v?.k !== 'n') this.fail('A number is needed', e.pos);
    return Number(D.rescale(v.v, v.s, 0));
  }

  string(e, frame) {
    const v = this.eval(e, frame);
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (typeof v !== 'string') this.fail(`Character data is needed, found a ${kind(v)}`, e.pos);
    return v;
  }

  test(e, frame) {
    const v = this.eval(e, frame);
    if (typeof v === 'boolean') return v;
    if (v === '1' || v === '0') return v === '1';
    if (v?.k === 'f' && (v.name === '*ON' || v.name === '*OFF')) return v.name === '*ON';
    return this.fail(`Condition is a ${kind(v)}`, e.pos);
  }

  /** @param {number} minDec decimals that *RESDECPOS or extender R protects */
  eval(e, frame, minDec = 0) {
    switch (e.t) {
      case 'num': return D.literal(e.v);
      case 'str': return e.v;
      case 'typed': if (e.kind !== 'D') this.fail(`Literal type ${e.kind} is outside the interpreted subset`, e.pos); return date(D.parseIso(e.v));
      case 'paren': return this.eval(e.e, frame, minDec);
      case 'special': return this.special(e, frame);
      case 'un': {
        if (e.op === 'NOT') return !this.test(e.e, frame);
        const v = this.eval(e.e, frame, minDec);
        if (v?.k !== 'n') this.fail(`Unary ${e.op} needs a number`, e.pos);
        return e.op === '-' ? { ...v, v: -v.v } : v;
      }
      case 'bin': return this.binary(e, frame, minDec);
      case 'bif': return this.builtin(e, frame, minDec);
      case 'name': {
        const sym = frame.scope.lookup(e.u);
        if (sym?.kind === 'proc' || sym?.kind === 'pr') return this.call(e, sym, frame);
        return this.read(this.place(e, frame), e);
      }
      case 'sub': return this.read(this.place(e, frame), e);
      default: return this.fail(`Expression ${e.t} is outside the interpreted subset`, e.pos);
    }
  }

  special(e, frame) {
    if (e.name === '*INLR') return !!frame.module.lr;
    if (e.name === '*ON') return true;
    if (e.name === '*OFF') return false;
    if (e.name === '*ZERO') return figurative('*ZEROS');
    if (e.name === '*BLANK') return figurative('*BLANKS');
    return figurative(e.name);
  }

  binary(e, frame, minDec) {
    if (e.op === 'AND') return this.test(e.l, frame) && this.test(e.r, frame);
    if (e.op === 'OR') return this.test(e.l, frame) || this.test(e.r, frame);
    if (e.op === 'IN') return this.member(e, frame);
    const l = this.eval(e.l, frame, minDec);
    const r = this.eval(e.r, frame, minDec);
    if (['=', '<>', '<', '>', '<=', '>='].includes(e.op)) return relation(e.op, this.order(l, r, e));
    if (l?.k === 'n' && r?.k === 'n') { if (e.op === '**') this.fail('** is a floating point operation', e.pos); return D.arithmetic(e.op, l, r, minDec); }
    if (e.op === '+' && typeof l === 'string' && typeof r === 'string') return l + r;
    if (l?.k === 'd' && r?.k === 'u') return date(D.addDuration(l.v, r.unit, e.op === '-' ? -r.n : r.n));
    if (l?.k === 'u' && r?.k === 'd' && e.op === '+') return date(D.addDuration(r.v, l.unit, l.n));
    return this.fail(`${e.op} of a ${kind(l)} and a ${kind(r)} is outside the interpreted subset`, e.pos);
  }

  /** -1, 0 or 1. */
  order(l, r, e) {
    if (l?.k === 'f' && r?.k !== 'f') return -this.order(r, l, e);
    if (r?.k === 'f') {
      if (l?.k === 'n') return D.compare(l, r.name === '*ZEROS' ? D.num(0n, 0, 1) : this.figure(r.name, { b: 'packed', d: l.d, s: l.s }));
      if (typeof l === 'string') return D.compareText(l, this.figure(r.name, { b: 'char', len: Math.max(l.length, 1) }));
      if (typeof l === 'boolean') return Number(l) - Number(r.name === '*ON');
      if (l?.k === 'd') return Math.sign(l.v - this.figure(r.name, { b: 'date' }).v);
    }
    if (l?.k === 'n' && r?.k === 'n') return D.compare(l, r);
    if (l?.k === 'd' && r?.k === 'd') return Math.sign(l.v - r.v);
    const s = (x) => (typeof x === 'boolean' ? (x ? '1' : '0') : x);
    if (typeof s(l) === 'string' && typeof s(r) === 'string') return D.compareText(s(l), s(r));
    return this.fail(`Comparison of a ${kind(l)} with a ${kind(r)} is outside the interpreted subset`, e.pos);
  }

  member(e, frame) {
    const x = this.eval(e.l, frame);
    if (e.r.t === 'bif' && e.r.name === '%RANGE') return this.order(x, this.eval(e.r.args[0], frame), e) >= 0 && this.order(x, this.eval(e.r.args[1], frame), e) <= 0;
    return this.list(e.r, frame).some((y) => this.order(x, y, e) === 0);
  }

  list(e, frame) {
    if (e.t === 'bif' && e.name === '%LIST') return e.args.map((a) => this.eval(a, frame));
    if (e.t === 'name') { const sym = frame.scope.lookup(e.u); if (sym?.kind === 'enum') return [...sym.consts.values()].map((c) => this.constant(frame, c)); }
    const c = this.place(e, frame);
    if (!c.items) this.fail('An array is needed', e.pos);
    return c.items.map((x) => this.read(x, e));
  }

  // ---------------------------------------------------------- built-in functions

  builtin(e, frame, minDec) {
    const a = e.args;
    const N = (i) => { const v = this.eval(a[i], frame, minDec); if (v?.k !== 'n') this.fail(`${e.name} needs a number`, a[i].pos); return v; };
    const I = (i, d) => (a[i] ? this.integer(a[i], frame) : d);
    const S = (i, d) => (a[i] ? this.string(a[i], frame) : d);
    const range = (ok, m) => { if (!ok) throw new RpgError(STATUS.RANGE, `${e.name}: ${m}`); };
    const constant = (x) => Number(frame.module.a.decls.constValue(x, frame.scope)?.num ?? this.fail(`${e.name} needs constant digits and decimals`, x.pos));
    const resDec = frame.module.a.resDecPos;
    switch (e.name) {
      case '%ABS': { const v = N(0); return { ...v, v: v.v < 0n ? -v.v : v.v }; }
      case '%DEC': case '%DECH': {
        const half = e.name === '%DECH';
        const to = a[1] && a[1].t !== 'special' ? { b: 'packed', d: constant(a[1]), s: a[2] ? constant(a[2]) : 0 } : null;
        const v = this.eval(a[0], frame, resDec && to ? to.s + (half ? 1 : 0) : minDec);
        if (v?.k === 'd') return D.num(BigInt(D.isoText(v.v).replaceAll('-', '')), 0, 8);
        const n = v?.k === 'n' ? v : typeof v === 'string' ? characterNumber(v) : this.fail(`${e.name} of a ${kind(v)}`, e.pos);
        return to ? D.store(n, to, half) : { ...n, int: false };
      }
      case '%INT': case '%INTH': case '%UNS': case '%UNSH': {
        const v = this.eval(a[0], frame, minDec);
        const n = v?.k === 'n' ? v : typeof v === 'string' ? characterNumber(v) : this.fail(`${e.name} of a ${kind(v)}`, e.pos);
        return D.store(n, { b: e.name.startsWith('%INT') ? 'int' : 'uns', d: 20 }, e.name.endsWith('H'));
      }
      case '%DIV': case '%REM': {
        const [x, y] = [N(0), N(1)];
        if (y.v === 0n) throw new RpgError(STATUS.DIVIDE, 'Divide by zero');
        return D.num(e.name === '%DIV' ? x.v / y.v : x.v % y.v, 0, 19, true);
      }
      case '%CHAR': {
        const v = this.eval(a[0], frame, minDec);
        if (v?.k === 'n') return D.text(v, { leadingZero: frame.module.a.decedit.startsWith('0') });
        if (v?.k === 'd') { const f = a[1]?.name ?? '*ISO'; if (f === '*ISO') return D.isoText(v.v); if (f === '*ISO0') return D.isoText(v.v).replaceAll('-', ''); return this.fail(`Date format ${f} is outside the interpreted subset`, e.pos); }
        return typeof v === 'boolean' ? (v ? '1' : '0') : v;
      }
      case '%LEN': { if (a.length === 1 && (a[0].t === 'name' || a[0].t === 'sub') && !(frame.scope.lookup(a[0].u)?.kind?.startsWith('pr'))) { const c = this.place(a[0], frame); if (c.type && isNumType(c.type)) return whole(c.type.d); } const v = this.eval(a[0], frame); return typeof v === 'string' ? whole(v.length) : v?.k === 'n' ? whole(v.d) : this.fail('%LEN of this operand', e.pos); }
      case '%SIZE': { const c = this.place(a[0], frame); return whole(byteSize(a[1] ? c.type : { ...c.type, dim: undefined })); }
      case '%ELEM': { const c = this.place(a[0], frame); return whole(c.items?.length ?? 1); }
      case '%SUBST': {
        const s = S(0);
        const from = I(1);
        const n = I(2, s.length - from + 1);
        range(from >= 1 && n >= 0 && from + n - 1 <= s.length, `start ${from} length ${n} is outside a value of ${s.length} characters`);
        return s.slice(from - 1, from - 1 + n);
      }
      case '%LEFT': case '%RIGHT': { const s = S(0); const n = I(1); range(n >= 0 && n <= s.length, `length ${n} is outside a value of ${s.length} characters`); return e.name === '%LEFT' ? s.slice(0, n) : s.slice(s.length - n); }
      case '%SCAN': { const [x, s, from, n] = [S(0), S(1), I(2, 1), I(3, null)]; const area = n === null ? s : s.slice(0, from - 1 + n); return whole(area.indexOf(x, from - 1) + 1); }
      case '%CHECK': case '%CHECKR': { const [set, s] = [S(0), S(1)]; if (e.name === '%CHECK') { for (let i = I(2, 1) - 1; i < s.length; i++) if (!set.includes(s[i])) return whole(i + 1); } else for (let i = I(2, s.length) - 1; i >= 0; i--) if (!set.includes(s[i])) return whole(i + 1); return whole(0); }
      case '%TRIM': case '%TRIML': case '%TRIMR': { let s = S(0); const set = S(1, ' '); if (e.name !== '%TRIMR') while (s && set.includes(s[0])) s = s.slice(1); if (e.name !== '%TRIML') while (s && set.includes(s[s.length - 1])) s = s.slice(0, -1); return s; }
      case '%UPPER': return S(0).toUpperCase();
      case '%LOWER': return S(0).toLowerCase();
      case '%XLATE': { const [from, to, s] = [S(0), S(1), S(2)]; const at = I(3, 1) - 1; return [...s].map((c, i) => { const k = i < at ? -1 : from.indexOf(c); return k >= 0 && k < to.length ? to[k] : c; }).join(''); }
      case '%REPLACE': { const [x, s, from] = [S(0), S(1), I(2, 1)]; const n = I(3, x.length); return s.slice(0, from - 1) + x + s.slice(from - 1 + n); }
      case '%MAX': case '%MIN': return a.map((x) => this.eval(x, frame, minDec)).reduce((x, y) => ((this.order(x, y, e) < 0) === (e.name === '%MAX') ? y : x));
      case '%XFOOT': return this.list(a[0], frame).reduce((x, y) => D.arithmetic('+', x, y));
      case '%LOOKUP': {
        const x = this.eval(a[0], frame);
        const c = this.place(a[1], frame);
        const from = I(2, 1);
        const n = I(3, c.items.length - from + 1);
        if (from < 1 || from > c.items.length || n < 0 || from + n - 1 > c.items.length) throw new RpgError(STATUS.INDEX, `%LOOKUP from ${from} for ${n} elements is outside 1 to ${c.items.length}`);
        for (let i = from; i < from + n; i++) if (this.order(x, this.read(c.items[i - 1], a[1]), e) === 0) return whole(i);
        return whole(0);
      }
      case '%DAYS': case '%MONTHS': case '%YEARS': return { k: 'u', unit: `*${e.name.slice(1)}`, n: I(0) };
      case '%DIFF': {
        const [x, y] = [this.eval(a[0], frame), this.eval(a[1], frame)];
        const unit = { '*D': '*DAYS', '*M': '*MONTHS', '*Y': '*YEARS' }[a[2].name] ?? a[2].name;
        if (x?.k !== 'd' || y?.k !== 'd' || !['*DAYS', '*MONTHS', '*YEARS'].includes(unit)) this.fail('%DIFF is interpreted for dates in days, months or years', e.pos);
        return D.num(BigInt(D.difference(x.v, y.v, unit)), 0, 19, true);
      }
      case '%SUBDT': {
        const x = this.eval(a[0], frame);
        const part = { '*D': 'd', '*DAYS': 'd', '*M': 'm', '*MONTHS': 'm', '*Y': 'y', '*YEARS': 'y' }[a[1].name];
        if (x?.k !== 'd' || !part) this.fail('%SUBDT is interpreted for the year, month or day of a date', e.pos);
        return whole(D.fromDays(x.v)[part]);
      }
      case '%DATE': { if (!a.length) this.fail('%DATE() reads the clock', e.pos); const v = this.eval(a[0], frame); if (v?.k === 'd') return v; const f = a[1]?.name ?? '*ISO'; if (typeof v === 'string' && f === '*ISO') return date(D.parseIso(v)); if (f === '*ISO' && v?.k === 'n') { const t = v.v.toString().padStart(8, '0'); return date(D.parseIso(`${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}`)); } return this.fail(`%DATE with ${f}`, e.pos); }
      case '%STATUS': return whole(this.status);
      case '%PARMS': return whole(frame.parmCount);
      case '%PARMNUM': { const sym = frame.scope.lookup(a[0].u); return whole((frame.proc?.sig?.parms ?? []).findIndex((p) => p.name?.toUpperCase() === sym?.u) + 1); }
      default: return this.fail(`${e.name} is outside the interpreted subset`, e.pos);
    }
  }

  // ---------------------------------------------------------- calls

  call(e, sym, frame) {
    const target = sym.kind === 'pr' ? sym : sym.proc ? null : sym;
    if (sym.kind === 'proc') return this.invoke(frame.module, sym.proc, this.arguments(e, sym.sig, frame), frame);
    const sig = target.sig ?? frame.module.a.sigOf(target);
    const args = this.arguments(e, sig, frame);
    if (sig.isPgm) {
      const name = String(sig.external).toUpperCase().split('/').pop();
      const f = this.hooks.programs?.[name];
      if (!f) this.fail(`Program ${name} is outside the interpreted subset`, e.pos);
      return f(args, this, frame);
    }
    const x = this.exports.get(sig.external);
    if (!x) this.fail(`Procedure ${sym.name} has no interpreted module`, e.pos);
    return this.invoke(x.module, x.proc, args, frame);
  }

  arguments(e, sig, frame) {
    return (e.args ?? []).map((a, i) => {
      const p = sig.parms[i];
      if (!p) this.fail(`Too many parameters for ${e.name}`, a.pos);
      if (a.t === 'special' && a.name === '*OMIT') return null;
      if (p.pass === 'ref') return this.place(a, frame);
      const minDec = frame.module.a.resDecPos && isNumType(p.type) ? p.type.s ?? 0 : 0;
      // A CONST parameter of the same type is the caller's own storage.
      const direct = p.pass === 'const' && (a.t === 'name' || a.t === 'sub') && !['proc', 'pr', 'const'].includes(frame.scope.lookup(a.u)?.kind) ? this.place(a, frame) : null;
      if (direct && (direct.items || direct.subs)) return direct;
      if (direct?.type && direct.type.b === p.type.b && direct.type.len === p.type.len && direct.type.d === p.type.d && direct.type.s === p.type.s) { this.read(direct, a); return direct; }
      const v = this.eval(a, frame, minDec);
      if (v?.items || v?.subs) { if (p.pass === 'const') return v; const c = this.cell(p.type); this.copy(v, c); return c; }
      return { type: p.type, v: this.convert(v, p.type) };
    });
  }

  invoke(module, proc, args, caller) {
    if (this.stack.length >= MAX_DEPTH) this.fail(`More than ${MAX_DEPTH} nested calls`, proc.pos);
    const frame = { module, proc, scope: proc.scope, vars: new Map(), depth: this.stack.length + 1, parmCount: args.length };
    proc.sig.parms.forEach((p, i) => { if (args[i]) { const sym = proc.scope.map.get(p.name?.toUpperCase()); if (sym) frame.vars.set(sym, args[i]); } });
    this.stack.push(frame);
    let failed = null;
    try {
      this.run(proc.stmts, frame);
    } catch (x) {
      failed = x;
    }
    if (proc.onExit && !(failed instanceof NotInterpreted)) this.run(proc.onExit.stmts, frame);
    this.stack.pop();
    if (failed) {
      if (failed instanceof RpgError && caller && failed.target === undefined && !failed.percolated) { failed.percolated = failed.status; failed.status = STATUS.CALL; }
      throw failed;
    }
    if (proc.sig.ret && frame.result === undefined) this.fail(`${proc.name} ended without RETURN`, proc.endPos ?? proc.pos);
    return frame.result;
  }

  /** Calls an exported procedure from outside. Arguments are plain values or cells. */
  callExport(name, args) {
    const x = this.exports.get(name.toUpperCase());
    if (!x) this.fail(`Procedure ${name} is not exported by an interpreted module`);
    const { parms } = x.proc.sig;
    return this.invoke(x.module, x.proc, args.map((a, i) => (a?.type ? a : { type: parms[i].type, v: this.convert(a, parms[i].type) })), null);
  }

  /** Storage for one parameter of an exported procedure, to be filled by the caller. */
  parameterCell(name, index, options) {
    return this.cell(this.exports.get(name.toUpperCase()).proc.sig.parms[index].type, options);
  }

  /** Runs the MAIN procedure or the calculations of a program module. */
  runProgram(analysis, args = []) {
    const m = this.modules.find((x) => x.a === analysis.analyzer);
    const main = m.a.mod.procs.find((p) => m.a.isMain(p));
    if (main) return this.invoke(m, main, args, null);
    const frame = { module: m, proc: null, scope: m.a.global, vars: new Map(), depth: 1, parmCount: args.length };
    this.stack.push(frame);
    try { return this.run(m.a.mod.stmts, frame); } finally { this.stack.pop(); }
  }

  // ---------------------------------------------------------- statements

  /** @returns {symbol|{ret: true}|undefined} how control left the list */
  run(stmts, frame) {
    for (const s of stmts) {
      if (++this.steps > MAX_STEPS) this.fail('Statement limit reached; the program may loop', s.pos);
      const r = this.step(s, frame);
      if (r) return r;
    }
    return undefined;
  }

  step(s, frame) {
    switch (s.t) {
      case 'assign': this.assign(s, frame); return undefined;
      case 'call': this.eval(s.e, frame); return undefined;
      case 'if':
        for (const b of s.branches) if (this.test(b.cond, frame)) return this.run(b.body, frame);
        return s.otherwise ? this.run(s.otherwise, frame) : undefined;
      case 'select': {
        const x = s.subject ? this.eval(s.subject, frame) : null;
        for (const w of s.whens) {
          const hit = w.kind === 'WHEN' ? this.test(w.cond, frame) : w.kind === 'WHEN-IS' ? this.order(x, this.eval(w.cond, frame), w.cond) === 0 : this.memberOf(x, w.cond, frame);
          if (hit) return this.run(w.body, frame);
        }
        return s.other ? this.run(s.other, frame) : undefined;
      }
      case 'dow': while (this.test(s.cond, frame)) { const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; this.tick(s); } return undefined;
      case 'dou': do { const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; this.tick(s); } while (!this.test(s.cond, frame)); return undefined;
      case 'for': return this.loop(s, frame);
      case 'foreach': {
        const item = this.place(s.item, frame);
        for (const v of this.list(s.list, frame)) { if (item.subs) this.copy(v, item); else item.v = this.convert(v, item.type); const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; }
        return undefined;
      }
      case 'monitor': return this.monitor(s, frame);
      case 'begsr': return undefined;
      case 'exsr': { const r = this.run(frame.scope.subroutines.get(s.name.toUpperCase()).stmt.body, frame); return r === LEAVESR ? undefined : r; }
      case 'leave': return LEAVE;
      case 'iter': return ITER;
      case 'leavesr': return LEAVESR;
      case 'return': this.returnValue(s, frame); return { ret: true };
      case 'evalcorr': { const [to, from] = [this.place(s.target, frame), this.place(s.e, frame)]; for (const [k, x] of from.subs) { const y = to.subs.get(k); if (y && !y.items && !y.subs && !x.items && !x.subs && kindOf(x.type) === kindOf(y.type)) y.v = this.convert(this.read(x), y.type); } return undefined; }
      case 'op': this.operation(s, frame); return undefined;
      default: return this.fail(`${s.t.toUpperCase()} is outside the interpreted subset`, s.pos);
    }
  }

  tick(s) { if (++this.steps > MAX_STEPS) this.fail('Statement limit reached; the program may loop', s.pos); }

  memberOf(x, e, frame) {
    if (e.t === 'bif' && e.name === '%RANGE') return this.order(x, this.eval(e.args[0], frame), e) >= 0 && this.order(x, this.eval(e.args[1], frame), e) <= 0;
    return this.list(e, frame).some((y) => this.order(x, y, e) === 0);
  }

  /** The index is stored after every increment, so its type must hold one step more than the limit. */
  loop(s, frame) {
    const c = this.place(s.index, frame);
    c.v = this.convert(this.eval(s.from, frame), c.type);
    for (;;) {
      if (s.to) { const o = D.compare(c.v, this.eval(s.to, frame)); if (s.down ? o < 0 : o > 0) return undefined; }
      const r = this.run(s.body, frame);
      if (r === LEAVE) return undefined;
      if (r && r !== ITER) return r;
      const by = s.by ? this.eval(s.by, frame) : D.literal('1');
      c.v = this.convert(D.arithmetic(s.down ? '-' : '+', c.v, by), c.type);
      this.tick(s);
    }
  }

  monitor(s, frame) {
    try {
      return this.run(s.body, frame);
    } catch (x) {
      if (!(x instanceof RpgError)) throw x;
      // An escape message sent past this procedure ends it; its handlers do not see the message.
      if (x.target !== undefined && x.target < frame.depth) throw x;
      while (this.stack.length > frame.depth) this.stack.pop();
      if (x.target !== undefined) x.status = 9999;
      for (const h of s.handlers) {
        if (!handles(h, x.status, (e) => this.integer(e, frame))) continue;
        this.status = x.status;
        return this.run(h.body, frame);
      }
      throw x;
    }
  }

  returnValue(s, frame) {
    if (!s.e) { frame.result = frame.result ?? undefined; return; }
    const t = frame.proc?.sig?.ret;
    if (!t) this.fail('RETURN with a value outside a function', s.pos);
    const half = s.ext.includes('H');
    const v = this.eval(s.e, frame, this.floor(s, frame, t, half));
    if (v?.subs || v?.items) { const c = this.cell(t); this.copy(v, c); frame.result = c; } else frame.result = this.convert(v, t, half);
  }

  floor(s, frame, t, half) {
    const on = s.ext.includes('R') || (frame.module.a.resDecPos && !s.ext.includes('M'));
    return on && t && ['packed', 'zoned', 'bindec'].includes(t.b) ? Math.min((t.s ?? 0) + (half ? 1 : 0), 63) : 0;
  }

  assign(s, frame) {
    const half = s.ext.includes('H');
    if (s.target.t === 'special') { if (s.target.name === '*INLR') { frame.module.lr = this.test(s.e, frame); return; } this.fail(`${s.target.name} is outside the interpreted subset`, s.pos); }
    if (s.target.t === 'bif') { this.assignPart(s, frame); return; }
    if (s.right) this.fail('EVALR is outside the interpreted subset', s.pos);
    const c = this.place(s.target, frame);
    const min = this.floor(s, frame, c.type, half);
    let v;
    if (s.op === '=') v = this.eval(s.e, frame, min);
    else {
      const op = s.op.slice(0, -1);
      const r = this.eval(s.e, frame, min);
      const l = this.read(c, s.target);
      if (op === '+' && typeof l === 'string') v = l + r;
      else if (l?.k === 'd' && r?.k === 'u') v = date(D.addDuration(l.v, r.unit, op === '-' ? -r.n : r.n));
      else v = D.arithmetic(op, l, r, min);
    }
    if (v?.items || v?.subs) { this.copy(v, c); return; }
    if (c.subs) this.fail('A scalar assigned to a data structure is outside the interpreted subset', s.pos);
    this.assignAll(c, v, half);
  }

  assignPart(s, frame) {
    const [target, from, len] = s.target.args;
    if (s.target.name !== '%SUBST') this.fail(`Assignment to ${s.target.name} is outside the interpreted subset`, s.pos);
    const c = this.place(target, frame);
    const at = this.integer(from, frame);
    const n = len ? this.integer(len, frame) : c.v.length - at + 1;
    if (at < 1 || n < 0 || at + n - 1 > c.v.length) throw new RpgError(STATUS.RANGE, `%SUBST: start ${at} length ${n} is outside a value of ${c.v.length} characters`);
    c.v = c.v.slice(0, at - 1) + String(this.eval(s.e, frame)).slice(0, n).padEnd(n) + c.v.slice(at - 1 + n);
  }

  operation(s, frame) {
    const target = s.args.find((a) => a.t === 'name');
    const sym = target ? frame.scope.lookup(target.u) : null;
    if (s.op === 'CLEAR') { this.clear(this.place(s.args[s.args.length - 1], frame)); return; }
    if (sym?.kind === 'file' && sym.device === 'printer') {
      const { files } = frame.module;
      if (s.op === 'OPEN') { files.set(sym, true); return; }
      if (s.op === 'CLOSE') { files.set(sym, false); return; }
      if (s.op === 'WRITE') {
        if (!files.get(sym) && sym.decl.kws.some((k) => k.name === 'USROPN')) throw new RpgError(1211, `File ${sym.name} is not open`);
        this.hooks.print?.(sym.name, this.bytes(this.place(s.args[1], frame), s.pos).padEnd(sym.recordLen).slice(0, sym.recordLen));
        return;
      }
    }
    this.fail(`${s.op} is outside the interpreted subset`, s.pos);
  }

  /** Character image of a structure that holds only fixed-length character fields. */
  bytes(c, pos) {
    if (!c.subs) return typeof c.v === 'string' ? c.v : this.fail('A character value is needed', pos);
    let out = ' '.repeat(c.type.ds.size);
    for (const [u, x] of c.subs) {
      if (x.type.b !== 'char' || x.items) this.fail(`Subfield ${u} is not fixed-length character data`, pos);
      const at = c.type.ds.subs.get(u).offset ?? 0;
      out = out.slice(0, at) + x.v + out.slice(at + x.v.length);
    }
    return out;
  }
}

const relation = (op, o) => ({ '=': o === 0, '<>': o !== 0, '<': o < 0, '>': o > 0, '<=': o <= 0, '>=': o >= 0 })[op];

function kind(v) {
  if (typeof v === 'string') return 'character value';
  if (typeof v === 'boolean') return 'indicator';
  return { n: 'number', d: 'date', u: 'duration', f: 'figurative constant' }[v?.k] ?? 'structure or array';
}

const kindOf = (t) => (isNumType(t) ? 'num' : t.b === 'varchar' ? 'char' : t.b);

function characterNumber(v) {
  const t = v.replaceAll(' ', '');
  if (!/^[+-]?(\d+[.,]?\d*|[.,]\d+)[+-]?$/.test(t)) throw new RpgError(STATUS.CHARNUM, `'${v}' is not a number`);
  const minus = t.startsWith('-') || t.endsWith('-');
  return D.literal(`${minus ? '-' : ''}${t.replace(/[+-]/g, '')}`);
}

function handles(h, status, value) {
  if (!h.codes.length) return true;
  return h.codes.some((c) => {
    if (c.t === 'special') return c.name === '*ALL' || (c.name === '*PROGRAM' && (status < 1000 || status === 9999)) || (c.name === '*FILE' && status >= 1000 && status < 9999);
    return value(c) === status;
  });
}
