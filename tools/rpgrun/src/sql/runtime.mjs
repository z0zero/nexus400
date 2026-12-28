import * as D from '../../../rpgcheck/src/rpg/decimal.mjs';
import { isNumType, isText, load, NotInterpreted, parseTimestamp, save, timestampText, date, ccsidOf, kindOf, Ref } from '../memory.mjs';
import { PgError } from '../pg/client.mjs';
import { convert, decode, encode, Text } from '../text.mjs';
import { translateEmbedded } from './embedded.mjs';
import { CURSOR_CLOSED, CURSOR_OPEN, HOST_OVERFLOW, MANY_ROWS, NO_ROW, NULL_VALUE, OK, statusOf, TRUNCATED } from './status.mjs';

/** Translated statements. The sources of a run do not change, so all scenarios share them. */
const forms = new WeakMap();

/** Ends a statement with a status that the program sees in SQLCODE and SQLSTATE. */
class Ended extends Error {
  constructor(status) { super(status.state); this.status = status; }
}

/** Runs the embedded SQL of the interpreted modules on one connection, which is the transaction of the activation group. */
export class SqlRuntime {
  /**
   * @param {any} machine
   * @param {{model: any, client: import('../pg/client.mjs').PgClient, trace?: (entry: any) => void}} options
   */
  constructor(machine, { model, client, trace }) {
    this.machine = machine;
    this.model = model;
    this.client = client;
    this.trace = trace;
    /** @type {((statement: any) => import('./status.mjs').SqlStatus|null)|null} */
    this.intercept = null;
    // One diagnostics area per activation group, so a procedure of another module can read it. Embedded SQL
    // Programming, "Using the SQL diagnostics area".
    this.conditions = [];
    this.translated = new Map();
    for (const m of machine.modules) for (const info of m.env?.embedded?.statements ?? []) this.translated.set(info.stmt, { info });
  }

  fail(message, pos) { throw new NotInterpreted(message, pos); }

  /** @param {any} s the EXEC SQL statement */
  execute(s, frame) {
    const entry = this.translated.get(s) ?? this.fail('This SQL statement was not analysed', s.pos);
    const { sql } = entry.info;
    const { sqlca } = frame.module;
    switch (sql.t) {
      case 'setOption': case 'declareCursor': case 'include': return;
      case 'getDiagnostics': this.diagnostics(sql, frame, entry.info); return;
      default:
    }
    let status;
    try {
      status = this.planned(sql, s) ?? this.perform(entry, frame);
    } catch (e) {
      if (e instanceof Ended) status = e.status;
      else if (e instanceof PgError) status = statusOf(e) ?? this.refused(e, s, entry);
      else throw e;
    }
    this.trace?.({ pos: s.pos, kind: sql.t, status });
    save(sqlca.code, D.num(BigInt(status.code), 0, 10, true));
    save(sqlca.state, encode(status.state));
    sqlca.rows = status.rows ?? null;
    if (status.rows !== undefined) save(sqlca.errd.element(3), D.num(BigInt(status.rows), 0, 10, true));
    this.conditions = [status.state, ...(status.cause ? [status.cause] : [])];
  }

  /** An error that a fault run wants at this statement instead of its execution. */
  planned(sql, s) {
    const status = this.intercept?.(s) ?? null;
    if (status && sql.t === 'commit') { this.client.script('rollback'); this.closeCursors(() => true); }
    return status;
  }

  refused(e, s, entry) {
    const sql = forms.get(entry.info)?.text.replace(/\s+/g, ' ').slice(0, 900) ?? '';
    return this.fail(`PostgreSQL answers ${e.code} ${e.message}${sql ? ` to ${sql}` : ''}`, s.pos);
  }

  perform(entry, frame) {
    const { sql, scope } = entry.info;
    const { cursors } = frame.module;
    switch (sql.t) {
      case 'commit':
        this.client.script('commit');
        this.closeCursors(sql.hold ? () => false : (c) => !c.hold);
        return OK;
      case 'rollback':
        if (sql.savepoint) this.fail('ROLLBACK TO SAVEPOINT', sql.pos);
        this.client.script('rollback');
        this.closeCursors(() => !sql.hold);
        return OK;
      case 'open': {
        const name = sql.cursor.toUpperCase();
        if (cursors.has(name)) throw new Ended(CURSOR_OPEN);
        const declared = this.cursor(frame, name, sql.pos);
        const { rows } = this.send(declared, frame);
        cursors.set(name, { rows, at: 0, hold: !!declared.info.sql.opts.hold });
        return OK;
      }
      case 'close':
        if (!cursors.delete(sql.cursor.toUpperCase())) throw new Ended(CURSOR_CLOSED);
        return OK;
      case 'fetch': {
        if (sql.direction !== 'NEXT' || sql.rows) this.fail('This form of FETCH', sql.pos);
        const c = cursors.get(sql.cursor.toUpperCase());
        if (!c) throw new Ended(CURSOR_CLOSED);
        if (c.at >= c.rows.length) return NO_ROW;
        return this.receive(sql.into, c.rows[c.at++], frame, scope);
      }
      default:
    }
    const { rows, form, tag } = this.send(entry, frame);
    if (!form.reads) {
      const changed = Number(/ (\d+)$/.exec(tag ?? '')?.[1] ?? this.fail(`Rows changed by "${tag}"`, sql.pos));
      return { ...(changed ? OK : NO_ROW), rows: changed };
    }
    if (rows.length > 1) throw new Ended(MANY_ROWS);
    if (!rows.length) {
      if (sql.t !== 'set') return NO_ROW;
      // SET with a subselect without rows assigns null.
      return this.receive(form.into, form.into.map(() => null), frame, scope);
    }
    return this.receive(form.into, rows[0], frame, scope);
  }

  cursor(frame, name, pos) {
    const { statements = [] } = frame.module.env.embedded;
    const info = statements.find((x) => x.sql.t === 'declareCursor' && x.sql.name.toUpperCase() === name) ?? this.fail(`Cursor ${name} is not declared`, pos);
    return this.translated.get(info.stmt);
  }

  /** A cursor's rows are read at OPEN. Db2 may read them later, which matters only to rows changed in between. */
  send(entry, frame) {
    let form = forms.get(entry.info);
    if (!form) { form = translateEmbedded(this.model, entry.info); forms.set(entry.info, form); }
    const values = form.params.map((h) => this.input(h, frame, entry.info.scope));
    const { rows, tag } = this.client.run(form.text, values);
    return { rows, form, tag };
  }

  closeCursors(which) {
    for (const m of this.machine.modules) for (const [name, c] of m.cursors) if (which(c)) m.cursors.delete(name);
  }

  // ---------------------------------------------------------- host variables

  /** Storage of a host variable, or the value of a named constant. */
  host(h, frame, scope) {
    const [root, field] = h.u.split('.');
    const sym = scope.lookup(root) ?? this.fail(`:${h.name} is not declared`, h.pos);
    if (sym.kind === 'const') return this.machine.eval(sym.decl.value, { ...frame, scope: sym.scope });
    if (scope !== frame.scope && sym.scope === scope) this.fail(`:${h.name} belongs to the procedure that declares the cursor`, h.pos);
    const r = sym.subOf ? this.machine.storage(sym.subOf, frame).sub(sym.name.toUpperCase()) : this.machine.storage(sym, frame);
    return field ? r.sub(field) ?? this.fail(`:${h.name} is not a subfield`, h.pos) : r;
  }

  indicator(h, frame, scope) { return h.ind ? this.host({ u: h.ind.u, name: h.ind.v, pos: h.ind }, frame, scope) : null; }

  /** A host variable as the text PostgreSQL reads. */
  input(h, frame, scope) {
    const ind = this.indicator(h, frame, scope);
    if (ind && load(ind.t.dim ? ind.element(1) : ind).v < 0n) return null;
    let v = this.host(h, frame, scope);
    if (v instanceof Ref) v = v.t.lob ? this.lob(v) : load(v);
    if (v instanceof Text) {
      const s = decode(v);
      if (s.includes('\0')) this.fail(`:${h.name} holds X'00', which the stand-in database cannot store`, h.pos);
      return s;
    }
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    switch (v?.k) {
      case 'n': return D.text(v);
      case 'd': return D.isoText(v.v);
      case 'z': return timestampText(v.v, 6, ' :');
      default: return this.fail(`:${h.name} is a ${kindOf(v)}`, h.pos);
    }
  }

  lob(r) {
    const [size, data] = [...r.t.ds.subs.values()].map((s) => r.sub(s.u));
    const n = Number(load(size).v);
    if (n > data.t.len) this.fail(`A LOB of length ${n} in a variable of ${data.t.len} bytes`);
    return new Text(data.bytes().subarray(0, n), ccsidOf(data.t));
  }

  /** Receiving places: a structure stands for its fields, with an indicator array beside it. */
  targets(list, frame, scope) {
    return list.flatMap((h) => {
      const r = this.host(h, frame, scope);
      const ind = this.indicator(h, frame, scope);
      if (r.t.b !== 'ds' || r.t.lob) return [{ h, r, ind }];
      return [...r.t.ds.subs.values()].map((s, i) => ({ h, r: r.sub(s.u), ind: ind?.t.dim ? ind.element(i + 1) : ind }));
    });
  }

  receive(list, row, frame, scope) {
    const targets = this.targets(list, frame, scope);
    if (targets.length !== row.length) this.fail(`${row.length} columns for ${targets.length} host variables`, list[0]?.pos);
    let status = OK;
    targets.forEach(({ h, r, ind }, i) => {
      if (row[i] === null) {
        if (!ind) throw new Ended(NULL_VALUE);
        save(ind, D.num(-1n, 0, 5, true));
        return;
      }
      const cut = this.output(r, row[i], h);
      if (cut) status = TRUNCATED;
      if (ind) save(ind, D.num(BigInt(cut), 0, 5, true));
    });
    return status;
  }

  /** @returns {number} 0, or the length of a character value that did not fit */
  output(r, value, h) {
    const { t } = r;
    if (t.lob) {
      const [size, data] = [...t.ds.subs.values()].map((s) => r.sub(s.u));
      const s = encodeFor(value, data.t);
      s.b.copy(data.bytes(), 0, 0, Math.min(s.length, data.t.len));
      save(size, D.num(BigInt(Math.min(s.length, data.t.len)), 0, 10, true));
      return s.length > data.t.len ? s.length : 0;
    }
    if (isText(t)) {
      const s = encodeFor(value, t);
      if (s.length <= t.len) { save(r, s); return 0; }
      if (s.cs === 'utf8' && (s.b[t.len] & 0xc0) === 0x80) this.fail(`A UTF-8 value cut inside a character for :${h.name}`, h.pos);
      save(r, s);
      // Blanks that are cut off are no truncation for the program.
      return s.b.subarray(t.len).every((b) => b === (s.cs === 'utf8' ? 0x20 : 0x40)) ? 0 : s.length;
    }
    if (isNumType(t)) {
      try { save(r, D.literal(value)); } catch (e) {
        if (e instanceof D.RpgError) throw new Ended(HOST_OVERFLOW);
        throw e;
      }
      return 0;
    }
    if (t.b === 'ind') { save(r, value === 't'); return 0; }
    if (t.b === 'date') { save(r, date(D.parseIso(value))); return 0; }
    if (t.b === 'timestamp') { save(r, parseTimestamp(value)); return 0; }
    return this.fail(`:${h.name} is a ${t.b}`, h.pos);
  }

  /** GET DIAGNOSTICS reads the answer of the previous statement and leaves it unchanged. */
  diagnostics(s, frame, { scope }) {
    const n = s.condition ? Number(s.condition.v ?? this.fail('This condition number', s.pos)) : 0;
    const { conditions } = this;
    for (const i of s.items) {
      if (i.item !== 'RETURNED_SQLSTATE' || !n) this.fail(`GET DIAGNOSTICS ${i.item}`, i.pos);
      // A condition that does not exist gives an empty value.
      save(this.host(i.to, frame, scope), encode(conditions[n - 1] ?? ''));
    }
  }
}

const encodeFor = (value, t) => convert(encode(value, 'utf8'), ccsidOf(t));

