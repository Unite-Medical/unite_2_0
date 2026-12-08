import {neon} from '@neondatabase/serverless';
import {safeEqual, sendJson} from '../_lib/http.js';
import {dropShipFollowUp, pickupRequestFollowUp} from '../_lib/dropShip.js';
import {audit, emailCustomerPickupRequest, emailVendorTrackingLink, patchPo} from '../_lib/dropShipStore.js';

// Hourly: remind suppliers who haven't entered tracking and customers who haven't sent pickup details, then hand the order to ops as a task.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.UNITE_ENVIRONMENT === 'staging') return sendJson(res, 200, {ok: true, skipped: 'staging_manual_testing'});
  if (req.method !== 'GET') return sendJson(res, 405, {error: 'method_not_allowed'});
  if (!process.env.CRON_SECRET || !safeEqual(String(req.headers.authorization || ''), 'Bearer ' + process.env.CRON_SECRET)) return sendJson(res, 401, {error: 'unauthorized'});
  if (!process.env.DATABASE_URL) return sendJson(res, 503, {error: 'not_configured'});
  const sql = neon(process.env.DATABASE_URL);
  const now = new Date();
  let reminded = 0, escalated = 0;
  try {
    const rows = await sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'po_type'='drop_ship' AND data->>'status'='sent'`;
    for (const po of rows.map((row) => row.data)) {
      const pickup = pickupRequestFollowUp(po, now);
      if (pickup.action === 'remind') {
        const result = await emailCustomerPickupRequest(sql, po, {reminder: true, actorId: 'drop_ship_follow_up', now});
        if (result.ok) reminded += 1;
        continue;
      }
      if (pickup.action === 'escalate') {
        const at = now.toISOString();
        const task = {id: `task_ds_pickup_${po.id}`, kind: 'drop_ship_pickup_follow_up', subject: `Get the carrier, pickup date and BOL/PRO from ${po.customer_name || 'the customer'} · ${po.order_number}`, owner_email: 'ops@unitemedical.net', status: 'open', ref_type: 'order', ref_id: po.order_id, payload: {purchase_order_id: po.id, requested_at: po.customer_pickup_requested_at}, created_at: at};
        await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('tasks',${task.id},${JSON.stringify(task)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO NOTHING`;
        await patchPo(sql, po.id, {customer_pickup_escalated_at: at}, {status: 'sent'});
        await audit(sql, 'drop_ship.customer_pickup_escalated', {refId: po.id, orderId: po.order_id, actorId: 'drop_ship_follow_up', at});
        escalated += 1;
        continue;
      }
      const next = dropShipFollowUp(po, now);
      if (next.action === 'remind' && po.vendor_email) {
        const result = await emailVendorTrackingLink(sql, po, {reminder: true, actorId: 'drop_ship_follow_up', now});
        if (result.ok) reminded += 1;
      } else if (next.action === 'escalate' || (next.action === 'remind' && !po.vendor_email)) {
        const at = now.toISOString();
        const task = {id: `task_ds_tracking_${po.id}`, kind: 'drop_ship_tracking_follow_up', subject: po.customer_pickup ? `Confirm the customer pickup with ${po.vendor_name} · ${po.order_number}` : `Get tracking from ${po.vendor_name} · ${po.order_number}`, owner_email: 'ops@unitemedical.net', status: 'open', ref_type: 'order', ref_id: po.order_id, payload: {purchase_order_id: po.id, po_number: po.qbo?.doc_number || po.doc_number, sent_at: po.sent_at}, created_at: at};
        await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('tasks',${task.id},${JSON.stringify(task)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO NOTHING`;
        await patchPo(sql, po.id, {tracking_escalated_at: at, tracking_reminder_at: po.tracking_reminder_at || at}, {status: 'sent'});
        await audit(sql, 'drop_ship.tracking_escalated', {refId: po.id, orderId: po.order_id, actorId: 'drop_ship_follow_up', at});
        escalated += 1;
      }
    }
    return sendJson(res, 200, {ok: true, reminded, escalated});
  } catch (error) {
    console.error('drop_ship_follow_up_failed', error?.message || error);
    return sendJson(res, 500, {error: 'drop_ship_follow_up_failed'});
  }
}
