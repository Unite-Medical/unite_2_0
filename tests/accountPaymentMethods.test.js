import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPaymentMethodsHandler } from '../api/account/payment-methods.js';

const buyer = { user_id: 'user_1', org_id: 'org_1', role: 'customer', email: 'buyer@example.test' };
const organization = { id: 'org_1', name: 'Example Medical', contact_email: 'ap@example.test' };
const context = { ok: true, session: buyer, profile: { email: buyer.email }, organization };
const db = {};

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload; } };
}

function fixture({ session = buyer, authorizedContext = context, fetchImpl = async () => response({}), appEnv = {} } = {}) {
  const calls = [];
  const handler = createPaymentMethodsHandler({
    env: { DATABASE_URL: 'synthetic', STRIPE_SECRET_KEY: 'sk_test_mock_only', ...appEnv },
    sqlFactory: () => db,
    getSession: () => session,
    loadContext: async () => authorizedContext,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), options });
      return fetchImpl(url, options);
    },
  });
  return {
    calls,
    async call({ method = 'GET', origin, body } = {}) {
      let payload;
      const headers = {};
      const res = {
        statusCode: 200,
        setHeader(name, value) { headers[name] = value; },
        end(value) { payload = JSON.parse(value); },
      };
      await handler({ method, headers: { ...(origin ? { origin } : {}) }, body }, res);
      return { status: res.statusCode, headers, body: payload };
    },
  };
}

test('payment methods requires a signed-in customer or distributor session', async () => {
  for (const session of [null, { ...buyer, role: 'admin' }]) {
    const f = fixture({ session });
    const result = await f.call();
    assert.equal(result.status, 401);
    assert.equal(result.body.error, 'customer_sign_in_required');
    assert.equal(f.calls.length, 0);
  }
});

test('payment methods rejects untrusted origins before contacting Stripe', async () => {
  const f = fixture();
  const result = await f.call({ method: 'POST', origin: 'https://evil.example', body: { action: 'portal' } });
  assert.equal(result.status, 403);
  assert.equal(f.calls.length, 0);
});

test('payment methods accepts both production origins', async () => {
  const f = fixture({
    appEnv: { UNITE_ENVIRONMENT: 'production', PUBLIC_APP_ORIGIN: 'https://unitemedical.net' },
    fetchImpl: async () => response({ data: [] }),
  });
  for (const origin of ['https://unitemedical.net', 'https://www.unitemedical.net']) {
    const result = await f.call({ origin });
    assert.equal(result.status, 200);
  }
});

test('GET maps only saved card fields and marks the customer default', async () => {
  const f = fixture({
    fetchImpl: async (url) => {
      if (String(url).includes('/customers/search?')) {
        return response({ data: [{ id: 'cus_1', metadata: { organization_id: 'org_1' }, invoice_settings: { default_payment_method: 'pm_default' } }] });
      }
      if (String(url).includes('/payment_methods?')) {
        return response({ data: [
          { id: 'pm_default', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 3, exp_year: 2030 }, billing_details: { name: 'Private Name' } },
          { id: 'pm_other', type: 'card', card: { brand: 'mastercard', last4: '4444', exp_month: 6, exp_year: 2031 }, metadata: { private: 'value' } },
        ] });
      }
      assert.fail(`Unexpected Stripe URL: ${url}`);
    },
  });
  const result = await f.call();
  assert.equal(result.status, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store, private');
  assert.equal(new URL(f.calls[0].url).searchParams.get('query'), "metadata['organization_id']:'org_1'");
  assert.equal(new URL(f.calls[1].url).searchParams.get('type'), 'card');
  assert.deepEqual(result.body, { cards: [
    { id: 'pm_default', brand: 'visa', last4: '4242', exp_month: 3, exp_year: 2030, is_default: true },
    { id: 'pm_other', brand: 'mastercard', last4: '4444', exp_month: 6, exp_year: 2031, is_default: false },
  ] });
  assert.deepEqual(Object.keys(result.body.cards[0]), ['id', 'brand', 'last4', 'exp_month', 'exp_year', 'is_default']);
});

test('POST creates a customer idempotently and returns a portal with the exact settings return URL', async () => {
  const f = fixture({
    fetchImpl: async (url) => {
      if (String(url).includes('/customers/search?')) return response({ data: [] });
      if (String(url).endsWith('/customers')) return response({ id: 'cus_created' });
      if (String(url).endsWith('/billing_portal/sessions')) return response({ url: 'https://billing.stripe.com/p/session_mock' });
      assert.fail(`Unexpected Stripe URL: ${url}`);
    },
  });
  const result = await f.call({ method: 'POST', origin: 'https://staging.unitemedical.net', body: { action: 'portal' } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { url: 'https://billing.stripe.com/p/session_mock' });
  assert.equal(f.calls.length, 3);

  const customerRequest = f.calls[1];
  const suffix = createHash('sha256').update('ap@example.test|Example Medical').digest('hex').slice(0, 12);
  assert.equal(customerRequest.options.headers['Idempotency-Key'], `organization:org_1:customer:${suffix}`);
  assert.equal(new URLSearchParams(customerRequest.options.body).get('metadata[organization_id]'), 'org_1');
  assert.equal(new URLSearchParams(customerRequest.options.body).get('email'), 'ap@example.test');

  const portalRequest = f.calls[2];
  const portalForm = new URLSearchParams(portalRequest.options.body);
  assert.equal(portalForm.get('customer'), 'cus_created');
  assert.equal(portalForm.get('return_url'), 'https://staging.unitemedical.net/account/settings#payment');
});

test('GET returns no cards when no Stripe customer is linked to the organization', async () => {
  const f = fixture({ fetchImpl: async () => response({ data: [] }) });
  const result = await f.call();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { cards: [] });
  assert.equal(f.calls.length, 1);
});
