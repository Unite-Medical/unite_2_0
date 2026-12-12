import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planShipmentInvoices, shipmentBillingOrder, invoicesPerShipment, shipmentJobId } from '../api/_lib/shipmentInvoicing.js';
import { buildOrderInvoice, invoicePoReference, planInvoiceEmail, postOrderInvoice, syncAccountingJob } from '../api/_lib/orderAccounting.js';

const now = new Date('2026-12-09T15:00:00Z');
const parent = { id: 'qbo-invoice-UM-1', commerce_order_id: 'c1', commerce_customer_id: 'cc1', customer_id: 'org1', source_order_number: 'UM-1' };
const items = [
  { id: 'UM-1-1', order_id: 'UM-1', sku: '57508', name: 'Hibiclens', qty: 30, unit_price: 775, ext_price: 23250 },
  { id: 'UM-1-2', order_id: 'UM-1', sku: '57508', name: 'Hibiclens', qty: 11, unit_price: 650, ext_price: 7150 },
  { id: 'UM-1-3', order_id: 'UM-1', sku: 'GLV', name: 'Gloves', qty: 10, unit_price: 10, ext_price: 100 },
];
const order = { id: 'UM-1', customer_id: 'org1', customer_name: 'Luxe', po_number: 'P260707', payment_method: 'ach', payment_status: 'unpaid', payment_terms: 'due_on_receipt', status: 'payment_pending', freight: 25, tax: 305, total: 30830, placed_at: '2026-12-08T00:00:00Z' };
const split = (s1, s2) => ({ ...order, status: 'partially_shipped', shipment_plan: [
  { id: 'now', phase: 'now', status: s1, shipped_at: '2026-12-09T10:00:00Z', items: [{ sku: '57508', qty: 30 }] },
  { id: 'later', phase: 'later', status: s2, shipped_at: '2026-12-20T10:00:00Z', items: [{ sku: '57508', qty: 11 }, { sku: 'GLV', qty: 10 }] },
] });

test('nothing is invoiced until something ships; card orders keep one invoice', () => {
  assert.deepEqual(planShipmentInvoices({ order, items, parent, now }).jobs, []);
  assert.equal(invoicesPerShipment(order), true);
  assert.equal(invoicesPerShipment({ ...order, payment_method: 'card' }), false);
  assert.equal(invoicesPerShipment({ ...order, payment_status: 'paid' }), false);
});

test('each shipment is invoiced for only what shipped; the last one settles the tax', () => {
  const first = planShipmentInvoices({ order: split('shipped', 'planned'), items, parent, now });
  assert.equal(first.jobs.length, 1);
  const [a] = first.jobs;
  assert.equal(a.id, shipmentJobId('UM-1', 'now'));
  assert.deepEqual(a.lines, [{ order_item_id: 'UM-1-1', sku: '57508', qty: 30 }]);
  assert.deepEqual([a.goods, a.freight, a.tax, a.total, a.shipment_label], [23250, 25, 232.5, 23507.5, 'Shipment 1 of 2']);
  assert.equal(first.invoices[0].amount, 23507.5);
  assert.equal(first.complete, false);

  const second = planShipmentInvoices({ order: split('shipped', 'shipped'), items, parent, existing: first.jobs, now });
  assert.equal(second.jobs.length, 1);
  const [b] = second.jobs;
  assert.deepEqual(b.lines, [{ order_item_id: 'UM-1-2', sku: '57508', qty: 11 }, { order_item_id: 'UM-1-3', sku: 'GLV', qty: 10 }]);
  assert.deepEqual([b.goods, b.freight, b.tax], [7250, 0, 72.5]);
  assert.equal(a.total + b.total, order.total);
  assert.equal(second.complete, true);
});

test('a shipment already invoiced is never invoiced again, and nothing bills past the order', () => {
  const first = planShipmentInvoices({ order: split('shipped', 'planned'), items, parent, now });
  assert.deepEqual(planShipmentInvoices({ order: split('shipped', 'planned'), items, parent, existing: first.jobs, now }).jobs, []);
  const manual = [{ shipment_key: 'manual', lines: items.map((i) => ({ order_item_id: i.id, qty: i.qty })), tax: 305 }];
  const over = planShipmentInvoices({ order: { ...order, status: 'shipped' }, items, parent, existing: manual, now });
  assert.deepEqual(over.jobs, []);
  assert.equal(over.issues[0].reason, 'would_invoice_more_than_ordered');
});

test('an order paid in full before shipping is held for accounting instead of billed again', () => {
  const paid = planShipmentInvoices({ order: { ...split('shipped', 'planned'), payment_status: 'paid' }, items, parent, now });
  assert.deepEqual([paid.jobs.length, paid.issues[0].reason], [0, 'order_already_paid_in_full']);
});

test('shipment invoices are paid through Finance, not the order-total QuickBooks payment sync', async () => {
  const { usesQboInvoicePaymentSync } = await import('../api/_lib/qboInvoicePayments.js');
  const env = { QBO_PAYMENT_SYNC_ENABLED: 'true' };
  assert.equal(usesQboInvoicePaymentSync({ qbo_invoice_id: '1', order_id: 'UM-1', kind: 'shipment_invoice' }, env), false);
  assert.equal(usesQboInvoicePaymentSync({ qbo_invoice_id: '1', order_id: 'UM-1' }, env), true);
});

test('a supplier pickup invoices the purchase-order lines at each line’s price', () => {
  const dropShip = { ...order, fulfillment_mode: 'vendor_drop_ship', freight: 0, tax: 0, total: 30400 };
  const po = { id: 'po_ds_1', order_id: 'UM-1', source: 'drop_ship', status: 'shipped', doc_number: '1025', shipped_at: '2026-12-10T00:00:00Z', shipments: [{ pickup: true }],
    line_items: [{ order_item_id: 'UM-1-1', qty: 30 }, { order_item_id: 'UM-1-2', qty: 11 }] };
  const plan = planShipmentInvoices({ order: dropShip, items: items.slice(0, 2), purchaseOrders: [po, { ...po, id: 'po_ds_2', status: 'sent' }], parent, now });
  assert.equal(plan.jobs.length, 1);
  assert.deepEqual([plan.jobs[0].total, plan.jobs[0].shipment_label, plan.complete], [30400, 'Picked up, supplier PO 1025', true]);
});

test('the QuickBooks invoice carries only the shipment, its label and the customer PO', () => {
  const [job] = planShipmentInvoices({ order: split('shipped', 'planned'), items, parent, now }).jobs;
  const billing = shipmentBillingOrder(split('shipped', 'planned'), items, job);
  const payload = buildOrderInvoice(billing.order, billing.items, { customer_id: '171', items: { '57508': '9', GLV: '8' }, shipping_item_id: '3', tax_code_id: '5' });
  assert.equal(payload.Line.length, 2);
  assert.equal(payload.TxnDate, '2026-12-09');
  assert.equal(payload.PrivateNote, 'Unite order UM-1 · Shipment 1 of 2 · PO P260707');
  assert.equal(invoicePoReference(payload), 'P260707');
  const email = planInvoiceEmail({ order: { ...order, approval: { requested_by: 'jacobe@unitemedical.net' }, contact_email: 'ap@luxe.example' }, job: { ...job, status: 'synced', invoice_email: { status: 'pending', released_by: 'ashley@unitemedical.net' } }, invoice: { id: '1', total: job.total, po_reference: 'P260707' }, now });
  assert.deepEqual([email.action, email.record.shipment_label, email.record.total], ['send', 'Shipment 1 of 2', 23507.5]);
});

test('a shipment invoice uses its own QuickBooks request ID and skips the legacy lookup', async () => {
  const [job] = planShipmentInvoices({ order: split('shipped', 'planned'), items, parent, now }).jobs;
  const billing = shipmentBillingOrder(split('shipped', 'planned'), items, job);
  const urls = [];
  const fetchImpl = async (url, options = {}) => {
    urls.push(url);
    if (url.includes('preferences')) return { ok: true, json: async () => ({ Preferences: { SalesFormsPrefs: { CustomTxnNumbers: false } } }) };
    const body = JSON.parse(options.body);
    return { ok: true, json: async () => ({ Invoice: { Id: '77', DocNumber: '40460', TotalAmt: job.total, PrivateNote: body.PrivateNote, CustomerRef: { value: '171' } } }) };
  };
  const ref = await postOrderInvoice({ order: billing.order, items: billing.items, mapping: { customer_id: '171', items: { '57508': '9' }, shipping_item_id: '3', tax_code_id: '5' },
    context: { realmId: 'R', environment: 'sandbox', accessToken: 't' }, invoiceKey: 'now', fetchImpl });
  assert.equal(ref.doc_number, '40460');
  assert.equal(urls.some((u) => u.includes('DocNumber')), false);
  const orderLevel = urls.find((u) => u.includes('requestid=')).match(/requestid=(\w+)/)[1];
  assert.equal(orderLevel.length, 40);
});

test('an approved terms order waits for shipments instead of invoicing the whole order', async () => {
  const writes = [], fetches = [];
  const rows = { 'accounting_jobs:qbo-invoice-UM-1': { ...parent, order_id: 'UM-1', invoice_id: 'INV-UM-1', status: 'queued' }, 'orders:UM-1': order };
  const sql = async (strings, ...values) => {
    const q = strings.join('?');
    if (q.startsWith('SELECT data FROM um_rows')) return rows[values[0] + ':' + values[1]] ? [{ data: rows[values[0] + ':' + values[1]] }] : [];
    writes.push({ q, patch: JSON.parse(values[0]) });
    return q.includes('RETURNING id') ? [{ id: 'x' }] : [];
  };
  const out = await syncAccountingJob(sql, 'qbo-invoice-UM-1', { getContext: async () => { fetches.push(1); }, fetchImpl: async () => { fetches.push(1); } });
  assert.equal(out.status, 'per_shipment');
  assert.equal(fetches.length, 0);
  assert.equal(writes[0].patch.status, 'per_shipment');
  assert.deepEqual([writes[1].patch.status, writes[1].patch.void_reason], ['void', 'invoiced_per_shipment']);
});

test('a shipment invoice is dated when it ships, but net terms run from the customer PO date (or the order date)', () => {
  const mapping = { customer_id: '171', items: { '57508': '9', GLV: '8' }, shipping_item_id: '3', tax_code_id: '5' };
  const net30 = { ...split('shipped', 'planned'), payment_terms: 'net30' };
  const [job] = planShipmentInvoices({ order: net30, items, parent, now }).jobs;
  const fromOrder = buildOrderInvoice(shipmentBillingOrder(net30, items, job).order, shipmentBillingOrder(net30, items, job).items, mapping);
  assert.deepEqual([fromOrder.TxnDate, fromOrder.DueDate], ['2026-12-09', '2027-01-07']);
  const withPo = { ...net30, po_date: '2026-12-01' };
  const billed = shipmentBillingOrder(withPo, items, job);
  const fromPo = buildOrderInvoice(billed.order, billed.items, mapping);
  assert.deepEqual([fromPo.TxnDate, fromPo.DueDate], ['2026-12-09', '2026-12-31']);
  const onReceipt = shipmentBillingOrder({ ...withPo, payment_terms: 'due_on_receipt' }, items, job);
  assert.equal(buildOrderInvoice(onReceipt.order, onReceipt.items, mapping).DueDate, '2026-12-09');
});

test('shipment invoice row carries the due date QuickBooks will use', async () => {
  const { shipmentDueDate } = await import('../api/_lib/shipmentInvoicing.js');
  assert.equal(shipmentDueDate({ payment_terms: 'net30', po_date: '2026-12-01', placed_at: '2026-12-05T10:00:00Z' }, '2026-12-10T18:08:12Z'), '2026-12-31');
  assert.equal(shipmentDueDate({ payment_terms: 'net30', placed_at: '2026-12-05T10:00:00Z' }, '2026-12-10T18:08:12Z'), '2027-01-04');
  assert.equal(shipmentDueDate({ payment_terms: 'due_on_receipt', po_date: '2026-12-01' }, '2026-12-10T18:08:12Z'), '2026-12-10');
});

test('a printed shipment invoice lists only that shipment’s lines, freight and tax', async () => {
  const { shipmentInvoiceDocument } = await import('../api/_lib/shipmentInvoicing.js');
  const items = [{ id: 'i1', sku: 'A', name: 'Test A', qty: 300, unit_price: 5.55 }, { id: 'i2', sku: 'B', name: 'Test B', qty: 10, unit_price: 2 }];
  const doc = shipmentInvoiceDocument({ lines: [{ order_item_id: 'i1', sku: 'A', qty: 100 }], freight: 0, tax: 4.5 }, items);
  assert.deepEqual(doc, { freight: 0, tax: 4.5, items: [{ id: 'i1', sku: 'A', name: 'Test A', qty: 100, unit_price: 5.55, ext_price: 555 }] });
  assert.equal(shipmentInvoiceDocument(undefined, items), null);
  assert.equal(shipmentInvoiceDocument({ lines: [{ order_item_id: 'gone', qty: 1 }] }, items), null);
});

