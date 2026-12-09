import test from 'node:test';
import assert from 'node:assert/strict';
import { getAccountQuoteState, getNextQuoteExpiryDelay, getQuoteSupportUrl } from '../src/lib/accountQuotes.js';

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

test('an accepted quote stays accepted after expiry and never displays Accept', () => {
  const quote = { ...issued, status: 'accepted', acceptance_token: 'fixture-token' };
  assert.deepEqual(getAccountQuoteState(quote, Date.parse(quote.valid_until)), { status: 'accepted', signingPath: null });
});

test('the Accept path also disappears when the valid-until deadline is reached', () => {
  const quote = { ...issued, acceptance_token: 'fixture-token' };
  const deadline = Date.parse(quote.valid_until);
  assert.equal(getAccountQuoteState(quote, deadline - 1).signingPath, 'accept');
  assert.deepEqual(getAccountQuoteState(quote, deadline), { status: 'expired', signingPath: null });
});

const expiringIn = (delay, status = 'sent') => ({ ...issued, status, valid_until: new Date(now + delay).toISOString() });

test('the delay reaches the upcoming expiry and the quote then loses email guidance', () => {
  const quote = expiringIn(2_000);
  const delay = getNextQuoteExpiryDelay([quote], now);
  assert.equal(delay, 2_000);
  assert.deepEqual(getAccountQuoteState(quote, now + delay), { status: 'expired', signingPath: null });
});

test('multiple quotes use the earliest future expiry, excluding accepted and expired deadlines', () => {
  const quotes = [expiringIn(100, 'accepted'), expiringIn(9_000), expiringIn(0), expiringIn(-1), expiringIn(2_000, 'draft')];
  assert.equal(getNextQuoteExpiryDelay(quotes, now), 2_000);
});

test('a far future deadline is capped at the maximum timer delay', () => {
  assert.equal(getNextQuoteExpiryDelay([expiringIn(2_147_483_648)], now), 2_147_483_647);
});

test('the delay is null with no future non-accepted expiry', () => {
  assert.equal(getNextQuoteExpiryDelay([], now), null);
  assert.equal(getNextQuoteExpiryDelay([
    expiringIn(100, 'accepted'), expiringIn(-1), { status: 'draft' }, { status: 'sent', valid_until: 'invalid' },
  ], now), null);
});

test('the quote recovery link includes an encoded quote ID', () => {
  const quoteId = 'Q-12 / EU&x=#1';
  const url = getQuoteSupportUrl(quoteId);
  assert.equal(url, '/contact?reason=Support&quote=Q-12%20%2F%20EU%26x%3D%231');
  assert.equal(new URL(url, 'https://example.test').searchParams.get('quote'), quoteId);
});
