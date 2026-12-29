#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Diagnostics } from './src/diag.mjs';
import { loadConfig, Project } from './src/project.mjs';
import { buildGraph, renderMermaid, renderText } from './src/graph.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOTICE = 'Static check of the project subset. Not an IBM compiler result.';
const USAGE = `Usage: node tools/rpgcheck/cli.mjs <command> [options]

  check [path...]   Analyse RPG, SQL, DDS, CL and binder sources. Paths limit which findings are shown.
      --json        Machine-readable output
      --info        Show informational findings too
      --suppressed  Show findings that the configuration allows, with their reasons
      --strict      Warnings fail the run
  graph             Show programs, service programs, modules, tables and their dependencies
      --json | --mermaid
  run-vectors [id-prefix...]  Interpret the rule modules against tools/rules/vectors.json
      --json        Machine-readable output
      --vectors F   Another vector file

  --root DIR        Source root, default native/ibmi
  --contracts DIR   Contract directory, default contracts
  --config FILE     Configuration, default <root>/.static-allow.json

Exit codes: 0 clean, 1 findings or failed vectors, 2 wrong usage or a source that cannot be processed.
`;

function parseArgs(argv) {
  const o = { _: [], root: path.join(REPO, 'native/ibmi'), contracts: path.join(REPO, 'contracts'), vectors: path.join(REPO, 'tools/rules/vectors.json') };
  const valued = new Set(['root', 'contracts', 'config', 'vectors']);
  const flags = new Set(['json', 'info', 'suppressed', 'strict', 'mermaid', 'help']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const name = a.slice(2);
    if (flags.has(name)) o[name] = true;
    else if (valued.has(name)) {
      if (argv[i + 1] === undefined) throw new UsageError(`${a} needs a value`);
      o[name] = path.resolve(argv[++i]);
    } else throw new UsageError(`Unknown option ${a}`);
  }
  return o;
}

class UsageError extends Error {}

function runProject(o) {
  if (!existsSync(o.root)) throw new UsageError(`Source root ${o.root} does not exist`);
  if (o.config && !existsSync(o.config)) throw new UsageError(`Configuration ${o.config} does not exist`);
  const diags = new Diagnostics();
  const { file, config, allow } = loadConfig(o.root, o.config);
  const project = new Project({ root: o.root, contracts: existsSync(o.contracts) ? o.contracts : null, diags, config }).run();
  diags.applyAllowList(allow, file ? path.relative(o.root, file) : '.static-allow.json');
  return { project, diags };
}

function selector(o) {
  const wanted = o._.map((p) => {
    const abs = [path.resolve(p), path.resolve(REPO, p), path.resolve(o.root, p)].find((x) => existsSync(x));
    if (!abs) throw new UsageError(`${p} does not exist`);
    return path.relative(o.root, abs);
  });
  return (d) => !wanted.length || wanted.some((w) => w === '' || d.file === w || d.file.startsWith(`${w}/`));
}

function check(o) {
  const select = selector(o);
  const { project, diags } = runProject(o);
  const all = diags.sorted().filter(select);
  const active = all.filter((d) => !d.suppressed);
  const n = (s) => active.filter((d) => d.severity === s).length;
  const summary = { errors: n('error'), warnings: n('warning'), infos: n('info'), suppressed: all.length - active.length, modules: project.modules.length, sqlObjects: project.model.objects.length, displayFiles: project.displays.size, clPrograms: project.cls.length, binderSources: project.binders.length, embeddedStatements: project.modules.reduce((t, m) => t + (m.sql ? m.env.embedded.statements.length : 0), 0) };
  const shown = all.filter((d) => (d.suppressed ? o.suppressed : d.severity !== 'info' || o.info));
  const root = path.relative(process.cwd(), o.root) || '.';
  if (o.json) console.log(JSON.stringify({ notice: NOTICE, root, summary, findings: shown }, null, 1));
  else {
    for (const d of shown) console.log(`${path.join(root, d.file)}:${d.line}:${d.col}: ${d.suppressed ? 'allowed' : d.severity} ${d.rule}: ${d.message}${d.suppressed ? ` [${d.suppressed}]` : ''}`);
    console.log(`${summary.modules} RPG modules with ${summary.embeddedStatements} SQL statements, ${summary.sqlObjects} SQL objects, ${summary.displayFiles} display files, ${summary.clPrograms} CL programs, ${summary.binderSources} binder sources`);
    console.log(`${summary.errors} errors, ${summary.warnings} warnings, ${summary.suppressed} allowed with a reason, ${summary.infos} informational`);
    console.log(NOTICE);
  }
  return summary.errors || (o.strict && summary.warnings) ? 1 : 0;
}

function graph(o) {
  const { project } = runProject(o);
  const g = buildGraph(project);
  console.log(o.json ? JSON.stringify(g, null, 1) : o.mermaid ? renderMermaid(g) : renderText(g));
  return 0;
}

async function runVectors(o) {
  const { runVectorFile } = await import('./src/rpg/vectors.mjs');
  const diags = new Diagnostics();
  const result = runVectorFile({ root: o.root, vectors: o.vectors, select: o._, diags });
  if (o.json) console.log(JSON.stringify(result, null, 1));
  else {
    console.log(result.notice);
    for (const r of result.results) if (r.status !== 'pass') console.log(`${r.status.toUpperCase()} ${r.id}: ${r.detail}`);
    for (const [rule, c] of Object.entries(result.rules)) console.log(`${rule.padEnd(24)} ${String(c.pass).padStart(4)} passed${c.fail ? `, ${c.fail} failed` : ''}${c.skip ? `, ${c.skip} not interpreted` : ''}`);
    console.log(`${result.total} vectors, ${result.passed} passed, ${result.failed} failed, ${result.skipped} not interpreted`);
    console.log(result.notice);
  }
  return result.failed || result.skipped || !result.total ? 1 : 0;
}

const COMMANDS = { check, graph, 'run-vectors': runVectors };

try {
  const [command, ...rest] = process.argv.slice(2);
  const o = parseArgs(rest);
  if (!command || command === 'help' || command === '--help' || o.help) { console.log(USAGE); process.exitCode = command ? 0 : 2; } else if (!COMMANDS[command]) throw new UsageError(`Unknown command ${command}`);
  else process.exitCode = await COMMANDS[command](o);
} catch (e) {
  if (e instanceof UsageError) console.error(`${e.message}\n\n${USAGE}`);
  else console.error(e.stack ?? String(e));
  process.exitCode = 2;
}
