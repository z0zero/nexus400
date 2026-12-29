import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { differences } from '../../../web/src/pages/parity/compare.ts';
import { comparable, ranked } from '../../../web/e2e-server/comparable.ts';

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

  it('reports a wrong order of a list for itself', () => {
    const rows = [{ currency: 'IDR', amount: '1.00' }, { currency: 'USD', amount: '2.00' }];
    assert.deepEqual(found(rows, rows.toReversed()), ['(order)']);
  });
});
