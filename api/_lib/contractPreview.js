import crypto from 'node:crypto';
import { atomicTransition, storedRow } from './atomicTransition.js';
import { resolveSchedulePrice } from './commerceWorkspace.js';
import { buildQuickQuoteCatalog } from './quickQuoteCatalog.js';
import { priceOrderLines } from './commerce.js';
import { shippingPackage } from './checkoutEstimate.js';

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const companyKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const emailKey = value => String(value || '').trim().toLowerCase();
const fail = error => ({ ok: false, error });

// A reviewed copy of an existing agreement. Never accept prices or schedule IDs
// from the browser. New negotiated prices still require the usual cost checks.
export function compareAgreement({ organization, customer, products, schedules, lines, contractRows, pricingRows, volumeBreakRows }) {
  if (!organization || organization.status !== 'active' || !['approved','manual_review'].includes(organization.approval_status))
    return fail('Account is unavailable for pricing.');
  if (!customer || customer.status === 'archived' || !emailKey(customer.email) ||
      emailKey(customer.email) !== emailKey(organization.contact_email) ||
      !companyKey(customer.company) || companyKey(customer.company) !== companyKey(organization.name))
    return fail('Check the original customer number, company and account email. They must match.');
  if (!Array.isArray(lines) || !lines.length || lines.length > 50 ||
      lines.some(l => !l?.sku || typeof l.sku !== 'string' || !Number.isSafeInteger(l.qty) || l.qty < 1 || l.qty > 100000) ||
      new Set(lines.map(l => l.sku)).size !== lines.length) return fail('Use one line per SKU with a positive whole quantity.');
  const options = { organization, products, pricingRows, volumeBreakRows, contractRows };
  if (lines.some(l => !products.some(p => p.sku === l.sku))) return fail('Check the exact active SKU for ' + lines.filter(l => !products.some(p => p.sku === l.sku)).map(l=>l.sku).join(', '));
  const current = priceOrderLines({ ...options, requestedLines: lines });
  if (!current.ok) return fail([current.sku, current.reason].join(' '));
  const additions = [];
  const comparison = current.lines.map(line => {
    const item = products.find(p => p.sku === line.sku);
    const choice = item?.variant_id && resolveSchedulePrice(item, 1, schedules);
    const schedule = schedules.find(s => s?.id && s.id === choice?.schedule_id);
    const row = schedule?.rows.find(r => r.id === choice.row_id);
    const result = { ...line, source: schedule?.name, agreed: choice?.schedule_id ? choice.unit_price : null };
    if (!row || !row.id || row.sku !== line.sku || (row.currency || schedule.currency || 'USD') !== 'USD' ||
        row.variant_id !== item.variant_id || choice.minimum_quantity !== 1 ||
        !Number.isFinite(choice.unit_price) || Number(choice.unit_price.toFixed(2)) !== choice.unit_price ||
        schedule.rows.some(r => r !== row && r.status === 'active' && r.variant_id === item.variant_id))
      return { ...result, issue: 'Review SKU, unit or quantity breaks' };
    const existing = contractRows.filter(c => c.org_id === organization.id && c.product_sku === line.sku);
    if (existing.length) {
      if (existing.length === 1 && line.pricing_basis === 'contract' && line.unit_price === choice.unit_price &&
          Number(existing[0].min_qty || 1) === 1) return { ...result, matched: true };
      return { ...result, issue: 'Review existing contract' };
    }
    const id = 'contract_' + crypto.createHash('sha256').update(organization.id + ':' + line.sku + ':1').digest('hex').slice(0,20);
    additions.push({ id, org_id: organization.id, min_qty: 1, product_sku: line.sku,
      status: 'active', unit_price: choice.unit_price, revision: 1, source_customer_id: customer.id,
      source_schedule_id: schedule.id, source_row_id: row.id, source_variant_id: item.variant_id });
    return result;
  });
  const proposed = priceOrderLines({ ...options, requestedLines: lines, contractRows: [...contractRows, ...additions] });
  const canApply = organization.approval_status === 'manual_review' && additions.length > 0 &&
    !comparison.some(r => r.issue) && proposed.ok &&
    proposed.lines.every((line,i) => line.pricing_basis === 'contract' && line.unit_price === comparison[i].agreed);
  return { ok: true, comparison, additions, subtotal: current.subtotal, proposed: canApply ? proposed.subtotal : null,
    check: canApply ? digest([organization.id, customer.id, comparison, additions]) : null,
    packingReview: shippingPackage(current.lines, products).reason === 'packing_review_required' };
}

export async function previewContracts(sql, orgId, body, actorId) {
  const customerId = String(body.customer_id || '').trim();
  if (!orgId || !customerId || customerId === 'undefined') return fail('Choose an account and enter the imported customer number.');
  const [organization, customer] = await Promise.all([storedRow(sql,'organizations',orgId), storedRow(sql,'commerce_customers',customerId)]);
  if (!customer || organization?.id !== orgId || String(customer?.id) !== customerId || !customer?.price_lists?.length)
    return fail('Check the customer number and assigned schedules.');
  const schedules = await Promise.all(customer.price_lists.map(id => storedRow(sql,'commerce_price_lists',id)));
  if (schedules.some(s => !s)) return fail('An assigned price schedule is missing.');
  const records = await sql`SELECT tbl,data FROM um_rows WHERE deleted=false AND
    (tbl IN ('products','commerce_products','pricing','volume_breaks') OR
    (tbl IN ('customer_contract_prices','addresses','account_payment_methods') AND data->>'org_id'=${orgId}))`;
  const rows = tbl => records.filter(r => r.tbl === tbl).map(r => r.data);
  const catalog = rows('commerce_products');
  const result = compareAgreement({ organization, customer, schedules, lines: body.lines,
    products: buildQuickQuoteCatalog(rows('products'), catalog), pricingRows: rows('pricing'),
    volumeBreakRows: rows('volume_breaks'), contractRows: rows('customer_contract_prices') });
  if (!result.ok) return result;
  const { additions, ...view } = result;
  if (body.action === 'preview') return { ...view, count: additions.length, approval: organization.approval_status,
    methods: rows('account_payment_methods').filter(m => m.status === 'active').map(m => m.method),
    addresses: rows('addresses').length };
  if (body.action !== 'import' || !result.check || result.check !== body.check)
    return fail('Review the prices again before applying.');
  const now = new Date().toISOString();
  const saved = additions.map(r => ({ ...r, created_by: actorId, updated_by: actorId, created_at: now, updated_at: now }));
  const checks = [];
  const check = (table,before) => checks.push({ table, id: String(before.id), before });
  check('organizations',organization);
  check('commerce_customers',customer);
  for (const s of schedules) check('commerce_price_lists',s);
  for (const r of saved) check('commerce_products',catalog.find(p => p.sku === r.product_sku && p.variant_id === r.source_variant_id && p.status === 'active'));
  const writes = saved.map(data => ({ table:'customer_contract_prices', before:null, data }));
  writes.push({ table:'audit_log', before:null, data: { id:'aud_'+crypto.randomUUID(), kind:'account.contract_prices_imported',
    ref_id:orgId, actor_id:actorId, created_at:now, payload:{ customer_id:customerId, prices:saved.map(r=>r.id) } } });
  const commit = await atomicTransition(sql,{ checks, writes });
  return commit.ok ? {ok:true, saved} : fail('Records changed. Refresh and review pricing again.');
}
