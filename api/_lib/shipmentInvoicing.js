// Customers are invoiced as goods ship, not for the whole order on approval: each shipment
// (warehouse handoff, supplier tracking or customer pickup) gets its own QuickBooks invoice for
// exactly what shipped, and the order's invoices can never add up to more than was ordered.
const round = n => Math.round(Number(n) * 100) / 100;
const SHIPPED_ORDER = ['shipped', 'delivered', 'closed'];

const termsStart = order => order.po_date || String(order.placed_at || order.created_at || '').slice(0, 10);
// Same rule as the QuickBooks invoice: net terms run from the customer PO date; otherwise due on the invoice date.
export function shipmentDueDate(order, shippedAt) {
 const days = Number(String(order.payment_terms).match(/^net(\d+)$/)?.[1] || 0), start = days > 0 && /^\d{4}-\d{2}-\d{2}$/.test(termsStart(order)) ? termsStart(order) : String(shippedAt).slice(0, 10);
 const due = new Date(start + 'T12:00:00Z'); due.setUTCDate(due.getUTCDate() + days);
 return Number.isNaN(due.getTime()) ? null : due.toISOString().slice(0, 10);
}

export const shipmentJobId = (orderId, key) => `qbo-invoice-${orderId}~${key}`;
export const shipmentInvoiceRowId = (orderId, key) => `INV-${orderId}~${key}`;

// Card orders are paid up front, so they keep a single invoice for the whole order.
export function invoicesPerShipment(order = {}) {
 return order.payment_method !== 'card' && order.payment_status !== 'paid';
}

const lineTotal = item => round(item.ext_price ?? Number(item.qty) * Number(item.unit_price));

// What has physically left for the customer, in the order it shipped, as order-item quantities.
export function shippedParts({order, items = [], purchaseOrders = []}) {
 const remaining = new Map(items.map(i => [i.id, Number(i.qty)]));
 const take = (sku, qty) => {
  const lines = [];
  for (const item of items.filter(i => i.sku === sku)) {
   const n = Math.min(qty, remaining.get(item.id) || 0);
   if (n > 0) { lines.push({order_item_id: item.id, sku, qty: n}); remaining.set(item.id, remaining.get(item.id) - n); qty -= n; }
  }
  return qty > 0 ? null : lines;
 };
 const parts = [];
 const plan = Array.isArray(order.shipment_plan) ? order.shipment_plan : [];
 if (plan.length) {
  // Order freight is billed once: on the part that ships now, or the first part when every item comes from suppliers.
  const freightKey = (plan.find(s => s.phase === 'now') || plan[0]).id;
  plan.forEach((s, index) => {
   if (s.status !== 'shipped') return;
   const lines = [];
   for (const a of s.items || []) { const got = take(a.sku, Number(a.qty)); if (!got) return parts.push({key: s.id, invalid: true}); lines.push(...got); }
   parts.push({key: s.id, label: 'Shipment ' + (index + 1) + ' of ' + plan.length, shipped_at: s.shipped_at || s.handoff?.at || order.shipped_at || null,
    freight: s.id === freightKey ? Number(order.freight || 0) : 0, lines});
  });
 } else if (order.fulfillment_mode === 'vendor_drop_ship') {
  const shipped = purchaseOrders
   .filter(po => po.order_id === order.id && po.source === 'drop_ship' && po.status === 'shipped' && !po.shipment_id)
   .sort((a, b) => String(a.shipped_at).localeCompare(String(b.shipped_at)) || String(a.id).localeCompare(String(b.id)));
  shipped.forEach((po, index) => {
   const lines = (po.line_items || []).map(l => {
    const item = items.find(i => i.id === l.order_item_id);
    const n = item ? Math.min(Number(l.qty), remaining.get(item.id) || 0) : 0;
    if (item) remaining.set(item.id, (remaining.get(item.id) || 0) - n);
    return item && n === Number(l.qty) ? {order_item_id: item.id, sku: item.sku, qty: n} : null;
   });
   if (!lines.length || lines.includes(null)) return parts.push({key: po.id, invalid: true});
   const pickup = (po.shipments || []).some(s => s.pickup);
   parts.push({key: po.id, label: (pickup ? 'Picked up' : 'Shipped') + ', supplier PO ' + (po.qbo?.doc_number || po.doc_number || po.id), shipped_at: po.shipped_at || null,
    freight: index === 0 ? Number(order.freight || 0) : 0, lines});
  });
 } else if (SHIPPED_ORDER.includes(order.status)) {
  parts.push({key: 'shipment-1', label: 'Shipment', shipped_at: order.shipped_at || null, freight: Number(order.freight || 0),
   lines: items.map(i => ({order_item_id: i.id, sku: i.sku, qty: Number(i.qty)}))});
 }
 return parts;
}

// New invoice jobs for shipments that don't have one yet. A shipment is only ever invoiced once
// (deterministic job id), and quantities beyond what was ordered stop for accounting review.
export function planShipmentInvoices({order, items = [], purchaseOrders = [], parent, existing = [], now = new Date()}) {
 const at = now.toISOString();
 const byKey = new Map(existing.map(j => [j.shipment_key, j]));
 const invoiced = new Map();
 for (const job of existing) for (const l of job.lines || []) invoiced.set(l.order_item_id, (invoiced.get(l.order_item_id) || 0) + Number(l.qty));
 let taxBilled = round(existing.reduce((n, j) => n + Number(j.tax || 0), 0));
 const subtotal = round(items.reduce((n, i) => n + lineTotal(i), 0));
 const jobs = [], invoices = [], issues = [];
 const parts = shippedParts({order, items, purchaseOrders});
 for (const part of parts) {
  if (byKey.has(part.key)) continue;
  if (part.invalid) { issues.push({key: part.key, reason: 'shipment_quantities_do_not_match_order'}); continue; }
  // Paid in full before it shipped (e.g. a bank payment for the whole order): billing again would double-charge.
  if (order.payment_status === 'paid') { issues.push({key: part.key, reason: 'order_already_paid_in_full'}); continue; }
  const over = part.lines.find(l => (invoiced.get(l.order_item_id) || 0) + l.qty > Number(items.find(i => i.id === l.order_item_id)?.qty || 0));
  if (over) { issues.push({key: part.key, reason: 'would_invoice_more_than_ordered'}); continue; }
  for (const l of part.lines) invoiced.set(l.order_item_id, (invoiced.get(l.order_item_id) || 0) + l.qty);
  const goods = round(part.lines.reduce((n, l) => { const i = items.find(x => x.id === l.order_item_id); return n + round(l.qty * Number(i.unit_price)); }, 0));
  const complete = items.every(i => (invoiced.get(i.id) || 0) >= Number(i.qty));
  const tax = complete ? round(Number(order.tax || 0) - taxBilled) : subtotal > 0 ? round(Number(order.tax || 0) * goods / subtotal) : 0;
  taxBilled = round(taxBilled + tax);
  const freight = round(part.freight || 0), total = round(goods + freight + tax);
  const id = shipmentJobId(order.id, part.key), invoiceId = shipmentInvoiceRowId(order.id, part.key);
  jobs.push({id, kind: 'qbo_shipment_invoice', parent_job_id: parent.id, order_id: order.id, shipment_key: part.key, shipment_label: part.label,
   shipped_at: part.shipped_at || at, lines: part.lines, goods, freight, tax, total, invoice_id: invoiceId,
   commerce_order_id: parent.commerce_order_id, commerce_customer_id: parent.commerce_customer_id, customer_id: parent.customer_id,
   source_order_number: parent.source_order_number, status: 'queued', attempts: 0, automatic_numbering: true, created_at: at, updated_at: at});
  invoices.push({id: invoiceId, order_id: order.id, kind: 'shipment_invoice', shipment_key: part.key, shipment_label: part.label,
   customer_id: order.customer_id, customer_name: order.customer_name, amount: total, total, balance: total, paid_amount: 0,
   terms: order.payment_terms, due_date: shipmentDueDate(order, part.shipped_at || at), status: 'open', accounting_status: 'queued', created_at: at});
 }
 const allInvoiced = items.length > 0 && items.every(i => (invoiced.get(i.id) || 0) >= Number(i.qty));
 return {jobs, invoices, issues, complete: allInvoiced};
}

// The order with only this shipment's lines and charges, ready for the QuickBooks invoice builder.
export function shipmentBillingOrder(order, items, job) {
 const billed = job.lines.map(l => {
  const item = items.find(i => i.id === l.order_item_id);
  if (!item) throw new Error('A shipped line is no longer on the order.');
  return {...item, qty: l.qty, quantity: l.qty, ext_price: round(l.qty * Number(item.unit_price))};
 });
 return {
  order: {...order, freight: job.freight, tax: job.tax, total: job.total, placed_at: job.shipped_at, terms_start: termsStart(order), invoice_note: 'Unite order ' + order.id + ' · ' + job.shipment_label},
  items: billed,
 };
}

// Creates the invoice jobs for anything that shipped since the last run. Run by the QuickBooks order outbox.
export async function queueShipmentInvoices(sql, {now = new Date()} = {}) {
 const rows = async (query) => (await query).map(r => r.data);
 const parents = await rows(sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND deleted=false AND data->>'status'='per_shipment' ORDER BY updated_at ASC LIMIT 50`);
 const queued = [];
 for (const parent of parents) {
  const order = (await rows(sql`SELECT data FROM um_rows WHERE tbl='orders' AND id=${parent.order_id} AND deleted=false`))[0];
  if (!order || ['cancelled', 'canceled', 'refunded'].includes(order.status)) continue;
  const items = await rows(sql`SELECT data FROM um_rows WHERE tbl='order_items' AND data->>'order_id'=${order.id} AND deleted=false ORDER BY length(id),id`);
  const purchaseOrders = order.fulfillment_mode === 'vendor_drop_ship'
   ? await rows(sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND data->>'order_id'=${order.id} AND deleted=false`) : [];
  const existing = await rows(sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND data->>'parent_job_id'=${parent.id} AND deleted=false`);
  const plan = planShipmentInvoices({order, items, purchaseOrders, parent, existing, now});
   for (const [index, job] of plan.jobs.entries()) {
   const inserted = await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES ('accounting_jobs',${job.id},${JSON.stringify(job)}::jsonb,false,now()) ON CONFLICT (tbl,id) DO NOTHING RETURNING id`;
   if (!inserted.length) continue;
   await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES ('invoices',${plan.invoices[index].id},${JSON.stringify(plan.invoices[index])}::jsonb,false,now()) ON CONFLICT (tbl,id) DO NOTHING`;
   queued.push(job.id);
  }
  const issues = plan.issues.length ? plan.issues : null;
  const done = plan.complete && !issues;
  if (done || JSON.stringify(issues) !== JSON.stringify(parent.shipment_invoice_issues || null)) {
   const patch = JSON.stringify({shipment_invoice_issues: issues, ...(issues ? {last_error: 'A shipment could not be invoiced automatically. Accounting review is required.'} : {last_error: null}), ...(done ? {status: 'invoiced_per_shipment'} : {}), updated_at: now.toISOString()});
   await sql`UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now() WHERE tbl='accounting_jobs' AND id=${parent.id} AND deleted=false AND data->>'status'='per_shipment'`;
  }
 }
 return queued;
}

// What the printed invoice shows for one shipment: only the lines, freight and tax billed on it, not the whole order.
export function shipmentInvoiceDocument(job, items) {
 if (!job?.lines) return null;
 const lines = job.lines.map(l => {
  const i = items.find(x => x.id === l.order_item_id);
  return i ? {id: i.id, sku: i.sku, name: i.name, qty: l.qty, unit_price: i.unit_price, ext_price: round(l.qty * Number(i.unit_price))} : null;
 });
 return lines.includes(null) ? null : {freight: job.freight, tax: job.tax, items: lines};
}
