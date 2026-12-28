import { SqlParser } from './parser.mjs';
import { Resolver, showSql, sqlClass, sqlCompatible } from './resolve.mjs';
import { classOf, precisionOf, showType } from '../rpg/types.mjs';
import { childLists, walkStatements } from '../rpg/analyze.mjs';
import { walkExpr } from '../rpg/parser.mjs';
import { nameText } from '../rpg/symbols.mjs';

const MAX_LINE = 100;
/** Statements after which the program needs no look at SQLCODE, because nothing depends on the outcome. */
const NO_STATUS = new Set(['setOption', 'declareCursor', 'declareStatement', 'include', 'whenever', 'close', 'getDiagnostics', 'setTransaction']);
const DECLARATIVE = new Set(['setOption', 'declareCursor', 'declareStatement', 'include', 'whenever']);

const OPTIONS = {
  ALWBLK: ['*ALLREAD', '*NONE', '*READ'], ALWCPYDTA: ['*YES', '*NO', '*OPTIMIZE'], CLOSQLCSR: ['*ENDACTGRP', '*ENDMOD', '*ENDPGM', '*ENDSQL', '*ENDJOB'],
  COMMIT: ['*CHG', '*NONE', '*CS', '*ALL', '*RR'], CONACC: ['*DFT', '*CURCMT', '*WAIT'], DATFMT: ['*JOB', '*ISO', '*EUR', '*USA', '*JIS', '*MDY', '*DMY', '*YMD', '*JUL'], DATSEP: null, DBGVIEW: null,
  DECMPT: ['*PERIOD', '*COMMA', '*SYSVAL', '*JOB'], DECRESULT: null, DFTRDBCOL: null, DLYPRP: ['*YES', '*NO'], DYNDFTCOL: ['*YES', '*NO'], DYNUSRPRF: ['*OWNER', '*USER'], EVENTF: ['*YES', '*NO'], LANGID: null, MONITOR: null,
  NAMING: ['*SYS', '*SQL'], OPTLOB: ['*YES', '*NO'], OUTPUT: null, RDBCNNMTH: null, SQLCA: ['*YES', '*NO'], SQLCURRULE: ['*DB2', '*STD'], SQLPATH: null, SRTSEQ: null, SYSTIME: ['*YES', '*NO'], TGTRLS: null, TIMFMT: ['*HMS', '*ISO', '*EUR', '*USA', '*JIS'], TIMSEP: null, USRPRF: ['*OWNER', '*USER', '*NAMING'],
};

const plain = (e) => (e?.t === 'paren' ? plain(e.e) : e);

/** Checks the EXEC SQL statements of one module against its declarations and the schema model. */
export class EmbeddedSql {
  constructor({ model, diags, config, file }) {
    this.model = model;
    this.diags = diags;
    this.config = config ?? {};
    this.file = file;
    this.cursors = new Map();
    this.prepared = new Map();
    this.first = null;
    this.statements = [];
    /** First use of every host variable of the form structure.subfield. */
    this.qualified = new Map();
  }

  statement(an, info) {
    const { stmt } = info;
    this.an = an;
    this.info = info;
    const at = { file: stmt.pos.file, line: stmt.bodyLine, col: stmt.bodyCol, embedded: true };
    const s = new SqlParser(stmt.text, at, this.diags).single();
    if (!s) return;
    s.exec = stmt.pos;
    info.sql = s;
    this.statements.push(info);
    if (s.t === 'setOption') this.setOption(s);
    else this.first ??= s;
    const r = new Resolver(this.model, this.diags, {
      host: (h, want) => this.input(h, want),
      expand: (h) => this.expand(h),
    });
    this.resolver = r;
    switch (s.t) {
      case 'selectInto': {
        const res = r.query(s.q);
        this.into(s.q.into, res, s, 'SELECT INTO');
        if (s.q.forUpdate) this.diags.error('SQL-SYNTAX', s.pos, 'FOR UPDATE is not allowed in SELECT INTO');
        break;
      }
      case 'valuesInto': this.into(s.into, r.statement(s), s, 'VALUES INTO'); break;
      case 'query': this.diags.error('SQL-NOINTO', s.pos, 'An embedded query needs INTO or a cursor'); break;
      case 'insert': case 'update': case 'delete': case 'merge':
        r.statement(s);
        if (s.cursor) this.useCursor(s.cursor.v, s.cursor, s.t);
        if (s.t === 'insert' && s.blocked) this.input(s.blocked, { dir: 'in', type: { b: 'INTEGER' } });
        break;
      case 'declareCursor': this.declareCursor(s, r); break;
      case 'open': { const c = this.useCursor(s.cursor, s.pos, 'open'); if (c) { c.opens.push(info); if (c.prepared ? false : s.using.length) this.diags.error('SQL-CURSOR', s.pos, `Cursor ${s.cursor} is static and takes no USING`); } s.using.forEach((e) => r.expr(e, [])); break; }
      case 'close': { const c = this.useCursor(s.cursor, s.pos, 'close'); if (c) c.closes.push(info); break; }
      case 'fetch': this.fetch(s); break;
      case 'commit': case 'rollback': an.commit(s.t, s.pos); break;
      case 'set': this.set(s, r); break;
      case 'call': this.call(s, r); break;
      case 'prepare': this.prepared.set(s.name.toUpperCase(), s); this.input(s.from, { dir: 'in', type: { b: 'VARCHAR', len: 32740 }, what: 'statement text' }); break;
      case 'execute': if (!this.prepared.has(s.name.toUpperCase())) this.diags.error('SQL-CURSOR', s.pos, `Statement ${s.name} is not prepared before this line`); s.using.forEach((e) => r.expr(e, [])); break;
      case 'executeImmediate': r.expr(s.from, [], undefined, { type: { b: 'VARCHAR', len: 32740 } }); break;
      case 'getDiagnostics': for (const i of s.items) this.output(i.to, { type: null, nullable: false }, 'GET DIAGNOSTICS'); break;
      case 'whenever': if (!/^CONTINUE$/i.test(s.action)) this.diags.error('SQL-WHENEVER', s.pos, 'WHENEVER hides control flow; test SQLCODE after each statement'); break;
      case 'include': if (['SQLCA', 'SQLDA'].includes(s.name.toUpperCase())) this.diags.error('SQL-INCLUDE', s.pos, `INCLUDE ${s.name} is not needed: the precompiler adds the SQLCA`); else this.diags.error('SQL-INCLUDE', s.pos, 'Use /include for copy members so RPGPPOPT(*LVL2) and this checker see them'); break;
      case 'lock': r.target(s.name, 'LOCK'); break;
      case 'setOption': case 'savepoint': case 'release': case 'setTransaction': case 'setRegister': break;
      default: this.diags.error('SQL-EXEC', s.pos, `Statement ${s.t} is not allowed in a program of this project`);
    }
    if (!NO_STATUS.has(s.t)) this.status(info, s);
  }

  setOption(s) {
    if (this.first) this.diags.error('SQL-OPTION', s.pos, `SET OPTION must be the first SQL statement of the module; line ${this.first.pos.line} comes earlier`);
    if (this.optionSeen) this.diags.error('SQL-OPTION', s.pos, 'SET OPTION is coded twice');
    this.optionSeen = s;
    for (const o of s.options) {
      if (!Object.hasOwn(OPTIONS, o.name)) { this.diags.error('SQL-OPTION', o.pos, `${o.name} is not a SET OPTION keyword`); continue; }
      const allowed = OPTIONS[o.name];
      if (allowed && !allowed.includes(o.value)) this.diags.error('SQL-OPTION', o.pos, `${o.name} = ${o.value} is not valid; use one of ${allowed.join(', ')}`);
      const required = this.config.setOption?.[o.name];
      if (required && ![required].flat().includes(o.value)) this.diags.error('SQL-OPTION', o.pos, `${o.name} must be ${[required].flat().join(' or ')} in this project, not ${o.value}`);
    }
    for (const [name, value] of Object.entries(this.config.setOption ?? {})) if (!s.options.some((o) => o.name === name)) this.diags.error('SQL-OPTION', s.pos, `SET OPTION must contain ${name} = ${value}`);
  }

  // -------------------------------------------------------------- host variables

  /** Finds the declaration of a host variable and reports shapes SQL cannot use. */
  resolveHost(h, { write = false, structure = false, what = '' } = {}) {
    const bad = (m, rule = 'SQL-HOST') => { this.diags.error(rule, h.pos, m); return null; };
    const parts = h.u.split('.');
    const sym = this.info.scope.lookup(parts[0]);
    if (!sym) return bad(`Host variable :${h.name} is not declared`, 'SQL-UNDEF');
    sym.used = true;
    if (sym.subOf) sym.subOf.used = true;
    if (write) sym.written = true;
    if (sym.kind === 'const' && !write && !h.ind) return this.an.decls.typeOf(sym);
    if (sym.kind !== 'var' && sym.kind !== 'field') return bad(`:${h.name} is not a variable`);
    if (sym.template) return bad(`:${h.name} is a TEMPLATE and has no storage`);
    if (write && (sym.parm?.pass === 'const' || sym.isConst)) bad(`:${h.name} is a CONST parameter and cannot receive a value`);
    if (/^(SQ|RDI|DSN)/.test(sym.u)) bad(`:${h.name}: host variable names cannot start with SQ, SQL, RDI or DSN`);
    let t = this.an.decls.typeOf(sym);
    if (parts.length > 1) {
      if (!t) return null;
      if (t.b !== 'ds') return bad(`:${h.name}: ${sym.name} is ${showType(t)}, not a data structure`);
      if (t.dim) return bad(`:${h.name}: ${sym.name} is an array; SQL accepts no index, so copy the element first`);
      const sub = t.ds.subs.get(parts[1]);
      if (!sub) return bad(`:${h.name}: ${sym.name} has no subfield ${h.name.split('.')[1]}`, 'SQL-UNDEF');
      t = sub.type;
      if (!this.qualified.has(h.u)) this.qualified.set(h.u, h);
      if (sym.kind === 'var' && !sym.qualified && !sym.decl?.like && sym.decl && !sym.parm && sym.isDs && !sym.decl.kws.some((k) => k.name === 'QUALIFIED' || k.name === 'LIKEDS')) { /* DS.field is accepted for unqualified structures too */ }
    }
    if (!t) return null;
    if (t.dim && t.b !== 'ds') return bad(`:${h.name} is an array (${showType(t)}); SQL accepts only scalars and structures`);
    if (t.dim && !structure) return bad(`:${h.name} is a structure array, which only a blocked FETCH or INSERT accepts`);
    if (t.b !== 'ds') this.scalar(t, h, what);
    return t;
  }

  scalar(t, h) {
    const bad = (m) => this.diags.error('SQL-HOST', h.pos, m);
    if (t.locator) return;
    if (t.b === 'uns') bad(`:${h.name} is ${showType(t)}; SQL has no unsigned integers`);
    else if (t.b === 'ptr') bad(`:${h.name} is a pointer`);
    else if (t.b === 'int' && t.d === 3) bad(`:${h.name} is int(3); the smallest SQL integer is SMALLINT, int(5)`);
    else if (t.b === 'char' && t.len > 32766) bad(`:${h.name} is ${showType(t)}; CHAR host variables end at 32766 bytes, declare it with SQLTYPE(CLOB: n)`);
    else if (t.b === 'varchar' && (t.len > 32740 || t.prefix === 4)) bad(`:${h.name} is ${showType(t)}; the precompiler supports a 2-byte length prefix and at most 32740 bytes`);
    if (t.unresolved) bad(`:${h.name}: its length is ${t.unresolved === 'bif' ? 'a built-in function' : 'a named constant'}, which the precompiler does not resolve; write the number`);
  }

  /** The SQL type of a host variable. CCSID 1208 is kept, because it decides about bytes and order. */
  sqlType(t) {
    const type = this.plainSqlType(t);
    return type && ['*UTF8', '1208', 1208].includes(t.ccsid) ? { ...type, ccsid: 1208 } : type;
  }

  plainSqlType(t) {
    if (!t) return null;
    if (t.lob) return { b: t.lob, len: t.lobLen };
    if (t.locator) return { b: t.locator };
    switch (t.b) {
      case 'char': return { b: t.binary ? 'BINARY' : 'CHAR', len: t.len };
      case 'varchar': return { b: t.binary ? 'VARBINARY' : 'VARCHAR', len: t.len };
      case 'packed': case 'zoned': case 'bindec': case 'numlit': return { b: 'DECIMAL', len: t.d, scale: t.s ?? 0 };
      case 'int': return { b: { 5: 'SMALLINT', 10: 'INTEGER', 20: 'BIGINT' }[t.d] ?? 'INTEGER' };
      case 'uns': return { b: 'BIGINT' };
      case 'ind': return { b: 'BOOLEAN' };
      case 'date': return { b: 'DATE' };
      case 'time': return { b: 'TIME' };
      case 'timestamp': return { b: 'TIMESTAMP' };
      default: return null;
    }
  }

  indicator(h, count = 1) {
    if (!h.ind) return;
    const t = this.resolveIndicator(h.ind);
    if (!t) return;
    if (t.b !== 'int' || t.d !== 5) this.diags.error('SQL-INDICATOR', h.ind, `Null indicator :${h.ind.v} must be int(5), it is ${showType(t)}`);
    if (count > 1 && (t.dim ?? 1) < count) this.diags.error('SQL-INDICATOR', h.ind, `Null indicator array :${h.ind.v} has ${t.dim ?? 1} elements for ${count} fields`);
  }

  resolveIndicator(tok) {
    const parts = tok.u.split('.');
    const sym = this.info.scope.lookup(parts[0]);
    if (!sym) { this.diags.error('SQL-UNDEF', tok, `Null indicator :${tok.v} is not declared`); return null; }
    sym.used = true;
    sym.written = true;
    let t = this.an.decls.typeOf(sym);
    if (parts.length > 1) t = t?.ds?.subs.get(parts[1])?.type ?? null;
    return t;
  }

  input(h, want) {
    if (h.t !== 'host') return null;
    const t = this.resolveHost(h);
    if (!t) return null;
    if (t.b === 'ds' && !t.lob) { this.diags.error('SQL-HOST', h.pos, `:${h.name} is a data structure where one value is expected`); return null; }
    this.indicator(h);
    const st = this.sqlType(t);
    const col = want?.col;
    if (st && want?.type && col && sqlClass(st) === sqlClass(want.type)) {
      const scale = (x) => (x.b === 'DECIMAL' ? x.scale : 0);
      if (st.b === 'DECIMAL' && ['DECIMAL', 'NUMERIC', 'INTEGER', 'BIGINT', 'SMALLINT'].includes(want.type.b) && scale(st) > scale(want.type) && want.what) this.diags.warning('SQL-HOSTSCALE', h.pos, `:${h.name} has ${st.scale} decimals, ${want.what} ${showSql(want.type)} cuts them without rounding`);
      if (want.what && st.b === 'DECIMAL' && want.type.b === 'DECIMAL' && st.len - st.scale > want.type.len - want.type.scale) this.diags.info('SQL-HOSTLEN', h.pos, `:${h.name} ${showSql(st)} can exceed ${want.what} ${showSql(want.type)}`);
      if (want.what && (st.b === 'VARCHAR' || st.b === 'CHAR') && want.type.len && st.len > want.type.len) this.diags.info('SQL-HOSTLEN', h.pos, `:${h.name} ${showSql(st)} is longer than ${want.what} ${showSql(want.type)}; a longer value fails with SQLCODE -404`);
    }
    return st;
  }

  /** Splits a host structure in a VALUES row into its fields. */
  expand(h) {
    const parts = h.u.split('.');
    const sym = this.info.scope.lookup(parts[0]);
    const base = sym ? this.an.decls.typeOf(sym) : null;
    const t = parts.length > 1 ? base?.ds?.subs.get(parts[1])?.type : base;
    if (!t || t.b !== 'ds' || t.lob) return null;
    this.resolveHost(h, { structure: true });
    return this.fields(t, h);
  }

  fields(t, h) {
    return [...t.ds.subs.values()].flatMap((f) => {
      if (f.type?.b === 'ds' && !f.type.lob) { this.diags.error('SQL-HOST', h.pos, `:${h.name} contains structure ${f.name}; a host structure cannot nest`); return []; }
      if (f.type?.dim) { this.diags.error('SQL-HOST', h.pos, `:${h.name} contains array ${f.name}`); return []; }
      if (f.type && !f.type.lob) this.scalar(f.type, { name: `${h.name}.${f.name}`, pos: h.pos });
      return [{ t: 'field', name: `:${h.name}.${f.name}`, type: this.sqlType(f.type), pos: h.pos }];
    });
  }

  /** Checks receiving host variables against the result columns. */
  into(list, res, s, what, { rows = false } = {}) {
    const targets = [];
    for (const h of list) {
      const t = this.resolveHost(h, { write: true, structure: rows });
      if (!t) { targets.push({ unknown: true, h }); continue; }
      if (rows && !(t.b === 'ds' && t.dim)) this.diags.error('SQL-HOST', h.pos, `:${h.name} must be a structure array for a blocked FETCH`);
      if (t.b === 'ds' && !t.lob) {
        const fs = this.fields(t, h);
        if (h.ind) this.indicator(h, fs.length);
        fs.forEach((f) => targets.push({ h, type: f.type, name: f.name, ind: !!h.ind }));
      } else {
        this.indicator(h);
        targets.push({ h, type: this.sqlType(t), name: `:${h.name}`, ind: !!h.ind });
      }
    }
    if (!res || res.external) return;
    if (targets.some((t) => t.unknown) && targets.length !== res.cols.length) return;
    if (targets.length !== res.cols.length) { this.diags.error('SQL-COLUMNS', s.pos, `${what} returns ${res.cols.length} column${res.cols.length === 1 ? '' : 's'} into ${targets.length} host variable${targets.length === 1 ? '' : 's'}`); return; }
    res.cols.forEach((c, i) => this.receive(targets[i], c, what));
  }

  receive(target, c, what) {
    if (target.unknown) return;
    const pos = target.h.pos;
    const label = c.name ? `column ${c.name}` : 'the result column';
    // A stored NULL is ordinary data. A function that returns NULL for bad input ends in the SQLCODE test.
    if (c.nullable && c.type && !target.ind) this.diags.add(c.src ? 'error' : 'warning', 'SQL-NULLIND', pos, `${what}: ${label} can be null and ${target.name} has no null indicator (SQLCODE -305); add one or use COALESCE`);
    if (!c.type || !target.type) return;
    if (!sqlCompatible(c.type, target.type)) { this.diags.error('SQL-TYPE', pos, `${what}: ${label} is ${showSql(c.type)}, ${target.name} is ${showSql(target.type)}`); return; }
    const from = sqlClass(c.type);
    if (from === 'char' && sqlClass(target.type) === 'char' && c.type.len && target.type.len && c.type.len > target.type.len) this.diags.warning('SQL-TRUNC', pos, `${what}: ${label} ${showSql(c.type)} can be truncated in ${target.name} ${showSql(target.type)}`);
    if (['date', 'timestamp'].includes(from) && sqlClass(target.type) === 'char' && target.type.len < (from === 'date' ? 10 : 26)) this.diags.error('SQL-TRUNC', pos, `${what}: ${target.name} ${showSql(target.type)} is too short for ${label} ${showSql(c.type)}`);
    if (from === 'num') {
      const p = (t) => (t.b === 'DECIMAL' || t.b === 'NUMERIC' ? [t.len - t.scale, t.scale] : [{ SMALLINT: 5, INTEGER: 10, BIGINT: 19 }[t.b] ?? 31, 0]);
      const [ci, cs] = p(c.type);
      const [ti, ts] = p(target.type);
      if (cs > ts) this.diags.error('SQL-TRUNC', pos, `${what}: ${label} ${showSql(c.type)} loses decimals in ${target.name} ${showSql(target.type)}`);
      else if (ci > ti && c.src) this.diags.warning('SQL-TRUNC', pos, `${what}: ${label} ${showSql(c.type)} can overflow ${target.name} ${showSql(target.type)}`);
    }
  }

  output(h, col, what) { this.into([h], { cols: [col], external: false }, { pos: h.pos }, what); }

  // -------------------------------------------------------------- cursors

  declareCursor(s, r) {
    const u = s.u;
    const old = this.cursors.get(u);
    if (old) this.diags.error('SQL-DUP', s.pos, `Cursor ${s.name} is already declared on line ${old.pos.line}`);
    let res = null;
    if (s.q) {
      res = r.query(s.q);
      if (s.q.forUpdate && (s.q.orderBy || s.q.t !== 'select' || s.q.groupBy || (s.q.from?.length ?? 0) !== 1 || s.q.from[0].t !== 'table') && !s.opts.scroll) this.diags.warning('SQL-CURSOR', s.pos, `Cursor ${s.name} is FOR UPDATE with a query that may be read-only`);
    } else if (!this.prepared.has(s.prepared.toUpperCase())) this.lateStatements = [...(this.lateStatements ?? []), s];
    this.cursors.set(u, { name: s.name, pos: s.pos, res, prepared: s.prepared ?? null, hold: !!s.opts.hold, scope: this.info.scope, info: this.info, opens: [], closes: [], fetches: [], updatable: !!s.q?.forUpdate });
  }

  useCursor(name, pos, what) {
    const c = this.cursors.get(name.toUpperCase());
    if (!c) { this.diags.error('SQL-CURSOR', pos, `Cursor ${name} is not declared before this ${what.toUpperCase()}`); return null; }
    if (what === 'open' && c.scope !== this.info.scope) this.diags.error('SQL-CURSOR', pos, `Cursor ${name} is declared in another procedure; DECLARE CURSOR and OPEN must share a scope so the host variables resolve the same way`);
    return c;
  }

  fetch(s) {
    const c = this.useCursor(s.cursor, s.cursorPos, 'fetch');
    if (s.rows) { const t = this.resolver.expr(s.rows, [], undefined, { type: { b: 'INTEGER' } }); if (t.type && sqlClass(t.type) !== 'num') this.diags.error('SQL-TYPE', s.pos, 'Row count of FETCH must be a number'); }
    if (c) c.fetches.push(this.info);
    this.into(s.into, c?.res ?? null, s, `FETCH ${s.cursor}`, { rows: !!s.rows });
  }

  set(s, r) {
    for (const a of s.assigns) {
      const res = a.q ? r.query(a.q) : { cols: a.list.map((e) => ({ ...r.expr(e, []), pos: e.pos })), external: false };
      this.into(a.to, res, s, 'SET');
    }
  }

  call(s, r) {
    s.args.forEach((e) => r.expr(e, []));
    if (s.name.t === 'host' || s.name.k === 'host') return;
    const schema = s.name.schema?.toUpperCase();
    if (schema && ['QSYS2', 'SYSTOOLS', 'SYSPROC'].includes(schema)) return;
    const p = this.model.procedures.find((x) => x.name.u === s.name.u);
    if (!p) this.diags.error('SQL-UNDEF', s.name.pos, `Procedure ${s.name.name} is not defined in the schema`);
    else if (p.parms.length !== s.args.length) this.diags.error('SQL-COLUMNS', s.pos, `Procedure ${p.name.name} takes ${p.parms.length} parameters, found ${s.args.length}`);
  }

  // -------------------------------------------------------------- status checks

  /** The statement after an executable SQL statement must look at SQLCODE or SQLSTATE. */
  status(info, s) {
    let siblings = info.siblings;
    let index = info.index;
    let outer = info.outer;
    let checked = null;
    for (;;) {
      const next = siblings[index + 1];
      if (next) { checked = this.readsStatus(next) ? [siblings, index + 1] : null; break; }
      if (!outer) break;
      const parent = outer[0][outer[1]];
      if ((parent.t === 'dow' || parent.t === 'dou') && refersStatus(parent.cond)) { checked = [outer[0], outer[1]]; break; }
      if (['dow', 'dou', 'for', 'foreach'].includes(parent.t)) { const head = parent.body[0]; checked = head && this.readsStatus(head) ? [parent.body, 0] : null; break; }
      [siblings, index, outer] = [outer[0], outer[1], outer[2]];
    }
    const verb = { selectInto: 'SELECT INTO', valuesInto: 'VALUES INTO' }[s.t] ?? s.t.toUpperCase();
    if (!checked) { this.diags.error('SQL-STATUS', s.exec, `${verb} is not followed by a test of SQLCODE or SQLSTATE`); return; }
    const mayMiss = (s.t === 'selectInto' && !this.alwaysOneRow(s.q)) || s.t === 'fetch';
    if (mayMiss && !this.testsNotFound(checked) && !this.hasDefaults(info, s)) this.diags.warning('SQL-NOTFOUND', s.exec, `${verb} can find no row (SQLCODE 100), and the statements after it do not test for that`);
    if (mayMiss && this.config.rowProcedures?.length && !this.looksForError(info)) this.diags.warning('SQL-ERRORLOST', s.exec, `An SQL error of this ${verb} looks like a missing row, because nothing after it tells the two apart`);
  }

  /** Whether anything before the next SQL statement looks at SQLCODE in another way than through a row procedure. */
  looksForError({ siblings, index, outer }) {
    const rowTests = new Set(this.config.rowProcedures.map((n) => n.toUpperCase()));
    const otherwise = (e) => {
      let uses = 0;
      walkExpr(e, (x) => { if (isStatus(x)) uses++; else if (x.t === 'name' && rowTests.has(x.u)) uses -= x.args?.filter(isStatus).length ?? 0; });
      return uses > 0;
    };
    const looks = (stmt) => headExpressions(stmt).some(otherwise) || childLists(stmt).flat().some(looks);
    for (;;) {
      for (const next of siblings.slice(index + 1)) {
        if (looks(next)) return true;
        if (next.t === 'sql' && !/^\s*close\b/i.test(next.text)) return false;
      }
      if (!outer) return false;
      [siblings, index, outer] = outer;
    }
  }

  /** A missing row is handled when every receiving variable was set just before the statement. */
  hasDefaults(info, s) {
    const set = new Set();
    for (const p of info.siblings.slice(0, info.index)) {
      if (p.t === 'sql') set.clear();
      if (p.t === 'assign' && p.op === '=') set.add(nameText(p.target).toUpperCase());
      if (p.t === 'op' && ['CLEAR', 'RESET'].includes(p.op) && p.args[0]) set.add(nameText(p.args[0]).toUpperCase());
    }
    const into = s.into ?? s.q?.into ?? [];
    return into.length > 0 && into.every((h) => set.has(h.u) || set.has(h.u.split('.')[0]));
  }

  alwaysOneRow(q) {
    if (q.t !== 'select' || q.groupBy) return false;
    if (q.items.every((it) => !it.star && hasAggregate(it.e))) return true;
    return (q.from ?? []).length === 1 && q.from[0].t === 'table' && q.from[0].name.u === 'SYSDUMMY1';
  }

  readsStatus(stmt) {
    if (stmt.t === 'sql') return /^\s*get\s+diagnostics\b/i.test(stmt.text);
    const direct = headExpressions(stmt).some(refersStatus);
    if (direct) return true;
    const checkers = new Set((this.config.statusProcedures ?? []).map((n) => n.toUpperCase()));
    return headExpressions(stmt).some((e) => { let hit = false; walkExpr(e, (x) => { if (x.t === 'name' && checkers.has(x.u)) hit = true; }); return hit; });
  }

  testsNotFound([siblings, from]) {
    const rowTests = new Set((this.config.rowProcedures ?? []).map((n) => n.toUpperCase()));
    for (let i = from; i < siblings.length; i++) {
      if (i > from && siblings[i].t === 'sql') return false;
      let hit = false;
      const look = (e) => walkExpr(e, (x) => {
        if (x.t === 'name' && rowTests.has(x.u)) hit = true;
        if (x.t !== 'bin') return;
        const names = [x.l, x.r].map((y) => plain(y));
        const sql = names.some((n) => n?.t === 'name' && ['SQLCODE', 'SQLCOD', 'SQLSTATE', 'SQLSTT'].includes(n.u));
        if (!sql) return;
        const lit = names.find((n) => n?.t === 'num' || n?.t === 'str' || (n?.t === 'name' && !/^SQL/.test(n.u)));
        // "= 0" tells success from no row as well as "= 100" does, "< 0" does not.
        if (lit && (['100', '02000'].includes(lit.v) || lit.t === 'name' || (['0', '00000'].includes(lit.v) && ['=', '<>', '>'].includes(x.op)))) hit = true;
        if (names.some((n) => n?.t === 'special')) hit = true;
      });
      headExpressions(siblings[i]).forEach(look);
      if (!hit) walkStatements(childLists(siblings[i]).flat(), (st) => headExpressions(st).forEach(look));
      if (hit) return true;
    }
    return false;
  }

  finish(analysis) {
    if (this.statements.some((i) => !DECLARATIVE.has(i.sql.t)) && this.config.setOption && !this.optionSeen) this.diags.error('SQL-OPTION', { file: this.file, line: 1, col: 1 }, `Module has embedded SQL and no SET OPTION; the project needs ${Object.entries(this.config.setOption).map(([k, v]) => `${k} = ${v}`).join(', ')}`);
    for (const s of this.lateStatements ?? []) if (!this.prepared.has(s.prepared.toUpperCase())) this.diags.error('SQL-CURSOR', s.pos, `Statement ${s.prepared} of cursor ${s.name} is never prepared`);
    const committers = new Set((this.config.commitProcedures ?? []).map((n) => n.toUpperCase()));
    for (const c of this.cursors.values()) {
      if (!c.opens.length) this.diags.warning('SQL-CURSOR', c.pos, `Cursor ${c.name} is never opened`);
      else if (!c.fetches.length) this.diags.warning('SQL-CURSOR', c.pos, `Cursor ${c.name} is opened but never fetched`);
      if (c.opens.length && !c.closes.length) this.diags.error('SQL-CURSOR', c.opens[0].stmt.pos, `Cursor ${c.name} is never closed; a second call would fail with SQLCODE -502`);
      if (c.hold) continue;
      for (const f of c.fetches) {
        if (!f.loop) continue;
        walkStatements(f.loop.body, (st) => {
          const sqlCommit = st.t === 'sql' && /^\s*(commit|rollback)\b(?!.*\bto\s+savepoint\b)/i.test(st.text);
          const viaCall = headExpressions(st).some((e) => { let hit = false; walkExpr(e, (x) => { if (x.t === 'name' && committers.has(x.u)) hit = true; }); return hit; });
          if (sqlCommit || viaCall) this.diags.error('SQL-HOLD', st.pos, `The transaction ends inside the loop that fetches ${c.name}, which is not WITH HOLD, so the next FETCH fails with SQLCODE -501`);
        });
      }
    }
    this.uniqueNames(analysis);
  }

  /**
   * The precompiler accepts one level of qualification: it also reads S1.S2 as the end of DS.S1.S2, so no other name of the
   * module may end like that. Embedded SQL programming, "Using host structures in ILE RPG applications that use SQL",
   * https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rzajppdf.pdf
   */
  uniqueNames({ global, analyzer }) {
    const nested = new Map();
    const collect = (type, path) => {
      for (const sub of type?.ds?.subs.values() ?? []) {
        if (sub.type?.b !== 'ds') continue;
        for (const f of sub.type.ds.subs.values()) nested.set(`${sub.u}.${f.u}`, `${path}.${sub.name}.${f.name}`);
        collect(sub.type, `${path}.${sub.name}`);
      }
    };
    for (const scope of [global, ...analyzer.mod.procs.map((p) => p.scope)]) for (const sym of scope?.map.values() ?? []) if (sym.kind === 'var' && !sym.template) collect(analyzer.decls.typeOf(sym), sym.name);
    for (const [u, h] of this.qualified) if (nested.has(u)) this.diags.error('SQL-HOST', h.pos, `:${h.name} also ends the name ${nested.get(u)}, so the precompiler may call it ambiguous; use another name for the structure or copy the field`);
  }
}

/** Expressions evaluated by the statement itself, without the statements nested in it. */
export function headExpressions(s) {
  switch (s.t) {
    case 'assign': return [s.e];
    case 'call': return [s.e];
    case 'if': return s.branches.map((b) => b.cond);
    case 'dow': case 'dou': return [s.cond];
    case 'select': return [s.subject, ...s.whens.map((w) => w.cond)].filter(Boolean);
    case 'return': return s.e ? [s.e] : [];
    case 'op': return s.args;
    case 'for': return [s.from, s.to, s.by].filter(Boolean);
    default: return [];
  }
}

function isStatus(e) { return e.t === 'name' && ['SQLCODE', 'SQLCOD', 'SQLSTATE', 'SQLSTT'].includes(e.u); }

function refersStatus(e) {
  let hit = false;
  if (e) walkExpr(e, (x) => { if (isStatus(x)) hit = true; });
  return hit;
}

function hasAggregate(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.t === 'subq' || e.t === 'exists') return false;
  if (e.t === 'fn' && !e.over && ['COUNT', 'COUNT_BIG', 'SUM', 'AVG', 'MIN', 'MAX', 'LISTAGG', 'JSON_ARRAYAGG', 'JSON_OBJECTAGG'].includes(e.name)) return true;
  return Object.entries(e).some(([k, v]) => k !== 'pos' && k !== 'resolved' && (Array.isArray(v) ? v.some(hasAggregate) : hasAggregate(v)));
}

/** Comparisons with codes that Db2 for i never returns for a lock conflict. */
export function checkForeignCodes(mod, diags) {
  const look = (e) => walkExpr(e, (x) => {
    if (x.t !== 'bin') return;
    const [l, r] = [plain(x.l), plain(x.r)];
    const name = [l, r].find((n) => n?.t === 'name' && /^SQL(CODE?|STATE|STT)$/.test(n.u));
    if (!name) return;
    const lit = l === name ? r : l;
    const v = lit?.t === 'un' ? `${lit.op}${plain(lit.e)?.v}` : lit?.v;
    if (v === '-911' || v === '40001') diags.error('SQL-STATE', x.pos, `Db2 for i reports a lock timeout as SQLCODE -913, SQLSTATE 57033, not ${v}`);
  });
  const all = (stmts) => walkStatements(stmts, (s) => headExpressions(s).forEach(look));
  all(mod.stmts);
  for (const p of mod.procs) { all(p.stmts); if (p.onExit) all(p.onExit.stmts); }
}

export function checkLineLength(file, text, diags) {
  text.split('\n').forEach((l, i) => { if (l.length > MAX_LINE) diags[/^\s*\/\//.test(l) ? 'warning' : 'error']('SQL-LINELEN', { file, line: i + 1, col: MAX_LINE + 1 }, `Line has ${l.length} characters; the 7.5 SQL precompiler ignores everything after column ${MAX_LINE} of a stream file`); });
}

export { classOf, precisionOf };
