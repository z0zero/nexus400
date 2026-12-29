import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Diagnostics } from '../src/diag.mjs';
import { Project } from '../src/project.mjs';

/** Writes the files to a temporary source tree and returns `use(root)`. */
export function withTree(files, use) {
  const root = mkdtempSync(path.join(tmpdir(), 'rpgcheck-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
    return use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Findings of a source tree, without informational ones. */
export function check(files, { config = {}, contracts = null } = {}) {
  return withTree(files, (root) => {
    const diags = new Diagnostics();
    new Project({ root, diags, config, contracts }).run();
    return diags.sorted().filter((d) => d.severity !== 'info');
  });
}

export const show = (list) => list.map((d) => `${d.file}:${d.line}:${d.col} ${d.severity} ${d.rule} ${d.message}`).join('\n');

/**
 * Proves that each defect is found at its place. The base is clean; every case replaces one text and
 * so adds one defect.
 * @param {string} title
 * @param {{files: Record<string, string>, target: string, config?: any}} base
 * @param {[string, string, string, string, {also?: string[], line?: number}?][]} cases [name, old text, new text, rule, options]
 *   `line` moves the expected line relative to the first line of the new text,
 *   `also` names rules that the same defect breaks, `cascade` accepts any follow-up finding.
 */
export function brokenSnippets(title, base, cases) {
  test(`${title}: the clean source has no findings`, () => {
    assert.equal(show(check(base.files, base)), '');
  });
  for (const [name, from, to, rule, opts = {}] of cases) {
    test(`${title}: ${name}`, () => {
      const file = opts.file ?? base.target;
      const text = base.files[file];
      const at = text.indexOf(from);
      assert.ok(at >= 0, `the base has no ${JSON.stringify(from)}`);
      assert.equal(text.indexOf(from, at + 1), -1, `${JSON.stringify(from)} occurs more than once`);
      const found = check({ ...base.files, [file]: text.replace(from, () => to) }, base);
      const hits = found.filter((d) => d.rule === rule);
      assert.ok(hits.length, `no ${rule}; found:\n${show(found)}`);
      const allowed = new Set([rule, ...(opts.also ?? [])]);
      if (!opts.cascade) assert.deepEqual(found.filter((d) => !allowed.has(d.rule)).map((d) => show([d])), [], 'the defect must not cause findings of other rules');
      const line = text.slice(0, at).split('\n').length + (opts.line ?? 0);
      assert.ok(hits.some((d) => d.file === (opts.in ?? file) && (opts.in || d.line === line)), `expected ${rule} on line ${line}, found:\n${show(hits)}`);
      assert.ok(hits.every((d) => d.line > 0 && d.col > 0));
    });
  }
}
