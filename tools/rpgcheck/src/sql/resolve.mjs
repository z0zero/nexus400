/** Name and type resolution of parsed statements against the schema model. */

const NUM = new Set(['DECIMAL', 'NUMERIC', 'INTEGER', 'SMALLINT', 'BIGINT', 'DOUBLE', 'REAL', 'FLOAT', 'DECFLOAT']);
const STR = new Set(['CHAR', 'VARCHAR', 'CLOB', 'GRAPHIC', 'VARGRAPHIC', 'DBCLOB', 'NCHAR', 'NVARCHAR']);

export function sqlClass(type) {
  if (!type) return null;
  if (NUM.has(type.b)) return 'num';
  if (STR.has(type.b)) return 'char';
  if (['BLOB', 'BINARY', 'VARBINARY'].includes(type.b)) return 'binary';
  return type.b.toLowerCase();
}

export function showSql(type) {
  if (!type) return 'unknown';
  if (type.b === 'DECIMAL' || type.b === 'NUMERIC') return `${type.b}(${type.len},${type.scale})`;
  return type.len ? `${type.b}(${type.len})` : type.b;
}

const isDatetime = (c) => c === 'date' || c === 'time' || c === 'timestamp';

/** Assignment and comparison compatibility; numeric and character data mix only through a cast here. */
export function sqlCompatible(a, b) {
  const x = sqlClass(a);
  const y = sqlClass(b);
  if (!x || !y || x === y) return true;
  if ((isDatetime(x) && y === 'char') || (isDatetime(y) && x === 'char')) return true;
  if ((x === 'date' && y === 'timestamp') || (x === 'timestamp' && y === 'date')) return true;
  return false;
}

const T = (b, len, scale) => ({ b, len, scale });
const INTEGER = T('INTEGER');

/** Scalar and aggregate functions this project may use: result type from the argument types. */
const FUNCTIONS = {
  COUNT: () => T('INTEGER'), COUNT_BIG: () => T('DECIMAL', 31, 0), COUNT_AGG: () => INTEGER,
  SUM: (a) => (sqlClass(a[0]) === 'num' && a[0].b === 'DECIMAL' ? T('DECIMAL', Math.max(31, a[0].len), a[0].scale) : a[0]?.b === 'SMALLINT' ? INTEGER : a[0]),
  AVG: (a) => (a[0]?.b === 'DECIMAL' ? T('DECIMAL', 31, a[0].scale) : a[0]), MIN: (a) => a[0], MAX: (a) => a[0],
  COALESCE: (a) => widest(a), IFNULL: (a) => widest(a), VALUE: (a) => widest(a), NULLIF: (a) => a[0], GREATEST: (a) => widest(a), LEAST: (a) => widest(a),
  ABS: (a) => a[0], SIGN: () => INTEGER, MOD: (a) => widest(a), ROUND: (a) => a[0], TRUNCATE: (a) => a[0], TRUNC: (a) => a[0], CEILING: (a) => a[0], CEIL: (a) => a[0], FLOOR: (a) => a[0],
  UPPER: (a) => a[0], UCASE: (a) => a[0], LOWER: (a) => a[0], LCASE: (a) => a[0], TRIM: (a) => vc(a[a.length - 1]), STRIP: (a) => vc(a[0]), LTRIM: (a) => vc(a[0]), RTRIM: (a) => vc(a[0]),
  SUBSTR: (a) => vc(a[0]), SUBSTRING: (a) => vc(a[0]), LEFT: (a) => vc(a[0]), RIGHT: (a) => vc(a[0]), CONCAT: (a) => T('VARCHAR', (a[0]?.len ?? 0) + (a[1]?.len ?? 0)), REPLACE: (a) => vc(a[0]), TRANSLATE: (a) => a[0], LPAD: () => T('VARCHAR', 200), RPAD: () => T('VARCHAR', 200), REPEAT: () => T('VARCHAR', 4000), SPACE: () => T('VARCHAR', 4000),
  LENGTH: () => INTEGER, CHAR_LENGTH: () => INTEGER, CHARACTER_LENGTH: () => INTEGER, OCTET_LENGTH: () => INTEGER, LOCATE: () => INTEGER, POSITION: () => INTEGER, POSSTR: () => INTEGER, ASCII: () => INTEGER,
  CHAR: (a) => T('CHAR', { DATE: 10, TIME: 8 }[a[0]?.b] ?? a[0]?.len ?? 26), VARCHAR: (a, args) => T('VARCHAR', litNum(args[1]) ?? a[0]?.len ?? 254), CLOB: () => T('CLOB', 2147483647), VARCHAR_FORMAT: () => T('VARCHAR', 255), TO_CHAR: () => T('VARCHAR', 255),
  DECIMAL: (a, args) => T('DECIMAL', litNum(args[1]) ?? 15, litNum(args[2]) ?? 0), DEC: (a, args) => T('DECIMAL', litNum(args[1]) ?? 15, litNum(args[2]) ?? 0), INTEGER: () => INTEGER, INT: () => INTEGER, BIGINT: () => T('BIGINT'), SMALLINT: () => T('SMALLINT'), DOUBLE: () => T('DOUBLE'), DIGITS: (a) => T('CHAR', a[0]?.b === 'BIGINT' ? 19 : a[0]?.b === 'INTEGER' ? 10 : a[0]?.len ?? 10),
  DATE: () => T('DATE'), TIME: () => T('TIME'), TIMESTAMP: () => T('TIMESTAMP'), TIMESTAMP_FORMAT: () => T('TIMESTAMP'), TO_TIMESTAMP: () => T('TIMESTAMP'), TO_DATE: () => T('TIMESTAMP'), LAST_DAY: () => T('DATE'), ADD_MONTHS: () => T('DATE'), ADD_DAYS: () => T('DATE'),
  YEAR: () => INTEGER, MONTH: () => INTEGER, DAY: () => INTEGER, HOUR: () => INTEGER, MINUTE: () => INTEGER, SECOND: () => INTEGER, MICROSECOND: () => INTEGER, DAYS: () => INTEGER, DAYOFWEEK: () => INTEGER, DAYOFWEEK_ISO: () => INTEGER, DAYOFYEAR: () => INTEGER, EXTRACT: () => INTEGER, MONTHS_BETWEEN: () => T('DECIMAL', 31, 15), DAYS_BETWEEN: () => T('BIGINT'), TIMESTAMPDIFF: () => INTEGER, MICROSECONDS_BETWEEN: () => T('BIGINT'), MILLISECONDS_BETWEEN: () => T('BIGINT'), SECONDS_BETWEEN: () => T('BIGINT'),
  HASH_SHA256: () => T('BINARY', 32), HASH_MD5: () => T('BINARY', 16), HEX: (a) => T('VARCHAR', (a[0]?.len ?? 32) * 2), BINARY: () => T('BINARY', 255), VARBINARY: () => T('VARBINARY', 32740), BLOB: () => T('BLOB', 2147483647),
  ROW_NUMBER: () => T('BIGINT'), RANK: () => T('BIGINT'), DENSE_RANK: () => T('BIGINT'), LAG: (a) => a[0], LEAD: (a) => a[0], FIRST_VALUE: (a) => a[0], LAST_VALUE: (a) => a[0], LISTAGG: () => T('VARCHAR', 32740),
  JSON_OBJECT: () => T('CLOB', 2147483647), JSON_ARRAY: () => T('CLOB', 2147483647), JSON_OBJECTAGG: () => T('CLOB', 2147483647), JSON_ARRAYAGG: () => T('CLOB', 2147483647), JSON_VALUE: () => T('CLOB', 2147483647), JSON_QUERY: () => T('CLOB', 2147483647), JSON_EXISTS: () => T('BOOLEAN'), JSON_TO_BSON: () => T('BLOB', 2147483647), BSON_TO_JSON: () => T('CLOB', 2147483647),
  IDENTITY_VAL_LOCAL: () => T('DECIMAL', 31, 0), GENERATE_UNIQUE: () => T('CHAR', 13), RAND: () => T('DOUBLE'), RRN: () => T('DECIMAL', 15, 0), RID: () => T('BIGINT'), REGEXP_LIKE: () => T('BOOLEAN'), REGEXP_REPLACE: (a) => vc(a[0]), REGEXP_SUBSTR: (a) => vc(a[0]), REGEXP_COUNT: () => INTEGER, REGEXP_INSTR: () => INTEGER, XMLCAST: () => null,
};
const AGGREGATES = new Set(['COUNT', 'COUNT_BIG', 'SUM', 'AVG', 'MIN', 'MAX', 'LISTAGG', 'JSON_ARRAYAGG', 'JSON_OBJECTAGG']);

function vc(t) { return t ? T('VARCHAR', t.len ?? 4000) : T('VARCHAR', 4000); }
function litNum(e) { return e?.t === 'lit' && /^\d+$/.test(e.v) ? Number(e.v) : undefined; }

function widest(ts) {
  const known = ts.filter(Boolean);
  if (!known.length) return null;
  const c = sqlClass(known[0]);
  if (c === 'char') return known.reduce((a, b) => ((b.len ?? 0) > (a.len ?? 0) && sqlClass(b) === 'char' ? b : a));
  if (c === 'num') {
    const dec = known.filter((t) => t.b === 'DECIMAL' || t.b === 'NUMERIC');
    if (dec.length) { const s = Math.max(...dec.map((t) => t.scale)); const i = Math.max(...known.map((t) => (t.len ? t.len - (t.scale ?? 0) : 10))); return T('DECIMAL', Math.min(i + s, 63), s); }
    return known.find((t) => t.b === 'BIGINT') ?? known[0];
  }
  return known[0];
}

export class Resolver {
  /**
   * @param {any} model
   * @param {import('../diag.mjs').Diagnostics} diags
   * @param {{host?: Function, variable?: Function}} [hooks] host(h, {dir, type, nullable, what}) types a host variable; variable(u) types an SQL PL variable
   */
  constructor(model, diags, hooks = {}) {
    this.model = model;
    this.diags = diags;
    this.hooks = hooks;
  }

  /** @returns {{cols: any[], external: boolean}} */
  query(q, outer = [], ctes = new Map()) {
    if (!q) return { cols: [], external: true };
    let local = ctes;
    if (q.ctes?.length) {
      local = new Map(ctes);
      for (const c of q.ctes) {
        // A recursive common table expression refers to itself through its declared columns.
        if (c.cols) local.set(c.u, { cols: c.cols.map((n) => ({ u: n.u, name: n.v, type: null, nullable: true })), external: false });
        const r = this.query(c.q, outer, local);
        const cols = c.cols ? this.rename(r, c.cols, c.pos, `common table expression ${c.name}`) : r.cols;
        local.set(c.u, { cols, external: r.external });
      }
    }
    let result;
    if (q.t === 'union') {
      const l = this.query(q.l, outer, local);
      const r = this.query(q.r, outer, local);
      if (!l.external && !r.external && l.cols.length !== r.cols.length) this.diags.error('SQL-COLUMNS', q.pos, `${q.op} combines ${l.cols.length} and ${r.cols.length} columns`);
      l.cols.forEach((c, i) => { const o = r.cols[i]; if (o && !sqlCompatible(c.type, o.type)) this.diags.error('SQL-TYPE', q.pos, `${q.op} column ${i + 1} is ${showSql(c.type)} and ${showSql(o.type)}`); if (o?.nullable) c.nullable = true; });
      result = l;
      this.tail(q, [], outer, local, result);
    } else if (q.t === 'values') {
      const cols = [];
      for (const row of q.rows) {
        if (cols.length && row.length !== cols.length) this.diags.error('SQL-COLUMNS', q.pos, 'Rows of VALUES have different numbers of columns');
        row.forEach((e, i) => { const t = this.expr(e, outer, local); cols[i] ??= { name: null, u: null, type: t.type, nullable: t.nullable }; });
      }
      result = { cols, external: false };
    } else result = this.select(q, outer, local);
    return result;
  }

  rename(r, names, pos, what) {
    if (!r.external && names.length !== r.cols.length) this.diags.error('SQL-COLUMNS', pos, `${what} names ${names.length} columns, its query returns ${r.cols.length}`);
    return names.map((n, i) => ({ ...(r.cols[i] ?? { type: null, nullable: true }), name: n.v ?? n.name, u: n.u }));
  }

  select(q, outer, ctes) {
    const rels = [];
    for (const f of q.from ?? []) this.relation(f, rels, outer, ctes, false);
    this.excludeNulls(q.where, rels);
    const scopes = [rels, ...outer];
    const cols = [];
    let external = false;
    // Every group has at least one row, so an aggregate over a non-null argument has a value.
    this.grouped = !!q.groupBy;
    for (const it of q.items) {
      if (it.star) {
        const from = it.qual ? rels.filter((r) => r.u === it.qual.u || r.nameU === it.qual.u) : rels;
        if (it.qual && !from.length) this.diags.error('SQL-UNDEF', it.pos, `${it.qual.v}.* does not name a table of this query`);
        for (const r of from) { if (r.external) external = true; cols.push(...r.cols.map((c) => ({ ...c }))); }
        continue;
      }
      const t = this.expr(it.e, scopes, ctes);
      const bare = it.e.t === 'col' ? it.e.parts[it.e.parts.length - 1] : null;
      const nm = it.alias ?? bare;
      cols.push({ name: nm?.v ?? null, u: nm?.u ?? null, type: t.type, nullable: t.nullable, src: t.src, aggregate: t.aggregate, pos: it.pos });
    }
    this.grouped = false;
    if (q.where) this.condition(q.where, scopes, ctes);
    q.groupBy?.forEach((e) => this.expr(e, scopes, ctes));
    if (q.having) this.condition(q.having, scopes, ctes);
    if (q.groupBy || cols.some((c) => c.aggregate)) this.checkGrouping(q);
    const result = { cols, external };
    this.tail(q, rels, outer, ctes, result);
    return result;
  }

  /** A row that passes WHERE has a value in every column that a conjunct tests. */
  excludeNulls(where, rels) {
    const conjuncts = (e) => (!e ? [] : e.t === 'paren' ? conjuncts(e.e) : e.t === 'bin' && e.op === 'AND' ? [...conjuncts(e.l), ...conjuncts(e.r)] : [e]);
    const mark = (e) => {
      if (e?.t !== 'col') return;
      const last = e.parts[e.parts.length - 1].u;
      const qual = e.parts.length > 1 ? e.parts[e.parts.length - 2].u : null;
      const hits = rels.filter((r) => !qual || r.u === qual || r.nameU === qual).filter((r) => this.findCol(r, last));
      if (hits.length !== 1) return;
      const old = this.findCol(hits[0], last);
      if (old.nullable) hits[0].cols = hits[0].cols.map((c) => (c === old ? { ...c, nullable: false, origin: c.origin ?? c } : c));
    };
    for (const e of conjuncts(where)) {
      if (e.t === 'isnull' && e.not && e.value === 'NULL') mark(e.e);
      else if (e.t === 'bin' && ['=', '<>', '!=', '<', '>', '<=', '>=', 'LIKE'].includes(e.op)) { mark(e.l); mark(e.r); } else if (e.t === 'between' || e.t === 'in' || e.t === 'inq') mark(e.e);
    }
  }

  tail(q, rels, outer, ctes, result) {
    if (q.orderBy) {
      const named = result.cols.filter((c) => c.u).map((c) => ({ ...c }));
      for (const e of q.orderBy) {
        if (e.t === 'lit' && /^\d+$/.test(e.v)) { if (!result.external && Number(e.v) > result.cols.length) this.diags.error('SQL-COLUMNS', e.pos, `ORDER BY ${e.v} is beyond the ${result.cols.length} result columns`); continue; }
        if (e.t === 'col' && e.parts.length === 1 && named.some((c) => c.u === e.parts[0].u)) continue;
        this.expr(e, [rels, ...outer], ctes);
      }
    }
    for (const e of [q.fetch, q.offset]) if (e) this.expr(e, outer, ctes, { type: T('BIGINT'), what: 'row count' });
    for (const c of q.updateCols ?? []) if (!rels.some((r) => r.external || this.findCol(r, c.u))) this.diags.error('SQL-UNDEF', c, `FOR UPDATE OF ${c.v}: no such column`);
  }

  /** Columns outside aggregates must be grouped. */
  checkGrouping(q) {
    const key = (e) => (e.t === 'col' ? e.parts[e.parts.length - 1].u : null);
    const grouped = new Set((q.groupBy ?? []).map((e) => (e.t === 'lit' ? key(q.items[Number(e.v) - 1]?.e ?? {}) : key(e))).filter(Boolean));
    const complexGroup = (q.groupBy ?? []).some((e) => e.t !== 'col' && e.t !== 'lit');
    const visit = (e) => {
      if (!e || complexGroup) return;
      if (e.t === 'fn' && (AGGREGATES.has(e.name) || e.over)) return;
      if (e.t === 'subq' || e.t === 'exists') return;
      if (e.t === 'col') { if (e.resolved && !grouped.has(key(e))) this.diags.error('SQL-GROUP', e.pos, `Column ${e.parts.map((p) => p.v).join('.')} is neither grouped nor aggregated`); return; }
      children(e).forEach(visit);
    };
    q.items.forEach((it) => { if (it.star) this.diags.error('SQL-GROUP', it.pos, '"*" cannot be used with GROUP BY or an aggregate'); else visit(it.e); });
    if (q.having) visit(q.having);
  }

  relation(f, rels, outer, ctes, nullable) {
    if (f.t === 'join') {
      this.relation(f.l, rels, outer, ctes, nullable || f.kind === 'RIGHT' || f.kind === 'FULL');
      this.relation(f.r, rels, outer, ctes, nullable || f.kind === 'LEFT' || f.kind === 'FULL');
      if (f.on) this.condition(f.on, [rels, ...outer], ctes);
      return;
    }
    let cols = [];
    let external = false;
    let name = null;
    if (f.t === 'table') {
      name = f.name;
      const cte = f.name.schema ? null : ctes.get(f.name.u);
      if (cte) ({ cols, external } = cte);
      else {
        const obj = this.model.table(f.name);
        if (obj === 'external') external = true;
        else if (!obj) { this.diags.error('SQL-UNDEF', f.name.pos, `Table or view ${f.name.name} is not defined in the schema`); external = true; } else { cols = obj.cols; obj.used = true; }
      }
    } else if (f.t === 'derived') {
      const r = this.query(f.q, f.lateral ? [rels, ...outer] : outer, ctes);
      ({ cols, external } = r);
      if (f.colNames) cols = this.rename(r, f.colNames, f.pos, `Derived table ${f.alias?.v}`);
      else cols.forEach((c, i) => { if (!c.u && !external) this.diags.error('SQL-COLUMNS', c.pos ?? f.pos, `Column ${i + 1} of derived table ${f.alias?.v} has no name`); });
    } else if (f.t === 'jsontable') {
      this.expr(f.doc, [rels, ...outer], ctes);
      cols = f.cols;
    } else if (f.t === 'tablefn') {
      f.args.forEach((a) => this.expr(a, [rels, ...outer], ctes));
      external = true;
    } else if (f.t === 'datachange') {
      this.statement(f.stmt);
      const obj = this.model.table(f.stmt.table);
      if (obj && obj !== 'external') cols = obj.cols; else external = true;
    }
    const alias = f.alias ?? (name ? { v: name.name, u: name.u } : null);
    const u = alias?.u ?? null;
    if (u && rels.some((r) => r.u === u)) this.diags.error('SQL-DUP', f.pos, `Correlation name ${alias.v} is used twice`);
    rels.push({ u, nameU: f.alias ? null : name?.u, cols: nullable ? cols.map((c) => ({ ...c, nullable: true })) : cols, external });
  }

  findCol(rel, u) { return rel.cols.find((c) => c.u === u || c.system?.u === u); }

  column(e, scopes) {
    const last = e.parts[e.parts.length - 1];
    const qual = e.parts.length > 1 ? e.parts[e.parts.length - 2].u : null;
    for (const rels of scopes) {
      if (qual) {
        const r = rels.find((x) => x.u === qual || x.nameU === qual);
        if (!r) continue;
        const c = this.findCol(r, last.u);
        if (c) { e.resolved = c; (c.origin ?? c).used = true; return { type: c.type, nullable: c.nullable, src: c }; }
        if (!r.external) this.diags.error('SQL-UNDEF', last, `Column ${last.v} does not exist in ${e.parts[e.parts.length - 2].v}`);
        return { type: null, nullable: true };
      }
      const hits = rels.map((r) => this.findCol(r, last.u)).filter(Boolean);
      if (hits.length > 1) { this.diags.error('SQL-AMBIGUOUS', last, `Column ${last.v} exists in ${hits.length} tables of this query; qualify it`); return { type: hits[0].type, nullable: true, src: hits[0] }; }
      if (hits.length === 1) {
        const v = this.hooks.variable?.(last.u);
        if (v) this.diags.warning('SQL-AMBIGUOUS', last, `${last.v} is both a column and a variable; the column is used`);
        e.resolved = hits[0];
        hits[0].used = true;
        return { type: hits[0].type, nullable: hits[0].nullable, src: hits[0] };
      }
    }
    const v = this.hooks.variable?.(qual ? `${qual}.${last.u}` : last.u);
    if (v) return { type: v.type, nullable: true };
    if (qual) { this.diags.error('SQL-UNDEF', e.pos, `${e.parts[e.parts.length - 2].v} is not a table or correlation name of this query`); return { type: null, nullable: true }; }
    if (!scopes.some((rels) => rels.some((r) => r.external))) this.diags.error('SQL-UNDEF', last, `Column ${last.v} does not exist in the tables of this statement`);
    return { type: null, nullable: true };
  }

  condition(e, scopes, ctes) { this.expr(e, scopes, ctes); }

  /**
   * @param {any} e
   * @param {{type?: any, what?: string, nullable?: boolean}} [want] expected type for a host variable or parameter marker
   * @returns {{type: any, nullable: boolean, src?: any, aggregate?: boolean}}
   */
  expr(e, scopes, ctes = new Map(), want = null) {
    if (!e) return { type: null, nullable: true };
    const r = this.typed(e, scopes, ctes, want);
    // The stand-in runner translates date arithmetic and decimals by these types.
    e.type ??= r.type;
    return r;
  }

  typed(e, scopes, ctes, want) {
    const none = { type: null, nullable: true };
    switch (e.t) {
      case 'lit': return { type: e.type, nullable: false, lit: e.v };
      case 'null': case 'default': case 'param': return none;
      case 'host': { const t = this.hooks.host ? this.hooks.host(e, { dir: 'in', type: want?.type, what: want?.what, col: want?.col }) : null; return { type: t, nullable: !!e.ind }; }
      case 'var': { const v = this.hooks.variable?.(e.u); if (!v) this.diags.error('SQL-UNDEF', e.pos, `Variable ${e.name} is not declared`); return { type: v?.type ?? null, nullable: true }; }
      case 'col': return this.column(e, scopes);
      case 'paren': return this.expr(e.e, scopes, ctes, want);
      case 'row': e.list.forEach((x) => this.expr(x, scopes, ctes)); return none;
      case 'neg': return this.expr(e.e, scopes, ctes, want);
      case 'not': this.expr(e.e, scopes, ctes); return { type: T('BOOLEAN'), nullable: true };
      case 'isnull': { const r = this.expr(e.e, scopes, ctes); if (r.src && r.src.nullable === false && !r.nullable) this.diags.info('SQL-NULLTEST', e.pos, 'NULL test of a column that cannot be null'); return { type: T('BOOLEAN'), nullable: false }; }
      case 'exists': this.query(e.q, scopes, ctes); return { type: T('BOOLEAN'), nullable: false };
      case 'subq': { const grouped = this.grouped; const r = this.query(e.q, scopes, ctes); this.grouped = grouped; if (!r.external && r.cols.length !== 1) this.diags.error('SQL-COLUMNS', e.pos, `Scalar subquery returns ${r.cols.length} columns`); const one = e.q.t === 'select' && !e.q.groupBy && !e.q.having && r.cols[0]?.aggregate; return { type: r.cols[0]?.type ?? null, nullable: one ? r.cols[0].nullable : true }; }
      case 'between': { const l = this.expr(e.e, scopes, ctes); for (const x of [e.lo, e.hi]) this.compare(e, l, this.expr(x, scopes, ctes, { type: l.type, col: l.src }), x); return { type: T('BOOLEAN'), nullable: true }; }
      case 'in': { const l = this.expr(e.e, scopes, ctes); for (const x of e.list) this.compare(e, l, this.expr(x, scopes, ctes, { type: l.type, col: l.src }), x); return { type: T('BOOLEAN'), nullable: true }; }
      case 'inq': { const l = this.expr(e.e, scopes, ctes); const r = this.query(e.q, scopes, ctes); if (e.e.t !== 'row') { if (!r.external && r.cols.length !== 1) this.diags.error('SQL-COLUMNS', e.pos, `IN subquery returns ${r.cols.length} columns`); this.compare(e, l, { type: r.cols[0]?.type }, null); } return { type: T('BOOLEAN'), nullable: true }; }
      case 'case': {
        const s = e.subject ? this.expr(e.subject, scopes, ctes) : null;
        const outs = [];
        let nullable = !e.otherwise;
        let aggregate = false;
        for (const w of e.whens) { const c = this.expr(w.cond, scopes, ctes, s ? { type: s.type, col: s.src } : null); if (s) this.compare(e, s, c, w.cond); const r = this.expr(w.e, scopes, ctes, want); outs.push(r); aggregate ||= !!r.aggregate; }
        if (e.otherwise) outs.push(this.expr(e.otherwise, scopes, ctes, want));
        const types = outs.map((o) => o.type).filter(Boolean);
        for (const t of types) if (!sqlCompatible(types[0], t)) { this.diags.error('SQL-TYPE', e.pos, `CASE returns both ${showSql(types[0])} and ${showSql(t)}`); break; }
        nullable ||= outs.some((o) => o.nullable);
        return { type: widest(types), nullable, aggregate };
      }
      case 'cast': { const r = this.expr(e.e, scopes, ctes, { type: e.type }); return { type: e.type, nullable: r.nullable, aggregate: r.aggregate, cast: true }; }
      case 'register': return { type: e.name === 'CURRENT_DATE' ? T('DATE') : e.name === 'CURRENT_TIME' ? T('TIME') : e.name === 'CURRENT_TIMESTAMP' || e.name === 'ROW_CHANGE' ? T('TIMESTAMP') : e.name === 'CURRENT_TIMEZONE' ? T('DECIMAL', 6, 0) : T('VARCHAR', 128), nullable: false };
      case 'seqval': { const s = this.model.sequence(e.name); if (!s) this.diags.error('SQL-UNDEF', e.name.pos, `Sequence ${e.name.name} is not defined in the schema`); else s.used = true; return { type: T('BIGINT'), nullable: false }; }
      case 'duration': this.expr(e.e, scopes, ctes, { type: INTEGER }); return { type: { b: 'DURATION' }, nullable: false };
      case 'fn': return this.call(e, scopes, ctes);
      case 'bin': return this.binary(e, scopes, ctes);
      default: this.diags.error('SQL-SYNTAX', e.pos, `Expression ${e.t} is not analysed`); return none;
    }
  }

  binary(e, scopes, ctes) {
    const BOOL = { type: T('BOOLEAN'), nullable: true };
    if (e.op === 'AND' || e.op === 'OR') { const l = this.expr(e.l, scopes, ctes); const r = this.expr(e.r, scopes, ctes); return { ...BOOL, aggregate: l.aggregate || r.aggregate }; }
    const hostish = (x) => x.t === 'host' || x.t === 'param' || (x.t === 'paren' && hostish(x.e));
    let l;
    let r;
    if (hostish(e.l) && !hostish(e.r)) { r = this.expr(e.r, scopes, ctes); l = this.expr(e.l, scopes, ctes, { type: r.type, col: r.src }); } else { l = this.expr(e.l, scopes, ctes); r = this.expr(e.r, scopes, ctes, { type: l.type?.b === 'DATE' && ['+', '-'].includes(e.op) ? null : l.type, col: l.src }); }
    const aggregate = l.aggregate || r.aggregate;
    if (['=', '<>', '!=', '<', '>', '<=', '>=', 'DISTINCT', 'LIKE'].includes(e.op)) {
      if (e.op !== 'LIKE') { this.compare(e, l, r, e.r); this.compare(e, r, l, e.l, true); } else for (const [x, n] of [[l, e.l], [r, e.r]]) if (x.type && sqlClass(x.type) !== 'char') this.diags.error('SQL-TYPE', n.pos, `LIKE needs character data, found ${showSql(x.type)}`);
      if (e.r.t === 'null' || e.l.t === 'null') this.diags.error('SQL-NULLCMP', e.pos, `Comparison with NULL using ${e.op} is never true; use IS NULL`);
      return { ...BOOL, aggregate };
    }
    if (e.op === '||' || e.op === 'CONCAT') return { type: T('VARCHAR', (l.type?.len ?? 0) + (r.type?.len ?? 0) || 4000), nullable: l.nullable || r.nullable, aggregate };
    const nullable = l.nullable || r.nullable;
    const lc = sqlClass(l.type);
    const rc = sqlClass(r.type);
    if (rc === 'duration') { if (lc && !isDatetime(lc) && lc !== 'char') this.diags.error('SQL-TYPE', e.pos, `A labeled duration can only be added to a date, time or timestamp, not ${showSql(l.type)}`); return { type: l.type, nullable }; }
    if (isDatetime(lc) && isDatetime(rc)) return { type: T('DECIMAL', 8, 0), nullable };
    // DECIMAL(8,0) is a date duration, DECIMAL(6,0) a time duration and DECIMAL(14+n,n) a timestamp duration.
    const asDuration = rc === 'num' && r.type.b === 'DECIMAL' && ((lc !== 'time' && r.type.len === 8 && !r.type.scale) || (lc !== 'date' && r.type.len === 6 && !r.type.scale) || (lc === 'timestamp' && r.type.len - r.type.scale === 14));
    if (isDatetime(lc) && asDuration) return { type: l.type, nullable };
    if (isDatetime(lc) && rc === 'num') { this.diags.error('SQL-TYPE', e.pos, 'A number cannot be added to a date; use a labeled duration such as 1 DAY'); return { type: l.type, nullable }; }
    for (const [x, c, n] of [[l, lc, e.l], [r, rc, e.r]]) if (c && c !== 'num') { this.diags.error('SQL-TYPE', n.pos ?? e.pos, `Operator ${e.op} needs numbers, found ${showSql(x.type)}`); return { type: null, nullable }; }
    let type = null;
    if (l.type && r.type) {
      const dec = [l.type, r.type].some((t) => t.b === 'DECIMAL' || t.b === 'NUMERIC');
      if (dec) {
        const p = (t) => (t.len ? [t.len, t.scale ?? 0] : [t.b === 'BIGINT' ? 19 : t.b === 'SMALLINT' ? 5 : 11, 0]);
        const [p1, s1] = p(l.type);
        const [p2, s2] = p(r.type);
        // Result precision of decimal arithmetic with the default DECRESULT(31, 31, 0) limits.
        if (e.op === '*') type = T('DECIMAL', Math.min(31, p1 + p2), Math.min(31, s1 + s2));
        else if (e.op === '/') type = T('DECIMAL', 31, Math.max(0, 31 - p1 + s1 - s2));
        else type = T('DECIMAL', Math.min(31, Math.max(p1 - s1, p2 - s2) + Math.max(s1, s2) + 1), Math.max(s1, s2));
      } else type = l.type.b === 'BIGINT' || r.type.b === 'BIGINT' ? T('BIGINT') : INTEGER;
    }
    return { type, nullable, aggregate };
  }

  compare(e, l, r, node, quiet = false) {
    if (!quiet && l.type && r.type && !sqlCompatible(l.type, r.type)) this.diags.error('SQL-TYPE', node?.pos ?? e.pos, `Comparison of ${showSql(l.type)} with ${showSql(r.type)}`);
    const domain = l.src?.domain;
    if (domain && r.lit !== undefined && node?.t === 'lit' && node.type.b === 'VARCHAR' && !domain.includes(node.v)) this.diags.error('SQL-DOMAIN', node.pos, `'${node.v}' is not a value of ${l.src.name}; its check constraint allows ${domain.join(', ')}`);
    if (!quiet && l.src && node?.t === 'lit' && node.type.b === 'VARCHAR' && l.type?.len && sqlClass(l.type) === 'char' && node.v.length > l.type.len) this.diags.error('SQL-LENGTH', node.pos, `'${node.v}' is longer than ${l.src.name} ${showSql(l.type)}`);
  }

  call(e, scopes, ctes) {
    // CHAR(date, ISO) names a format, not a column.
    if (e.name === 'CHAR' && e.args.length === 2 && e.args[1].t === 'col' && ['ISO', 'USA', 'EUR', 'JIS', 'LOCAL'].includes(e.args[1].parts[0].u)) { e.format = e.args[1].parts[0].u; e.args = [e.args[0]]; }
    const ts = e.args.map((a) => this.expr(a, scopes, ctes));
    const agg = AGGREGATES.has(e.name) && !e.over;
    if (e.schema && e.schema !== 'QSYS2' && e.schema !== 'SYSIBM' && e.schema !== 'SYSTOOLS') { this.diags.error('SQL-FUNCTION', e.pos, `Function ${e.schema}.${e.name} is not known`); return { type: null, nullable: true, aggregate: agg }; }
    const f = Object.hasOwn(FUNCTIONS, e.name) ? FUNCTIONS[e.name] : null;
    if (!f) { this.diags.error('SQL-FUNCTION', e.pos, `Function ${e.name} is not in the checked set of Db2 for i functions`); return { type: null, nullable: true }; }
    if (e.returning) return { type: e.returning, nullable: e.name !== 'JSON_OBJECT', aggregate: agg };
    if (agg && ts.some((t) => t.aggregate)) this.diags.error('SQL-GROUP', e.pos, `Aggregate ${e.name} contains another aggregate`);
    let nullable = ts.some((t) => t.nullable);
    if (['COALESCE', 'IFNULL', 'VALUE'].includes(e.name)) {
      nullable = ts.every((t) => t.nullable);
      const known = ts.map((t) => t.type).filter(Boolean);
      if (known.length > 1 && known.some((t) => !sqlCompatible(known[0], t))) this.diags.error('SQL-TYPE', e.pos, `${e.name} mixes ${known.map(showSql).join(' and ')}`);
    }
    if (e.name === 'JSON_OBJECT' || e.name === 'COUNT' || e.name === 'COUNT_BIG' || e.name === 'ROW_NUMBER') nullable = false;
    else if (agg) nullable = this.grouped ? nullable : true;
    else if (e.name === 'NULLIF' || e.name === 'JSON_VALUE' || e.name === 'LAG' || e.name === 'LEAD') nullable = true;
    return { type: f(ts.map((t) => t.type), e.args), nullable, aggregate: agg || ts.some((t) => t.aggregate) };
  }

  /** Checks a data change or query statement. @returns result columns when there are any */
  statement(s) {
    switch (s.t) {
      case 'query': case 'selectInto': return this.query(s.q);
      case 'declareCursor': return s.q ? this.query(s.q) : null;
      case 'insert': {
        const obj = this.target(s.table, 'INSERT');
        const cols = obj ? this.targetColumns(obj, s.cols, s.table.pos) : null;
        if (s.rows) for (const row of s.rows) this.assignRow(row, cols, s.pos, 'INSERT', s.rows.length === 1);
        if (s.q) {
          const r = this.query(s.q);
          if (cols && !r.external && r.cols.length !== cols.length) this.diags.error('SQL-COLUMNS', s.pos, `INSERT names ${cols.length} columns, the query returns ${r.cols.length}`);
          else if (cols) r.cols.forEach((c, i) => { if (!sqlCompatible(cols[i]?.type, c.type)) this.diags.error('SQL-TYPE', c.pos ?? s.pos, `Column ${cols[i].name} is ${showSql(cols[i].type)}, the query gives ${showSql(c.type)}`); });
        }
        if (obj && s.cols) for (const c of obj.cols) if (!c.nullable && !c.hasDefault && !c.generated && !cols.includes(c)) this.diags.error('SQL-NOTNULL', s.pos, `INSERT into ${obj.name} omits column ${c.name}, which is NOT NULL without a default`);
        return null;
      }
      case 'update': case 'delete': {
        const obj = this.target(s.table, s.t.toUpperCase());
        const rel = [{ u: s.alias?.u ?? s.table.u, nameU: s.alias ? null : s.table.u, cols: obj?.cols ?? [], external: !obj }];
        if (s.t === 'update') this.setList(s.sets, obj, [rel]);
        if (s.where) this.condition(s.where, [rel]);
        else if (!s.cursor) this.diags.warning('SQL-NOWHERE', s.pos, `${s.t.toUpperCase()} of ${s.table.name} has no WHERE clause`);
        return null;
      }
      case 'merge': {
        const obj = this.target(s.table, 'MERGE');
        const rels = [{ u: s.alias?.u ?? s.table.u, nameU: s.alias ? null : s.table.u, cols: obj?.cols ?? [], external: !obj }];
        this.relation(s.source, rels, [], new Map(), false);
        this.condition(s.on, [rels]);
        for (const w of s.whens) {
          if (w.cond) this.condition(w.cond, [rels]);
          if (w.kind === 'update') this.setList(w.sets, obj, [rels]);
          if (w.kind === 'insert') { const cols = obj ? this.targetColumns(obj, w.cols, w.pos) : null; for (const row of w.rows) this.assignRow(row, cols, w.pos, 'INSERT', true, [rels.slice(1)]); }
        }
        return null;
      }
      case 'valuesInto': for (const row of s.rows) return { cols: row.map((e) => ({ ...this.expr(e, []), pos: e.pos })), external: false }; return null;
      case 'set': return null;
      default: return null;
    }
  }

  target(name, what) {
    const obj = this.model.table(name);
    if (!obj) { this.diags.error('SQL-UNDEF', name.pos, `Table ${name.name} is not defined in the schema`); return null; }
    if (obj === 'external') return null;
    if (obj.kind === 'view') this.diags.error('SQL-VIEWWRITE', name.pos, `${what} goes through view ${obj.name}; writes use tables`);
    if (obj.appendOnly && (what === 'UPDATE' || what === 'DELETE')) this.diags.error('SQL-APPENDONLY', name.pos, `${what} of ${obj.name} is refused by trigger ${obj.appendOnly}`);
    obj.used = true;
    return obj;
  }

  targetColumns(obj, names, pos) {
    if (!names) return obj.cols;
    const seen = new Set();
    return names.map((n) => {
      const c = this.findCol(obj, n.u);
      if (!c) this.diags.error('SQL-UNDEF', n, `Column ${n.v} does not exist in ${obj.name}`);
      else if (seen.has(c)) this.diags.error('SQL-DUP', n, `Column ${n.v} is named twice`);
      if (c?.generated === 'ALWAYS') this.diags.error('SQL-GENERATED', n, `Column ${n.v} is GENERATED ALWAYS and cannot be given a value`);
      if (c) { seen.add(c); c.used = true; }
      return c ?? { name: n.v, u: n.u, type: null, nullable: true };
    });
  }

  assignRow(row, cols, pos, what, single, scopes = []) {
    // One host structure may supply the whole row.
    const expanded = row.length === 1 && row[0].t === 'host' ? this.hooks.expand?.(row[0]) : null;
    const items = expanded ?? row;
    if (cols && items.length !== cols.length) { this.diags.error('SQL-COLUMNS', pos, `${what} names ${cols.length} columns and gives ${items.length} values`); if (!expanded) row.forEach((e) => this.expr(e, scopes)); return; }
    items.forEach((e, i) => this.assign(cols?.[i], e, scopes));
  }

  assign(col, e, scopes) {
    if (e.t === 'field') { if (col && !sqlCompatible(col.type, e.type)) this.diags.error('SQL-TYPE', e.pos, `Column ${col.name} is ${showSql(col.type)}, ${e.name} is ${showSql(e.type)}`); return; }
    const r = this.expr(e, scopes, new Map(), col ? { type: col.type, what: `column ${col.name}`, col } : null);
    if (!col) return;
    if (e.t === 'null' && col.nullable === false) this.diags.error('SQL-NOTNULL', e.pos, `Column ${col.name} does not allow NULL`);
    if (r.type && !sqlCompatible(col.type, r.type)) this.diags.error('SQL-TYPE', e.pos, `Column ${col.name} is ${showSql(col.type)}, the value is ${showSql(r.type)}`);
    if (e.t === 'lit' && e.type.b === 'VARCHAR') {
      if (sqlClass(col.type) === 'char' && col.type.len && e.v.length > col.type.len) this.diags.error('SQL-LENGTH', e.pos, `'${e.v.slice(0, 40)}' is longer than column ${col.name} ${showSql(col.type)}`);
      if (col.domain && !col.domain.includes(e.v)) this.diags.error('SQL-DOMAIN', e.pos, `'${e.v}' is not a value of ${col.name}; its check constraint allows ${col.domain.join(', ')}`);
      if (sqlClass(col.type) === 'date' && !/^\d{4}-\d\d-\d\d$/.test(e.v)) this.diags.error('SQL-TYPE', e.pos, `'${e.v}' is not an ISO date for column ${col.name}`);
    }
    if (e.t === 'lit' && sqlClass(e.type) === 'num' && col.type?.b === 'DECIMAL') {
      const [i, d] = e.v.replace(/^0+(?=\d)/, '').split('.');
      if ((i === '0' ? 0 : i.length) > col.type.len - col.type.scale || (d ?? '').replace(/0+$/, '').length > col.type.scale) this.diags.error('SQL-LENGTH', e.pos, `${e.v} does not fit column ${col.name} ${showSql(col.type)}`);
    }
  }

  setList(sets, obj, scopes) {
    for (const s of sets) {
      const cols = s.cols.map((n) => {
        const c = obj ? this.findCol(obj, n.u) : null;
        if (obj && !c) this.diags.error('SQL-UNDEF', n, `Column ${n.v} does not exist in ${obj.name}`);
        if (c?.generated === 'ALWAYS') this.diags.error('SQL-GENERATED', n, `Column ${n.v} is GENERATED ALWAYS and cannot be given a value`);
        if (c) c.used = true;
        return c;
      });
      if (s.q) {
        const r = this.query(s.q, scopes);
        if (!r.external && r.cols.length !== cols.length) this.diags.error('SQL-COLUMNS', s.cols[0], `SET names ${cols.length} columns, the subquery returns ${r.cols.length}`);
      } else {
        if (s.list.length !== cols.length) this.diags.error('SQL-COLUMNS', s.cols[0], `SET names ${cols.length} columns and gives ${s.list.length} values`);
        s.list.forEach((e, i) => this.assign(cols[i], e, scopes));
      }
    }
  }
}

function children(e) {
  switch (e.t) {
    case 'bin': return [e.l, e.r];
    case 'paren': case 'neg': case 'not': case 'cast': case 'isnull': case 'duration': return [e.e];
    case 'between': return [e.e, e.lo, e.hi];
    case 'in': return [e.e, ...e.list];
    case 'inq': return [e.e];
    case 'fn': return e.args;
    case 'case': return [e.subject, ...e.whens.flatMap((w) => [w.cond, w.e]), e.otherwise].filter(Boolean);
    case 'row': return e.list;
    default: return [];
  }
}
