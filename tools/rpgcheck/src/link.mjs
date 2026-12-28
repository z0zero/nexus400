import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { parseCl } from './cl/parser.mjs';
import { compareSignatures, walkStatements } from './rpg/analyze.mjs';
import { byteSize, showType } from './rpg/types.mjs';

const SYMBOL = /^[A-Za-z_$#@][A-Za-z0-9_$#@]*$/;

/**
 * Binder source uses CL syntax. Rules: ILE Concepts, "Binder language",
 * https://www.ibm.com/docs/en/ssw_ibm_i_75/ilec/sc415606.pdf
 */
export function parseBinder(text, file, name, diags) {
  const { commands } = parseCl(text, file, diags);
  const b = { file, name, blocks: [], pos: { file, line: 1, col: 1 } };
  let block = null;
  const err = (pos, m) => diags.error('BND-SYNTAX', pos, m);
  for (const c of commands) {
    if (c.broken || !c.name) continue;
    if (c.name === 'STRPGMEXP') {
      if (block) err(c.pos, 'STRPGMEXP inside an open export block');
      const v = (kw) => c.parms.find((p) => p.kw === kw)?.values[0];
      for (const p of c.parms) if (!['PGMLVL', 'LVLCHK', 'SIGNATURE'].includes(p.kw)) err(p.pos, `STRPGMEXP has no parameter ${p.kw ?? p.values[0]?.v}`);
      const level = v('PGMLVL')?.v ?? '*CURRENT';
      if (!['*CURRENT', '*PRV'].includes(level)) err(c.pos, `PGMLVL(${level}) must be *CURRENT or *PRV`);
      const sig = v('SIGNATURE');
      if (sig && sig.v !== '*GEN') {
        if (sig.hex ? !/^[0-9A-F]{1,32}$/i.test(sig.v) : sig.v.length > 16) err(sig.pos, `Signature '${sig.v}' is longer than 16 bytes`);
        if (b.blocks.some((x) => x.signature === sig.v)) err(sig.pos, `Signature '${sig.v}' is used twice`);
      } else diags.warning('BND-SIGNATURE', c.pos, 'No explicit SIGNATURE; a new export would change the generated signature and break bound programs');
      block = { level, signature: sig?.v ?? null, symbols: [], pos: c.pos };
      b.blocks.push(block);
    } else if (c.name === 'EXPORT') {
      if (!block) { err(c.pos, 'EXPORT outside STRPGMEXP'); continue; }
      const s = c.parms.find((p) => p.kw === 'SYMBOL' || !p.kw)?.values[0];
      for (const p of c.parms) if (p.kw && p.kw !== 'SYMBOL') err(p.pos, `EXPORT has no parameter ${p.kw}`);
      if (!s) { err(c.pos, 'EXPORT needs SYMBOL'); continue; }
      const symbol = s.k === 'str' ? s.v : s.v.toUpperCase();
      if (!SYMBOL.test(symbol)) err(s.pos, `Symbol '${symbol}' is not a valid export name`);
      if (block.symbols.some((x) => x.name === symbol)) diags.error('BND-DUP', s.pos, `Symbol ${symbol} is exported twice`);
      block.symbols.push({ name: symbol, pos: s.pos });
    } else if (c.name === 'ENDPGMEXP') { if (!block) err(c.pos, 'ENDPGMEXP without STRPGMEXP'); else if (!block.symbols.length) err(block.pos, 'Export block has no symbols'); block = null; } else err(c.pos, `${c.name} is not a binder language command`);
  }
  if (block) err(block.pos, 'STRPGMEXP has no ENDPGMEXP');
  const current = b.blocks.filter((x) => x.level === '*CURRENT');
  if (current.length !== 1) err(b.pos, `Binder source needs exactly one PGMLVL(*CURRENT) block, it has ${current.length}`);
  b.current = current[0] ?? null;
  // Bound programs find exports by position, so an older level must be a prefix of the current one.
  for (const old of b.blocks.filter((x) => x.level === '*PRV')) if (b.current) old.symbols.forEach((s, i) => { if (b.current.symbols[i]?.name !== s.name) diags.error('BND-ORDER', s.pos, `${s.name} is export ${i + 1} of signature ${old.signature}, the current level has ${b.current.symbols[i]?.name ?? 'nothing'} there`); });
  return b;
}

/**
 * The commands of a CL source that create programs and service programs, with subroutines expanded for the constants
 * set before CALLSUBR. `adopts` is on when the object runs with the authority of its owner.
 */
function createCommands(commands) {
  const subrs = new Map();
  const main = [];
  let open = main;
  const word = (c, kw) => c.parms.find((p) => p.kw === kw || (!p.kw && c.parms.length === 1))?.values[0]?.v;
  for (const c of commands) {
    if (c.name === 'SUBR') { open = []; subrs.set(word(c, 'SUBR'), open); } else if (c.name === 'ENDSUBR') open = main; else open.push(c);
  }
  const constants = new Map();
  const found = [];
  const object = (v) => { const n = v.split('/').pop(); return n.startsWith('&') ? constants.get(n) ?? null : n.toUpperCase(); };
  const objects = (c, kw) => (c.parms.find((p) => p.kw === kw)?.values ?? []).flatMap((v) => (v.k === 'group' ? v.items.slice(0, 1) : [v])).map((v) => object(v.v)).filter(Boolean);
  const walk = (list, depth) => {
    for (const c of list) {
      if (c.name === 'CHGVAR') {
        const value = c.parms.find((p) => p.kw === 'VALUE')?.values;
        constants.set(word(c, 'VAR'), value?.length === 1 && value[0].k === 'str' ? value[0].v.toUpperCase() : null);
      } else if (c.name === 'CALLSUBR' && depth < 9) walk(subrs.get(word(c, 'SUBR')) ?? [], depth + 1);
      else if (CREATE.has(c.name)) found.push({ create: objects(c, CREATE.get(c.name))[0], bound: c.name !== 'CRTBNDCL', adopts: objects(c, 'USRPRF')[0] === '*OWNER', pos: c.pos, modules: objects(c, 'MODULE'), services: objects(c, 'BNDSRVPGM') });
    }
  };
  walk(main, 0);
  return found;
}

/** The column references of an SQL expression, subqueries included. */
function columnsOf(node, found = []) {
  if (Array.isArray(node)) node.forEach((x) => columnsOf(x, found));
  else if (node?.t === 'col') found.push(node);
  else if (node && typeof node === 'object') Object.values(node).forEach((x) => columnsOf(x, found));
  return found;
}

/** The keyword that names the created object. */
const CREATE = new Map([['CRTPGM', 'PGM'], ['CRTSRVPGM', 'SRVPGM'], ['CRTBNDCL', 'PGM']]);

/** Checks between objects: bound calls, dynamic calls, exports, external procedures and layers. */
export class Linker {
  constructor({ modules, cls, binders, model, diags, config, contracts, messages, messageUses, displays }) {
    Object.assign(this, { modules, cls, binders, model, diags, config: config ?? {}, contracts, messages, messageUses: messageUses ?? [], displays });
    this.exports = new Map();
    this.edges = [];
  }

  run() {
    this.names();
    this.collect();
    this.bind();
    this.bound();
    this.bindings();
    this.starters();
    this.dynamic();
    this.adopted();
    this.external();
    this.lockSearches();
    this.layers();
    this.operations();
    this.messageIds();
    this.errorCatalog();
    return this;
  }

  names() {
    const seen = new Map();
    for (const m of this.modules) {
      const key = `${m.name}`;
      if (seen.has(key)) this.diags.error('OBJ-DUP', { file: m.file, line: 1, col: 1 }, `Module ${m.name} is also built from ${seen.get(key)}`);
      seen.set(key, m.file);
    }
    this.programs = new Map();
    for (const m of this.modules) if (m.program) this.programs.set(m.name, { kind: 'rpg', m, file: m.file });
    for (const c of this.cls) {
      const old = this.programs.get(c.name);
      if (old) this.diags.error('OBJ-DUP', { file: c.file, line: 1, col: 1 }, `Program ${c.name} is also built from ${old.file}`);
      this.programs.set(c.name, { kind: 'cl', c, file: c.file });
    }
  }

  collect() {
    for (const m of this.modules) {
      for (const e of m.exports) {
        const old = this.exports.get(e.external);
        if (old && !m.program && !old.m.program) this.diags.error('LINK-DUP', e.pos, `${e.name} is also exported by ${old.m.name}`);
        this.exports.set(e.external, { ...e, m });
      }
      m.service = null;
    }
  }

  serviceModules(name) {
    const dir = this.config.servicePrograms?.[name] ?? `qrpglesrc/${name.replace(/^NX/, '').toLowerCase()}`;
    return this.modules.filter((m) => !m.program && m.file.startsWith(`${dir}/`));
  }

  bind() {
    for (const b of this.binders) {
      const mods = this.serviceModules(b.name);
      b.modules = mods;
      if (!mods.length) this.diags.error('BND-MODULES', b.pos, `No module source belongs to service program ${b.name}; set servicePrograms in the configuration`);
      const have = new Map(mods.flatMap((m) => m.exports.map((e) => [e.external, { ...e, m }])));
      for (const m of mods) { m.service = b.name; if (!m.nomain) this.diags.error('BND-MODULES', { file: m.file, line: 1, col: 1 }, `Module ${m.name} of service program ${b.name} needs CTL-OPT NOMAIN`); }
      for (const s of b.current?.symbols ?? []) {
        const e = have.get(s.name);
        if (e) { e.bound = true; continue; }
        const near = [...have.keys()].find((k) => k.toUpperCase() === s.name.toUpperCase());
        this.diags.error('BND-SYMBOL', s.pos, near ? `Symbol ${s.name} differs in case from the exported name ${near}` : `No module of ${b.name} exports ${s.name}`);
      }
      const listed = new Set((b.current?.symbols ?? []).map((s) => s.name));
      // An export that only modules of the same service program use stays private to it.
      const inside = new Set(mods.flatMap((m) => m.prototypes.filter((pr) => pr.used).map((pr) => `${m.name}/${pr.sig?.external}`)));
      const usedByOther = (n, e) => mods.some((m) => m !== e.m && inside.has(`${m.name}/${n}`));
      for (const [n, e] of have) if (!listed.has(n) && !usedByOther(n, e)) this.diags.warning('BND-SYMBOL', e.pos, `${e.name} is exported by module ${e.m.name}, but ${path.basename(b.file)} does not list it and no other module of ${b.name} uses it`);
    }
    this.boundSymbols = new Map(this.binders.flatMap((b) => (b.current?.symbols ?? []).map((s) => [s.name, b.name])));
  }

  bound() {
    const system = new Set(Object.keys(this.config.systemProcedures ?? {}));
    for (const m of this.modules) {
      const called = new Map();
      for (const c of m.calls) if (c.sym.kind === 'pr' || c.sym.pr) called.set((c.sym.kind === 'pr' ? c.sym : c.sym.pr).u, c);
      for (const pr of m.prototypes) {
        const sig = pr.sig;
        if (!sig || sig.isPgm || sig.overload) continue;
        const target = this.exports.get(sig.external);
        const call = called.get(pr.u);
        if (target && target.m !== m) {
          if (target.sig) compareSignatures(this.diags, pr.pos, `Prototype ${pr.name}`, sig, target.sig, `procedure in ${target.m.file}:${target.pos.line}`);
          if (call) {
            this.edges.push({ from: m, to: target.m, proc: target.name, pos: call.pos });
            const owner = target.m.service;
            if (owner && owner !== m.service && !this.boundSymbols.has(sig.external)) this.diags.error('LINK-EXPORT', call.pos, `${target.name} is called from outside ${owner}, whose binder source does not export it`);
          }
        } else if (!target && call && !m.exports.some((e) => e.external === sig.external)) {
          if (!system.has(sig.external) && !system.has(pr.name)) this.diags.error('LINK-UNDEF', call.pos, `Procedure ${pr.name} (${sig.external}) is called, but no module exports it`);
        }
      }
    }
  }

  /**
   * CRTPGM and CRTSRVPGM in the CL sources against the calls of the modules they bind. The binder needs every service
   * program that exports a called procedure in BNDSRVPGM. It does not search those behind them.
   */
  bindings() {
    const byName = new Map(this.modules.map((m) => [m.name, m]));
    const system = new Map(Object.entries(this.config.systemProcedures ?? {}).map(([name, note]) => [name, /service program (\w+)/i.exec(note)?.[1].toUpperCase()]));
    for (const c of this.cls) {
      for (const { create, bound, pos, modules, services } of createCommands(c.src.commands)) {
        if (!bound) continue;
        const own = modules.map((n) => byName.get(n)).filter(Boolean);
        const wanted = new Map();
        const want = (service, m, proc) => { if (service && !wanted.has(service)) wanted.set(service, `${proc} for module ${m.name}`); };
        for (const m of own) {
          for (const e of this.edges) {
            if (e.from !== m || !e.to || own.includes(e.to)) continue;
            if (e.to.service) want(e.to.service, m, e.proc);
            else this.diags.error('LINK-BIND', pos, `${create} binds module ${m.name}, but not module ${e.to.name}, which exports ${e.proc}`);
          }
          for (const pr of m.prototypes) if (pr.used && pr.sig && !pr.sig.isPgm) want(system.get(pr.sig.external) ?? system.get(pr.name), m, pr.name);
        }
        for (const [service, use] of wanted) if (service !== create && !services.includes(service)) this.diags.error('LINK-BIND', pos, `${create} needs service program ${service} in BNDSRVPGM: ${use}`);
      }
    }
  }

  /**
   * Finds the program behind EXTPGM(variable): the variable is set with the procedure `ownObject` of the configuration.
   * A procedure that passes one of its parameters on to it starts the program that its caller names.
   */
  starters() {
    this.started = new Map();
    const own = this.config.ownObject?.toUpperCase();
    for (const m of this.modules) {
      const variables = new Map(m.prototypes.filter((pr) => pr.sig?.variable).map((pr) => [pr.sig.variable.u, pr.sig]));
      for (const sig of variables.values()) sig.names = [];
      if (!variables.size) continue;
      for (const part of [m.mod, ...m.mod.procs]) {
        const proc = part === m.mod ? null : part;
        walkStatements(part.stmts, (s) => {
          const sig = s.t === 'assign' ? variables.get(s.target.u) : null;
          if (!sig) return;
          const name = s.e.u === own ? s.e.args?.[0] : null;
          const parameter = proc?.sig?.parms.findIndex((p) => p.name?.toUpperCase() === name?.u) ?? -1;
          if (name?.t === 'str') sig.names.push({ name: name.v.toUpperCase(), pos: s.pos });
          else if (parameter >= 0) { sig.names.push({ parameter }); this.started.set(proc.name.toUpperCase(), { parameter, sig }); } else sig.names.push({ pos: s.pos });
        });
      }
    }
  }

  /** The library list belongs to the user. A program found through it would run with the authority of the adopting owner. */
  adopted() {
    const byName = new Map(this.modules.map((m) => [m.name, m]));
    const clByName = new Map(this.cls.map((c) => [c.name, c]));
    const seen = new Set();
    for (const { create, adopts, modules } of this.cls.flatMap((c) => createCommands(c.src.commands))) {
      if (!adopts) continue;
      const report = (pos, name) => { const key = `${pos.file}:${pos.line}`; if (!seen.has(key)) { seen.add(key); this.diags.error('LINK-LIBL', pos, `${create} adopts its owner and calls ${name} without a library`); } };
      for (const m of modules.map((n) => byName.get(n)).filter(Boolean)) {
        for (const pr of m.prototypes) {
          if (!pr.used || !pr.sig?.isPgm || m.analyzer.isMain?.({ name: pr.name })) continue;
          const { variable, names, external } = pr.sig;
          if (!variable) { if (!/^(?!\*LIBL\/)[^/]+\/./i.test(external)) report(pr.pos, external); } else if (!names.length || names.some((n) => !n.name && n.parameter === undefined)) report(names.find((n) => n.pos)?.pos ?? pr.pos, `the program in ${variable.name}`);
        }
      }
      for (const call of clByName.get(create)?.calls ?? []) if (!call.submitted && [null, '*LIBL'].includes(call.library)) report(call.pos, call.name);
    }
  }

  dynamic() {
    const isSystem = (n) => /^Q/.test(n);
    for (const m of this.modules) {
      for (const pr of m.prototypes) {
        if (!pr.sig?.isPgm) continue;
        if (pr.sig.variable) { this.variableProgram(m, pr); continue; }
        const name = (pr.sig.external ?? pr.name).toUpperCase().split('/').pop();
        if (isSystem(name)) continue;
        const p = this.programs.get(name);
        if (!p) { if (pr.used) this.diags.error('LINK-PGM', pr.pos, `Prototype ${pr.name} calls program ${name}, which has no source`); continue; }
        this.edges.push({ from: m, program: name, pos: pr.pos });
        if (p.kind === 'rpg') { const sig = p.m.mainSignature; if (sig && p.m !== m) compareSignatures(this.diags, pr.pos, `Prototype ${pr.name}`, { ...pr.sig, ret: null }, { ...sig, ret: null }, `interface of program ${name}`); }
      }
    }
    for (const c of this.cls) {
      for (const call of c.calls) {
        if (call.name.startsWith('&') || isSystem(call.name)) continue;
        const p = this.programs.get(call.name);
        if (!p) { this.diags.error('LINK-PGM', call.pos, `Program ${call.name} has no source`); continue; }
        this.edges.push({ from: c, program: call.name, pos: call.pos });
        const want = p.kind === 'cl' ? p.c.parms.map((v) => { const d = p.c.vars.get(v.v); return d && { type: d.type, len: d.len, dec: d.dec, name: d.name }; }) : (p.m.mainSignature?.parms ?? []).map((x) => ({ ...clShape(x.type), name: x.name, optional: x.options.has('*NOPASS') }));
        const min = want.filter((w) => !w?.optional).length;
        if (call.args.length < min || call.args.length > want.length) { this.diags.error('LINK-PARM', call.pos, `Program ${call.name} takes ${want.length} parameter${want.length === 1 ? '' : 's'}, found ${call.args.length}`); continue; }
        call.args.forEach((a, i) => this.clArgument(a, want[i], call.name));
      }
    }
  }

  /** The programs that a prototype with EXTPGM(variable) calls, and those that callers name to a starting procedure. */
  variableProgram(m, pr) {
    const target = (name, pos, args) => {
      const p = this.programs.get(name);
      if (!p) { this.diags.error('LINK-PGM', pos, `Prototype ${pr.name} calls program ${name}, which has no source`); return; }
      this.edges.push({ from: m, program: name, pos });
      const sig = p.kind === 'rpg' ? p.m.mainSignature : null;
      if (sig && args === undefined) compareSignatures(this.diags, pr.pos, `Prototype ${pr.name}`, { ...pr.sig, ret: null }, { ...sig, ret: null }, `interface of program ${name}`);
      if (args !== undefined && args > (sig?.parms.length ?? 0)) this.diags.error('LINK-PARM', pos, `Program ${name} takes ${sig?.parms.length ?? 0} parameters, found ${args}`);
    };
    for (const n of pr.sig.names) if (n.name) target(n.name, n.pos);
    for (const [u, { parameter, sig }] of this.started) {
      if (sig !== pr.sig) continue;
      for (const from of this.modules) for (const c of from.calls) if (c.sym.u === u && c.args[parameter]?.t === 'str') target(c.args[parameter].v.toUpperCase(), c.pos, c.args.length - 1);
    }
  }

  clArgument(a, w, program) {
    if (!w?.type || a.kind === 'unknown') return;
    const bad = (m) => this.diags.error('LINK-PARM', a.pos, `${w.name} of ${program} is ${w.type} LEN(${w.len}${w.dec ? ` ${w.dec}` : ''}), ${m}`);
    if (a.kind === 'str') { if (w.type !== '*CHAR' && w.type !== '*LGL') bad('the call passes a character constant'); else if (w.len > a.len) bad(`the constant is passed with ${a.len} bytes only`); return; }
    if (a.kind === 'num') { if (!(w.type === '*DEC' && w.len === 15 && w.dec === 5)) bad('a numeric constant is passed as *DEC LEN(15 5)'); return; }
    if (a.type !== w.type && !(a.type === '*LGL' && w.type === '*CHAR' && w.len === 1)) bad(`${a.name} is ${a.type}`);
    else if (a.type === '*CHAR' ? a.len < w.len : a.len !== w.len || (a.dec ?? 0) !== (w.dec ?? 0)) bad(`${a.name} has LEN(${a.len}${a.dec ? ` ${a.dec}` : ''})`);
  }

  /**
   * A query that locks its row must find it by columns that no program changes. Db2 for i passes over a row whose
   * uncommitted change takes it out of the search, so the caller would act on a change that may still be rolled back.
   */
  lockSearches() {
    const statements = this.modules.flatMap((m) => m.env?.embedded?.statements.map((i) => i.sql) ?? []);
    const changed = new Map();
    for (const s of statements) {
      for (const n of [s.sets, ...(s.whens ?? []).map((w) => w.sets)].filter(Boolean).flat().flatMap((x) => x.cols)) {
        const c = this.model.column(s.table, n.u);
        if (c && !changed.has(c)) changed.set(c, n);
      }
    }
    for (const { q } of statements) {
      if (!q?.exclusive) continue;
      const tables = (q.from ?? []).filter((f) => f.t === 'table');
      for (const e of columnsOf(q.where)) {
        const { u, v } = e.parts[e.parts.length - 1];
        const by = tables.map((f) => changed.get(this.model.column(f.name, u))).find(Boolean);
        if (by) this.diags.error('SQL-LOCKSEARCH', e.pos, `The row to lock is searched by ${v}, which ${by.file}:${by.line} changes; find it by its key and judge ${v} after the lock`);
      }
    }
  }

  /** SQL procedures that are external to programs of this project. */
  external() {
    for (const p of this.model.procedures) {
      if (!p.program) continue;
      const target = this.programs.get(p.program);
      if (!target) { this.diags.error('LINK-PGM', p.externalPos, `External program ${p.program} of ${p.name.name} has no source`); continue; }
      if (target.kind !== 'rpg' || !target.m.mainSignature) continue;
      const have = target.m.mainSignature.parms;
      const nulls = p.options.style === 'GENERAL WITH NULLS';
      if (have.length !== p.parms.length + (nulls ? 1 : 0)) { this.diags.error('LINK-PARM', p.pos, `${p.name.name} passes ${p.parms.length} parameters${nulls ? ' and the null indicators' : ''}, program ${p.program} takes ${have.length}`); continue; }
      const { analyzer } = target.m;
      const scope = analyzer.mod.procs.find((x) => analyzer.isMain(x))?.scope;
      p.parms.forEach((q, i) => {
        const problem = sqlShape(q.type, have[i].type);
        if (problem) this.diags.error('LINK-PARM', q.pos, `Parameter ${q.name} of ${p.name.name}: ${problem}, ${have[i].name} of program ${p.program} is ${showType(have[i].type)}`);
        if (q.mode === 'IN' && scope?.map.get(have[i].name.toUpperCase())?.written) this.diags.warning('LINK-PARM', q.pos, `${q.name} of ${p.name.name} is IN, but program ${p.program} changes ${have[i].name}; the caller does not get the value`);
      });
      if (nulls) { const t = have[have.length - 1].type; if (t && !(t.b === 'int' && t.d === 5 && (t.dim ?? 1) === p.parms.length)) this.diags.error('LINK-PARM', p.pos, `The null indicators of ${p.name.name} are int(5) dim(${p.parms.length}), program ${p.program} declares ${showType(t)}`); }
    }
  }

  layers() {
    const deps = new Map();
    for (const e of this.edges) if (e.to?.service && e.from.service && e.from.service !== e.to.service) { if (!deps.has(e.from.service)) deps.set(e.from.service, new Map()); if (!deps.get(e.from.service).has(e.to.service)) deps.get(e.from.service).set(e.to.service, e); }
    this.serviceDeps = deps;
    const done = new Set();
    const visit = (n, trail) => {
      if (trail.includes(n)) { const cycle = [...trail.slice(trail.indexOf(n)), n]; const e = deps.get(trail[trail.length - 1]).get(n); this.diags.error('LINK-CYCLE', e.pos, `Service programs bind in a circle: ${cycle.join(' -> ')}`); return; }
      if (done.has(n)) return;
      for (const t of deps.get(n)?.keys() ?? []) visit(t, [...trail, n]);
      done.add(n);
    };
    for (const n of deps.keys()) visit(n, []);
  }

  operations() {
    if (!this.contracts || !this.binders.some((b) => b.name === 'NXOPS')) return;
    const file = path.join(this.contracts, 'catalog/operations.json');
    if (!existsSync(file)) return;
    const binder = this.binders.find((b) => b.name === 'NXOPS');
    for (const o of JSON.parse(readFileSync(file, 'utf8')).operations) {
      if (o.rpg && !this.boundSymbols.has(o.rpg.toUpperCase()) && !this.boundSymbols.has(o.rpg)) this.diags.error('LINK-CONTRACT', binder.pos, `Operation ${o.code} needs procedure ${o.rpg}, which no binder source exports`);
    }
  }

  /** Error constants and message texts are copies of the error catalogue. */
  errorCatalog() {
    const file = this.contracts ? path.join(this.contracts, 'catalog/errors.json') : null;
    if (!file || !existsSync(file)) return;
    const { errors } = JSON.parse(readFileSync(file, 'utf8'));
    const prefix = this.config.errorConstantPrefix;
    const symbols = new Set(errors.map((e) => e.symbol));
    const seen = new Set();
    for (const m of prefix ? this.modules : []) {
      for (const d of m.analyzer.mod.decls) {
        if (d.t !== 'const' || !d.name?.toUpperCase().startsWith(prefix) || seen.has(`${d.pos.file}:${d.pos.line}`)) continue;
        seen.add(`${d.pos.file}:${d.pos.line}`);
        const want = d.name.toUpperCase().slice(prefix.length);
        const value = m.analyzer.decls.constValue(d.value, m.analyzer.global)?.str;
        if (!symbols.has(want)) this.diags.error('LINK-CONTRACT', d.pos, `${want} is not an error of the catalogue`);
        else if (value !== want) this.diags.error('LINK-CONTRACT', d.pos, `${d.name} has the value '${value}' instead of '${want}'`);
      }
    }
    for (const [name, language] of Object.entries(this.config.messageCatalog ?? {})) {
      const of = new Map([...this.messages.values()].filter((x) => x.file === name).map((x) => [x.id, x]));
      if (!of.size) continue;
      const any = of.values().next().value.pos;
      for (const e of errors) {
        const x = of.get(e.code);
        if (!x) this.diags.error('LINK-CONTRACT', any, `Message file ${name} has no message ${e.code}`);
        else if (x.text !== e[language]) this.diags.error('LINK-CONTRACT', x.pos, `Text of ${e.code} in ${name} differs from the catalogue: '${e[language]}'`);
        else if (this.config.messageSymbolInSecondLevel && x.second !== e.symbol) this.diags.error('LINK-CONTRACT', x.pos, `Second-level text of ${e.code} in ${name} must be ${e.symbol}`);
      }
    }
  }

  messageIds() {
    const known = new Set([...this.messages.values()].map((m) => m.id));
    if (!known.size) return;
    const own = new Set([...known].map((id) => id.slice(0, 3)));
    const check = (id, pos) => { if (own.has(id.slice(0, 3)) && !known.has(id)) this.diags.error('LINK-MESSAGE', pos, `Message ${id} is not added to a message file`); };
    for (const u of this.messageUses) check(u.id, u.pos);
    for (const d of this.displays.values()) for (const k of d.records.flatMap((r) => [...r.keywords, ...r.fields.flatMap((f) => f.keywords)])) if (['ERRMSGID', 'SFLMSGID', 'CHKMSGID', 'MSGID', 'MSGCON'].includes(k.name)) for (const a of k.args ?? []) if (/^[A-Z][A-Z0-9]{2}[0-9A-F]{4}$/.test(a.v ?? '')) check(a.v, k.pos);
  }
}

/** The CL type that matches an RPG parameter byte for byte. */
function clShape(t) {
  if (!t || t.dim) return {};
  switch (t.b) {
    case 'char': return { type: '*CHAR', len: t.len };
    case 'ind': return { type: '*LGL', len: 1 };
    case 'packed': return { type: '*DEC', len: t.d, dec: t.s ?? 0 };
    case 'int': return { type: '*INT', len: { 5: 2, 10: 4, 20: 8 }[t.d] };
    case 'uns': return { type: '*UINT', len: { 5: 2, 10: 4, 20: 8 }[t.d] };
    case 'ds': return { type: '*CHAR', len: byteSize(t) };
    case 'varchar': return { type: 'varchar', len: t.len };
    default: return {};
  }
}

/** Null when an SQL parameter has the layout of the RPG parameter, otherwise what SQL passes. */
function sqlShape(s, t) {
  if (!t) return null;
  const is = (ok, text) => (ok ? null : `SQL passes ${text}`);
  switch (s.b) {
    case 'VARCHAR': return is(t.b === 'varchar' && t.len === s.len && t.prefix !== 4, `varchar(${s.len})`);
    case 'CHAR': return is(t.b === 'char' && t.len === s.len, `char(${s.len})`);
    case 'INTEGER': return is(t.b === 'int' && t.d === 10, 'int(10)');
    case 'BIGINT': return is(t.b === 'int' && t.d === 20, 'int(20)');
    case 'SMALLINT': return is(t.b === 'int' && t.d === 5, 'int(5)');
    case 'DECIMAL': return is(t.b === 'packed' && t.d === s.len && (t.s ?? 0) === s.scale, `packed(${s.len}: ${s.scale})`);
    // A date in *ISO format occupies the same 10 characters as its text.
    case 'DATE': return is(t.b === 'date' || (t.b === 'char' && t.len === 10), 'date');
    case 'TIMESTAMP': return is(t.b === 'timestamp', 'timestamp');
    case 'CLOB': case 'BLOB': return is(t.b === 'ds' && byteSize(t) === s.len + 4, `a 4-byte length and ${s.len} bytes`);
    default: return null;
  }
}
