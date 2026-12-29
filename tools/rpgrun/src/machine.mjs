import * as D from '../../rpgcheck/src/rpg/decimal.mjs';
import { nameText } from '../../rpgcheck/src/rpg/symbols.mjs';
import { sameType } from '../../rpgcheck/src/rpg/types.mjs';
import { builtin, setBuiltin } from './builtins.mjs';
import { allocate, asText, blank, ccsidOf, clear, copy, date, dayOf, elementOf, figure, fromDay, isNumType, isText, kindOf, load, NotInterpreted, parseTimestamp, Ref, save, sizeOf, timestamp } from './memory.mjs';
import { BLANK, compare, concat, convert, decode, encode, Text } from './text.mjs';

const { RpgError, STATUS } = D;
const LEAVE = Symbol('leave');
const ITER = Symbol('iter');
const LEAVESR = Symbol('leavesr');
const MAX_STEPS = 200_000_000;
const MAX_DEPTH = 400;

/** Status of a message that a program sent with *ESCAPE, and of a parameter that was not passed. */
const ESCAPE_STATUS = 9999;
const PARAMETER_STATUS = 222;

const FIGURATIVE = { '*ZERO': '*ZEROS', '*BLANK': '*BLANKS' };
const SQLCA = { SQLCODE: 'code', SQLCOD: 'code', SQLSTATE: 'state', SQLSTT: 'state', SQLERRD: 'errd' };
/** Operation extenders with an effect here. Any other one stops the run. */
const EXTENDERS = { assign: 'HMR', return: 'HMR', call: 'E', IN: 'E', SORTA: 'AD', TEST: 'DE' };
const relation = (op, o) => ({ '=': o === 0, '<>': o !== 0, '<': o < 0, '>': o > 0, '<=': o <= 0, '>=': o >= 0 })[op];
const keyword = (decl, name) => decl?.kws?.find((k) => k.name === name);
const isPlace = (e) => e.t === 'name' || e.t === 'sub';

const MICROSECONDS = { '*HOURS': 3_600_000_000n, '*MINUTES': 60_000_000n, '*SECONDS': 1_000_000n, '*MSECONDS': 1n };

/**
 * Runs analysed RPG modules on byte storage. One machine stands for one activation group: its global
 * and STATIC storage, its open cursors and its transaction last from call to call.
 *
 * What lies outside the modules comes from the host: programs, C functions, data areas and SQL.
 */
export class Machine {
  /**
   * @param {any[]} modules analyses of rpgcheck's Project
   * @param {{programs?: Record<string, Function>, procedures?: Record<string, Function>, dataArea?: (name: string) => string|null, sql?: any, job?: Record<string, string>}} [host]
   */
  constructor(modules, host = {}) {
    this.host = host;
    this.status = 0;
    this.error = false;
    this.steps = 0;
    this.stack = [];
    this.exports = new Map();
    this.modules = modules.map((x) => ({
      a: x.analyzer, file: x.file, name: x.name, env: x.env, exports: x.exports, globals: new Map(), statics: new Map(), cursors: new Map(),
      sqlca: { code: allocate({ b: 'int', d: 10 }), state: allocate({ b: 'char', len: 5 }), errd: allocate({ b: 'int', d: 10, dim: 6 }), rows: null },
    }));
    for (const m of this.modules) {
      save(m.sqlca.state, encode('00000'));
      for (const e of m.exports) this.exports.set(e.external, { module: m, proc: e.proc });
    }
    this.sql = host.sql?.(this) ?? null;
  }

  fail(message, pos) { throw new NotInterpreted(message, pos ?? this.current?.pos); }

  // ---------------------------------------------------------- storage

  /** Storage of a declared item with its initial value. */
  define(sym, frame) {
    const type = sym.type ?? frame.module.a.decls.typeOf(sym);
    if (!type) this.fail(`The type of ${sym.name} is not known`, sym.pos);
    const r = allocate(type);
    const { decl } = sym;
    if (keyword(decl, 'BASED')) this.fail(`Storage of the based variable ${sym.name}`, sym.pos);
    if (keyword(decl, 'PSDS')) return this.programStatus(r, decl, frame);
    if (decl?.image) { decl.image.copy(r.m); return r; }
    if (decl?.t === 'ds') this.initialise(r, decl, sym.scope ?? frame.scope, frame);
    else {
      clear(r);
      const inz = keyword(decl, 'INZ')?.args?.[0];
      if (inz) this.assignAll(r, this.eval(inz, { ...frame, scope: sym.scope ?? frame.scope }));
    }
    if (decl) decl.image = Buffer.from(r.m);
    return r;
  }

  /**
   * Initial content of a data structure. Without INZ it holds blanks, except for subfields with an INZ of
   * their own. LIKEDS takes over no initial values unless INZ(*LIKEDS) asks for them.
   */
  initialise(r, decl, scope, frame) {
    if (r.t.dim) {
      const first = r.element(1);
      this.initialise(first, decl, scope, frame);
      for (let i = 2; i <= r.t.dim; i++) copy(first, r.element(i));
      return;
    }
    const inz = keyword(decl, 'INZ');
    const like = keyword(decl, 'LIKEDS')?.args?.[0];
    const from = inz?.args?.[0];
    if (from && from.name !== '*LIKEDS') this.fail(`INZ of the structure ${decl.name}`, inz.pos);
    if (from) {
      const parent = scope.lookup(like?.u);
      if (like?.t !== 'name' || parent?.decl?.t !== 'ds') this.fail('INZ(*LIKEDS) of this structure', inz.pos);
      this.initialise(r, parent.decl, parent.scope, frame);
      return;
    }
    if (inz) clear(r); else blank(r);
    for (const s of decl.subs ?? []) {
      const own = keyword(s, 'INZ');
      if (!own || !s.name) continue;
      const sub = r.sub(s.name.toUpperCase());
      if (s.t === 'ds' || own.args?.[0]?.name === '*LIKEDS') this.initialise(sub, { ...s, name: s.name }, scope, frame);
      else if (own.args?.[0]) this.assignAll(sub, this.eval(own.args[0], { ...frame, scope })); else clear(sub);
    }
  }

  /** Program status data structure, ILE RPG Reference, "Program Status Data Structure". */
  programStatus(r, decl, frame) {
    if (decl.subs.some((s) => s.reserved)) this.fail('A program status structure with predefined subfields', decl.pos);
    const image = Buffer.alloc(429, 0x40);
    const put = (at, text, len) => encode(String(text ?? '').padEnd(len).slice(0, len)).b.copy(image, at - 1);
    const job = this.host.job ?? {};
    put(1, frame.module.name, 10);
    put(11, '00000', 5);
    put(81, job.library, 10);
    put(244, job.name, 10);
    put(254, job.user, 10);
    put(264, job.number, 6);
    put(358, job.user, 10);
    image.copy(r.m, 0, 0, r.m.length);
    return r;
  }

  assignAll(r, v, half = false) {
    if (r.t.dim) { for (let i = 1; i <= r.t.dim; i++) this.assignAll(r.element(i), v, half); return; }
    if (r.t.b === 'ds') { this.assignStructure(r, v); return; }
    save(r, v, half);
  }

  /** A structure takes part in assignments as character data of its size. */
  assignStructure(r, v) {
    if (v?.k === 'f' && v.name === '*BLANKS') { blank(r); return; }
    const s = asText(v);
    if (!(s instanceof Text)) this.fail(`A ${kindOf(v)} assigned to a data structure`);
    const b = r.bytes();
    s.b.copy(b, 0, 0, Math.min(s.length, b.length));
    if (s.length < b.length) b.fill(0x40, s.length);
  }

  /** Storage behind a declared name. */
  storage(sym, frame) {
    if (frame.vars.has(sym)) return frame.vars.get(sym) ?? this.missing(sym);
    if (sym.parm) this.missing(sym);
    const based = keyword(sym.decl, 'BASED');
    if (based) {
      const p = this.eval(based.args[0], frame);
      if (!p?.ref) throw new RpgError(222, `Pointer of ${sym.name} is not set`);
      return new Ref(p.ref.m, p.ref.at, sym.type, p.ref.end);
    }
    const { module } = frame;
    const place = sym.scope === module.a.global ? module.globals : keyword(sym.decl, 'STATIC') ? module.statics : frame.vars;
    let r = place.get(sym);
    if (!r) { r = this.define(sym, frame); place.set(sym, r); }
    return r;
  }

  missing(sym) { throw new RpgError(PARAMETER_STATUS, `Parameter ${sym.name} was not passed`); }

  variable(e, frame) {
    const ca = SQLCA[e.u];
    if (ca && frame.module.env?.sql) {
      if (ca === 'errd') this.rowCount(e, frame);
      return frame.module.sqlca[ca];
    }
    const sym = frame.scope.lookup(e.u);
    if (!sym) this.fail(`${e.name} is not defined`, e.pos);
    if (sym.subOf) return this.storage(sym.subOf, frame).sub(e.u);
    if (sym.kind !== 'var') this.fail(`${sym.kind} ${sym.name} as a variable`, e.pos);
    return this.storage(sym, frame);
  }

  /** SQLERRD(3) is the number of changed rows. The other elements and other statements are not modelled. */
  rowCount(e, frame) {
    const { rows } = frame.module.sqlca;
    if (rows === null || !e.args || this.integer(e.args[0], frame) !== 3) this.fail('SQLERRD other than element 3 after INSERT, UPDATE or DELETE', e.pos);
  }

  /** The place an expression names. */
  place(e, frame) {
    if (e.t === 'paren') return this.place(e.e, frame);
    let r;
    if (e.t === 'name') r = this.variable(e, frame);
    else if (e.t === 'sub') {
      const base = this.place(e.base, frame);
      if (base.t.dim) this.fail(`${nameText(e.base)} without an index`, e.pos);
      r = base.sub(e.u) ?? this.fail(`${nameText(e)} is not a subfield`, e.pos);
    } else this.fail(`${e.t} is not a variable`, e.pos);
    if (!e.args || e.args[0]?.t === 'star') return r;
    if (!r.t.dim) this.fail(`${nameText(e)} is not an array`, e.pos);
    const i = this.integer(e.args[0], frame);
    if (i < 1 || i > r.t.dim) throw new RpgError(STATUS.INDEX, `Index ${i} of ${nameText(e)} is outside 1 to ${r.t.dim}`);
    return r.element(i);
  }

  /** Whether the expression names storage, and not a procedure, a constant or an enumeration. */
  names(e, frame) {
    if (e.t === 'sub') return e.base.t !== 'name' || frame.scope.lookup(e.base.u)?.kind !== 'enum';
    return e.t === 'name' && ((SQLCA[e.u] && !!frame.module.env?.sql) || frame.scope.lookup(e.u)?.kind === 'var');
  }

  // ---------------------------------------------------------- expressions

  number(e, frame, minDec = 0) {
    const v = this.eval(e, frame, minDec);
    return v?.k === 'n' ? v : this.fail(`A ${kindOf(v)} where a number is needed`, e.pos);
  }

  integer(e, frame) { const v = this.number(e, frame); return Number(D.rescale(v.v, v.s, 0)); }

  /** @returns {Text} */
  text(e, frame) {
    const v = this.eval(e, frame);
    if (v instanceof Ref && v.t.b === 'ds' && !v.t.dim) return new Text(v.bytes(), 'job');
    const s = asText(v);
    return s instanceof Text ? s : this.fail(`A ${kindOf(v)} where character data is needed`, e.pos);
  }

  test(e, frame) {
    const v = this.eval(e, frame);
    if (typeof v === 'boolean') return v;
    if (v?.k === 'f' && (v.name === '*ON' || v.name === '*OFF')) return v.name === '*ON';
    return this.fail(`A ${kindOf(v)} as a condition`, e.pos);
  }

  /** @param {number} minDec decimals that *RESDECPOS or extender R protects */
  eval(e, frame, minDec = 0) {
    switch (e.t) {
      case 'num': return (e.value ??= D.literal(e.v));
      case 'str': return (e.value ??= encode(e.v));
      case 'typed':
        if (e.kind === 'D') return (e.value ??= date(D.parseIso(e.v)));
        if (e.kind === 'Z') return (e.value ??= parseTimestamp(e.v));
        return this.fail(`Literal type ${e.kind}`, e.pos);
      case 'paren': return this.eval(e.e, frame, minDec);
      case 'special': return this.special(e, frame);
      case 'un': {
        if (e.op === 'NOT') return !this.test(e.e, frame);
        const v = this.number(e.e, frame, minDec);
        return e.op === '-' ? { ...v, v: -v.v } : v;
      }
      case 'bin': return this.binary(e, frame, minDec);
      case 'bif': return builtin(this, e, frame, minDec);
      case 'name': {
        const sym = frame.scope.lookup(e.u);
        if (sym?.kind === 'proc' || sym?.kind === 'pr') return this.call(e, sym, frame);
        if (sym?.kind === 'const') return this.eval(sym.decl.value, { ...frame, scope: sym.scope });
        return load(this.place(e, frame));
      }
      case 'sub': {
        const base = e.base.t === 'name' ? frame.scope.lookup(e.base.u) : null;
        if (base?.kind === 'enum') { const c = base.consts.get(e.u); return this.eval(c.decl.value, { ...frame, scope: c.scope }); }
        return load(this.place(e, frame));
      }
      default: return this.fail(`Expression ${e.t}`, e.pos);
    }
  }

  special(e, frame) {
    if (e.name === '*INLR') return !!frame.module.lr;
    if (e.name === '*ON') return true;
    if (e.name === '*OFF') return false;
    return { k: 'f', name: FIGURATIVE[e.name] ?? e.name, text: e.text };
  }

  binary(e, frame, minDec) {
    if (e.op === 'AND') return this.test(e.l, frame) && this.test(e.r, frame);
    if (e.op === 'OR') return this.test(e.l, frame) || this.test(e.r, frame);
    if (e.op === 'IN') return this.member(this.eval(e.l, frame), e.r, frame);
    const l = this.eval(e.l, frame, minDec);
    const r = this.eval(e.r, frame, minDec);
    if (['=', '<>', '<', '>', '<=', '>='].includes(e.op)) return relation(e.op, this.order(l, r, e));
    return this.combine(e.op, l, r, minDec, e);
  }

  /** The operators + - * / on values that are already there. */
  combine(op, l, r, minDec, e) {
    if (l?.k === 'n' && r?.k === 'n') return op === '**' ? this.fail('** as a floating point operation', e.pos) : D.arithmetic(op, l, r, minDec);
    if (op === '+') {
      const [a, b] = [asText(l), asText(r)];
      if (a instanceof Text && b instanceof Text) return concat(a, b);
      if (l?.k === 'u' && r?.k !== 'u') return this.shift(r, l, 1, e);
    }
    if (r?.k === 'u' && (op === '+' || op === '-')) return this.shift(l, r, op === '-' ? -1 : 1, e);
    return this.fail(`${op} of a ${kindOf(l)} and a ${kindOf(r)}`, e.pos);
  }

  /** Adds a duration to a date or timestamp. */
  shift(v, { unit, n }, sign, e) {
    const calendar = ['*DAYS', '*MONTHS', '*YEARS'].includes(unit);
    if (v?.k === 'd' && calendar) return date(D.addDuration(v.v, unit, sign * n));
    if (v?.k === 'z' && calendar) { const day = dayOf(v.v); return timestamp(v.v - fromDay(day) + fromDay(D.addDuration(day, unit, sign * n))); }
    if (v?.k === 'z' && MICROSECONDS[unit]) return timestamp(v.v + BigInt(sign * n) * MICROSECONDS[unit]);
    return this.fail(`${unit} added to a ${kindOf(v)}`, e.pos);
  }

  /** Below 0, 0 or above 0. */
  order(l, r, e) {
    if (l?.k === 'f' && r?.k !== 'f') return -this.order(r, l, e);
    if (l instanceof Ref && l.t.b === 'ds' && !l.t.dim) l = new Text(l.bytes(), 'job');
    if (r instanceof Ref && r.t.b === 'ds' && !r.t.dim) r = new Text(r.bytes(), 'job');
    if (r?.k === 'f') r = this.likeOther(r, l);
    if (l?.k === 'n' && r?.k === 'n') return D.compare(l, r);
    if ((l?.k === 'd' && r?.k === 'd') || (l?.k === 'z' && r?.k === 'z')) return l.v < r.v ? -1 : l.v > r.v ? 1 : 0;
    if (l?.k === 'z' && r?.k === 'd') return this.order(date(dayOf(l.v)), r, e);
    if (l?.k === 'd' && r?.k === 'z') return -this.order(r, l, e);
    if (l?.k === 'p' && r?.k === 'p') return (l.ref?.m === r.ref?.m && l.ref?.at === r.ref?.at) ? 0 : 1;
    const [a, b] = [asText(l), asText(r)];
    if (a instanceof Text && b instanceof Text) return compare(a, b);
    return this.fail(`Comparison of a ${kindOf(l)} with a ${kindOf(r)}`, e.pos);
  }

  /** A figurative constant takes the type and length of the other operand. */
  likeOther(f, v) {
    const t = asText(v);
    if (t instanceof Text) return figure(f, { b: 'char', len: Math.max(t.length, 1), ccsid: t.cs === 'utf8' ? 1208 : undefined });
    if (v?.k === 'n') return figure(f, { b: 'packed', d: v.d, s: v.s });
    return figure(f, { b: { d: 'date', z: 'timestamp', p: 'ptr' }[v?.k] ?? this.fail(`Comparison of a ${kindOf(v)} with ${f.name}`) });
  }

  member(x, e, frame) {
    if (e.t === 'bif' && e.name === '%RANGE') return this.order(x, this.eval(e.args[0], frame), e) >= 0 && this.order(x, this.eval(e.args[1], frame), e) <= 0;
    return this.list(e, frame).some((y) => this.order(x, y, e) === 0);
  }

  /** Values of %LIST, %SPLIT, an enumeration or an array. */
  list(e, frame) {
    if (e.t === 'bif' && e.name === '%LIST') return e.args.map((a) => this.eval(a, frame));
    if (e.t === 'bif' && e.name === '%SPLIT') return this.split(e, frame);
    const sym = e.t === 'name' ? frame.scope.lookup(e.u) : null;
    if (sym?.kind === 'enum') return [...sym.consts.values()].map((c) => this.eval(c.decl.value, { ...frame, scope: c.scope }));
    const r = this.array(e, frame);
    return Array.from({ length: r.t.dim }, (_, i) => load(r.element(i + 1)));
  }

  /** Substrings between separators. Separators at the ends and next to each other count only with *ALLSEP. */
  split(e, frame) {
    const [string, separators, all] = e.args;
    if (separators?.t === 'special' || e.args.length > 3 || (all && all.name !== '*ALLSEP')) this.fail('This form of %SPLIT', e.pos);
    const s = this.text(string, frame);
    const set = separators ? convert(this.text(separators, frame), s.cs).b : Buffer.from([BLANK[s.cs] ?? this.fail(`%SPLIT of ${s.cs} data`, e.pos)]);
    // Every byte is compared alone, so a separator of several bytes would cut other characters.
    if (s.cs === 'utf8' && set.some((x) => x > 0x7f)) this.fail('%SPLIT at a separator of several bytes', e.pos);
    if (!s.length) return [];
    const parts = [];
    let from = 0;
    for (let i = 0; i <= s.length; i++) if (i === s.length || set.includes(s.b[i])) { parts.push(new Text(Buffer.from(s.b.subarray(from, i)), s.cs)); from = i + 1; }
    return all || !set.length ? parts : parts.filter((x) => x.length);
  }

  /** An array or a part of it by %SUBARR. */
  array(e, frame) {
    if (e.t === 'bif' && e.name === '%SUBARR') {
      const r = this.place(e.args[0], frame);
      const from = this.integer(e.args[1], frame);
      const n = e.args[2] ? this.integer(e.args[2], frame) : r.t.dim - from + 1;
      if (from < 1 || n < 0 || from + n - 1 > r.t.dim) throw new RpgError(STATUS.INDEX, `%SUBARR from ${from} for ${n} elements is outside 1 to ${r.t.dim}`);
      if (n === 0) this.fail('%SUBARR without elements', e.pos);
      const one = elementOf(r.t);
      return new Ref(r.m, r.at + (from - 1) * sizeOf(one), { ...one, dim: n, element: one, bytes: undefined, image: undefined }, r.end);
    }
    const r = this.place(e, frame);
    return r.t.dim ? r : this.fail(`${nameText(e)} is not an array`, e.pos);
  }

  // ---------------------------------------------------------- calls

  call(e, sym, frame) {
    if (sym.kind === 'proc') return this.invoke(frame.module, sym.proc, this.arguments(e, sym.sig, frame), frame);
    const sig = sym.sig ?? frame.module.a.sigOf(sym);
    const args = this.arguments(e, sig, frame);
    const name = String(sig.external);
    if (sig.isPgm) {
      const called = sig.variable ? decode(this.eval(sig.variable, frame)).trimEnd() : name;
      const f = this.host.programs?.[called.toUpperCase().split('/').pop()] ?? this.fail(`Program ${called}`, e.pos);
      return f(args, this, frame);
    }
    const x = this.exports.get(sig.external);
    if (x) return this.invoke(x.module, x.proc, args, frame);
    const f = this.host.procedures?.[name] ?? this.fail(`Procedure ${name} has no module`, e.pos);
    const v = f(args.map((a) => load(a)), this, frame);
    return sig.ret ? this.returned(sig.ret, v) : undefined;
  }

  returned(type, v) { const r = allocate(type); save(r, v); return load(r); }

  arguments(e, sig, frame) {
    return (e.args ?? []).map((a, i) => {
      const p = sig.parms[i] ?? this.fail(`Too many parameters for ${e.name}`, a.pos);
      if (a.t === 'special' && a.name === '*OMIT') return null;
      return p.pass === 'ref' ? this.reference(a, p, frame) : this.temporary(a, p, frame);
    });
  }

  /** The called procedure works on the storage of the caller and must not reach past it. */
  reference(a, p, frame) {
    const r = this.place(a, frame);
    return new Ref(r.m, r.at, p.type, r.at + sizeOf(r.t));
  }

  /** A CONST parameter is the caller's own storage when the declarations agree, otherwise a converted copy. */
  temporary(a, p, frame) {
    const varying = p.options?.has('*VARSIZE');
    if (p.pass === 'const' && isPlace(a) && this.names(a, frame)) {
      const r = this.place(a, frame);
      const same = sameType(r.t, p.type) || (varying && r.t.b === p.type.b && r.t.b !== 'ds');
      if (same && (!isText(p.type) || ccsidOf(r.t) === ccsidOf(p.type))) return new Ref(r.m, r.at, p.type, r.at + sizeOf(r.t));
    }
    const minDec = frame.module.a.resDecPos && isNumType(p.type) ? p.type.s ?? 0 : 0;
    const v = this.eval(a, frame, minDec);
    if (varying && p.type.b === 'char' && v instanceof Text) {
      const own = allocate({ ...p.type, len: Math.max(v.length, 1), bytes: undefined, image: undefined });
      save(own, v);
      return new Ref(own.m, 0, p.type);
    }
    const r = allocate(p.type);
    if (v instanceof Ref) copy(v, r); else this.assignAll(r, v);
    return r;
  }

  invoke(module, proc, args, caller) {
    if (this.stack.length >= MAX_DEPTH) this.fail(`More than ${MAX_DEPTH} nested calls`, proc.pos);
    const frame = { module, proc, scope: proc.scope, vars: new Map(), depth: this.stack.length + 1, parmCount: args.length, result: undefined };
    proc.sig.parms.forEach((p, i) => { const sym = proc.scope.map.get(p.name?.toUpperCase()); if (sym && i < args.length) frame.vars.set(sym, args[i]); });
    this.stack.push(frame);
    let failed = null;
    try {
      this.run(proc.stmts, frame);
    } catch (x) {
      failed = x;
      if (x instanceof RpgError) x.at ??= this.current?.pos;
    }
    if (proc.onExit && !(failed && !(failed instanceof RpgError))) this.run(proc.onExit.stmts, frame);
    this.stack.length = frame.depth - 1;
    if (failed) {
      // The caller sees the failed call, not the reason.
      if (failed instanceof RpgError && caller && failed.target === undefined && !failed.percolated) { failed.percolated = failed.status; failed.status = STATUS.CALL; }
      throw failed;
    }
    if (proc.sig.ret && frame.result === undefined) this.fail(`${proc.name} ended without RETURN`, proc.endPos ?? proc.pos);
    return frame.result;
  }

  /**
   * Calls an exported procedure or the MAIN procedure of a module from outside.
   * @param {(parameters: Ref[]) => void} fill sets the parameters, which start with their defaults
   */
  enter({ module, proc }, fill) {
    const args = proc.sig.parms.map((p) => { const r = allocate(p.type); clear(r); return r; });
    fill(args);
    try {
      return { result: this.invoke(module, proc, args, null), args };
    } catch (x) {
      if (x instanceof NotInterpreted && !x.pos && this.current) throw new NotInterpreted(x.message, this.current.pos);
      throw x;
    } finally {
      this.stack.length = 0;
    }
  }

  /**
   * Calls an exported procedure with values, or with storage for parameters that it changes.
   * @param {string} name
   * @param {any[]} values
   */
  callExport(name, values = []) {
    const x = this.exports.get(name.toUpperCase()) ?? this.fail(`Procedure ${name} is not exported by an interpreted module`);
    return this.enter(x, (p) => { p.length = values.length; values.forEach((v, i) => { if (v instanceof Ref) p[i] = v; else save(p[i], v); }); }).result;
  }

  /** The MAIN procedure of a program module. */
  main(file) {
    const module = this.modules.find((m) => m.file.endsWith(file)) ?? this.fail(`Module ${file} is not loaded`);
    return { module, proc: module.a.mod.procs.find((p) => module.a.isMain(p)) ?? this.fail(`${file} has no MAIN procedure`) };
  }

  // ---------------------------------------------------------- statements

  /** @returns {symbol|{ret: true}|undefined} how control left the list */
  run(stmts, frame) {
    for (const s of stmts) {
      if (++this.steps > MAX_STEPS) this.fail('Statement limit reached; the program may loop', s.pos);
      this.current = s;
      const r = this.step(s, frame);
      if (r) return r;
    }
    return undefined;
  }

  step(s, frame) {
    if (s.ext && [...s.ext].some((x) => !(EXTENDERS[s.op] ?? EXTENDERS[s.t] ?? '').includes(x))) this.fail(`Extender ${s.ext} of ${s.op ?? s.t}`, s.pos);
    switch (s.t) {
      case 'assign': this.assign(s, frame); return undefined;
      case 'call': this.guarded(s, () => this.eval(s.e, frame)); return undefined;
      case 'if':
        for (const b of s.branches) if (this.test(b.cond, frame)) return this.run(b.body, frame);
        return s.otherwise ? this.run(s.otherwise, frame) : undefined;
      case 'select': {
        const x = s.subject ? this.eval(s.subject, frame) : null;
        for (const w of s.whens) {
          const hit = w.kind === 'WHEN' ? this.test(w.cond, frame) : w.kind === 'WHEN-IS' ? this.order(x, this.eval(w.cond, frame), w.cond) === 0 : this.member(x, w.cond, frame);
          if (hit) return this.run(w.body, frame);
        }
        return s.other ? this.run(s.other, frame) : undefined;
      }
      case 'dow': while (this.again(s) && this.test(s.cond, frame)) { const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; } return undefined;
      case 'dou': do { const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; } while (this.again(s) && !this.test(s.cond, frame)); return undefined;
      case 'for': return this.loop(s, frame);
      case 'foreach': {
        const item = this.place(s.item, frame);
        for (const v of this.list(s.list, frame)) { if (v instanceof Ref) copy(v, item); else save(item, v); const r = this.run(s.body, frame); if (r === LEAVE) break; if (r && r !== ITER) return r; }
        return undefined;
      }
      case 'monitor': return this.monitor(s, frame);
      case 'begsr': return undefined;
      case 'exsr': { const r = this.run(frame.scope.subroutines.get(s.name.toUpperCase()).stmt.body, frame); return r === LEAVESR ? undefined : r; }
      case 'leave': return LEAVE;
      case 'iter': return ITER;
      case 'leavesr': return LEAVESR;
      case 'return': this.returnValue(s, frame); return { ret: true };
      case 'evalcorr': this.corresponding(this.place(s.target, frame), this.place(s.e, frame)); return undefined;
      case 'sql': if (!this.sql) this.fail('Embedded SQL without a database', s.pos); this.sql.execute(s, frame); return undefined;
      case 'op': this.guarded(s, () => this.operate(s, frame)); return undefined;
      default: return this.fail(s.t.toUpperCase(), s.pos);
    }
  }

  again(s) { if (++this.steps > MAX_STEPS) this.fail('Statement limit reached; the program may loop', s.pos); this.current = s; return true; }

  /** The index is stored after every increment, so its type must hold one step more than the limit. */
  loop(s, frame) {
    const index = this.place(s.index, frame);
    save(index, this.number(s.from, frame));
    for (;;) {
      this.again(s);
      if (s.to) { const o = D.compare(load(index), this.number(s.to, frame)); if (s.down ? o < 0 : o > 0) return undefined; }
      const r = this.run(s.body, frame);
      if (r === LEAVE) return undefined;
      if (r && r !== ITER) return r;
      this.current = s;
      const by = s.by ? this.number(s.by, frame) : D.literal('1');
      save(index, D.arithmetic(s.down ? '-' : '+', load(index), by));
    }
  }

  monitor(s, frame) {
    try {
      return this.run(s.body, frame);
    } catch (x) {
      if (!(x instanceof RpgError)) throw x;
      // An escape message sent past this procedure ends it; its handlers do not see the message.
      if (x.target !== undefined && x.target < frame.depth) throw x;
      x.at ??= this.current?.pos;
      this.stack.length = frame.depth;
      if (x.target !== undefined) x.status = ESCAPE_STATUS;
      for (const h of s.handlers) {
        if (!this.handles(h, x.status, frame)) continue;
        this.status = x.status;
        this.host.caught?.(x);
        return this.run(h.body, frame);
      }
      throw x;
    }
  }

  handles(h, status, frame) {
    if (!h.codes.length) return true;
    return h.codes.some((c) => {
      if (c.t === 'special') return c.name === '*ALL' || (c.name === '*PROGRAM' && (status < 1000 || status === ESCAPE_STATUS)) || (c.name === '*FILE' && status >= 1000 && status < ESCAPE_STATUS);
      return this.integer(c, frame) === status;
    });
  }

  returnValue(s, frame) {
    if (!s.e) return;
    const type = frame.proc?.sig?.ret ?? this.fail('RETURN with a value outside a function', s.pos);
    const half = s.ext.includes('H');
    const v = this.eval(s.e, frame, this.floor(s, frame, type, half));
    const r = allocate(type);
    if (v instanceof Ref) copy(v, r); else this.assignAll(r, v, half);
    frame.result = load(r);
  }

  floor(s, frame, t, half) {
    const on = s.ext.includes('R') || (frame.module.a.resDecPos && !s.ext.includes('M'));
    return on && t && ['packed', 'zoned', 'bindec'].includes(t.b) ? Math.min((t.s ?? 0) + (half ? 1 : 0), 63) : 0;
  }

  assign(s, frame) {
    const half = s.ext.includes('H');
    const { target } = s;
    if (target.t === 'special') {
      if (target.name !== '*INLR') this.fail(`Assignment to ${target.name}`, s.pos);
      frame.module.lr = this.test(s.e, frame);
      return;
    }
    if (s.right) this.fail('EVALR', s.pos);
    if (target.t === 'bif') {
      if (s.op !== '=') this.fail(`${s.op} with ${target.name}`, s.pos);
      setBuiltin(this, target, s.e, frame);
      return;
    }
    const r = this.place(target, frame);
    const min = this.floor(s, frame, r.t, half);
    let v = this.eval(s.e, frame, min);
    if (s.op !== '=') v = this.combine(s.op.slice(0, -1), load(r), v, min, s);
    if (v instanceof Ref) this.assignGroup(v, r, s); else this.assignAll(r, v, half);
  }

  /** Array to array by element, structure to structure as one group, and a structure into character data. */
  assignGroup(from, to, s) {
    if (from.t.dim) {
      if (!to.t.dim) this.fail('An array assigned to a single item', s.pos);
      const n = Math.min(from.t.dim, to.t.dim);
      if (from.m === to.m && from.at !== to.at) this.fail('An array assigned to a part of itself', s.pos);
      for (let i = 1; i <= n; i++) { const v = load(from.element(i)); if (v instanceof Ref) copy(v, to.element(i)); else save(to.element(i), v); }
      return;
    }
    if (to.t.b === 'ds' && !to.t.dim) { copy(from, to); return; }
    this.assignAll(to, new Text(Buffer.from(from.bytes()), 'job'));
  }

  corresponding(to, from) {
    for (const [u, x] of from.t.ds.subs) {
      const target = to.t.ds.subs.get(u);
      if (!target) continue;
      const [a, b] = [from.sub(u), to.sub(u)];
      if (a.t.dim || b.t.dim || a.t.b === 'ds' || b.t.b === 'ds') this.fail(`EVAL-CORR of the group ${x.name}`);
      const kind = (t) => (isNumType(t) ? 'number' : isText(t) ? 'text' : t.b);
      if (kind(a.t) === kind(b.t)) save(b, load(a));
    }
  }

  /** With extender E a failure sets %ERROR and %STATUS, and the program goes on. */
  guarded(s, run) {
    const extended = s.ext.includes('E');
    if (extended) { this.error = false; this.status = 0; }
    try {
      run();
    } catch (x) {
      if (!extended || !(x instanceof RpgError)) throw x;
      this.error = true;
      this.status = x.status;
    }
  }

  operate(s, frame) {
    const [first] = s.args;
    switch (s.op) {
      case 'CLEAR': if (s.args.length !== 1) this.fail('CLEAR with options', s.pos); clear(this.place(first, frame)); return;
      case 'SORTA': {
        const r = this.array(first, frame);
        if (r.t.b === 'ds') this.fail('SORTA of a structure array', s.pos);
        const down = s.ext.includes('D');
        const values = this.list(first, frame).map((v) => (v instanceof Text ? new Text(Buffer.from(v.b), v.cs) : v)).sort((a, b) => (down ? -1 : 1) * this.order(a, b, s));
        values.forEach((v, i) => save(r.element(i + 1), v));
        return;
      }
      case 'TEST': {
        // TEST checks the content of a character field against a date format.
        const [format, field] = s.args;
        if (!s.ext.includes('D') || format.name !== '*ISO' || !field) this.fail('This form of TEST', s.pos);
        D.parseIso(decode(this.text(field, frame)).trimEnd());
        return;
      }
      case 'IN': {
        const sym = frame.scope.lookup(first.u);
        const area = keyword(sym?.decl, 'DTAARA')?.args?.[0] ?? this.fail('IN without DTAARA', s.pos);
        const name = decode(this.text(area, frame)).trim();
        const content = this.host.dataArea?.(name) ?? null;
        if (content === null) throw new RpgError(401, `Data area ${name} does not exist`);
        save(this.place(first, frame), encode(content));
        return;
      }
      default: this.fail(s.op, s.pos);
    }
  }
}
