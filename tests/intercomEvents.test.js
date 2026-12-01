import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAccountApprovedEvent,
  buildOrderPlacedEvent,
  buildOrderShippedEvent,
  buildQuoteAcceptedEvent,
  buildQuoteSentEvent,
  findIntercomCustomerProfile,
  resolveOrderIntercomRecipient,
  trackIntercomEvent,
} from '../api/_lib/intercomEvents.js';

test('Intercom events run in live environments and remain disabled without an access token', async () => {
  let calls = 0;
  assert.deepEqual(
    await trackIntercomEvent({ userId: 'usr_1', eventName: 'test' }, {
      environment: 'production',
      token: 'token',
      fetchImpl: async () => { calls += 1; return { ok: true, status: 202 }; },
    }),
    { ok: true, status: 202 },
  );
  assert.equal(calls, 1);
  assert.deepEqual(
    await trackIntercomEvent({ userId: 'usr_1', eventName: 'test' }, {
      environment: 'staging',
      token: '',
      fetchImpl: async () => { throw new Error('unexpected fetch'); },
    }),
    { skipped: 'disabled' },
  );
  assert.deepEqual(
    await trackIntercomEvent({ userId: 'usr_1', eventName: 'test' }, {
      environment: '',
      token: 'token',
      fetchImpl: async () => { throw new Error('unexpected fetch'); },
    }),
    { skipped: 'disabled' },
  );
});

test('Intercom events skip users without an identity', async () => {
  assert.deepEqual(
    await trackIntercomEvent({ eventName: 'test' }, {
      environment: 'staging',
      token: 'token',
      fetchImpl: async () => { throw new Error('unexpected fetch'); },
    }),
    { skipped: 'no_user' },
  );
});

test('Intercom event posts the JWT-matching user ID, optional email, timestamp, headers, and filtered metadata', async () => {
  let call;
  const createdAt = new Date('2026-11-01T12:34:56.000Z');
  const metadata = {
    order_number: 'UM-1',
    total: { amount: 1299, currency: 'USD' },
    item_count: 2,
    payment_status: 'paid',
    flag: false,
    nested: { ignore: true },
    list: ['ignore'],
    empty: null,
    extra1: 'a',
    extra2: 'b',
    extra3: 'c',
    extra4: 'd',
    extra5: 'e',
    extra6: 'f',
    beyond_limit: 'ignored',
  };
  const result = await trackIntercomEvent({
    userId: 101,
    email: ' customer@example.test ',
    eventName: 'order-placed',
    metadata,
    createdAt,
  }, {
    token: 'private-token',
    environment: 'staging',
    fetchImpl: async (url, options) => {
      call = { url, options };
      return { ok: true, status: 202 };
    },
  });

  assert.deepEqual(result, { ok: true, status: 202 });
  assert.equal(call.url, 'https://api.intercom.io/events');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Authorization, 'Bearer private-token');
  assert.equal(call.options.headers['Intercom-Version'], '2.11');
  assert.equal(call.options.headers['Content-Type'], 'application/json');
  assert.ok(call.options.signal instanceof AbortSignal);
  const body = JSON.parse(call.options.body);
  assert.deepEqual(body, {
    event_name: 'order-placed',
    created_at: Math.floor(createdAt.getTime() / 1000),
    user_id: '101',
    email: 'customer@example.test',
    metadata: {
      order_number: 'UM-1',
      total: { amount: 1299, currency: 'usd' },
      item_count: 2,
      payment_status: 'paid',
      flag: false,
      extra1: 'a',
      extra2: 'b',
      extra3: 'c',
      extra4: 'd',
      extra5: 'e',
    },
  });
  assert.equal(Object.keys(body.metadata).length, 10);
});

test('Intercom event logging includes only the event name and HTTP status', async () => {
  const previousInfo = console.info;
  const logged = [];
  console.info = (...args) => logged.push(args);
  try {
    await trackIntercomEvent({
      userId: 'usr_1',
      email: 'private@example.test',
      eventName: 'quote-sent',
      metadata: { quote_url: 'https://staging.unitemedical.net/q/private-token' },
    }, {
      token: 'private-token',
      environment: 'staging',
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
  } finally {
    console.info = previousInfo;
  }
  assert.deepEqual(logged, [['quote-sent', 200]]);
});

test('Intercom fetch rejection and non-2xx responses do not throw', async () => {
  const rejected = await trackIntercomEvent({ userId: 'usr_1', eventName: 'order-shipped' }, {
    token: 'token',
    environment: 'staging',
    fetchImpl: async () => { throw new Error('network failure'); },
  });
  const failed = await trackIntercomEvent({ userId: 'usr_1', eventName: 'order-shipped' }, {
    token: 'token',
    environment: 'staging',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.deepEqual(rejected, { ok: false, status: 0 });
  assert.deepEqual(failed, { ok: false, status: 503 });
});

test('Intercom event creates a missing contact and retries once', async () => {
  const calls = [];
  const responses = [{ ok: false, status: 404 }, { ok: true, status: 200 }, { ok: true, status: 202 }];
  const result = await trackIntercomEvent({ userId: 'usr_new', email: 'new@example.com', eventName: 'account-approved' }, {
    token: 'token',
    environment: 'staging',
    fetchImpl: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return responses.shift(); },
  });
  assert.deepEqual(result, { ok: true, status: 202 });
  assert.deepEqual(calls.map((call) => call.url), [
    'https://api.intercom.io/events',
    'https://api.intercom.io/contacts',
    'https://api.intercom.io/events',
  ]);
  assert.deepEqual(calls[1].body, { role: 'user', external_id: 'usr_new', email: 'new@example.com' });
  assert.equal(calls[2].body.event_name, 'account-approved');
});

test('Intercom event does not retry when the contact cannot be created', async () => {
  let count = 0;
  const result = await trackIntercomEvent({ userId: 'usr_new', eventName: 'account-approved' }, {
    token: 'token',
    environment: 'staging',
    fetchImpl: async () => (++count === 1 ? { ok: false, status: 404 } : { ok: false, status: 400 }),
  });
  assert.equal(count, 2);
  assert.deepEqual(result, { ok: false, status: 404 });
});

test('order-placed builder uses the placing customer and order metadata', () => {
  const event = buildOrderPlacedEvent({
    order: { id: 'order-1', source_order_number: 'UM-1', total: 12.99, payment_status: 'paid' },
    userId: 'usr_customer',
    email: 'buyer@example.test',
    itemCount: 3,
    env: { UNITE_ENVIRONMENT: 'staging' },
  });
  assert.equal(event.userId, 'usr_customer');
  assert.equal(event.email, 'buyer@example.test');
  assert.equal(event.eventName, 'order-placed');
  assert.deepEqual(event.metadata, {
    order_number: 'UM-1',
    total: { amount: 1299, currency: 'usd' },
    item_count: 3,
    payment_status: 'paid',
    order_url: 'https://staging.unitemedical.net/account/orders/order-1',
  });
});

test('order-shipped builder uses the shipment tracking details and order details URL', () => {
  const event = buildOrderShippedEvent({
    order: { id: 'order/2', placed_by: 'usr_customer' },
    shipment: { carrier: 'fedex', tracking_number: '1Z123' },
    env: { UNITE_ENVIRONMENT: 'staging' },
  });
  assert.equal(event.userId, 'usr_customer');
  assert.equal(event.eventName, 'order-shipped');
  assert.deepEqual(event.metadata, {
    order_number: 'order/2',
    carrier: 'fedex',
    tracking_number: '1Z123',
    order_url: 'https://staging.unitemedical.net/account/orders/order%2F2',
  });
});

test('order events link to the production application origin', () => {
  const event = buildOrderPlacedEvent({
    order: { id: 'order-1' },
    userId: 'usr_customer',
    env: { UNITE_ENVIRONMENT: 'production', PUBLIC_APP_ORIGIN: 'https://unitemedical.net' },
  });
  assert.equal(event.metadata.order_url, 'https://unitemedical.net/account/orders/order-1');
});

test('quote-sent builder includes the quote contact, total, expiration, and link', () => {
  const event = buildQuoteSentEvent({
    quote: { id: 'Q-1', total: 20, valid_until: '2026-12-01T00:00:00.000Z' },
    userId: 'usr_customer',
    email: 'buyer@example.test',
    quoteUrl: 'https://staging.unitemedical.net/q/token',
  });
  assert.equal(event.userId, 'usr_customer');
  assert.equal(event.email, 'buyer@example.test');
  assert.equal(event.eventName, 'quote-sent');
  assert.deepEqual(event.metadata, {
    quote_number: 'Q-1',
    total: { amount: 2000, currency: 'usd' },
    expires_at: '2026-12-01T00:00:00.000Z',
    quote_url: 'https://staging.unitemedical.net/q/token',
  });
});

test('quote-accepted builder includes the quote contact, number, and total', () => {
  const event = buildQuoteAcceptedEvent({
    quote: { id: 'Q-1', number: 'QN-1', total: 20 },
    userId: 'usr_customer',
    email: 'buyer@example.test',
  });
  assert.equal(event.userId, 'usr_customer');
  assert.equal(event.email, 'buyer@example.test');
  assert.equal(event.eventName, 'quote-accepted');
  assert.deepEqual(event.metadata, {
    quote_number: 'QN-1',
    total: { amount: 2000, currency: 'usd' },
  });
  assert.equal(buildQuoteAcceptedEvent({ quote: { id: 'Q-2', total: 20 } }), null);
});

test('account-approved builder requires and uses a Unite profile ID', () => {
  const event = buildAccountApprovedEvent({
    organization: { id: 'org-1', name: 'Buyer Org' },
    profile: { id: 'usr_customer', email: 'buyer@example.test' },
  });
  assert.equal(event.userId, 'usr_customer');
  assert.equal(event.email, 'buyer@example.test');
  assert.equal(event.eventName, 'account-approved');
  assert.deepEqual(event.metadata, { organization_id: 'org-1', organization_name: 'Buyer Org' });
  assert.equal(buildAccountApprovedEvent({ organization: { id: 'org-1' } }), null);
});

test('customer contact resolution requires a matching active Unite customer profile', async () => {
  const sql = async (strings, ...values) => {
    assert.match(strings.join(' '), /tbl='profiles'/);
    assert.deepEqual(values, ['org-1', 'buyer@example.test']);
    return [{ data: { id: 'usr_customer', email: 'buyer@example.test', org_id: 'org-1', role: 'customer', status: 'active' } }];
  };
  const profile = await findIntercomCustomerProfile(sql, 'org-1', 'Buyer@Example.test');
  assert.equal(profile.id, 'usr_customer');

  const unresolved = await findIntercomCustomerProfile(async () => [{
    data: { id: 'usr_staff', email: 'buyer@example.test', org_id: 'org-1', role: 'admin', status: 'active' },
  }], 'org-1', 'buyer@example.test');
  assert.equal(unresolved, null);
});

test('shipped events use the placing user or resolve the organization primary customer contact', async () => {
  const placedBy = await resolveOrderIntercomRecipient(async () => {
    throw new Error('placed_by should not require guessing');
  }, {
    placed_by: 'usr_placer',
    customer_id: 'org-1',
    contact_email: 'placer@example.test',
  });
  assert.deepEqual(placedBy, { userId: 'usr_placer', email: 'placer@example.test' });

  const sql = async (strings, ...values) => {
    const query = strings.join(' ');
    if (query.includes("tbl='organizations'")) {
      assert.deepEqual(values, ['org-1']);
      return [{ data: { contact_email: 'Buyer@Example.test' } }];
    }
    assert.match(query, /tbl='profiles'/);
    assert.deepEqual(values, ['org-1', 'buyer@example.test']);
    return [{
      data: {
        id: 'usr_primary_contact',
        email: 'buyer@example.test',
        org_id: 'org-1',
        role: 'customer',
        status: 'active',
      },
    }];
  };
  assert.deepEqual(
    await resolveOrderIntercomRecipient(sql, { id: 'order-1', customer_id: 'org-1' }),
    { userId: 'usr_primary_contact', email: 'buyer@example.test' },
  );
});
