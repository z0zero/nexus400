import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { differences } from '../../../web/src/pages/parity/compare.ts';
import { comparable, EXPLANATIONS, OWN, ranked } from '../../../web/e2e-server/comparable.ts';
import { ROOT } from '../../evidence/record.mjs';
import { answersOf, leftOut, NOT_ASKED } from '../answers.mjs';

const found = (left, right) => differences(comparable(ranked(left)), comparable(ranked(right))).map(({ path }) => path);

describe('the comparison of complete answers', () => {
  it('counts only the order of numbers, because a rolled back command leaves a gap', () => {
    assert.deepEqual(found({ first: 'NX40001', second: 'NX40002' }, { first: 'NX40001', second: 'NX40007' }), []);
    assert.deepEqual(found({ first: 'NX40001', second: 'NX40002' }, { first: 'NX40007', second: 'NX40001' }), ['first', 'second']);
  });

  it('needs a clock value where the other has one, but not the same', () => {
    assert.deepEqual(found({ startedAt: '2026-01-30T08:00:00+07:00' }, { startedAt: '2026-01-30T09:00:00+07:00' }), []);
    assert.deepEqual(found({ startedAt: '2026-01-30T08:00:00+07:00' }, { startedAt: null }), ['startedAt']);
  });

  it('leaves the words of an explanation to the engine, but not the field and the narrative', () => {
    const answer = (detail, field, narrative) => ({ error: { symbol: 'VALIDATION_FAILED', field, detail }, narrative });
    assert.deepEqual(found(answer('One text', 'amount', 'Rent'), answer(null, 'amount', 'Rent')), []);
    assert.deepEqual(found(answer('One text', 'amount', 'Rent'), answer('One text', null, 'Rent for May')), ['error.field', 'narrative']);
  });

  it('sees a rule that a reader may not see, and a message of an adapter that never answered', () => {
    const flagged = (detail) => ({ events: [{ type: 'POSTED', detail: null }, { type: 'RISK_FLAGGED', detail }] });
    assert.deepEqual(found(flagged('R02'), flagged(null)), ['events[1].detail']);
    assert.deepEqual(found({ adapterMessage: null }, { adapterMessage: 'Accepted' }), ['adapterMessage']);
  });

  it('says what it leaves out: every field that is not compared, and every query that is not asked', async () => {
    const text = leftOut('simulation');
    for (const name of [...OWN, ...EXPLANATIONS, ...NOT_ASKED]) assert.match(text, new RegExp(`\\b${name}\\b`));
    assert.match(leftOut('interpreted'), /every query/);
    const asked = new Set();
    const row = { businessDate: '2026-01-30', reference: 'NX1', approvalId: 'AP1', accountNo: '001', cifNo: '1', runId: 'BR1' };
    const read = async (_, resource) => { asked.add(resource); return { ...row, items: [{ ...row }], total: 1 }; };
    await answersOf({ read }, { steps: [{ actor: 'TELLER01', requestKey: 'key-0001' }] });
    const paths = readFileSync(path.join(ROOT, 'contracts/openapi/nexus400.yaml'), 'utf8').split('\n  /api/v1/').slice(1);
    const queries = paths.filter((text) => text.includes('\n    get:\n')).map((text) => text.slice(0, text.indexOf(':\n')));
    assert.ok(queries.length > 40);
    assert.deepEqual(queries.filter((query) => !asked.has(query)).sort(), [...NOT_ASKED].sort());
  });

  it('reports a wrong order of a list for itself', () => {
    const rows = [{ currency: 'IDR', amount: '1.00' }, { currency: 'USD', amount: '2.00' }];
    assert.deepEqual(found(rows, rows.toReversed()), ['(order)']);
  });
});
