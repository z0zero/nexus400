import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { preprocess } from './rpg/preprocess.mjs';
import { Parser } from './rpg/parser.mjs';
import { analyzeModule } from './rpg/analyze.mjs';
import { SqlModel } from './sql/model.mjs';
import { parseDds } from './dds/parser.mjs';
import { checkDds } from './dds/check.mjs';
import { displayEnv } from './dds/bridge.mjs';
import { parseCl } from './cl/parser.mjs';
import { checkCl } from './cl/check.mjs';
import { Linker, parseBinder } from './link.mjs';
import { EmbeddedSql, checkForeignCodes, checkLineLength } from './sql/embedded.mjs';

const SQL_EXT = new Set(['.table', '.view', '.index', '.sqlseq', '.sqltrg', '.sqlprc', '.sql']);

export function walkFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git', 'evidence'].includes(e.name)) walkFiles(p, out); } else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Loads `.static-allow.json` next to the sources. */
export function loadConfig(root, file = path.join(root, '.static-allow.json')) {
  if (!existsSync(file)) return { file, config: {}, allow: [] };
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  return { file, config: raw.config ?? {}, allow: raw.allow ?? [] };
}

/** One checking run over a source tree. */
export class Project {
  /** @param {{root: string, diags: import('./diag.mjs').Diagnostics, config?: any, contracts?: string|null, readFile?: (p: string) => string|null, files?: string[]}} opts */
  constructor(opts) {
    this.root = path.resolve(opts.root);
    this.diags = opts.diags;
    this.config = opts.config ?? {};
    this.contracts = opts.contracts ?? null;
    this.files = opts.files ?? walkFiles(this.root);
    this.cache = new Map();
    this.modules = [];
  }

  rel(p) { return path.relative(this.root, p).split(path.sep).join('/'); }
  text(p) { return readFileSync(p, 'utf8'); }
  of(...exts) { return this.files.filter((f) => exts.some((e) => f.endsWith(e))); }

  run() {
    this.loadSql();
    this.loadDisplayFiles();
    this.loadRpg();
    this.loadCl();
    this.binders = this.of('.bnd').map((f) => { const name = path.basename(f, '.bnd').toUpperCase(); this.objectName(name, this.rel(f)); return parseBinder(this.text(f), this.rel(f), name, this.diags); });
    this.linker = new Linker({ modules: this.modules, cls: this.cls, binders: this.binders, model: this.model, diags: this.diags, config: this.config, contracts: this.contracts, messages: this.messages, messageUses: this.clContext.messageUses, displays: this.displays }).run();
    return this;
  }

  // ------------------------------------------------------------------ SQL

  loadSql() {
    const files = this.files.filter((f) => SQL_EXT.has(path.extname(f)));
    this.model = new SqlModel(this.diags);
    const orderFile = files.length ? this.files.find((f) => path.basename(f) === 'install-order.txt') : null;
    let ordered = files;
    if (orderFile) {
      const rel = this.rel(orderFile);
      const lines = this.text(orderFile).split('\n');
      const names = [];
      lines.forEach((l, i) => {
        const n = l.trim();
        if (!n || n.startsWith('#')) return;
        const full = path.join(path.dirname(orderFile), n);
        const at = { file: rel, line: i + 1, col: 1 };
        if (!files.includes(full)) this.diags.error('SQL-ORDER', at, `${n} is listed but does not exist`);
        else if (names.includes(full)) this.diags.error('SQL-ORDER', at, `${n} is listed twice`);
        else names.push(full);
      });
      for (const f of files) if (path.extname(f) !== '.sql' && !names.includes(f)) this.diags.error('SQL-ORDER', { file: this.rel(f), line: 1, col: 1 }, `${path.basename(f)} is missing in ${rel}`);
      ordered = [...names, ...files.filter((f) => !names.includes(f))];
    }
    const contractFile = this.contracts ? path.join(this.contracts, 'read-views.json') : null;
    const contract = contractFile && existsSync(contractFile) && files.length ? JSON.parse(readFileSync(contractFile, 'utf8')) : null;
    this.model.load(ordered.map((f) => ({ file: this.rel(f), text: this.text(f) })), { contract, contractFile: 'contracts/read-views.json' });
    this.model.finish(orderFile ? new Map(this.model.objects.map((o, i) => [o.sys, i])) : null);
  }

  // ------------------------------------------------------------------ DDS

  loadDisplayFiles() {
    this.displays = new Map();
    this.usedDisplays = new Set();
    for (const f of this.of('.dspf')) {
      const file = this.rel(f);
      const name = path.basename(f, '.dspf').toUpperCase();
      this.objectName(name, file);
      this.displays.set(name, checkDds(parseDds(this.text(f), file, this.diags), this.diags));
    }
  }

  // ------------------------------------------------------------------ RPG

  env(file, sql) {
    const env = { sql, ...displayEnv({ displays: this.displays, diags: this.diags, usedDisplays: this.usedDisplays }) };
    if (sql) {
      env.embedded = new EmbeddedSql({ model: this.model, diags: this.diags, config: this.config, file });
      env.sqlStatement = (an, info) => env.embedded.statement(an, info);
    }
    return env;
  }

  parseRpg(abs, text) {
    const pre = preprocess(abs, { root: this.root, includeDirs: (this.config.includeDirs ?? []).map((d) => path.join(this.root, d)), diags: this.diags, rel: (p) => this.rel(p), cache: this.cache, ...(text === undefined ? {} : { readFile: (p) => (p === abs ? text : existsSync(p) && statSync(p).isFile() ? readFileSync(p, 'utf8') : null) }) });
    return { ...pre, mod: new Parser(pre.tokens, this.diags).parseModule() };
  }

  loadRpg() {
    const included = new Set();
    for (const f of this.of('.rpgle', '.sqlrpgle')) {
      const file = this.rel(f);
      const sql = f.endsWith('.sqlrpgle');
      if (sql) checkLineLength(file, this.text(f), this.diags);
      const { mod, includes } = this.parseRpg(f);
      const env = this.env(file, sql);
      const a = analyzeModule(mod, { file, diags: this.diags, env, config: this.config });
      if (sql) {
        env.embedded.finish(a);
        checkForeignCodes(mod, this.diags);
        for (const i of includes) checkLineLength(i.file, this.text(path.join(this.root, i.file)), this.diags);
      }
      env.finish?.(a);
      includes.forEach((i) => included.add(i.file));
      const base = path.basename(f).replace(/\.(sql)?rpgle$/, '');
      const program = base.endsWith('.pgm');
      const name = base.replace(/\.(pgm|module)$/, '').toUpperCase();
      this.objectName(name, file);
      if (program && a.nomain) this.diags.error('RPG-MAIN', { file, line: 1, col: 1 }, 'A program source must not have NOMAIN');
      this.modules.push({ ...a, name, program, sql, includes, env });
    }
    // A copy member that nothing includes yet is still analysed, through a module that holds only the include.
    for (const f of this.of('.rpgleinc')) {
      const file = this.rel(f);
      if (included.has(file)) continue;
      const abs = `${f}.probe.rpgle`;
      const { mod } = this.parseRpg(abs, `**free\nctl-opt nomain;\n/include '${file}'\n`);
      analyzeModule(mod, { file: this.rel(abs), diags: this.diags, env: this.env(file, true), config: this.config });
      this.diags.info('RPG-COPY', { file, line: 1, col: 1 }, 'No module includes this copy member');
    }
  }

  // ------------------------------------------------------------------ CL

  loadCl() {
    this.messages = new Map();
    this.clContext = { diags: this.diags, model: this.model, messages: this.messages };
    this.cls = [];
    for (const f of this.of('.clle', '.clp')) {
      const file = this.rel(f);
      const name = path.basename(f).replace(/(\.pgm)?\.cl(le|p)$/, '').toUpperCase();
      this.objectName(name, file);
      const c = checkCl(parseCl(this.text(f), file, this.diags), this.clContext);
      this.cls.push(Object.assign(c, { name, file }));
      for (const p of c.paths) {
        if (p.value.k !== 'str' || /[&*]/.test(p.value.v)) continue;
        const rel = p.value.v.replace(/^\.?\//, '');
        if (/\.(rpgle|sqlrpgle|clle|dspf|bnd|table|view|sql)$/.test(rel) && !existsSync(path.join(this.root, rel)) && !this.files.some((x) => x.endsWith(`/${rel}`))) this.diags.error('CL-PATH', p.pos, `${p.kw} of ${p.command} names ${p.value.v}, which does not exist`);
      }
    }
  }

  objectName(name, file) {
    if (!/^[A-Z$#@][A-Z0-9$#@_]{0,9}$/.test(name)) this.diags.error('OBJ-NAME', { file, line: 1, col: 1 }, `${name} is not a valid object name of at most 10 characters`);
  }
}
