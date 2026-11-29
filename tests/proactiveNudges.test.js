import test from 'node:test';
import assert from 'node:assert/strict';
import { DISMISS_COOLDOWN_MS, REPEAT_COOLDOWN_MS, nudgeAllowed, nudgeFor, recordNudge, shouldSuppressNudgeForMessengerActivity } from '../src/lib/proactiveNudges.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

test('picks a page-specific nudge and skips staff', () => {
  assert.equal(nudgeFor({ pathname: '/products/abc', documentTitle: 'Knee Brace | Unite Medical' }).chips[0].message, "I'd like volume pricing for Knee Brace.");
  assert.equal(nudgeFor({ pathname: '/dashboard', role: 'customer', name: 'Alex Hassan' }).title, 'Welcome back, Alex');
  assert.match(nudgeFor({ pathname: '/account/orders/UM-1', role: 'customer' }).chips[0].message, /UM-1/);
  assert.match(nudgeFor({ pathname: '/orders/UM-2/track', role: 'customer' }).chips[1].message, /UM-2/);
  assert.equal(nudgeFor({ pathname: '/products/abc', role: 'admin' }), null);
  assert.equal(nudgeFor({ pathname: '/register', role: 'customer' }), null);
  assert.equal(nudgeFor({ pathname: '/about' }), null);
});

test('keeps dashes in product names and ignores the bare site title', () => {
  assert.equal(nudgeFor({ pathname: '/products/a', documentTitle: 'Gloves - X-Small - 100/box | Unite Medical' }).chips[0].message, "I'd like volume pricing for Gloves - X-Small - 100/box.");
  assert.equal(nudgeFor({ pathname: '/products/a', documentTitle: 'Gloves, 3.5 mil (X-Small) · Unite Medical' }).chips[0].message, "I'd like volume pricing for Gloves, 3.5 mil (X-Small).");
  assert.equal(nudgeFor({ pathname: '/products/a', documentTitle: 'Unite Medical' }).chips[0].message, "I'd like volume pricing for this product.");
});

test('shows at most one nudge per session', () => {
  const stores = { local: memory(), session: memory(), now: 1000 };
  assert.equal(nudgeAllowed('catalog-help', stores), true);
  recordNudge('shown', 'catalog-help', stores);
  assert.equal(nudgeAllowed('product-help', stores), false);
});

test('repeats a nudge only after its cooldown', () => {
  const local = memory();
  recordNudge('shown', 'catalog-help', { local, session: memory(), now: 0 });
  assert.equal(nudgeAllowed('catalog-help', { local, session: memory(), now: REPEAT_COOLDOWN_MS - 1 }), false);
  assert.equal(nudgeAllowed('product-help', { local, session: memory(), now: 1 }), true);
  assert.equal(nudgeAllowed('catalog-help', { local, session: memory(), now: REPEAT_COOLDOWN_MS }), true);
});

test('dismissing silences every nudge for a week and opening chat silences the session', () => {
  const local = memory();
  recordNudge('dismissed', 'catalog-help', { local, session: memory(), now: 0 });
  assert.equal(nudgeAllowed('product-help', { local, session: memory(), now: DISMISS_COOLDOWN_MS - 1 }), false);
  assert.equal(nudgeAllowed('product-help', { local, session: memory(), now: DISMISS_COOLDOWN_MS }), true);
  const session = memory();
  recordNudge('chat', null, { local: memory(), session });
  assert.equal(nudgeAllowed('product-help', { local: memory(), session }), false);
});

test('survives unavailable storage', () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(nudgeAllowed('catalog-help', { local: broken, session: broken }), true);
  assert.doesNotThrow(() => recordNudge('shown', 'catalog-help', { local: broken, session: broken }));
});

test('missing storage objects are treated as empty', () => {
  assert.equal(nudgeAllowed('catalog-help', { local: null, session: null }), true);
  assert.doesNotThrow(() => recordNudge('shown', 'catalog-help', { local: null, session: null }));
});

test('Messenger activity suppresses custom nudges only for unread messages or an open Messenger', () => {
  assert.equal(shouldSuppressNudgeForMessengerActivity({ unreadCount: 0 }), false);
  assert.equal(shouldSuppressNudgeForMessengerActivity({ unreadCount: 1 }), true);
  assert.equal(shouldSuppressNudgeForMessengerActivity({ messengerShown: true }), true);
});
