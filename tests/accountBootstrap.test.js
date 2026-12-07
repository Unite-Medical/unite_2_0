import test from 'node:test';
import assert from 'node:assert/strict';
import { projectAccountQuote } from '../api/account/bootstrap.js';

test('the account quote projection includes issuance time without signing credentials or recipient email', () => {
  const publicQuote = {
    id: 'Q-ISSUE-1', customer_id: 'org_1', status: 'sent',
    issued_at: '2026-07-18T12:00:00Z', valid_until: '2026-07-31T12:00:00Z',
  };
  assert.deepEqual(projectAccountQuote({
    ...publicQuote,
    acceptance_token: 'fixture-token',
    acceptance_token_hash: 'fixture-hash',
    acceptance_token_revision: 1,
    contact_email: 'buyer@example.test',
    issued_to: 'buyer@example.test',
  }), publicQuote);
});

test('the account quote projection preserves a Quick Quote deadline without inventing an issuance timestamp', () => {
  const publicQuote = { id: 'Q-QUICK-1', customer_id: 'org_1', status: 'sent', valid_until: '2026-07-31T12:00:00Z' };
  assert.deepEqual(projectAccountQuote({ ...publicQuote, source: 'quick_quote' }), publicQuote);
});
