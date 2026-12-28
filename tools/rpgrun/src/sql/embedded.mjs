import { NotInterpreted } from '../memory.mjs';
import { assertFaithful } from './faithful.mjs';
import { PostgresWriter } from './postgres.mjs';

/** Statements that read rows for the program, by the kind the parser gives them. */
const READS = new Set(['selectInto', 'valuesInto', 'set', 'declareCursor']);
const CHANGES = new Set(['insert', 'update', 'delete']);

/**
 * The PostgreSQL form of an embedded statement.
 * @param {any} model
 * @param {{stmt: any, sql: any}} info statement as the checker analysed it
 * @returns {{text: string, params: any[], into: any[], reads: boolean}} params are the host variables in the order of $1, $2 ...
 */
export function translateEmbedded(model, info) {
  const { stmt, sql: s } = info;
  assertFaithful(s, stmt.text, { file: stmt.pos.file, line: stmt.bodyLine, col: stmt.bodyCol, embedded: true });
  const w = new PostgresWriter(model);
  const done = (text, into = []) => ({ text, params: w.params, into, reads: READS.has(s.t) });
  if (CHANGES.has(s.t)) return done(w.statement(s));
  switch (s.t) {
    case 'selectInto': return done(w.query(s.q), s.q.into);
    case 'declareCursor':
      // A cursor of the stand-in reads its rows at OPEN, which is what INSENSITIVE asks for.
      if (!s.q || s.opts.scroll || (s.opts.sensitivity ?? 'INSENSITIVE') !== 'INSENSITIVE' || s.q.forUpdate) break;
      return done(w.query(s.q));
    case 'valuesInto':
      if (s.rows.length !== 1) break;
      return done(`select ${w.list(s.rows[0], (e) => w.expr(e))}`, s.into);
    case 'set': {
      if (s.assigns.length === 1 && s.assigns[0].q) return done(w.query(s.assigns[0].q), s.assigns[0].to);
      if (s.assigns.some((a) => a.q)) break;
      return done(`select ${w.list(s.assigns.flatMap((a) => a.list), (e) => w.expr(e))}`, s.assigns.flatMap((a) => a.to));
    }
    default:
  }
  throw new NotInterpreted(`This form of SQL statement (${s.t}) is outside the interpreted subset`, s.pos);
}
