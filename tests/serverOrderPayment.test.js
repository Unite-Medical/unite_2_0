import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createHostedOrderPayment } from '../api/_lib/stripeOrders.js';
import { createPaymentMethodsHandler } from '../api/account/payment-methods.js';

const order = {
  id: 'UM-PAY-1', customer_id: 'org_pay', customer_name: 'Paying ASC',
  contact_email: 'ap@paying-asc.org', freight:2, total: 42, payment_method: 'ach', payment_terms: 'ach',
};
const items = [{ sku: 'SKU-A', name: 'Device A', qty: 2, unit_price: 20, ext_price: 40 }];

test('hosted order payment creates an idempotent Stripe invoice linked to the order', async () => {
  const calls = [];
  const responses = [
    { data: [] },
    { id: 'cus_1' },
    { id: 'in_1', status: 'draft' },
    { id: 'ii_1' },
    { id: 'ii_ship' },
    { id: 'in_1', status: 'open',currency:'usd',total:4200,amount_due:4200, hosted_invoice_url: 'https://invoice.stripe.test/in_1' },
    { id: 'in_1', status: 'open',currency:'usd',total:4200,amount_due:4200, hosted_invoice_url: 'https://invoice.stripe.test/in_1' },
  ];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options, form: Object.fromEntries(new URLSearchParams(options.body)) });
    const payload = responses.shift();
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  const result = await createHostedOrderPayment({
    order, items, stripeKey: 'sk_test_not_real', fetchImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(result.provider_invoice_id, 'in_1');
  assert.equal(result.payment_url, 'https://invoice.stripe.test/in_1');
  assert.equal(calls.length, 7);
  assert.equal(calls[0].url.includes('/v1/customers/search?query='), true);
  assert.equal(calls[1].url.endsWith('/v1/customers'), true);
  assert.equal(calls[1].form['metadata[organization_id]'], 'org_pay');
  assert.equal(calls[2].form['metadata[order_id]'], order.id);
  assert.equal(calls[3].form.invoice,'in_1');
  assert.equal(calls[4].form.invoice,'in_1');
  assert.equal(calls[2].form['payment_settings[payment_method_types][0]'], 'us_bank_account');
  assert.equal(calls[2].options.headers['Idempotency-Key'], `order:${order.id}:invoice`);
});

test('hosted order payment fails closed without configuration or customer identity', async () => {
  assert.equal((await createHostedOrderPayment({ order, items, stripeKey: '' })).reason, 'stripe_not_configured');
  assert.equal((await createHostedOrderPayment({ order: { ...order, contact_email: '' }, items, stripeKey: 'sk_x' })).reason, 'customer_email_required');
});

test('payment rejects inconsistent totals before calling Stripe',async()=>{
 const result=await createHostedOrderPayment({order:{...order,total:41},items,stripeKey:'sk_test',fetchImpl:()=>{throw new Error('must not call provider');}});
 assert.equal(result.reason,'payment_total_mismatch');
});
test('payment does not send an invoice with an unexpected provider total',async()=>{
 const calls=[];const payloads=[{data:[]},{id:'cus_1'},{id:'in_1'},{id:'ii_1'},{id:'ii_shipping'},{id:'in_1',currency:'usd',total:5000,amount_due:5000}];
 const result=await createHostedOrderPayment({order,items,stripeKey:'sk_test',fetchImpl:async url=>{calls.push(url);return {ok:true,json:async()=>payloads.shift()};}});
 assert.equal(result.reason,'provider_invoice_total_mismatch');assert.equal(calls.some(url=>url.endsWith('/send')),false);
});

test('card orders get a card-only Stripe invoice with the 3% card processing fee line', async () => {
  const calls = [];
  const cardOrder = { ...order, payment_method: 'card', payment_terms: 'card', card_surcharge: 1.26, total: 43.26 };
  const fetchImpl = async (url, options) => {
    calls.push({ url, form: Object.fromEntries(new URLSearchParams(options.body)) });
    const payload = url.endsWith('/finalize') || url.endsWith('/send')
      ? { id: 'in_c', status: 'open', currency: 'usd', total: 4326, amount_due: 4326, hosted_invoice_url: 'https://invoice.stripe.test/in_c' }
      : { id: url.endsWith('/customers') ? 'cus_c' : url.endsWith('/invoices') ? 'in_c' : 'ii_c' };
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  const result = await createHostedOrderPayment({ order: cardOrder, items, stripeKey: 'sk_test_not_real', fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(calls[2].form['payment_settings[payment_method_types][0]'], 'card');
  const fee = calls.find((c) => c.form['metadata[sku]'] === 'CARD_SURCHARGE');
  assert.equal(fee.form.amount, '126');
  assert.equal((await createHostedOrderPayment({ order: { ...cardOrder, card_surcharge: 0 }, items, stripeKey: 'sk_test_not_real', fetchImpl })).reason, 'payment_total_mismatch');
});

test('portal-created customer is reused by checkout with different customer details', async () => {
  const calls = [];
  let stripeCustomer = null;
  const fetchImpl = async (url, options = {}) => {
    const parsedUrl = new URL(url);
    const form = Object.fromEntries(new URLSearchParams(options.body || ''));
    calls.push({ url: String(url), method: options.method || 'GET', form, options });
    let payload;
    if (parsedUrl.pathname === '/v1/customers/search') {
      payload = { data: stripeCustomer ? [stripeCustomer] : [] };
    } else if (parsedUrl.pathname === '/v1/customers') {
      stripeCustomer = { id: 'cus_shared', email: form.email, metadata: { organization_id: form['metadata[organization_id]'] } };
      payload = stripeCustomer;
    } else if (parsedUrl.pathname === '/v1/billing_portal/sessions') {
      payload = { url: 'https://billing.stripe.test/portal' };
    } else if (parsedUrl.pathname === '/v1/invoices') {
      payload = { id: 'in_shared', status: 'draft' };
    } else if (parsedUrl.pathname === '/v1/invoiceitems') {
      payload = { id: 'ii_shared' };
    } else if (parsedUrl.pathname === '/v1/invoices/in_shared/finalize' || parsedUrl.pathname === '/v1/invoices/in_shared/send') {
      payload = { id: 'in_shared', status: 'open', currency: 'usd', total: 4200, amount_due: 4200, hosted_invoice_url: 'https://invoice.stripe.test/in_shared' };
    } else {
      assert.fail(`Unexpected Stripe URL: ${url}`);
    }
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  };

  const buyer = { user_id: 'user_1', org_id: 'org_1', role: 'customer', email: 'portal@example.test' };
  const portalHandler = createPaymentMethodsHandler({
    env: { DATABASE_URL: 'synthetic', STRIPE_SECRET_KEY: 'sk_test_mock_only' },
    sqlFactory: () => ({}),
    getSession: () => buyer,
    loadContext: async () => ({
      ok: true,
      session: buyer,
      profile: { email: 'portal@example.test' },
      organization: { id: 'org_1', name: 'Portal Company', contact_email: 'portal@example.test' },
    }),
    fetchImpl,
  });
  let portalBody;
  const portalResponse = {
    statusCode: 200,
    setHeader() {},
    end(value) { portalBody = JSON.parse(value); },
  };
  await portalHandler({ method: 'POST', headers: { origin: 'https://staging.unitemedical.net' }, body: { action: 'portal' } }, portalResponse);
  assert.equal(portalResponse.statusCode, 200);
  assert.deepEqual(portalBody, { url: 'https://billing.stripe.test/portal' });

  const checkoutOrder = {
    ...order,
    customer_id: 'org_1',
    customer_name: 'Checkout Company',
    contact_email: 'checkout@example.test',
  };
  const checkout = await createHostedOrderPayment({
    order: checkoutOrder,
    items,
    stripeKey: 'sk_test_mock_only',
    fetchImpl,
  });
  assert.equal(checkout.ok, true);
  assert.equal(checkout.provider_customer_id, 'cus_shared');
  assert.equal(calls.filter((call) => call.method === 'POST' && call.url.endsWith('/v1/customers')).length, 1);
  assert.equal(calls.filter((call) => call.url.includes('/v1/customers/search?query=')).length, 2);
});
