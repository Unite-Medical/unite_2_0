import test from 'node:test';
import assert from 'node:assert/strict';
import { planQboHistoricalMatches } from '../api/_lib/qboHistoricalMatch.js';

function plan(expectedCount) {
  const ids = Array.from({ length: expectedCount }, (_, index) => String(index + 1));
  const orders = ids.map(id => ({
    id,
    number: '#' + id,
    historical: true,
    total: 25,
    currency: 'USD',
    source: { email: 'buyer@example.test' },
  }));
  return planQboHistoricalMatches({ orders, invoices: [], allowedIds: ids, expectedCount });
}

test('QBO matcher accepts explicit scopes of one and 250 historical orders', () => {
  assert.deepEqual(plan(1).counts, { confirmed: 0, ambiguous: 0, unmatched: 1 });
  assert.deepEqual(plan(250).counts, { confirmed: 0, ambiguous: 0, unmatched: 250 });
});

test('QBO matcher rejects explicit scopes outside one through 250', () => {
  assert.throws(() => plan(0), /invalid_expected_count/);
  assert.throws(() => plan(251), /invalid_expected_count/);
});

test('QBO matcher retains the historical flag for custom recent scopes', () => {
  const ids = ['1'];
  assert.throws(() => planQboHistoricalMatches({
    orders: [{ id: '1', number: '#1', historical: false }],
    invoices: [],
    allowedIds: ids,
    expectedCount: 1,
  }), /historical_scope_mismatch/);
});
