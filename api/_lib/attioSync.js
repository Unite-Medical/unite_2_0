import { companyKey, domain } from './prospectCrm.js';
import { commercePaymentStatus } from '../../src/lib/commercePaymentStatus.js';

const ATTIO_API = 'https://api.attio.com/v2';
const GENERIC_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com',
  'live.com', 'msn.com', 'comcast.net', 'att.net', 'sbcglobal.net', 'me.com',
  'no-reply.com', 'myworkday.com', 'unitemedical.net',
  'linkedin.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com',
]);

const VALID_FINANCIAL = new Set(['paid', 'payment_review_needed', 'unpaid']);
const VALID_FULFILLMENT = new Set(['fulfilled', 'partial', 'restocked', 'unfulfilled']);
const VALID_CHANNELS = new Set(['B2B account', 'Shopify store', 'AmerisourceBergen marketplace']);

const round2 = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const cleanText = (value, max = 500) => String(value ?? '').trim().slice(0, max);

export function businessDomain(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  const candidate = raw.includes('@') ? raw.slice(raw.lastIndexOf('@') + 1) : raw;
  const host = domain(candidate);
  if (!host || GENERIC_DOMAINS.has(host) || host.endsWith('.unitemedical.net')) return '';
  return host;
}

export function extractPoNumber(order) {
  const direct = cleanText(order?.po_number || order?.source?.po_number, 120);
  if (direct) return direct;
  const attrs = Array.isArray(order?.source?.note_attributes) ? order.source.note_attributes : [];
  for (const attr of attrs) {
    if (/^(po|po[\s_-]?number|purchase[\s_-]?order)$/i.test(String(attr?.name || '').trim())) {
      const val = cleanText(attr?.value, 120);
      if (val) return val;
    }
  }
  const noteText = [order?.notes, order?.source?.note].filter(Boolean).join('\n');
  const match = noteText.match(/\b(?:PO|P\.O\.|Purchase\s+Order)\s*(?:#|:|-|\s)\s*([A-Za-z0-9][A-Za-z0-9-]{2,30})\b/i);
  return match ? cleanText(match[1], 120) : '';
}

function dateOnly(value) {
  if (!value) return '';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : '';
}

function mapFinancialStatus(order) {
  const effective = order?.historical === true
    ? commercePaymentStatus(order)
    : (order?.financial_status || order?.payment_status || '');
  const raw = String(effective).toLowerCase();
  if (VALID_FINANCIAL.has(raw)) return raw;
  if (raw === 'paid' || raw === 'settled') return 'paid';
  if (raw === 'unpaid' || raw === 'pending' || raw === 'terms_approved' || raw === 'open') return 'unpaid';
  return 'payment_review_needed';
}

function mapFulfillmentStatus(order) {
  const raw = String(order?.fulfillment_status || order?.status || '').toLowerCase();
  if (VALID_FULFILLMENT.has(raw)) return raw;
  if (raw === 'delivered' || raw === 'shipped' || raw === 'complete' || raw === 'completed') return 'fulfilled';
  if (raw === 'partially_fulfilled' || raw === 'partial_shipment') return 'partial';
  if (raw === 'restocked' || raw === 'cancelled' || raw === 'canceled') return 'restocked';
  return 'unfulfilled';
}

function mapSalesChannel(order, customer) {
  const tags = [
    ...(Array.isArray(order?.tags) ? order.tags : []),
    ...(Array.isArray(customer?.tags) ? customer.tags : []),
  ].map(t => String(t).toLowerCase());
  if (tags.some(t => t.includes('amerisourcebergen') || t.includes('mirakl'))) return 'AmerisourceBergen marketplace';
  if (tags.some(t => t === 'b2b' || t.startsWith('b2b-')) || order?.order_source === 'portal' || order?.order_source === 'admin') {
    return 'B2B account';
  }
  const raw = cleanText(order?.sales_channel, 80);
  if (VALID_CHANNELS.has(raw)) return raw;
  return 'Shopify store';
}

function formatLineSummary(lines = []) {
  return lines
    .filter(line => !line.removed && Number(line.quantity ?? line.qty ?? 0) > 0)
    .map(line => {
      const qty = Number(line.quantity ?? line.qty ?? 0);
      const name = cleanText(line.name || line.title || line.sku || 'Item', 160);
      const sku = cleanText(line.sku || line.catalog_sku || '', 60);
      const unit = round2(line.unit_price ?? line.price ?? line.retail ?? 0).toFixed(2);
      return `${qty} × ${name}${sku ? ` (${sku})` : ''} @ $${unit}`;
    })
    .join('\n')
    .slice(0, 4000);
}

function attioScalar(values, slug) {
  const arr = values?.[slug];
  if (!Array.isArray(arr) || !arr.length) return null;
  const item = arr[0];
  if (item == null) return null;
  if ('value' in item) return item.value;
  if ('currency_value' in item) return Number(item.currency_value);
  if ('option' in item) return item.option?.title ?? null;
  if ('target_record_id' in item) return item.target_record_id;
  if ('domain' in item) return item.domain;
  if ('email_address' in item) return item.email_address;
  if ('full_name' in item) return item.full_name;
  return null;
}

function attioList(values, slug, field) {
  const arr = values?.[slug];
  if (!Array.isArray(arr)) return [];
  return arr.map(item => item?.[field]).filter(Boolean);
}

function parseCustomerIds(raw) {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function normalizeAttioCompany(record) {
  const v = record?.values || {};
  return {
    record_id: record?.id?.record_id || attioScalar(v, 'record_id') || '',
    name: String(attioScalar(v, 'name') || ''),
    domains: attioList(v, 'domains', 'domain').map(d => d.toLowerCase()),
    unite_company_key: String(attioScalar(v, 'unite_company_key') || ''),
    unite_customer_ids: parseCustomerIds(attioScalar(v, 'unite_customer_ids')),
    customer_status: attioScalar(v, 'customer_status'),
    order_count: Number(attioScalar(v, 'order_count') ?? 0),
    lifetime_spend: Number(attioScalar(v, 'lifetime_spend') ?? 0),
    average_order_value: Number(attioScalar(v, 'average_order_value') ?? 0),
    first_order_date: String(attioScalar(v, 'first_order_date') || ''),
    last_order_date: String(attioScalar(v, 'last_order_date') || ''),
    last_order_value: Number(attioScalar(v, 'last_order_value') ?? 0),
    orders_last_12m: Number(attioScalar(v, 'orders_last_12m') ?? 0),
    spend_last_12m: Number(attioScalar(v, 'spend_last_12m') ?? 0),
    days_since_last_order: attioScalar(v, 'days_since_last_order'),
    account_health: attioScalar(v, 'account_health'),
    reorder_due: Boolean(attioScalar(v, 'reorder_due')),
    lifecycle_stage: attioScalar(v, 'lifecycle_stage'),
    team_ids: attioList(v, 'team', 'target_record_id'),
    order_ids: attioList(v, 'orders', 'target_record_id'),
  };
}

export function normalizeAttioPerson(record) {
  const v = record?.values || {};
  return {
    record_id: record?.id?.record_id || attioScalar(v, 'record_id') || '',
    name: String(attioScalar(v, 'name') || ''),
    emails: attioList(v, 'email_addresses', 'email_address').map(e => e.toLowerCase()),
    company_id: attioScalar(v, 'company') || '',
    unite_customer_id: String(attioScalar(v, 'unite_customer_id') || ''),
    order_count: Number(attioScalar(v, 'order_count') ?? 0),
    lifetime_spend: Number(attioScalar(v, 'lifetime_spend') ?? 0),
    last_order_date: String(attioScalar(v, 'last_order_date') || ''),
    last_order_value: Number(attioScalar(v, 'last_order_value') ?? 0),
  };
}

export function normalizeAttioOrder(record) {
  const v = record?.values || {};
  return {
    record_id: record?.id?.record_id || attioScalar(v, 'record_id') || '',
    name: String(attioScalar(v, 'name') || ''),
    unite_order_id: String(attioScalar(v, 'unite_order_id') || ''),
    order_number: String(attioScalar(v, 'order_number') || ''),
    placed_at: String(attioScalar(v, 'placed_at') || ''),
    total: Number(attioScalar(v, 'total') ?? 0),
    subtotal: attioScalar(v, 'subtotal') == null ? null : Number(attioScalar(v, 'subtotal')),
    shipping: Number(attioScalar(v, 'shipping') ?? 0),
    tax: Number(attioScalar(v, 'tax') ?? 0),
    financial_status: attioScalar(v, 'financial_status') || '',
    fulfillment_status: attioScalar(v, 'fulfillment_status') || '',
    sales_channel: attioScalar(v, 'sales_channel') || '',
    payment_method: String(attioScalar(v, 'payment_method') || ''),
    po_number: String(attioScalar(v, 'po_number') || ''),
    item_count: Number(attioScalar(v, 'item_count') ?? 0),
    line_summary: String(attioScalar(v, 'line_summary') || ''),
    company_id: attioScalar(v, 'company') || '',
    buyer_id: attioScalar(v, 'buyer') || '',
    product_ids: attioList(v, 'products', 'target_record_id'),
  };
}

export function normalizeAttioProduct(record) {
  const v = record?.values || {};
  return {
    record_id: record?.id?.record_id || attioScalar(v, 'record_id') || '',
    sku: String(attioScalar(v, 'sku') || '').trim(),
    name: String(attioScalar(v, 'name') || ''),
  };
}

function buildOrdersByCompany(attioOrders = []) {
  const ordersByCompany = new Map();
  for (const order of attioOrders) {
    if (!order?.company_id) continue;
    const list = ordersByCompany.get(order.company_id) || [];
    list.push(order);
    ordersByCompany.set(order.company_id, list);
  }
  return ordersByCompany;
}

function companyOrderCount(company, ordersByCompany) {
  return Math.max(
    Number(company.order_count || 0),
    (company.order_ids || []).length,
    (ordersByCompany.get(company.record_id) || []).length,
  );
}

function sortCompaniesCanonically(companies, ordersByCompany) {
  return [...companies].sort((a, b) =>
    companyOrderCount(b, ordersByCompany) - companyOrderCount(a, ordersByCompany)
    || (b.unite_customer_ids || []).length - (a.unite_customer_ids || []).length
    || String(a.record_id || '').localeCompare(String(b.record_id || '')),
  );
}

export function detectCompanySplits(attioCompanies = [], attioPeople = [], customers = [], attioOrders = []) {
  const personById = new Map();
  const peopleByCompany = new Map();
  for (const person of attioPeople) {
    if (!person) continue;
    if (person.record_id) personById.set(person.record_id, person);
    if (!person.company_id) continue;
    const list = peopleByCompany.get(person.company_id) || [];
    list.push(person);
    peopleByCompany.set(person.company_id, list);
  }

  const orderById = new Map();
  for (const order of attioOrders) {
    if (order?.record_id) orderById.set(order.record_id, order);
  }
  const ordersByCompany = buildOrdersByCompany(attioOrders);

  const byDomain = new Map();
  for (const company of sortCompaniesCanonically(attioCompanies, ordersByCompany)) {
    for (const d of company.domains || []) {
      const clean = businessDomain(d);
      if (clean && !byDomain.has(clean)) byDomain.set(clean, company);
    }
  }

  const customerById = new Map(customers.map(c => [String(c.id), c]));
  const sortedCompanies = [...attioCompanies].sort((a, b) =>
    String(a.record_id || '').localeCompare(String(b.record_id || '')),
  );

  const splits = [];
  for (const source of sortedCompanies) {
    if ((source.domains || []).some(d => Boolean(businessDomain(d)))) continue;
    const sourceOrderCount = companyOrderCount(source, ordersByCompany);
    const hasActivity = sourceOrderCount > 0 || (source.unite_customer_ids || []).length > 0;
    if (!hasActivity) continue;

    const emails = new Set();
    const addPersonEmails = person => {
      for (const email of person?.emails || []) {
        const clean = String(email || '').trim().toLowerCase();
        if (clean) emails.add(clean);
      }
    };
    for (const person of peopleByCompany.get(source.record_id) || []) addPersonEmails(person);
    for (const pid of source.team_ids || []) addPersonEmails(personById.get(pid));
    for (const order of ordersByCompany.get(source.record_id) || []) {
      if (order.buyer_id) addPersonEmails(personById.get(order.buyer_id));
    }
    for (const oid of source.order_ids || []) {
      const order = orderById.get(oid);
      if (order?.buyer_id) addPersonEmails(personById.get(order.buyer_id));
    }
    for (const cid of source.unite_customer_ids || []) {
      const cust = customerById.get(cid);
      if (cust?.email) emails.add(String(cust.email).trim().toLowerCase());
    }

    const sortedEmails = [...emails].sort();
    const businessDomains = [...new Set(sortedEmails.map(e => businessDomain(e)).filter(Boolean))].sort();
    if (!businessDomains.length) continue;

    const matchedTargets = new Map();
    let hasUnmatchedDomain = false;
    for (const d of businessDomains) {
      const target = byDomain.get(d);
      if (!target || target.record_id === source.record_id) {
        hasUnmatchedDomain = true;
        break;
      }
      if (!matchedTargets.has(target.record_id)) matchedTargets.set(target.record_id, { target, domain: d });
    }
    if (hasUnmatchedDomain || matchedTargets.size !== 1) continue;

    const { target, domain: targetDomain } = [...matchedTargets.values()][0];
    splits.push({
      source_record_id: source.record_id,
      source_name: source.name,
      source_unite_company_key: source.unite_company_key,
      source_order_count: sourceOrderCount,
      source_unite_customer_ids: [...(source.unite_customer_ids || [])].sort(),
      target_record_id: target.record_id,
      target_name: target.name,
      target_domain: targetDomain,
      target_order_count: companyOrderCount(target, ordersByCompany),
      target_account_health: target.account_health || '',
      buyer_emails: sortedEmails.filter(e => businessDomains.includes(businessDomain(e))),
      recommended_action: 'merge_source_into_target',
    });
  }

  return splits.sort((a, b) =>
    String(a.source_record_id).localeCompare(String(b.source_record_id))
    || String(a.target_record_id).localeCompare(String(b.target_record_id)),
  );
}

export function computeRollups(orders, now = new Date()) {
  const valid = orders
    .filter(o => o.placed_at)
    .sort((a, b) => a.placed_at.localeCompare(b.placed_at) || String(a.unite_order_id).localeCompare(String(b.unite_order_id)));
  if (!valid.length) {
    return {
      order_count: 0,
      lifetime_spend: 0,
      average_order_value: 0,
      first_order_date: '',
      last_order_date: '',
      last_order_value: 0,
      orders_last_12m: 0,
      spend_last_12m: 0,
      days_since_last_order: null,
      account_health: 'Never ordered',
      reorder_due: false,
      lifecycle_stage: 'Prospect',
      customer_status: 'Prospect',
    };
  }

  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const cutoff12m = new Date(nowMs - 365 * 86400000).toISOString().slice(0, 10);
  const lifetimeSpend = round2(valid.reduce((sum, o) => sum + Number(o.total || 0), 0));
  const recent = valid.filter(o => o.placed_at >= cutoff12m);
  const spendLast12m = round2(recent.reduce((sum, o) => sum + Number(o.total || 0), 0));
  const first = valid[0];
  const last = valid[valid.length - 1];
  const daysSince = Math.max(0, Math.floor((nowMs - Date.parse(`${last.placed_at}T00:00:00Z`)) / 86400000));
  const accountHealth = daysSince <= 90 ? 'Active' : daysSince <= 180 ? 'At risk' : 'Lapsed';
  const reorderDue = daysSince >= 45 && daysSince <= 180 && valid.length >= 2;
  const lifecycleStage =
    accountHealth === 'Lapsed'
      ? 'Lapsed customer'
      : lifetimeSpend >= 25000 || valid.length >= 10
        ? 'Key account'
        : valid.length >= 2
          ? 'Repeat customer'
          : 'New customer';

  return {
    order_count: valid.length,
    lifetime_spend: lifetimeSpend,
    average_order_value: round2(lifetimeSpend / valid.length),
    first_order_date: first.placed_at,
    last_order_date: last.placed_at,
    last_order_value: round2(last.total || 0),
    orders_last_12m: recent.length,
    spend_last_12m: spendLast12m,
    days_since_last_order: daysSince,
    account_health: accountHealth,
    reorder_due: reorderDue,
    lifecycle_stage: lifecycleStage,
    customer_status: 'Customer',
  };
}

function normalizeUniteOrder(raw, orderItemsByOrderId, customersById, orgsById, profilesById) {
  if (!raw || raw.draft === true || raw.deleted === true) return null;
  const uniteOrderId = cleanText(raw.id || raw.shopify_order_id || raw.source_order_id, 120);
  if (!uniteOrderId) return null;
  const orderNumber = cleanText(raw.number || raw.order_number || raw.source_order_number || `#${uniteOrderId}`, 80);
  const placedAt = dateOnly(raw.created_at || raw.placed_at);
  if (!placedAt) return null;

  const customerId = cleanText(raw.customer_id || raw.source_customer_id || '', 120);
  const commerceCustomerId = cleanText(raw.commerce_customer_id || '', 120);
  const org = orgsById.get(customerId) || null;
  const commerceCustomer = customersById.get(commerceCustomerId) || customersById.get(customerId) || null;
  const customer = commerceCustomer || org;
  const profile = (raw.placed_by || raw.user_id) ? profilesById.get(String(raw.placed_by || raw.user_id)) : null;
  const isOrgScoped = Boolean(org || raw.order_source === 'portal');

  const lines = Array.isArray(raw.lines) && raw.lines.length
    ? raw.lines
    : (orderItemsByOrderId.get(uniteOrderId) || []);
  const activeLines = lines.filter(line => !line.removed && Number(line.quantity ?? line.qty ?? 0) > 0);
  const itemCount = activeLines.reduce((sum, line) => sum + Number(line.quantity ?? line.qty ?? 0), 0);
  const skus = [...new Set(activeLines.map(line => cleanText(line.catalog_sku || line.sku, 80)).filter(Boolean))];

  const buyerEmail = cleanText(raw.email || raw.contact_email || profile?.email || customer?.email || '', 254).toLowerCase();
  const companyName = cleanText(
    customer?.company || customer?.name || raw.shipping_address?.company || raw.billing_address?.company || '',
    200,
  );

  return {
    unite_order_id: uniteOrderId,
    name: `Order ${orderNumber}`,
    order_number: orderNumber,
    placed_at: placedAt,
    total: round2(raw.total ?? raw.amount ?? 0),
    subtotal: raw.subtotal != null ? round2(raw.subtotal) : null,
    shipping: round2(raw.shipping ?? raw.freight ?? raw.shipping_cost ?? 0),
    tax: round2(raw.tax ?? 0),
    financial_status: mapFinancialStatus(raw),
    fulfillment_status: mapFulfillmentStatus(raw),
    sales_channel: mapSalesChannel(raw, customer),
    payment_method: cleanText(raw.payment_method || '', 120),
    po_number: extractPoNumber(raw),
    item_count: itemCount,
    line_summary: formatLineSummary(activeLines),
    skus,
    customer_id: customerId,
    commerce_customer_id: commerceCustomerId,
    is_org_scoped: isOrgScoped,
    buyer_email: buyerEmail,
    buyer_name: cleanText(
      profile?.name || [customer?.first_name, customer?.last_name].filter(Boolean).join(' ') || customer?.name || '',
      200,
    ),
    company_name: companyName,
    company_domain: businessDomain(org?.website)
      || businessDomain(org?.domain)
      || businessDomain(commerceCustomer?.website)
      || businessDomain(commerceCustomer?.domain)
      || businessDomain(buyerEmail),
  };
}

function buildOrderAttioValues(order, companyId, buyerId, productIds) {
  const values = {
    name: order.name,
    unite_order_id: order.unite_order_id,
    order_number: order.order_number,
    placed_at: order.placed_at,
    total: order.total,
    shipping: order.shipping,
    tax: order.tax,
    financial_status: order.financial_status,
    fulfillment_status: order.fulfillment_status,
    sales_channel: order.sales_channel,
    item_count: order.item_count,
  };
  if (order.subtotal != null) values.subtotal = order.subtotal;
  if (order.payment_method) values.payment_method = order.payment_method;
  if (order.po_number) values.po_number = order.po_number;
  if (order.line_summary) values.line_summary = order.line_summary;
  if (companyId) values.company = { target_object: 'companies', target_record_id: companyId };
  if (buyerId) values.buyer = { target_object: 'people', target_record_id: buyerId };
  if (productIds.length) values.products = productIds.map(id => ({ target_object: 'products', target_record_id: id }));
  return values;
}

function diffOrderValues(existing, planned, companyId, buyerId, productIds) {
  const patch = {};
  const scalarFields = ['order_number', 'placed_at', 'total', 'shipping', 'tax', 'financial_status', 'fulfillment_status', 'sales_channel', 'payment_method', 'po_number', 'item_count'];
  for (const field of scalarFields) {
    const nextVal = planned[field];
    if (nextVal === undefined || nextVal === '') continue;
    const prevVal = existing[field];
    if (typeof nextVal === 'number' ? round2(prevVal) !== round2(nextVal) : String(prevVal || '') !== String(nextVal)) {
      patch[field] = nextVal;
    }
  }
  if (String(existing.line_summary || '') !== String(planned.line_summary || '')) {
    patch.line_summary = planned.line_summary || '';
  }
  if (planned.subtotal != null && (existing.subtotal == null || round2(existing.subtotal) !== round2(planned.subtotal))) {
    patch.subtotal = planned.subtotal;
  }
  if (companyId && existing.company_id !== companyId) {
    patch.company = { target_object: 'companies', target_record_id: companyId };
  }
  if (buyerId && existing.buyer_id !== buyerId) {
    patch.buyer = { target_object: 'people', target_record_id: buyerId };
  }
  const prevProducts = [...new Set(existing.product_ids || [])].sort();
  const nextProducts = [...new Set(productIds)].sort();
  if (prevProducts.join(',') !== nextProducts.join(',')) {
    patch.products = nextProducts.map(id => ({ target_object: 'products', target_record_id: id }));
  }
  return patch;
}

function diffCompanyRollups(existing, rollups, customerIds) {
  const patch = {};
  const fields = [
    'order_count', 'lifetime_spend', 'average_order_value',
    'first_order_date', 'last_order_date', 'last_order_value',
    'orders_last_12m', 'spend_last_12m', 'days_since_last_order',
    'account_health', 'reorder_due', 'lifecycle_stage', 'customer_status',
  ];
  for (const field of fields) {
    const nextVal = rollups[field];
    if (nextVal === '' || nextVal === null || nextVal === undefined) {
      if (rollups.order_count === 0 && existing[field] != null && existing[field] !== '') {
        patch[field] = null;
      }
      continue;
    }
    const prevVal = existing[field];
    const changed = typeof nextVal === 'number'
      ? prevVal == null || round2(prevVal) !== round2(nextVal)
      : typeof nextVal === 'boolean'
        ? Boolean(prevVal) !== nextVal
        : String(prevVal || '') !== String(nextVal);
    if (changed) patch[field] = nextVal;
  }
  const mergedIds = [...new Set([...(existing.unite_customer_ids || []), ...customerIds])].filter(Boolean).sort();
  const prevIds = [...new Set(existing.unite_customer_ids || [])].filter(Boolean).sort();
  if (mergedIds.length && mergedIds.join(',') !== prevIds.join(',')) {
    patch.unite_customer_ids = mergedIds.join(', ');
  }
  return patch;
}

export function planAttioSync({
  customers = [],
  orders = [],
  portalOrders = [],
  orderItems = [],
  organizations = [],
  profiles = [],
  attioState = { companies: [], people: [], orders: [], products: [] },
  companyAliases = {},
  now = new Date(),
} = {}) {
  const attioCompanies = (attioState.companies || []).map(c => (c.values ? normalizeAttioCompany(c) : c));
  const attioPeople = (attioState.people || []).map(p => (p.values ? normalizeAttioPerson(p) : p));
  const attioOrders = (attioState.orders || []).map(o => (o.values ? normalizeAttioOrder(o) : o));
  const attioProducts = (attioState.products || []).map(p => (p.values ? normalizeAttioProduct(p) : p));

  const companyById = new Map(attioCompanies.map(c => [c.record_id, c]));
  const companyByCustomerId = new Map();
  const companyByDomain = new Map();
  const companyByKey = new Map();
  const companyByNormName = new Map();

  const canonicalCompanies = sortCompaniesCanonically(attioCompanies, buildOrdersByCompany(attioOrders));
  for (const c of canonicalCompanies) {
    for (const cid of c.unite_customer_ids || []) {
      if (!companyByCustomerId.has(cid)) companyByCustomerId.set(cid, c);
    }
    for (const d of c.domains || []) {
      const clean = businessDomain(d);
      if (clean && !companyByDomain.has(clean)) companyByDomain.set(clean, c);
    }
    if (c.unite_company_key && !companyByKey.has(c.unite_company_key.toLowerCase())) {
      companyByKey.set(c.unite_company_key.toLowerCase(), c);
    }
    const norm = companyKey(c.name);
    if (norm.length > 3 && !companyByNormName.has(norm)) companyByNormName.set(norm, c);
  }

  const personByCustomerId = new Map();
  const personByEmail = new Map();
  for (const p of attioPeople) {
    if (p.unite_customer_id) personByCustomerId.set(p.unite_customer_id, p);
    for (const e of p.emails || []) personByEmail.set(e.toLowerCase(), p);
  }

  const orderByUniteId = new Map(attioOrders.filter(o => o.unite_order_id).map(o => [o.unite_order_id, o]));
  const productBySku = new Map(attioProducts.filter(p => p.sku).map(p => [p.sku.toLowerCase(), p]));

  const customersById = new Map(customers.map(c => [String(c.id), c]));
  const orgsById = new Map(organizations.map(o => [String(o.id), o]));
  const profilesById = new Map(profiles.map(p => [String(p.id), p]));
  const itemsByOrderId = new Map();
  for (const item of orderItems) {
    const oid = String(item.order_id || '');
    if (!oid) continue;
    const list = itemsByOrderId.get(oid) || [];
    list.push(item);
    itemsByOrderId.set(oid, list);
  }

  const operationalOrderIds = new Set(portalOrders.filter(o => o && !o.deleted && !o.draft).map(o => cleanText(o.id, 120)).filter(Boolean));
  const linkedCommerceIds = new Set(portalOrders.filter(o => o && !o.deleted && !o.draft).map(o => cleanText(o.commerce_order_id, 120)).filter(Boolean));
  const dedupedCommerceOrders = orders.filter(raw => {
    if (!raw) return false;
    const id = cleanText(raw.id, 120);
    const opId = cleanText(raw.operational_order_id, 120);
    return !(linkedCommerceIds.has(id) || (opId && operationalOrderIds.has(opId)));
  });

  const seenOrderIds = new Set();
  const normalizedOrders = [];
  for (const raw of [...dedupedCommerceOrders, ...portalOrders]) {
    const norm = normalizeUniteOrder(raw, itemsByOrderId, customersById, orgsById, profilesById);
    if (!norm || seenOrderIds.has(norm.unite_order_id)) continue;
    seenOrderIds.add(norm.unite_order_id);
    normalizedOrders.push(norm);
  }

  const companySplits = detectCompanySplits(attioCompanies, attioPeople, customers, attioOrders);

  const companiesToCreate = new Map();
  const peopleToCreate = new Map();
  const ordersToCreate = [];
  const ordersToUpdate = [];
  const ordersSkipped = [];
  const ordersByCompanyRef = new Map();
  const customerIdsByCompanyRef = new Map();
  const formerCompanyIds = new Set();

  function resolveCompany(order) {
    let matched = (order.customer_id ? companyByCustomerId.get(order.customer_id) : null)
      || (order.commerce_customer_id ? companyByCustomerId.get(order.commerce_customer_id) : null);
    if (matched && companyAliases[matched.record_id]) {
      matched = companyById.get(companyAliases[matched.record_id]) || matched;
    }
    if (!matched && order.company_domain) {
      matched = companyByDomain.get(order.company_domain) || null;
    }
    if (!matched && order.company_name) {
      const key = `name:${order.company_name.toLowerCase()}`;
      matched = companyByKey.get(key) || companyByNormName.get(companyKey(order.company_name)) || null;
    }
    if (matched) return { ref: matched.record_id, existing: matched, isNew: false };

    const newKey = order.company_domain
      ? `domain:${order.company_domain}`
      : order.company_name
        ? `name:${order.company_name.toLowerCase()}`
        : order.customer_id
          ? `customer:${order.customer_id}`
          : '';
    if (!newKey) return { ref: '', existing: null, isNew: false };

    if (!companiesToCreate.has(newKey)) {
      const values = {
        name: order.company_name || order.company_domain || `Customer ${order.customer_id}`,
        unite_company_key: newKey,
        customer_status: 'Customer',
      };
      if (order.company_domain) values.domains = [{ domain: order.company_domain }];
      if (order.customer_id) values.unite_customer_ids = order.customer_id;
      companiesToCreate.set(newKey, { key: newKey, values });
    }
    return { ref: `new:${newKey}`, existing: null, isNew: true };
  }

  function resolveBuyer(order, companyRef) {
    let matched = (order.buyer_email ? personByEmail.get(order.buyer_email) : null)
      || (!order.is_org_scoped && order.customer_id ? personByCustomerId.get(order.customer_id) : null);
    if (matched) return { ref: matched.record_id, existing: matched, isNew: false };
    if (!order.buyer_email && (order.is_org_scoped || !order.customer_id)) return { ref: '', existing: null, isNew: false };

    const newKey = order.buyer_email || `customer:${order.customer_id}`;
    if (!peopleToCreate.has(newKey)) {
      const nameParts = (order.buyer_name || '').trim().split(/\s+/).filter(Boolean);
      const values = { contact_role: 'Buyer' };
      if (nameParts.length) {
        values.name = [{ first_name: nameParts[0], last_name: nameParts.slice(1).join(' '), full_name: order.buyer_name }];
      }
      if (order.buyer_email) values.email_addresses = [{ email_address: order.buyer_email }];
      if (!order.is_org_scoped && order.customer_id) values.unite_customer_id = order.customer_id;
      peopleToCreate.set(newKey, { key: newKey, company_ref: companyRef, values });
    }
    return { ref: `new_person:${newKey}`, existing: null, isNew: true };
  }

  for (const order of normalizedOrders) {
    const company = resolveCompany(order);
    const buyer = resolveBuyer(order, company.ref);
    const productIds = order.skus
      .map(sku => productBySku.get(sku.toLowerCase())?.record_id)
      .filter(Boolean);

    if (company.ref) {
      const list = ordersByCompanyRef.get(company.ref) || [];
      list.push(order);
      ordersByCompanyRef.set(company.ref, list);
      if (order.customer_id || order.commerce_customer_id) {
        const ids = customerIdsByCompanyRef.get(company.ref) || new Set();
        for (const cid of [order.customer_id, order.commerce_customer_id]) {
          if (!cid) continue;
          const owner = companyByCustomerId.get(cid);
          if (!owner || owner.record_id === company.ref) ids.add(cid);
        }
        customerIdsByCompanyRef.set(company.ref, ids);
      }
    }

    const existing = orderByUniteId.get(order.unite_order_id);
    const resolvedCompanyId = company.isNew ? '' : company.ref;
    const resolvedBuyerId = buyer.isNew ? '' : buyer.ref;

    if (!existing) {
      ordersToCreate.push({
        unite_order_id: order.unite_order_id,
        order_number: order.order_number,
        placed_at: order.placed_at,
        po_number: order.po_number,
        total: order.total,
        company_ref: company.ref,
        buyer_ref: buyer.ref,
        values: buildOrderAttioValues(order, resolvedCompanyId, resolvedBuyerId, productIds),
      });
    } else {
      if (existing.company_id && resolvedCompanyId && existing.company_id !== resolvedCompanyId) {
        formerCompanyIds.add(existing.company_id);
      }
      const patch = diffOrderValues(existing, order, resolvedCompanyId, resolvedBuyerId, productIds);
      if (Object.keys(patch).length) {
        ordersToUpdate.push({
          record_id: existing.record_id,
          unite_order_id: order.unite_order_id,
          order_number: order.order_number,
          company_ref: company.ref,
          buyer_ref: buyer.ref,
          patch,
        });
      } else {
        ordersSkipped.push(order.unite_order_id);
      }
    }
  }

  const companiesToUpdate = [];
  const rollupRefs = new Set([...ordersByCompanyRef.keys(), ...formerCompanyIds]);
  for (const ref of rollupRefs) {
    if (ref.startsWith('new:')) continue;
    const existing = companyById.get(ref);
    if (!existing) continue;
    const companyOrders = ordersByCompanyRef.get(ref) || [];
    const rollups = computeRollups(companyOrders, now);
    const patch = diffCompanyRollups(existing, rollups, [...(customerIdsByCompanyRef.get(ref) || [])]);
    if (Object.keys(patch).length) {
      companiesToUpdate.push({
        record_id: existing.record_id,
        name: existing.name,
        patch,
      });
    }
  }

  return {
    companies_to_create: [...companiesToCreate.values()],
    companies_to_update: companiesToUpdate,
    people_to_create: [...peopleToCreate.values()],
    orders_to_create: ordersToCreate,
    orders_to_update: ordersToUpdate,
    orders_skipped: ordersSkipped.length,
    company_splits: companySplits,
    counts: {
      unite_orders: normalizedOrders.length,
      attio_orders_existing: attioOrders.length,
      companies_to_create: companiesToCreate.size,
      companies_to_update: companiesToUpdate.length,
      people_to_create: peopleToCreate.size,
      orders_to_create: ordersToCreate.length,
      orders_to_update: ordersToUpdate.length,
      orders_skipped: ordersSkipped.length,
      company_splits: companySplits.length,
    },
  };
}

async function attioRequest(path, { method = 'GET', body, fetcher = fetch, dryRun = true } = {}) {
  if (!process.env.ATTIO_API_KEY) throw new Error('ATTIO_API_KEY is not configured.');
  const isRead = method === 'GET' || (method === 'POST' && path.endsWith('/records/query'));
  if (!isRead && (dryRun || process.env.ATTIO_SYNC_ENABLED !== 'true')) {
    throw new Error(`Dry-run guard blocked mutating Attio request: ${method} ${path}`);
  }
  const response = await fetcher(ATTIO_API + path, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.ATTIO_API_KEY}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = result?.message || result?.error?.message || `HTTP ${response.status}`;
    throw new Error(`Attio ${method} ${path} failed (${response.status}): ${String(detail).slice(0, 240)}`);
  }
  return result;
}

async function queryAllAttioObject(objectSlug, { fetcher = fetch, maxPages = 20 } = {}) {
  const records = [];
  for (let page = 0; page < maxPages; page += 1) {
    const res = await attioRequest(`/objects/${objectSlug}/records/query`, {
      method: 'POST',
      body: { limit: 500, offset: page * 500 },
      fetcher,
      dryRun: true,
    });
    const batch = res.data || [];
    records.push(...batch);
    if (batch.length < 500) break;
  }
  return records;
}

export async function loadAttioState({ fetcher = fetch } = {}) {
  const [companies, people, orders, products] = await Promise.all([
    queryAllAttioObject('companies', { fetcher }),
    queryAllAttioObject('people', { fetcher }),
    queryAllAttioObject('orders', { fetcher }),
    queryAllAttioObject('products', { fetcher }),
  ]);
  return { companies, people, orders, products };
}

async function loadTable(sql, table) {
  const rows = await sql`SELECT data FROM um_rows WHERE tbl=${table} AND deleted=false`;
  return rows.map(r => r.data).filter(Boolean);
}

export async function syncUniteToAttio(sql, {
  dryRun = true,
  fetcher = fetch,
  limit = 100,
  companyAliases = {},
  now = new Date(),
} = {}) {
  const liveEnabled = process.env.ATTIO_SYNC_ENABLED === 'true';
  const effectiveDryRun = dryRun !== false || !liveEnabled;

  const [customers, orders, portalOrders, orderItems, organizations, profiles, attioState] = await Promise.all([
    loadTable(sql, 'commerce_customers'),
    loadTable(sql, 'commerce_orders'),
    loadTable(sql, 'orders'),
    loadTable(sql, 'order_items'),
    loadTable(sql, 'organizations'),
    loadTable(sql, 'profiles'),
    loadAttioState({ fetcher }),
  ]);

  const plan = planAttioSync({
    customers, orders, portalOrders, orderItems, organizations, profiles,
    attioState, companyAliases, now,
  });

  if (effectiveDryRun) {
    return {
      ok: true,
      dry_run: true,
      ...(!liveEnabled ? { dry_run_reason: 'ATTIO_SYNC_ENABLED_not_true' } : {}),
      counts: plan.counts,
      company_splits: plan.company_splits,
      sample_orders_to_create: plan.orders_to_create.slice(0, 20).map(o => ({
        unite_order_id: o.unite_order_id,
        order_number: o.order_number,
        placed_at: o.placed_at,
        po_number: o.po_number,
        total: o.total,
        company_ref: o.company_ref,
      })),
      sample_orders_to_update: plan.orders_to_update.slice(0, 20).map(o => ({
        record_id: o.record_id,
        order_number: o.order_number,
        changed_fields: Object.keys(o.patch),
      })),
      sample_companies_to_update: plan.companies_to_update.slice(0, 20).map(c => ({
        record_id: c.record_id,
        name: c.name,
        changed_fields: Object.keys(c.patch),
      })),
    };
  }

  let budget = Math.max(1, Math.min(500, Number(limit) || 100));
  const createdCompanyIds = new Map();
  const createdPersonIds = new Map();
  const applied = { companies_created: 0, people_created: 0, orders_created: 0, orders_updated: 0, companies_updated: 0 };
  const errors = [];

  for (const item of plan.companies_to_create) {
    if (budget <= 0) break;
    budget -= 1;
    try {
      const res = await attioRequest('/objects/companies/records', { method: 'POST', body: { data: { values: item.values } }, fetcher, dryRun: false });
      const id = res?.data?.id?.record_id || '';
      if (id) createdCompanyIds.set(`new:${item.key}`, id);
      applied.companies_created += 1;
    } catch (err) {
      errors.push({ kind: 'company_create', key: item.key, error: err.message });
    }
  }

  for (const item of plan.people_to_create) {
    if (budget <= 0) break;
    budget -= 1;
    try {
      const values = { ...item.values };
      const resolvedCompany = item.company_ref?.startsWith('new:')
        ? createdCompanyIds.get(item.company_ref)
        : item.company_ref;
      if (resolvedCompany) values.company = { target_object: 'companies', target_record_id: resolvedCompany };
      const res = await attioRequest('/objects/people/records', { method: 'POST', body: { data: { values } }, fetcher, dryRun: false });
      const id = res?.data?.id?.record_id || '';
      if (id) createdPersonIds.set(`new_person:${item.key}`, id);
      applied.people_created += 1;
    } catch (err) {
      errors.push({ kind: 'person_create', key: item.key, error: err.message });
    }
  }

  for (const item of plan.orders_to_create) {
    if (budget <= 0) break;
    budget -= 1;
    try {
      const values = { ...item.values };
      if (item.company_ref?.startsWith('new:') && createdCompanyIds.has(item.company_ref)) {
        values.company = { target_object: 'companies', target_record_id: createdCompanyIds.get(item.company_ref) };
      }
      if (item.buyer_ref?.startsWith('new_person:') && createdPersonIds.has(item.buyer_ref)) {
        values.buyer = { target_object: 'people', target_record_id: createdPersonIds.get(item.buyer_ref) };
      }
      await attioRequest('/objects/orders/records', { method: 'POST', body: { data: { values } }, fetcher, dryRun: false });
      applied.orders_created += 1;
    } catch (err) {
      errors.push({ kind: 'order_create', unite_order_id: item.unite_order_id, error: err.message });
    }
  }

  for (const item of plan.orders_to_update) {
    if (budget <= 0) break;
    budget -= 1;
    try {
      await attioRequest(`/objects/orders/records/${item.record_id}`, { method: 'PATCH', body: { data: { values: item.patch } }, fetcher, dryRun: false });
      applied.orders_updated += 1;
    } catch (err) {
      errors.push({ kind: 'order_update', record_id: item.record_id, error: err.message });
    }
  }

  for (const item of plan.companies_to_update) {
    if (budget <= 0) break;
    budget -= 1;
    try {
      await attioRequest(`/objects/companies/records/${item.record_id}`, { method: 'PATCH', body: { data: { values: item.patch } }, fetcher, dryRun: false });
      applied.companies_updated += 1;
    } catch (err) {
      errors.push({ kind: 'company_update', record_id: item.record_id, error: err.message });
    }
  }

  const totalPlanned =
    plan.counts.companies_to_create +
    plan.counts.people_to_create +
    plan.counts.orders_to_create +
    plan.counts.orders_to_update +
    plan.counts.companies_to_update;
  const totalApplied = Object.values(applied).reduce((sum, n) => sum + n, 0) + errors.length;

  return {
    ok: errors.length === 0,
    dry_run: false,
    counts: plan.counts,
    applied,
    has_more: totalApplied < totalPlanned,
    company_splits: plan.company_splits,
    errors: errors.slice(0, 20),
  };
}
