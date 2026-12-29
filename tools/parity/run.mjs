#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalOutcome, compareOutcomes, unmet } from '../../web/src/pages/parity/compare.ts';
import { ENGINES, nativeDocuments, scenarioNames } from './engines.mjs';
import { heading, now, output, readJson, Refusal, ROOT, save, sha256 } from '../evidence/record.mjs';

const USAGE = `Usage: node tools/parity/run.mjs ENGINE...

  Runs all scenarios of contracts/fixtures/scenarios on an engine, compares what came out with contracts/fixtures/expected
  and writes evidence/parity/ENGINE.json.

  ENGINE              ${Object.keys(ENGINES).join(', ')} or all
  --beside DIRECTORY  for native: keep the documents in DIRECTORY/parity, beside the logs of the build in evidence/native/TIME
  --from DIRECTORY    for native: read a run that the server made there, as server/docs/native-mode.md describes it
  --out DIRECTORY     another directory than evidence

Exit codes: 0 every scenario of every engine matches, 1 a scenario differs, 2 wrong usage or a run that could not be recorded,
3 none differs and some are pending.
`;

/** The comparison is part of what is tested. */
export const COMPARISON = ['contracts', 'tools/parity/run.mjs', 'tools/parity/engines.mjs', 'web/src/pages/parity/compare.ts'];

const textOf = ({ path: where, expected, actual }) => `${where}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;

/** One scenario of one engine. Only a document that differs is kept: a matching one is the expected document. */
export function verdictOf({ scenario, expected, provenance }, outcome = { pending: 'The engine reported nothing for this scenario' }) {
  const wanted = sha256(canonicalOutcome(expected));
  const result = { scenario: scenario.id, expected: wanted };
  if (outcome.pending) return { ...result, verdict: 'PENDING', reason: outcome.pending };
  if (outcome.failed) return { ...result, verdict: 'DIFFERS', findings: [outcome.failed] };
  const { document, findings } = outcome;
  if (document.engine?.provenance !== provenance) throw new Refusal(`${scenario.id}: the document comes from ${document.engine?.provenance ?? 'an unnamed engine'}, not from ${provenance ?? 'the stand-in'}`);
  const actual = sha256(canonicalOutcome(document));
  const differences = compareOutcomes(expected, document);
  if ((actual === wanted) !== (differences.length === 0)) throw new Error(`${scenario.id}: digest and comparison disagree`);
  const broken = unmet(scenario, document);
  if (!differences.length && !findings.length && !broken.length) return { ...result, actual, verdict: 'MATCH' };
  return { ...result, actual, verdict: 'DIFFERS', differences, findings: [...findings, ...broken.map(textOf)], document };
}

const countOf = (results, wanted) => results.filter(({ verdict }) => verdict === wanted).length;

export function summaryOf(results) {
  return { scenarios: results.length, match: countOf(results, 'MATCH'), differs: countOf(results, 'DIFFERS'), pending: countOf(results, 'PENDING') };
}

/** The commit of a run that was made before, and only when nothing that it tested has changed since. */
function commitOfDocuments(directory, sources) {
  const commit = readFileSync(path.join(directory, 'commit.txt'), 'utf8').trim();
  if (output('git', ['diff', '--name-only', commit, '--', ...sources])) throw new Refusal(`${commit} is not the version of this checkout. Check out that commit first.`);
  return commit;
}

/** Runs an engine, or reads the documents of a native run in directory `from`, and writes the result. */
export function record(name, { evidence, from, beside, commit }) {
  const engine = ENGINES[name];
  const sources = [...engine.sources, ...COMPARISON];
  const start = heading(sources, { commit: from ? commitOfDocuments(from, sources) : commit });
  const missing = from ? [] : (engine.missing?.() ?? []);
  const reason = `Not configured: ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set`;
  const made = from ? nativeDocuments(from) : missing.length ? {} : engine.run({ commit: start.commit, evidence, beside });
  const results = scenarioNames().map((id) => {
    const contract = { scenario: readJson(`contracts/fixtures/scenarios/${id}.json`), expected: readJson(`contracts/fixtures/expected/${id}.json`), provenance: engine.provenance };
    return verdictOf(contract, missing.length ? { pending: reason } : made.outcomes.get(id));
  });
  const summary = summaryOf(results);
  const document = {
    evidence: 'parity', engine: name, evidenceClass: engine.evidenceClass, verdict: summary.differs ? 'DIFFERS' : summary.pending ? 'PENDING' : 'MATCH',
    ...start, finishedAt: from ? made.finishedAt : now(), command: `node tools/parity/run.mjs ${name}${from ? ` --from ${made.documents}` : ''}`,
    engineCommand: made.command ?? null, product: made.product ?? null, documents: made.documents, environment: { ...(from ? {} : start.environment), ...made.environment }, summary, results,
  };
  if (from) delete document.startedAt;
  save(path.join(evidence, 'parity', `${name}.json`), document);
  return document;
}

function main() {
  let args;
  try { args = parseArgs({ allowPositionals: true, options: { from: { type: 'string' }, beside: { type: 'string' }, out: { type: 'string', default: path.join(ROOT, 'evidence') } } }); } catch (e) { console.error(`${e.message}\n${USAGE}`); return 2; }
  const names = args.positionals.includes('all') ? Object.keys(ENGINES) : args.positionals;
  const from = args.values.from && path.resolve(args.values.from);
  const beside = args.values.beside && path.resolve(args.values.beside);
  if (!names.length || names.some((name) => !Object.hasOwn(ENGINES, name)) || ((from || beside) && names.join() !== 'native')) { console.error(USAGE); return 2; }
  const verdicts = [];
  for (const name of names) {
    try {
      const { verdict, summary, results, evidenceClass } = record(name, { evidence: path.resolve(args.values.out), from, beside });
      for (const { scenario, differences = [], findings = [] } of results.filter((result) => result.verdict === 'DIFFERS')) {
        console.log(`DIFFERS ${scenario}`);
        for (const text of [...findings, ...differences.map(textOf)].slice(0, 20)) console.log(`    ${text}`);
      }
      console.log(`${name} (${evidenceClass}): ${verdict}, ${summary.match} of ${summary.scenarios} match, ${summary.differs} differ, ${summary.pending} pending`);
      verdicts.push(verdict);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      console.error(`${name}: ${e.message}`);
      return 2;
    }
  }
  return verdicts.includes('DIFFERS') ? 1 : verdicts.includes('PENDING') ? 3 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
