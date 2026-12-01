import { normalizeShopifyId, shopifyCatchupHash } from './shopifyCatchup.js';

function tags(value) {
  return Array.isArray(value) ? [...value] : String(value || '').split(',').map(tag => tag.trim()).filter(Boolean);
}

function fullName(value) {
  return [value.first_name, value.last_name].filter(Boolean).join(' ').trim();
}

export function mapShopifyCustomer(source, { runId, retrievedAt, paymentReview, has2026Order = false } = {}) {
  const id = normalizeShopifyId(source?.id, 'Customer');
  if (typeof runId !== 'string' || !runId.trim()) throw new Error('run_id_required');
  if (typeof retrievedAt !== 'string' || !Number.isFinite(Date.parse(retrievedAt))) throw new Error('invalid_retrieved_at');
  if (typeof paymentReview !== 'string' || !paymentReview) throw new Error('customer_payment_review_template_required');
  if (!Array.isArray(source.addresses)) throw new Error('customer_addresses_required');

  const company = source.default_address?.company || '';
  const name = company || fullName(source) || source.email || '';
  const addresses = source.addresses.map(address => ({
    id: `ADDR-shopify-${normalizeShopifyId(address.id, 'CustomerAddress')}`,
    address1: address.address1 || '',
    address2: address.address2 || '',
    city: address.city || '',
    province: address.province_code || '',
    zip: address.zip || '',
    country: address.country_code || '',
    company: address.company || '',
    phone: address.phone || '',
    recipient: address.name || fullName(address),
    is_default: Boolean(address.default),
    source_kinds: ['shopify_recent_catchup'],
    source_orders: [],
  }));

  return {
    id,
    first_name: source.first_name || '',
    last_name: source.last_name || '',
    name,
    company,
    email: source.email || '',
    phone: source.phone || '',
    addresses,
    tags: tags(source.tags),
    tax_exempt: Boolean(source.tax_exempt),
    created_at: source.created_at,
    status: 'active',
    approval_status: 'review_required',
    terms: 'needs_confirmation',
    overdue_policy: 'hold',
    payment_review: paymentReview,
    certificate_status: 'missing',
    certificate_action_required: Boolean(source.tax_exempt && has2026Order),
    credit_limit: null,
    price_lists: [],
    account_rep: '',
    org_id: `org_shopify_${id}`,
    revision: 0,
    events: [],
    source: {
      id: source.id,
      email: source.email,
      state: source.state,
      tags: source.tags,
      created_at: source.created_at,
      updated_at: source.updated_at,
      verified_email: source.verified_email,
    },
    catchup_import: {
      kind: 'shopify_customer_recent_catchup_v1',
      run_id: runId,
      source_payload_sha256: shopifyCatchupHash(source),
      retrieved_at: retrievedAt,
    },
  };
}
