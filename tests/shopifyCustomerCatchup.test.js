import test from 'node:test';
import assert from 'node:assert/strict';
import { mapShopifyCustomer } from '../api/_lib/shopifyCustomerCatchup.js';
import { shopifyCatchupHash } from '../api/_lib/shopifyCatchup.js';

const source = {
  id: 2001,
  first_name: 'Alex',
  last_name: 'Buyer',
  email: 'buyer@example.test',
  phone: '555-0100',
  state: 'enabled',
  tags: 'Clinic, Priority',
  tax_exempt: true,
  created_at: '2026-10-22T10:00:00Z',
  updated_at: '2026-10-22T11:00:00Z',
  verified_email: true,
  default_address: { company: 'Example Clinic' },
  addresses: [{
    id: 3001,
    name: 'Alex Buyer',
    address1: '1 Main St',
    address2: 'Suite 2',
    city: 'Atlanta',
    province_code: 'GA',
    zip: '30301',
    country_code: 'US',
    company: 'Example Clinic',
    phone: '555-0101',
    default: true,
  }],
  orders_count: 12,
};
const options = { runId: 'run-1', retrievedAt: '2026-10-22T12:00:00Z', paymentReview: 'Existing review template' };

test('maps the Shopify customer into a review-held commerce customer row', () => {
  const row = mapShopifyCustomer(source, options);
  assert.equal(row.id, '2001');
  assert.equal(row.name, 'Example Clinic');
  assert.equal(row.company, 'Example Clinic');
  assert.deepEqual(row.tags, ['Clinic', 'Priority']);
  assert.equal(row.tax_exempt, true);
  assert.equal(row.status, 'active');
  assert.equal(row.approval_status, 'review_required');
  assert.equal(row.terms, 'needs_confirmation');
  assert.equal(row.overdue_policy, 'hold');
  assert.equal(row.payment_review, options.paymentReview);
  assert.equal(row.certificate_status, 'missing');
  assert.equal(row.certificate_action_required, false);
  assert.equal(row.credit_limit, null);
  assert.deepEqual(row.price_lists, []);
  assert.equal(row.org_id, 'org_shopify_2001');
  assert.equal(row.revision, 0);
  assert.deepEqual(row.events, []);
  assert.deepEqual(row.addresses, [{
    id: 'ADDR-shopify-3001',
    address1: '1 Main St',
    address2: 'Suite 2',
    city: 'Atlanta',
    province: 'GA',
    zip: '30301',
    country: 'US',
    company: 'Example Clinic',
    phone: '555-0101',
    recipient: 'Alex Buyer',
    is_default: true,
    source_kinds: ['shopify_recent_catchup'],
    source_orders: [],
  }]);
  assert.deepEqual(row.source, {
    id: 2001,
    email: 'buyer@example.test',
    state: 'enabled',
    tags: 'Clinic, Priority',
    created_at: source.created_at,
    updated_at: source.updated_at,
    verified_email: true,
  });
  assert.deepEqual(row.catchup_import, {
    kind: 'shopify_customer_recent_catchup_v1',
    run_id: 'run-1',
    source_payload_sha256: shopifyCatchupHash(source),
    retrieved_at: options.retrievedAt,
  });
});

test('requires certificates for tax-exempt customers with a 2026 order', () => {
  assert.equal(mapShopifyCustomer(source, { ...options, has2026Order: true }).certificate_action_required, true);
  assert.equal(mapShopifyCustomer({ ...source, tax_exempt: false }, { ...options, has2026Order: true }).certificate_action_required, false);
});

test('name falls back from company to full name and then email', () => {
  const noCompany = { ...source, default_address: { company: '' } };
  assert.equal(mapShopifyCustomer(noCompany, options).name, 'Alex Buyer');
  assert.equal(mapShopifyCustomer({ ...noCompany, first_name: '', last_name: '', addresses: [] }, options).name, source.email);
});

test('requires source addresses and the database-derived payment review template', () => {
  assert.throws(() => mapShopifyCustomer({ ...source, addresses: undefined }, options), /customer_addresses_required/);
  assert.throws(() => mapShopifyCustomer(source, { runId: options.runId, retrievedAt: options.retrievedAt }), /payment_review_template_required/);
});
