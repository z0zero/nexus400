import { Declarations, Scope, figurative, has, literalType, nameText, rootName } from './symbols.mjs';
import { byteSize, classOf, compatible, intermediate, isChar, isDateLike, isNum, precisionOf, sameType, showType } from './types.mjs';
import { walkExpr } from './parser.mjs';
import { CTL_VALUES } from './keywords.mjs';
import { BUILTIN_TYPES } from './biftypes.mjs';

const IND = { b: 'ind' };

/** Variables the SQL precompiler declares; embedded SQL programming, "Defining the SQLCA". */
const SQLCA = {
  SQLCODE: { b: 'int', d: 10 }, SQLCOD: { b: 'int', d: 10 }, SQLSTATE: { b: 'char', len: 5 }, SQLSTT: { b: 'char', len: 5 },
  SQLERRD: { b: 'int', d: 10, dim: 6 }, SQLER1: { b: 'int', d: 10 }, SQLER2: { b: 'int', d: 10 }, SQLER3: { b: 'int', d: 10 },
  SQLER4: { b: 'int', d: 10 }, SQLER5: { b: 'int', d: 10 }, SQLER6: { b: 'int', d: 10 }, SQLERRMC: { b: 'char', len: 70 }, SQLERM: { b: 'char', len: 70 },
  SQLERRML: { b: 'int', d: 5 }, SQLERL: { b: 'int', d: 5 }, SQLWARN: { b: 'char', len: 1, dim: 11 }, SQLWN0: { b: 'char', len: 1 },
};

/**
 * Semantic analysis of one parsed module.
 * @param {any} mod parser output
 * @param {{file: string, diags: import('../diag.mjs').Diagnostics, env: any, config: any}} opts
 */
export function analyzeModule(mod, opts) {
  return new Analyzer(mod, opts).run();
}

class Analyzer {
  constructor(mod, { file, diags, env, config }) {
    this.mod = mod;
    this.file = file;
    this.diags = diags;
    this.env = env;
    this.config = config ?? {};
    this.decls = new Declarations(diags, env);
    this.global = new Scope();
    this.calls = [];
    this.sql = [];
    this.indicators = [];
    this.formatsUsed = [];
    this.callGraph = new Map();
    this.noReturn = new Set((this.config.noReturn ?? []).map((n) => n.toUpperCase()));
    const ctl = (n) => mod.ctl.find((k) => k.name === n);
    for (const k of mod.ctl) {
      const values = CTL_VALUES[k.name];
      if (values && !k.args) diags.error('RPG-KEYWORD', k.pos, `${k.name} needs a value, one of ${values.join(', ')}`);
      if (k.name === 'NOMAIN' && k.args) diags.error('RPG-KEYWORD', k.pos, 'NOMAIN has no value');
      const seen = new Set();
      for (const a of values ? k.args ?? [] : []) {
        const v = String(a.name ?? a.v).toUpperCase();
        if (!values.includes(v)) diags.error('RPG-KEYWORD', a.pos ?? k.pos, `${v} is not a value of ${k.name}; use ${values.join(', ')}`);
        else if (seen.has(v) || seen.has(v.startsWith('*NO') ? `*${v.slice(3)}` : `*NO${v.slice(1)}`)) diags.error('RPG-KEYWORD', a.pos ?? k.pos, `${v} repeats or contradicts an earlier value of ${k.name}`);
        seen.add(v);
      }
      if (mod.ctl.find((x) => x.name === k.name) !== k) diags.error('RPG-KEYWORD', k.pos, `CTL-OPT keyword ${k.name} occurs twice`);
    }
    this.resDecPos = !!ctl('EXPROPTS')?.args?.some((a) => a.name === '*RESDECPOS');
    this.decedit = ctl('DECEDIT')?.args?.[0]?.v ?? '.';
    this.nomain = !!ctl('NOMAIN');
    this.mainKw = ctl('MAIN');
  }

  run() {
    const { mod, diags, global } = this;
    if (this.env.sql) {
      for (const [name, type] of Object.entries(SQLCA)) this.decls.declare(global, { kind: 'var', name, type, pos: { file: this.file, line: 0, col: 0 }, implicit: true, used: true });
    }
    this.decls.addAll(global, mod.decls, 'global');
    for (const p of mod.procs) this.decls.declare(global, { kind: 'proc', name: p.name, pos: p.pos, proc: p, where: 'global' });
    for (const sym of global.map.values()) this.decls.typeOf(sym);
    this.checkInitials(mod.decls, global);

    for (const p of mod.procs) this.procedureHeader(p);
    this.mainSection();
    for (const p of mod.procs) this.procedure(p);
    this.unused();
    for (const u of mod.ptfUses) {
      if (!(this.config.allowPtfFeatures ?? []).includes(u.name)) diags.warning('RPG-PTF', u.pos, `${u.name} is not in the 7.5 GA compiler; it needs a later PTF`);
    }
    return {
      analyzer: this, file: this.file, mod, global, nomain: this.nomain, calls: this.calls, sql: this.sql, indicators: this.indicators, formatsUsed: this.formatsUsed, mainSignature: this.mainSignature(),
      exports: mod.procs.filter((p) => p.export).map((p) => ({ name: p.name, external: this.externalName(p), proc: p, sig: p.sig, pos: p.pos })),
      prototypes: [...global.map.values()].filter((s) => s.kind === 'pr' || (s.kind === 'proc' && s.pr)).map((s) => (s.kind === 'pr' ? s : s.pr)),
    };
  }

  /** Parameters of the program this module can be the entry of. */
  mainSignature() {
    if (this.nomain) return null;
    if (this.mainSig) return this.mainSig;
    const main = this.mod.procs.find((p) => this.isMain(p));
    return main?.sig ?? { ret: null, parms: [] };
  }

  externalName(p) {
    const pr = this.global.map.get(p.name.toUpperCase())?.pr;
    const own = p.sig;
    const prSig = pr ? this.sigOf(pr) : null;
    if (own && p.pi?.kws.some((k) => k.name === 'EXTPROC')) return own.external ?? p.name;
    if (prSig) return prSig.external;
    return p.name.toUpperCase();
  }

  sigOf(sym) {
    if (sym.sig) return sym.sig;
    const node = sym.kind === 'proc' ? sym.proc.pi ?? sym.pr?.decl ?? { kws: [], parms: [], name: sym.name } : sym.decl;
    sym.sig = this.decls.signature(node.name ? node : { ...node, name: sym.name }, sym.scope);
    return sym.sig;
  }

  checkInitials(decls, scope) {
    for (const d of decls) {
      if (d.t !== 'var' && d.t !== 'ds') continue;
      const check = (node, type) => {
        const inz = node.kws?.find((k) => k.name === 'INZ');
        if (inz?.args) this.initial(inz, type, scope, node.name);
        if (inz && node.kws.some((k) => k.name === 'LIKEDS') && inz.args?.[0]?.name !== '*LIKEDS' && inz.args) this.diags.error('RPG-INZ', inz.pos, `INZ of ${node.name} must be *LIKEDS or have no value`);
      };
      const t = d.name ? this.decls.typeOf(scope.map.get(d.name.toUpperCase())) : null;
      check(d, t);
      if (d.t === 'ds' && !d.like) {
        const dt = t ?? this.decls.typeOf(scope.map.get(`*N@${d.pos.line}:${d.pos.col}`.toUpperCase()));
        for (const s of d.subs) if (s.t === 'subf') check(s, dt?.ds?.subs.get((s.name ?? '').toUpperCase())?.type);
      }
    }
  }

  initial(inz, type, scope, name) {
    const a = inz.args[0];
    if (!type) return;
    if (a.t === 'typed') this.typedLiteral(a);
    if (a.t === 'special' && ['*LIKEDS', '*EXTDFT', '*USER', '*SYS', '*JOB', '*DATE'].includes(a.name)) return;
    const v = this.decls.constValue(a, scope);
    if (!v) {
      if (a.t === 'name' && !scope.lookup(a.u)) this.diags.error('RPG-UNDEF', a.pos, `${a.name} is not defined`);
      else this.diags.error('RPG-INZ', a.pos, `INZ of ${name} must be known at compile time`);
      return;
    }
    if (!compatible(type, v.type)) this.diags.error('RPG-TYPE', a.pos, `INZ of ${name}: ${showType(v.type)} does not fit ${showType(type)}`);
    this.literalFit(type, v.type, a.pos, `INZ of ${name}`);
  }

  procedureHeader(p) {
    const sym = this.global.map.get(p.name.toUpperCase());
    if (!sym || sym.proc !== p) return;
    p.sig = this.decls.signature(p.pi ? { ...p.pi, name: p.name } : { kws: [], parms: [], name: p.name }, this.global);
    sym.sig = p.sig;
    if (sym.pr) {
      const pr = this.sigOf(sym.pr);
      compareSignatures(this.diags, p.pos, `Procedure interface of ${p.name}`, p.sig, pr, `prototype at ${sym.pr.pos.file}:${sym.pr.pos.line}`);
      if (!p.export && !this.isMain(p)) this.diags.warning('RPG-EXPORT', p.pos, `${p.name} has a prototype but no EXPORT keyword; other modules cannot bind to it`);
    } else if (p.export || this.isMain(p)) {
      const need = this.mod.ctl.find((k) => k.name === 'REQPREXP')?.args?.[0]?.name;
      const required = String(need).toUpperCase() === '*REQUIRE' && !p.kws?.some((k) => k.name === 'REQPROTO');
      if (this.isMain(p) && !required) return;
      this.diags[required ? 'error' : 'warning']('RPG-NOPROTO', p.pos, `${this.isMain(p) ? 'Main' : 'Exported'} procedure ${p.name} has no prototype in this module, so its callers' copy member is not checked by the compiler`);
    }
    if (p.export && this.isMain(p)) this.diags.error('RPG-MAIN', p.pos, `MAIN procedure ${p.name} cannot be exported`);
  }

  isMain(p) { return this.mainKw?.args?.[0]?.u === p.name.toUpperCase(); }

  mainSection() {
    const { mod, diags } = this;
    const cx = { scope: this.global, proc: null, ret: null, loops: 0 };
    const exec = mod.stmts.filter((s) => s.t !== 'sql' || !/^\s*(set\s+option|declare|include|whenever)\b/i.test(s.text));
    if (this.mainKw) {
      const name = this.mainKw.args?.[0];
      const sym = name ? this.global.lookup(name.u) : null;
      if (sym?.kind !== 'proc') diags.error('RPG-MAIN', this.mainKw.pos, `MAIN procedure ${name?.name ?? ''} is not defined in this module`);
      else sym.used = true;
    }
    if (mod.mainPi) {
      if (this.nomain || this.mainKw) diags.error('RPG-MAIN', mod.mainPi.pos, 'A program with NOMAIN or MAIN cannot have a procedure interface in the main section');
      const sig = this.decls.signature({ ...mod.mainPi, name: mod.mainPi.name ?? 'main' }, this.global);
      this.mainSig = sig;
      for (const parm of sig.parms) if (parm.name) this.decls.declare(this.global, { kind: 'var', name: parm.name, pos: parm.pos, type: parm.type, parm, where: 'parm', used: true });
    }
    if ((this.nomain || this.mainKw) && exec.length) diags.error('RPG-MAIN', exec[0].pos, `Calculations are not allowed in the main section of a module with ${this.nomain ? 'NOMAIN' : 'MAIN'}`);
    if (!this.nomain && !this.mainKw && !exec.length) diags.error('RPG-MAIN', { file: this.file, line: 1, col: 1 }, 'Module has neither NOMAIN, MAIN nor calculations; the cycle would loop');
    this.subroutines(mod.stmts, cx);
    this.body(mod.stmts, cx);
    if (!this.nomain && !this.mainKw && exec.length) {
      let ends = false;
      const look = (stmts) => walkStatements(stmts, (s) => {
        if (s.t === 'return') ends = true;
        if (s.t === 'assign' && s.target.name === '*INLR') ends = true;
      });
      look(mod.stmts);
      if (!ends) diags.error('RPG-LR', exec[0].pos, 'Cycle-main program neither sets *INLR nor returns, so it would loop');
    }
  }

  procedure(p) {
    const scope = new Scope(this.global, p);
    const sig = p.sig ?? { ret: null, parms: [] };
    for (const parm of sig.parms) {
      if (parm.name) this.decls.declare(scope, { kind: 'var', name: parm.name, pos: parm.pos, type: parm.type, parm, where: 'parm' });
    }
    this.decls.addAll(scope, p.decls, 'local');
    for (const sym of scope.map.values()) this.decls.typeOf(sym);
    this.checkInitials(p.decls, scope);
    const cx = { scope, proc: p, ret: sig.ret, loops: 0 };
    this.subroutines(p.stmts, cx);
    this.body(p.stmts, cx);
    if (p.onExit) {
      if (p.onExit.target) this.requireInd(p.onExit.target, cx, 'ON-EXIT status');
      this.body(p.onExit.stmts, { ...cx, onExit: true });
    }
    let hasReturnValue = false;
    walkStatements(p.stmts, (s) => { if (s.t === 'return' && s.e) hasReturnValue = true; });
    if (sig.ret && !hasReturnValue) this.diags.error('RPG-RETURN', p.pos, `${p.name} returns ${showType(sig.ret)} but has no RETURN with a value`);
    else if (sig.ret && this.fallsThrough(p.stmts)) this.diags.error('RPG-RETURN', p.endPos ?? p.pos, `${p.name} can reach END-PROC without RETURN`);
    p.scope = scope;
    for (const sym of scope.map.values()) {
      if (sym.used || sym.implicit || sym.unnamed) continue;
      if (sym.where === 'parm') this.diags.info('RPG-UNUSED', sym.pos, `Parameter ${sym.name} of ${p.name} is not used`);
      else if (sym.kind === 'var' || sym.kind === 'const') {
        if (sym.subOf ? false : !(sym.isDs && !sym.qualified && sym.decl.subs.some((s) => s.name && scope.map.get(s.name.toUpperCase())?.used))) this.diags.warning('RPG-UNUSED', sym.pos, `${sym.name} in ${p.name} is never used`);
      }
    }
  }

  unused() {
    for (const sym of this.global.map.values()) {
      if (sym.used || sym.implicit) continue;
      const own = sym.pos?.file === this.file;
      if (sym.kind === 'proc' && !sym.proc.export && !this.isMain(sym.proc)) this.diags.warning('RPG-UNUSED', sym.pos, `Procedure ${sym.name} is neither exported nor called`);
      else if (own && (sym.kind === 'var' || sym.kind === 'const') && !sym.subOf && !sym.unnamed) {
        if (sym.isDs && !sym.qualified && sym.decl.subs.some((s) => s.name && this.global.map.get(s.name.toUpperCase())?.used)) continue;
        if (sym.isDs && sym.decl.kws.some((k) => k.name === 'PSDS')) continue;
        this.diags.warning('RPG-UNUSED', sym.pos, `${sym.name} is never used`);
      }
    }
  }

  subroutines(stmts, cx) {
    walkStatements(stmts, (s, depth) => {
      if (s.t !== 'begsr' || !s.name) return;
      if (depth > 0) this.diags.error('RPG-BLOCK', s.pos, `Subroutine ${s.name} is nested inside another group`);
      const u = s.name.toUpperCase();
      if (cx.scope.subroutines.has(u)) this.diags.error('RPG-DUP', s.pos, `Subroutine ${s.name} is already defined`);
      cx.scope.subroutines.set(u, { stmt: s, used: false });
    });
    const calls = [];
    walkStatements(stmts, (s) => { if (s.t === 'exsr') calls.push(s); });
    for (const c of calls) {
      const sr = cx.scope.subroutines.get(c.name.toUpperCase());
      if (!sr) this.diags.error('RPG-UNDEF', c.namePos, `Subroutine ${c.name} is not defined`);
      else sr.used = true;
    }
    for (const [u, sr] of cx.scope.subroutines) if (!sr.used && u !== '*INZSR' && u !== '*PSSR') this.diags.warning('RPG-UNUSED', sr.stmt.pos, `Subroutine ${sr.stmt.name} is never called`);
  }

  body(stmts, cx) {
    const seen = cx.seenBegsr ?? false;
    let dead = null;
    let subr = seen;
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      if (dead && s.t !== 'begsr') {
        this.diags.warning('RPG-DEAD', s.pos, `Statement cannot be reached after ${dead.t.toUpperCase()} on line ${dead.pos.line}`);
        dead = null;
      }
      if (s.t === 'begsr') subr = true;
      else if (subr) { this.diags.error('RPG-ORDER', s.pos, 'Calculation after the first subroutine'); subr = false; }
      this.statement(s, cx, stmts, i);
      if (s.t === 'return' || s.t === 'leave' || s.t === 'iter' || s.t === 'leavesr') dead = s;
    }
  }

  statement(s, cx, siblings, index) {
    const d = this.diags;
    switch (s.t) {
      case 'assign': this.assign(s, cx); break;
      case 'call': this.callStatement(s, cx); break;
      case 'if':
        for (const b of s.branches) { this.requireInd(b.cond, cx, 'IF condition'); this.body(b.body, { ...cx, outer: [siblings, index, cx.outer] }); }
        if (s.otherwise) this.body(s.otherwise, { ...cx, outer: [siblings, index, cx.outer] });
        break;
      case 'dow': case 'dou':
        this.requireInd(s.cond, cx, `${s.t.toUpperCase()} condition`);
        this.body(s.body, { ...cx, loops: cx.loops + 1, outer: [siblings, index, cx.outer], loop: s });
        break;
      case 'for': {
        const t = this.lvalue(s.index, cx, 'FOR index');
        if (t && (!isNum(t) || (t.s ?? 0) > 0)) d.error('RPG-TYPE', s.index.pos, `FOR index ${nameText(s.index)} must be numeric with zero decimals, it is ${showType(t)}`);
        for (const [e, what] of [[s.from, 'start'], [s.by, 'increment'], [s.to, 'limit']]) {
          if (!e) continue;
          const et = this.expr(e, cx);
          if (et && (!isNum(et) || (precisionOf(et)?.s ?? 0) > 0)) d.error('RPG-TYPE', e.pos, `FOR ${what} must be numeric with zero decimals, it is ${showType(et)}`);
        }
        if (s.by && Number(this.decls.constValue(s.by, cx.scope)?.num) === 0) d.error('RPG-LITERAL', s.by.pos, 'FOR with an increment of 0 never ends');
        this.body(s.body, { ...cx, loops: cx.loops + 1, outer: [siblings, index, cx.outer], loop: s });
        break;
      }
      case 'foreach': {
        const t = this.lvalue(s.item, cx, 'FOR-EACH item');
        const l = this.expr(s.list, cx);
        if (l && !l.dim && l.b !== 'enum') d.error('RPG-TYPE', s.list?.pos, 'FOR-EACH needs an array, %LIST, %SUBARR or an enumeration after IN');
        else if (t && l && l.b !== 'enum' && !compatible(t, { ...l, dim: undefined })) d.error('RPG-TYPE', s.item.pos, `FOR-EACH item is ${showType(t)} but the elements are ${showType({ ...l, dim: undefined })}`);
        this.body(s.body, { ...cx, loops: cx.loops + 1, outer: [siblings, index, cx.outer], loop: s });
        break;
      }
      case 'select': {
        const subject = s.subject ? this.expr(s.subject, cx) : null;
        for (const w of s.whens) {
          if (w.kind === 'WHEN') {
            if (s.subject) d.error('RPG-SYNTAX', w.pos, 'WHEN cannot be used when SELECT has an operand; use WHEN-IS or WHEN-IN');
            this.requireInd(w.cond, cx, 'WHEN condition');
          } else {
            const t = this.expr(w.cond, cx);
            if (subject && t && w.kind === 'WHEN-IS' && !compatible(subject, t)) d.error('RPG-TYPE', w.pos, `WHEN-IS compares ${showType(subject)} with ${showType(t)}`);
          }
          this.body(w.body, { ...cx, outer: [siblings, index, cx.outer] });
        }
        if (s.other) this.body(s.other, { ...cx, outer: [siblings, index, cx.outer] });
        break;
      }
      case 'monitor':
        this.body(s.body, { ...cx, outer: [siblings, index, cx.outer] });
        for (const h of s.handlers) {
          for (const c of h.codes) if (c.t === 'name') this.expr(c, cx);
          if (!h.body.length) d.warning('RPG-EMPTY', h.pos, 'Empty error handler hides the failure');
          this.body(h.body, { ...cx, outer: [siblings, index, cx.outer] });
        }
        break;
      case 'begsr': this.body(s.body, { ...cx, loops: 0, inSubr: true, seenBegsr: false }); break;
      case 'exsr': if (cx.onExit) d.error('RPG-ONEXIT', s.pos, 'EXSR is not allowed in an ON-EXIT section'); break;
      case 'leave': case 'iter': if (!cx.loops) d.error('RPG-BLOCK', s.pos, `${s.t.toUpperCase()} outside a loop`); break;
      case 'leavesr': if (!cx.inSubr) d.error('RPG-BLOCK', s.pos, 'LEAVESR outside a subroutine'); break;
      case 'return': this.returnStatement(s, cx); break;
      case 'evalcorr': {
        const a = this.lvalue(s.target, cx, 'EVAL-CORR target');
        const b = this.expr(s.e, cx);
        for (const [t, e] of [[a, s.target], [b, s.e]]) if (t && t.b !== 'ds') d.error('RPG-TYPE', e.pos, `EVAL-CORR needs data structures, ${nameText(e)} is ${showType(t)}`);
        break;
      }
      case 'op': this.operation(s, cx); break;
      case 'sql': {
        const info = { stmt: s, scope: cx.scope, proc: cx.proc, siblings, index, outer: cx.outer, loop: cx.loop };
        this.sql.push(info);
        if (this.env.sqlStatement) this.env.sqlStatement(this, info);
        else d.error('SQL-EXEC', s.pos, 'EXEC SQL is only valid in SQLRPGLE source');
        break;
      }
      default: d.error('RPG-UNSUPPORTED', s.pos, `Statement kind ${s.t} is not analysed`);
    }
  }

  returnStatement(s, cx) {
    if (cx.onExit) this.diags.warning('RPG-ONEXIT', s.pos, 'RETURN in an ON-EXIT section replaces the value of the procedure');
    if (!s.e) {
      if (cx.ret) this.diags.error('RPG-RETURN', s.pos, `RETURN needs a value: ${cx.proc.name} returns ${showType(cx.ret)}`);
      return;
    }
    if (!cx.ret) {
      this.expr(s.e, cx);
      this.diags.error('RPG-RETURN', s.pos, `RETURN has a value but ${cx.proc?.name ?? 'the main section'} does not declare one`);
      return;
    }
    const t = this.expr(s.e, { ...cx, minDec: this.minDecimals(cx.ret, s.ext) });
    this.checkAssign(cx.ret, t, s.e, s.ext, s.pos, `RETURN value of ${cx.proc.name}`);
  }

  minDecimals(target, ext) {
    if (!this.resDecPos && !ext.includes('R')) return 0;
    if (ext.includes('M')) return 0;
    const p = precisionOf(target);
    return p ? Math.min(p.s + (ext.includes('H') ? 1 : 0), 63) : 0;
  }

  assign(s, cx) {
    const target = this.lvalue(s.target, cx, 'assignment target');
    const op = s.op === '=' ? null : s.op.slice(0, -1);
    const inner = { ...cx, minDec: this.minDecimals(target, s.ext) };
    let t = this.expr(s.e, inner);
    if (op && target && t) t = this.binaryType({ op, l: s.target, r: s.e, pos: s.pos }, target, t, inner);
    if (s.ext.includes('H') && target && !isNum(target)) this.diags.error('RPG-EXTENDER', s.pos, `Half-adjust needs a numeric target, ${nameText(s.target)} is ${showType(target)}`);
    if (s.right && target && target.b !== 'char') this.diags.error('RPG-TYPE', s.pos, 'EVALR needs a fixed-length character target');
    this.checkAssign(target, t, s.e, s.ext, s.pos, `Assignment to ${targetText(s.target)}`);
  }

  checkAssign(target, from, e, ext, pos, what) {
    if (!target || !from) return;
    const d = this.diags;
    if (from.dim && !target.dim) { d.error('RPG-TYPE', pos, `${what}: an array cannot be assigned to a single field`); return; }
    if (!compatible(target, from)) { d.error('RPG-TYPE', pos, `${what}: ${showType(from)} is not compatible with ${showType(target)}`); return; }
    if (target.b === 'ds' && from.b === 'ds' && target.ds.root !== from.ds.root) d.warning('RPG-DSASSIGN', pos, `${what}: the structures have different definitions, so bytes are moved without conversion`);
    if (target.b === 'ind' && from.b === 'char' && from.len > 1) d.error('RPG-TYPE', pos, `${what}: ${showType(from)} is not an indicator value`);
    if (this.literalFit(target, from, pos, what)) return;
    const tp = precisionOf(target);
    const fp = precisionOf(from);
    if (tp && fp && target.b !== 'float' && from.b !== 'numlit' && fp.s > tp.s && !ext.includes('H') && !explicitConversion(e)) {
      d.warning('RPG-DECTRUNC', pos, `${what}: ${fp.s} decimals are truncated to ${tp.s} without half-adjust; use EVAL(H), %DECH or an explicit %DEC`);
    }
  }

  /** Reports a literal that cannot be held by its target. */
  literalFit(target, from, pos, what) {
    if (from.lit === undefined || !target) return false;
    if (typeof from.lit === 'string' && from.b === 'char' && target.len !== undefined && isChar(target)) {
      if (from.lit.length > target.len) this.diags.error('RPG-TRUNC', pos, `${what}: literal of ${from.lit.length} characters is truncated to ${target.len}`);
      return true;
    }
    if (target.b === 'ind' && from.b === 'char' && !['0', '1'].includes(from.lit)) { this.diags.error('RPG-TYPE', pos, `${what}: an indicator can hold only '0' or '1'`); return true; }
    if (from.b === 'numlit') {
      if (target.b === 'int' || target.b === 'uns') {
        const bits = { 3: 8n, 5: 16n, 10: 32n, 20: 64n }[target.d];
        if (from.s > 0 && /\.\d*[1-9]/.test(from.lit)) this.diags.error('RPG-TRUNC', pos, `${what}: literal ${from.lit} loses its decimals in ${showType(target)}`);
        else if (bits) {
          const v = BigInt(from.lit.split('.')[0] || '0');
          const max = target.b === 'uns' ? (1n << bits) - 1n : (1n << (bits - 1n)) - 1n;
          const min = target.b === 'uns' ? 0n : -(1n << (bits - 1n));
          if (v > max || v < min) this.diags.error('RPG-TRUNC', pos, `${what}: literal ${from.lit} does not fit ${showType(target)}`);
        }
        return true;
      }
      const tp = precisionOf(target);
      if (tp) {
        if (from.d - from.s > tp.d - tp.s) this.diags.error('RPG-TRUNC', pos, `${what}: literal ${from.lit} does not fit ${showType(target)}`);
        else if (from.s > tp.s && new RegExp(`\\.\\d{${tp.s}}\\d*[1-9]`).test(from.lit)) this.diags.error('RPG-TRUNC', pos, `${what}: literal ${from.lit} loses decimals in ${showType(target)}`);
        return true;
      }
    }
    return false;
  }

  /** Type of something that is written to. */
  lvalue(e, cx, what) {
    if (!e) return null;
    const d = this.diags;
    if (e.t === 'special') {
      if (/^\*IN(\d\d|LR|RT|U[1-8]|H[1-9]|L[1-9]|KA)?$/.test(e.name)) { this.indicatorUse(e, true); return IND; }
      d.error('RPG-TARGET', e.pos, `${e.name} cannot be changed`);
      return null;
    }
    if (e.t === 'bif') {
      if (!['%SUBST', '%LEN', '%STR', '%SUBARR', '%NULLIND', '%OCCUR', '%BITAND'].includes(e.name)) { d.error('RPG-TARGET', e.pos, `${e.name} cannot be the ${what}`); return null; }
      const inner = this.lvalue(e.args[0], cx, what);
      for (const a of e.args.slice(1)) this.expr(a, cx);
      if (e.name === '%LEN') { if (inner && inner.b !== 'varchar') d.error('RPG-TARGET', e.pos, `%LEN can be set only for a varying-length field, ${nameText(e.args[0])} is ${showType(inner)}`); return { b: 'uns', d: 10 }; }
      if (e.name === '%NULLIND') return IND;
      if (e.name === '%SUBARR') return inner;
      return { b: 'char', len: inner?.len ?? 1 };
    }
    if (e.t !== 'name' && e.t !== 'sub') { d.error('RPG-TARGET', e.pos, `${what} must be a variable`); return null; }
    const sym = this.lookup(rootName(e), e, cx);
    if (!sym) return null;
    if (sym.kind === 'const' || sym.kind === 'enum') { d.error('RPG-TARGET', e.pos, `Constant ${sym.name} cannot be changed`); return null; }
    if (sym.kind !== 'var' && sym.kind !== 'field') { d.error('RPG-TARGET', e.pos, `${sym.name} is not a variable`); return null; }
    if (sym.parm?.pass === 'const') d.error('RPG-TARGET', e.pos, `Parameter ${sym.name} is CONST and cannot be changed`);
    if (sym.isConst) d.error('RPG-TARGET', e.pos, `${sym.name} is CONST and cannot be changed`);
    const t = this.reference(e, cx);
    sym.written = true;
    sym.writes = (sym.writes ?? 0) + 1;
    return t;
  }

  lookup(u, e, cx) {
    const sym = cx.scope.lookup(u);
    if (!sym) { this.diags.error('RPG-UNDEF', rootNode(e).pos, `${rootNode(e).name} is not defined`); return null; }
    return sym;
  }

  /** Type of a variable reference with optional indexes and subfields. */
  reference(e, cx) {
    const d = this.diags;
    if (e.t === 'sub') {
      const enumSym = e.base.t === 'name' && !e.base.args ? cx.scope.lookup(e.base.u) : null;
      if (enumSym?.kind === 'enum') {
        enumSym.used = true;
        const c = enumSym.consts.get(e.u);
        if (!c) { d.error('RPG-UNDEF', e.pos, `Enumeration ${enumSym.name} has no constant ${e.name}`); return null; }
        return this.decls.typeOf(c);
      }
      const base = this.reference(e.base, cx);
      if (!base) return null;
      if (base.b !== 'ds') { d.error('RPG-TYPE', e.pos, `${nameText(e.base)} is ${showType(base)}, it has no subfields`); return null; }
      if (base.dim) d.error('RPG-INDEX', e.pos, `${nameText(e.base)} is an array and needs an index before .${e.name}`);
      const sub = base.ds.subs.get(e.u);
      if (!sub) { d.error('RPG-UNDEF', e.pos, `${nameText(e.base)} has no subfield ${e.name}`); return null; }
      return this.indexed(sub.type, e, cx);
    }
    const sym = this.lookup(e.u, e, cx);
    if (!sym) return null;
    sym.used = true;
    if (sym.subOf) sym.subOf.used = true;
    if (sym.template) { d.error('RPG-TEMPLATE', e.pos, `${sym.name} is a TEMPLATE and has no storage`); return null; }
    if (sym.isDs && sym.unnamed) return null;
    const t = this.decls.typeOf(sym);
    if (sym.kind === 'field') this.env.fieldUse?.(sym, e);
    return this.indexed(t, e, cx);
  }

  indexed(t, e, cx) {
    if (!t || !e.args) return t;
    if (!t.dim) { this.diags.error('RPG-INDEX', e.pos, `${nameText(e)} is ${showType(t)}, not an array or a procedure`); return null; }
    if (e.args.length !== 1) { this.diags.error('RPG-INDEX', e.pos, `${nameText(e)} takes one index`); return null; }
    const a = e.args[0];
    if (a.t === 'star') return t;
    const it = this.expr(a, cx);
    if (it && (!isNum(it) || (precisionOf(it)?.s ?? 0) > 0)) this.diags.error('RPG-INDEX', a.pos, `Index of ${nameText(e)} must be numeric with zero decimals, it is ${showType(it)}`);
    const lit = this.decls.constValue(a, cx.scope);
    if (lit?.num !== undefined && (Number(lit.num) < 1 || (t.dim && Number(lit.num) > t.dim))) this.diags.error('RPG-INDEX', a.pos, `Index ${lit.num} of ${nameText(e)} is outside 1 to ${t.dim}`);
    return { ...t, dim: undefined, varying: undefined };
  }

  requireInd(e, cx, what) {
    if (!e) return;
    const t = this.expr(e, cx);
    if (!t) return;
    const c = classOf(t);
    if (c === 'ind' || (t.b === 'char' && t.len === 1 && t.lit !== undefined && ['0', '1'].includes(t.lit))) return;
    this.diags.error('RPG-TYPE', e.pos, `${what} must be an indicator expression, it is ${showType(t)}`);
  }

  indicatorUse(e, write = false) {
    const m = /^\*IN(\d\d)$/.exec(e.name);
    if (m) this.indicators.push({ n: Number(m[1]), pos: e.pos, write });
  }

  expr(e, cx) {
    if (!e) return null;
    const d = this.diags;
    switch (e.t) {
      case 'num': {
        const t = literalType(e.v);
        if (t.b === 'float') d.error('RPG-FLOAT', e.pos, `Floating point literal ${e.v} is not used for money, rates or accruals`);
        else if (t.d > 63) d.error('RPG-SIZE', e.pos, `Literal has ${t.d} digits, the maximum is 63`);
        return t;
      }
      case 'str': return { b: 'char', len: e.v.length, lit: e.v };
      case 'typed': return this.typedLiteral(e);
      case 'special': return this.special(e, cx);
      case 'paren': return this.expr(e.e, cx);
      case 'star': d.error('RPG-SYNTAX', e.pos, '"*" is only valid as an array index'); return null;
      case 'un': {
        const t = this.expr(e.e, cx);
        if (!t) return null;
        if (e.op === 'NOT') {
          if (classOf(t) !== 'ind') { d.error('RPG-TYPE', e.pos, `NOT needs an indicator, found ${showType(t)}; NOT binds tighter than comparison operators, so parenthesise the condition`); return IND; }
          return IND;
        }
        if (!isNum(t)) { d.error('RPG-TYPE', e.pos, `Unary ${e.op} needs a number, found ${showType(t)}`); return null; }
        if (t.b === 'numlit' && e.op === '-') return literalType(t.lit.startsWith('-') ? t.lit.slice(1) : `-${t.lit}`);
        return t.b === 'uns' ? { b: 'int', d: t.d } : t;
      }
      case 'bin': {
        const inner = COMPARISONS.has(e.op) ? { ...cx, comparing: true } : cx;
        const l = this.expr(e.l, inner);
        const r = this.expr(e.r, inner);
        return this.binaryType(e, l, r, cx);
      }
      case 'bif': return this.builtin(e, cx);
      case 'sub': return this.reference(e, cx);
      case 'name': {
        const sym = cx.scope.lookup(e.u);
        if (!sym) { d.error('RPG-UNDEF', e.pos, `${e.name} is not defined`); return null; }
        sym.used = true;
        if (sym.kind === 'proc' || sym.kind === 'pr') {
          if (!e.args) d.warning('RPG-CALL', e.pos, `${sym.name} is called without "()"`);
          const sig = this.call(e, sym, cx);
          if (sig && !sig.ret) { d.error('RPG-CALL', e.pos, `${sym.name} does not return a value`); return null; }
          return sig?.ret ?? null;
        }
        if (sym.kind === 'const') {
          if (e.args) d.error('RPG-INDEX', e.pos, `Constant ${sym.name} is not an array or a procedure`);
          return this.decls.typeOf(sym);
        }
        if (sym.kind === 'enum') return { b: 'enum', sym };
        if (sym.kind === 'file' || sym.kind === 'format') return { b: sym.kind, sym };
        return this.reference(e, cx);
      }
      default: d.error('RPG-UNSUPPORTED', e.pos, `Expression kind ${e.t} is not analysed`); return null;
    }
  }

  typedLiteral(e) {
    const bad = (m) => this.diags.error('RPG-LITERAL', e.pos, m);
    if (e.kind === 'D') { if (!validDate(e.v)) bad(`D'${e.v}' is not a valid ISO date`); return { b: 'date', lit: undefined }; }
    if (e.kind === 'T') { if (!/^([01]\d|2[0-4])\.[0-5]\d\.[0-5]\d$/.test(e.v)) bad(`T'${e.v}' is not a valid ISO time`); return { b: 'time' }; }
    if (e.kind === 'Z') { if (!/^\d{4}-\d\d-\d\d-\d\d\.\d\d\.\d\d(\.\d{0,12})?$/.test(e.v) || !validDate(e.v.slice(0, 10))) bad(`Z'${e.v}' is not a valid timestamp`); return { b: 'timestamp', tz: 6 }; }
    if (e.kind === 'X') { if (e.v.length % 2 || !/^[0-9A-F]*$/i.test(e.v)) bad(`X'${e.v}' is not a valid hexadecimal literal`); return { b: 'char', len: e.v.length / 2 }; }
    bad(`Literal type ${e.kind} is outside the subset this project uses`);
    return null;
  }

  special(e, cx) {
    const f = figurative(e);
    if (f) return f;
    if (e.name === '*IN' && e.args) { const t = this.expr(e.args[0], cx); if (t && !isNum(t)) this.diags.error('RPG-INDEX', e.pos, 'Index of *IN must be numeric'); return IND; }
    if (/^\*IN(\d\d|LR|RT|U[1-8]|H[1-9]|L[1-9])$/.test(e.name)) { this.indicatorUse(e); return IND; }
    if (e.name === '*OMIT') return { b: 'omit' };
    if (['*DATE', '*YEAR', '*MONTH', '*DAY'].includes(e.name)) { this.diags.error('RPG-CLOCK', e.pos, `${e.name} reads the job date; business dates come from the business day table`); return { b: 'zoned', d: 8, s: 0 }; }
    this.diags.error('RPG-SPECIAL', e.pos, `${e.name} is not valid in this expression`);
    return null;
  }

  binaryType(e, l, r, cx) {
    const d = this.diags;
    if (!l || !r) return ['+', '-', '*', '/', '**'].includes(e.op) ? null : IND;
    if (e.op === 'AND' || e.op === 'OR') {
      for (const [t, x] of [[l, e.l], [r, e.r]]) if (classOf(t) !== 'ind') d.error('RPG-TYPE', x.pos, `${e.op} needs indicators, found ${showType(t)}`);
      return IND;
    }
    if (e.op === 'IN') {
      if (r.b === 'range' || r.b === 'enum') return IND;
      if (!r.dim) d.error('RPG-TYPE', e.pos, 'IN needs an array, %LIST, %RANGE or an enumeration on its right');
      else if (!compatible(l, { ...r, dim: undefined })) d.error('RPG-TYPE', e.pos, `IN compares ${showType(l)} with elements of ${showType(r)}`);
      return IND;
    }
    if (['=', '<>', '<', '>', '<=', '>='].includes(e.op)) {
      if (!compatible(l, r)) d.error('RPG-TYPE', e.pos, `Comparison of ${showType(l)} with ${showType(r)}`);
      else if (r.lit !== undefined && r.b === 'char' && l.b === 'char' && typeof r.lit === 'string' && r.lit.trimEnd().length > l.len) d.warning('RPG-COMPARE', e.pos, `Literal '${r.lit}' is longer than ${showType(l)}, the comparison can never be equal`);
      return IND;
    }
    if (l.b === 'enum' || r.b === 'enum') { d.error('RPG-TYPE', e.pos, 'An enumeration name is not a value; use one of its constants'); return null; }
    if (e.op === '+' && isChar(l) && isChar(r)) return concat(l, r);
    if (e.op === '+' && ((isChar(l) && r.fig) || (l.fig && isChar(r)))) { d.error('RPG-TYPE', e.pos, 'A figurative constant cannot be concatenated'); return null; }
    if ((e.op === '+' || e.op === '-') && isDateLike(l) && r.b === 'duration') return { ...l };
    if (e.op === '+' && l.b === 'duration' && isDateLike(r)) return { ...r };
    if (e.op === '-' && isDateLike(l) && isDateLike(r)) { d.error('RPG-TYPE', e.pos, 'Dates cannot be subtracted with "-"; use %DIFF'); return null; }
    if ((e.op === '+' || e.op === '-') && l.b === 'ptr') return { b: 'ptr' };
    const lp = isNum(l) || l.b === 'duration' ? precisionOf(l) : null;
    const rp = isNum(r) || r.b === 'duration' ? precisionOf(r) : null;
    if (!(isNum(l) || l.b === 'duration') || !(isNum(r) || r.b === 'duration')) {
      const hint = e.op === '+' && (isChar(l) || isChar(r)) ? '; convert the number with %CHAR or %EDITC' : '';
      d.error('RPG-TYPE', e.pos, `Operator ${e.op} cannot combine ${showType(l)} and ${showType(r)}${hint}`);
      return null;
    }
    if (l.b === 'float' || r.b === 'float' || e.op === '**') {
      if (e.op === '**') d.error('RPG-FLOAT', e.pos, 'Operator ** gives a floating point result');
      return { b: 'float', d: 8 };
    }
    const intLike = (t) => t.b === 'int' || t.b === 'uns' || (t.b === 'numlit' && t.s === 0 && t.d <= 18);
    if (intLike(l) && intLike(r) && e.op !== '/') return { b: 'int', d: 20 };
    const minDec = cx?.minDec ?? 0;
    const p = intermediate(e.op, lp, rp, minDec);
    if (e.op !== '/' && p.s < p.natural) d.warning('RPG-PRECISION', e.pos, `Intermediate result of ${e.op} keeps ${p.s} of ${p.natural} decimals (packed ${p.d}:${p.s})`);
    if (e.op === '/' && p.s < 6) d.warning('RPG-PRECISION', e.pos, `Division result keeps only ${p.s} decimals (packed ${p.d}:${p.s}); convert the divisor or dividend with %DEC, or use EXPROPTS(*RESDECPOS)`);
    return { b: 'packed', d: p.d, s: p.s };
  }

  builtin(e, cx) {
    const h = BUILTIN_TYPES[e.name];
    if (!h) { this.diags.error('RPG-UNSUPPORTED', e.pos, `${e.name} is outside the subset this project uses`); return null; }
    return h({
      e, args: e.args, cx, d: this.diags, a: this,
      type: (i, opts) => (e.args[i] ? this.expr(e.args[i], opts ? { ...cx, ...opts } : cx) : null),
      error: (m, pos = e.pos) => { this.diags.error('RPG-BIFTYPE', pos, m); return null; },
      constInt: (i, what) => (e.args[i] ? this.decls.constInt(e.args[i], cx.scope, what) : null),
    });
  }

  callStatement(s, cx) {
    const e = s.e;
    if (e.t !== 'name') { this.diags.error('RPG-CALL', e.pos, 'CALLP needs a procedure name'); return; }
    const sym = this.lookup(e.u, e, cx);
    if (!sym) return;
    sym.used = true;
    if (sym.kind !== 'proc' && sym.kind !== 'pr') { this.diags.error('RPG-CALL', e.pos, `${sym.name} is not a procedure`); return; }
    const sig = this.call(e, sym, cx);
    if (sig?.ret) this.diags.warning('RPG-IGNORED', e.pos, `Return value of ${sym.name} (${showType(sig.ret)}) is ignored`);
  }

  call(e, sym, cx) {
    let sig = this.sigOf(sym);
    const args = e.args ?? [];
    if (sig.overload) {
      const candidates = sig.overload.map((o) => this.global.lookup(o.u)).filter(Boolean);
      const types = args.map((a) => this.expr(a, cx));
      const fits = candidates.filter((c) => {
        const cs = this.sigOf(c);
        const min = cs.parms.filter((p) => !p.options.has('*NOPASS')).length;
        return args.length >= min && args.length <= cs.parms.length && cs.parms.every((p, i) => i >= args.length || compatible(p.type, types[i]));
      });
      if (fits.length !== 1) { this.diags.error('RPG-CALL', e.pos, `Call of overloaded ${sym.name} matches ${fits.length} of ${candidates.length} prototypes`); return null; }
      sym = fits[0];
      sym.used = true;
      sig = this.sigOf(sym);
    }
    this.calls.push({ sym, name: sym.name, sig, pos: e.pos, caller: cx.proc, args, argCount: args.length, file: this.file });
    const min = sig.parms.filter((p) => !p.options.has('*NOPASS')).length;
    if (args.length < min || args.length > sig.parms.length) {
      this.diags.error('RPG-ARITY', e.pos, `${sym.name} takes ${min === sig.parms.length ? min : `${min} to ${sig.parms.length}`} parameter${sig.parms.length === 1 ? '' : 's'}, found ${args.length}`);
    }
    args.forEach((a, i) => { if (sig.parms[i]) this.argument(a, sig.parms[i], sym, i, cx); else this.expr(a, cx); });
    return sig;
  }

  argument(a, p, sym, i, cx) {
    const d = this.diags;
    const what = `Parameter ${i + 1}${p.name ? ` (${p.name})` : ''} of ${sym.name}`;
    if (a.t === 'special' && a.name === '*OMIT') {
      if (!p.options.has('*OMIT')) d.error('RPG-ARG', a.pos, `${what} does not have OPTIONS(*OMIT)`);
      return;
    }
    if (p.pass === 'ref') {
      if (a.t !== 'name' && a.t !== 'sub') {
        this.expr(a, cx);
        d.error('RPG-ARG', a.pos, `${what} is passed by reference and needs a variable`);
        return;
      }
      const root = cx.scope.lookup(rootName(a));
      if (root && (root.kind === 'const' || root.kind === 'enum' || root.kind === 'proc' || root.kind === 'pr')) { d.error('RPG-ARG', a.pos, `${what} is passed by reference, ${root.name} is not a variable`); root.used = true; return; }
      if (root?.parm?.pass === 'const') { d.error('RPG-ARG', a.pos, `${what} is passed by reference, but ${root.name} is a CONST parameter of the caller`); }
      const t = this.lvalue(a, cx, 'by-reference argument');
      if (!t || !p.type) return;
      if (sameType(p.type, t)) return;
      if (p.options.has('*VARSIZE') && classOf(t) === classOf(p.type) && t.b === p.type.b) return;
      if (p.type.b === 'char' && t.b === 'ds' && t.ds.size >= p.type.len && !p.type.dim) return;
      if (p.type.b === 'char' && t.b === 'char' && t.len >= p.type.len && !p.type.dim && !t.dim) return;
      d.error('RPG-ARG', a.pos, `${what} is passed by reference and needs ${showType(p.type)}, found ${showType(t)}`);
      return;
    }
    const pp = precisionOf(p.type);
    const t = this.expr(a, { ...cx, minDec: this.resDecPos && pp ? pp.s : 0 });
    if (!t || !p.type) return;
    if (t.b === 'omit') return;
    if (p.options.has('*STRING') && p.type.b === 'ptr' && isChar(t)) return;
    if (p.type.b === 'ds') {
      if (t.b !== 'ds' || t.ds.root !== p.type.ds.root) d.error('RPG-ARG', a.pos, `${what} needs a structure defined like ${p.type.ds.name}, found ${showType(t)}`);
      else if ((t.dim ?? 0) !== (p.type.dim ?? 0)) d.error('RPG-ARG', a.pos, `${what} needs ${showType(p.type)}, found ${showType(t)}`);
      return;
    }
    if (p.type.dim ? !t.dim : t.dim) { d.error('RPG-ARG', a.pos, `${what} needs ${showType(p.type)}, found ${showType(t)}`); return; }
    if (!compatible({ ...p.type, dim: undefined }, { ...t, dim: undefined })) { d.error('RPG-ARG', a.pos, `${what} needs ${showType(p.type)}, found ${showType(t)}`); return; }
    if (this.literalFit(p.type, t, a.pos, what)) return;
    if (isChar(p.type) && isChar(t) && t.len > p.type.len && (a.t === 'name' || a.t === 'sub')) d.warning('RPG-ARGTRUNC', a.pos, `${what} is ${showType(p.type)}; ${nameText(a)} is ${showType(t)} and may be truncated`);
    const tp = precisionOf(t);
    if (pp && tp && t.b !== 'numlit') {
      if (tp.s > pp.s && !explicitConversion(a)) d.warning('RPG-DECTRUNC', a.pos, `${what} keeps ${pp.s} decimals, the argument has ${tp.s}`);
      if ((a.t === 'name' || a.t === 'sub') && t.b !== 'int' && t.b !== 'uns' && tp.d - tp.s > pp.d - pp.s) d.warning('RPG-ARGTRUNC', a.pos, `${what} holds ${pp.d - pp.s} integer digits, ${nameText(a)} has ${tp.d - tp.s}`);
    }
  }

  operation(s, cx) {
    const d = this.diags;
    const [a, b, c] = s.args;
    const count = (min, max) => {
      if (s.args.length < min || s.args.length > max) d.error('RPG-OPARGS', s.pos, `${s.op} takes ${min === max ? min : `${min} to ${max}`} operand${max === 1 ? '' : 's'}, found ${s.args.length}`);
      return s.args.length >= min;
    };
    switch (s.op) {
      case 'DSPLY': {
        count(0, 3);
        const t = a ? this.expr(a, cx) : null;
        if (t && isChar(t) && t.len > 52 && a.t !== 'paren') d.warning('RPG-DSPLY', a.pos, 'DSPLY shows at most 52 characters');
        if (b) this.expr(b, cx);
        if (c) this.lvalue(c, cx, 'DSPLY response');
        break;
      }
      case 'RESET': case 'CLEAR': {
        const args = s.args.filter((x) => x.t !== 'special' || !['*ALL', '*NOKEY'].includes(x.name));
        if (args.length !== 1) { d.error('RPG-OPARGS', s.pos, `${s.op} takes one name`); break; }
        const sym = args[0].t === 'name' ? cx.scope.lookup(args[0].u) : null;
        if (sym?.kind === 'format') { sym.used = true; this.formatsUsed.push({ name: sym.name, op: s.op, pos: args[0].pos }); break; }
        if (s.op === 'RESET' && cx.onExit) d.error('RPG-ONEXIT', s.pos, 'RESET is not allowed in an ON-EXIT section');
        this.lvalue(args[0], cx, `${s.op} operand`);
        break;
      }
      case 'SORTA': if (count(1, 2)) { const t = this.lvalue(a, cx, 'SORTA array'); if (t && !t.dim) d.error('RPG-TYPE', a.pos, 'SORTA needs an array'); } break;
      case 'DEALLOC': if (count(1, 1)) { const t = this.lvalue(a, cx, 'DEALLOC pointer'); if (t && t.b !== 'ptr') d.error('RPG-TYPE', a.pos, 'DEALLOC needs a pointer'); } break;
      case 'TEST': { const f = s.args[s.args.length - 1]; if (f) this.expr(f, cx); if (!s.ext.includes('E')) d.warning('RPG-TEST', s.pos, 'TEST without (E) raises an exception for invalid data'); break; }
      case 'SND-MSG': for (const x of s.args) if (x.t !== 'special') this.expr(x, cx); break;
      case 'DATA-INTO': if (a) this.lvalue(a, cx, 'DATA-INTO target'); for (const x of s.args.slice(1)) this.expr(x, cx); break;
      case 'COMMIT': case 'ROLBK': this.commit(s.op, s.pos); break;
      case 'IN': case 'OUT': {
        const lock = a?.t === 'special' && ['*LOCK', '*UNLOCK'].includes(a.name);
        const target = lock ? b : a;
        if (!count(lock ? 2 : 1, lock ? 2 : 1)) break;
        const sym = target?.t === 'name' ? cx.scope.lookup(target.u) : null;
        const area = sym?.decl?.kws?.find((k) => k.name === 'DTAARA');
        if (s.op === 'IN') this.lvalue(target, cx, 'IN target'); else this.expr(target, cx);
        if (sym && !area) d.error('RPG-OPARGS', target.pos, `${s.op} needs a field defined with DTAARA, ${sym.name} has none`);
        const ref = area?.args?.find((x) => x.t === 'name');
        if (ref) this.expr(ref, cx);
        break;
      }
      case 'EXFMT': case 'READC': case 'WRITE': case 'UPDATE': case 'READ': case 'CHAIN': case 'OPEN': case 'CLOSE': case 'UNLOCK': case 'FEOD': case 'SETLL': case 'SETGT': case 'READE': case 'READP': case 'READPE': case 'DELETE': this.fileOperation(s, cx); break;
      default: d.error('RPG-UNSUPPORTED', s.pos, `Operation ${s.op} is not analysed`);
    }
  }

  commit(what, pos) {
    const allowed = this.config.commitModules ?? [];
    if (!allowed.some((f) => this.file.endsWith(f))) this.diags.error('TXN-OWNER', pos, `${what.toUpperCase()} is allowed only in ${allowed.length ? allowed.join(', ') : 'the configured transaction owners'}`);
  }

  fileOperation(s, cx) {
    const d = this.diags;
    const keyed = ['CHAIN', 'SETLL', 'SETGT', 'READE', 'READPE'].includes(s.op);
    const args = [...s.args];
    if (keyed) {
      const key = args.shift();
      if (key) {
        if (key.t === 'paren' || key.t !== 'special') this.expr(key, cx);
      }
    }
    const target = args.shift();
    if (!target || target.t !== 'name') { d.error('RPG-OPARGS', s.pos, `${s.op} needs a file or record format name`); return; }
    const sym = this.lookup(target.u, target, cx);
    if (!sym) return;
    sym.used = true;
    const wantsFormat = ['EXFMT', 'READC', 'WRITE', 'UPDATE'].includes(s.op) && sym.device !== 'printer';
    const wantsFile = ['OPEN', 'CLOSE', 'FEOD'].includes(s.op);
    if (sym.kind !== 'format' && sym.kind !== 'file') { d.error('RPG-FILE', target.pos, `${sym.name} is not a file or record format`); return; }
    if (wantsFormat && sym.kind !== 'format') d.error('RPG-FILE', target.pos, `${s.op} needs a record format name, ${sym.name} is a file`);
    if (wantsFile && sym.kind !== 'file') d.error('RPG-FILE', target.pos, `${s.op} needs a file name, ${sym.name} is a record format`);
    if (sym.kind === 'format') this.formatsUsed.push({ name: sym.name, op: s.op, pos: target.pos, sym });
    if (args[0]) {
      const t = s.op === 'WRITE' ? this.reference(args[0], cx) : this.lvalue(args[0], cx, `${s.op} data structure`);
      if (sym.device === 'printer' && t && byteSize(t) > sym.recordLen) d.error('RPG-FILE', args[0].pos, `${nameText(args[0])} has ${byteSize(t)} bytes, ${sym.name} has a record length of ${sym.recordLen}`);
    }
    if (args.length > 1) d.error('RPG-OPARGS', s.pos, `${s.op} has too many operands`);
    this.env.formatOperation?.(this, s, sym, target);
  }

  /** Whether control can leave the end of a statement list. */
  fallsThrough(stmts) {
    for (const s of stmts) if (!this.stmtFallsThrough(s)) return false;
    return true;
  }

  stmtFallsThrough(s) {
    switch (s.t) {
      case 'return': case 'leave': case 'iter': case 'leavesr': return false;
      case 'call': return !(s.e.t === 'name' && this.noReturn.has(s.e.u));
      case 'op': return !(s.op === 'SND-MSG' && s.args.some((a) => a.t === 'special' && a.name === '*ESCAPE'));
      case 'if': return !s.otherwise || s.branches.some((b) => this.fallsThrough(b.body)) || this.fallsThrough(s.otherwise);
      case 'select': return !s.other || s.whens.some((w) => this.fallsThrough(w.body)) || this.fallsThrough(s.other);
      case 'monitor': return this.fallsThrough(s.body) || s.handlers.some((h) => this.fallsThrough(h.body));
      case 'dow': case 'dou': {
        const forever = s.t === 'dow' ? isConstTrue(s.cond) : isConstFalse(s.cond);
        if (!forever) return true;
        return hasOwnLeave(s.body);
      }
      default: return true;
    }
  }
}

const COMPARISONS = new Set(['=', '<>', '<', '>', '<=', '>=']);
const isConstTrue = (e) => e?.t === 'special' && e.name === '*ON' || (e?.t === 'str' && e.v === '1') || (e?.t === 'paren' && isConstTrue(e.e));
const isConstFalse = (e) => e?.t === 'special' && e.name === '*OFF' || (e?.t === 'str' && e.v === '0') || (e?.t === 'paren' && isConstFalse(e.e));

function hasOwnLeave(stmts) {
  return stmts.some((s) => {
    if (s.t === 'leave') return true;
    if (['dow', 'dou', 'for', 'foreach'].includes(s.t)) return false;
    return childLists(s).some(hasOwnLeave);
  });
}

export function childLists(s) {
  switch (s.t) {
    case 'if': return [...s.branches.map((b) => b.body), ...(s.otherwise ? [s.otherwise] : [])];
    case 'select': return [...s.whens.map((w) => w.body), ...(s.other ? [s.other] : [])];
    case 'monitor': return [s.body, ...s.handlers.map((h) => h.body)];
    case 'dow': case 'dou': case 'for': case 'foreach': case 'begsr': return [s.body];
    default: return [];
  }
}

export function walkStatements(stmts, fn, depth = 0) {
  for (const s of stmts) {
    fn(s, depth);
    for (const l of childLists(s)) walkStatements(l, fn, depth + 1);
  }
}

function rootNode(e) { return e.t === 'sub' ? rootNode(e.base) : e; }

function targetText(e) { return e.t === 'bif' ? `${e.name}(${e.args.map(nameText).join(':')})` : e.name?.startsWith?.('*') ? e.name : nameText(e); }

/** %DEC, %DECH, %INT and %INTH state the precision on purpose. */
function explicitConversion(e) {
  if (e?.t === 'paren') return explicitConversion(e.e);
  return e?.t === 'bif' && ['%DEC', '%DECH', '%INT', '%INTH', '%UNS', '%UNSH'].includes(e.name) || e?.t === 'un' && explicitConversion(e.e);
}

function concat(l, r) {
  const varying = l.b === 'varchar' || r.b === 'varchar';
  const len = (l.len ?? 1) + (r.len ?? 1);
  const lit = l.lit !== undefined && r.lit !== undefined ? l.lit + r.lit : undefined;
  return { b: varying ? 'varchar' : 'char', len, lit };
}

export function validDate(v) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v);
  if (!m) return false;
  const [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1 || mo < 1 || mo > 12 || day < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

/** Compares two signatures and reports the first difference of each parameter. */
export function compareSignatures(diags, pos, whatA, a, b, whatB) {
  const bad = (m) => diags.error('RPG-SIGNATURE', pos, `${whatA} differs from the ${whatB}: ${m}`);
  if (!!a.ret !== !!b.ret) bad(a.ret ? `it returns ${showType(a.ret)}, the other returns nothing` : `it returns nothing, the other returns ${showType(b.ret)}`);
  else if (a.ret && !sameType(a.ret, b.ret)) bad(`return type ${showType(a.ret)} against ${showType(b.ret)}`);
  if (a.parms.length !== b.parms.length) { bad(`${a.parms.length} parameters against ${b.parms.length}`); return; }
  // Names do not matter to the compiler, but two swapped names of one type hide a wrong call.
  const at = new Map(b.parms.map((q, i) => [q.name?.toUpperCase(), i]));
  a.parms.forEach((p, i) => {
    const q = b.parms[i];
    const other = at.get(p.name?.toUpperCase());
    if (p.name && q.name && p.name.toUpperCase() !== q.name.toUpperCase()) {
      if (other !== undefined && other !== i) bad(`parameter ${i + 1} is ${p.name}, which is parameter ${other + 1} of the other`);
      else diags.warning('RPG-PARMNAME', pos, `Parameter ${i + 1} of ${whatA} is named ${p.name} here and ${q.name} in the ${whatB}`);
    }
    if (!sameType(p.type, q.type)) bad(`parameter ${i + 1} (${p.name}) is ${showType(p.type)} against ${showType(q.type)}`);
    else if (p.pass !== q.pass) bad(`parameter ${i + 1} (${p.name}) is passed by ${p.pass} against ${q.pass}`);
    else {
      const x = [...p.options].sort().join(' ');
      const y = [...q.options].sort().join(' ');
      if (x !== y) bad(`parameter ${i + 1} (${p.name}) has OPTIONS(${x}) against OPTIONS(${y})`);
    }
  });
}

export { byteSize, walkExpr };
