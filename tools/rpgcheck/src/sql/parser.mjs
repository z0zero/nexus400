import { readFileSync } from 'node:fs';
import { lexSql } from './lexer.mjs';

const LANGUAGES = new Set(['C', 'C++', 'CL', 'COBOL', 'COBOLLE', 'FORTRAN', 'JAVA', 'PLI', 'PYTHON', 'REXX', 'RPG', 'RPGLE', 'SQL']);

export class SqlProblem extends Error {
  constructor(tok, message, rule = 'SQL-SYNTAX') { super(message); this.tok = tok; this.rule = rule; }
}

/** Words that cannot be taken as a correlation name or an unlabelled result column name. */
const CLAUSE = new Set(['FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'UNION', 'EXCEPT', 'INTERSECT', 'FETCH', 'OFFSET', 'LIMIT', 'FOR', 'WITH', 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'EXCEPTION', 'SET', 'VALUES', 'USING', 'WHEN', 'THEN', 'ELSE', 'END', 'INTO', 'AND', 'OR', 'NOT', 'IS', 'IN', 'LIKE', 'BETWEEN', 'OPTIMIZE', 'SKIP', 'USE', 'WAIT', 'AS', 'DO', 'ASC', 'DESC', 'NULLS', 'OVERRIDING', 'RETURN', 'ATOMIC', 'BEGIN', 'SELECT', 'CASE', 'EXISTS', 'DISTINCT', 'ALL', 'MATCHED', 'UPDATE', 'DELETE', 'INSERT', 'PARTITION', 'ROWS', 'RANGE', 'BY', 'COLUMNS', 'NESTED', 'ERROR', 'NULL', 'EMPTY', 'ABSENT', 'SIGNAL', 'WINDOW', 'TABLE', 'LATERAL']);

/**
 * SQL reference of IBM i 7.5, appendix "Reserved schema names and reserved words": such a name needs quotes and upper case.
 * ID is on the list, and the examples of the same book use it as the name of a column.
 */
const RESERVED = new Set(readFileSync(new URL('../../../../server/src/test/resources/db2-for-i-reserved-words.txt', import.meta.url), 'utf8').trim().split('\n'));
RESERVED.delete('ID');

const TYPES = new Set(['CHAR', 'CHARACTER', 'VARCHAR', 'CLOB', 'DECIMAL', 'DEC', 'NUMERIC', 'INTEGER', 'INT', 'SMALLINT', 'BIGINT', 'DATE', 'TIME', 'TIMESTAMP', 'BLOB', 'BINARY', 'VARBINARY', 'BOOLEAN', 'DOUBLE', 'REAL', 'FLOAT', 'DECFLOAT', 'ROWID', 'XML', 'GRAPHIC', 'VARGRAPHIC', 'DBCLOB', 'NCHAR', 'NVARCHAR']);

const UNITS = new Set(['YEAR', 'YEARS', 'MONTH', 'MONTHS', 'DAY', 'DAYS', 'HOUR', 'HOURS', 'MINUTE', 'MINUTES', 'SECOND', 'SECONDS', 'MICROSECOND', 'MICROSECONDS']);

const REGISTER = /^(CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|CURRENT_USER|SESSION_USER|SYSTEM_USER|USER)$/;

/** Parser for the Db2 for i statements of this project: DDL, DML, embedded forms and SQL PL bodies. */
export class SqlParser {
  /**
   * @param {string} text
   * @param {{file: string, line?: number, col?: number, embedded?: boolean}} at
   * @param {import('../diag.mjs').Diagnostics} diags
   */
  constructor(text, at, diags) {
    this.text = text;
    this.t = lexSql(text, at, diags);
    this.i = 0;
    this.diags = diags;
    this.embedded = !!at.embedded;
  }

  get tok() { return this.t[this.i]; }
  peek(n = 1) { return this.t[Math.min(this.i + n, this.t.length - 1)]; }
  next() { const t = this.t[this.i]; if (t.k !== 'eof') this.i++; return t; }
  isW(...w) { return w.every((x, n) => { const t = this.peek(n); return t.k === 'id' && t.u === x; }); }
  isOp(v) { return this.tok.k === 'op' && this.tok.v === v; }
  acceptW(...w) { if (!this.isW(...w)) return null; const t = this.tok; w.forEach(() => this.next()); return t; }
  acceptOp(v) { return this.isOp(v) ? this.next() : null; }
  fail(message, tok = this.tok, rule) { throw new SqlProblem(tok, message, rule); }
  expectW(...w) { return this.acceptW(...w) ?? this.fail(`Expected ${w.join(' ')}, found ${this.show()}`); }
  expectOp(v, where = '') { return this.acceptOp(v) ?? this.fail(`Expected "${v}"${where ? ` ${where}` : ''}, found ${this.show()}`); }
  show(t = this.tok) { return t.k === 'eof' ? 'the end of the statement' : t.k === 'str' ? `'${t.v.slice(0, 30)}'` : t.k === 'host' ? `:${t.v}` : `"${t.v}"`; }

  /** Parses every ";"-separated statement of a DDL file. */
  script() {
    const out = [];
    while (this.tok.k !== 'eof') {
      if (this.acceptOp(';')) continue;
      const start = this.tok;
      const from = this.i ? this.t[this.i - 1].end : 0;
      try {
        const s = this.statement();
        s.span = [from, this.t[this.i - 1].end];
        out.push(s);
        if (this.tok.k !== 'eof') this.expectOp(';', 'after the statement');
        else if (!['procedure-body'].includes(s.t)) this.diags.error('SQL-SYNTAX', start, 'Statement does not end with ";"');
      } catch (e) {
        if (!(e instanceof SqlProblem)) throw e;
        this.diags.error(e.rule, e.tok, e.message);
        while (this.tok.k !== 'eof' && !this.isOp(';')) this.next();
      }
    }
    return out;
  }

  /** Parses one embedded statement. */
  single() {
    try {
      const s = this.statement();
      if (this.tok.k !== 'eof') this.fail(`Unexpected ${this.show()} after the statement`);
      return s;
    } catch (e) {
      if (!(e instanceof SqlProblem)) throw e;
      this.diags.error(e.rule, e.tok, e.message);
      return null;
    }
  }

  statement() {
    const t = this.tok;
    const pos = t;
    if (this.isOp('(')) return { t: 'query', q: this.query(), pos };
    if (t.k !== 'id') this.fail(`A statement cannot start with ${this.show()}`);
    switch (t.u) {
      case 'SELECT': case 'WITH': { const q = this.query(); return { t: q.into ? 'selectInto' : 'query', q, pos }; }
      case 'VALUES': {
        this.next();
        const list = this.valuesList();
        if (this.acceptW('INTO')) return { t: 'valuesInto', rows: list, into: this.hostList(), pos };
        return { t: 'query', q: { t: 'values', rows: list, pos }, pos };
      }
      case 'INSERT': return this.insert();
      case 'UPDATE': return this.update();
      case 'DELETE': return this.delete();
      case 'MERGE': return this.merge();
      case 'CREATE': return this.create();
      case 'ALTER': return this.alter();
      case 'LABEL': case 'COMMENT': return this.label();
      case 'GRANT': case 'REVOKE': return this.grant();
      case 'DROP': { this.next(); const kind = this.next().u; const name = this.name(); const exists = !!this.acceptW('IF', 'EXISTS'); this.acceptW('RESTRICT') ?? this.acceptW('CASCADE'); return { t: 'drop', kind, name, exists, pos }; }
      case 'DECLARE': return this.declareCursor();
      case 'OPEN': { this.next(); const cursor = this.ident(); const using = this.acceptW('USING') ? this.exprList() : []; return { t: 'open', cursor: cursor.v, pos: cursor, using }; }
      case 'CLOSE': { this.next(); const cursor = this.ident(); return { t: 'close', cursor: cursor.v, pos: cursor }; }
      case 'FETCH': return this.fetch();
      case 'COMMIT': { this.next(); this.acceptW('WORK'); const hold = !!this.acceptW('HOLD'); return { t: 'commit', hold, pos }; }
      case 'ROLLBACK': {
        this.next();
        this.acceptW('WORK');
        let savepoint = null;
        if (this.acceptW('TO')) { this.expectW('SAVEPOINT'); savepoint = this.tok.k === 'id' ? this.next().v : null; }
        const hold = !!this.acceptW('HOLD');
        return { t: 'rollback', savepoint, hold, pos };
      }
      case 'SAVEPOINT': {
        this.next();
        const name = this.ident();
        this.acceptW('UNIQUE');
        let cursors = false;
        while (this.acceptW('ON')) {
          this.expectW('ROLLBACK', 'RETAIN');
          if (this.acceptW('CURSORS')) cursors = true; else this.expectW('LOCKS');
        }
        if (!cursors) this.fail('SAVEPOINT needs ON ROLLBACK RETAIN CURSORS');
        return { t: 'savepoint', name: name.v, pos };
      }
      case 'RELEASE': { this.next(); this.acceptW('TO'); this.expectW('SAVEPOINT'); return { t: 'release', name: this.ident().v, pos }; }
      case 'SET': return this.set();
      case 'GET': return this.getDiagnostics();
      case 'CALL': {
        this.next();
        const name = this.tok.k === 'host' ? this.next() : this.name();
        const args = [];
        if (this.acceptOp('(')) {
          if (!this.isOp(')')) do { if (this.tok.k === 'id' && this.peek().v === '=>') { this.next(); this.next(); } args.push(this.expr()); } while (this.acceptOp(','));
          this.expectOp(')');
        }
        return { t: 'call', name, args, pos };
      }
      case 'PREPARE': {
        this.next();
        const name = this.ident();
        this.acceptW('OUTPUT') ? this.fail('PREPARE OUTPUT is outside the subset') : null;
        if (this.acceptW('INTO')) this.fail('PREPARE INTO is outside the subset');
        this.expectW('FROM');
        if (this.tok.k !== 'host') this.fail('PREPARE needs a host variable after FROM');
        return { t: 'prepare', name: name.v, from: this.host(), pos };
      }
      case 'EXECUTE': {
        this.next();
        if (this.acceptW('IMMEDIATE')) return { t: 'executeImmediate', from: this.expr(), pos };
        const name = this.ident();
        const using = this.acceptW('USING') ? this.exprList() : [];
        return { t: 'execute', name: name.v, using, pos };
      }
      case 'WHENEVER': {
        this.next();
        const cond = this.acceptW('NOT', 'FOUND') ? 'NOT FOUND' : this.next().u;
        const action = [];
        while (this.tok.k !== 'eof' && !this.isOp(';')) action.push(this.next().v);
        return { t: 'whenever', cond, action: action.join(' '), pos };
      }
      case 'LOCK': { this.next(); this.expectW('TABLE'); const name = this.name(); this.expectW('IN'); const mode = this.acceptW('SHARE') ? 'SHARE' : (this.expectW('EXCLUSIVE'), this.acceptW('MODE', 'ALLOW', 'READ') ? 'EXCLUSIVE ALLOW READ' : 'EXCLUSIVE'); if (mode !== 'EXCLUSIVE ALLOW READ') this.expectW('MODE'); return { t: 'lock', name, mode, pos }; }
      case 'INCLUDE': { this.next(); return { t: 'include', name: this.next().v, pos }; }
      case 'SIGNAL': return this.signal();
      case 'CONNECT': case 'DISCONNECT': return this.fail(`${t.v} is outside the subset: every connection uses the current database`);
      default: return this.fail(`Statement ${t.v} is outside the subset this project uses`);
    }
  }

  /** A word that names a data type, an option or an item. */
  word(what) {
    const t = this.tok;
    if (t.k !== 'id' && t.k !== 'qid') this.fail(`Expected ${what}, found ${this.show()}`);
    return this.next();
  }

  ident(what = 'a name') {
    const t = this.word(what);
    if (t.k === 'id' && RESERVED.has(t.u)) this.diags.error('SQL-RESERVED', t, `${t.v} is a reserved word of Db2 for i and cannot be ${what} without quotes`);
    return t;
  }

  /** Possibly schema-qualified object name with "." or "/" as separator. */
  name(what = 'an object name') {
    const a = this.ident(what);
    if ((this.isOp('.') || this.isOp('/')) && (this.peek().k === 'id' || this.peek().k === 'qid')) {
      this.next();
      const b = this.ident(what);
      return { schema: a.v, name: b.v, u: b.k === 'qid' ? b.v : b.u, pos: a };
    }
    return { schema: null, name: a.v, u: a.k === 'qid' ? a.v : a.u, pos: a };
  }

  host() {
    const t = this.next();
    const h = { t: 'host', name: t.v, u: t.u, pos: t, ind: null };
    if (this.tok.k === 'host' && !this.tok.sp) h.ind = this.next();
    else if (this.isW('INDICATOR') && this.peek().k === 'host') { this.next(); h.ind = this.next(); }
    return h;
  }

  hostList() {
    const out = [];
    do {
      if (this.tok.k === 'host') out.push(this.host());
      else if (!this.embedded && this.tok.k === 'id') { const n = this.name('a variable'); out.push({ t: 'var', name: n.schema ? `${n.schema}.${n.name}` : n.name, u: n.u, pos: n.pos }); } else this.fail(`Expected a host variable, found ${this.show()}`);
    } while (this.acceptOp(','));
    return out;
  }

  exprList() { const out = []; do out.push(this.expr()); while (this.acceptOp(',')); return out; }

  // ---------------------------------------------------------------- queries

  query() {
    const pos = this.tok;
    const ctes = [];
    if (this.acceptW('WITH')) {
      this.acceptW('RECURSIVE');
      do {
        const n = this.ident('a common table expression name');
        const cols = this.isOp('(') ? this.columnNames() : null;
        this.expectW('AS');
        this.expectOp('(');
        const q = this.query();
        this.expectOp(')', 'to close the common table expression');
        ctes.push({ name: n.v, u: n.u, cols, q, pos: n });
      } while (this.acceptOp(','));
    }
    const q = this.fullselect();
    q.ctes = ctes;
    q.pos ??= pos;
    this.queryTail(q);
    return q;
  }

  /** Sort direction of the expression just read. */
  direction() {
    const desc = !(this.acceptW('ASC') || !this.acceptW('DESC'));
    const nulls = this.acceptW('NULLS') ? (this.acceptW('FIRST') ?? this.expectW('LAST')).u : null;
    return { desc, nulls };
  }

  queryTail(q) {
    for (;;) {
      if (this.acceptW('ORDER', 'BY')) {
        q.orderBy = [];
        do {
          q.orderBy.push(this.expr());
          (q.order ??= []).push(this.direction());
        } while (this.acceptOp(','));
      } else if (this.acceptW('OFFSET')) {
        q.offset = this.primary();
        this.acceptW('ROWS') ?? this.acceptW('ROW');
      } else if (this.acceptW('LIMIT')) { q.fetch = this.primary(); q.limit = true; }
      else if (this.isW('FETCH') && (this.peek().u === 'FIRST' || this.peek().u === 'NEXT')) {
        this.next();
        this.next();
        q.fetch = this.isW('ROW') || this.isW('ROWS') ? { t: 'lit', type: { b: 'INTEGER' }, v: '1' } : this.primary();
        this.acceptW('ROWS') ?? this.expectW('ROW');
        this.expectW('ONLY');
      } else if (this.acceptW('FOR', 'UPDATE')) {
        q.forUpdate = true;
        if (this.acceptW('OF')) { q.updateCols = []; do q.updateCols.push(this.ident('a column name')); while (this.acceptOp(',')); }
      } else if (this.acceptW('FOR', 'READ', 'ONLY') || this.acceptW('FOR', 'FETCH', 'ONLY')) q.readOnly = true;
      else if (this.acceptW('OPTIMIZE', 'FOR')) { q.optimize = this.primary(); this.acceptW('ROWS') ?? this.acceptW('ROW'); } else if (this.isW('WITH') && ['NC', 'UR', 'CS', 'RS', 'RR'].includes(this.peek().u)) {
        const w = this.next();
        q.isolation = this.next().u;
        if (this.acceptW('KEEP', 'LOCKS')) { q.keepLocks = true; if (q.isolation !== 'CS') this.fail('KEEP LOCKS is valid only with CS', w); }
        if (this.acceptW('USE', 'AND', 'KEEP')) {
          this.expectW('EXCLUSIVE');
          this.expectW('LOCKS');
          q.exclusive = true;
          if (!['RS', 'RR'].includes(q.isolation)) this.fail('USE AND KEEP EXCLUSIVE LOCKS is valid only with RS or RR', w);
          if (q.forUpdate) this.fail('USE AND KEEP EXCLUSIVE LOCKS is not allowed on an updatable cursor', w);
        }
      } else if (this.acceptW('SKIP', 'LOCKED', 'DATA')) q.concurrent = 'SKIP';
      else if (this.acceptW('USE', 'CURRENTLY', 'COMMITTED')) q.concurrent = 'CURRENTLY';
      else if (this.acceptW('WAIT', 'FOR', 'OUTCOME')) q.concurrent = 'WAIT';
      else return;
    }
  }

  fullselect() {
    let l = this.selectTerm();
    for (;;) {
      const t = this.tok;
      if (t.k !== 'id' || !['UNION', 'EXCEPT', 'INTERSECT'].includes(t.u)) return l;
      this.next();
      const all = !!this.acceptW('ALL');
      if (!all) this.acceptW('DISTINCT');
      l = { t: 'union', op: t.u, all, l, r: this.selectTerm(), pos: t, into: l.into };
    }
  }

  selectTerm() {
    if (this.acceptOp('(')) { const q = this.query(); this.expectOp(')'); q.parens = (q.parens ?? 0) + 1; return q; }
    if (this.isW('VALUES')) { const pos = this.next(); return { t: 'values', rows: this.valuesList(), pos }; }
    return this.select();
  }

  valuesList() {
    const rows = [];
    do {
      if (this.isOp('(') && !this.isSubquery()) {
        this.next();
        const row = this.exprList();
        this.expectOp(')');
        rows.push(row);
      } else rows.push([this.expr()]);
    } while (this.acceptOp(','));
    return rows;
  }

  isSubquery() { return this.isOp('(') && ['SELECT', 'WITH', 'VALUES'].includes(this.peek().u) && this.peek().k === 'id'; }

  select() {
    const pos = this.expectW('SELECT');
    const distinct = !!this.acceptW('DISTINCT');
    if (!distinct) this.acceptW('ALL');
    const s = { t: 'select', distinct, items: [], into: null, from: null, where: null, groupBy: null, having: null, pos };
    do {
      const p = this.tok;
      if (this.isOp('*')) { this.next(); s.items.push({ star: true, pos: p }); continue; }
      if ((p.k === 'id' || p.k === 'qid') && this.peek().v === '.' && this.peek(2).v === '*') { this.next(); this.next(); this.next(); s.items.push({ star: true, qual: p, pos: p }); continue; }
      const e = this.expr();
      let alias = null;
      if (this.acceptW('AS')) alias = this.ident('a column name');
      else if ((this.tok.k === 'id' && !CLAUSE.has(this.tok.u)) || this.tok.k === 'qid') alias = this.ident('a column name');
      s.items.push({ e, alias, pos: p });
    } while (this.acceptOp(','));
    if (this.acceptW('INTO')) s.into = this.hostList();
    if (this.acceptW('FROM')) s.from = this.fromList();
    else if (!this.isOp(')')) this.fail(`Expected FROM, found ${this.show()}; Db2 for i needs a FROM clause`);
    else this.fail('SELECT has no FROM clause');
    if (this.acceptW('WHERE')) {
      if (this.acceptW('CURRENT', 'OF')) this.fail('WHERE CURRENT OF is not valid in SELECT');
      s.where = this.expr();
    }
    if (this.acceptW('GROUP', 'BY')) {
      if (this.isOp('(') && this.peek().v === ')') this.fail('Empty GROUP BY list');
      s.groupBy = this.exprList();
    }
    if (this.acceptW('HAVING')) s.having = this.expr();
    return s;
  }

  fromList() {
    const out = [];
    do out.push(this.joined()); while (this.acceptOp(','));
    return out;
  }

  joined() {
    let l = this.tableRef();
    for (;;) {
      const p = this.tok;
      let kind = null;
      if (this.acceptW('CROSS', 'JOIN')) kind = 'CROSS';
      else if (this.acceptW('INNER', 'JOIN') || this.acceptW('JOIN')) kind = 'INNER';
      else if (this.acceptW('LEFT', 'OUTER', 'JOIN') || this.acceptW('LEFT', 'JOIN')) kind = 'LEFT';
      else if (this.acceptW('RIGHT', 'OUTER', 'JOIN') || this.acceptW('RIGHT', 'JOIN')) kind = 'RIGHT';
      else if (this.acceptW('FULL', 'OUTER', 'JOIN') || this.acceptW('FULL', 'JOIN')) kind = 'FULL';
      else if (this.acceptW('EXCEPTION', 'JOIN') || this.acceptW('LEFT', 'EXCEPTION', 'JOIN')) kind = 'EXCEPTION';
      else return l;
      const r = this.tableRef();
      let on = null;
      if (kind !== 'CROSS') { this.expectW('ON'); on = this.expr(); }
      l = { t: 'join', kind, l, r, on, pos: p };
    }
  }

  tableRef() {
    const p = this.tok;
    let ref;
    if (this.acceptOp('(')) {
      if (this.isW('SELECT') || this.isW('WITH') || this.isW('VALUES')) { ref = { t: 'derived', q: this.query(), pos: p }; this.expectOp(')'); } else { const j = this.joined(); this.expectOp(')'); return j; }
    } else if (this.isW('LATERAL') || (this.isW('TABLE') && this.peek().v === '(')) {
      this.next();
      this.expectOp('(');
      if (this.isW('SELECT') || this.isW('WITH') || this.isW('VALUES')) ref = { t: 'derived', q: this.query(), lateral: true, pos: p };
      else { const n = this.name('a table function'); this.expectOp('('); const args = this.fnArgs(); ref = { t: 'tablefn', name: n, args, pos: p }; }
      this.expectOp(')');
    } else if ((this.isW('FINAL', 'TABLE') || this.isW('NEW', 'TABLE') || this.isW('OLD', 'TABLE')) && this.peek(2).v === '(') {
      this.next(); this.next(); this.next();
      const st = this.statement();
      if (!['insert', 'update', 'delete'].includes(st.t)) this.fail('FINAL TABLE needs a data change statement', p);
      this.expectOp(')');
      ref = { t: 'datachange', stmt: st, pos: p };
    } else if (this.isW('JSON_TABLE') && this.peek().v === '(') ref = this.jsonTable();
    else if (this.isW('XMLTABLE')) this.fail('XMLTABLE is outside the subset');
    else ref = { t: 'table', name: this.name('a table or view name'), pos: p };
    if (this.acceptW('AS')) { const a = this.ident('a correlation name'); ref.alias = a; } else if ((this.tok.k === 'id' && !CLAUSE.has(this.tok.u)) || this.tok.k === 'qid') ref.alias = this.ident('a correlation name');
    if (ref.alias && this.isOp('(') && ref.t !== 'table') ref.colNames = this.columnNames();
    if (!ref.alias && ref.t !== 'table' && ref.t !== 'datachange') this.fail('A derived table or table function needs a correlation name', p);
    return ref;
  }

  columnNames() {
    this.expectOp('(');
    const out = [];
    do out.push(this.ident('a column name')); while (this.acceptOp(','));
    this.expectOp(')');
    return out;
  }

  jsonTable() {
    const pos = this.next();
    this.expectOp('(');
    const doc = this.expr();
    this.acceptW('FORMAT', 'JSON');
    this.expectOp(',');
    const root = this.next();
    if (root.k !== 'str') this.fail('JSON_TABLE needs a path as its second argument', root);
    this.jsonPath(root);
    const cols = [];
    this.jsonColumns(cols);
    const on = this.jsonOnClause();
    this.expectOp(')', 'to close JSON_TABLE');
    return { t: 'jsontable', doc, path: root.v, cols, on, pos };
  }

  jsonPath(t) {
    if (!/^(lax |strict )?\$/.test(t.v)) this.fail(`JSON path '${t.v}' must start with "$", optionally after lax or strict`, t);
  }

  /** What a JSON function returns for a missing value (EMPTY) and for an error. */
  jsonOnClause() {
    const on = {};
    for (;;) {
      const when = ['ERROR', 'NULL', 'EMPTY ARRAY', 'EMPTY OBJECT', 'EMPTY'].flatMap((what) => [[what, 'ERROR'], [what, 'EMPTY']]).find(([what, event]) => this.acceptW(...what.split(' '), 'ON', event));
      if (when) { on[when[1]] = when[0]; continue; }
      if (this.isW('DEFAULT')) { this.next(); const e = this.primary(); this.expectW('ON'); on[(this.acceptW('EMPTY') ?? this.expectW('ERROR')).u] = e; continue; }
      return on;
    }
  }

  jsonColumns(cols) {
    this.expectW('COLUMNS');
    const paren = this.acceptOp('(');
    do {
      if (this.acceptW('NESTED')) {
        this.acceptW('PATH');
        const p = this.next();
        if (p.k !== 'str') this.fail('NESTED needs a path', p);
        this.jsonPath(p);
        cols.nested = true;
        this.jsonColumns(cols);
        continue;
      }
      const n = this.ident('a column name');
      if (this.acceptW('FOR', 'ORDINALITY')) { cols.push({ name: n.v, u: n.u, type: { b: 'BIGINT' }, nullable: false, ordinality: true, pos: n }); continue; }
      const type = this.type();
      const json = !!this.acceptW('FORMAT', 'JSON');
      let at = null;
      if (this.acceptW('PATH')) { const p = this.next(); if (p.k !== 'str') this.fail('PATH needs a string', p); this.jsonPath(p); at = p.v; }
      cols.push({ name: n.v, u: n.u, type, nullable: true, json, path: at, on: this.jsonOnClause(), pos: n });
    } while (this.acceptOp(','));
    if (paren) this.expectOp(')', 'to close COLUMNS');
  }

  // ---------------------------------------------------------------- data changes

  insert() {
    const pos = this.next();
    this.expectW('INTO');
    const table = this.name('a table name');
    const cols = this.isOp('(') && !this.isSubquery() ? this.columnNames() : null;
    const s = { t: 'insert', table, cols, rows: null, q: null, pos };
    if (this.acceptW('OVERRIDING')) { s.overriding = (this.acceptW('SYSTEM') ?? this.expectW('USER')).u; this.expectW('VALUE'); }
    if (this.acceptW('VALUES')) s.rows = this.valuesList();
    else if (this.tok.k === 'num' || this.tok.k === 'host') { s.blocked = this.primary(); this.expectW('ROWS'); this.expectW('VALUES'); s.rows = this.valuesList(); } else s.q = this.query();
    this.dmlTail(s);
    return s;
  }

  dmlTail(s) {
    if (this.isW('WITH') && ['NC', 'UR', 'CS', 'RS', 'RR'].includes(this.peek().u)) { this.next(); s.isolation = this.next().u; }
    if (this.acceptW('SKIP', 'LOCKED', 'DATA')) s.concurrent = 'SKIP'; else if (this.acceptW('WAIT', 'FOR', 'OUTCOME')) s.concurrent = 'WAIT';
  }

  setClause() {
    const sets = [];
    do {
      if (this.acceptOp('(')) {
        const cols = [];
        do cols.push(this.setTarget()); while (this.acceptOp(','));
        this.expectOp(')');
        this.expectOp('=');
        this.expectOp('(');
        let q = null;
        let list = null;
        if (this.isW('SELECT') || this.isW('WITH')) q = this.query(); else list = this.exprList();
        this.expectOp(')');
        sets.push({ cols, q, list });
      } else {
        const c = this.setTarget();
        this.expectOp('=', 'in SET');
        sets.push({ cols: [c], list: [this.expr()] });
      }
    } while (this.acceptOp(','));
    return sets;
  }

  setTarget() {
    const a = this.ident('a column name');
    if (this.acceptOp('.')) { const b = this.ident('a column name'); return { ...b, qual: a }; }
    return a;
  }

  correlation() {
    if (this.acceptW('AS')) return this.ident('a correlation name');
    if ((this.tok.k === 'id' && !CLAUSE.has(this.tok.u)) || this.tok.k === 'qid') return this.ident('a correlation name');
    return null;
  }

  update() {
    const pos = this.next();
    const table = this.name('a table name');
    const alias = this.correlation();
    this.expectW('SET');
    const s = { t: 'update', table, alias, sets: this.setClause(), where: null, cursor: null, pos };
    if (this.acceptW('WHERE')) { if (this.acceptW('CURRENT', 'OF')) s.cursor = this.ident('a cursor name'); else s.where = this.expr(); }
    this.dmlTail(s);
    return s;
  }

  delete() {
    const pos = this.next();
    this.expectW('FROM');
    const table = this.name('a table name');
    const alias = this.correlation();
    const s = { t: 'delete', table, alias, where: null, cursor: null, pos };
    if (this.acceptW('WHERE')) { if (this.acceptW('CURRENT', 'OF')) s.cursor = this.ident('a cursor name'); else s.where = this.expr(); }
    this.dmlTail(s);
    return s;
  }

  merge() {
    const pos = this.next();
    this.expectW('INTO');
    const table = this.name('a table name');
    const alias = this.correlation();
    this.expectW('USING');
    const source = this.tableRef();
    this.expectW('ON');
    const on = this.expr();
    const whens = [];
    while (this.acceptW('WHEN')) {
      const not = !!this.acceptW('NOT');
      this.expectW('MATCHED');
      const cond = this.acceptW('AND') ? this.expr() : null;
      this.expectW('THEN');
      const p = this.tok;
      if (this.acceptW('UPDATE')) { this.expectW('SET'); if (not) this.fail('UPDATE is not valid after WHEN NOT MATCHED', p); whens.push({ kind: 'update', cond, sets: this.setClause() }); } else if (this.acceptW('DELETE')) whens.push({ kind: 'delete', cond });
      else if (this.acceptW('INSERT')) {
        if (!not) this.fail('INSERT is valid only after WHEN NOT MATCHED', p);
        const cols = this.isOp('(') ? this.columnNames() : null;
        this.expectW('VALUES');
        whens.push({ kind: 'insert', cond, cols, rows: this.valuesList(), pos: p });
      } else if (this.isW('SIGNAL')) whens.push({ kind: 'signal', cond, stmt: this.signal() });
      else this.fail(`Expected UPDATE, INSERT, DELETE or SIGNAL, found ${this.show()}`);
    }
    if (!whens.length) this.fail('MERGE has no WHEN clause');
    const s = { t: 'merge', table, alias, source, on, whens, pos };
    s.ignore = !!this.acceptW('ELSE', 'IGNORE');
    s.continue = !!this.acceptW('NOT', 'ATOMIC', 'CONTINUE', 'ON', 'SQLEXCEPTION');
    if (!s.continue) this.acceptW('ATOMIC');
    this.dmlTail(s);
    return s;
  }

  // ---------------------------------------------------------------- embedded forms

  declareCursor() {
    const pos = this.next();
    const name = this.ident('a cursor name');
    if (this.acceptW('GLOBAL', 'TEMPORARY') || this.acceptW('TEMPORARY')) this.fail('Declared temporary tables are outside the subset', pos);
    if (this.acceptOp(',') || this.isW('STATEMENT')) { while (!this.isW('STATEMENT')) this.next(); this.next(); return { t: 'declareStatement', name: name.v, pos }; }
    const opts = {};
    for (;;) {
      const sees = this.acceptW('ASENSITIVE') ?? this.acceptW('INSENSITIVE') ?? this.acceptW('SENSITIVE');
      if (sees) { opts.sensitivity = sees.u; if (this.acceptW('DYNAMIC')) opts.dynamic = true; continue; }
      if (this.acceptW('NO', 'SCROLL')) continue;
      if (this.acceptW('DYNAMIC', 'SCROLL') || this.acceptW('SCROLL')) { opts.scroll = true; continue; }
      break;
    }
    this.expectW('CURSOR');
    for (;;) {
      if (this.acceptW('WITH', 'HOLD')) { opts.hold = true; continue; }
      if (this.acceptW('WITHOUT', 'HOLD') || this.acceptW('WITHOUT', 'RETURN')) continue;
      if (this.acceptW('WITH', 'RETURN')) { this.acceptW('TO', 'CALLER') ?? this.acceptW('TO', 'CLIENT'); continue; }
      if (this.isW('WITH', 'ROWSET')) this.fail('ROWSET POSITIONING is outside the subset');
      break;
    }
    this.expectW('FOR');
    if (this.tok.k === 'id' && !['SELECT', 'WITH', 'VALUES'].includes(this.tok.u)) return { t: 'declareCursor', name: name.v, u: name.u, prepared: this.next().v, opts, pos };
    return { t: 'declareCursor', name: name.v, u: name.u, q: this.query(), opts, pos };
  }

  fetch() {
    const pos = this.next();
    const direction = (this.acceptW('NEXT') ?? this.acceptW('PRIOR') ?? this.acceptW('FIRST') ?? this.acceptW('LAST'))?.u ?? 'NEXT';
    this.acceptW('FROM');
    const cursor = this.ident('a cursor name');
    let rows = null;
    if (this.acceptW('FOR')) { rows = this.primary(); this.acceptW('ROWS') ?? this.expectW('ROW'); }
    this.expectW('INTO');
    return { t: 'fetch', cursor: cursor.v, cursorPos: cursor, direction, rows, into: this.hostList(), pos };
  }

  set() {
    const pos = this.next();
    if (this.acceptW('OPTION')) {
      const options = [];
      do {
        const n = this.word('an option name');
        this.expectOp('=');
        let v = '';
        if (this.acceptOp('(')) { while (!this.isOp(')')) { if (this.tok.k === 'eof') this.fail('Option value is not closed'); v += this.next().v; } this.next(); } else { if (this.acceptOp('*')) v = '*'; v += this.next().v; }
        options.push({ name: n.u, value: v.toUpperCase(), pos: n });
      } while (this.acceptOp(','));
      return { t: 'setOption', options, pos };
    }
    if (this.acceptW('TRANSACTION')) {
      this.expectW('ISOLATION', 'LEVEL');
      while (this.tok.k === 'id') this.next();
      return { t: 'setTransaction', pos };
    }
    if (this.isW('CURRENT') || this.isW('SCHEMA') || this.isW('PATH') || this.isW('CURRENT_SCHEMA')) {
      this.acceptW('CURRENT');
      const n = this.next().u;
      this.acceptOp('=');
      return { t: 'setRegister', name: n, value: this.expr(), pos };
    }
    const assigns = [];
    do {
      if (this.acceptOp('(')) {
        const to = this.variableTargets();
        this.expectOp(')');
        this.expectOp('=');
        this.expectOp('(');
        const from = this.isW('SELECT') || this.isW('WITH') || this.isW('VALUES') ? { q: this.query() } : { list: this.exprList() };
        this.expectOp(')');
        assigns.push({ to, ...from });
      } else {
        const to = [this.variableTarget()];
        this.expectOp('=', 'in SET');
        assigns.push({ to, list: [this.expr()] });
      }
    } while (this.acceptOp(','));
    return { t: 'set', assigns, pos };
  }

  variableTargets() { const out = []; do out.push(this.variableTarget()); while (this.acceptOp(',')); return out; }

  variableTarget() {
    if (this.tok.k === 'host') return this.host();
    if (this.embedded) this.fail(`Expected a host variable, found ${this.show()}`);
    const n = this.name('a variable');
    return { t: 'var', name: n.name, u: n.u, qual: n.schema, pos: n.pos };
  }

  getDiagnostics() {
    const pos = this.next();
    this.acceptW('CURRENT') ?? this.acceptW('STACKED');
    this.expectW('DIAGNOSTICS');
    let condition = null;
    if (this.acceptW('CONDITION') || this.acceptW('EXCEPTION')) condition = this.primary();
    const items = [];
    do {
      const to = this.variableTarget();
      this.expectOp('=');
      const what = this.word('a diagnostics item');
      items.push({ to, item: what.u, pos: what });
    } while (this.acceptOp(','));
    return { t: 'getDiagnostics', condition, items, pos };
  }

  signal() {
    const pos = this.next();
    this.acceptW('SQLSTATE');
    this.acceptW('VALUE');
    const st = this.tok;
    let text = null;
    if (st.k === 'str') { this.next(); if (!/^[0-9A-Z]{5}$/.test(st.v) || st.v.startsWith('00')) this.fail(`SQLSTATE '${st.v}' must have 5 characters 0-9 or A-Z and not be of class 00`, st); } else this.expr();
    if (this.acceptW('SET')) { this.expectW('MESSAGE_TEXT'); this.expectOp('='); text = this.expr(); } else if (this.acceptOp('(')) { text = this.expr(); this.expectOp(')'); }
    return { t: 'signal', state: st.v, text, pos };
  }

  // ---------------------------------------------------------------- definitions

  type() {
    const t = this.word('a data type');
    if (!TYPES.has(t.u)) this.fail(`${t.v} is not a data type of this subset`, t);
    let b = { CHARACTER: 'CHAR', DEC: 'DECIMAL', INT: 'INTEGER' }[t.u] ?? t.u;
    if ((t.u === 'CHAR' || t.u === 'CHARACTER') && this.acceptW('VARYING')) b = 'VARCHAR';
    if ((t.u === 'CHAR' || t.u === 'CHARACTER') && this.acceptW('LARGE', 'OBJECT')) b = 'CLOB';
    if (t.u === 'DOUBLE') this.acceptW('PRECISION');
    const type = { b, pos: t };
    if (this.acceptOp('(')) {
      const a = this.next();
      if (a.k !== 'num') this.fail(`Length of ${b} must be a number`, a);
      type.len = Number(a.v);
      if (this.tok.k === 'id' && /^[KMG]$/.test(this.tok.u)) type.len *= { K: 1024, M: 1048576, G: 1073741824 }[this.next().u];
      if (this.acceptOp(',')) { const s = this.next(); if (s.k !== 'num') this.fail(`Scale of ${b} must be a number`, s); type.scale = Number(s.v); }
      this.acceptW('OCTETS') ?? this.acceptW('CODEUNITS32') ?? this.acceptW('CODEUNITS16');
      this.expectOp(')', `after the length of ${b}`);
    }
    if ((b === 'DECIMAL' || b === 'NUMERIC')) {
      type.len ??= 5;
      type.scale ??= 0;
      if (type.len < 1 || type.len > 63 || type.scale > type.len) this.fail(`${b}(${type.len}, ${type.scale}) is outside the limits of 63 digits and scale up to the precision`, t, 'SQL-TYPE');
    } else if (type.scale !== undefined) this.fail(`${b} takes no scale`, t, 'SQL-TYPE');
    if (['VARCHAR', 'CLOB', 'BLOB', 'VARBINARY'].includes(b) && !type.len) this.fail(`${b} needs a length`, t, 'SQL-TYPE');
    if (['INTEGER', 'SMALLINT', 'BIGINT', 'DATE', 'TIME', 'BOOLEAN', 'DOUBLE'].includes(b) && type.len !== undefined) this.fail(`${b} takes no length`, t, 'SQL-TYPE');
    if (b === 'CHAR') type.len ??= 1;
    if (b === 'CHAR' && type.len > 32766) this.fail(`CHAR(${type.len}) is longer than 32766`, t, 'SQL-TYPE');
    if (b === 'VARCHAR' && type.len > 32740) this.fail(`VARCHAR(${type.len}) is longer than 32740`, t, 'SQL-TYPE');
    if (this.acceptW('ALLOCATE')) { this.expectOp('('); this.next(); this.expectOp(')'); }
    if (this.acceptW('CCSID')) { const c = this.next(); if (c.k !== 'num') this.fail('CCSID needs a number', c); type.ccsid = Number(c.v); }
    if (this.acceptW('FOR')) { if (!(this.acceptW('SBCS', 'DATA') || this.acceptW('MIXED', 'DATA') || this.acceptW('BIT', 'DATA'))) { this.i--; } }
    return type;
  }

  create() {
    const pos = this.next();
    const replace = !!this.acceptW('OR', 'REPLACE');
    if (this.acceptW('TABLE')) return this.createTable(pos, replace);
    if (this.acceptW('VIEW')) return this.createView(pos, replace);
    if (this.acceptW('SEQUENCE')) return this.createSequence(pos, replace);
    if (this.acceptW('TRIGGER')) return this.createTrigger(pos, replace);
    if (this.acceptW('PROCEDURE')) return this.createProcedure(pos, replace);
    if (this.acceptW('SCHEMA')) { const name = this.ident('a schema name'); return { t: 'schema', name: { name: name.v, u: name.u, pos: name }, pos }; }
    if (replace) this.fail(`CREATE OR REPLACE ${this.tok.v} is not supported here`);
    const unique = !!this.acceptW('UNIQUE');
    this.acceptW('WHERE', 'NOT', 'NULL');
    const encoded = !!this.acceptW('ENCODED', 'VECTOR');
    if (this.acceptW('INDEX')) return this.createIndex(pos, unique, encoded);
    return this.fail(`CREATE ${this.tok.v} is outside the subset this project uses`);
  }

  systemName() {
    if (!this.acceptW('FOR', 'SYSTEM', 'NAME')) return null;
    return this.ident('a system name');
  }

  forColumn() {
    if (!this.isW('FOR')) return null;
    this.next();
    this.acceptW('COLUMN');
    return this.ident('a system column name');
  }

  createTable(pos, replace) {
    const name = this.name('a table name');
    const system = this.systemName();
    const s = { t: 'table', name, system, replace, cols: [], constraints: [], pos };
    if (this.isW('AS')) this.fail('CREATE TABLE AS is outside the subset');
    this.expectOp('(', 'before the column list');
    do {
      if (this.isW('CONSTRAINT') || this.isW('PRIMARY', 'KEY') || this.isW('FOREIGN', 'KEY') || (this.isW('UNIQUE') && this.peek().v === '(') || (this.isW('CHECK') && this.peek().v === '(')) { s.constraints.push(this.tableConstraint()); continue; }
      s.cols.push(this.columnDef());
    } while (this.acceptOp(','));
    this.expectOp(')', 'to close the column list');
    for (;;) {
      if (this.acceptW('RCDFMT')) { s.rcdfmt = this.ident('a record format name'); continue; }
      if (this.acceptW('NOT', 'LOGGED', 'INITIALLY') || this.acceptW('NOT', 'VOLATILE') || this.acceptW('VOLATILE')) continue;
      if (this.acceptW('MEDIA', 'PREFERENCE')) { this.next(); continue; }
      if (this.acceptW('ON', 'REPLACE')) { if (!(this.acceptW('PRESERVE') || this.acceptW('DELETE'))) this.fail('ON REPLACE needs PRESERVE or DELETE'); this.acceptW('ALL'); this.expectW('ROWS'); continue; }
      break;
    }
    return s;
  }

  columnDef() {
    const n = this.ident('a column name');
    const sys = this.forColumn();
    const c = { name: n.v, u: n.k === 'qid' ? n.v : n.u, system: sys, type: this.type(), nullable: true, pos: n, constraints: [] };
    for (;;) {
      if (this.acceptW('NOT', 'NULL')) { c.nullable = false; continue; }
      if (this.acceptW('NOT', 'HIDDEN') || this.acceptW('IMPLICITLY', 'HIDDEN')) continue;
      if (this.acceptW('WITH', 'DEFAULT') || this.acceptW('DEFAULT')) {
        c.hasDefault = true;
        if (this.isOp(',') || this.isOp(')') || this.isW('NOT') || this.isW('CONSTRAINT') || this.isW('PRIMARY') || this.isW('CHECK')) continue;
        c.default = this.unary();
        continue;
      }
      if (this.acceptW('GENERATED')) {
        const always = !!this.acceptW('ALWAYS');
        if (!always) this.expectW('BY', 'DEFAULT');
        c.generated = always ? 'ALWAYS' : 'DEFAULT';
        if (this.acceptW('AS', 'IDENTITY')) { c.identity = true; if (this.acceptOp('(')) { c.sequence = this.sequenceOptions(); this.expectOp(')'); } continue; }
        if (this.acceptW('FOR', 'EACH', 'ROW', 'ON', 'UPDATE', 'AS', 'ROW', 'CHANGE', 'TIMESTAMP')) continue;
        if (this.acceptW('AS')) { this.expectOp('('); this.expr(); this.expectOp(')'); continue; }
        this.fail('GENERATED needs AS IDENTITY or FOR EACH ROW ON UPDATE AS ROW CHANGE TIMESTAMP');
      }
      if (this.isW('CONSTRAINT') || this.isW('PRIMARY', 'KEY') || this.isW('UNIQUE') || this.isW('CHECK') || this.isW('REFERENCES')) {
        const cn = this.acceptW('CONSTRAINT') ? this.name('a constraint name') : null;
        if (this.acceptW('PRIMARY', 'KEY')) c.constraints.push({ kind: 'primary', name: cn, cols: [n] });
        else if (this.acceptW('UNIQUE')) c.constraints.push({ kind: 'unique', name: cn, cols: [n] });
        else if (this.acceptW('CHECK')) { this.expectOp('('); const e = this.expr(); this.expectOp(')'); c.constraints.push({ kind: 'check', name: cn, e }); } else { this.expectW('REFERENCES'); c.constraints.push(this.references({ kind: 'foreign', name: cn, cols: [n] })); }
        continue;
      }
      break;
    }
    return c;
  }

  references(c) {
    c.table = this.name('a referenced table');
    c.refCols = this.isOp('(') ? this.columnNames() : null;
    while (this.acceptW('ON')) {
      const event = (this.acceptW('DELETE') ?? this.expectW('UPDATE')).u;
      const action = [['CASCADE'], ['RESTRICT'], ['NO', 'ACTION'], ['SET', 'NULL'], ['SET', 'DEFAULT']].find((w) => this.acceptW(...w)) ?? this.fail(`Expected a referential action, found ${this.show()}`);
      (c.on ??= []).push(`${event} ${action.join(' ')}`);
    }
    return c;
  }

  tableConstraint() {
    const p = this.tok;
    const name = this.acceptW('CONSTRAINT') ? this.name('a constraint name') : null;
    let c;
    if (this.acceptW('PRIMARY', 'KEY')) c = { kind: 'primary', name, cols: this.columnNames(), pos: p };
    else if (this.acceptW('UNIQUE')) c = { kind: 'unique', name, cols: this.columnNames(), pos: p };
    else if (this.acceptW('FOREIGN', 'KEY')) { const cols = this.columnNames(); this.expectW('REFERENCES'); c = this.references({ kind: 'foreign', name, cols, pos: p }); } else if (this.acceptW('CHECK')) { this.expectOp('('); const e = this.expr(); this.expectOp(')', 'to close CHECK'); c = { kind: 'check', name, e, pos: p }; } else this.fail(`Expected PRIMARY KEY, UNIQUE, FOREIGN KEY or CHECK, found ${this.show()}`);
    return c;
  }

  createView(pos, replace) {
    const name = this.name('a view name');
    const system = this.systemName();
    let cols = null;
    if (this.acceptOp('(')) {
      cols = [];
      do { const n = this.ident('a column name'); cols.push({ name: n.v, u: n.u, system: this.forColumn(), pos: n }); } while (this.acceptOp(','));
      this.expectOp(')', 'to close the column list');
    }
    this.expectW('AS');
    const q = this.query();
    if (q.orderBy && !q.fetch) this.fail('ORDER BY is not allowed in a view without FETCH FIRST', q.pos);
    if (this.acceptW('WITH')) { this.acceptW('CASCADED') ?? this.acceptW('LOCAL'); this.expectW('CHECK', 'OPTION'); }
    const s = { t: 'view', name, system, cols, q, replace, pos };
    if (this.acceptW('RCDFMT')) s.rcdfmt = this.ident('a record format name');
    return s;
  }

  createIndex(pos, unique) {
    const name = this.name('an index name');
    const system = this.systemName();
    this.expectW('ON');
    const table = this.name('a table name');
    this.expectOp('(');
    const keys = [];
    do {
      keys.push(this.expr());
      const as = this.acceptW('AS') ? this.ident('a key column name') : null;
      (keys.options ??= []).push({ as, ...this.direction() });
    } while (this.acceptOp(','));
    this.expectOp(')', 'to close the key list');
    const where = this.acceptW('WHERE') ? this.expr() : null;
    if (this.acceptW('RCDFMT')) { this.ident('a record format name'); if (this.acceptW('ADD')) { this.acceptW('ALL') ?? this.acceptW('KEYS'); this.expectW('COLUMNS'); } }
    return { t: 'index', name, system, table, keys, where, unique, pos };
  }

  /** @returns {{type?: any, words: string, value?: string}[]} options in the order of the source */
  sequenceOptions() {
    const out = [];
    for (;;) {
      this.acceptOp(',');
      if (this.acceptW('AS')) { out.push({ words: 'AS', type: this.type() }); continue; }
      const valued = [['START', 'WITH'], ['INCREMENT', 'BY'], ['MINVALUE'], ['MAXVALUE'], ['CACHE']].find((w) => this.acceptW(...w));
      if (valued) { const sign = this.acceptOp('-') ? '-' : ''; const v = this.next(); if (v.k !== 'num') this.fail(`Expected a number, found ${this.show(v)}`, v); out.push({ words: valued.join(' '), value: sign + v.v }); continue; }
      const plain = [['NO', 'MINVALUE'], ['NO', 'MAXVALUE'], ['NO', 'CYCLE'], ['NO', 'CACHE'], ['NO', 'ORDER'], ['CYCLE'], ['ORDER']].find((w) => this.acceptW(...w));
      if (!plain) return out;
      out.push({ words: plain.join(' ') });
    }
  }

  createSequence(pos, replace) {
    const name = this.name('a sequence name');
    const system = this.systemName();
    return { t: 'sequence', name, system, options: this.sequenceOptions(), replace, pos };
  }

  createTrigger(pos, replace) {
    const name = this.name('a trigger name');
    const s = { t: 'trigger', name, replace, events: [], refs: [], pos };
    if (this.acceptW('NO', 'CASCADE', 'BEFORE') || this.acceptW('BEFORE')) s.time = 'BEFORE';
    else if (this.acceptW('INSTEAD', 'OF')) s.time = 'INSTEAD OF';
    else { this.expectW('AFTER'); s.time = 'AFTER'; }
    do {
      const e = this.next();
      if (!['INSERT', 'UPDATE', 'DELETE'].includes(e.u)) this.fail(`Expected INSERT, UPDATE or DELETE, found ${this.show(e)}`, e);
      s.events.push(e.u);
      if (e.u === 'UPDATE' && this.acceptW('OF')) { s.updateOf = []; do s.updateOf.push(this.ident('a column name')); while (this.acceptOp(',')); }
    } while (this.acceptW('OR'));
    this.expectW('ON');
    s.table = this.name('a table name');
    if (this.acceptW('REFERENCING')) {
      while (this.isW('NEW') || this.isW('OLD') || this.isW('NEW_TABLE') || this.isW('OLD_TABLE')) {
        const k = this.next().u;
        const table = !!this.acceptW('TABLE') || k.endsWith('_TABLE');
        this.acceptW('ROW');
        this.acceptW('AS');
        const c = this.ident('a correlation name');
        s.refs.push({ kind: k.slice(0, 3), table, u: c.u, name: c.v, pos: c });
      }
    }
    if (this.acceptW('FOR', 'EACH', 'ROW')) s.each = 'ROW'; else if (this.acceptW('FOR', 'EACH', 'STATEMENT')) s.each = 'STATEMENT';
    if (this.acceptW('MODE')) { const m = this.next(); if (!['DB2ROW', 'DB2SQL'].includes(m.u)) this.fail('MODE must be DB2ROW or DB2SQL', m); s.mode = m.u; }
    if (this.acceptW('SECURED') || this.acceptW('NOT', 'SECURED')) { /* optional attribute */ }
    if (this.isW('SET', 'OPTION')) s.options = this.set().options;
    if (this.acceptW('WHEN')) { this.expectOp('('); s.when = this.expr(); this.expectOp(')'); }
    s.body = this.plStatement();
    return s;
  }

  createProcedure(pos, replace) {
    const name = this.name('a procedure name');
    const s = { t: 'procedure', name, replace, parms: [], options: {}, pos };
    this.expectOp('(');
    if (!this.isOp(')')) {
      do {
        const mode = this.acceptW('INOUT') ? 'INOUT' : this.acceptW('OUT') ? 'OUT' : (this.acceptW('IN'), 'IN');
        const n = this.ident('a parameter name');
        const type = this.type();
        if (this.acceptW('DEFAULT')) this.expr();
        s.parms.push({ mode, name: n.v, u: n.u, type, pos: n });
      } while (this.acceptOp(','));
    }
    this.expectOp(')', 'to close the parameter list');
    for (;;) {
      if (this.acceptW('LANGUAGE')) {
        const l = this.next();
        if (!LANGUAGES.has(l.u)) this.fail(`${l.v} is not a LANGUAGE of a procedure`, l);
        s.options.language = l.u;
        continue;
      }
      if (this.acceptW('SPECIFIC')) { s.specific = this.name('a specific name'); continue; }
      if (this.acceptW('NOT', 'DETERMINISTIC') || this.acceptW('DETERMINISTIC') || this.acceptW('CALLED', 'ON', 'NULL', 'INPUT') || this.acceptW('FENCED') || this.acceptW('NOT', 'FENCED') || this.acceptW('NEW', 'SAVEPOINT', 'LEVEL') || this.acceptW('OLD', 'SAVEPOINT', 'LEVEL') || this.acceptW('DBINFO') || this.acceptW('NO', 'DBINFO') || this.acceptW('AUTONOMOUS')) continue;
      if (this.acceptW('MODIFIES', 'SQL', 'DATA') || this.acceptW('READS', 'SQL', 'DATA') || this.acceptW('CONTAINS', 'SQL') || this.acceptW('NO', 'SQL')) continue;
      if (this.acceptW('DYNAMIC', 'RESULT', 'SETS') || this.acceptW('RESULT', 'SETS')) { this.next(); continue; }
      if (this.acceptW('COMMIT', 'ON', 'RETURN')) { this.acceptW('YES') ?? this.expectW('NO'); continue; }
      if (this.acceptW('PROGRAM', 'TYPE')) { s.options.programType = (this.acceptW('MAIN') ?? this.expectW('SUB')).u; continue; }
      if (this.acceptW('PARAMETER', 'STYLE')) {
        if (this.acceptW('GENERAL', 'WITH', 'NULLS')) s.options.style = 'GENERAL WITH NULLS';
        else if (this.acceptW('GENERAL')) s.options.style = 'GENERAL';
        else if (this.acceptW('SQL')) s.options.style = 'SQL';
        else this.fail(`PARAMETER STYLE ${this.tok.v} is outside the subset`);
        continue;
      }
      if (this.acceptW('EXTERNAL')) {
        s.options.external = true;
        if (this.acceptW('NAME')) { const e = this.next(); s.externalName = e.k === 'str' ? e.v : e.v; s.externalPos = e; if (e.k !== 'str' && (this.acceptOp('.') || this.acceptOp('/'))) s.externalName += `/${this.next().v}`; }
        continue;
      }
      if (this.isW('SET', 'OPTION')) { s.setOptions = this.set().options; continue; }
      break;
    }
    if (!s.options.external) { s.options.language ??= 'SQL'; s.body = this.plStatement(); }
    return s;
  }

  alter() {
    const pos = this.next();
    if (this.acceptW('SEQUENCE')) { const name = this.name(); return this.acceptW('RESTART', 'WITH') ? { t: 'alterSequence', name, restart: this.next().v, pos } : { t: 'alterSequence', name, options: this.sequenceOptions(), pos }; }
    this.expectW('TABLE');
    const table = this.name('a table name');
    const actions = [];
    for (;;) {
      if (this.acceptW('ADD')) {
        if (this.isW('CONSTRAINT') || this.isW('PRIMARY') || this.isW('FOREIGN') || this.isW('CHECK') || (this.isW('UNIQUE') && this.peek().v === '(')) actions.push({ kind: 'constraint', c: this.tableConstraint() });
        else { this.acceptW('COLUMN'); actions.push({ kind: 'column', c: this.columnDef() }); }
        continue;
      }
      if (this.acceptW('DROP', 'CONSTRAINT')) { actions.push({ kind: 'dropConstraint', name: this.name() }); continue; }
      if (this.acceptW('ALTER', 'COLUMN')) {
        const c = this.ident('a column name');
        let value = null;
        if (this.acceptW('RESTART', 'WITH')) value = this.next().v;
        else if (!this.acceptW('RESTART')) this.fail('Only RESTART WITH is supported in ALTER COLUMN');
        actions.push({ kind: 'restart', col: c, value });
        continue;
      }
      break;
    }
    if (!actions.length) this.fail(`ALTER TABLE action ${this.tok.v} is outside the subset`);
    return { t: 'alter', table, actions, pos };
  }

  label() {
    const verb = this.next().u;
    this.expectW('ON');
    const pos = this.tok;
    if (this.isOp('(') || (this.tok.k === 'id' && !['TABLE', 'COLUMN', 'INDEX', 'SEQUENCE', 'TRIGGER', 'PROCEDURE', 'SPECIFIC', 'CONSTRAINT', 'ALIAS', 'FUNCTION', 'VARIABLE', 'PACKAGE', 'TYPE'].includes(this.tok.u))) {
      const table = this.name('a table name');
      this.expectOp('(');
      const cols = [];
      do { const n = this.ident('a column name'); if (this.acceptW('TEXT')) { /* column text */ } this.expectW('IS'); const s = this.next(); if (s.k !== 'str') this.fail('Label must be a string', s); this.labelLength(verb, s); cols.push(n); } while (this.acceptOp(','));
      this.expectOp(')');
      return { t: 'label', verb, kind: 'COLUMNS', name: table, cols, pos };
    }
    const kind = this.acceptW('SPECIFIC') ? `SPECIFIC ${this.next().u}` : this.next().u;
    if (kind === 'COLUMN') {
      if (this.isOp('(')) this.fail('LABEL ON COLUMN needs table.column', pos);
      const a = this.ident('a table name');
      this.acceptOp('.') ?? this.expectOp('/');
      const b = this.ident('a column name');
      let table = a;
      let col = b;
      if (this.acceptOp('.')) { table = b; col = this.ident('a column name'); }
      if (this.acceptW('TEXT')) { /* column text */ }
      this.expectW('IS');
      const s = this.next();
      if (s.k !== 'str') this.fail('Label must be a string', s);
      return { t: 'label', verb, kind, name: { name: table.v, u: table.u, pos: table }, cols: [col], pos };
    }
    const name = this.name();
    if (this.acceptOp('(')) { while (!this.isOp(')')) this.next(); this.next(); }
    if (this.isOp('(')) this.fail('Unexpected column list');
    this.expectW('IS');
    const s = this.next();
    if (s.k !== 'str') this.fail('Label must be a string', s);
    this.labelLength(verb, s);
    return { t: 'label', verb, kind, name, pos };
  }

  labelLength(verb, s) {
    const max = verb === 'LABEL' ? 50 : 2000;
    if (s.v.length > max) this.diags.error('SQL-LABEL', s, `Text of ${verb} is ${s.v.length} characters, the maximum is ${max}`);
  }

  grant() {
    const pos = this.next();
    const privileges = [];
    do {
      let p = this.next().u;
      while (this.tok.k === 'id' && !this.isW('ON')) p += ` ${this.next().u}`;
      if (this.isOp('(')) this.columnNames();
      privileges.push(p);
    } while (this.acceptOp(','));
    this.expectW('ON');
    let kind = 'TABLE';
    if (['TABLE', 'SEQUENCE', 'PROCEDURE', 'SCHEMA', 'FUNCTION'].includes(this.tok.u)) kind = this.next().u;
    if (this.acceptW('SPECIFIC')) this.next();
    const names = [];
    do names.push(this.name()); while (this.acceptOp(','));
    this.acceptW('TO') ?? this.expectW('FROM');
    do { this.acceptW('USER') ?? this.acceptW('GROUP'); this.ident('an authorization name'); } while (this.acceptOp(','));
    this.acceptW('WITH', 'GRANT', 'OPTION');
    return { t: 'grant', privileges, kind, names, pos };
  }

  // ---------------------------------------------------------------- SQL PL

  plStatement() {
    const t = this.tok;
    let label = null;
    if (t.k === 'id' && this.peek().k === 'op' && this.peek().v === ':') { label = this.next(); this.next(); }
    if (this.acceptW('BEGIN')) {
      this.acceptW('NOT', 'ATOMIC') ?? this.acceptW('ATOMIC');
      const b = { t: 'compound', decls: [], stmts: [], pos: t };
      while (!this.isW('END')) {
        if (this.tok.k === 'eof') this.fail('BEGIN has no END', t);
        if (this.isW('DECLARE')) {
          const d = this.plDeclare();
          if (b.stmts.length) this.fail('DECLARE must come before the statements of the block', d.pos);
          b.decls.push(d);
        } else b.stmts.push(this.plStatement());
        this.expectOp(';', 'after the statement in the block');
      }
      this.next();
      if (this.tok.k === 'id' && !this.isOp(';')) { const e = this.next(); if (!label || e.u !== label.u) this.fail(`END ${e.v} does not match a label`, e); }
      return b;
    }
    if (this.acceptW('IF')) {
      const s = { t: 'plif', branches: [], pos: t };
      const cond = this.expr();
      this.expectW('THEN');
      s.branches.push({ cond, body: this.plList(['ELSEIF', 'ELSE', 'END']) });
      while (this.acceptW('ELSEIF')) { const c = this.expr(); this.expectW('THEN'); s.branches.push({ cond: c, body: this.plList(['ELSEIF', 'ELSE', 'END']) }); }
      if (this.acceptW('ELSE')) s.otherwise = this.plList(['END']);
      this.expectW('END', 'IF');
      return s;
    }
    if (this.acceptW('WHILE')) { const cond = this.expr(); this.expectW('DO'); const body = this.plList(['END']); this.expectW('END', 'WHILE'); this.optionalLabel(label); return { t: 'plwhile', cond, body, pos: t }; }
    if (this.isW('FOR') && this.peek().k === 'id') {
      this.next();
      const v = this.ident();
      this.expectW('AS');
      if (this.tok.k === 'id' && this.isW(this.tok.u, 'CURSOR')) { this.next(); this.next(); this.expectW('FOR'); }
      const q = this.query();
      this.expectW('DO');
      const body = this.plList(['END']);
      this.expectW('END', 'FOR');
      this.optionalLabel(label);
      return { t: 'plfor', name: v, q, body, pos: t };
    }
    if (this.acceptW('RETURN')) return { t: 'plreturn', e: this.isOp(';') || this.tok.k === 'eof' ? null : this.expr(), pos: t };
    if (this.acceptW('LEAVE') || this.acceptW('ITERATE')) { this.ident('a label'); return { t: 'plleave', pos: t }; }
    if (this.acceptW('RESIGNAL')) return { t: 'plresignal', pos: t };
    return this.statement();
  }

  optionalLabel(label) { if (this.tok.k === 'id' && label && this.tok.u === label.u) this.next(); }

  plList(ends) {
    const out = [];
    while (!(this.tok.k === 'id' && ends.includes(this.tok.u))) {
      if (this.tok.k === 'eof') this.fail(`Block has no ${ends[ends.length - 1]}`);
      out.push(this.plStatement());
      this.expectOp(';', 'after the statement');
    }
    return out;
  }

  plDeclare() {
    const pos = this.next();
    if (this.acceptW('EXIT', 'HANDLER') || this.acceptW('CONTINUE', 'HANDLER') || this.acceptW('UNDO', 'HANDLER')) {
      this.expectW('FOR');
      do {
        if (this.acceptW('SQLSTATE')) { this.acceptW('VALUE'); this.next(); } else if (!(this.acceptW('NOT', 'FOUND') || this.acceptW('SQLEXCEPTION') || this.acceptW('SQLWARNING'))) this.ident('a condition');
      } while (this.acceptOp(','));
      return { t: 'handler', body: this.plStatement(), pos };
    }
    const names = [this.ident('a variable name')];
    if (this.isW('CURSOR') || this.isW('ASENSITIVE') || this.isW('INSENSITIVE') || this.isW('SCROLL')) { this.i -= 2; return this.declareCursor(); }
    if (this.acceptW('CONDITION')) { this.expectW('FOR'); this.acceptW('SQLSTATE'); this.next(); return { t: 'condition', name: names[0], pos }; }
    while (this.acceptOp(',')) names.push(this.ident('a variable name'));
    const type = this.type();
    if (this.acceptW('NOT', 'NULL')) { /* attribute */ }
    const def = this.acceptW('DEFAULT') ? this.expr() : null;
    return { t: 'variable', names, type, def, pos };
  }

  // ---------------------------------------------------------------- expressions

  expr() { return this.orExpr(); }

  orExpr() { let l = this.andExpr(); while (this.isW('OR')) { const p = this.next(); l = { t: 'bin', op: 'OR', l, r: this.andExpr(), pos: p }; } return l; }

  andExpr() { let l = this.notExpr(); while (this.isW('AND')) { const p = this.next(); l = { t: 'bin', op: 'AND', l, r: this.notExpr(), pos: p }; } return l; }

  notExpr() { if (this.isW('NOT')) { const p = this.next(); return { t: 'not', e: this.notExpr(), pos: p }; } return this.predicate(); }

  predicate() {
    if (this.isW('EXISTS') && this.peek().v === '(') { const p = this.next(); this.expectOp('('); const q = this.query(); this.expectOp(')'); return { t: 'exists', q, pos: p }; }
    let l = this.add();
    for (;;) {
      const p = this.tok;
      if (p.k === 'op' && ['=', '<>', '<', '>', '<=', '>=', '!='].includes(p.v)) {
        this.next();
        const quantifier = this.acceptW('ANY') ?? this.acceptW('ALL') ?? this.acceptW('SOME');
        if (quantifier) { this.expectOp('('); const q = this.query(); this.expectOp(')'); l = { t: 'bin', op: p.v, l, r: { t: 'subq', q, pos: p }, quantifier: quantifier.u, pos: p }; } else l = { t: 'bin', op: p.v, l, r: this.add(), pos: p };
        continue;
      }
      if (this.isW('FORMAT') && (this.peek().u === 'JSON' || this.peek().u === 'BSON') && this.peek(2).u === 'IS') { this.next(); this.next(); }
      if (this.acceptW('IS')) {
        const not = !!this.acceptW('NOT');
        if (this.acceptW('NULL')) { l = { t: 'isnull', e: l, not, pos: p, value: 'NULL' }; continue; }
        const truth = this.acceptW('TRUE') ?? this.acceptW('FALSE') ?? this.acceptW('UNKNOWN');
        if (truth) { l = { t: 'isnull', e: l, not, pos: p, value: truth.u }; continue; }
        if (this.acceptW('DISTINCT', 'FROM')) { l = { t: 'bin', op: 'DISTINCT', l, r: this.add(), not, pos: p }; continue; }
        if (this.acceptW('JSON')) {
          const what = (this.acceptW('OBJECT') ?? this.acceptW('ARRAY') ?? this.acceptW('VALUE') ?? this.acceptW('SCALAR'))?.u ?? null;
          const unique = !!this.acceptW('WITH', 'UNIQUE', 'KEYS');
          if (!unique) this.acceptW('WITHOUT', 'UNIQUE', 'KEYS');
          l = { t: 'isnull', e: l, not, pos: p, value: 'JSON', json: { what, unique } };
          continue;
        }
        this.fail(`Expected NULL after IS, found ${this.show()}`);
      }
      const save = this.i;
      const not = !!this.acceptW('NOT');
      if (this.acceptW('BETWEEN')) { const lo = this.add(); this.expectW('AND'); const hi = this.add(); l = { t: 'between', e: l, lo, hi, not, pos: p }; continue; }
      if (this.acceptW('LIKE')) { const r = this.add(); const escape = this.acceptW('ESCAPE') ? this.primary() : null; l = { t: 'bin', op: 'LIKE', l, r, not, escape, pos: p }; continue; }
      if (this.acceptW('IN')) {
        if (this.isSubquery()) { this.next(); const q = this.query(); this.expectOp(')'); l = { t: 'inq', e: l, q, not, pos: p }; } else if (this.acceptOp('(')) { const list = this.exprList(); this.expectOp(')'); l = { t: 'in', e: l, list, not, pos: p }; } else l = { t: 'in', e: l, list: [this.primary()], not, bare: true, pos: p };
        continue;
      }
      if (not) this.i = save;
      return l;
    }
  }

  add() {
    let l = this.mul();
    for (;;) {
      const p = this.tok;
      if (this.isOp('+') || this.isOp('-') || this.isOp('||') || this.isW('CONCAT')) { this.next(); l = { t: 'bin', op: p.u, l, r: this.mul(), pos: p }; continue; }
      return l;
    }
  }

  mul() {
    let l = this.unary();
    while (this.isOp('*') || this.isOp('/') || this.isOp('**')) { const p = this.next(); l = { t: 'bin', op: p.v, l, r: this.unary(), pos: p }; }
    return l;
  }

  unary() {
    if (this.isOp('-') || this.isOp('+')) { const p = this.next(); return { t: 'neg', op: p.v, e: this.unary(), pos: p }; }
    let e = this.primary();
    if (this.tok.k === 'id' && UNITS.has(this.tok.u) && !(this.peek().v === '(')) { const p = this.next(); e = { t: 'duration', e, unit: p.u, pos: p }; }
    return e;
  }

  primary() {
    const t = this.tok;
    if (t.k === 'num') { this.next(); const dec = /\.(\d*)/.exec(t.v); return { t: 'lit', type: dec ? { b: 'DECIMAL', len: t.v.replace(/\D/g, '').length, scale: dec[1].length } : { b: Number(t.v) > 2147483647 ? 'BIGINT' : 'INTEGER' }, v: t.v, pos: t }; }
    if (t.k === 'str') { this.next(); return { t: 'lit', type: { b: 'VARCHAR', len: t.v.length }, v: t.v, pos: t }; }
    if (t.k === 'host') return this.host();
    if (this.isOp('?')) { this.next(); return { t: 'param', pos: t }; }
    if (this.isOp('(')) {
      if (this.isSubquery()) { this.next(); const q = this.query(); this.expectOp(')'); return { t: 'subq', q, pos: t }; }
      this.next();
      const e = this.expr();
      if (this.acceptOp(',')) { const list = [e, ...this.exprList()]; this.expectOp(')'); return { t: 'row', list, pos: t }; }
      this.expectOp(')', 'to close the parenthesis');
      return { t: 'paren', e, pos: t };
    }
    if (t.k !== 'id' && t.k !== 'qid') this.fail(`Expected an expression, found ${this.show()}`);
    if (t.k === 'id') {
      if (t.u === 'NULL') { this.next(); return { t: 'null', pos: t }; }
      if (t.u === 'DEFAULT') { this.next(); return { t: 'default', pos: t }; }
      if ((t.u === 'TRUE' || t.u === 'FALSE') && this.peek().v !== '.') { this.next(); return { t: 'lit', type: { b: 'BOOLEAN' }, v: t.u, pos: t }; }
      if (t.u === 'CASE') return this.caseExpr();
      if (t.u === 'CAST' && this.peek().v === '(') { this.next(); this.next(); const e = this.expr(); this.expectW('AS'); const type = this.type(); this.expectOp(')', 'to close CAST'); return { t: 'cast', e, type, pos: t }; }
      if (REGISTER.test(t.u) && this.peek().v !== '(') { this.next(); return { t: 'register', name: t.u, pos: t }; }
      if (t.u === 'CURRENT' && ['DATE', 'TIME', 'TIMESTAMP', 'USER', 'SCHEMA', 'SERVER', 'TIMEZONE'].includes(this.peek().u)) { this.next(); const n = this.next(); return { t: 'register', name: `CURRENT_${n.u}`, pos: t }; }
      if ((t.u === 'NEXT' || t.u === 'PREVIOUS') && this.peek().u === 'VALUE') { this.next(); this.next(); this.expectW('FOR'); return { t: 'seqval', name: this.name('a sequence name'), pos: t }; }
      if (this.isW('ROW', 'CHANGE')) { this.next(); this.next(); this.next(); this.expectW('FOR'); this.ident(); return { t: 'register', name: 'ROW_CHANGE', pos: t }; }
      if (this.isW('INTERVAL')) this.fail('Db2 for i has no INTERVAL literal; use a labeled duration such as 5 DAYS');
      if (CLAUSE.has(t.u) && this.peek().v !== '.' && !(this.peek().v === '(' && ['LEFT', 'RIGHT'].includes(t.u))) this.fail(`Expected an expression, found ${this.show()}`);
      if (this.peek().v === '(' && this.peek().k === 'op') return this.functionCall();
    }
    this.next();
    const parts = [t];
    while (this.isOp('.') && (this.peek().k === 'id' || this.peek().k === 'qid')) { this.next(); parts.push(this.next()); if (this.isOp('(')) return this.functionCall(parts); }
    return { t: 'col', parts, pos: t };
  }

  functionCall(parts = null) {
    const n = parts ? parts[parts.length - 1] : this.next();
    this.expectOp('(');
    const f = { t: 'fn', name: n.u, schema: parts ? parts[0].u : null, args: [], pos: n };
    if (n.u === 'COUNT' && this.isOp('*')) { this.next(); f.star = true; this.expectOp(')'); } else if (['JSON_OBJECT', 'JSON_OBJECTAGG'].includes(n.u)) this.jsonObject(f);
    else if (['JSON_ARRAY', 'JSON_ARRAYAGG', 'JSON_VALUE', 'JSON_QUERY', 'JSON_EXISTS'].includes(n.u)) this.jsonFunction(f);
    else if (n.u === 'TRIM' || n.u === 'STRIP') {
      f.trim = (this.acceptW('BOTH') ?? this.acceptW('LEADING') ?? this.acceptW('TRAILING') ?? this.acceptW('B') ?? this.acceptW('L') ?? this.acceptW('T'))?.u ?? null;
      if (f.trim) { if (!this.isW('FROM')) f.args.push(this.expr()); this.expectW('FROM'); }
      f.args.push(this.expr());
      if (this.acceptW('FROM')) { f.from = true; f.args.push(this.expr()); }
      while (this.acceptOp(',')) { if (['B', 'L', 'T', 'BOTH', 'LEADING', 'TRAILING'].includes(this.tok.u)) f.strip = this.next().u; else f.args.push(this.expr()); }
      this.expectOp(')');
    } else if (n.u === 'EXTRACT') { f.field = this.next().u; this.expectW('FROM'); f.args.push(this.expr()); this.expectOp(')'); } else if (n.u === 'POSITION' || n.u === 'SUBSTRING') {
      f.args.push(this.add());
      for (;;) { const by = this.acceptOp(',') ?? this.acceptW('IN') ?? this.acceptW('FROM') ?? this.acceptW('FOR'); if (!by) break; (f.by ??= []).push(by.u); f.args.push(this.add()); }
      if (this.acceptW('USING')) f.using = this.next().u;
      this.expectOp(')');
    } else {
      f.distinct = !!this.acceptW('DISTINCT');
      if (!f.distinct) this.acceptW('ALL');
      f.args = this.fnArgs(f);
      f.count = f.args.length;
    }
    if (this.acceptW('WITHIN', 'GROUP')) { this.expectOp('('); this.expectW('ORDER', 'BY'); f.within = []; do { const e = this.expr(); f.args.push(e); f.within.push({ e, ...this.direction() }); } while (this.acceptOp(',')); this.expectOp(')'); }
    if (this.acceptW('OVER')) {
      f.over = true;
      f.window = { partition: [], order: [], frame: '' };
      this.expectOp('(');
      if (this.acceptW('PARTITION', 'BY')) { f.window.partition = this.exprList(); f.args.push(...f.window.partition); }
      if (this.acceptW('ORDER', 'BY')) do { const e = this.expr(); f.args.push(e); f.window.order.push({ e, ...this.direction() }); } while (this.acceptOp(','));
      if (this.isW('ROWS') || this.isW('RANGE')) {
        while (!this.isOp(')')) { if (this.tok.k === 'eof') this.fail('OVER is not closed'); f.window.frame += ` ${this.next().v}`; }
      }
      this.expectOp(')', 'to close OVER');
    }
    return f;
  }

  fnArgs(f = null) {
    const out = [];
    if (this.acceptOp(')')) return out;
    do {
      if (this.tok.k === 'id' && this.peek().k === 'op' && this.peek().v === '=>') { if (f) (f.named ??= []).push(this.tok.u); this.next(); this.next(); }
      if (this.isW('SELECT') || this.isW('WITH')) out.push({ t: 'subq', q: this.query(), pos: this.tok }); else out.push(this.expr());
    } while (this.acceptOp(','));
    this.expectOp(')', 'after the function arguments');
    return out;
  }

  jsonObject(f) {
    if (!this.isOp(')')) {
      do {
        const keyed = this.acceptW('KEY');
        const key = this.add();
        f.args.push(key);
        const colon = !(keyed || this.isW('VALUE'));
        if (colon) this.expectOp(':', 'between a JSON key and its value'); else this.expectW('VALUE');
        const value = this.expr();
        f.args.push(value);
        const format = this.acceptW('FORMAT', 'JSON') ? 'JSON' : this.acceptW('FORMAT', 'BSON') ? 'BSON' : null;
        (f.members ??= []).push({ key, value, colon, format });
      } while (this.acceptOp(','));
    }
    this.jsonTail(f);
  }

  jsonFunction(f) {
    if (!this.isOp(')')) {
      do {
        if (this.isW('SELECT') || this.isW('WITH')) f.args.push({ t: 'subq', q: this.query(), pos: this.tok }); else f.args.push(this.expr());
        (f.elements ??= []).push({ e: f.args[f.args.length - 1], json: !!this.acceptW('FORMAT', 'JSON') });
        if (this.acceptW('ORDER', 'BY')) do { const e = this.expr(); f.args.push(e); (f.within ??= []).push({ e, ...this.direction() }); } while (this.acceptOp(','));
      } while (this.acceptOp(','));
    }
    this.jsonTail(f);
  }

  jsonTail(f) {
    f.on = {};
    f.options = [];
    const words = [['NULL', 'ON', 'NULL'], ['ABSENT', 'ON', 'NULL'], ['WITH', 'UNIQUE', 'KEYS'], ['WITHOUT', 'UNIQUE', 'KEYS'], ['WITH', 'WRAPPER'], ['WITHOUT', 'WRAPPER'], ['OMIT', 'QUOTES']];
    for (;;) {
      const option = words.find((w) => this.acceptW(...w));
      if (option) { f.options.push(option.join(' ')); continue; }
      if (this.acceptW('RETURNING')) { f.returning = this.type(); f.returningJson = !!this.acceptW('FORMAT', 'JSON'); continue; }
      const before = this.i;
      Object.assign(f.on, this.jsonOnClause());
      if (this.i === before) break;
    }
    this.expectOp(')', 'to close the JSON function');
  }

  caseExpr() {
    const pos = this.next();
    const c = { t: 'case', subject: null, whens: [], otherwise: null, pos };
    if (!this.isW('WHEN')) c.subject = this.expr();
    while (this.acceptW('WHEN')) { const cond = this.expr(); this.expectW('THEN'); c.whens.push({ cond, e: this.expr() }); }
    if (!c.whens.length) this.fail('CASE has no WHEN');
    if (this.acceptW('ELSE')) c.otherwise = this.expr();
    this.expectW('END');
    this.acceptW('CASE');
    return c;
  }
}
