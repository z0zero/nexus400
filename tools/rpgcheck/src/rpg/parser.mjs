import { BLOCK_END, BLOCK_ENDS, CTL_KEYWORDS, DECL_KEYWORDS, OPCODES, PTF_FEATURES, TYPE_KEYWORDS } from './keywords.mjs';
import { BUILTINS } from './builtins.mjs';

class SyntaxProblem extends Error {
  constructor(tok, message, rule = 'RPG-SYNTAX') {
    super(message);
    this.tok = tok;
    this.rule = rule;
  }
}

/** Special words accepted anywhere an operand is allowed. Others are reported, never ignored. */
const VALUE_SPECIALS = new Set(['*ON', '*OFF', '*BLANK', '*BLANKS', '*ZERO', '*ZEROS', '*LOVAL', '*HIVAL', '*NULL', '*INLR', '*INRT', '*ALL', '*DATE', '*YEAR', '*MONTH', '*DAY', '*OMIT', '*START', '*END', '*N']);

const EXPR_END = new Set(['TO', 'DOWNTO', 'BY']);

/**
 * Recursive-descent parser for the project's free-form subset.
 * Every token is consumed by a rule or reported; a failed statement is skipped to its ";" after the report.
 */
export class Parser {
  /**
   * @param {import('./lexer.mjs').Token[]} tokens
   * @param {import('../diag.mjs').Diagnostics} diags
   */
  constructor(tokens, diags) {
    this.t = tokens;
    this.i = 0;
    this.diags = diags;
    this.ptfUses = [];
  }

  get tok() { return this.t[this.i]; }
  peek(n = 1) { return this.t[Math.min(this.i + n, this.t.length - 1)]; }
  next() { const t = this.t[this.i]; if (t.k !== 'eof') this.i++; return t; }
  is(v) { return (this.tok.k === 'op' || this.tok.k === 'id') && this.tok.u === v; }
  isOp(v) { return this.tok.k === 'op' && this.tok.v === v; }
  accept(v) { if (this.is(v)) return this.next(); return null; }
  expectOp(v, where) {
    if (this.isOp(v)) return this.next();
    throw new SyntaxProblem(this.tok, `Expected "${v}" ${where}, found ${show(this.tok)}`);
  }
  fail(message, tok = this.tok, rule = 'RPG-SYNTAX') { throw new SyntaxProblem(tok, message, rule); }

  semi(what) {
    if (this.tok.k === 'semi') { this.next(); return; }
    const t = this.tok;
    const missing = t.nl || t.k === 'eof' || t.k === 'sql';
    const prev = this.t[this.i - 1];
    throw new SyntaxProblem(missing && prev ? prev : t, missing ? `Statement ${what} does not end with ";"` : `Unexpected ${show(t)} in ${what}`, missing ? 'RPG-SEMICOLON' : 'RPG-SYNTAX');
  }

  /** Skips to the end of the failed statement. A new line starting with a statement word also ends it. */
  recover() {
    const starts = /^(DCL-|END|IF$|ELSE|DOW$|DOU$|FOR$|FOR-EACH$|SELECT$|WHEN|OTHER$|RETURN$|MONITOR$|ON-ERROR$)/;
    let first = true;
    while (this.tok.k !== 'eof') {
      if (this.tok.k === 'semi') { this.next(); return; }
      if (!first && this.tok.nl && (this.tok.k === 'sql' || (this.tok.k === 'id' && starts.test(this.tok.u)))) return;
      first = false;
      this.next();
    }
  }

  guard(fn) {
    const at = this.i;
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof SyntaxProblem)) throw e;
      this.diags.error(e.rule, e.tok, e.message);
      if (this.i === at) this.next();
      // The failing statement may already be complete when only its ";" is missing.
      if (e.rule === 'RPG-SEMICOLON') {
        if (this.tok.k === 'semi') this.next();
      } else if (this.t[this.i - 1]?.k !== 'semi') {
        this.recover();
      }
      return null;
    }
  }

  parseModule() {
    const mod = { kind: 'module', ctl: [], decls: [], stmts: [], procs: [], mainPi: null, ptfUses: this.ptfUses };
    let calcSeen = null;
    while (this.tok.k !== 'eof') {
      const t = this.tok;
      if (t.k === 'id' && t.u === 'CTL-OPT') {
        if (mod.decls.length || mod.stmts.length || mod.procs.length) this.diags.error('RPG-ORDER', t, 'CTL-OPT must come before declarations and calculations');
        const r = this.guard(() => this.ctlOpt());
        if (r) mod.ctl.push(...r);
        continue;
      }
      if (t.k === 'id' && t.u === 'DCL-PROC') {
        const p = this.procedure();
        if (p) mod.procs.push(p);
        continue;
      }
      if (t.k === 'id' && t.u.startsWith('DCL-')) {
        if (mod.procs.length) this.diags.error('RPG-ORDER', t, `${t.v} after a procedure: global declarations must come before the first DCL-PROC`);
        else if (calcSeen) this.diags.error('RPG-ORDER', t, `${t.v} after calculations (line ${calcSeen.line}): declarations must come first`);
        const d = this.guard(() => this.declaration());
        if (d) { if (d.t === 'pi') mod.mainPi = d; else mod.decls.push(d); }
        continue;
      }
      if (t.k === 'id' && /^END-(DS|PR|PI|PROC|ENUM)$/.test(t.u)) {
        this.diags.error('RPG-BLOCK', t, `${t.v} without a matching declaration`);
        this.recover();
        continue;
      }
      if (mod.procs.length && t.k !== 'semi') {
        this.diags.error('RPG-ORDER', t, 'Calculations after a procedure: the main section must come before the first DCL-PROC');
      }
      const s = this.statement(mod);
      if (s) { mod.stmts.push(s); if (s.t !== 'sql' || !isDeclarativeSql(s)) calcSeen ??= s.pos; }
    }
    return mod;
  }

  ctlOpt() {
    this.next();
    const kws = this.keywords(CTL_KEYWORDS, 'CTL-OPT', { rawArgs: true });
    this.semi('CTL-OPT');
    return kws;
  }

  keywords(allowed, where, opts = {}) {
    const out = [];
    while (this.tok.k === 'id' && !/^END-/.test(this.tok.u)) {
      const t = this.next();
      const kw = { name: t.u, args: null, pos: t };
      if (!allowed.has(t.u) && !(opts.types && TYPE_KEYWORDS.has(t.u))) {
        throw new SyntaxProblem(t, `${t.v} is not a keyword of ${where}`, 'RPG-KEYWORD');
      }
      if (this.isOp('(')) {
        this.next();
        kw.args = [];
        if (this.isOp(')')) this.fail(`Keyword ${t.v} has empty parentheses`);
        for (;;) {
          kw.args.push(this.keywordArg(t.u));
          // OPTION and a few others also accept blanks between their values.
          if (this.isOp(':')) { this.next(); continue; }
          if (this.tok.k === 'special' && ['OPTION', 'DEBUG', 'CVTOPT', 'USAGE', 'OPTIONS', 'OPENOPT', 'FIXNBR'].includes(t.u)) continue;
          break;
        }
        this.expectOp(')', `after the value of ${t.v}`);
      }
      if (opts.types && TYPE_KEYWORDS.has(t.u) && out.length) {
        this.diags.error('RPG-KEYWORD', t, `Data-type keyword ${t.v} must be the first keyword of ${where}`);
      }
      if (out.some((k) => k.name === t.u) && !['CCSID', 'SFILE'].includes(t.u)) this.diags.error('RPG-KEYWORD', t, `Keyword ${t.v} is repeated`);
      out.push(kw);
    }
    return out;
  }

  keywordArg(name) {
    if (this.tok.k === 'special') {
      const t = this.tok;
      // *ISO-, *YMD/ and similar formats carry a separator character.
      if (['DATE', 'TIME', 'DATFMT', 'TIMFMT', 'DATEDIT'].includes(name)) {
        this.next();
        if (this.tok.k === 'op' && !this.isOp(')') && !this.tok.sp) this.next();
        return { t: 'special', name: t.u, pos: t };
      }
      if (!VALUE_SPECIALS.has(t.u) || !['INZ', 'CONST'].includes(name)) {
        this.next();
        if (t.u === '*ALL' && this.tok.k === 'str') { const s = this.next(); return { t: 'special', name: '*ALL', text: s.v, pos: t }; }
        return { t: 'special', name: t.u, pos: t };
      }
    }
    return this.expr();
  }

  declName(what) {
    const t = this.tok;
    if (t.k === 'special' && t.u === '*N') { this.next(); return { name: null, pos: t }; }
    if (t.k !== 'id') this.fail(`${what} needs a name, found ${show(t)}`);
    if (/^(DCL|END)-/.test(t.u)) this.fail(`${what} needs a name, found ${t.v}`);
    this.next();
    return { name: t.v, pos: t };
  }

  declaration(procName = null) {
    const t = this.tok;
    switch (t.u) {
      case 'DCL-S': {
        this.next();
        const n = this.declName('DCL-S');
        if (!n.name) this.fail('DCL-S needs a name, *N is not allowed', n.pos);
        const kws = this.keywords(DECL_KEYWORDS['dcl-s'], 'DCL-S', { types: true });
        this.semi(`DCL-S ${n.name}`);
        return { t: 'var', name: n.name, pos: n.pos, kws };
      }
      case 'DCL-C': {
        this.next();
        const n = this.declName('DCL-C');
        const c = this.constValue(n);
        this.semi(`DCL-C ${n.name}`);
        return c;
      }
      case 'DCL-DS': return this.dataStructure();
      case 'DCL-ENUM': {
        this.ptf(t);
        this.next();
        const n = this.declName('DCL-ENUM');
        const kws = this.keywords(DECL_KEYWORDS['dcl-enum'], 'DCL-ENUM', { types: true });
        this.semi(`DCL-ENUM ${n.name}`);
        const consts = [];
        while (this.tok.k !== 'eof' && !this.is('END-ENUM')) {
          if (this.is('DCL-C')) this.next();
          else if (this.tok.k !== 'id' || /^(DCL|END)-/.test(this.tok.u)) this.fail(`Expected a constant or END-ENUM in enumeration ${n.name}, found ${show(this.tok)}`);
          const c = this.declName('Enumeration constant');
          consts.push(this.constValue(c));
          this.semi(`constant ${c.name}`);
        }
        this.endName('END-ENUM', n);
        return { t: 'enum', name: n.name, pos: n.pos, kws, consts };
      }
      case 'DCL-PR': return this.prototype();
      case 'DCL-PI': return this.interface(procName);
      case 'DCL-F': {
        this.next();
        const n = this.declName('DCL-F');
        const kws = this.keywords(DECL_KEYWORDS['dcl-f'], 'DCL-F');
        this.semi(`DCL-F ${n.name}`);
        return { t: 'file', name: n.name, pos: n.pos, kws };
      }
      default:
        return this.fail(`${t.v} is not allowed here`);
    }
  }

  constValue(n) {
    if (this.is('CONST') && this.peek().v === '(') {
      this.next();
      this.next();
      const e = this.constExpr();
      this.expectOp(')', 'after the CONST value');
      return { t: 'const', name: n.name, pos: n.pos, value: e };
    }
    if (this.tok.k === 'semi') this.fail(`Constant ${n.name} has no value`);
    return { t: 'const', name: n.name, pos: n.pos, value: this.constExpr() };
  }

  constExpr() {
    const e = this.expr();
    const simple = (x) => x.t === 'num' || x.t === 'str' || x.t === 'typed' || x.t === 'special' || x.t === 'bif' || (x.t === 'un' && simple(x.e));
    if (!simple(e)) this.diags.error('RPG-CONST', e.pos, 'A named constant is a literal, a figurative constant or a built-in function with a value known at compile time');
    return e;
  }

  dataStructure(nested = false) {
    this.next();
    const n = this.declName('DCL-DS');
    const kws = this.keywords(DECL_KEYWORDS['dcl-ds'], 'DCL-DS');
    const like = kws.find((k) => k.name === 'LIKEDS' || k.name === 'LIKEREC');
    const ds = { t: 'ds', name: n.name, pos: n.pos, kws, subs: [], like: !!like, nested };
    if (this.is('END-DS')) {
      const e = this.next();
      if (like) this.diags.error('RPG-BLOCK', e, 'END-DS is not specified for a data structure defined with LIKEDS or LIKEREC');
      if (this.tok.k === 'id') this.fail('END-DS on the DCL-DS statement cannot be followed by the name');
      this.semi('DCL-DS');
      return ds;
    }
    this.semi(`DCL-DS ${n.name ?? '*N'}`);
    if (like) {
      if (this.is('END-DS')) {
        this.diags.error('RPG-BLOCK', this.tok, 'END-DS is not specified for a data structure defined with LIKEDS or LIKEREC');
        this.recover();
      }
      return ds;
    }
    while (this.tok.k !== 'eof' && !this.is('END-DS')) {
      const t = this.tok;
      if (t.k === 'id' && t.u === 'DCL-DS') {
        if (!kws.some((k) => k.name === 'QUALIFIED') && !nested) this.diags.error('RPG-DS', t, `Nested data structure needs the QUALIFIED keyword on ${n.name ?? 'its parent'}`);
        const sub = this.guard(() => this.dataStructure(true));
        if (sub) ds.subs.push(sub);
        continue;
      }
      if (t.k !== 'id' && !(t.k === 'special' && t.u === '*N')) {
        this.guard(() => this.fail(`Expected a subfield or END-DS in ${n.name ?? 'the data structure'}, found ${show(t)}`));
        continue;
      }
      if (/^(DCL|END)-/.test(t.u) && t.u !== 'DCL-SUBF') {
        this.diags.error('RPG-BLOCK', n.pos, `Data structure ${n.name ?? '*N'} has no END-DS before ${t.v} on line ${t.line}`);
        return ds;
      }
      const sub = this.guard(() => {
        const explicit = !!this.accept('DCL-SUBF');
        const s = this.declName('Subfield');
        if (!explicit && s.name && s.name.toUpperCase() in OPCODES) this.diags.error('RPG-OPNAME', s.pos, `Subfield ${s.name} has the name of an operation code and needs DCL-SUBF`);
        // PSDS and INFDS subfields use a reserved word in place of the type.
        let reserved = null;
        if (this.tok.k === 'special') reserved = this.next().u;
        const k = this.keywords(DECL_KEYWORDS.subfield, `subfield ${s.name ?? '*N'}`, { types: true });
        this.semi(`subfield ${s.name ?? '*N'}`);
        return { t: 'subf', name: s.name, pos: s.pos, kws: k, reserved };
      });
      if (sub) ds.subs.push(sub);
    }
    this.endName('END-DS', n);
    return ds;
  }

  prototype() {
    this.next();
    const n = this.declName('DCL-PR');
    const kws = this.keywords(DECL_KEYWORDS['dcl-pr'], 'DCL-PR', { types: true });
    const pr = { t: 'pr', name: n.name, pos: n.pos, kws, parms: [] };
    if (kws.some((k) => k.name === 'OVERLOAD')) { this.semi(`DCL-PR ${n.name}`); return pr; }
    this.parmBlock(pr, n, 'END-PR', 'DCL-PR');
    return pr;
  }

  interface(procName) {
    const t = this.next();
    const n = this.declName('DCL-PI');
    const kws = this.keywords(DECL_KEYWORDS['dcl-pi'], 'DCL-PI', { types: true });
    const pi = { t: 'pi', name: n.name, pos: n.pos ?? t, kws, parms: [] };
    // END-PI may name the procedure even when DCL-PI uses *N.
    this.parmBlock(pi, { name: n.name ?? procName, pos: n.pos }, 'END-PI', 'DCL-PI');
    return pi;
  }

  parmBlock(node, n, end, start) {
    if (this.is(end)) {
      this.next();
      if (this.tok.k === 'id') this.fail(`${end} on the ${start} statement cannot be followed by the name`);
      this.semi(start);
      return;
    }
    this.semi(`${start} ${n.name ?? '*N'}`);
    while (this.tok.k !== 'eof' && !this.is(end)) {
      const t = this.tok;
      if ((/^(DCL|END)-/.test(t.u) && t.u !== 'DCL-PARM') || t.k === 'sql') {
        this.diags.error('RPG-BLOCK', n.pos, `${start} ${n.name ?? '*N'} has no ${end} before ${t.k === 'sql' ? 'EXEC SQL' : t.v} on line ${t.line}`);
        return;
      }
      const before = this.diags.items.length;
      const p = this.guard(() => {
        const explicit = !!this.accept('DCL-PARM');
        const s = this.declName('Parameter');
        if (!explicit && s.name && s.name.toUpperCase() in OPCODES) this.diags.error('RPG-OPNAME', s.pos, `Parameter ${s.name} has the name of an operation code and needs DCL-PARM (or ${end} is missing)`);
        const k = this.keywords(DECL_KEYWORDS.parameter, `parameter ${s.name ?? '*N'}`, { types: true });
        this.semi(`parameter ${s.name ?? '*N'}`);
        return { t: 'parm', name: s.name, pos: s.pos, kws: k };
      });
      if (p) node.parms.push(p);
      else if (this.diags.items.length > before && this.looksLikeCalculation()) {
        this.diags.error('RPG-BLOCK', n.pos, `${start} ${n.name ?? '*N'} has no ${end}`);
        return;
      }
    }
    this.endName(end, n);
  }

  looksLikeCalculation() {
    const t = this.tok;
    if (t.k !== 'id') return t.k === 'sql';
    return t.u in OPCODES || this.peek().v === '=' || this.peek().v === '(' || this.peek().v === '.';
  }

  endName(end, n) {
    if (!this.is(end)) {
      this.diags.error('RPG-BLOCK', n.pos, `${n.name ?? '*N'} has no ${end}`);
      return;
    }
    const e = this.next();
    if (this.tok.k === 'id') {
      const t = this.next();
      if (!n.name) this.diags.error('RPG-ENDNAME', t, `${end} ${t.v} closes an unnamed declaration; code ${end} without a name`);
      else if (t.u !== n.name.toUpperCase()) this.diags.error('RPG-ENDNAME', t, `${end} ${t.v} does not match ${n.name}`);
    }
    this.guard(() => this.semi(e.v));
  }

  procedure() {
    const start = this.next();
    const n = this.guard(() => {
      const nm = this.declName('DCL-PROC');
      if (!nm.name) this.fail('DCL-PROC needs a name', nm.pos);
      const kws = this.keywords(DECL_KEYWORDS['dcl-proc'], 'DCL-PROC');
      this.semi(`DCL-PROC ${nm.name}`);
      return { ...nm, kws };
    }) ?? { name: '?', pos: start, kws: [] };
    const proc = { t: 'proc', name: n.name, pos: n.pos, kws: n.kws, export: n.kws.some((k) => k.name === 'EXPORT'), pi: null, decls: [], stmts: [], onExit: null, endPos: null };
    let calcSeen = null;
    while (this.tok.k !== 'eof' && !this.is('END-PROC')) {
      const t = this.tok;
      if (t.k === 'id' && t.u === 'DCL-PROC') {
        this.diags.error('RPG-BLOCK', n.pos, `Procedure ${n.name} has no END-PROC before DCL-PROC on line ${t.line}`);
        return proc;
      }
      if (t.k === 'id' && t.u.startsWith('DCL-')) {
        if (calcSeen) this.diags.error('RPG-ORDER', t, `${t.v} after calculations (line ${calcSeen.line}): declarations must come first`);
        const d = this.guard(() => this.declaration(n.name));
        if (!d) continue;
        if (d.t === 'pi') {
          if (proc.pi) this.diags.error('RPG-DUP', d.pos, `Procedure ${n.name} has a second procedure interface`);
          if (d.name && d.name.toUpperCase() !== n.name.toUpperCase()) this.diags.error('RPG-PINAME', d.pos, `DCL-PI ${d.name} must be *N or the procedure name ${n.name}`);
          proc.pi = d;
        } else {
          proc.decls.push(d);
        }
        continue;
      }
      if (t.k === 'id' && /^END-(DS|PR|PI|ENUM)$/.test(t.u)) {
        this.diags.error('RPG-BLOCK', t, `${t.v} without a matching declaration`);
        this.recover();
        continue;
      }
      if (t.k === 'id' && t.u === 'ON-EXIT') {
        proc.onExit = { pos: t, target: null, stmts: [] };
        this.next();
        this.guard(() => {
          if (this.tok.k !== 'semi') proc.onExit.target = this.operand();
          this.semi('ON-EXIT');
        });
        while (this.tok.k !== 'eof' && !this.is('END-PROC') && !(this.tok.k === 'id' && this.tok.u.startsWith('DCL-'))) {
          const s = this.statement(proc);
          if (s) proc.onExit.stmts.push(s);
        }
        continue;
      }
      const s = this.statement(proc);
      if (s) { proc.stmts.push(s); if (s.t !== 'sql' || !isDeclarativeSql(s)) calcSeen ??= s.pos; }
    }
    if (this.tok.k === 'eof') {
      this.diags.error('RPG-BLOCK', n.pos, `Procedure ${n.name} has no END-PROC`);
      return proc;
    }
    proc.endPos = this.tok;
    this.endName('END-PROC', n);
    return proc;
  }

  extender(op) {
    const allowed = OPCODES[op];
    if (!this.isOp('(') || !allowed || this.tok.sp) return '';
    const inner = this.peek();
    if (inner.k !== 'id' || this.peek(2).v !== ')' || !/^[A-Z]{1,4}$/.test(inner.u)) return '';
    const after = this.peek(3);
    // `if (a);` and `return (x);` are conditions or values, not extenders.
    if (['IF', 'ELSEIF', 'WHEN', 'DOW', 'DOU', 'RETURN'].includes(op) && (after.k === 'semi' || after.k === 'op' || after.u === 'AND' || after.u === 'OR')) return '';
    this.next();
    this.next();
    this.next();
    for (const c of inner.u) if (!allowed.includes(c)) this.diags.error('RPG-EXTENDER', inner, `Extender (${c}) is not valid for ${op}`);
    return inner.u;
  }

  block(owner, startTok, op) {
    const stmts = [];
    while (this.tok.k !== 'eof') {
      const t = this.tok;
      if (t.k === 'id' && BLOCK_ENDS.has(t.u) && this.peek().v !== '=') return stmts;
      if (t.k === 'id' && /^(DCL-PROC|END-PROC|ON-EXIT)$/.test(t.u)) return stmts;
      if (t.k === 'id' && t.u.startsWith('DCL-')) {
        this.diags.error('RPG-ORDER', t, `${t.v} inside a ${op} group: declarations must come before calculations`);
        this.guard(() => this.declaration());
        continue;
      }
      const s = this.statement(owner);
      if (s) stmts.push(s);
    }
    return stmts;
  }

  closeBlock(startTok, op) {
    const end = BLOCK_END[op];
    if (this.is(end)) {
      const e = this.next();
      if (op === 'BEGSR' && this.tok.k !== 'semi') this.fail('A return point on ENDSR is not used in this project');
      this.semi(end);
      return e;
    }
    const t = this.tok;
    if (t.k === 'id' && t.u === 'END') this.diags.error('RPG-BLOCK', t, `Code ${end} instead of END`);
    this.diags.error('RPG-BLOCK', startTok, `${op} group has no ${end}; found ${show(t)} on line ${t.line}`);
    if (t.k === 'id' && (t.u === 'END' || /^END[A-Z]+$/.test(t.u))) {
      // A wrong end word belongs to this group only when no enclosing group can take it.
      if (t.u === 'END' || !this.openEnds.includes(t.u)) this.recover();
    }
    return null;
  }

  statement(owner) {
    const t = this.tok;
    if (t.k === 'semi') { this.diags.error('RPG-EMPTY', t, 'Empty statement; the reference does not describe one'); this.next(); return null; }
    if (t.k === 'sql') { this.next(); return { t: 'sql', text: t.v, pos: t, bodyLine: t.bodyLine, bodyCol: t.bodyCol }; }
    if (t.k === 'id') {
      const op = t.u;
      if (op in OPCODES && !this.assignmentToOpcodeName()) return this.guardGroup(() => this.operation(op, owner));
      if (BLOCK_ENDS.has(op)) {
        this.diags.error('RPG-BLOCK', t, `${t.v} without a matching group`);
        this.recover();
        return null;
      }
    }
    return this.guard(() => this.assignOrCall());
  }

  guardGroup(fn) { return this.guard(fn); }

  get openEnds() { return this._openEnds ??= []; }

  assignmentToOpcodeName() {
    const p = this.peek();
    if (p.k !== 'op' || !['=', '+=', '-=', '*=', '/='].includes(p.v)) return false;
    const op = this.tok.u;
    if (['IF', 'DOW', 'DOU', 'WHEN', 'RETURN', 'ELSEIF'].includes(op)) return false;
    this.diags.error('RPG-OPNAME', this.tok, `Assignment to ${this.tok.v}, which is the name of an operation code, needs EVAL`);
    return true;
  }

  group(op, startTok, fn) {
    this.openEnds.push(BLOCK_END[op]);
    try { return fn(); } finally { this.openEnds.pop(); }
  }

  operation(op, owner) {
    const t = this.next();
    this.ptf(t);
    const pos = t;
    const ext = this.extender(op);
    switch (op) {
      case 'IF': return this.group(op, t, () => {
        const s = { t: 'if', pos, ext, branches: [], otherwise: null };
        const cond = this.condition('IF', t);
        s.branches.push({ cond, body: this.block(owner, t, 'IF'), pos });
        while (this.is('ELSEIF')) {
          const e = this.next();
          this.extender('ELSEIF');
          const c = this.condition('ELSEIF', e);
          s.branches.push({ cond: c, body: this.block(owner, t, 'IF'), pos: e });
        }
        if (this.is('ELSE')) {
          const e = this.next();
          if (this.is('IF')) this.fail('Code ELSEIF instead of ELSE IF');
          this.guard(() => this.semi('ELSE'));
          s.otherwise = this.block(owner, t, 'IF');
          s.elsePos = e;
        }
        s.end = this.closeBlock(t, 'IF');
        return s;
      });
      case 'DOW': case 'DOU': return this.group(op, t, () => {
        const cond = this.condition(op, t);
        const body = this.block(owner, t, op);
        return { t: op.toLowerCase(), pos, ext, cond, body, end: this.closeBlock(t, op) };
      });
      case 'FOR': return this.group(op, t, () => {
        const s = { t: 'for', pos, ext, index: null, from: null, by: null, to: null, down: false };
        this.guard(() => {
          s.index = this.operand();
          if (this.isOp('=')) { this.next(); s.from = this.expr(); }
          while (this.tok.k === 'id' && EXPR_END.has(this.tok.u)) {
            const w = this.next();
            const e = this.expr();
            if (w.u === 'BY') s.by = e;
            else { if (s.to) this.fail('FOR has two limits', w); s.to = e; s.down = w.u === 'DOWNTO'; }
          }
          this.semi('FOR');
        });
        s.body = this.block(owner, t, 'FOR');
        s.end = this.closeBlock(t, 'FOR');
        return s;
      });
      case 'FOR-EACH': return this.group(op, t, () => {
        const s = { t: 'foreach', pos, ext, item: null, list: null };
        this.guard(() => {
          s.item = this.operand();
          if (!this.accept('IN')) this.fail(`FOR-EACH needs IN, found ${show(this.tok)}`);
          s.list = this.expr();
          this.semi('FOR-EACH');
        });
        s.body = this.block(owner, t, 'FOR-EACH');
        s.end = this.closeBlock(t, 'FOR-EACH');
        return s;
      });
      case 'SELECT': return this.group(op, t, () => {
        const s = { t: 'select', pos, subject: null, whens: [], other: null };
        this.guard(() => {
          if (this.tok.k !== 'semi') { s.subject = this.expr(); this.ptfUses.push({ name: 'SELECT with an operand', pos }); }
          this.semi('SELECT');
        });
        if (this.tok.k !== 'id' || !/^(WHEN|OTHER|ENDSL)/.test(this.tok.u)) {
          this.diags.error('RPG-SYNTAX', this.tok, `Statement between SELECT and the first WHEN: ${show(this.tok)}`);
          this.block(owner, t, 'SELECT');
        }
        while (this.tok.k === 'id' && /^WHEN(-IS|-IN)?$/.test(this.tok.u)) {
          const w = this.next();
          this.ptf(w);
          this.extender('WHEN');
          if (w.u !== 'WHEN' && !s.subject) this.diags.error('RPG-SYNTAX', w, `${w.v} needs an operand on SELECT`);
          const cond = this.condition(w.v, w);
          s.whens.push({ kind: w.u, cond, body: this.block(owner, t, 'SELECT'), pos: w });
        }
        if (this.is('OTHER')) {
          const o = this.next();
          this.guard(() => this.semi('OTHER'));
          s.other = this.block(owner, t, 'SELECT');
          s.otherPos = o;
        }
        if (!s.whens.length) this.diags.error('RPG-SYNTAX', t, 'SELECT group has no WHEN');
        s.end = this.closeBlock(t, 'SELECT');
        return s;
      });
      case 'MONITOR': return this.group(op, t, () => {
        this.guard(() => this.semi('MONITOR'));
        const s = { t: 'monitor', pos, body: this.block(owner, t, 'MONITOR'), handlers: [] };
        while (this.is('ON-ERROR') || this.is('ON-EXCP')) {
          const h = this.next();
          this.extender(h.u);
          const codes = [];
          this.guard(() => {
            while (this.tok.k !== 'semi' && this.tok.k !== 'eof') {
              codes.push(this.statusCode(h));
              if (!this.isOp(':')) break;
              this.next();
            }
            this.semi(h.v);
          });
          if (h.u === 'ON-EXCP' && s.handlers.some((x) => x.kind === 'ON-ERROR')) this.diags.error('RPG-SYNTAX', h, 'ON-EXCP must come before ON-ERROR');
          s.handlers.push({ kind: h.u, codes, body: this.block(owner, t, 'MONITOR'), pos: h });
        }
        if (!s.handlers.length) this.diags.error('RPG-SYNTAX', t, 'MONITOR group has no ON-ERROR or ON-EXCP');
        s.end = this.closeBlock(t, 'MONITOR');
        return s;
      });
      case 'BEGSR': return this.group(op, t, () => {
        let name = null;
        this.guard(() => { name = this.next(); if (name.k !== 'id' && name.k !== 'special') this.fail('BEGSR needs a name', name); this.semi('BEGSR'); });
        const body = this.block(owner, t, 'BEGSR');
        return { t: 'begsr', pos, name: name?.v, body, end: this.closeBlock(t, 'BEGSR') };
      });
      case 'EVAL': case 'EVALR': {
        const s = this.assignment();
        s.ext = ext;
        s.right = op === 'EVALR';
        return s;
      }
      case 'EVAL-CORR': {
        const target = this.operand();
        this.expectOp('=', 'in EVAL-CORR');
        const e = this.operand();
        this.semi('EVAL-CORR');
        return { t: 'evalcorr', pos, target, e };
      }
      case 'CALLP': {
        const e = this.operand();
        this.semi('CALLP');
        return { t: 'call', pos, ext, e };
      }
      case 'RETURN': {
        if (this.tok.k === 'semi') { this.next(); return { t: 'return', pos, ext, e: null }; }
        const e = this.expr();
        this.semi('RETURN');
        return { t: 'return', pos, ext, e };
      }
      case 'EXSR': {
        const n = this.next();
        if (n.k !== 'id' && n.k !== 'special') this.fail('EXSR needs a subroutine name', n);
        this.semi('EXSR');
        return { t: 'exsr', pos, name: n.v, namePos: n };
      }
      case 'LEAVE': case 'ITER': case 'LEAVESR':
        this.semi(op);
        return { t: op.toLowerCase(), pos };
      case 'DSPLY': case 'EXFMT': case 'READ': case 'READC': case 'READE': case 'READP': case 'READPE': case 'WRITE': case 'UPDATE': case 'DELETE': case 'CHAIN': case 'OPEN': case 'CLOSE': case 'SETLL': case 'SETGT': case 'UNLOCK': case 'IN': case 'OUT': case 'FEOD': case 'SORTA': case 'DEALLOC': case 'CLEAR': case 'RESET': case 'DUMP': case 'TEST': case 'SND-MSG': case 'DATA-INTO': case 'DATA-GEN': case 'XML-INTO': case 'COMMIT': case 'ROLBK': {
        const args = [];
        while (this.tok.k !== 'semi') {
          if (this.tok.nl && this.looksLikeStatementStart()) break;
          args.push(this.operand());
        }
        this.semi(op);
        return { t: 'op', op, pos, ext, args };
      }
      case 'ELSE': case 'ELSEIF': case 'WHEN': case 'WHEN-IS': case 'WHEN-IN': case 'OTHER': case 'ON-ERROR': case 'ON-EXCP': case 'ENDIF': case 'ENDDO': case 'ENDFOR': case 'ENDSL': case 'ENDMON': case 'ENDSR':
        return this.fail(`${t.v} without a matching group`, t, 'RPG-BLOCK');
      default:
        return this.fail(`Operation ${t.v} is outside the subset this project uses`, t, 'RPG-UNSUPPORTED');
    }
  }

  looksLikeStatementStart() {
    const t = this.tok;
    if (t.k !== 'id') return false;
    return (t.u in OPCODES) || /^(DCL|END)-/.test(t.u) || ['=', '+=', '-='].includes(this.peek().v);
  }

  statusCode(h) {
    const t = this.next();
    if (h.u === 'ON-ERROR') {
      if (t.k === 'num' && /^\d{1,5}$/.test(t.v)) return { t: 'num', v: t.v, pos: t };
      if (t.k === 'special' && ['*PROGRAM', '*FILE', '*ALL'].includes(t.u)) return { t: 'special', name: t.u, pos: t };
      if (t.k === 'id') return { t: 'name', name: t.v, u: t.u, args: null, pos: t };
      return this.fail('ON-ERROR takes status codes, *PROGRAM, *FILE or *ALL', t);
    }
    if (t.k === 'str' && t.v.length === 7) return { t: 'str', v: t.v, pos: t };
    if (t.k === 'id') return { t: 'name', name: t.v, u: t.u, args: null, pos: t };
    return this.fail('ON-EXCP takes 7-character message identifiers', t);
  }

  condition(what, startTok) {
    return this.guard(() => {
      if (this.tok.k === 'semi') this.fail(`${what} has no condition`, startTok);
      const e = this.expr();
      this.semi(what);
      return e;
    });
  }

  assignOrCall() {
    const t = this.tok;
    if (t.k !== 'id' && t.k !== 'special' && t.k !== 'bif') this.fail(`A statement cannot start with ${show(t)}`);
    return this.assignment(true);
  }

  assignment(callAllowed = false) {
    const pos = this.tok;
    const target = this.operand();
    const t = this.tok;
    if (t.k === 'op' && ['=', '+=', '-=', '*=', '/=', '**='].includes(t.v)) {
      this.next();
      const e = this.expr();
      this.semi('assignment');
      return { t: 'assign', pos, target, op: t.v, e, ext: '' };
    }
    if (callAllowed && t.k === 'semi') {
      if (target.t === 'name' && target.args) { this.next(); return { t: 'call', pos, ext: '', e: target }; }
      if (target.t === 'name') this.fail(`"${target.name};" is neither an assignment nor a call; a call without parameters needs "()"`, pos);
    }
    if (t.nl && callAllowed && target.t === 'name' && target.args) this.semi(`call of ${target.name}`);
    if (t.k === 'id' && target.t === 'name' && !target.args) {
      this.fail(`${target.name} is not an operation code of free-form RPG`, pos, 'RPG-OPCODE');
    }
    return this.fail(`Expected "=" or a procedure call, found ${show(t)}`);
  }

  // Expressions, highest precedence last: OR, AND, comparison and IN, + -, * /, **, unary and NOT, operands.
  expr() { return this.orExpr(); }

  orExpr() {
    let l = this.andExpr();
    while (this.tok.k === 'id' && this.tok.u === 'OR') { const p = this.next(); l = { t: 'bin', op: 'OR', l, r: this.andExpr(), pos: p }; }
    return l;
  }

  andExpr() {
    let l = this.cmpExpr();
    while (this.tok.k === 'id' && this.tok.u === 'AND') { const p = this.next(); l = { t: 'bin', op: 'AND', l, r: this.cmpExpr(), pos: p }; }
    return l;
  }

  cmpExpr() {
    let l = this.addExpr();
    for (;;) {
      const t = this.tok;
      if (t.k === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.v)) { this.next(); l = { t: 'bin', op: t.v, l, r: this.addExpr(), pos: t }; continue; }
      if (t.k === 'id' && t.u === 'IN') { this.next(); l = { t: 'bin', op: 'IN', l, r: this.addExpr(), pos: t }; continue; }
      return l;
    }
  }

  addExpr() {
    let l = this.mulExpr();
    while (this.isOp('+') || this.isOp('-')) { const p = this.next(); l = { t: 'bin', op: p.v, l, r: this.mulExpr(), pos: p }; }
    return l;
  }

  mulExpr() {
    let l = this.powExpr();
    while (this.isOp('*') || this.isOp('/')) { const p = this.next(); l = { t: 'bin', op: p.v, l, r: this.powExpr(), pos: p }; }
    return l;
  }

  powExpr() {
    const l = this.unaryExpr();
    if (this.isOp('**')) { const p = this.next(); return { t: 'bin', op: '**', l, r: this.powExpr(), pos: p }; }
    return l;
  }

  unaryExpr() {
    const t = this.tok;
    if (this.isOp('-') || this.isOp('+')) { this.next(); return { t: 'un', op: t.v, e: this.unaryExpr(), pos: t }; }
    if (t.k === 'id' && t.u === 'NOT') { this.next(); return { t: 'un', op: 'NOT', e: this.unaryExpr(), pos: t }; }
    return this.operand();
  }

  /** One operand: literal, special word, built-in call, parenthesised expression or (qualified) name. */
  operand() {
    const t = this.tok;
    switch (t.k) {
      case 'num': this.next(); return { t: 'num', v: t.v, pos: t };
      case 'str': this.next(); return { t: 'str', v: t.v, pos: t };
      case 'typed': this.next(); return { t: 'typed', kind: t.v[0], v: t.v.slice(2), pos: t };
      case 'special': {
        this.next();
        if (t.u === '*ALL') {
          if (this.tok.k === 'str') { const s = this.next(); return { t: 'special', name: '*ALL', text: s.v, pos: t }; }
          return { t: 'special', name: '*ALL', pos: t };
        }
        if (t.u === '*IN' && this.isOp('(')) return { t: 'special', name: '*IN', args: this.args(), pos: t };
        return { t: 'special', name: t.u, pos: t };
      }
      case 'bif': {
        this.next();
        this.ptf(t);
        const known = BUILTINS[t.u];
        if (!known) throw new SyntaxProblem(t, `${t.v} is not a built-in function`, 'RPG-BIF');
        const args = this.isOp('(') ? this.args() : [];
        if (args.length < known[0] || args.length > known[1]) {
          this.diags.error('RPG-BIFARGS', t, `${t.v} takes ${known[0] === known[1] ? known[0] : `${known[0]} to ${known[1]}`} argument${known[1] === 1 ? '' : 's'}, found ${args.length}`);
        }
        return this.postfix({ t: 'bif', name: t.u, args, pos: t });
      }
      case 'id': {
        if (['AND', 'OR', 'NOT', 'TO', 'BY', 'DOWNTO'].includes(t.u) && this.peek().v !== '=' && this.peek().v !== ')') this.fail(`Expected an operand, found ${t.v}`);
        this.next();
        const node = { t: 'name', name: t.v, u: t.u, args: null, pos: t };
        if (this.isOp('(')) node.args = this.args();
        return this.postfix(node);
      }
      case 'op':
        if (t.v === '(') {
          this.next();
          const e = this.expr();
          this.expectOp(')', 'to close the parenthesis');
          return { t: 'paren', e, pos: t };
        }
        return this.fail(`Expected an operand, found ${show(t)}`);
      default:
        return this.fail(`Expected an operand, found ${show(t)}`);
    }
  }

  postfix(node) {
    while (this.isOp('.')) {
      const dot = this.next();
      const s = this.tok;
      if (s.k !== 'id') this.fail(`Expected a subfield name after ".", found ${show(s)}`, dot);
      this.next();
      const sub = { t: 'sub', base: node, name: s.v, u: s.u, args: null, pos: s };
      if (this.isOp('(')) sub.args = this.args();
      node = sub;
    }
    return node;
  }

  args() {
    this.next();
    const out = [];
    if (this.isOp(')')) { this.next(); return out; }
    for (;;) {
      if (this.isOp('*') && this.peek().v === ')') { const s = this.next(); out.push({ t: 'star', pos: s }); } else out.push(this.expr());
      if (this.isOp(':')) { this.next(); continue; }
      break;
    }
    this.expectOp(')', 'after the argument list');
    return out;
  }

  ptf(t) { if (PTF_FEATURES.has(t.u)) this.ptfUses.push({ name: t.u, pos: t }); }
}

function isDeclarativeSql(s) {
  return /^\s*(set\s+option|declare|include|whenever)\b/i.test(s.text);
}

function show(t) {
  if (t.k === 'eof') return 'the end of the source';
  if (t.k === 'semi') return '";"';
  if (t.k === 'str') return `literal '${t.v.length > 20 ? `${t.v.slice(0, 20)}...` : t.v}'`;
  if (t.k === 'sql') return 'EXEC SQL';
  return `"${t.v}"`;
}

/** Visits every expression node of a statement tree, depth first. */
export function walkExpr(e, fn) {
  if (!e || typeof e !== 'object') return;
  fn(e);
  switch (e.t) {
    case 'bin': walkExpr(e.l, fn); walkExpr(e.r, fn); break;
    case 'un': case 'paren': walkExpr(e.e, fn); break;
    case 'sub': walkExpr(e.base, fn); e.args?.forEach((a) => walkExpr(a, fn)); break;
    case 'name': case 'bif': case 'special': e.args?.forEach((a) => walkExpr(a, fn)); break;
    default:
  }
}
