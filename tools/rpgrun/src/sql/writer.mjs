import { NotInterpreted } from '../memory.mjs';

/**
 * Writes a parsed Db2 for i statement back as text. The subclass for PostgreSQL overrides only what
 * differs, and faithful.mjs compares the plain output with the source, so a clause that the parser
 * did not keep cannot get lost in a translation.
 */
export class Writer {
  fail(message, pos) { throw new NotInterpreted(message, pos); }

  list(items, f) { return items.map(f).join(', '); }
  names(cols) { return `(${this.list(cols, (c) => this.id(c))})`; }
  id(t) { return t.k === 'qid' ? `"${t.v}"` : t.v; }
  string(v) { return `'${v.replaceAll("'", "''")}'`; }
  object(n) { return n.schema ? `${n.schema}.${n.name}` : n.name; }
  table(n) { return this.object(n); }

  // ---------------------------------------------------------------- statements

  statement(s) {
    switch (s.t) {
      case 'query': case 'selectInto': return this.query(s.q);
      case 'valuesInto': return `values ${this.rows(s.rows)} into ${this.targets(s.into)}`;
      case 'insert': return this.insert(s);
      case 'update': return `update ${this.table(s.table)}${this.alias(s.alias)} set ${this.sets(s.sets, s)}${this.searched(s)}`;
      case 'delete': return `delete from ${this.table(s.table)}${this.alias(s.alias)}${this.searched(s)}`;
      case 'merge': return this.merge(s);
      case 'declareCursor': return this.cursor(s);
      case 'open': return `open ${s.cursor}${s.using.length ? ` using ${this.list(s.using, (e) => this.expr(e))}` : ''}`;
      case 'close': return `close ${s.cursor}`;
      case 'fetch': return `fetch ${s.direction} from ${s.cursor}${s.rows ? ` for ${this.expr(s.rows)} rows` : ''} into ${this.targets(s.into)}`;
      case 'commit': return `commit${s.hold ? ' hold' : ''}`;
      case 'rollback': return `rollback${s.savepoint ? ` to savepoint ${s.savepoint}` : ''}${s.hold ? ' hold' : ''}`;
      case 'set': return `set ${this.list(s.assigns, (a) => this.assignment(a))}`;
      case 'setOption': return `set option ${this.list(s.options, (o) => `${o.name} = ${o.value}`)}`;
      case 'getDiagnostics': return `get diagnostics ${s.condition ? `condition ${this.expr(s.condition)} ` : ''}${this.list(s.items, (i) => `${this.targets([i.to])} = ${i.item}`)}`;
      case 'table': return this.createTable(s);
      case 'view': return this.createView(s);
      case 'index': return this.createIndex(s);
      case 'sequence': return `create ${s.replace ? 'or replace ' : ''}sequence ${this.object(s.name)}${this.systemName(s)}${this.sequenceOptions(s.options)}`;
      case 'alterSequence': return `alter sequence ${this.object(s.name)}${s.restart === undefined ? this.sequenceOptions(s.options) : ` restart with ${s.restart}`}`;
      case 'alter': return this.alter(s);
      case 'trigger': return this.createTrigger(s);
      default: return this.fail(`SQL statement ${s.t} is outside the interpreted subset`, s.pos);
    }
  }

  targets(list) { return this.list(list, (h) => (h.t === 'host' ? this.host(h) : `${h.qual ? `${h.qual}.` : ''}${h.name}`)); }
  alias(a) { return a ? ` ${this.id(a)}` : ''; }
  assignment(a) {
    const to = a.to.length > 1 ? `(${this.targets(a.to)})` : this.targets(a.to);
    if (a.q) return `${to} = (${this.query(a.q)})`;
    return `${to} = ${a.to.length > 1 ? `(${this.list(a.list, (e) => this.expr(e))})` : this.expr(a.list[0])}`;
  }

  tail(s) {
    if (s.concurrent) this.fail(`Concurrent access ${s.concurrent} of a data change is outside the interpreted subset`, s.pos);
    return s.isolation ? ` with ${s.isolation}` : '';
  }

  searched(s) {
    const where = s.cursor ? ` where current of ${this.id(s.cursor)}` : s.where ? ` where ${this.condition(s.where)}` : '';
    return where + this.tail(s);
  }

  rows(rows, table = null, cols = null) {
    return this.list(rows, (r) => (r.length === 1 && !table ? this.expr(r[0]) : `(${r.map((e, i) => this.value(e, table, cols?.[i])).join(', ')})`));
  }

  insert(s) {
    if (s.blocked) this.fail('A blocked INSERT is outside the interpreted subset', s.pos);
    const into = `insert into ${this.table(s.table)}${s.cols ? ` ${this.names(s.cols)}` : ''}${s.overriding ? ` overriding ${s.overriding} value` : ''}`;
    return `${into} ${s.q ? this.query(s.q) : `values ${this.rows(s.rows, s.table, s.cols)}`}${this.tail(s)}`;
  }

  /** A value that is stored in a column. @param {any} table @param {any} col name token of the column */
  value(e) { return this.expr(e); }

  sets(sets, s) {
    return this.list(sets, (x) => {
      const cols = x.cols.map((c) => (c.qual ? `${this.id(c.qual)}.${this.id(c)}` : this.id(c)));
      if (cols.length === 1 && x.list) return `${cols[0]} = ${this.value(x.list[0], s.table, x.cols[0])}`;
      return `(${cols.join(', ')}) = (${x.q ? this.query(x.q) : x.list.map((e, i) => this.value(e, s.table, x.cols[i])).join(', ')})`;
    });
  }

  merge(s) {
    if (s.ignore || s.continue) this.fail('ELSE IGNORE and NOT ATOMIC of MERGE are outside the interpreted subset', s.pos);
    const whens = s.whens.map((w) => {
      const head = `when ${w.kind === 'insert' ? 'not ' : ''}matched${w.cond ? ` and ${this.condition(w.cond)}` : ''} then `;
      if (w.kind === 'update') return `${head}update set ${this.sets(w.sets, s)}`;
      if (w.kind === 'delete') return `${head}delete`;
      if (w.kind === 'insert') return `${head}insert ${w.cols ? `${this.names(w.cols)} ` : ''}values ${this.rows(w.rows, s.table, w.cols)}`;
      return this.fail('SIGNAL in MERGE is outside the interpreted subset', s.pos);
    });
    return `merge into ${this.table(s.table)}${this.alias(s.alias)} using ${this.relation(s.source)} on ${this.condition(s.on)} ${whens.join(' ')}${this.tail(s)}`;
  }

  cursor(s) {
    if (!s.q) this.fail('Prepared statements are outside the interpreted subset', s.pos);
    const o = s.opts;
    return `declare ${s.name}${o.sensitivity ? ` ${o.sensitivity}` : ''}${o.dynamic ? ' dynamic' : ''}${o.scroll ? ' scroll' : ''} cursor${o.hold ? ' with hold' : ''} for ${this.query(s.q)}`;
  }

  // ---------------------------------------------------------------- queries

  query(q) {
    const w = (q.ctes ?? []).length ? `with ${this.list(q.ctes, (c) => `${c.name}${c.cols ? ` ${this.names(c.cols)}` : ''} as (${this.query(c.q)})`)} ` : '';
    return w + this.body(q) + this.queryTail(q);
  }

  body(q) {
    if (q.t === 'union') return `${this.term(q.l)} ${q.op}${q.all ? ' all' : ''} ${this.term(q.r)}`;
    if (q.t === 'values') return `values ${this.rows(q.rows)}`;
    return this.select(q);
  }

  term(q) { return q.parens ? '('.repeat(q.parens) + this.query(q) + ')'.repeat(q.parens) : this.body(q); }

  select(q) {
    const items = this.list(q.items, (it) => (it.star ? `${it.qual ? `${this.id(it.qual)}.` : ''}*` : `${this.expr(it.e)}${it.alias ? ` as ${this.id(it.alias)}` : ''}`));
    let out = `select ${q.distinct ? 'distinct ' : ''}${items}${this.into(q)}`;
    out += this.from(q.from);
    if (q.where) out += ` where ${this.condition(q.where)}`;
    if (q.groupBy) out += ` group by ${this.list(q.groupBy, (e) => this.expr(e))}`;
    if (q.having) out += ` having ${this.condition(q.having)}`;
    return out;
  }

  into(q) { return q.into ? ` into ${this.targets(q.into)}` : ''; }
  from(list) { return ` from ${this.list(list, (f) => this.relation(f))}`; }

  relation(f, nested = false) {
    if (f.t === 'join') {
      const text = `${this.relation(f.l)} ${f.kind} join ${this.relation(f.r, true)}${f.on ? ` on ${this.condition(f.on)}` : ''}`;
      return nested ? `(${text})` : text;
    }
    const as = `${this.alias(f.alias)}${f.colNames ? ` ${this.names(f.colNames)}` : ''}`;
    if (f.t === 'table') return this.table(f.name) + as;
    if (f.t === 'derived') return `${f.lateral ? 'lateral ' : ''}(${this.query(f.q)})${as}`;
    if (f.t === 'jsontable') return this.jsonTable(f) + as;
    return this.fail(`Table reference ${f.t} is outside the interpreted subset`, f.pos);
  }

  onClause(on) {
    return ['EMPTY', 'ERROR'].filter((k) => on[k] !== undefined).map((k) => ` ${typeof on[k] === 'string' ? on[k] : `default ${this.expr(on[k])}`} on ${k}`).join('');
  }

  jsonTable(f) {
    if (f.cols.nested) this.fail('NESTED PATH is outside the interpreted subset', f.pos);
    const cols = this.list(f.cols, (c) => (c.ordinality ? `${c.name} for ordinality` : `${c.name} ${this.type(c.type)}${c.json ? ' format json' : ''}${c.path === null ? '' : ` path ${this.string(c.path)}`}${this.onClause(c.on)}`));
    return `json_table(${this.expr(f.doc)}, ${this.string(f.path)} columns (${cols})${this.onClause(f.on)})`;
  }

  direction(d) { return `${d.desc ? ' desc' : ''}${d.nulls ? ` nulls ${d.nulls}` : ''}`; }

  queryTail(q) {
    let out = '';
    if (q.orderBy) out += ` order by ${this.list(q.orderBy, (e) => this.expr(e) + this.direction(q.order[q.orderBy.indexOf(e)]))}`;
    if (q.offset) out += ` offset ${this.expr(q.offset)} rows`;
    if (q.fetch) out += q.limit ? ` limit ${this.expr(q.fetch)}` : ` fetch first ${this.expr(q.fetch)} rows only`;
    return out + this.access(q);
  }

  /** Locking and access clauses. */
  access(q) {
    let out = '';
    if (q.forUpdate) out += ` for update${q.updateCols ? ` of ${this.list(q.updateCols, (c) => this.id(c))}` : ''}`;
    if (q.readOnly) out += ' for read only';
    if (q.optimize) out += ` optimize for ${this.expr(q.optimize)} rows`;
    if (q.isolation) out += ` with ${q.isolation}${q.keepLocks ? ' keep locks' : ''}${q.exclusive ? ' use and keep exclusive locks' : ''}`;
    if (q.concurrent) out += { SKIP: ' skip locked data', CURRENTLY: ' use currently committed', WAIT: ' wait for outcome' }[q.concurrent];
    return out;
  }

  // ---------------------------------------------------------------- expressions

  condition(e) { return this.expr(e); }

  host(h) { return `:${h.name}${h.ind ? `:${h.ind.v}` : ''}`; }

  expr(e) {
    switch (e.t) {
      case 'lit': return e.type.b === 'VARCHAR' ? this.string(e.v) : e.v;
      case 'null': return 'null';
      case 'default': return 'default';
      case 'host': return this.host(e);
      case 'var': return e.name;
      case 'col': return this.column(e);
      case 'paren': return `(${this.expr(e.e)})`;
      case 'row': return `(${this.list(e.list, (x) => this.expr(x))})`;
      case 'neg': return `${e.op} ${this.expr(e.e)}`;
      case 'not': return `not ${this.condition(e.e)}`;
      case 'isnull': return this.isPredicate(e);
      case 'exists': return `exists (${this.query(e.q)})`;
      case 'subq': return `(${this.query(e.q)})`;
      case 'between': return `${this.operand(e.e)}${e.not ? ' not' : ''} between ${this.operand(e.lo)} and ${this.operand(e.hi)}`;
      case 'in': return `${this.operand(e.e)}${e.not ? ' not' : ''} in ${e.bare ? this.operand(e.list[0]) : `(${this.list(e.list, (x) => this.operand(x))})`}`;
      case 'inq': return `${this.operand(e.e)}${e.not ? ' not' : ''} in (${this.query(e.q)})`;
      case 'case': return `case${e.subject ? ` ${this.operand(e.subject)}` : ''}${e.whens.map((w) => ` when ${e.subject ? this.operand(w.cond) : this.condition(w.cond)} then ${this.expr(w.e)}`).join('')}${e.otherwise ? ` else ${this.expr(e.otherwise)}` : ''} end`;
      case 'cast': return this.cast(e);
      case 'register': return this.register(e);
      case 'seqval': return `next value for ${this.object(e.name)}`;
      case 'duration': return `${this.expr(e.e)} ${e.unit}`;
      case 'fn': return this.call(e);
      case 'bin': return this.binary(e);
      default: return this.fail(`SQL expression ${e.t} is outside the interpreted subset`, e.pos);
    }
  }

  /** An operand of a comparison. */
  operand(e) { return this.expr(e); }

  column(e) { return e.parts.map((p) => this.id(p)).join('.'); }
  cast(e) { return `cast(${this.expr(e.e)} as ${this.type(e.type)})`; }
  register(e) { return e.name.replace('CURRENT_', 'current '); }

  isPredicate(e) {
    const json = e.json ? `JSON${e.json.what ? ` ${e.json.what}` : ''}${e.json.unique ? ' with unique keys' : ''}` : e.value;
    return `${this.expr(e.e)} is${e.not ? ' not' : ''} ${json}`;
  }

  binary(e) {
    if (e.op === 'AND' || e.op === 'OR') return `${this.condition(e.l)} ${e.op} ${this.condition(e.r)}`;
    if (e.op === 'DISTINCT') return `${this.operand(e.l)} is${e.not ? ' not' : ''} distinct from ${this.operand(e.r)}`;
    if (e.op === 'LIKE') return `${this.expr(e.l)}${e.not ? ' not' : ''} like ${this.expr(e.r)}${e.escape ? ` escape ${this.expr(e.escape)}` : ''}`;
    if (['=', '<>', '!=', '<', '>', '<=', '>='].includes(e.op)) return `${this.operand(e.l)} ${e.op} ${e.quantifier ? `${e.quantifier} ` : ''}${this.operand(e.r)}`;
    return `${this.expr(e.l)} ${e.op} ${this.expr(e.r)}`;
  }

  call(f) {
    const args = f.args.slice(0, f.count ?? f.args.length);
    const order = (list) => ` order by ${this.list(list, (o) => this.expr(o.e) + this.direction(o))}`;
    let inner;
    if (f.star) inner = '*';
    else if (f.members) inner = this.list(f.members, (m) => `${m.colon ? '' : 'key '}${this.expr(m.key)} ${m.colon ? ':' : 'value'} ${this.expr(m.value)}${m.format ? ` format ${m.format}` : ''}`) + this.jsonTail(f);
    else if (f.elements) inner = this.list(f.elements, (x) => this.expr(x.e) + (x.json ? ' format json' : '')) + (f.within ? order(f.within) : '') + this.jsonTail(f);
    else if (f.options) inner = this.jsonTail(f);
    else if (f.name === 'EXTRACT') inner = `${f.field} from ${this.expr(f.args[0])}`;
    else if (f.trim || f.from || f.strip) this.fail(`This form of ${f.name} is outside the interpreted subset`, f.pos);
    else if (f.by) { if (f.by.some((b) => b !== ',') || f.using) this.fail(`This form of ${f.name} is outside the interpreted subset`, f.pos); inner = this.list(args, (a) => this.expr(a)); } else if (f.named) this.fail('Named arguments are outside the interpreted subset', f.pos);
    else inner = `${f.distinct ? 'distinct ' : ''}${this.list(args, (a) => this.expr(a))}${f.format ? `, ${f.format}` : ''}`;
    let out = `${f.schema ? `${f.schema}.` : ''}${f.name}(${inner})`;
    if (f.within && !f.elements) out += ` within group (${order(f.within).trim()})`;
    if (f.window) out += ` over (${[f.window.partition.length ? `partition by ${this.list(f.window.partition, (e) => this.expr(e))}` : '', f.window.order.length ? order(f.window.order) : '', f.window.frame].join(' ')})`;
    return out;
  }

  jsonTail(f) { return `${f.options.map((o) => ` ${o}`).join('')}${f.returning ? ` returning ${this.type(f.returning)}${f.returningJson ? ' format json' : ''}` : ''}${this.onClause(f.on)}`; }

  type(t) { return `${t.b}${t.len === undefined || t.implied ? '' : `(${t.len}${['DECIMAL', 'NUMERIC'].includes(t.b) ? `, ${t.scale}` : ''})`}${t.ccsid ? ` ccsid ${t.ccsid}` : ''}`; }

  // ---------------------------------------------------------------- definitions

  systemName(s) { return s.system ? ` for system name ${this.id(s.system)}` : ''; }
  forColumn(c) { return c.system ? ` for column ${this.id(c.system)}` : ''; }
  sequenceOptions(list) { return list.map((o) => ` ${o.words}${o.type ? ` ${this.type(o.type)}` : ''}${o.value === undefined ? '' : ` ${o.value}`}`).join(''); }

  columnDefinition(c) {
    let out = `${this.id(c.pos)}${this.forColumn(c)} ${this.type(c.type)}`;
    if (!c.nullable) out += ' not null';
    if (c.hasDefault) out += ` default${c.default ? ` ${this.expr(c.default)}` : ''}`;
    if (c.generated) out += c.identity ? ` generated ${c.generated === 'ALWAYS' ? 'always' : 'by default'} as identity${c.sequence ? ` (${this.sequenceOptions(c.sequence)})` : ''}` : this.fail('This generated column is outside the interpreted subset', c.pos);
    return out + c.constraints.map((k) => ` ${this.constraint(k, true)}`).join('');
  }

  constraint(c, inline = false) {
    const name = c.name ? `constraint ${this.object(c.name)} ` : '';
    const cols = inline ? '' : ` ${c.cols ? this.names(c.cols) : ''}`;
    if (c.kind === 'primary') return `${name}primary key${cols}`;
    if (c.kind === 'unique') return `${name}unique${cols}`;
    if (c.kind === 'check') return `${name}check (${this.condition(c.e)})`;
    return `${name}${inline ? '' : `foreign key${cols} `}references ${this.table(c.table)}${c.refCols ? ` ${this.names(c.refCols)}` : ''}${(c.on ?? []).map((x) => ` on ${x}`).join('')}`;
  }

  tableExtras(s) { if (s.rcdfmt) this.fail('RCDFMT of a table is outside the interpreted subset', s.pos); return ''; }

  createTable(s) { return `create ${s.replace ? 'or replace ' : ''}table ${this.object(s.name)}${this.systemName(s)} (${this.list([...s.cols.map((c) => this.columnDefinition(c)), ...s.constraints.map((c) => this.constraint(c))], (x) => x)})${this.tableExtras(s)}`; }

  createView(s) {
    const cols = s.cols ? ` (${this.list(s.cols, (c) => `${this.id(c.pos)}${this.forColumn(c)}`)})` : '';
    return `create ${s.replace ? 'or replace ' : ''}view ${this.object(s.name)}${this.systemName(s)}${cols} as ${this.query(s.q)}`;
  }

  createIndex(s) {
    const key = (e) => { const o = s.keys.options[s.keys.indexOf(e)]; return `${this.key(e)}${this.keyName(o)}${this.direction(o)}`; };
    return `create ${s.unique ? 'unique ' : ''}index ${this.object(s.name)}${this.systemName(s)} on ${this.table(s.table)} (${this.list(s.keys, key)})${s.where ? ` where ${this.condition(s.where)}` : ''}`;
  }

  key(e) { return this.expr(e); }
  keyName(o) { return o.as ? ` as ${this.id(o.as)}` : ''; }

  alter(s) {
    return `alter table ${this.table(s.table)} ${s.actions.map((a) => {
      if (a.kind === 'constraint') return `add ${this.constraint(a.c)}`;
      if (a.kind === 'column') return `add column ${this.columnDefinition(a.c)}`;
      if (a.kind === 'dropConstraint') return `drop constraint ${this.object(a.name)}`;
      return `alter column ${this.id(a.col)} restart${a.value ? ` with ${a.value}` : ''}`;
    }).join(' ')}`;
  }

  createTrigger(s) {
    const events = s.events.map((e) => (e === 'UPDATE' && s.updateOf ? `update of ${this.list(s.updateOf, (c) => this.id(c))}` : e)).join(' or ');
    const refs = s.refs.length ? ` referencing ${s.refs.map((r) => `${r.kind}${r.table ? ' table' : ' row'} as ${r.name}`).join(' ')}` : '';
    if (s.options || s.when) this.fail('SET OPTION and WHEN of a trigger are outside the interpreted subset', s.pos);
    return `create ${s.replace ? 'or replace ' : ''}trigger ${this.object(s.name)} ${s.time} ${events} on ${this.table(s.table)}${refs}${s.each ? ` for each ${s.each}` : ''}${s.mode ? ` mode ${s.mode}` : ''} ${this.routine(s.body)}`;
  }

  /** One statement of SQL PL. */
  routine(b) {
    const list = (stmts) => stmts.map((x) => `${this.routine(x)};`).join(' ');
    switch (b.t) {
      case 'compound': return `begin ${b.decls.map((d) => `declare ${this.list(d.names ?? this.fail('This declaration is outside the interpreted subset', d.pos), (n) => n.v)} ${this.type(d.type)}${d.def ? ` default ${this.expr(d.def)}` : ''}; `).join('')}${list(b.stmts)} end`;
      case 'plif': return `${b.branches.map((x, i) => `${i ? 'elseif' : 'if'} ${this.condition(x.cond)} then ${list(x.body)}`).join(' ')}${b.otherwise ? ` else ${list(b.otherwise)}` : ''} end if`;
      case 'signal': return `signal sqlstate '${b.state}'${b.text ? ` set message_text = ${this.expr(b.text)}` : ''}`;
      case 'selectInto': return this.query(b.q);
      default: return this.fail(`${b.t} in SQL PL is outside the interpreted subset`, b.pos);
    }
  }
}
