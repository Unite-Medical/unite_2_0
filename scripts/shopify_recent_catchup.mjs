import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { neon, neonConfig, Pool } from '@neondatabase/serverless';
import { planQboHistoricalMatches, poReferences, reconciledQboPayment } from '../api/_lib/qboHistoricalMatch.js';
import { mapShopifyCustomer } from '../api/_lib/shopifyCustomerCatchup.js';
import { mapShopifyProduct } from '../api/_lib/shopifyProductCatchup.js';
import { normalizeShopifyId, planShopifyCatchup, shopifyCatchupHash } from '../api/_lib/shopifyCatchup.js';

const BASE = 'https://staging.unitemedical.net';
const CUSTOMER_MIN = '2026-10-21T00:00:00Z';
const PRODUCT_MIN = '2026-09-23T00:00:00Z';
const LIMIT = 250;
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(SCRIPT_DIR, '../migration-data');
const PLAN_PATH = resolve(OUTPUT_DIR, 'recent-catchup-plan.json');
const FRESHNESS_PATH = resolve(OUTPUT_DIR, 'product-freshness.json');
const DRYRUN_PATH = resolve(OUTPUT_DIR, 'recent-catchup-dryrun.txt');
const TABLES = ['commerce_orders', 'commerce_customers', 'commerce_products', 'profiles', 'accounting_settings'];
const DATABASES = ['unite_staging', 'unite_catchup_scratch'];
if (typeof globalThis.WebSocket === 'function') neonConfig.webSocketConstructor = globalThis.WebSocket;

function fail(reason) { throw new Error(reason); }
function parseArgs(args) {
  let apply = false, planSha, database = 'unite_staging';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--apply') apply = true;
    else if (args[i] === '--plan-sha' && args[i + 1]) planSha = args[++i];
    else if (args[i] === '--database' && args[i + 1]) database = args[++i];
    else if (args[i] !== '--dry-run') fail('invalid_arguments');
  }
  if (apply && !/^[a-f0-9]{64}$/.test(planSha || '')) fail('apply_requires_plan_sha256');
  if (!apply && planSha) fail('plan_sha_requires_apply');
  if (!DATABASES.includes(database)) fail('database_not_allowed');
  return { apply, planSha, database };
}

function cookieHeader(cookieText) {
  const host = new URL(BASE).hostname;
  const now = Math.floor(Date.now() / 1000);
  const values = [];
  for (let line of cookieText.split(/\r?\n/)) {
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (!line || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length < 7) continue;
    const [domain, , path, secure, expires, name, value] = fields;
    const cookieDomain = domain.replace(/^\./, '').toLowerCase();
    if (!(host === cookieDomain || host.endsWith(`.${cookieDomain}`))) continue;
    if (path && !new URL(BASE).pathname.startsWith(path)) continue;
    if (secure.toUpperCase() === 'TRUE' && !BASE.startsWith('https:')) continue;
    if (Number(expires) && Number(expires) < now) continue;
    values.push(`${name}=${value}`);
  }
  if (!values.length) fail('staging_cookie_missing');
  return values.join('; ');
}

const jarPath = resolve(homedir(), '.unite-secrets/cj.txt');
const cookie = cookieHeader(await readFile(jarPath, 'utf8'));

async function proxyJson(path) {
  const response = await fetch(new URL(path, BASE), {
    method: 'GET',
    headers: { Accept: 'application/json', Origin: BASE, Cookie: cookie },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) fail(`proxy_http_${response.status}`);
  const payload = await response.json().catch(() => fail('proxy_invalid_json'));
  return payload;
}

async function shopifyCollection(resource, params, key) {
  const rows = [], seen = new Set();
  let sinceId = null;
  for (let page = 0; page < 100; page += 1) {
    const query = new URLSearchParams({ ...params, limit: String(LIMIT), order: 'created_at asc' });
    if (sinceId) query.set('since_id', sinceId);
    const payload = await proxyJson(`/api/proxy/shopify/admin/api/2025-01/${resource}?${query}`);
    if (!Array.isArray(payload?.[key])) fail(`unexpected_shopify_${key}_shape`);
    const batch = payload[key];
    for (const row of batch) {
      const id = normalizeShopifyId(row?.id);
      if (seen.has(id)) fail(`duplicate_shopify_${key}_id`);
      seen.add(id);
      rows.push(row);
    }
    if (rows.length > 50000) fail(`shopify_${key}_scope_too_large`);
    if (batch.length < LIMIT) return rows;
    const next = normalizeShopifyId(batch.at(-1)?.id);
    if (next === sinceId) fail(`shopify_${key}_pagination_stalled`);
    sinceId = next;
  }
  fail(`shopify_${key}_pagination_limit`);
}

function sourceIds(order) {
  const values = [order.shopify_order_id, order.source_order_id, order.source?.id, order.catchup_import?.source_order_id].filter(value => value != null);
  return values.flatMap(value => { try { return [normalizeShopifyId(value)]; } catch { return []; } });
}
function rowShopifyIds(row) {
  return sourceIds(row.data).concat(/^\d+$/.test(row.id) ? [row.id] : []);
}
function orderName(value) { return String(value || '').trim().replace(/^#/, '').toLowerCase(); }
function normalizedEmail(value) { return String(value || '').trim().toLowerCase(); }
function reasonCounts(rows) {
  return rows.reduce((counts, row) => { counts[row.reason] = (counts[row.reason] || 0) + 1; return counts; }, {});
}
function normalizeReference(value) { return String(value || '').trim().replace(/^#/, '').toLowerCase(); }
function customValues(invoice, label) {
  return (Array.isArray(invoice.CustomField) ? invoice.CustomField : [])
    .filter(field => field?.Name === label && field?.StringValue)
    .map(field => normalizeReference(field.StringValue));
}
async function fetchQboQuery(query) {
  const payload = await proxyJson(`/api/proxy/qbo/query?q=${encodeURIComponent(query)}`);
  if (!payload?.QueryResponse || !Array.isArray(payload.QueryResponse.Invoice)) fail('unexpected_qbo_invoice_shape');
  return payload.QueryResponse;
}
async function fetchInvoices() {
  const all = [];
  let start = 1, total = null;
  while (total === null || all.length < total) {
    const page = await fetchQboQuery(`SELECT * FROM Invoice STARTPOSITION ${start} MAXRESULTS 1000`);
    const count = Number(page.totalCount);
    if (!Number.isInteger(count) || count < 0) fail('unexpected_qbo_invoice_count');
    if (total === null) total = count;
    else if (count !== total) fail('qbo_invoice_count_changed_during_read');
    all.push(...page.Invoice);
    if (all.length > total || (page.Invoice.length === 0 && all.length < total)) fail('qbo_invoice_pagination_incomplete');
    if (page.Invoice.length === 0) break;
    start = all.length + 1;
  }
  if (new Set(all.map(invoice => String(invoice.Id))).size !== all.length) fail('duplicate_qbo_invoice_id');
  return all;
}
async function fetchInvoicesByIds(ids) {
  const unique = [...new Set(ids)].sort();
  const invoices = [];
  for (let offset = 0; offset < unique.length; offset += 500) {
    const group = unique.slice(offset, offset + 500);
    if (group.some(id => !/^\d+$/.test(id))) fail('invalid_qbo_invoice_id');
    const query = `SELECT * FROM Invoice WHERE Id IN (${group.map(id => `'${id}'`).join(',')}) MAXRESULTS 1000`;
    const page = await fetchQboQuery(query);
    if (page.Invoice.length !== group.length || page.Invoice.some(invoice => !group.includes(String(invoice.Id)))) fail('qbo_invoice_scope_mismatch');
    invoices.push(...page.Invoice);
  }
  if (new Set(invoices.map(invoice => String(invoice.Id))).size !== invoices.length) fail('duplicate_qbo_invoice_id');
  return invoices;
}
async function fetchCustomers(ids) {
  const unique = [...new Set(ids)].sort();
  const customers = [];
  for (let offset = 0; offset < unique.length; offset += 500) {
    const group = unique.slice(offset, offset + 500);
    if (group.some(id => !/^\d+$/.test(id))) fail('invalid_qbo_customer_id');
    const query = `SELECT * FROM Customer WHERE Id IN (${group.map(id => `'${id}'`).join(',')}) MAXRESULTS 1000`;
    const payload = await proxyJson(`/api/proxy/qbo/query?q=${encodeURIComponent(query)}`);
    if (!payload?.QueryResponse || !Array.isArray(payload.QueryResponse.Customer)) fail('unexpected_qbo_customer_shape');
    customers.push(...payload.QueryResponse.Customer);
  }
  if (new Set(customers.map(customer => String(customer.Id))).size !== customers.length) fail('duplicate_qbo_customer_id');
  return customers;
}

function getProductFreshness(shopifyProducts, commerceProducts) {
  const byId = new Map(), bySku = new Map();
  for (const row of commerceProducts) {
    const product = row.data;
    for (const value of [product.variant_id, row.id]) {
      if (!value) continue;
      try {
        const key = normalizeShopifyId(value);
        byId.set(key, [...(byId.get(key) || []), row]);
      } catch { /* ignore non-Shopify product IDs */ }
    }
    if (product.sku) bySku.set(String(product.sku).trim().toLowerCase(), [...(bySku.get(String(product.sku).trim().toLowerCase()) || []), row]);
  }
  const report = { updated_since: PRODUCT_MIN, products: shopifyProducts.length, variants: 0, matched: 0, unmatched: 0, ambiguous: 0,
    changed: { title: 0, status: 0, price: 0, compare_at_price: 0, inventory_quantity: 0 } };
  for (const product of shopifyProducts) {
    if (!Array.isArray(product.variants)) fail('unexpected_shopify_product_variants_shape');
    for (const variant of product.variants) {
      report.variants += 1;
      const id = normalizeShopifyId(variant.id);
      const sku = String(variant.sku || '').trim().toLowerCase();
      let matches = byId.get(id) || [];
      if (!matches.length && sku) matches = bySku.get(sku) || [];
      if (matches.length > 1) { report.ambiguous += 1; continue; }
      if (!matches.length) { report.unmatched += 1; continue; }
      report.matched += 1;
      const local = matches[0].data;
      const values = {
        title: [product.title, local.title ?? local.name ?? local.product_title],
        status: [product.status, local.status],
        price: [variant.price, local.price ?? local.retail],
        compare_at_price: [variant.compare_at_price ?? null, local.compare_at_price ?? null],
        inventory_quantity: [variant.inventory_quantity, local.inventory_quantity],
      };
      for (const [field, [source, current]] of Object.entries(values)) {
        const normalizedSource = ['price', 'compare_at_price'].includes(field) && source != null ? Number(source) : source;
        const normalizedCurrent = ['price', 'compare_at_price'].includes(field) && current != null ? Number(current) : current;
        if (normalizedSource !== normalizedCurrent) report.changed[field] += 1;
      }
    }
  }
  return report;
}

async function main() {
  const { apply, planSha, database } = parseArgs(process.argv.slice(2));
  const prior = apply ? JSON.parse(await readFile(PLAN_PATH, 'utf8')) : null;
  if (apply && (!prior?.run_id || !prior?.retrieved_at)) fail('reviewed_plan_file_required');
  const runId = prior?.run_id || `recent-${Date.now()}-${randomUUID()}`;
  const retrievedAt = prior?.retrieved_at || new Date().toISOString();

  const dbUrl = process.env.UNITE_STAGING_DATABASE_URL;
  if (!dbUrl) fail('staging_database_url_required');
  const target = new URL(dbUrl);
  target.pathname = `/${database}`;
  const sql = neon(target.toString());
  const [identityRows, snapshot] = await sql.transaction(tx => [
    tx.query('SELECT current_database() AS database_name,current_schema() AS schema_name'),
    tx.query('SELECT tbl,id,data,deleted FROM public.um_rows WHERE tbl=ANY($1::text[]) ORDER BY tbl,id', [TABLES]),
  ], { readOnly: true, isolationLevel: 'RepeatableRead' });
  if (identityRows[0]?.database_name !== database || identityRows[0]?.schema_name !== 'public') fail('database_target_mismatch');
  const qboMetadata = snapshot.find(row => row.tbl === 'accounting_settings' && row.id === 'qbo' && !row.deleted)?.data;
  if (!qboMetadata?.realm_id) fail('qbo_accounting_realm_missing');
  const customerRows = snapshot.filter(row => row.tbl === 'commerce_customers');
  const existingOrders = snapshot.filter(row => row.tbl === 'commerce_orders');
  const commerceProducts = snapshot.filter(row => row.tbl === 'commerce_products');
  const profiles = snapshot.filter(row => row.tbl === 'profiles');
  const paymentReview = customerRows.find(row => typeof row.data?.payment_review === 'string' && row.data.payment_review)?.data.payment_review;
  if (!paymentReview) fail('imported_customer_payment_review_template_missing');

  const company = await proxyJson(`/api/proxy/qbo/companyinfo/${encodeURIComponent(qboMetadata.realm_id)}`);
  if (company?.CompanyInfo?.CompanyName !== 'Unite Medical, LLC') fail('qbo_company_scope_mismatch');

  const newestExistingShopifyOrder = existingOrders
    .filter(row => rowShopifyIds(row).length && Number.isFinite(Date.parse(row.data?.created_at)))
    .sort((a, b) => Date.parse(b.data.created_at) - Date.parse(a.data.created_at))[0];
  if (!newestExistingShopifyOrder) fail('shopify_order_baseline_missing');
  const orderCreatedAtMin = newestExistingShopifyOrder.data.created_at;
  const shopifyOrders = await shopifyCollection('orders.json', { status: 'any', created_at_min: orderCreatedAtMin }, 'orders');
  const shopifyRecentCustomers = await shopifyCollection('customers.json', { created_at_min: CUSTOMER_MIN }, 'customers');
  const shopifyProducts = await shopifyCollection('products.json', {}, 'products');
  const shopifyUpdatedProducts = await shopifyCollection('products.json', { updated_at_min: PRODUCT_MIN }, 'products');
  const existingIds = new Set(existingOrders.flatMap(row => sourceIds(row.data).concat(/^\d+$/.test(row.id) ? [row.id] : [])));
  const existingNames = new Set(existingOrders.map(row => orderName(row.data?.number)).filter(Boolean));
  const newOrders = [], excludedOrders = [];
  for (const order of shopifyOrders) {
    const id = normalizeShopifyId(order.id);
    const name = orderName(order.name);
    if (existingIds.has(id)) excludedOrders.push({ reason: 'existing_id' });
    else if (name && existingNames.has(name)) excludedOrders.push({ reason: 'existing_name' });
    else newOrders.push(order);
  }
  if (!newOrders.length || newOrders.length > LIMIT) fail('recent_order_scope_out_of_bounds');

  const productTemplate = commerceProducts.find(row => row.data && Array.isArray(row.data.inventory))?.data;
  if (!productTemplate) fail('commerce_product_template_missing');
  const existingVariantIds = new Set();
  const existingProductIds = new Set();
  for (const row of commerceProducts) {
    for (const value of [row.id, row.data?.variant_id]) {
      if (!value) continue;
      try { existingVariantIds.add(normalizeShopifyId(value, 'ProductVariant')); } catch { /* ignore non-Shopify product IDs */ }
    }
    if (row.data?.product_id) {
      try { existingProductIds.add(normalizeShopifyId(row.data.product_id, 'Product')); } catch { /* ignore non-Shopify product IDs */ }
    }
  }
  const referencedVariantIds = new Set();
  const referencedProductIds = new Set();
  for (const order of newOrders) {
    for (const line of order.line_items || []) {
      if (line.variant_id != null) referencedVariantIds.add(normalizeShopifyId(line.variant_id, 'ProductVariant'));
      if (line.product_id != null) referencedProductIds.add(normalizeShopifyId(line.product_id, 'Product'));
    }
  }
  const productsById = new Map();
  const variantsById = new Map();
  for (const product of shopifyProducts) {
    if (!Array.isArray(product.variants)) fail('unexpected_shopify_product_variants_shape');
    const productId = normalizeShopifyId(product.id, 'Product');
    productsById.set(productId, product);
    for (const variant of product.variants) {
      const variantId = normalizeShopifyId(variant.id, 'ProductVariant');
      if (variantsById.has(variantId)) fail('duplicate_shopify_product_variant');
      variantsById.set(variantId, productId);
    }
  }
  const productInserts = [], blockedProducts = [];
  for (const variantId of referencedVariantIds) {
    if (!existingVariantIds.has(variantId) && !variantsById.has(variantId)) blockedProducts.push({ id: variantId, reason: 'shopify_variant_not_found' });
  }
  for (const productId of referencedProductIds) {
    if (!productsById.has(productId) && !existingProductIds.has(productId)) blockedProducts.push({ id: productId, reason: 'shopify_product_not_found' });
  }
  for (const [productId, product] of productsById) {
    const createdAt = Date.parse(product.created_at || '');
    const createdSince = Number.isFinite(createdAt) && createdAt >= Date.parse(PRODUCT_MIN);
    const missingVariants = product.variants.filter(variant => {
      const id = normalizeShopifyId(variant.id, 'ProductVariant');
      return !existingVariantIds.has(id) && (referencedVariantIds.has(id) || createdSince);
    });
    if (!missingVariants.length) continue;
    productInserts.push(...mapShopifyProduct(product, {
      runId, retrievedAt, template: productTemplate,
      variantIds: missingVariants.map(variant => normalizeShopifyId(variant.id, 'ProductVariant')),
    }));
  }

  const existingCustomerIds = new Set(customerRows.map(row => row.id));
  const requiredMissingIds = new Set(newOrders.map(order => order.customer?.id).filter(Boolean).map(id => normalizeShopifyId(id)));
  for (const id of [...requiredMissingIds]) if (existingCustomerIds.has(id)) requiredMissingIds.delete(id);
  const sourceCustomers = new Map();
  for (const customer of shopifyRecentCustomers) sourceCustomers.set(normalizeShopifyId(customer.id), customer);
  const fetchIds = [...requiredMissingIds].filter(id => !sourceCustomers.has(id));
  for (let offset = 0; offset < fetchIds.length; offset += LIMIT) {
    const group = fetchIds.slice(offset, offset + LIMIT);
    const payload = await proxyJson(`/api/proxy/shopify/admin/api/2025-01/customers.json?ids=${group.join(',')}&limit=${LIMIT}`);
    if (!Array.isArray(payload?.customers)) fail('unexpected_shopify_customers_shape');
    for (const customer of payload.customers) sourceCustomers.set(normalizeShopifyId(customer.id), customer);
  }

  const customerCandidates = new Map();
  for (const [id, customer] of sourceCustomers) {
    const createdSince = String(customer.created_at || '') >= CUSTOMER_MIN;
    if (createdSince && !existingCustomerIds.has(id)) customerCandidates.set(id, customer);
  }
  for (const id of requiredMissingIds) {
    if (existingCustomerIds.has(id)) continue;
    const customer = sourceCustomers.get(id);
    if (customer) customerCandidates.set(id, customer);
  }

  const emailOwners = new Map();
  for (const row of [...customerRows, ...profiles]) {
    if (row.deleted) continue;
    const email = normalizedEmail(row.data?.email);
    if (!email) continue;
    emailOwners.set(email, [...(emailOwners.get(email) || []), { id: row.id, kind: row.tbl }]);
  }
  const candidateEmailOwners = new Map();
  for (const [id, customer] of customerCandidates) {
    const email = normalizedEmail(customer.email);
    if (email) candidateEmailOwners.set(email, [...(candidateEmailOwners.get(email) || []), id]);
  }
  const customerInserts = [], blockedCustomers = [];
  for (const [id, customer] of customerCandidates) {
    if (!Array.isArray(customer.addresses)) fail('unexpected_shopify_customer_addresses_shape');
    const email = normalizedEmail(customer.email);
    const collisions = (emailOwners.get(email) || []).filter(owner => {
      const sameCommerceId = owner.kind === 'commerce_customers' && owner.id === id;
      const sameProfileId = owner.kind === 'profiles' && owner.id === `usr_shopify_${id}`;
      return !sameCommerceId && !sameProfileId;
    });
    if (collisions.length) { blockedCustomers.push({ id, reason: 'email_matches_existing_different_id' }); continue; }
    if (email && (candidateEmailOwners.get(email) || []).length > 1) { blockedCustomers.push({ id, reason: 'email_matches_another_candidate' }); continue; }
    try {
      customerInserts.push({ table: 'commerce_customers', id, data: mapShopifyCustomer(customer, { runId, retrievedAt, paymentReview }) });
    } catch (error) {
      blockedCustomers.push({ id, reason: String(error.message || 'customer_mapping_failed') });
    }
  }
  for (const id of requiredMissingIds) {
    if (!sourceCustomers.has(id) && !customerInserts.some(row => row.id === id) && !blockedCustomers.some(row => row.id === id)) blockedCustomers.push({ id, reason: 'shopify_customer_not_found' });
  }

  const planBaselineHash = shopifyCatchupHash({ scope: { kind: 'recent', expectedCount: newOrders.length }, orders: shopifyOrders,
    products: productInserts, customers: [...sourceCustomers.values()], snapshot });
  const customersForOrders = [...customerRows, ...customerInserts.map(row => ({ id: row.id, data: row.data, deleted: false }))];
  const orderPlan = planShopifyCatchup({
    allowedIds: newOrders.map(order => normalizeShopifyId(order.id)),
    sourceOrders: newOrders,
    existingOrders,
    customers: customersForOrders,
    products: [...commerceProducts, ...productInserts.map(row => ({ id: row.id, data: row.data, deleted: false }))],
    runId,
    retrievedAt,
    actor: { user_id: 'local-shopify-recent-catchup', role: 'admin' },
    baselinePlanHash: planBaselineHash,
    scope: { kind: 'recent', expectedCount: newOrders.length },
  });
  const customerIdsWith2026Orders = new Set([
    ...existingOrders
      .filter(row => String(row.data?.created_at || '').slice(0, 4) === '2026')
      .map(row => String(row.data?.customer_id || '')),
    ...orderPlan.inserts
      .filter(row => String(row.data?.created_at || '').slice(0, 4) === '2026')
      .map(row => String(row.data?.customer_id || '')),
  ].filter(Boolean));
  const customerInsertsWithCertificateAction = customerInserts.map(row => ({
    ...row,
    data: mapShopifyCustomer(sourceCustomers.get(row.id), {
      runId,
      retrievedAt,
      paymentReview,
      has2026Order: customerIdsWith2026Orders.has(row.id),
    }),
  }));

  const productFreshness = getProductFreshness(shopifyUpdatedProducts, commerceProducts);
  const qboInvoices = await fetchInvoices();
  const orderNumberSet = new Set(orderPlan.inserts.map(row => normalizeReference(row.data.number)));
  const poSet = new Set(orderPlan.inserts.flatMap(row => [...poReferences(row.data)]));
  const claimedInvoiceIds = new Set(existingOrders
    .map(row => row.data?.accounting_reconciliation?.invoice_id)
    .filter(value => value != null && String(value).trim())
    .map(String));
  const invoiceCandidates = qboInvoices.filter(invoice => {
    const orderRefs = customValues(invoice, 'Order Number');
    if (orderRefs.some(value => orderNumberSet.has(value))) return true;
    return !orderRefs.length && customValues(invoice, 'P.O. Number').some(value => poSet.has(value));
  });
  const candidateInvoices = await fetchInvoicesByIds(invoiceCandidates.map(invoice => String(invoice.Id)));
  const qboCustomers = await fetchCustomers(candidateInvoices.map(invoice => String(invoice.CustomerRef?.value || '')).filter(Boolean));
  const qboPlan = orderPlan.inserts.length
    ? planQboHistoricalMatches({ orders: orderPlan.inserts.map(row => row.data), invoices: candidateInvoices, customers: qboCustomers,
      allowedIds: orderPlan.inserts.map(row => row.id), expectedCount: orderPlan.inserts.length, claimedInvoiceIds })
    : { counts: { confirmed: 0, ambiguous: 0, unmatched: 0 }, rows: [] };
  const qboScopeHash = shopifyCatchupHash({ orders: orderPlan.inserts, invoices: candidateInvoices, customers: qboCustomers, realm: qboMetadata.realm_id });
  const realmFingerprint = shopifyCatchupHash({ realm: qboMetadata.realm_id, company_name: company.CompanyInfo.CompanyName });
  const qboRows = new Map(qboPlan.rows.map(row => [row.order_id, row]));
  const orderInserts = orderPlan.inserts.map(row => {
    const match = qboRows.get(row.id);
    if (match?.status !== 'confirmed') return row;
    return { ...row, data: reconciledQboPayment(row.data, match, { realmFingerprint, retrievedAt, scopeEvidenceHash: qboScopeHash }) };
  });
  const inserts = [...productInserts.sort((a, b) => a.id.localeCompare(b.id)),
    ...customerInsertsWithCertificateAction.sort((a, b) => a.id.localeCompare(b.id)), ...orderInserts];
  const planSha256 = shopifyCatchupHash(inserts);
  const counts = {
    product_inserts: productInserts.length,
    product_blocked: blockedProducts.length,
    customer_inserts: customerInsertsWithCertificateAction.length,
    customer_blocked: blockedCustomers.length,
    order_inserts: orderInserts.length,
    order_blocked: orderPlan.conflicts.length,
    order_skipped: orderPlan.skipped.length,
    qbo_confirmed: qboPlan.counts.confirmed,
    qbo_ambiguous: qboPlan.counts.ambiguous,
    qbo_unmatched: qboPlan.counts.unmatched,
  };
  const blockedOrderDetails = orderPlan.conflicts.map(conflict => ({
    number: newOrders.find(order => normalizeShopifyId(order.id) === conflict.id)?.name || null,
    id: conflict.id,
    reason: conflict.reason,
  }));
  const qboIssueOrders = qboPlan.rows.filter(row => row.status !== 'confirmed').map(match => {
    const order = orderInserts.find(row => row.id === match.order_id)?.data;
    return { status: match.status, number: order?.number || match.order_number, total: order?.total ?? null, created_at: order?.created_at ?? null };
  });
  const plan = {
    kind: 'shopify_recent_catchup_v1', run_id: runId, retrieved_at: retrievedAt, plan_sha256: planSha256,
    baseline_plan_sha256: planBaselineHash, source_created_at_min: orderCreatedAtMin,
    scope: { kind: 'recent', expected_count: newOrders.length },
    product_template_keys: Object.keys(productTemplate).sort(), counts, inserts,
    blocked_products: blockedProducts, blocked_customers: blockedCustomers, blocked_orders: blockedOrderDetails,
    excluded_orders: { total: excludedOrders.length, reasons: reasonCounts(excludedOrders) },
    order_number_range: newOrders.length
      ? newOrders.map(order => order.name).sort((a, b) => Number(orderName(a)) - Number(orderName(b))).filter(Boolean).filter((_, index, all) => index === 0 || index === all.length - 1)
      : [],
    qbo_matches: qboPlan, product_freshness: productFreshness,
  };
  const summary = JSON.stringify({
    mode: apply ? 'apply-plan-verified' : 'dry-run',
    database,
    run_id: runId,
    source_created_at_min: orderCreatedAtMin,
    products: { inserts: productInserts.length, blocked: blockedProducts.length,
      blocked_reasons: reasonCounts(blockedProducts), keys_mirrored: Object.keys(productTemplate).sort() },
    customers: { inserts: customerInsertsWithCertificateAction.length, blocked: blockedCustomers.length, blocked_reasons: reasonCounts(blockedCustomers) },
    orders: { inserts: orderInserts.length, blocked: orderPlan.conflicts.length, blocked_reasons: reasonCounts(orderPlan.conflicts),
      blocked_orders: blockedOrderDetails, excluded_existing: excludedOrders.length,
      excluded_reasons: reasonCounts(excludedOrders), number_range: plan.order_number_range },
    qbo_matches: qboPlan.counts,
    qbo_issue_orders: qboIssueOrders,
    product_freshness: productFreshness,
    plan_sha256: planSha256,
  }, null, 2);
  await mkdir(OUTPUT_DIR, { recursive: true, mode: 0o700 });
  await writeFile(FRESHNESS_PATH, `${JSON.stringify(productFreshness, null, 2)}\n`, { mode: 0o600 });
  if (apply) {
    if (planSha256 !== planSha) fail('plan_sha256_mismatch');
    if (!inserts.length) fail('apply_plan_has_no_inserts');
    const now = new Date().toISOString();
    const audit = { id: `recent-catchup-${runId}`, kind: 'shopify_recent_catchup_v1', run_id: runId, plan_sha256: planSha256, counts, at: now };
    const reconciledCount = orderInserts.filter(row => row.data.accounting_reconciliation?.source === 'quickbooks_online'
      && row.data.accounting_reconciliation?.status === 'verified').length;
    if (reconciledCount !== qboPlan.counts.confirmed) fail('qbo_patch_count_mismatch');
    const pool = new Pool({ connectionString: target.toString() });
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const inserted = await client.query(`WITH inserted AS (
        INSERT INTO public.um_rows(tbl,id,data,deleted,updated_at)
        SELECT rows.tbl,rows.id,rows.data,false,now()
        FROM jsonb_to_recordset($1::jsonb) AS rows(tbl text,id text,data jsonb)
        ON CONFLICT (tbl,id) DO NOTHING RETURNING tbl,id
      ) SELECT 1/CASE WHEN COUNT(*)=$2 THEN 1 ELSE 0 END AS verified FROM inserted`,
      [JSON.stringify(inserts.map(row => ({ tbl: row.table, id: row.id, data: row.data }))), inserts.length]);
      if (Number(inserted.rows[0]?.verified) !== 1) fail('insert_count_mismatch');
      const audited = await client.query(`INSERT INTO public.um_rows(tbl,id,data,deleted,updated_at)
        VALUES ('staging_imports',$1,$2::jsonb,false,now()) ON CONFLICT (tbl,id) DO NOTHING RETURNING id`,
      [audit.id, JSON.stringify(audit)]);
      if (audited.rows.length !== 1) fail('staging_import_audit_conflict');
      await client.query('COMMIT');
    } catch (error) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch { /* ignore rollback errors */ }
      }
      throw error;
    } finally {
      client?.release();
      await pool.end();
    }
    console.log(summary);
    return;
  }
  await writeFile(PLAN_PATH, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
  await writeFile(DRYRUN_PATH, `${summary}\n`, { mode: 0o600 });
  console.log(summary);
}

main().catch(error => {
  console.error(`recent_catchup_failed: ${String(error.message || 'unknown_error')}`);
  process.exitCode = 1;
});
