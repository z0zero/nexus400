import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { mutate, MUTATIONS } from '../../../web/src/pages/parity/mutations.ts';
import { ENGINES, scenarioNames, serverOutcomes } from '../engines.mjs';
import { readJson, Refusal } from '../../evidence/record.mjs';
import { record, summaryOf, verdictOf } from '../run.mjs';

const contract = (id, provenance = 'REFERENCE') => ({ scenario: readJson(`contracts/fixtures/scenarios/${id}.json`), expected: readJson(`contracts/fixtures/expected/${id}.json`), provenance });
/** Has a refusal, journals, single steps and batch runs, so that every change has something to change. */
const PERIODS = contract('SC-027-period-restart');
const from = (provenance, { engine: _, ...rest }) => ({ ...rest, engine: { provenance, name: 'test' } });

const temporary = (work) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nexus400-parity-test-'));
  try { return work(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
};

describe('the verdict on one scenario', () => {
  it('is a match for the expected document and keeps only its digest', () => {
    const result = verdictOf(PERIODS, { document: from('REFERENCE', PERIODS.expected), findings: [] });
    assert.equal(result.verdict, 'MATCH');
    assert.equal(result.actual, result.expected);
    assert.equal(result.document, undefined);
  });

  for (const mutation of MUTATIONS) {
    it(`finds a changed ${mutation} and keeps the document`, () => {
      const { outcome, path: where } = mutate(PERIODS.expected, mutation);
      const result = verdictOf(PERIODS, { document: from('REFERENCE', outcome), findings: [] });
      assert.equal(result.verdict, 'DIFFERS');
      assert.notEqual(result.actual, result.expected);
      assert.deepEqual(result.differences.map((item) => item.path), [where]);
      assert.equal(result.document.scenario, PERIODS.scenario.id);
    });
  }

  it('is no match when the engine itself found something wrong', () => {
    const result = verdictOf(PERIODS, { document: from('REFERENCE', PERIODS.expected), findings: ['two audit records for one command'] });
    assert.equal(result.verdict, 'DIFFERS');
    assert.deepEqual(result.findings, ['two audit records for one command']);
  });

  it('is pending without a document, and different when the run stopped', () => {
    assert.equal(verdictOf(PERIODS).verdict, 'PENDING');
    assert.equal(verdictOf(PERIODS, { pending: 'away' }).reason, 'away');
    assert.equal(verdictOf(PERIODS, { failed: 'stopped in step 2' }).verdict, 'DIFFERS');
  });

  it('refuses the document of another engine', () => {
    const native = { ...PERIODS, provenance: ENGINES.native.provenance };
    assert.throws(() => verdictOf(native, { document: from('REFERENCE', PERIODS.expected), findings: [] }), Refusal);
    const { engine: _, ...unnamed } = PERIODS.expected;
    assert.throws(() => verdictOf(native, { document: unnamed, findings: [] }), Refusal);
    const standIn = { ...PERIODS, provenance: ENGINES['stand-in'].provenance };
    assert.throws(() => verdictOf(standIn, { document: from('NATIVE', PERIODS.expected), findings: [] }), Refusal);
    assert.equal(verdictOf(standIn, { document: unnamed, findings: [] }).verdict, 'MATCH');
  });

  it('counts every verdict once', () => {
    assert.deepEqual(summaryOf([{ verdict: 'MATCH' }, { verdict: 'PENDING' }, { verdict: 'DIFFERS' }, { verdict: 'MATCH' }]), { scenarios: 4, match: 2, differs: 1, pending: 1 });
  });
});

describe('the files of a server', () => {
  const summary = (provenance, ...scenarios) => ({ provenance, engine: 'test', version: '1', finishedAt: '2026-01-30T08:00:00.123Z', scenarios });

  it('are read with their verdicts, and a pending scenario has no document', () => temporary((directory) => {
    writeFileSync(path.join(directory, 'summary.json'), JSON.stringify(summary('NATIVE', { scenario: 'SC-1', verdict: 'MATCH', details: [] }, { scenario: 'SC-2', verdict: 'DIFFERENT', details: ['step 1'] }, { scenario: 'SC-3', verdict: 'PENDING', details: ['Engine unavailable: away'] })));
    for (const name of ['SC-1', 'SC-2']) writeFileSync(path.join(directory, `${name}.json`), JSON.stringify({ scenario: name }));
    const { outcomes, finishedAt } = serverOutcomes(directory, 'NATIVE');
    assert.equal(finishedAt, '2026-01-30T08:00:00+00:00');
    assert.deepEqual([...outcomes.values()], [{ document: { scenario: 'SC-1' }, findings: [] }, { document: { scenario: 'SC-2' }, findings: ['step 1'] }, { pending: 'Engine unavailable: away' }]);
  }));

  it('are refused when another engine wrote them or nothing did', () => temporary((directory) => {
    assert.throws(() => serverOutcomes(directory, 'NATIVE'), Refusal);
    writeFileSync(path.join(directory, 'summary.json'), JSON.stringify(summary('REFERENCE')));
    assert.throws(() => serverOutcomes(directory, 'NATIVE'), /made by REFERENCE, not by NATIVE/);
  }));
});

it('leaves an IBM i that is not configured pending in every scenario', () => temporary((directory) => {
  const before = { ...process.env };
  delete process.env.NEXUS_NATIVE_HOST;
  delete process.env.NEXUS_NATIVE_USER;
  try {
    const { verdict, summary, results, product, engineCommand } = record('native', { evidence: directory, commit: 'test' });
    assert.equal(verdict, 'PENDING');
    assert.deepEqual(summary, { scenarios: scenarioNames().length, match: 0, differs: 0, pending: scenarioNames().length });
    assert.ok(results.every(({ actual, reason }) => actual === undefined && /NEXUS_NATIVE_HOST and NEXUS_NATIVE_USER are not set/.test(reason)));
    assert.equal(product, null);
    assert.equal(engineCommand, null);
    assert.deepEqual(readdirSync(directory), ['parity']);
  } finally {
    Object.assign(process.env, before);
  }
}));

it('gives the stand-in a class of its own', () => {
  assert.equal(ENGINES['stand-in'].evidenceClass, 'INTERPRETED_STAND_IN');
  assert.deepEqual(Object.values(ENGINES).filter(({ evidenceClass }) => evidenceClass === 'NATIVE').length, 1);
});
