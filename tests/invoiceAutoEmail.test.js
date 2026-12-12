import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoicePoReference, planInvoiceEmail, sendQboInvoice } from '../api/_lib/orderAccounting.js';
import { autoSentReport } from '../api/finance/auto-sent.js';

const now = new Date('2026-12-08T15:00:00Z');
const order = { id: 'UM-1', source_order_number: 'UM-1C211352', customer_name: 'Luxe Medical Group', po_number: 'P260707', contact_email: 'AP@luxe.example', order_source: 'admin', total: 30400,
  approval: { status: 'approved', requested_by: 'jacobe@unitemedical.net', approver_name: 'Damon Reed' } };
const job = { id: 'qbo-invoice-UM-1', order_id: 'UM-1', status: 'synced', invoice_email: { status: 'pending', released_by: 'ashley@unitemedical.net' } };
const invoice = { id: '9001', doc_number: '40612', total: 30400, po_reference: 'P260707', bill_email: 'ap@luxe.example' };

test('QuickBooks reads the customer PO from a P.O. custom field, else from the Unite memo', () => {
  assert.equal(invoicePoReference({ CustomField: [{ Name: 'P.O. Number', StringValue: ' P260707 ' }] }), 'P260707');
  assert.equal(invoicePoReference({ PrivateNote: 'Unite order UM-1 · PO P260707' }), 'P260707');
  assert.equal(invoicePoReference({ PrivateNote: 'Unite order UM-1' }), null);
});

test('a matching PO is emailed and records who entered and approved the order', () => {
  const plan = planInvoiceEmail({ order, job, invoice, customerPoAttached: true, now });
  assert.equal(plan.action, 'send');
  assert.equal(plan.to, 'ap@luxe.example');
  assert.deepEqual([plan.record.po_check, plan.record.entered_by, plan.record.approved_by, plan.record.customer_po_attached], ['matched', 'jacobe@unitemedical.net', 'Damon Reed', true]);
});

test('no customer PO does not block the email; a different PO in QuickBooks does', () => {
  assert.equal(planInvoiceEmail({ order: { ...order, po_number: '' }, job, invoice, now }).record.po_check, 'no_customer_po');
  assert.equal(planInvoiceEmail({ order: { ...order, po_number: '' }, job, invoice, now }).action, 'send');
  const held = planInvoiceEmail({ order, job, invoice: { ...invoice, po_reference: 'P999' }, now });
  assert.equal(held.action, 'hold');
  assert.match(held.record.reason, /P260707.*P999/);
  assert.equal(planInvoiceEmail({ order, job, invoice: { ...invoice, po_reference: 'p-260707' }, now }).action, 'send');
});

test('unknown rep, missing email, settings off, already sent or not synced never email', () => {
  assert.equal(planInvoiceEmail({ order: { ...order, approval: { status: 'approved' }, created_by: null }, job, invoice, now }).action, 'hold');
  assert.equal(planInvoiceEmail({ order: { ...order, contact_email: '' }, job, invoice: { ...invoice, bill_email: null }, now }).action, 'hold');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: { status: 'pending' } }, invoice, now }).action, 'review', 'not released by Damon or Ashley');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: { status: 'awaiting_review' } }, invoice, now }).action, 'none');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: undefined }, invoice, now }).action, 'none');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: { status: 'sent' } }, invoice, now }).action, 'none');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: { status: 'held' } }, invoice, now }).action, 'none');
  assert.equal(planInvoiceEmail({ order, job: { ...job, invoice_email: { status: 'failed', attempts: 3, released_by: 'ashley@unitemedical.net' } }, invoice, now }).action, 'hold');
  assert.equal(planInvoiceEmail({ order, job: { ...job, status: 'invoice_review_required' }, invoice, now }).action, 'none');
  assert.equal(planInvoiceEmail({ order: { ...order, order_source: 'catalog', approval: null }, job, invoice, now }).record.entered_by, 'customer (online order)');
});

test('QuickBooks is asked to email the invoice to the billing address', async () => {
  let called;
  const result = await sendQboInvoice({ context: { realmId: '1', environment: 'sandbox', accessToken: 't' }, invoiceId: '9001', to: 'ap@luxe.example',
    fetchImpl: async (url, options) => { called = { url, method: options.method }; return { ok: true, json: async () => ({ Invoice: { Id: '9001', EmailStatus: 'EmailSent' } }) }; } });
  assert.equal(called.method, 'POST');
  assert.match(called.url, /invoice\/9001\/send\?minorversion=75&sendTo=ap%40luxe\.example/);
  assert.equal(result.email_status, 'EmailSent');
  await assert.rejects(() => sendQboInvoice({ context: { realmId: '1', accessToken: 't' }, invoiceId: '1', to: 'a@b.co', fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }), /could not email/);
});

test('Ashley’s report totals invoices emailed, held, and supplier POs sent', () => {
  const report = autoSentReport({
    jobs: [{ invoice_email: { status: 'sent', at: '2026-12-08T14:00:00Z', total: 30400, customer_name: 'Luxe', entered_by: 'jacobe@unitemedical.net' } }, { invoice_email: { status: 'held', at: '2026-12-08T13:00:00Z', total: 50, reason: 'x' } }, {}],
    purchaseOrders: [{ id: 'po1', sent_at: '2026-12-08T12:00:00Z', vendor_name: 'Ford Medical', total_cost: 25800, qbo: { doc_number: '1025' }, delivery: 'quickbooks' }],
  });
  assert.deepEqual(report.totals, { invoices_sent: 1, invoices_sent_amount: 30400, invoices_held: 1, supplier_pos_sent: 1, supplier_pos_amount: 25800 });
  assert.equal(report.invoices[0].entered_by, 'jacobe@unitemedical.net');
  assert.equal(report.supplier_pos[0].doc_number, '1025');
});

test('report periods cover today, the week from Monday, and the calendar month', async () => {
  const { periodRange } = await import('../src/lib/autoSentPeriod.js');
  const wed = new Date(2026, 11, 9, 15, 30);
  const day = periodRange('day', wed), week = periodRange('week', wed), month = periodRange('month', wed);
  assert.equal(new Date(day.from).getDate(), 9);
  assert.equal(new Date(week.from).getDay(), 1);
  assert.equal(new Date(week.from).getDate(), 7);
  assert.equal(new Date(month.from).getDate(), 1);
  assert.equal(new Date(month.to).getMonth(), 0);
});

const fakeSql = (rows) => {
  const writes = [];
  const sql = async (strings, ...values) => {
    const q = strings.join('?');
    if (q.includes('purchase_orders')) return [];
    if (q.startsWith('SELECT data FROM um_rows')) return rows[values[0] + ':' + values[1]] ? [{ data: rows[values[0] + ':' + values[1]] }] : [];
    if (q.includes('RETURNING id')) return [{ id: values[1] }];
    writes.push(JSON.parse(values[0]));
    return [];
  };
  return { sql, writes };
};
const stored = (invoiceEmail) => ({ 'accounting_jobs:qbo-invoice-UM-1': { ...job, invoice: { ...invoice, bill_email: 'ap@luxe.example' }, invoice_email: invoiceEmail }, 'orders:UM-1': order });
const ctx = async () => ({ realmId: 'R1', environment: 'sandbox', accessToken: 't' });

test('an invoice from another QuickBooks company is held, never emailed', async () => {
  const { emailSyncedInvoice } = await import('../api/_lib/orderAccounting.js');
  const { sql, writes } = fakeSql(stored({ status: 'pending', realm_id: 'R-OLD', released_by: 'ashley@unitemedical.net' }));
  const calls = [];
  const out = await emailSyncedInvoice(sql, 'UM-1', { getContext: ctx, fetchImpl: async (url) => { calls.push(url); throw new Error('no'); }, now });
  assert.equal(out.record.status, 'held');
  assert.equal(calls.length, 0);
  assert.equal(writes.at(-1).invoice_email.status, 'held');
});

test('a retry after a timed-out send checks QuickBooks and does not email twice', async () => {
  const { emailSyncedInvoice } = await import('../api/_lib/orderAccounting.js');
  const { sql } = fakeSql(stored({ status: 'failed', attempts: 1, realm_id: 'R1', released_by: 'ashley@unitemedical.net' }));
  const methods = [];
  const out = await emailSyncedInvoice(sql, 'UM-1', { getContext: ctx, now, fetchImpl: async (url, options) => { methods.push(options.method || 'GET'); return { ok: true, json: async () => ({ Invoice: { Id: '9001', EmailStatus: 'EmailSent' } }) }; } });
  assert.equal(out.record.status, 'sent');
  assert.deepEqual(methods, ['GET']);
});

test('a first attempt in the same company emails once', async () => {
  const { emailSyncedInvoice } = await import('../api/_lib/orderAccounting.js');
  const { sql } = fakeSql(stored({ status: 'pending', realm_id: 'R1', released_by: 'ashley@unitemedical.net' }));
  const methods = [];
  const out = await emailSyncedInvoice(sql, 'UM-1', { getContext: ctx, now, fetchImpl: async (url, options) => { methods.push(options.method || 'GET'); return { ok: true, json: async () => ({ Invoice: { Id: '9001', EmailStatus: 'EmailSent' } }) }; } });
  assert.equal(out.record.status, 'sent');
  assert.deepEqual(methods, ['POST']);
});

test('a synced invoice waits for review; only Damon or Ashley releasing it emails the customer, once', async () => {
  const { releaseInvoiceEmail, invoicesAwaitingReview } = await import('../api/_lib/orderAccounting.js');
  const { createInvoiceReviewHandler } = await import('../api/finance/invoice-review.js');
  const waiting = { ...job, invoice: { ...invoice }, invoice_email: { status: 'awaiting_review', realm_id: 'R1' } };
  const listSql = async (strings) => strings.join('?').includes("tbl='accounting_jobs'") ? [{ data: waiting }] : strings.join('?').includes("tbl='orders'") ? [{ id: 'UM-1', data: order }] : [];
  const [row] = await invoicesAwaitingReview(listSql, { now });
  assert.deepEqual([row.job_id, row.invoice_number, row.total, row.to, row.will_hold], ['qbo-invoice-UM-1', '40612', 30400, 'ap@luxe.example', null]);

  let state = { ...waiting };
  const posts = [];
  const sql = async (strings, ...values) => {
    const q = strings.join('?');
    if (q.includes('purchase_orders')) return [];
    if (q.startsWith('SELECT data FROM um_rows')) return values[0] === 'accounting_jobs' ? [{ data: state }] : values[0] === 'orders' ? [{ data: order }] : [];
    if (q.includes("'awaiting_review' RETURNING id")) { if (state.invoice_email.status !== 'awaiting_review') return []; state = { ...state, invoice_email: { ...state.invoice_email, ...JSON.parse(values[0]) } }; return [{ id: state.id }]; }
    if (q.includes('RETURNING id')) return [{ id: state.id }];
    state = { ...state, ...JSON.parse(values[0]) };
    return [];
  };
  const fetchImpl = async (url, options) => { posts.push(options.method); return { ok: true, json: async () => ({ Invoice: { Id: '9001', EmailStatus: 'EmailSent' } }) }; };
  const first = await releaseInvoiceEmail(sql, state.id, { email: 'ashley@unitemedical.net' }, { getContext: ctx, fetchImpl, now });
  assert.deepEqual([first.status, state.invoice_email.status, state.invoice_email.released_by, posts], ['sent', 'sent', 'ashley@unitemedical.net', ['POST']]);
  assert.equal((await releaseInvoiceEmail(sql, state.id, { email: 'damon@unitemedical.net' }, { getContext: ctx, fetchImpl, now })).status, 'not_waiting');
  assert.equal(posts.length, 1);

  const env = { ORDER_APPROVER_EMAILS: 'ashley@unitemedical.net' };
  const call = async (session, method, jobIds = ['a', 'a']) => {
    const released = [];
    const handler = createInvoiceReviewHandler({ getSql: () => ({}), authorize: async () => ({ ok: true, session }), list: async () => [row], release: async (_s, id) => { released.push(id); return { job_id: id, status: 'sent' }; }, env });
    const res = { setHeader() {}, end(v) { this.body = JSON.parse(v); } };
    const req = { method, headers: { origin: 'https://x.test', host: 'x.test' }, readable: true, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ job_ids: jobIds })); } };
    await handler(req, res);
    return { status: res.statusCode, body: res.body, released };
  };
  const finance = await call({ role: 'finance', email: 'other@unitemedical.net' }, 'POST');
  assert.deepEqual([finance.status, finance.released], [403, []]);
  assert.equal((await call({ role: 'finance', email: 'other@unitemedical.net' }, 'GET')).body.can_send, false);
  const ashley = await call({ role: 'finance', email: 'ashley@unitemedical.net' }, 'POST');
  assert.deepEqual([ashley.status, ashley.released], [200, ['a']]);
  const oversized = await call({ role: 'finance', email: 'ashley@unitemedical.net' }, 'POST', ['a', 'b']);
  assert.deepEqual([oversized.status, oversized.released], [400, []]);
});
