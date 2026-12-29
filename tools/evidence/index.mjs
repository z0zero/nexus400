#!/usr/bin/env node
/**
 * Writes evidence/index.json from the evidence files: every file with its SHA-256 and what it says about itself, and the
 * scenarios of the contract. The dashboard of the web application reads it.
 *
 *   node tools/evidence/index.mjs            writes the index
 *   node tools/evidence/index.mjs --check    ends with 1 when the index is not the one the files give, or when a file contradicts
 *                                            itself or does not say what it tested
 *   node tools/evidence/index.mjs --strict   also ends with 1 when something was changed after it was tested
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalOutcome } from '../../web/src/pages/parity/compare.ts';
import { ENGINES } from '../parity/engines.mjs';
import { summaryOf } from '../parity/run.mjs';
import { contractDigest, digestOf, output, readJson, ROOT, sha256 } from './record.mjs';

const INDEX = 'evidence/index.json';
const listed = (...patterns) => output('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...patterns]).split('\n').filter((file) => file && existsSync(path.join(ROOT, file))).sort();

/** What a file claims about itself. A file of another form, such as a log, only has its digest. */
export function claimOf(document) {
  if (typeof document?.evidence !== 'string') return null;
  const result = document.verdict ?? (typeof document.passed === 'boolean' ? (document.passed ? 'PASSED' : 'FAILED') : null);
  return { evidence: document.evidence, evidenceClass: document.evidenceClass ?? document.executionMode ?? null, result, finishedAt: document.finishedAt ?? null, commit: document.commit ?? null };
}

/** Without the files it tested and their digest nobody can tell whether a claim still holds. */
export function untraceable({ sources, digests }) {
  return sources?.length && digests?.sources && digests.contracts ? [] : ['it does not say with which files it was made'];
}

/** Places where a file contradicts itself, the contract or the documents it names. Nobody can type a match by hand. */
export function contradictions(document, { expected, documentsOf }) {
  if (document.evidence !== 'parity') {
    if (typeof document.passed !== 'boolean' || !Array.isArray(document.checks)) return [];
    return document.passed === document.checks.every(({ passed }) => passed) ? [] : ['the result is not that of its checks'];
  }
  const engine = ENGINES[document.engine];
  if (!engine) return [`${document.engine} is no engine`];
  const { results, summary, verdict } = document;
  const counts = summaryOf(results);
  const wrong = [];
  if (document.evidenceClass !== engine.evidenceClass) wrong.push(`${document.engine} cannot give evidence of the class ${document.evidenceClass}`);
  if (JSON.stringify(counts) !== JSON.stringify(summary) || verdict !== (counts.differs ? 'DIFFERS' : counts.pending ? 'PENDING' : 'MATCH')) wrong.push('the summary is not that of its results');
  for (const { scenario, verdict: one, expected: wanted, actual } of results) {
    if (one === 'MATCH' && actual !== wanted) wrong.push(`${scenario} matches with another digest`);
    if (one === 'PENDING' && actual !== undefined) wrong.push(`${scenario} is pending and has a document`);
    if (expected && expected.get(scenario) !== wanted) wrong.push(`${scenario} was compared with another expected document`);
  }
  if (expected && results.map(({ scenario }) => scenario).join() !== [...expected.keys()].join()) wrong.push('the scenarios are not those of the contract');
  if (engine.provenance === 'NATIVE' && counts.pending < counts.scenarios) {
    const found = documentsOf(document.documents);
    if (found?.provenance !== 'NATIVE') wrong.push('the documents of the IBM i are missing');
    else for (const { scenario, actual } of results) if (actual !== undefined && found.digests.get(scenario) !== actual) wrong.push(`${scenario} has another document in ${document.documents}`);
  }
  return wrong;
}

const digests = (directory, names) => new Map(names.map((name) => [name, `${directory}/${name}.json`]).filter(([, file]) => existsSync(path.join(ROOT, file))).map(([name, file]) => [name, sha256(canonicalOutcome(readJson(file)))]));

function build() {
  const contracts = contractDigest();
  const scenarios = listed('contracts/fixtures/scenarios/SC-*.json').map(readJson).map(({ id, title, tags, steps }) => ({ id, title, tags, steps: steps.length }));
  const names = scenarios.map(({ id }) => id);
  const expected = digests('contracts/fixtures/expected', names);
  const documentsOf = (directory) => (directory && existsSync(path.join(ROOT, directory, 'summary.json')) ? { provenance: readJson(`${directory}/summary.json`).provenance, digests: digests(directory, names) } : undefined);
  const wrong = [];
  const changed = [];
  const files = listed('evidence').filter((file) => file !== INDEX && !file.endsWith('.md')).map((file) => {
    const data = readFileSync(path.join(ROOT, file));
    const entry = { path: file, bytes: data.length, sha256: sha256(data) };
    const document = file.endsWith('.json') ? JSON.parse(data) : null;
    const claim = claimOf(document);
    if (!claim) return entry;
    const unknown = untraceable(document);
    const current = document.digests?.contracts === contracts;
    wrong.push(...[...unknown, ...contradictions(document, { expected: current ? expected : undefined, documentsOf })].map((text) => `${file}: ${text}`));
    if (unknown.length) return { ...entry, ...claim };
    if (digestOf(document.sources) !== document.digests.sources) changed.push(file);
    return { ...entry, ...claim, contract: current ? 'CURRENT' : 'OLDER' };
  });
  return { index: { note: 'Written by node tools/evidence/index.mjs from the evidence files. Do not edit.', contracts, scenarios, files }, wrong, changed };
}

function main(options) {
  if (options.some((option) => option !== '--check' && option !== '--strict')) { console.error('Usage: node tools/evidence/index.mjs [--check] [--strict]'); return 2; }
  const { index, wrong, changed } = build();
  const text = `${JSON.stringify(index, null, 1)}\n`;
  const file = path.join(ROOT, INDEX);
  if (!options.length) writeFileSync(file, text);
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) wrong.push(`${INDEX} is not up to date. Run node tools/evidence/index.mjs`);
  for (const one of wrong) console.error(one);
  for (const one of changed) console.log(`${one}: something it tested has changed since. Repeat the run for a release.`);
  console.log(`${index.files.length} evidence files, ${wrong.length} problems, ${changed.length} tested an earlier version`);
  return wrong.length || (options.includes('--strict') && changed.length) ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
