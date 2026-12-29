import { lexSql } from '../../../rpgcheck/src/sql/lexer.mjs';
import { NotInterpreted } from '../memory.mjs';
import { Writer } from './writer.mjs';

/** Words that change nothing when they are written or left out. */
const NOISE = new Set(['AS', 'INNER', 'OUTER', 'ASC', 'WORK', 'ROW', 'ROWS', 'NEXT', 'FROM', 'COLUMN', 'EACH', 'ATOMIC', 'ON']);
const SAME = { '||': 'CONCAT', '!=': '<>', CURRENT_TIMESTAMP: 'CURRENT TIMESTAMP', CURRENT_DATE: 'CURRENT DATE', CHARACTER: 'CHAR', DEC: 'DECIMAL', INT: 'INTEGER' };

function words(text, at) {
  const errors = [];
  const tokens = lexSql(text, at, { error: (rule, pos, message) => errors.push(message) });
  if (errors.length) throw new NotInterpreted(errors[0], at);
  return tokens.filter((t) => t.k !== 'eof' && !(t.k === 'id' && NOISE.has(t.u))).flatMap((t) => (t.k === 'str' || t.k === 'qid' ? [{ w: `${t.k}:${t.v}`, t }] : (SAME[t.u] ?? t.u).split(' ').map((w) => ({ w, t }))));
}

/**
 * Compares the statement as the writer sees it with the source. A difference means that the parser
 * dropped or misread something, so the translation could change the meaning: the run stops.
 */
export function assertFaithful(ast, source, at) {
  const written = words(new Writer().statement(ast), { file: at.file, embedded: true });
  const original = words(source, at);
  for (let i = 0; i < Math.max(written.length, original.length); i++) {
    if (written[i]?.w === original[i]?.w) continue;
    throw new NotInterpreted(`The SQL parser does not keep ${original[i] ? `"${original[i].t.v}"` : `the end; it reads an extra "${written[i].t.v}"`} (found "${written[i]?.t.v ?? 'nothing'}"), so this statement cannot be translated`, original[i]?.t ?? at);
  }
}
