import assert from 'node:assert/strict';
import path from 'node:path';
import { Diagnostics } from '../../rpgcheck/src/diag.mjs';
import { Project } from '../../rpgcheck/src/project.mjs';
import { isoText, RpgError, text } from '../../rpgcheck/src/rpg/decimal.mjs';
import { withTree } from '../../rpgcheck/test/helpers.mjs';
import { Machine } from '../src/machine.mjs';
import { load, Ref, timestampText } from '../src/memory.mjs';
import { decode, Text } from '../src/text.mjs';

export const REPO = path.resolve(import.meta.dirname, '../../..');

/** A value in a form that a test can write down. */
export function show(v) {
  if (v instanceof Text) return decode(v);
  if (v instanceof Ref) return v.t.dim ? Array.from({ length: v.t.dim }, (_, i) => show(load(v.element(i + 1)))) : v.bytes().toString('hex');
  return { n: () => text(v), d: () => isoText(v.v), z: () => timestampText(v.v) }[v?.k]?.() ?? v;
}

/** Analyses a small source tree. Findings of severity error fail the test, except for the rules in `accept`. */
export function analysed(files, use, accept = []) {
  return withTree(files, (root) => {
    const diags = new Diagnostics();
    const project = new Project({ root, diags });
    project.loadSql();
    project.loadDisplayFiles();
    project.loadRpg();
    assert.deepEqual(diags.items.filter((d) => d.severity === 'error' && !accept.includes(d.rule)).map((d) => `${d.file}:${d.line}:${d.col} ${d.rule} ${d.message}`), []);
    return use(project);
  });
}

const HEADER = '**free\nctl-opt nomain datfmt(*iso) decedit(\'0.\');\n';

/** Source of a module with a procedure `probe` that returns `type`. */
export const probeSource = (type, declarations, calculations, more = '') => `${HEADER}dcl-pr probe ${type} end-pr;\n${more}\ndcl-proc probe export;\n  dcl-pi *n ${type} end-pi;\n${declarations}\n${calculations}\nend-proc;\n`;

/** Result of the procedure `probe`. */
export function probe(type, declarations, calculations, more = '', host = {}) {
  return analysed({ 'src/probe.rpgle': probeSource(type, declarations, calculations, more) }, (p) => show(new Machine(p.modules, host).callExport('probe')));
}

/** Expects a program status, for assert.throws. */
export const status = (code) => (x) => { assert.ok(x instanceof RpgError, String(x.stack)); assert.equal(x.percolated ?? x.status, code, x.message); return true; };
