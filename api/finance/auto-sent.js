import { neon } from '@neondatabase/serverless';
import { authorizeLiveProfile, sessionFromRequest } from '../_lib/auth.js';
import { sendJson } from '../_lib/http.js';

const MAX_RANGE_MS = 93 * 86400000;

// Ashley's report of what went out without a person clicking send: QuickBooks invoices emailed (or held) after
// approval, and supplier purchase orders sent, for a day, week or month.
export function autoSentReport({jobs = [], purchaseOrders = []} = {}) {
  const invoices = jobs.map((job) => job.invoice_email).filter(Boolean)
    .map((e) => ({status: e.status, at: e.at, customer_name: e.customer_name, order_id: e.order_id, order_number: e.order_number, shipment_label: e.shipment_label || null, invoice_id: e.invoice_id, invoice_number: e.invoice_number, total: Number(e.total || 0), to: e.to || null, customer_po_number: e.customer_po_number, po_check: e.po_check, customer_po_attached: Boolean(e.customer_po_attached), entered_by: e.entered_by, approved_by: e.approved_by, reason: e.reason || null}))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const supplierPos = purchaseOrders.map((po) => ({id: po.id, at: po.sent_at, doc_number: po.qbo?.doc_number || po.doc_number || null, vendor_name: po.vendor_name || null, vendor_email: po.vendor_email || null, total: Number(po.total_cost || 0), order_id: po.order_id || null, order_number: po.order_number || null, customer_name: po.customer_name || null, customer_po_number: po.customer_po_number || null, delivery: po.delivery || null, approved_by: po.approved_by_name || po.approved_by_email || null}))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const sent = invoices.filter((i) => i.status === 'sent');
  return {
    invoices, supplier_pos: supplierPos,
    totals: {invoices_sent: sent.length, invoices_sent_amount: Math.round(sent.reduce((n, i) => n + i.total, 0) * 100) / 100, invoices_held: invoices.filter((i) => i.status === 'held' || i.status === 'failed').length, supplier_pos_sent: supplierPos.length, supplier_pos_amount: Math.round(supplierPos.reduce((n, p) => n + p.total, 0) * 100) / 100},
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return sendJson(res, 405, {error: 'method_not_allowed'});
  const session = sessionFromRequest(req);
  if (!session) return sendJson(res, 401, {error: 'authentication_required'});
  if (!process.env.DATABASE_URL) return sendJson(res, 503, {error: 'not_configured'});
  const url = new URL(req.url, 'http://localhost');
  const from = new Date(url.searchParams.get('from') || ''), to = new Date(url.searchParams.get('to') || '');
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to - from > MAX_RANGE_MS) return sendJson(res, 400, {error: 'Choose a valid date range (up to 3 months).'});
  const sql = neon(process.env.DATABASE_URL);
  const profile = (await sql`SELECT data FROM um_rows WHERE tbl='profiles' AND id=${String(session.user_id)} AND deleted=false LIMIT 1`)[0]?.data || null;
  const live = authorizeLiveProfile(session, profile, {roles: ['admin', 'finance']});
  if (!live.ok) return sendJson(res, 403, {error: live.reason});
  const [fromIso, toIso] = [from.toISOString(), to.toISOString()];
  const [jobs, purchaseOrders] = await Promise.all([
    sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND deleted=false AND data->'invoice_email'->>'at' >= ${fromIso} AND data->'invoice_email'->>'at' < ${toIso}`,
    sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'sent_at' >= ${fromIso} AND data->>'sent_at' < ${toIso}`,
  ]);
  return sendJson(res, 200, {from: fromIso, to: toIso, ...autoSentReport({jobs: jobs.map((r) => r.data), purchaseOrders: purchaseOrders.map((r) => r.data)})});
}
