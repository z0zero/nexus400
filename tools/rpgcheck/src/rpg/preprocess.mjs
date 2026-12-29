import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { lex } from './lexer.mjs';

const MAX_NESTING = 32;

/**
 * Expands /COPY and /INCLUDE and evaluates conditional directives, giving one token stream that keeps
 * the original file and line of every token.
 *
 * @param {string} file absolute path
 * @param {{root: string, includeDirs?: string[], defines?: string[], diags: import('../diag.mjs').Diagnostics, rel?: (p: string) => string, readFile?: (p: string) => string|null}} opts
 */
export function preprocess(file, opts) {
  const { diags } = opts;
  const rel = opts.rel ?? ((p) => p);
  const read = opts.readFile ?? ((p) => (existsSync(p) ? readFileSync(p, 'utf8') : null));
  const defined = new Set((opts.defines ?? []).map((d) => d.toUpperCase()));
  /** @type {import('./lexer.mjs').Token[]} */
  const out = [];
  /** @type {{file: string, from: string, pos: object}[]} */
  const includes = [];
  /** @type {Map<string, import('./lexer.mjs').Token[]>} */
  const cache = opts.cache ?? new Map();

  const load = (p) => {
    if (cache.has(p)) return cache.get(p);
    const text = read(p);
    if (text === null) return null;
    const toks = lex(text, rel(p), diags);
    cache.set(p, toks);
    return toks;
  };

  const evalCondition = (text, tok) => {
    const m = /^(not\s+)?(defined\s*\(\s*([^)\s]+)\s*\)|\*[A-Z0-9]+)$/i.exec(text.trim());
    if (!m) {
      diags.error('RPG-DIRECTIVE', tok, `Condition "${text.trim()}" is not DEFINED(name), NOT DEFINED(name) or a release`);
      return false;
    }
    const name = (m[3] ?? m[2]).toUpperCase();
    const value = defined.has(name);
    return m[1] ? !value : value;
  };

  const resolve = (spec, fromFile) => {
    const quoted = /^'(.*)'$/.exec(spec);
    const p = quoted ? quoted[1] : spec;
    if (!quoted && p.includes(',')) return { path: null, member: p };
    const names = [p, ...(path.extname(p) ? [] : [`${p}.rpgle`, `${p}.rpgleinc`])];
    const dirs = [opts.root, ...(opts.includeDirs ?? []), path.dirname(fromFile)];
    for (const d of dirs) {
      for (const name of names) {
        const full = path.isAbsolute(name) ? name : path.join(d, name);
        if (read(full) !== null) return { path: full };
      }
    }
    return { path: null };
  };

  /** A guard that tests one name and defines another never skips the second /include. */
  const guarded = (dirs) => {
    const words = dirs.slice(0, 4).map((t) => t.v.toUpperCase().trim());
    const name = /^\/IF\s+DEFINED\(\s*([^\s)]+)\s*\)$/.exec(words[0] ?? '')?.[1];
    if (name && words[1] === '/EOF' && words[2] === '/ENDIF' && words[3]?.replace(/\s+/g, ' ') !== `/DEFINE ${name}`) diags.error('RPG-GUARD', dirs[0], `The guard tests ${name}, but the next directive is not /DEFINE ${name}`);
  };

  const run = (p, depth, stack) => {
    const toks = load(p);
    if (!toks) return false;
    /** @type {{taken: boolean, active: boolean, outer: boolean, elseSeen: boolean, tok: object}[]} */
    const conds = [];
    let active = true;
    if (depth) guarded(toks.filter((t) => t.k === 'dir'));
    for (const t of toks) {
      if (t.k === 'eof') break;
      if (t.k !== 'dir') {
        if (active) out.push(t);
        continue;
      }
      const m = /^\/([A-Za-z-]+)\s*(.*)$/.exec(t.v);
      const name = m[1].toLowerCase();
      const arg = m[2].trim();
      if (name === 'if') {
        const outer = active;
        const value = outer && evalCondition(arg, t);
        conds.push({ taken: value, active: value, outer, elseSeen: false, tok: t });
        active = outer && value;
      } else if (name === 'elseif' || name === 'else') {
        const c = conds[conds.length - 1];
        if (!c || c.elseSeen) { diags.error('RPG-DIRECTIVE', t, `/${name.toUpperCase()} without a matching /IF`); continue; }
        const value = c.outer && !c.taken && (name === 'else' || evalCondition(arg, t));
        c.taken = c.taken || value;
        c.elseSeen = name === 'else';
        active = c.outer && value;
      } else if (name === 'endif') {
        const c = conds.pop();
        if (!c) { diags.error('RPG-DIRECTIVE', t, '/ENDIF without a matching /IF'); continue; }
        active = c.outer;
      } else if (!active) {
        continue;
      } else if (name === 'define') {
        defined.add(arg.toUpperCase());
      } else if (name === 'undefine') {
        defined.delete(arg.toUpperCase());
      } else if (name === 'eof') {
        // /EOF also ends the /IF groups that this member opened.
        conds.length = 0;
        break;
      } else if (name === 'copy' || name === 'include') {
        const r = resolve(arg, p);
        if (!r.path) {
          diags.error('RPG-COPY', t, `Copy member ${arg || '(none)'} cannot be found from the source root, the include directories or the directory of this file`);
          continue;
        }
        if (depth >= MAX_NESTING || stack.includes(r.path)) {
          diags.error('RPG-COPY', t, `Copy member ${arg} includes itself or nests deeper than ${MAX_NESTING} levels`);
          continue;
        }
        includes.push({ file: rel(r.path), from: rel(p), pos: t });
        run(r.path, depth + 1, [...stack, r.path]);
      } else if (name === 'free' || name === 'end-free') {
        diags.error('RPG-DIRECTIVE', t, `/${name.toUpperCase()} is not allowed in a **FREE source`);
      } else if (!['title', 'eject', 'space'].includes(name)) {
        diags.error('RPG-DIRECTIVE', t, `Directive /${name.toUpperCase()} is not used in this project and is not analysed`);
      }
    }
    for (const c of conds) diags.error('RPG-DIRECTIVE', c.tok, '/IF has no matching /ENDIF');
    return true;
  };

  const ok = run(file, 0, [file]);
  if (!ok) diags.error('RPG-COPY', { file: rel(file), line: 1, col: 1 }, 'Source file cannot be read');
  const last = out[out.length - 1];
  out.push({ k: 'eof', v: '', u: '', file: rel(file), line: last && last.file === rel(file) ? last.line : 1, col: last && last.file === rel(file) ? last.col + last.v.length : 1, sp: true, nl: true });
  return { tokens: out, includes, defined };
}
