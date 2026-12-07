import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

import { db } from '../src/lib/db.js';
import { stripe } from '../src/lib/external/stripe.js';
import { runFulfillment } from '../src/lib/fulfillment.js';

let savedStripeKey;
let savedFetch;

beforeEach(() => {
  savedStripeKey = process.env.STRIPE_SECRET_KEY;
  savedFetch = globalThis.fetch;
});

afterEach(() => {
  if (savedStripeKey === undefined) {
    delete process.env.STRIPE_SECRET_KEY;
  } else {
    process.env.STRIPE_SECRET_KEY = savedStripeKey;
  }
  globalThis.fetch = savedFetch;
});

test('refuses sk_live keys across all Stripe methods under test without calling fetch or stub', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_synthetic_guard_test_only';
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called with a live Stripe key under test');
  };

  const liveKeyErr = /Refusing to use a live Stripe key/i;

  assert.throws(() => stripe.__isConfigured(), liveKeyErr);
  await assert.rejects(
    () => stripe.upsertCustomer({ org: { id: 'org_guard', name: 'Guard Org', billing_email: 'guard@test.invalid' } }),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.createInvoice({ stripe_customer_id: 'cus_1', line_items: [{ qty: 1, unit_price: 10, name: 'Item' }], order_id: 'ord_guard' }),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.createPaymentIntent({ amount: 25, currency: 'usd', metadata: { order_id: 'ord_guard' } }),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.confirmPaymentIntent('pi_guard'),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.createConnectedAccount({ rep: { id: 'rep_guard', name: 'Rep', email: 'rep@test.invalid' } }),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.createAccountLink({ stripe_account_id: 'acct_guard' }),
    liveKeyErr,
  );
  await assert.rejects(
    () => stripe.createTransfer({ stripe_account_id: 'acct_guard', amount: 15 }),
    liveKeyErr,
  );

  assert.equal(fetchCalls, 0);
});

test('refuses rk_live restricted keys under test without calling fetch', async () => {
  process.env.STRIPE_SECRET_KEY = 'rk_live_synthetic_guard_test_only';
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called with a restricted live Stripe key under test');
  };

  assert.throws(() => stripe.__isConfigured(), /Refusing to use a live Stripe key/i);
  await assert.rejects(
    () => stripe.createPaymentIntent({ amount: 50, currency: 'usd' }),
    /Refusing to use a live Stripe key/i,
  );
  assert.equal(fetchCalls, 0);
});

test('unmocked runFulfillment with a live key fails payment step loudly without hitting Stripe', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_synthetic_guard_test_only';
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called');
  };

  const orderId = 'Unite-WMS-GUARD-001';
  const sku = 'GUARD-SKU-001';
  db.insert('organizations', { id: 'org_guard_fulfill', name: 'Guard Fulfill', terms: 'card', credit_limit: 0 });
  db.insert('products', { id: 'prod_guard_1', sku, name: 'Guard Item', price: 20, lot_tracking: 'optional' });
  db.insert('inventory', { id: 'inv_guard_1', sku, warehouse_id: 'wh_atl', on_hand: 5, reserved: 0 });
  db.insert('orders', {
    id: orderId,
    customer_id: 'org_guard_fulfill',
    customer_name: 'Guard Fulfill',
    contact_email: 'guard@fulfill.test',
    payment_method: 'card',
    payment_terms: 'prepaid',
    payment_status: 'pending',
    shipping_cost: 0,
    total: 20,
    status: 'payment_pending',
  });
  db.insert('order_items', { id: 'oi_guard_1', order_id: orderId, sku, name: 'Guard Item', qty: 1, unit_price: 20 });

  const result = await runFulfillment(orderId);
  assert.equal(fetchCalls, 0);
  assert.equal(result.payment_pending, true);
  const paymentStep = db.list('fulfillment_pipeline', { where: { order_id: orderId, step: 'payment' } })[0];
  assert.equal(paymentStep.status, 'failed');
  assert.match(paymentStep.error_message, /Refusing to use a live Stripe key/i);
});

test('allows unset STRIPE_SECRET_KEY to use stub and allows sk_test keys through to fetch', async () => {
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal(stripe.__isConfigured(), false);
  const stubbed = await stripe.createPaymentIntent({ amount: 10, currency: 'usd' });
  assert.match(stubbed.stripe_pi_id, /^pi_STUB_/);

  process.env.STRIPE_SECRET_KEY = 'sk_test_synthetic_guard_test_only';
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'pi_test_mocked', status: 'requires_payment_method' }),
    };
  };

  assert.equal(stripe.__isConfigured(), true);
  const created = await stripe.createPaymentIntent({ amount: 10, currency: 'usd' });
  assert.equal(created.stripe_pi_id, 'pi_test_mocked');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/payment_intents');
  assert.equal(calls[0].auth, 'Bearer sk_test_synthetic_guard_test_only');
});
