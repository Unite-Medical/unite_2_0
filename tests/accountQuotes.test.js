import test from 'node:test';
import assert from 'node:assert/strict';
import { getAccountQuoteState } from '../src/lib/accountQuotes.js';

const now = Date.parse('2026-07-18T12:00:00Z');
const issued = { status: 'sent', issued_at: '2026-07-17T12:00:00Z', valid_until: '2026-07-31T12:00:00Z' };

test('a current issued quote without a token directs the buyer to the quote email', () => {
  assert.deepEqual(getAccountQuoteState(issued, now), { status: 'sent', signingPath: 'email' });
});

test('a Quick Quote without issuance metadata has no email guidance', () => {
  assert.equal(getAccountQuoteState({ status: 'sent', valid_until: issued.valid_until }, now).signingPath, null);
});

test('expired and non-sent quotes have no email guidance', () => {
  assert.deepEqual(getAccountQuoteState({ ...issued, valid_until: new Date(now).toISOString() }, now), { status: 'expired', signingPath: null });
  for (const status of ['draft', 'accepted', 'declined', 'expired']) {
    assert.equal(getAccountQuoteState({ ...issued, status }, now).signingPath, null);
  }
});

test('existing Accept links take precedence for sent and draft quotes with a token', () => {
  for (const status of ['sent', 'draft']) {
    assert.equal(getAccountQuoteState({ ...issued, status, acceptance_token: 'fixture-token' }, now).signingPath, 'accept');
  }
});
