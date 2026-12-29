import { sqlClass } from '../../../rpgcheck/src/sql/resolve.mjs';
import { Writer } from './writer.mjs';

/**
 * PostgreSQL forms of the Db2 for i statements in this project. Each method below is one documented difference;
 * everything else is written as it stands. A form that is not listed stops the run.
 */
const isChar = (t) => sqlClass(t) === 'char';
const isLob = (t) => t?.b === 'CLOB';
const isUtf8 = (t) => t?.ccsid === 1208;
const plain = (e) => (e.t === 'paren' ? plain(e.e) : e);
const constant = (e) => ['lit', 'null', 'default'].includes(plain(e).t);

const TYPES = { CHAR: 'bpchar', VARCHAR: 'bpchar', CLOB: 'text', DECIMAL: 'numeric', NUMERIC: 'numeric', INTEGER: 'integer', SMALLINT: 'smallint', BIGINT: 'bigint', DATE: 'date', TIMESTAMP: 'timestamp(6)' };
const UNITS = { YEAR: 'years', MONTH: 'months', DAY: 'days', HOUR: 'hours', MINUTE: 'mins', SECOND: 'secs' };

/** Functions written with other arguments or another name. Those in SAME take the same form in both. */
const WHOLE = new Set(['SMALLINT', 'INTEGER', 'BIGINT']);
const SAME = new Set(['COUNT', 'SUM', 'COALESCE', 'NULLIF', 'ABS', 'MOD']);
const FUNCTIONS = {
  // The empty string and an all-blank one are equal in both, so the arguments need no change.
  VALUE: (w, f) => `coalesce(${w.args(f)})`,
  IFNULL: (w, f) => `coalesce(${w.args(f)})`,
  UPPER: (w, f) => `upper(${w.raw(f.args[0])})::bpchar`,
  LOWER: (w, f) => `lower(${w.raw(f.args[0])})::bpchar`,
  LENGTH: (w, f) => (isUtf8(f.args[0].type) ? `octet_length(${w.raw(f.args[0])})` : `char_length(${w.raw(f.args[0])})`),
  RTRIM: (w, f) => (f.args.length === 1 ? `rtrim(${w.raw(f.args[0])}, ' ')::bpchar` : null),
  LTRIM: (w, f) => (f.args.length === 1 ? `ltrim(${w.raw(f.args[0])}, ' ')::bpchar` : null),
  // An integer without leading zeros and blanks. Other operands have rules of their own.
  // DECIMAL keeps its scale, and a value below one has no zero before the point.
  VARCHAR: (w, f) => {
    if (f.args.length !== 1) return null;
    const text = `(${w.expr(f.args[0])})::text`;
    if (WHOLE.has(f.args[0].type?.b)) return `${text}::bpchar`;
    return f.args[0].type?.b === 'DECIMAL' ? `regexp_replace(${text}, '^(-?)0\\.', '\\1.')::bpchar` : null;
  },
  DECIMAL: (w, f) => (sqlClass(f.args[0].type) === 'num' && f.args.length === 3 ? `trunc(${w.expr(f.args[0])}, ${w.expr(f.args[2])})::numeric(${w.expr(f.args[1])}, ${w.expr(f.args[2])})` : null),
  LOCATE: (w, f) => (f.args.length === 2 ? `strpos(${w.raw(f.args[1])}, ${w.raw(f.args[0])})` : null),
  REPLACE: (w, f) => (f.args.length === 3 ? `replace(${w.list(f.args, (a) => w.raw(a))})::bpchar` : null),
  // Without a format it is the one of the program, which is *ISO in every module.
  CHAR: (w, f) => ((f.format ?? 'ISO') === 'ISO' && f.args.length === 1 && f.args[0].type?.b === 'DATE' ? `to_char(${w.expr(f.args[0])}, 'YYYY-MM-DD')::bpchar` : null),
  // NNNNNN are the microseconds.
  VARCHAR_FORMAT: (w, f) => (f.args[0].type?.b === 'TIMESTAMP' && f.args[1]?.v === 'YYYY-MM-DD HH24:MI:SS.NNNNNN' ? `to_char(${w.expr(f.args[0])}, 'YYYY-MM-DD HH24:MI:SS.US')::bpchar` : null),
  // 1 for the first of January of the year 1.
  DAYS: (w, f) => (f.args[0].type?.b === 'DATE' ? `((${w.expr(f.args[0])}) - date '0001-01-01' + 1)` : null),
  // Monday is 1 in both.
  DAYOFWEEK_ISO: (w, f) => (f.args[0].type?.b === 'DATE' ? `extract(isodow from ${w.expr(f.args[0])})::integer` : null),
  DATE: (w, f) => `(${w.expr(f.args[0])})::date`,
  MIN: (w, f) => (isChar(f.args[0].type) ? null : `min(${w.args(f)})`),
  MAX: (w, f) => (isChar(f.args[0].type) ? null : `max(${w.args(f)})`),
  HEX: (w, f) => (f.args[0].type?.b === 'BINARY' ? `upper(encode(${w.expr(f.args[0])}, 'hex'))::bpchar` : null),
  // The digest covers the bytes of the operand, so its CCSID matters. A digest over CCSID 37 is not needed here.
  HASH_SHA256: (w, f) => (w.ccsid(f.args[0]) === 1208 ? `sha256(convert_to(${w.raw(f.args[0])}, 'UTF8'))` : null),
  JSON_OBJECT: (w, f) => w.jsonObject(f),
  JSON_QUERY: (w, f) => w.jsonFunction(f, 'json_query', f.returning),
  JSON_VALUE: (w, f) => (f.returning?.b === 'INTEGER' ? `db2.json_integer(${w.jsonArgs(f)}, ${w.jsonOn(f.on, 'json_integer')})` : w.jsonFunction(f, 'json_value', f.returning)),
};

export class PostgresWriter extends Writer {
  /** @param {import('../../../rpgcheck/src/sql/model.mjs').SqlModel} model */
  constructor(model) { super(); this.model = model; this.params = []; this.correlations = new Map(); }

  // ---------------------------------------------------------------- names

  // PostgreSQL folds to lower case and reserves other words, so every name is written in quotes.
  quote(name) { return `"${/[a-z]/.test(name) ? name : name.toLowerCase()}"`; }
  id(t) { return this.quote(t.u ?? t.v.toUpperCase()); }
  object(n) { return this.quote(n.u); }

  table(n) {
    if (n.u === 'SYSDUMMY1') return `(select 'Y'::bpchar as "ibmreqd") as "sysdummy1"`;
    const o = this.model.table(n);
    return o && o !== 'external' ? this.quote(o.u ?? o.name.toUpperCase()) : this.object(n);
  }

  relation(f, nested) {
    if (f.t === 'table' && f.name.u === 'SYSDUMMY1' && f.alias) this.fail('SYSDUMMY1 with a correlation name is outside the interpreted subset', f.pos);
    if (f.t === 'join' && f.kind === 'EXCEPTION') this.fail('EXCEPTION JOIN is outside the interpreted subset', f.pos);
    return super.relation(f, nested);
  }

  /** A row of one value has parentheses here too. */
  rows(rows, table, cols) { return table ? super.rows(rows, table, cols) : this.list(rows, (r) => `(${this.list(r, (e) => this.expr(e))})`); }

  column(e) {
    const parts = e.parts.map((p) => this.id(p));
    if (e.resolved) parts[parts.length - 1] = this.quote(e.resolved.u ?? e.resolved.name.toUpperCase());
    if (parts.length > 1) parts[parts.length - 2] = this.correlations.get(e.parts[parts.length - 2].u) ?? parts[parts.length - 2];
    return parts.join('.');
  }

  columnOf(table, token) {
    const o = this.model.table(table);
    return o && o !== 'external' ? o.cols.find((c) => c.u === token.u || c.system?.u === token.u) : null;
  }

  // ---------------------------------------------------------------- values

  type(t) {
    const name = TYPES[t.b] ?? this.fail(`SQL type ${t.b} is outside the interpreted subset`, t.pos);
    return name === 'numeric' ? `numeric(${t.len}, ${t.scale ?? 0})` : t.b === 'CHAR' ? `bpchar(${t.len})` : name;
  }

  /** Host variables become typed parameters. A DECIMAL carries its scale in the value. */
  host(h) {
    if (!h.type) this.fail(`The type of :${h.name} is not known`, h.pos);
    this.params.push(h);
    const name = h.type.b === 'BOOLEAN' ? 'boolean' : TYPES[h.type.b] ?? this.fail(`Host variables of type ${h.type.b} are outside the interpreted subset`, h.pos);
    return `$${this.params.length}::${name}`;
  }

  args(f) { return `${f.distinct ? 'distinct ' : ''}${this.list(f.args, (a) => this.expr(a))}`; }

  /** Text of an operand of a character function, with its trailing blanks. */
  raw(e) { return constant(e) ? this.expr(e) : `db2.raw(${this.expr(e)})`; }

  /** 1208 when a part of the expression is UTF-8, otherwise the job CCSID; null for a constant. */
  ccsid(e) {
    const x = plain(e);
    if (x.t === 'lit') return null;
    if (x.t === 'bin' && ['||', 'CONCAT'].includes(x.op)) return [x.l, x.r].map((y) => this.ccsid(y)).reduce((a, b) => (a === 1208 || b === 1208 ? 1208 : a ?? b));
    return isUtf8(x.type) ? 1208 : 37;
  }

  /** Greater, less and ORDER BY on character data follow the byte order of the CCSID. */
  sortable(e, ccsid = this.ccsid(e)) { return isChar(e.type) && ccsid === 37 ? `db2.ebcdic(${this.expr(e)})` : this.expr(e); }

  binary(e) {
    const { op, l, r } = e;
    if (op === '/' || op === '**') this.fail(`The result scale of "${op}" differs between the databases; it is outside the interpreted subset`, e.pos);
    if (op === '||' || op === 'CONCAT') return `(${this.raw(l)} || ${this.raw(r)})::${isLob(l.type) || isLob(r.type) ? 'text' : 'bpchar'}`;
    if (op === 'LIKE') return `${this.raw(l)}${e.not ? ' not' : ''} like ${this.raw(r)} escape ${e.escape ? this.expr(e.escape) : "''"}`;
    if (['<', '>', '<=', '>='].includes(op) && (isChar(l.type) || isChar(r.type))) return this.ordered(e, [l, r], (a) => `${a[0]} ${op} ${a[1]}`);
    if (['+', '-'].includes(op) && ['DATE', 'TIMESTAMP'].includes(l.type?.b)) return this.shifted(e);
    return super.binary(e);
  }

  ordered(e, operands, write) {
    if (e.quantifier) this.fail('A quantified comparison of character data is outside the interpreted subset', e.pos);
    const ccsids = operands.map((o) => this.ccsid(o));
    const common = ccsids.includes(1208) ? 1208 : 37;
    return write(operands.map((o) => (common === 37 ? `db2.ebcdic(${this.expr(o)})` : this.expr(o))));
  }

  /** Date and timestamp arithmetic. Adding months stops at the end of the month in both databases. */
  shifted(e) {
    const r = plain(e.r);
    const back = e.l.type.b === 'DATE' ? 'date' : 'timestamp(6)';
    if (r.t === 'register' && r.name === 'CURRENT_TIMEZONE') return `(${this.expr(e.l)} ${e.op} interval '0')::${back}`;
    const unit = r.t === 'duration' ? UNITS[r.unit.toUpperCase().replace(/S$/, '')] : null;
    if (!unit) this.fail('Only a labeled duration can be added to a date or timestamp in the interpreted subset', e.pos);
    if (plain(r.e).type?.scale) this.fail('A duration with decimals is outside the interpreted subset', e.pos);
    return `(${this.expr(e.l)} ${e.op} make_interval(${unit} => (${this.expr(r.e)})::integer))::${back}`;
  }

  expr(e) {
    if (e.t === 'between' && isChar(e.e.type)) return this.ordered(e, [e.e, e.lo, e.hi], ([x, lo, hi]) => `${x}${e.not ? ' not' : ''} between ${lo} and ${hi}`);
    if (e.t === 'seqval') return `nextval('${this.object(e.name)}')`;
    if (e.t === 'duration') this.fail('A labeled duration outside an addition is outside the interpreted subset', e.pos);
    if (e.t === 'neg') return `${e.op}${/^[-+]/.test(this.peek(e.e)) ? ' ' : ''}${this.expr(e.e)}`;
    return super.expr(e);
  }

  peek(e) { return e.t === 'neg' ? e.op : ''; }

  register(e) {
    if (e.name === 'CURRENT_TIMESTAMP') return 'statement_timestamp()::timestamp(6)';
    if (e.name === 'CURRENT_DATE') return 'statement_timestamp()::date';
    return this.fail(`Special register ${e.name} is outside the interpreted subset`, e.pos);
  }

  /** CAST and storage assignment to a decimal cut off, where PostgreSQL would round. */
  cut(text, from, to) {
    const scale = to.b === 'DECIMAL' || to.b === 'NUMERIC' ? to.scale ?? 0 : 0;
    const given = from?.b === 'DECIMAL' || from?.b === 'NUMERIC' ? from.scale ?? 0 : from && sqlClass(from) === 'num' ? 0 : Infinity;
    return given > scale ? `trunc(${text}, ${scale})` : text;
  }

  cast(e) {
    const [from, to] = [e.e.type, e.type];
    if (sqlClass(to) === 'num') return `cast(${this.cut(this.expr(e.e), from, to)} as ${this.type(to)})`;
    if (isChar(to) && isChar(from) && !isLob(to) && !isLob(from)) return `db2.fit(${this.expr(e.e)}, ${to.len}, ${to.ccsid ?? 37})`;
    if (sqlClass(to) === 'date' && from) return `cast(${this.expr(e.e)} as date)`;
    if (plain(e.e).t === 'null') return `cast(null as ${this.type(to)})`;
    return this.fail(`CAST from ${from?.b ?? 'an unknown type'} to ${to.b} is outside the interpreted subset`, e.pos);
  }

  value(e, table, token) {
    const col = token ? this.columnOf(table, token) : null;
    if (col?.type.b === 'TIMESTAMP' && isChar(plain(e).type)) return this.timestampText(plain(e));
    const text = this.expr(e);
    if (constant(e) || !col?.type) return text;
    const [from, to] = [plain(e).type, col.type];
    if (isChar(to)) return isLob(to) !== isLob(from) ? this.fail(`Assignment of ${from?.b ?? 'an unknown type'} to ${to.b} is outside the interpreted subset`, e.pos) : `db2.fit(${text}, ${to.len}, ${to.ccsid ?? 37})`;
    if (sqlClass(to) === 'num') return this.cut(text, from, to);
    return isChar(from) ? `(${text})::${TYPES[to.b]}` : text;
  }

  /** The IBM SQL form of a timestamp constant, 2026-01-30-08.00.00.000000. */
  timestampText(e) {
    const m = e.t === 'lit' ? /^(\d{4}-\d\d-\d\d)-(\d\d)\.(\d\d)\.(\d\d)(\.\d{1,6})?$/.exec(e.v) : null;
    return m ? `timestamp '${m[1]} ${m[2]}:${m[3]}:${m[4]}${m[5] ?? ''}'` : this.fail('Only a constant in the IBM SQL form is interpreted as a timestamp', e.pos);
  }

  // ---------------------------------------------------------------- functions

  call(f) {
    if (f.over || f.within) return this.ranked(f) ?? this.fail(`This form of ${f.name} is outside the interpreted subset`, f.pos);
    if (f.star) return super.call(f);
    if (SAME.has(f.name)) return `${f.name.toLowerCase()}(${this.args(f)})`;
    return FUNCTIONS[f.name]?.(this, f) ?? this.fail(`This use of function ${f.name} is outside the interpreted subset`, f.pos);
  }

  /** ROW_NUMBER over the whole result, and LISTAGG within a group. */
  ranked(f) {
    const order = (list) => `order by ${this.list(list, (o) => this.sortable(o.e) + this.direction(o))}`;
    if (f.name === 'ROW_NUMBER' && f.window && !f.window.partition.length && !f.window.frame && f.window.order.length) return `row_number() over (${order(f.window.order)})`;
    if (f.name === 'LISTAGG' && !f.window && !f.distinct && f.count === 2) return `string_agg(${this.raw(f.args[0])}, ${this.raw(f.args[1])} ${order(f.within)})::bpchar`;
    return null;
  }

  jsonOn(on, name, otherwise = 'NULL') {
    const [empty, error] = [on.EMPTY ?? 'NULL', on.ERROR ?? otherwise];
    if (!['NULL', 'ERROR'].includes(empty) || !['NULL', 'ERROR', ...(name === 'json_query' ? ['EMPTY ARRAY', 'EMPTY OBJECT'] : [])].includes(error)) this.fail('This form of ON EMPTY or ON ERROR is outside the interpreted subset', empty.pos ?? error.pos);
    return `'${empty}', '${error}'`;
  }

  jsonArgs(f) {
    if (f.options.length || f.args.length !== 2) this.fail(`This form of ${f.name} is outside the interpreted subset`, f.pos);
    return `${this.raw(f.args[0])}, ${this.raw(f.args[1])}`;
  }

  jsonFunction(f, name, type) {
    if (!type || !isChar(type)) this.fail(`${f.name} needs RETURNING with a character type or INTEGER in the interpreted subset`, f.pos);
    return `db2.${name}(${this.jsonArgs(f)}, ${type.len}, ${this.jsonOn(f.on, name)})${isLob(type) ? '::text' : ''}`;
  }

  /** The members as written, without blanks between them. Numbers and nested JSON stay as they are. */
  jsonObject(f) {
    if (f.options.length !== 1 || f.options[0] !== 'NULL ON NULL' || !f.returning || !isChar(f.returning) || !f.members) this.fail('JSON_OBJECT needs NULL ON NULL and RETURNING with a character type in the interpreted subset', f.pos);
    const members = f.members.map((m) => {
      if (plain(m.key).t !== 'lit' || m.format === 'BSON') this.fail('This member of JSON_OBJECT is outside the interpreted subset', m.key.pos);
      const { type } = m.value;
      const value = m.format === 'JSON' ? `${this.raw(m.value)}::json::text`
        : isChar(type) ? `to_json(${this.raw(m.value)}::text)::text`
          : sqlClass(type) === 'num' ? `(${this.expr(m.value)})::text` : this.fail('This member of JSON_OBJECT has a type outside the interpreted subset', m.value.pos);
      return `${this.string(`${JSON.stringify(plain(m.key).v)}:`)} || coalesce(${value}, 'null')`;
    });
    return `db2.fit(('{' || ${members.join(" || ',' || ")} || '}')::${isLob(f.returning) ? 'text' : 'bpchar'}, ${f.returning.len}, ${f.returning.ccsid ?? 37})`;
  }

  isPredicate(e) {
    if (e.json) return `(${this.raw(e.e)}) is${e.not ? ' not' : ''} json${e.json.what ? ` ${e.json.what}` : ''}${e.json.unique ? ' with unique keys' : ''}`;
    return super.isPredicate(e);
  }

  jsonTable(f) {
    if (f.cols.nested) this.fail('NESTED PATH is outside the interpreted subset', f.pos);
    const columns = this.list(f.cols, (c) => {
      const name = this.quote(c.u);
      if (c.ordinality) return `t.n as ${name}`;
      if (!isChar(c.type) || isLob(c.type)) this.fail(`JSON_TABLE column ${c.name} has a type outside the interpreted subset`, c.pos);
      const read = c.json ? 'json_query' : 'json_value';
      // Without an ON ERROR clause of its own a column fails when the table does.
      return `db2.${read}(t.item::text, ${this.string(c.path ?? `$.${c.name}`)}, ${c.type.len}, ${this.jsonOn(c.on, read, f.on.ERROR === 'ERROR' ? 'ERROR' : 'NULL')}) as ${name}`;
    });
    return `(select ${columns} from db2.json_rows(${this.raw(f.doc)}, ${this.string(f.path)}, '${f.on.ERROR ?? 'EMPTY'}') as t)`;
  }

  // ---------------------------------------------------------------- queries

  // A common table expression of Db2 for i may refer to itself without a keyword.
  query(q) { return super.query(q).replace(/^with /, 'with recursive '); }

  // The caller receives the row, so INTO is not part of the text.
  into(q) { return this.inRoutine ? super.into(q) : ''; }

  queryTail(q) {
    let out = '';
    if (q.orderBy) out += ` order by ${this.list(q.orderBy, (e) => this.orderKey(q, e) + this.direction(q.order[q.orderBy.indexOf(e)]))}`;
    if (q.offset) out += ` offset ${this.expr(q.offset)}`;
    if (q.fetch) out += ` limit ${this.expr(q.fetch)}`;
    return out + this.access(q);
  }

  /** ORDER BY may name a result column; its expression decides about the CCSID. */
  orderKey(q, e) {
    const u = e.t === 'col' && e.parts.length === 1 ? e.parts[0].u : null;
    const item = e.t === 'lit' ? q.items?.[Number(e.v) - 1] : u ? q.items?.find((it) => !it.star && (it.alias?.u ?? (it.e.t === 'col' ? it.e.parts.at(-1).u : null)) === u) : null;
    const key = item?.e ?? e;
    if (!key.type || q.t !== 'select') this.fail('The type of an ORDER BY key is not known', e.pos);
    return this.sortable(key);
  }

  /** One connection runs the program, so UR and CS read the same rows; RS keeps share locks until the end of the transaction. */
  access(q) {
    if (q.concurrent) this.fail('Concurrent access clauses are outside the interpreted subset', q.pos);
    if (q.exclusive || q.forUpdate) return ' for update';
    if (q.isolation === 'RS' || q.isolation === 'RR') return ' for share';
    return '';
  }

  tail(s) {
    if (s.isolation || s.concurrent) this.fail('An isolation clause of a data change is outside the interpreted subset', s.pos);
    return '';
  }

  sets(sets, s) {
    const bare = sets.map((x) => ({ ...x, cols: x.cols.map((c) => ({ ...c, qual: null })) }));
    return super.sets(bare, s);
  }

  // ---------------------------------------------------------------- definitions

  /** The database is empty, so nothing is replaced. */
  statement(s) { return super.statement(s.replace ? { ...s, replace: false } : s); }

  systemName() { return ''; }
  forColumn() { return ''; }
  keyName() { return ''; }

  sequenceOptions(list) {
    return list.filter((o) => !['ORDER', 'NO ORDER'].includes(o.words)).map((o) => (o.words === 'NO CACHE' ? ' cache 1' : o.type ? ` as ${TYPES[o.type.b]}` : ` ${o.words}${o.value === undefined ? '' : ` ${o.value}`}`)).join('');
  }

  createTable(s) {
    if (s.rcdfmt) this.fail('RCDFMT of a table is outside the interpreted subset', s.pos);
    for (const c of s.cols) if (c.hasDefault && !c.default) this.fail(`The implicit default of column ${c.name} is outside the interpreted subset`, c.pos);
    return super.createTable(s);
  }

  /** Null values of a unique index are equal in Db2 for i. SQL reference, CREATE INDEX, UNIQUE. */
  createIndex(s) {
    const where = s.where ? ` where ${this.condition(s.where)}` : '';
    const keys = this.list(s.keys, (e) => `(${this.key(e)})${this.direction(s.keys.options[s.keys.indexOf(e)])}`);
    return `create ${s.unique ? 'unique ' : ''}index ${this.object(s.name)} on ${this.table(s.table)} (${keys})${s.unique ? ' nulls not distinct' : ''}${where}`;
  }

  /** A trigger becomes a function and a trigger that runs it. */
  createTrigger(s) {
    if (s.each !== 'ROW' || s.updateOf || s.when || s.options || s.refs.some((r) => r.table)) this.fail('This form of a trigger is outside the interpreted subset', s.pos);
    this.correlations = new Map(s.refs.map((r) => [r.u, r.kind.toLowerCase()]));
    this.inRoutine = true;
    const body = this.routine(s.body.t === 'compound' ? s.body : { t: 'compound', decls: [], stmts: [s.body] });
    this.inRoutine = false;
    this.correlations = new Map();
    const name = this.object(s.name);
    return `create function ${name}() returns trigger language plpgsql as $trigger$ ${body} $trigger$; `
      + `create trigger ${name} ${s.time} ${s.events.join(' or ')} on ${this.table(s.table)} for each row execute function ${name}()`;
  }

  routine(b) {
    if (b.t === 'compound') {
      const declare = b.decls.map((d) => {
        if (!d.names || d.names.length !== 1 || d.def) this.fail('This declaration is outside the interpreted subset', d.pos);
        return `${this.quote(d.names[0].u)} ${this.type(d.type)}; `;
      }).join('');
      return `${declare ? `declare ${declare}` : ''}begin ${b.stmts.map((x) => `${this.routine(x)}; `).join('')}if tg_op = 'DELETE' then return old; end if; return new; end`;
    }
    if (b.t === 'signal') {
      if (b.text && b.text.t !== 'lit') this.fail('SIGNAL needs a constant text in the interpreted subset', b.pos);
      return `raise exception using errcode = '${b.state}', message = ${this.string(b.text?.v ?? '')}`;
    }
    return super.routine(b);
  }

  targets(list) { return this.list(list, (v) => (v.t === 'var' ? this.quote(v.u) : this.fail('Host variable in a trigger', v.pos))); }
}
