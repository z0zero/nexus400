#!/usr/bin/env node
// Compares the build steps of NXBUILD with the dependency graph of sourceorbit and writes order.txt.
//
// Usage: node native/ibmi/build/check-order.mjs [--check] [--so PATH]
//
//   --check    write nothing, fail when order.txt is out of date
//   --so PATH  sourceorbit command, default: so on the PATH (npm package @ibm/sourceorbit)
//
// Fails when a source has no build step, a step comes before an object it needs, a service program
// is bound from other modules than the graph shows, or a reference cannot be resolved.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const ORDER = path.join(HERE, 'order.txt');
const SOURCES = ['qsqlsrc', 'qrpgleref', 'qrpglesrc', 'qddssrc', 'qclsrc', 'qsrvsrc', 'tests'];

const OUTSIDE = {
  NXBUILD: 'compiled by build.sh, it runs the build',
  NXCLEAN: 'compiled by build.sh into another library, it deletes this one',
  NXSPIKE: 'compiled by build.sh spike, before anything else',
  NXFIXT: 'loaded by NXTEST before the scenarios run',
};
const EXTERNAL = {
  QMHSNDPM: 'system API',
  QMHRMVPM: 'system API',
  QC3CRTAX: 'system API',
  QC3CALHA: 'system API',
  QC3DESAX: 'system API',
  QCMDEXC: 'system API',
  JSON_TABLE: 'table function of Db2 for i, read as a table name',
  FAULTNAME: 'variable of DTAARA, read as an object name',
  BUILDNAME: 'variable of DTAARA, read as an object name',
  RUNLOCKNAME: 'variable of DTAARA, read as an object name',
  NXGATEPROGRAM: 'variable of EXTPGM, read as an object name',
  NXDUEPROGRAM: 'variable of EXTPGM, read as an object name',
  NXSUBMITPROGRAM: 'variable of EXTPGM, read as an object name',
  SCREENPROGRAM: 'variable of EXTPGM, read as an object name',
};

const problems = [];
const args = process.argv.slice(2);
const check = args.includes('--check');
const at = args.indexOf('--so');
const command = at >= 0 ? args[at + 1] : 'so';

/** Joins continued lines and drops comments. A + drops the blanks before the next text. */
function clCommands(file) {
  const text = readFileSync(path.join(ROOT, 'qclsrc', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return text.replace(/\+\n\s*/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
}

function buildSteps() {
  const steps = [];
  const add = (type, name, source, modules) => steps.push({ type, name, source, modules });
  let dir = 'qrpglesrc';
  let src = '';
  let obj = '';
  for (const c of clCommands('nxbuild.pgm.clle')) {
    if (/^SUBR\b/.test(c)) break;
    const set = /^CHGVAR\s+VAR\(&(DIR|SRC|OBJ)\) VALUE\('([^']+)'\)/.exec(c);
    if (set) { if (set[1] === 'DIR') dir = set[2]; else if (set[1] === 'SRC') src = set[2]; else obj = set[2]; continue; }
    const sub = /^CALLSUBR\s+SUBR\((\w+)\)/.exec(c)?.[1];
    if (sub === 'SQLMOD' || sub === 'RPGMOD') add('MODULE', obj, `${dir}/${src}`);
    else if (sub === 'SCREEN') { add('MODULE', obj, `${dir}/${src}`); add('PGM', obj, `${dir}/${src}`, [obj, 'NXSCREEN']); }
    else if (sub === 'DISPLAY') add('FILE', obj, `qddssrc/${src}`);
    else if (sub === 'TESTPGM') add('PGM', obj, `${dir}/${src}`, [obj, 'NXTSTEP', 'NXTFACT']);
    else if (sub === 'CLPGM') add('PGM', obj, `qclsrc/${src}`, []);
    const script = /^RUNSQLSTM\s+SRCSTMF\('(tests\/[^']+)'\)/.exec(c)?.[1];
    if (script) add('SQL', path.basename(script).replace(/\..*$/, '').toUpperCase(), script);
    if (/^CALL\s+PGM\(&PGMLIB\/NXDDL\)/.test(c)) {
      const list = readFileSync(path.join(ROOT, 'qsqlsrc/install-order.txt'), 'utf8').split('\n').map((l) => l.trim());
      for (const f of list) if (f && !f.startsWith('#')) add('SQL', f.replace(/\..*$/, '').toUpperCase(), `qsqlsrc/${f}`);
    }
    const create = /^(CRTSRVPGM|CRTPGM|CRTBNDCL|CRTRPGMOD)\s+(?:SRVPGM|PGM|MODULE)\(&PGMLIB\/(\w+)\)/.exec(c);
    if (!create) continue;
    const modules = [...(/\bMODULE\(([^)]*)\)/.exec(c)?.[1] ?? '').matchAll(/&PGMLIB\/(\w+)/g)].map((m) => m[1]);
    const stmf = /SRCSTMF\('([^']+)'\)/.exec(c)?.[1];
    const bound = [...(/BNDSRVPGM\((.*?\))\)/.exec(c)?.[1] ?? '').matchAll(/&PGMLIB\/(\w+)/g)].map((m) => m[1]);
    const type = { CRTSRVPGM: 'SRVPGM', CRTRPGMOD: 'MODULE' }[create[1]] ?? 'PGM';
    add(type, create[2], stmf ?? steps.find((s) => s.type === 'MODULE' && s.name === create[2])?.source, create[1] === 'CRTRPGMOD' ? undefined : modules);
    steps.at(-1).bound = bound;
  }
  return steps;
}

function graph() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nx-order-'));
  try {
    for (const s of SOURCES) cpSync(path.join(ROOT, s), path.join(dir, s), { recursive: true });
    execFileSync(command, ['-bf', 'json'], { cwd: dir, stdio: 'pipe' });
    const file = path.join(dir, 'sourceorbit.json');
    if (!existsSync(file)) throw new Error('sourceorbit wrote no sourceorbit.json');
    return JSON.parse(readFileSync(file, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const steps = buildSteps();
const position = new Map();
steps.forEach((s, i) => { const key = `${s.type === 'MODULE' ? 'M' : 'O'}:${s.source}`; if (!position.has(key)) position.set(key, i); });

// sourceorbit reads one object per SQL source. The scripts of the tests create several.
const scripted = new Map();
steps.forEach((s, i) => {
  if (s.type !== 'SQL' || !s.source.startsWith('tests/')) return;
  const tables = readFileSync(path.join(ROOT, s.source), 'utf8').matchAll(/^create or replace table (\w+)(?: for system name (\w+))?/gm);
  for (const [, name, systemName] of tables) for (const n of [name, systemName]) if (n) scripted.set(n, i);
});
const inScript = (name, file) => file.startsWith('tests/') && scripted.has(name);

let so;
try {
  so = graph();
} catch (e) {
  console.error(`sourceorbit could not run (${command}): ${e.message}`);
  process.exit(2);
}
const byName = new Map(so.targets.map((t) => [`${t.systemName}.${t.type}`, t]));

for (const t of so.targets) {
  if (!t.relativePath || OUTSIDE[t.systemName]) continue;
  const mine = position.get(`${t.type === 'MODULE' ? 'M' : 'O'}:${t.relativePath}`);
  if (mine === undefined) { problems.push(`${t.relativePath} has no build step`); continue; }
  for (const d of t.deps) {
    // A call to another program is resolved at run time. The other kinds are needed to create the object.
    if (d.type === 'PGM') continue;
    if (d.type === 'FILE' && inScript(d.systemName, t.relativePath)) {
      if (scripted.get(d.systemName) > mine) problems.push(`${t.relativePath} is built before the script that creates ${d.systemName}`);
      continue;
    }
    const dep = byName.get(`${d.systemName}.${d.type}`);
    if (!dep?.relativePath) { problems.push(`${t.relativePath}: ${d.systemName}.${d.type} has no source`); continue; }
    const before = position.get(`${d.type === 'MODULE' ? 'M' : 'O'}:${dep.relativePath}`);
    if (before === undefined || before > mine) problems.push(`${t.relativePath} is built before ${dep.relativePath}`);
  }
  if (t.type === 'SRVPGM') {
    const bound = steps[mine].modules;
    const wanted = t.deps.filter((d) => d.type === 'MODULE').map((d) => d.systemName);
    // A module without exports serves the others. It lies next to them, and rpgcheck proves its use.
    const folder = (name) => path.dirname(steps.find((s) => s.type === 'MODULE' && s.name === name)?.source ?? '');
    const missing = wanted.filter((m) => !bound.includes(m));
    const foreign = bound.filter((m) => !wanted.includes(m) && folder(m) !== folder(wanted[0]));
    if (missing.length) problems.push(`${t.systemName}: NXBUILD does not bind ${missing.join()}, which exports symbols`);
    if (foreign.length) problems.push(`${t.systemName}: NXBUILD binds ${foreign.join()} from another folder`);
  }
}
steps.forEach((s, i) => {
  for (const m of s.modules ?? []) if (!steps.slice(0, i + 1).some((x) => x.type === 'MODULE' && x.name === m)) problems.push(`${s.name} binds module ${m} before it exists`);
  for (const b of s.bound ?? []) if (!steps.slice(0, i).some((x) => x.type === 'SRVPGM' && x.name === b)) problems.push(`${s.name} binds service program ${b} before it exists`);
  if (!s.source || !existsSync(path.join(ROOT, s.source))) problems.push(`${s.name}: source ${s.source} does not exist`);
});
for (const file of readdirSync(path.join(ROOT, 'qclsrc'))) {
  const name = file.replace(/\..*$/, '').toUpperCase();
  if (!OUTSIDE[name] && !steps.some((s) => s.source === `qclsrc/${file}`)) problems.push(`qclsrc/${file} has no build step`);
}

const known = new Set();
for (const [file, list] of Object.entries(so.messages ?? {})) {
  for (const m of list) {
    const name = /No object found for reference '(?:QSYS\/)?([^']+)'/.exec(m.text ?? m.message ?? '')?.[1];
    if (!name || inScript(name, file)) continue;
    if (EXTERNAL[name]) known.add(name); else problems.push(`${file}: reference ${name} is not resolved`);
  }
}

const text = `# Generated by native/ibmi/build/check-order.mjs from qclsrc/nxbuild.pgm.clle. Do not edit.
# Every step was compared with the dependency graph of sourceorbit. This is not a compiler result.
${steps.map((s, i) => `${String(i + 1).padStart(3)} ${s.type.padEnd(6)} ${s.name.padEnd(10)} ${s.source}`).join('\n')}
`;
if (check) {
  if (!existsSync(ORDER) || readFileSync(ORDER, 'utf8') !== text) problems.push('order.txt is out of date');
} else if (!problems.length) writeFileSync(ORDER, text);

for (const p of [...new Set(problems)]) console.error(p);
if (problems.length) { console.error(`${new Set(problems).size} problems`); process.exit(1); }
console.log(`${steps.length} build steps agree with ${so.targets.length} sourceorbit targets.`);
console.log(`References outside the project: ${[...known].sort().map((n) => `${n} (${EXTERNAL[n]})`).join(', ')}.`);
