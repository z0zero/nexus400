import { TYPE_KEYWORDS } from './keywords.mjs';
import { byteSize, showType } from './types.mjs';

const MAX_CHAR = 16773104;
const MAX_VARCHAR = 16773102;

/** One naming scope: the module or one procedure. Names are case-insensitive in RPG. */
export class Scope {
  constructor(parent = null, owner = null) {
    this.parent = parent;
    this.owner = owner;
    /** @type {Map<string, any>} */
    this.map = new Map();
    this.subroutines = new Map();
  }

  lookup(u) {
    for (let s = this; s; s = s.parent) {
      const sym = s.map.get(u);
      if (sym) return sym;
    }
    return null;
  }
}

/** Reads declarations into scopes and resolves their types on demand, so LIKE may refer forward. */
export class Declarations {
  constructor(diags, env) {
    this.diags = diags;
    this.env = env;
  }

  declare(scope, sym) {
    const u = sym.name.toUpperCase();
    sym.u = u;
    sym.scope = scope;
    const old = scope.map.get(u);
    if (old) {
      // A prototype and its own procedure share a name by design.
      if ((old.kind === 'pr' && sym.kind === 'proc') || (old.kind === 'proc' && sym.kind === 'pr')) {
        const proc = old.kind === 'proc' ? old : sym;
        proc.pr = old.kind === 'pr' ? old : sym;
        scope.map.set(u, proc);
        return;
      }
      // One display-file field may appear in several record formats.
      if (old.kind === 'field' && sym.kind === 'field' && old.file === sym.file) {
        if (showType(old.type) !== showType(sym.type)) this.diags.error('DDS-FIELDATTR', sym.pos, `Field ${sym.name} has different attributes in record formats ${old.format} and ${sym.format}`);
        return;
      }
      this.diags.error('RPG-DUP', sym.pos, `${sym.name} is already defined on ${old.pos.file === sym.pos.file ? '' : `${old.pos.file} `}line ${old.pos.line}`);
      return;
    }
    if (/^(SQ|RDI|DSN)/.test(u) && this.env.sql && !sym.implicit && sym.kind !== 'proc') {
      this.diags.warning('SQL-NAME', sym.pos, `${sym.name}: names starting with SQ, SQL, RDI or DSN are reserved for the SQL precompiler`);
    }
    scope.map.set(u, sym);
  }

  addAll(scope, decls, where) {
    for (const d of decls) this.add(scope, d, where);
  }

  add(scope, d, where) {
    switch (d.t) {
      case 'var': {
        const sym = { kind: 'var', name: d.name, pos: d.pos, decl: d, where, template: has(d, 'TEMPLATE'), isConst: has(d, 'CONST') };
        this.declare(scope, sym);
        // The precompiler turns a LOB declaration into a structure with these two subfields.
        if (lobKind(d)) for (const part of ['_LEN', '_DATA']) this.declare(scope, { kind: 'var', name: `${d.name}${part}`, pos: d.pos, subOf: sym, where });
        break;
      }
      case 'const': this.declare(scope, { kind: 'const', name: d.name, pos: d.pos, decl: d, where }); break;
      case 'ds': {
        const sym = { kind: 'var', name: d.name ?? `*N@${d.pos.line}:${d.pos.col}`, unnamed: !d.name, pos: d.pos, decl: d, isDs: true, where, template: has(d, 'TEMPLATE') };
        this.declare(scope, sym);
        const qualified = has(d, 'QUALIFIED') || d.like;
        sym.qualified = qualified;
        if (!qualified) {
          for (const s of d.subs) if (s.name) this.declare(scope, { kind: 'var', name: s.name, pos: s.pos, subOf: sym, where });
        }
        break;
      }
      case 'enum': {
        const qualified = has(d, 'QUALIFIED');
        const sym = { kind: 'enum', name: d.name, pos: d.pos, decl: d, qualified, consts: new Map(), where };
        this.declare(scope, sym);
        for (const c of d.consts) {
          const cs = { kind: 'const', name: c.name, u: c.name.toUpperCase(), pos: c.pos, decl: c, where, enum: sym, scope };
          if (sym.consts.has(cs.u)) this.diags.error('RPG-DUP', c.pos, `${c.name} is repeated in enumeration ${d.name}`);
          sym.consts.set(cs.u, cs);
          if (!qualified) this.declare(scope, cs);
        }
        break;
      }
      case 'pr': this.declare(scope, { kind: 'pr', name: d.name, pos: d.pos, decl: d, where }); break;
      case 'file': this.env.declareFile?.(this, scope, d); break;
      default:
    }
  }

  /** @returns {import('./types.mjs').Type|null} */
  typeOf(sym) {
    if (!sym) return null;
    if (sym.type !== undefined) return sym.type;
    if (sym.resolving) {
      this.diags.error('RPG-LIKE', sym.pos, `Definition of ${sym.name} refers to itself`);
      return null;
    }
    sym.resolving = true;
    let type = null;
    if (sym.kind === 'const') type = this.constType(sym);
    else if (sym.subOf) type = this.typeOf(sym.subOf)?.ds?.subs.get(sym.name.toUpperCase())?.type ?? null;
    else if (sym.decl) type = sym.isDs ? this.dsType(sym.decl, sym.scope, sym) : this.fromKeywords(sym.decl, sym.scope, sym.name);
    sym.resolving = false;
    sym.type = type;
    return type;
  }

  constType(sym) {
    const v = this.constValue(sym.decl.value, sym.scope);
    return v ? v.type : null;
  }

  /** Compile-time value of an expression, or null when it has none. */
  constValue(e, scope) {
    if (!e) return null;
    switch (e.t) {
      case 'num': return { type: literalType(e.v), num: e.v };
      case 'str': return { type: { b: 'char', len: e.v.length, lit: e.v }, str: e.v };
      case 'typed': {
        const b = { D: 'date', T: 'time', Z: 'timestamp', X: 'char' }[e.kind];
        if (!b) return null;
        return { type: b === 'char' ? { b, len: e.v.length / 2 } : { b }, str: e.v };
      }
      case 'special': return figurative(e) ? { type: figurative(e) } : null;
      case 'paren': return this.constValue(e.e, scope);
      case 'un': {
        const v = this.constValue(e.e, scope);
        if (!v?.num) return v;
        const num = e.op === '-' ? (v.num.startsWith('-') ? v.num.slice(1) : `-${v.num}`) : v.num;
        return { type: literalType(num), num };
      }
      case 'bin': {
        const l = this.constValue(e.l, scope);
        const r = this.constValue(e.r, scope);
        if (l?.str !== undefined && r?.str !== undefined && e.op === '+') { const str = l.str + r.str; return { type: { b: 'char', len: str.length, lit: str }, str }; }
        if (!l?.num || !r?.num || l.num.includes('.') || r.num.includes('.')) return null;
        const a = BigInt(l.num);
        const b = BigInt(r.num);
        const res = e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : null;
        return res === null ? null : { type: literalType(String(res)), num: String(res) };
      }
      case 'name': {
        const sym = scope.lookup(e.u);
        if (sym?.kind !== 'const' || e.args) return null;
        sym.used = true;
        return this.constValue(sym.decl.value, sym.scope);
      }
      case 'sub': {
        const en = e.base.t === 'name' ? scope.lookup(e.base.u) : null;
        const c = en?.kind === 'enum' ? en.consts.get(e.u) : null;
        if (!c) return null;
        en.used = true;
        return this.constValue(c.decl.value, c.scope);
      }
      case 'bif': {
        if (!['%SIZE', '%LEN', '%ELEM', '%DECPOS'].includes(e.name) || !e.args.length) return null;
        const t = this.argType(e.args[0], scope);
        if (!t) return null;
        let n;
        if (e.name === '%SIZE') n = e.args[1] ? byteSize(t) : byteSize({ ...t, dim: undefined });
        else if (e.name === '%ELEM') n = t.dim ?? 1;
        else if (e.name === '%DECPOS') n = t.s ?? 0;
        else n = t.len ?? t.d ?? byteSize(t);
        return { type: literalType(String(n)), num: String(n) };
      }
      default: return null;
    }
  }

  argType(e, scope) {
    if (e.t === 'name') {
      const sym = scope.lookup(e.u);
      if (!sym) { this.diags.error('RPG-UNDEF', e.pos, `${e.name} is not defined`); return null; }
      sym.used = true;
      return this.typeOf(sym);
    }
    if (e.t === 'sub') {
      const base = this.argType(e.base, scope);
      const sub = base?.ds?.subs.get(e.u);
      if (base && !sub) this.diags.error('RPG-UNDEF', e.pos, `${showType(base)} has no subfield ${e.name}`);
      return sub?.type ?? null;
    }
    return this.constValue(e, scope)?.type ?? null;
  }

  constInt(e, scope, what) {
    const v = this.constValue(e, scope);
    if (!v || v.num === undefined || !/^-?\d+$/.test(v.num)) {
      if (e?.t === 'name' && !scope.lookup(e.u)) this.diags.error('RPG-UNDEF', e.pos, `${e.name} is not defined`);
      else this.diags.error('RPG-CONST', e?.pos, `${what} must be an integer known at compile time`);
      return null;
    }
    return Number(v.num);
  }

  fromKeywords(decl, scope, name) {
    const kws = decl.kws;
    const label = name ?? '*N';
    let type = null;
    const tk = kws.find((k) => TYPE_KEYWORDS.has(k.name));
    const like = kws.find((k) => k.name === 'LIKE');
    const likeds = kws.find((k) => k.name === 'LIKEDS');
    const likerec = kws.find((k) => k.name === 'LIKEREC');
    const sources = [tk, like, likeds, likerec].filter(Boolean);
    if (sources.length > 1) this.diags.error('RPG-TYPE', sources[1].pos, `${label} has both ${sources[0].name} and ${sources[1].name}`);
    if (tk?.name === 'SQLTYPE') for (const k of kws) if (k !== tk && k.name !== 'CCSID') this.diags.error('RPG-KEYWORD', k.pos, `The SQL precompiler accepts only CCSID next to SQLTYPE, not ${k.name}`);
    if (tk) type = this.fromTypeKeyword(tk, scope, label);
    else if (like) type = this.fromLike(like, scope, label);
    else if (likeds) type = this.fromLikeds(likeds, scope, label);
    else if (likerec) type = this.env.recordType?.(this, likerec, scope) ?? null;
    else if (kws.some((k) => k.name === 'EXT' || k.name === 'EXTFLD')) type = null;
    else if (decl.reserved) type = PSDS_TYPES[decl.reserved] ?? null;
    else if (decl.t === 'var' || decl.t === 'subf' || decl.t === 'parm') {
      this.diags.error('RPG-TYPE', decl.pos, `${label} has no data type, LIKE or LIKEDS`);
    }
    if (decl.reserved && !PSDS_TYPES[decl.reserved]) this.diags.error('RPG-TYPE', decl.pos, `${decl.reserved} is not a predefined status subfield`);
    const dim = kws.find((k) => k.name === 'DIM');
    if (dim && type) {
      const a = dim.args ?? [];
      const sizeArg = a[0]?.t === 'special' ? a[1] : a[0];
      const n = sizeArg ? this.constInt(sizeArg, scope, `DIM of ${label}`) : null;
      if (n !== null && (n < 1 || n > 16773104)) this.diags.error('RPG-SIZE', dim.pos, `DIM(${n}) of ${label} is outside 1 to 16773104`);
      type = { ...type, dim: n ?? 1, varying: a[0]?.t === 'special' ? a[0].name : undefined };
    }
    const ccsid = kws.find((k) => k.name === 'CCSID')?.args?.[0];
    if (ccsid && type) type = withCcsid(type, ccsid.name ?? ccsid.v);
    return type;
  }

  fromTypeKeyword(k, scope, label) {
    const args = k.args ?? [];
    const int = (i, what) => (args[i] ? this.constInt(args[i], scope, what) : null);
    const need = (min, max) => {
      if (args.length < min || args.length > max) {
        this.diags.error('RPG-TYPE', k.pos, `${k.name} of ${label} takes ${min === max ? min : `${min} to ${max}`} value${max === 1 ? '' : 's'}, found ${args.length}`);
        return false;
      }
      return true;
    };
    const range = (v, lo, hi, what) => { if (v !== null && (v < lo || v > hi)) this.diags.error('RPG-SIZE', k.pos, `${what} ${v} of ${label} is outside ${lo} to ${hi}`); };
    // The SQL precompiler cannot resolve these; it matters only when the item is a host variable.
    const unresolved = args.some((a) => a.t === 'bif') ? 'bif' : args.some((a) => a.t === 'name') ? 'constant' : undefined;
    const type = this.elementaryType(k, args, { int, need, range }, label);
    if (type && unresolved && k.name !== 'SQLTYPE') type.unresolved = unresolved;
    return type;
  }

  elementaryType(k, args, { int, need, range }, label) {
    switch (k.name) {
      case 'SQLTYPE': return this.sqlType(k, args, int, range, label);
      case 'CHAR': { if (!need(1, 1)) return null; const len = int(0, `Length of ${label}`); range(len, 1, MAX_CHAR, 'Length'); return { b: 'char', len: len ?? 1 }; }
      case 'VARCHAR': {
        if (!need(1, 2)) return null;
        const len = int(0, `Length of ${label}`);
        range(len, 1, MAX_VARCHAR, 'Length');
        const prefix = int(1, `Prefix size of ${label}`);
        if (prefix !== null && prefix !== 2 && prefix !== 4) this.diags.error('RPG-SIZE', k.pos, `Prefix size of ${label} must be 2 or 4`);
        if (prefix === 2 && len > 65535) this.diags.error('RPG-SIZE', k.pos, `${label} is longer than 65535 and needs a 4-byte prefix`);
        return { b: 'varchar', len: len ?? 1, prefix: prefix ?? undefined };
      }
      case 'PACKED': case 'ZONED': case 'BINDEC': {
        if (!need(1, 2)) return null;
        const d = int(0, `Digits of ${label}`);
        const s = int(1, `Decimal positions of ${label}`) ?? 0;
        range(d, 1, k.name === 'BINDEC' ? 9 : 63, 'Digits');
        if (d !== null && (s < 0 || s > d)) this.diags.error('RPG-SIZE', k.pos, `Decimal positions ${s} of ${label} are outside 0 to ${d}`);
        return { b: k.name.toLowerCase(), d: d ?? 1, s };
      }
      case 'INT': case 'UNS': {
        if (!need(1, 1)) return null;
        const d = int(0, `Digits of ${label}`);
        if (d !== null && ![3, 5, 10, 20].includes(d)) this.diags.error('RPG-SIZE', k.pos, `${k.name} digits of ${label} must be 3, 5, 10 or 20, not ${d}`);
        return { b: k.name.toLowerCase(), d: d ?? 10 };
      }
      case 'FLOAT': {
        if (!need(1, 1)) return null;
        const d = int(0, `Size of ${label}`);
        if (d !== null && d !== 4 && d !== 8) this.diags.error('RPG-SIZE', k.pos, `FLOAT size of ${label} must be 4 or 8`);
        this.diags.error('RPG-FLOAT', k.pos, `${label} is binary floating point, which the contract forbids for money, rates and accruals`);
        return { b: 'float', d: d ?? 8 };
      }
      case 'IND': return { b: 'ind' };
      case 'DATE': return { b: 'date' };
      case 'TIME': return { b: 'time' };
      case 'TIMESTAMP': { const p = int(0, `Fractional digits of ${label}`); range(p, 0, 12, 'Fractional digits'); return { b: 'timestamp', tz: p ?? 6 }; }
      case 'POINTER': return { b: 'ptr', proc: args[0]?.name === '*PROC' };
      default:
        this.diags.error('RPG-UNSUPPORTED', k.pos, `Data type ${k.name} is outside the subset this project uses`);
        return null;
    }
  }

  /** Host variable declarations that the SQL precompiler rewrites; embedded SQL programming, "Declaring LOB host variables". */
  sqlType(k, args, int, range, label) {
    if (!this.env.sql) { this.diags.error('RPG-TYPE', k.pos, `SQLTYPE of ${label} is understood only by the SQL precompiler; the source must be SQLRPGLE`); return null; }
    const what = args[0]?.u ?? '';
    if (['CLOB', 'BLOB'].includes(what)) {
      const len = int(1, `Length of ${label}`);
      if (len === null) { this.diags.error('RPG-TYPE', k.pos, `SQLTYPE(${what}) of ${label} needs a length`); return null; }
      range(len, 1, 16773100, 'Length');
      const subs = new Map([
        [`${label.toUpperCase()}_LEN`, { name: `${label}_LEN`, u: `${label.toUpperCase()}_LEN`, type: { b: 'uns', d: 10 }, pos: k.pos, offset: 0, kws: [] }],
        [`${label.toUpperCase()}_DATA`, { name: `${label}_DATA`, u: `${label.toUpperCase()}_DATA`, type: { b: 'char', len }, pos: k.pos, offset: 4, kws: [] }],
      ]);
      return { b: 'ds', ds: { name: label, root: `${k.pos.file}:${k.pos.line}:${k.pos.col}`, qualified: false, subs, size: len + 4, template: false }, lob: what, lobLen: len };
    }
    if (what === 'BINARY' || what === 'VARBINARY') { const len = int(1, `Length of ${label}`) ?? 1; range(len, 1, what === 'BINARY' ? 32766 : 32740, 'Length'); return { b: what === 'BINARY' ? 'char' : 'varchar', len, binary: true }; }
    if (['CLOB_LOCATOR', 'BLOB_LOCATOR', 'RESULT_SET_LOCATOR'].includes(what)) return { b: what === 'RESULT_SET_LOCATOR' ? 'int' : 'uns', d: what === 'RESULT_SET_LOCATOR' ? 20 : 10, locator: what.split('_')[0] };
    this.diags.error('RPG-UNSUPPORTED', k.pos, `SQLTYPE(${args[0]?.name ?? ''}) is outside the subset this project uses`);
    return null;
  }

  fromLike(k, scope, label) {
    const a = k.args?.[0];
    if (!a || (a.t !== 'name' && a.t !== 'sub')) { this.diags.error('RPG-LIKE', k.pos, `LIKE of ${label} needs a name`); return null; }
    const root = rootName(a);
    const sym = scope.lookup(root);
    if (!sym) { this.diags.error('RPG-LIKE', a.pos, `LIKE(${nameText(a)}) of ${label}: ${root.toLowerCase()} is not defined`); return null; }
    sym.used = true;
    let t = a.t === 'name' ? this.typeOf(sym) : this.argType(a, scope);
    if (!t && sym.kind === 'enum') t = this.typeOf([...sym.consts.values()][0]);
    if (!t && (sym.kind === 'pr' || sym.kind === 'proc')) t = this.returnType(sym);
    if (!t) return null;
    if (t.b === 'ds') t = { b: 'char', len: t.ds.size };
    if (t.b === 'numlit') { this.diags.error('RPG-LIKE', a.pos, `LIKE(${nameText(a)}) of ${label} refers to a constant`); return null; }
    t = { ...t, dim: undefined, varying: undefined, lit: undefined };
    const adj = k.args[1];
    if (adj) {
      const v = this.constValue(adj, scope);
      const n = v?.num !== undefined ? Number(v.num) : NaN;
      if (Number.isNaN(n)) this.diags.error('RPG-CONST', adj.pos, `Length adjustment of ${label} must be a number`);
      else {
        // An adjustment written with a sign is relative, without a sign it is the new length.
        const relative = adj.t === 'un';
        if (t.len !== undefined) t.len = relative ? t.len + n : n;
        else if (t.d !== undefined) t.d = relative ? t.d + n : n;
      }
    }
    return t;
  }

  fromLikeds(k, scope, label) {
    const a = k.args?.[0];
    if (!a || (a.t !== 'name' && a.t !== 'sub')) { this.diags.error('RPG-LIKEDS', k.pos, `LIKEDS of ${label} needs a data structure name`); return null; }
    const root = rootName(a);
    const sym = scope.lookup(root);
    if (!sym) { this.diags.error('RPG-LIKEDS', a.pos, `LIKEDS(${nameText(a)}) of ${label}: ${root.toLowerCase()} is not defined`); return null; }
    sym.used = true;
    const t = a.t === 'name' ? this.typeOf(sym) : this.argType(a, scope);
    if (t && t.b !== 'ds') { this.diags.error('RPG-LIKEDS', a.pos, `LIKEDS(${nameText(a)}) of ${label} is ${showType(t)}, not a data structure`); return null; }
    return t ? { b: 'ds', ds: { ...t.ds, name: label, qualified: true } } : null;
  }

  dsType(decl, scope, sym) {
    const like = decl.kws.find((k) => k.name === 'LIKEDS');
    const rec = decl.kws.find((k) => k.name === 'LIKEREC');
    const label = decl.name ?? '*N';
    let base;
    if (like) base = this.fromLikeds(like, scope, label);
    else if (rec) base = this.env.recordType?.(this, rec, scope) ?? null;
    else {
      const ds = { name: label, root: `${decl.pos.file}:${decl.pos.line}:${decl.pos.col}`, qualified: true, subs: new Map(), size: 0, template: !!sym?.template };
      const ext = decl.kws.find((k) => k.name === 'EXT' || k.name === 'EXTNAME');
      if (ext) this.diags.error('RPG-UNSUPPORTED', ext.pos, 'Externally described data structures are outside the subset this project uses');
      let next = 0;
      let max = 0;
      for (const s of decl.subs) {
        const type = s.t === 'ds' ? this.dsType(s, scope, null) : this.fromKeywords(s, scope, s.name);
        const size = byteSize(type);
        const posKw = s.kws.find((k) => k.name === 'POS');
        const overlay = s.kws.find((k) => k.name === 'OVERLAY');
        let offset = next;
        if (posKw) offset = (this.constInt(posKw.args?.[0], scope, `POS of ${s.name}`) ?? 1) - 1;
        else if (overlay) {
          const target = overlay.args?.[0];
          const over = target?.t === 'name' ? ds.subs.get(target.u) : null;
          if (!over) this.diags.error('RPG-DS', overlay.pos, `OVERLAY of ${s.name}: ${target?.name ?? '?'} is not an earlier subfield of ${label}`);
          else {
            const p = overlay.args[1] && overlay.args[1].t !== 'special' ? this.constInt(overlay.args[1], scope, `OVERLAY position of ${s.name}`) ?? 1 : over.nextOverlay ?? 1;
            offset = over.offset + p - 1;
            over.nextOverlay = p + size;
            if (p - 1 + size > byteSize(over.type)) this.diags.error('RPG-DS', overlay.pos, `Subfield ${s.name} extends past ${over.name}, which it overlays`);
          }
        }
        if (offset < 0) { this.diags.error('RPG-DS', posKw?.pos ?? s.pos, `Position of ${s.name} is below 1`); offset = 0; }
        next = overlay ? next : offset + size;
        max = Math.max(max, offset + size);
        if (!s.name) continue;
        const u = s.name.toUpperCase();
        if (ds.subs.has(u)) this.diags.error('RPG-DUP', s.pos, `Subfield ${s.name} is repeated in ${label}`);
        ds.subs.set(u, { name: s.name, u, type, pos: s.pos, offset, kws: s.kws });
      }
      const len = decl.kws.find((k) => k.name === 'LEN');
      if (len) {
        const n = this.constInt(len.args?.[0], scope, `LEN of ${label}`);
        if (n !== null && n < max) this.diags.error('RPG-DS', len.pos, `LEN(${n}) of ${label} is shorter than its subfields (${max})`);
        max = n ?? max;
      }
      ds.size = max;
      base = { b: 'ds', ds };
    }
    if (!base) return null;
    const dim = decl.kws.find((k) => k.name === 'DIM' || k.name === 'OCCURS');
    if (dim?.name === 'OCCURS') this.diags.error('RPG-UNSUPPORTED', dim.pos, 'Multiple-occurrence data structures are outside the subset; use DIM');
    if (dim) {
      const a = dim.args ?? [];
      const sizeArg = a[0]?.t === 'special' ? a[1] : a[0];
      base = { ...base, dim: this.constInt(sizeArg, scope, `DIM of ${label}`) ?? 1, varying: a[0]?.t === 'special' ? a[0].name : undefined };
    }
    return base;
  }

  returnType(sym) {
    const node = sym.kind === 'proc' ? sym.proc?.pi ?? sym.pr?.decl : sym.decl;
    if (!node) return null;
    const cache = (sym.kind === 'proc' && sym.proc?.pi) ? sym : sym.pr ?? sym;
    if (cache.ret !== undefined) return cache.ret;
    const hasType = node.kws.some((k) => TYPE_KEYWORDS.has(k.name) || ['LIKE', 'LIKEDS', 'LIKEREC'].includes(k.name));
    cache.ret = hasType ? this.fromKeywords(node, sym.scope, node.name) : null;
    return cache.ret;
  }

  /** Signature of a prototype or procedure interface as comparable data. */
  signature(node, scope) {
    const kw = (n) => node.kws.find((k) => k.name === n);
    const hasType = node.kws.some((k) => TYPE_KEYWORDS.has(k.name) || ['LIKE', 'LIKEDS', 'LIKEREC'].includes(k.name));
    const parms = node.parms.map((p) => {
      const opt = p.kws.find((k) => k.name === 'OPTIONS');
      return {
        name: p.name, pos: p.pos,
        type: this.fromKeywords(p, scope, p.name),
        pass: p.kws.some((k) => k.name === 'VALUE') ? 'value' : p.kws.some((k) => k.name === 'CONST') ? 'const' : 'ref',
        options: new Set((opt?.args ?? []).map((a) => a.name)),
      };
    });
    let optional = false;
    for (const p of parms) {
      if (p.options.has('*NOPASS')) optional = true;
      else if (optional) this.diags.error('RPG-NOPASS', p.pos, `Parameter ${p.name} follows an OPTIONS(*NOPASS) parameter and must be *NOPASS too`);
      if (p.options.has('*VARSIZE') && p.pass === 'value') this.diags.error('RPG-OPTIONS', p.pos, `OPTIONS(*VARSIZE) of ${p.name} is not allowed with VALUE`);
      if (p.pass === 'value' && p.type?.dim && !p.type.varying && p.type.b !== 'ds') { /* arrays by value are valid from 7.1 */ }
    }
    const pgm = kw('EXTPGM');
    const proc = kw('EXTPROC');
    let external = node.name;
    // EXTPGM takes a character constant or a variable that holds the name at the time of the call.
    const variable = pgm?.args?.[0]?.t === 'name' ? pgm.args[0] : null;
    if (variable && !scope.lookup(variable.u)) this.diags.error('RPG-UNDEF', variable.pos, `${variable.name} is not defined`);
    if (pgm) external = pgm.args?.[0]?.v ?? node.name;
    else if (proc) {
      const a = proc.args ?? [];
      const last = a[a.length - 1];
      external = last?.t === 'special' && last.name === '*DCLCASE' ? node.name : last?.v ?? node.name;
    }
    const caseKept = !!proc && !!proc.args;
    if (!caseKept && external && !(pgm && pgm.args)) external = external.toUpperCase();
    return { ret: hasType ? this.fromKeywords(node, scope, node.name) : null, parms, isPgm: !!pgm, variable, external, opdesc: !!kw('OPDESC'), rtnparm: !!kw('RTNPARM'), overload: kw('OVERLOAD')?.args ?? null, dims: null };
  }
}

/** The CCSID of a declared item. The precompiler gives the one of a LOB to its data subfield. */
function withCcsid(type, ccsid) {
  if (!type.lob) return { ...type, ccsid };
  const subs = new Map([...type.ds.subs].map(([u, s]) => [u, u.endsWith('_DATA') ? { ...s, type: { ...s.type, ccsid } } : s]));
  return { ...type, ccsid, ds: { ...type.ds, subs } };
}

export function lobKind(d) {
  const k = d.kws?.find((x) => x.name === 'SQLTYPE');
  return k && ['CLOB', 'BLOB'].includes(k.args?.[0]?.u) ? k.args[0].u : null;
}

export function has(decl, name) { return decl.kws.some((k) => k.name === name); }

export function rootName(e) { return e.t === 'sub' ? rootName(e.base) : e.u ?? ''; }

export function nameText(e) { return e.t === 'sub' ? `${nameText(e.base)}.${e.name}` : e.name ?? ''; }

/** Type of a numeric literal; its precision is its own digit count. */
export function literalType(text) {
  const m = /^-?(\d*)(?:\.(\d*))?(e.*)?$/i.exec(text);
  if (m[3]) return { b: 'float', d: 8, lit: text };
  const int = (m[1] ?? '').replace(/^0+(?=\d)/, '');
  const dec = m[2] ?? '';
  const intDigits = int === '0' && dec ? 0 : int.length;
  return { b: 'numlit', d: Math.max(intDigits + dec.length, 1), s: dec.length, lit: text };
}

export function figurative(e) {
  switch (e.name) {
    case '*BLANK': case '*BLANKS': return { b: 'fig', fig: '*BLANKS' };
    case '*ZERO': case '*ZEROS': return { b: 'fig', fig: '*ZEROS' };
    case '*ON': case '*OFF': case '*LOVAL': case '*HIVAL': case '*NULL': return { b: 'fig', fig: e.name };
    case '*ALL': return { b: 'fig', fig: '*ALL' };
    default: return null;
  }
}

/** Predefined program status subfields; ILE RPG Reference, "Program Status Data Structure". */
const PSDS_TYPES = {
  '*STATUS': { b: 'zoned', d: 5, s: 0 },
  '*PROC': { b: 'char', len: 10 },
  '*ROUTINE': { b: 'char', len: 8 },
  '*PARMS': { b: 'zoned', d: 3, s: 0 },
  '*FILE': { b: 'char', len: 8 },
  '*RECORD': { b: 'char', len: 8 },
  '*OPCODE': { b: 'char', len: 6 },
};
