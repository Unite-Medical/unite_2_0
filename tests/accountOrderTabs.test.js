import test from 'node:test';
import assert from 'node:assert/strict';
import { accountOrderTabSearch, resolveAccountOrderTab } from '../src/lib/accountOrderTabs.js';

test('account order tabs default from their route and accept a tab query override', () => {
  assert.equal(resolveAccountOrderTab('/account/reorder'), 'reorder');
  assert.equal(resolveAccountOrderTab('/account/order'), 'quick');
  assert.equal(resolveAccountOrderTab('/account/reorder', '?tab=quick'), 'quick');
  assert.equal(resolveAccountOrderTab('/account/order', '?tab=lists'), 'lists');
});

test('account order tab navigation keeps the URL state reversible', () => {
  assert.equal(accountOrderTabSearch('/account/reorder', '', 'quick'), 'tab=quick');
  assert.equal(accountOrderTabSearch('/account/reorder', '?tab=quick', 'reorder'), '');
});
