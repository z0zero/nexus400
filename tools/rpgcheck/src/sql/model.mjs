import path from 'node:path';
import { SqlParser } from './parser.mjs';
import { Resolver, showSql, sqlClass, sqlCompatible } from './resolve.mjs';

const KIND_BY_EXT = { '.table': 'table', '.view': 'view', '.index': 'index', '.sqlseq': 'sequence', '.sqltrg': 'trigger', '.sqlprc': 'procedure' };
const EXTERNAL_SCHEMAS = new Set(['QSYS2', 'SYSIBM', 'SYSTOOLS', 'QSYS', 'SYSPROC']);
/** IBM i services used by the project. Columns: https://www.ibm.com/docs/en/i/7.5.0?topic=services-env-sys-info-view */
const text = (name, len) => ({ name, u: name, type: { b: 'VARCHAR', len }, nullable: true });
const whole = (name, b = 'INTEGER') => ({ name, u: name, type: { b }, nullable: true });
const SERVICES = new Map([
  ['SYSIBMADM.ENV_SYS_INFO', [text('OS_NAME', 256), text('OS_VERSION', 256), text('OS_RELEASE', 256), text('HOST_NAME', 256), whole('TOTAL_CPUS'), whole('CONFIGURED_CPUS'), whole('CONFIGURED_MEMORY', 'BIGINT'), whole('TOTAL_MEMORY')]],
]);
const SYSTEM_NAME = /^[A-Z$#@][A-Z0-9_$#@]{0,9}$/;

/** Schema model built from the DDL sources, used to check views, triggers and embedded SQL. */
export class SqlModel {
  constructor(diags) {
    this.diags = diags;
    this.tables = new Map();
    this.sequences = new Map();
    this.objects = [];
    this.procedures = [];
    this.triggers = [];
    this.scripts = [];
    this.constraintNames = new Map();
  }

  table(name) {
    if (name.schema) {
      const service = SERVICES.get(`${name.schema.toUpperCase()}.${name.u}`);
      if (service) return { name: name.u, cols: service, service: true };
      if (EXTERNAL_SCHEMAS.has(name.schema.toUpperCase())) return 'external';
    }
    return this.tables.get(name.u) ?? null;
  }

  /** The definition of a column of a table or view, by its SQL or system name. */
  column(name, u) { return this.table(name)?.cols?.find((c) => c.u === u || c.system?.u === u) ?? null; }

  sequence(name) { return this.sequences.get(name.u) ?? null; }

  /** @param {{file: string, text: string}[]} files in installation order */
  load(files, opts = {}) {
    const parsed = [];
    for (const f of files) {
      const ext = path.extname(f.file);
      const stmts = new SqlParser(f.text, { file: f.file }, this.diags).script();
      const creates = stmts.filter((s) => ['table', 'view', 'index', 'sequence', 'trigger', 'procedure'].includes(s.t));
      const top = { file: f.file, line: 1, col: 1 };
      if (KIND_BY_EXT[ext]) {
        if (creates.length !== 1) this.diags.error('SQL-FILE', top, `File must create exactly one object, it creates ${creates.length}`);
        const c = creates[0];
        if (c && c.t !== KIND_BY_EXT[ext]) this.diags.error('SQL-FILE', c.pos, `A ${ext} file must create a ${KIND_BY_EXT[ext]}, found a ${c.t}`);
        if (c) {
          const sys = (c.system?.v ?? c.name.name).toUpperCase();
          const base = path.basename(f.file, ext).toUpperCase();
          if (base !== sys) this.diags.error('SQL-FILE', c.pos, `File name ${path.basename(f.file)} does not match the object name ${sys}`);
          for (const s of stmts) if (s !== c && !(s.t === 'label') && s.t !== 'grant') this.diags.error('SQL-FILE', s.pos, `A ${ext} file holds the object and its labels, not ${s.t}`);
        }
      }
      parsed.push({ ...f, stmts, creates });
      for (const s of creates) this.define(s);
    }
    for (const p of parsed) {
      for (const s of p.stmts) this.check(s, p.file);
      if (!p.creates.length) this.scripts.push(p);
    }
    this.parsed = parsed;
    if (opts.contract) this.checkContract(opts.contract, opts.contractFile);
    return this;
  }

  systemName(s) {
    const long = s.name.name;
    if (s.name.schema) this.diags.error('SQL-SCHEMA', s.name.pos, `${s.name.schema}.${long}: objects are created unqualified so the schema stays a build parameter`);
    if (long.length > 128) this.diags.error('SQL-NAMELEN', s.name.pos, `${long} is longer than 128 characters`);
    if (!s.system && long.length > 10) this.diags.error('SQL-NAMELEN', s.name.pos, `${long} is longer than 10 characters and needs FOR SYSTEM NAME`);
    if (s.system) {
      if (!SYSTEM_NAME.test(s.system.u)) this.diags.error('SQL-NAMELEN', s.system, `System name ${s.system.v} is not a valid object name of at most 10 characters`);
      if (s.system.u === s.name.u) this.diags.error('SQL-NAMELEN', s.system, `System name ${s.system.v} equals the SQL name; omit FOR SYSTEM NAME`);
      if (SYSTEM_NAME.test(s.name.u)) this.diags.error('SQL-NAMELEN', s.system, `${long} is already a valid system name, so FOR SYSTEM NAME is not allowed`);
    }
    return (s.system?.u ?? s.name.u);
  }

  define(s) {
    const sys = s.t === 'trigger' || s.t === 'procedure' ? s.name.u : this.systemName(s);
    this.objects.push({ kind: s.t, name: s.name.name, sys, pos: s.pos, stmt: s });
    if (s.t === 'table' || s.t === 'view' || s.t === 'index') {
      for (const n of new Set([s.name.u, sys])) {
        const old = this.tables.get(n) ?? this.indexes?.get(n);
        if (old) this.diags.error('SQL-DUP', s.name.pos, `Name ${n} is already used by ${old.name} (${old.pos.file})`);
      }
    }
    if (s.t === 'index') { (this.indexes ??= new Map()).set(s.name.u, { name: s.name.name, pos: s.pos }); this.indexes.set(sys, { name: s.name.name, pos: s.pos }); return; }
    if (s.t === 'sequence') this.ordered(s.options, s.pos, `Sequence ${s.name.name}`);
    if (s.t === 'sequence') { const o = { name: s.name.name, sys, pos: s.pos }; if (this.sequences.has(s.name.u)) this.diags.error('SQL-DUP', s.name.pos, `Sequence ${s.name.name} is already defined`); this.sequences.set(s.name.u, o); this.sequences.set(sys, o); return; }
    if (s.t === 'procedure') { this.procedures.push(s); return; }
    if (s.t === 'trigger') {
      if (!SYSTEM_NAME.test(s.name.u)) this.diags.error('SQL-NAMELEN', s.name.pos, `Trigger ${s.name.name} is longer than 10 characters; its program would get a generated name`);
      this.triggers.push(s);
      return;
    }
    if (s.t !== 'table' && s.t !== 'view') return;
    const obj = { kind: s.t, name: s.name.name, u: s.name.u, sys, cols: [], keys: [], stmt: s, pos: s.pos };
    if (s.t === 'table') { obj.cols = s.cols.map((c) => ({ ...c, table: obj })); this.checkColumns(obj); this.domains(obj, s); } else {
      const r = new Resolver(this, this.diags).query(s.q);
      const names = s.cols ?? r.cols.map((c) => ({ name: c.name, u: c.u, system: null, pos: s.pos }));
      if (!r.external && s.cols && s.cols.length !== r.cols.length) this.diags.error('SQL-COLUMNS', s.name.pos, `View ${s.name.name} names ${s.cols.length} columns, its query returns ${r.cols.length}`);
      obj.cols = names.map((n, i) => ({ ...(r.cols[i] ?? {}), name: n.name, u: n.u, system: n.system ?? (s.cols ? null : r.cols[i]?.src?.system), pos: n.pos, table: obj }));
      this.checkColumns(obj, true);
      s.checked = true;
    }
    this.tables.set(obj.u, obj);
    this.tables.set(sys, obj);
  }

  checkColumns(obj, view = false) {
    const names = new Map();
    for (const c of obj.cols) {
      if (!c.u) { this.diags.error('SQL-COLUMNS', obj.pos, `A column of ${obj.name} has no name`); continue; }
      const sys = c.system?.u ?? c.u;
      if (!c.system && c.u.length > 10) this.diags.error('SQL-NAMELEN', c.pos, `Column ${c.name} of ${obj.name} is longer than 10 characters and needs FOR COLUMN`);
      if (c.system && !SYSTEM_NAME.test(c.system.u)) this.diags.error('SQL-NAMELEN', c.system, `System column name ${c.system.v} is not a valid name of at most 10 characters`);
      for (const n of new Set([c.u, sys])) {
        if (names.has(n)) this.diags.error('SQL-DUP', c.pos, `Column name ${n} of ${obj.name} is already used by ${names.get(n)}`);
        names.set(n, c.name);
      }
      if (!view && ['DOUBLE', 'REAL', 'FLOAT', 'DECFLOAT'].includes(c.type.b)) this.diags.error('SQL-TYPE', c.pos, `Column ${c.name} is floating point, which the contract forbids for money, rates and accruals`);
      if (c.identity) this.ordered(c.sequence, c.pos, `Identity column ${c.name}`);
      if (!view && c.default?.t === 'lit' && c.default.type.b === 'VARCHAR' && sqlClass(c.type) === 'num') this.diags.error('SQL-TYPE', c.pos, `Default of ${c.name} is character data`);
    }
  }

  /** The defaults are CACHE 20 and NO ORDER. Which of the two a number needs is a decision, so the source states it. */
  ordered(options, pos, what) {
    const has = (word) => options?.some((o) => o.words === word || o.words === `NO ${word}`);
    for (const word of ['CACHE', 'ORDER']) if (!has(word)) this.diags.error('SQL-SEQUENCE', pos, `${what} does not say whether it uses ${word}`);
  }

  /** Remembers the literal values a single-column CHECK (col IN (...)) allows. */
  domains(obj, s) {
    const find = (u) => obj.cols.find((c) => c.u === u || c.system?.u === u);
    const visit = (e) => {
      if (!e) return;
      if (e.t === 'paren') return visit(e.e);
      if (e.t === 'bin' && e.op === 'AND') { visit(e.l); visit(e.r); return; }
      if (e.t === 'in' && e.e.t === 'col' && e.list.every((x) => x.t === 'lit' && x.type.b === 'VARCHAR')) {
        const c = find(e.e.parts[e.e.parts.length - 1].u);
        if (!c) return;
        c.domain = e.list.map((x) => x.v);
        if (c.default?.t === 'lit' && c.default.type.b === 'VARCHAR' && !c.domain.includes(c.default.v)) this.diags.error('SQL-DOMAIN', c.default.pos, `Default '${c.default.v}' of ${c.name} is not allowed by its check constraint`);
      }
    };
    for (const c of s.constraints) if (c.kind === 'check') visit(c.e);
    for (const col of s.cols) for (const c of col.constraints) if (c.kind === 'check') visit(c.e);
  }

  check(s) {
    const r = new Resolver(this, this.diags);
    switch (s.t) {
      case 'table': this.checkTable(s); break;
      case 'index': {
        const t = this.table(s.table);
        if (!t || t.kind !== 'table') { this.diags.error('SQL-UNDEF', s.table.pos, `Index ${s.name.name}: table ${s.table.name} is not defined`); break; }
        const scope = [[{ u: t.u, nameU: t.u, cols: t.cols, external: false }]];
        s.keys.forEach((k) => r.expr(k, scope));
        if (s.where) r.condition(s.where, scope);
        break;
      }
      case 'trigger': this.checkTrigger(s); break;
      case 'procedure': this.checkProcedure(s); break;
      case 'insert': case 'update': case 'delete': case 'merge': case 'query': r.statement(s); break;
      case 'alterSequence': if (!this.sequence(s.name)) this.diags.error('SQL-UNDEF', s.name.pos, `Sequence ${s.name.name} is not defined`); break;
      case 'alter': {
        const t = this.table(s.table);
        if (!t) { this.diags.error('SQL-UNDEF', s.table.pos, `Table ${s.table.name} is not defined`); break; }
        for (const a of s.actions) if (a.kind === 'constraint') this.constraint(a.c, t);
        break;
      }
      case 'label': {
        const known = s.kind === 'TABLE' || s.kind === 'COLUMNS' || s.kind === 'COLUMN' || s.kind === 'INDEX' ? this.table(s.name) ?? this.indexes?.get(s.name.u)
          : s.kind === 'SEQUENCE' ? this.sequence(s.name) : s.kind === 'TRIGGER' ? this.triggers.find((t) => t.name.u === s.name.u) : s.kind.includes('PROCEDURE') ? this.procedures.find((p) => p.name.u === s.name.u || p.specific?.u === s.name.u) : true;
        if (!known) this.diags.error('SQL-UNDEF', s.name.pos, `${s.verb} names ${s.kind.toLowerCase()} ${s.name.name}, which is not defined`);
        if (known?.cols) for (const c of s.cols ?? []) if (!known.cols.some((x) => x.u === c.u || x.system?.u === c.u)) this.diags.error('SQL-UNDEF', c, `Column ${c.v} does not exist in ${known.name}`);
        break;
      }
      case 'grant': for (const n of s.names) {
        const ok = s.kind === 'TABLE' ? this.table(n) : s.kind === 'SEQUENCE' ? this.sequence(n) : s.kind === 'PROCEDURE' ? this.procedures.some((p) => p.name.u === n.u) : true;
        if (!ok) this.diags.error('SQL-UNDEF', n.pos, `GRANT names ${s.kind.toLowerCase()} ${n.name}, which is not defined`);
      } break;
      default:
    }
  }

  checkTable(s) {
    const t = this.tables.get(s.name.u);
    for (const c of s.cols) for (const k of c.constraints) this.constraint({ ...k, pos: c.pos }, t);
    for (const c of s.constraints) this.constraint(c, t);
    if (![...s.constraints, ...s.cols.flatMap((c) => c.constraints)].some((c) => c.kind === 'primary')) this.diags.warning('SQL-NOPK', s.pos, `Table ${s.name.name} has no primary key`);
  }

  constraint(c, t) {
    if (!c.name) this.diags.warning('SQL-CONSTRAINT', c.pos, `Constraint of ${t.name} has no name; messages would show a generated one`);
    else {
      const old = this.constraintNames.get(c.name.u);
      if (old) this.diags.error('SQL-DUP', c.name.pos, `Constraint name ${c.name.name} is already used in ${old}`);
      this.constraintNames.set(c.name.u, t.name);
    }
    const find = (n) => { const col = t.cols.find((x) => x.u === n.u || x.system?.u === n.u); if (!col) this.diags.error('SQL-UNDEF', n, `Column ${n.v} does not exist in ${t.name}`); return col; };
    if (c.kind === 'check') { new Resolver(this, this.diags).condition(c.e, [[{ u: t.u, nameU: t.u, cols: t.cols, external: false }]]); return; }
    const cols = c.cols.map(find);
    if (c.kind === 'primary' || c.kind === 'unique') {
      if (c.kind === 'primary') for (const col of cols) if (col?.nullable) this.diags.error('SQL-NOTNULL', c.pos, `Primary key column ${col.name} of ${t.name} allows NULL`);
      t.keys.push({ kind: c.kind, cols: cols.map((x) => x?.u) });
      return;
    }
    const ref = this.table(c.table);
    if (!ref || ref === 'external' || ref.kind !== 'table') { this.diags.error('SQL-UNDEF', c.table.pos, `Foreign key of ${t.name} references ${c.table.name}, which is not a table`); return; }
    (this.foreignKeys ??= []).push({ c, t, ref, cols });
  }

  finish(order) {
    for (const { c, t, ref, cols } of this.foreignKeys ?? []) {
      const refs = c.refCols ? c.refCols.map((n) => ref.cols.find((x) => x.u === n.u || x.system?.u === n.u) ?? (this.diags.error('SQL-UNDEF', n, `Column ${n.v} does not exist in ${ref.name}`), null)) : (ref.keys.find((k) => k.kind === 'primary')?.cols ?? []).map((u) => ref.cols.find((x) => x.u === u));
      if (refs.length !== cols.length) { this.diags.error('SQL-FK', c.pos, `Foreign key of ${t.name} has ${cols.length} columns, the referenced key has ${refs.length}`); continue; }
      if (refs.some((x) => !x)) continue;
      const wanted = refs.map((x) => x.u).join();
      if (!ref.keys.some((k) => k.cols.join() === wanted)) this.diags.error('SQL-FK', c.pos, `Foreign key of ${t.name} references ${ref.name} (${refs.map((x) => x.name).join(', ')}), which is not a primary or unique key`);
      cols.forEach((col, i) => { const r = refs[i]; if (col && (col.type.b !== r.type.b || (col.type.len ?? 0) !== (r.type.len ?? 0) || (col.type.scale ?? 0) !== (r.type.scale ?? 0))) this.diags.error('SQL-FK', c.pos, `Foreign key column ${col.name} is ${showSql(col.type)}, ${ref.name}.${r.name} is ${showSql(r.type)}`); });
      if (order && ref !== t && !(order.get(ref.sys) < order.get(t.sys))) this.diags.error('SQL-ORDER', c.pos, `${ref.name} must be installed before ${t.name}`);
    }
    for (const p of this.scripts) this.checkEmptied(p.stmts);
  }

  /** A script that empties whole tables deletes the rows that refer to a table before that table. */
  checkEmptied(stmts) {
    const emptied = new Map(stmts.filter((s) => s.t === 'delete' && !s.where).map((s, i) => [this.table(s.table), { s, i }]));
    for (const { c, t, ref } of this.foreignKeys ?? []) {
      const target = emptied.get(ref);
      if (!target || t === ref || c.on?.some((x) => /^DELETE (CASCADE|SET)/.test(x)) || emptied.get(t)?.i < target.i) continue;
      this.diags.error('SQL-FK', target.s.pos, `The rows of ${t.name} still refer to ${ref.name}: ${emptied.has(t) ? 'empty it before' : 'this script does not empty it'}`);
    }
  }

  checkTrigger(s) {
    const t = this.table(s.table);
    if (!t || t === 'external') { this.diags.error('SQL-UNDEF', s.table.pos, `Trigger ${s.name.name}: table ${s.table.name} is not defined`); return; }
    const vars = new Map();
    const refs = new Map();
    for (const r of s.refs) {
      if (r.kind === 'NEW' && !s.events.some((e) => e !== 'DELETE')) this.diags.error('SQL-TRIGGER', r.pos, 'NEW is not available in a DELETE trigger');
      if (r.kind === 'OLD' && !s.events.some((e) => e !== 'INSERT')) this.diags.error('SQL-TRIGGER', r.pos, 'OLD is not available in an INSERT trigger');
      if (!r.table) refs.set(r.u, t);
    }
    this.plBody(s.body, { vars, refs, table: t, trigger: s });
    if (s.time === 'BEFORE' && s.events.includes('UPDATE') && s.events.includes('DELETE') && s.body?.t === 'compound' && s.body.stmts.length === 1 && s.body.stmts[0].t === 'signal' && !s.when) t.appendOnly = s.name.name;
  }

  checkProcedure(s) {
    const o = s.options;
    if (o.external && s.externalName) {
      const m = /^([A-Z0-9$#@_]{1,10})\/([A-Z0-9$#@_]{1,10})(\([^)]+\))?$/.exec(s.externalName);
      if (!m) this.diags.error('SQL-PROCEDURE', s.externalPos, `External name '${s.externalName}' is not LIBRARY/PROGRAM in upper case`);
      else s.program = m[2];
    }
    if (o.style === 'GENERAL WITH NULLS' && s.parms.length > 90) this.diags.error('SQL-PROCEDURE', s.pos, 'Too many parameters');
    if (s.body) this.plBody(s.body, { vars: new Map(s.parms.map((p) => [p.u, { type: p.type }])), refs: new Map() });
  }

  plBody(b, cx) {
    if (!b) return;
    const variable = (u) => {
      const v = cx.vars.get(u);
      if (v) return v;
      const dot = u.indexOf('.');
      if (dot > 0) { const t = cx.refs.get(u.slice(0, dot)); const c = t?.cols.find((x) => x.u === u.slice(dot + 1) || x.system?.u === u.slice(dot + 1)); if (c) return { type: c.type }; }
      return null;
    };
    const r = new Resolver(this, this.diags, { variable });
    const list = (stmts, c = cx) => stmts.forEach((s) => this.plBody(s, c));
    switch (b.t) {
      case 'compound': {
        const inner = { ...cx, vars: new Map(cx.vars) };
        for (const d of b.decls) {
          if (d.t === 'variable') for (const n of d.names) { if (inner.vars.has(n.u) && b.decls.some((o) => o !== d && o.names?.some((x) => x.u === n.u))) this.diags.error('SQL-DUP', n, `Variable ${n.v} is declared twice`); inner.vars.set(n.u, { type: d.type }); }
          else if (d.t === 'handler') this.plBody(d.body, inner);
          else if (d.t === 'declareCursor' && d.q) new Resolver(this, this.diags, { variable: (u) => inner.vars.get(u) ?? variable(u) }).query(d.q);
        }
        list(b.stmts, inner);
        break;
      }
      case 'plif': b.branches.forEach((x) => { r.condition(x.cond, []); list(x.body); }); if (b.otherwise) list(b.otherwise); break;
      case 'plwhile': r.condition(b.cond, []); list(b.body); break;
      case 'plfor': { const q = r.query(b.q); const inner = { ...cx, vars: new Map(cx.vars) }; q.cols.forEach((c) => c.u && inner.vars.set(c.u, { type: c.type })); list(b.body, inner); break; }
      case 'plreturn': if (b.e) r.expr(b.e, []); break;
      case 'selectInto': {
        const q = r.query(b.q);
        const into = b.q.into;
        if (!q.external && q.cols.length !== into.length) this.diags.error('SQL-COLUMNS', b.pos, `SELECT returns ${q.cols.length} columns into ${into.length} variables`);
        into.forEach((v, i) => { const x = variable(v.u); if (!x) this.diags.error('SQL-UNDEF', v.pos, `Variable ${v.name} is not declared`); else if (q.cols[i] && !sqlCompatible(x.type, q.cols[i].type)) this.diags.error('SQL-TYPE', v.pos, `Variable ${v.name} is ${showSql(x.type)}, the column is ${showSql(q.cols[i].type)}`); });
        break;
      }
      case 'set': for (const a of b.assigns) {
        a.to.forEach((v) => { if (!variable(v.qual ? `${v.qual.toUpperCase()}.${v.u}` : v.u)) this.diags.error('SQL-UNDEF', v.pos, `Variable ${v.name} is not declared`); });
        if (a.q) r.query(a.q); else a.list.forEach((e) => r.expr(e, []));
      } break;
      case 'insert': case 'update': case 'delete': case 'merge':
        if (cx.trigger?.time === 'BEFORE') this.diags.error('SQL-TRIGGER', b.pos, 'A BEFORE trigger cannot change tables');
        r.statement(b);
        break;
      default:
    }
  }

  /** Views must match contracts/read-views.json: same names, same column order and compatible types. */
  checkContract(contract, file) {
    const top = { file, line: 1, col: 1 };
    for (const [name, cols] of Object.entries(contract.views)) {
      const v = this.tables.get(name);
      if (!v || v.kind !== 'view') { this.diags.error('SQL-CONTRACT', top, `View ${name} of the read contract is not defined`); continue; }
      const have = v.cols.map((c) => c.name?.toLowerCase());
      const want = cols.map((c) => c.name);
      if (have.join() !== want.join()) {
        const missing = want.filter((c) => !have.includes(c));
        const extra = have.filter((c) => !want.includes(c));
        this.diags.error('SQL-CONTRACT', v.pos, `View ${name} differs from the read contract:${missing.length ? ` missing ${missing.join(', ')}` : ''}${extra.length ? ` unexpected ${extra.join(', ')}` : ''}${!missing.length && !extra.length ? ' column order is different' : ''}`);
        continue;
      }
      cols.forEach((c, i) => {
        const col = v.cols[i];
        const problem = contractType(c.type, col.type);
        if (problem) this.diags.error('SQL-CONTRACT', col.pos, `Column ${c.name} of ${name} must be ${problem}, it is ${showSql(col.type)}`);
        if (!c.nullable && col.nullable) this.diags.warning('SQL-CONTRACTNULL', col.pos, `Column ${c.name} of ${name} is never null in the contract, its expression can be null`);
      });
    }
    for (const o of this.objects) if (o.kind === 'view' && !contract.views[o.name.toUpperCase()]) this.diags.warning('SQL-CONTRACT', o.pos, `View ${o.name} is not part of the read contract`);
  }
}

function contractType(want, have) {
  if (!have) return null;
  const dec = (p, s) => (have.b === 'DECIMAL' && have.len === p && have.scale === s ? null : `DECIMAL(${p},${s})`);
  switch (want) {
    case 'text': return ['VARCHAR', 'CHAR', 'CLOB'].includes(have.b) ? null : 'character data';
    case 'int': return have.b === 'INTEGER' || have.b === 'SMALLINT' ? null : 'INTEGER';
    case 'bigint': return have.b === 'BIGINT' ? null : 'BIGINT';
    case 'money': return dec(19, 2);
    case 'accrual': return dec(19, 6);
    case 'rate': return dec(15, 6);
    case 'date': return have.b === 'DATE' ? null : 'DATE';
    case 'timestamp': return have.b === 'TIMESTAMP' ? null : 'TIMESTAMP';
    default: return `known contract type (${want})`;
  }
}
