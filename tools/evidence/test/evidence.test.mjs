import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accepts } from '../data.mjs';
import { claimOf, contradictions, untraceable } from '../index.mjs';
import { contractDigest, digestOf, output, ROOT } from '../record.mjs';
import { fromMaven, fromPlaywright, fromTap, fromUnittest, fromVitest } from '../tests.mjs';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const expected = new Map([['SC-1', A], ['SC-2', B]]);
const none = { expected, documentsOf: () => undefined };
const parity = (engine, evidenceClass, results, verdict, summary) => ({ evidence: 'parity', engine, evidenceClass, verdict, summary, results });
const matching = [{ scenario: 'SC-1', expected: A, actual: A, verdict: 'MATCH' }, { scenario: 'SC-2', expected: B, actual: B, verdict: 'MATCH' }];
const allMatch = { scenarios: 2, match: 2, differs: 0, pending: 0 };

describe('an evidence file that contradicts itself', () => {
  it('is not found when everything fits', () => {
    assert.deepEqual(contradictions(parity('reference', 'REFERENCE', matching, 'MATCH', allMatch), none), []);
  });

  it('is found when a match has another digest or another expected document', () => {
    const [first, second] = matching;
    assert.deepEqual(contradictions(parity('reference', 'REFERENCE', [first, { ...second, actual: A }], 'MATCH', allMatch), none), ['SC-2 matches with another digest']);
    assert.deepEqual(contradictions(parity('reference', 'REFERENCE', [first, { ...second, expected: A, actual: A }], 'MATCH', allMatch), none), ['SC-2 was compared with another expected document']);
  });

  it('is found when the summary was typed', () => {
    const pending = [matching[0], { scenario: 'SC-2', expected: B, verdict: 'PENDING', reason: 'away' }];
    assert.deepEqual(contradictions(parity('reference', 'REFERENCE', pending, 'MATCH', allMatch), none), ['the summary is not that of its results']);
    assert.deepEqual(contradictions(parity('reference', 'REFERENCE', matching.slice(1), 'MATCH', { ...allMatch, scenarios: 1, match: 1 }), none), ['the scenarios are not those of the contract']);
  });

  it('is found when the interpreted source is called native', () => {
    assert.deepEqual(contradictions(parity('stand-in', 'NATIVE', matching, 'MATCH', allMatch), none), ['stand-in cannot give evidence of the class NATIVE']);
  });

  it('is found when an IBM i result has no documents, those of another engine, or others', () => {
    const native = { ...parity('native', 'NATIVE', matching, 'MATCH', allMatch), documents: 'evidence/native/x/parity' };
    assert.deepEqual(contradictions(native, none), ['the documents of the IBM i are missing']);
    assert.deepEqual(contradictions(native, { expected, documentsOf: () => ({ provenance: 'REFERENCE', digests: expected }) }), ['the documents of the IBM i are missing']);
    assert.deepEqual(contradictions(native, { expected, documentsOf: () => ({ provenance: 'NATIVE', digests: new Map([['SC-1', A], ['SC-2', A]]) }) }), ['SC-2 has another document in evidence/native/x/parity']);
    assert.deepEqual(contradictions(native, { expected, documentsOf: () => ({ provenance: 'NATIVE', digests: expected }) }), []);
  });

  it('is found when a check failed and the file says passed', () => {
    assert.equal(contradictions({ evidence: 'recovery', passed: true, checks: [{ passed: false }] }, none).length, 1);
    assert.equal(contradictions({ evidence: 'recovery', passed: false, checks: [{ passed: false }] }, none).length, 0);
  });
});

it('takes class and result from the file', () => {
  assert.deepEqual(claimOf({ evidence: 'recovery', executionMode: 'REFERENCE', passed: false, commit: 'c', finishedAt: 't' }), { evidence: 'recovery', evidenceClass: 'REFERENCE', result: 'FAILED', finishedAt: 't', commit: 'c' });
  assert.equal(claimOf({ summary: 1 }), null);
});

describe('an evidence file that does not say what it tested', () => {
  const whole = { evidence: 'recovery', sources: ['server'], digests: { contracts: A, sources: B } };

  it('is a problem, because nobody can tell when it is out of date', () => {
    assert.deepEqual(untraceable(whole), []);
    for (const part of [{ sources: undefined }, { sources: [] }, { digests: undefined }, { digests: { contracts: A } }, { digests: { sources: B } }]) assert.deepEqual(untraceable({ ...whole, ...part }), ['it does not say with which files it was made'], JSON.stringify(part));
  });

  it('is not written by the scripts of the reference mode, which count like the other tools', () => {
    const paths = ['deploy', 'compose.yaml', 'contracts/catalog'];
    const code = `import json, sys; sys.path.insert(0, 'tools/evidence'); import evidence; print(json.dumps([evidence.digest_of(${JSON.stringify(paths)}), evidence.tested(${JSON.stringify(paths)})]))`;
    const [digest, tested] = JSON.parse(output('python3', ['-B', '-c', code], { cwd: ROOT }));
    assert.equal(digest, digestOf(paths));
    assert.deepEqual(tested, { digests: { contracts: contractDigest(), sources: digest }, sources: paths });
    assert.deepEqual(untraceable(tested), []);
  });
});

describe('the numbers of a test report', () => {
  it('come from TAP', () => {
    assert.deepEqual(fromTap('1..4\n# tests 14\n# suites 2\n# pass 11\n# fail 1\n# cancelled 0\n# skipped 2\n# todo 0\n'), { tests: 14, passed: 11, failed: 1, skipped: 2 });
  });

  it('come from unittest, and from nothing else', () => {
    assert.deepEqual(fromUnittest('.....\nRan 34 tests in 20.1s\n\nOK (skipped=1)\n'), { tests: 34, passed: 33, failed: 0, skipped: 1 });
    assert.deepEqual(fromUnittest('Ran 34 tests in 20.1s\n\nFAILED (failures=1, errors=2)'), { tests: 34, passed: 31, failed: 3, skipped: 0 });
    assert.equal(fromUnittest('ModuleNotFoundError'), undefined);
  });

  it('come from Vitest, Playwright and Maven', () => {
    assert.deepEqual(fromVitest({ numTotalTests: 10, numFailedTests: 1, numPendingTests: 2, numTodoTests: 0 }), { tests: 10, passed: 7, failed: 1, skipped: 2 });
    assert.deepEqual(fromPlaywright({ stats: { expected: 5, unexpected: 1, flaky: 1, skipped: 2 } }), { tests: 9, passed: 5, failed: 2, skipped: 2 });
    assert.deepEqual(fromMaven(['<?xml?><testsuite name="A" time="1" tests="5" errors="1" skipped="1" failures="0">', '<testsuite tests="2" errors="0" skipped="0" failures="0">']), { tests: 7, passed: 5, failed: 1, skipped: 1 });
  });
});

describe('the data profiles', () => {
  const sizes = ['--customers=20000', '--accounts=30000', '--transactions=300000'];

  it('take all three sizes for stress and none for a fixed profile', () => {
    assert.ok(accepts('large', []) && accepts('large', ['--batches']) && accepts('stress', sizes) && accepts('stress', ['--batches', ...sizes]));
    assert.ok(!accepts('stress', []) && !accepts('stress', sizes.slice(1)) && !accepts('stress', [...sizes, sizes[0]]) && !accepts('stress', ['--customers=many', ...sizes.slice(1)]));
    assert.ok(!accepts('demo', sizes) && !accepts('demo', ['--memory=1g']) && !accepts('huge', []));
  });
});
