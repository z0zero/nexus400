import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PgError } from '../pg/client.mjs';
import { NotInterpreted } from '../memory.mjs';
import { collating } from '../text.mjs';
import { assertFaithful } from './faithful.mjs';
import { PostgresWriter } from './postgres.mjs';

const SEEDS = ['seed-catalog.sql', 'seed-core.sql'];
const literal = (s) => `'${s.replaceAll("'", "''")}'`;

/** Definition of the stand-in functions. The order of CCSID 37 comes from the conversion table of the interpreter. */
export function functions() {
  const order = collating();
  const ranks = order.map((_, i) => String.fromCodePoint(0x100 + i));
  return readFileSync(new URL('./functions.sql', import.meta.url), 'utf8').replace('@EBCDIC@', () => literal(order.join(''))).replace('@RANKS@', () => literal(ranks.join('')));
}

/** Translates one statement of a schema or seed file. */
export function translate(model, statement, file) {
  const text = file.text.slice(...statement.span);
  assertFaithful(statement, text, { file: file.file, line: file.text.slice(0, statement.span[0]).split('\n').length });
  const w = new PostgresWriter(model);
  const sql = w.statement(statement);
  if (w.params.length) throw new NotInterpreted('A schema statement has a host variable', statement.pos);
  return sql;
}

/**
 * The schema and seeds of native/ibmi/qsqlsrc as PostgreSQL statements, in the order of NXBUILD, then the other
 * named scripts. Labels and grants change no result; the procedures are external programs, which the runner calls itself.
 */
export function schemaScript(model, more = []) {
  const skipped = new Set(['label', 'grant', 'procedure']);
  const objects = model.parsed.filter((f) => f.creates.length);
  const seeds = [...SEEDS, ...more].map((name) => model.parsed.find((f) => path.basename(f.file) === name) ?? (() => { throw new Error(`${name} is missing`); })());
  return [...objects, ...seeds].flatMap((f) => f.stmts.filter((s) => !skipped.has(s.t)).map((s) => ({ sql: translate(model, s, f), pos: s.pos })));
}

/** Installs the translated schema in an empty database. */
export function install(client, model, more) {
  client.script(functions());
  const statements = schemaScript(model, more);
  try {
    client.script(`begin; ${statements.map((s) => s.sql).join(';\n')}; commit`);
  } catch (e) {
    if (!(e instanceof PgError)) throw e;
    client.script('rollback; begin');
    // Run them one by one to name the source line of the failing statement.
    for (const s of statements) {
      try { client.script(s.sql); } catch (x) { if (x instanceof PgError) throw new NotInterpreted(`PostgreSQL refuses the translated statement: ${x.message} in ${s.sql.slice(0, 400)}`, s.pos); throw x; }
    }
    throw e;
  }
}
