import { neon } from '@neondatabase/serverless';
import { buildWebhookEvent } from '../_lib/events.js';
import { hmacBase64, readRawBody, safeEqual, sendJson } from '../_lib/http.js';

const emailedPurchaseOrder = /^qbo\.purchase[-_]?order\.emailed\.v1$/i;

export function qboPurchaseOrderEvents(notifications) {
  return notifications
    .filter((event) => emailedPurchaseOrder.test(event?.type)
      && typeof event.id === 'string' && event.id.length > 0 && event.id.length <= 250
      && /^\d{1,30}$/.test(event.intuitaccountid) && /^\d{1,30}$/.test(event.intuitentityid)
      && typeof event.time === 'string' && Number.isFinite(Date.parse(event.time)))
    .map((event) => buildWebhookEvent({
      source: 'qbo',
      type: 'purchase_order.emailed',
      verified: true,
      payload: {
        id: `${event.intuitaccountid}:${event.id}`,
        realm_id: String(event.intuitaccountid),
        qbo_id: String(event.intuitentityid),
        emailed_at: new Date(event.time).toISOString(),
      },
    }));
}

export function createQboPurchaseOrderWebhook({ env = process.env, getSql = () => neon(env.DATABASE_URL) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    if (!env.QBO_PO_WEBHOOK_VERIFIER || !env.DATABASE_URL) return sendJson(res, 503, { error: 'not_configured' });
    try {
      const raw = await readRawBody(req);
      if (raw.length > 2_000_000) return sendJson(res, 413, { error: 'payload_too_large' });
      const signature = req.headers['intuit-signature'];
      if (typeof signature !== 'string' || !safeEqual(signature, hmacBase64(env.QBO_PO_WEBHOOK_VERIFIER, raw))) {
        return sendJson(res, 401, { error: 'signature_verification_failed' });
      }
      let notifications;
      try { notifications = JSON.parse(raw.toString('utf8')); }
      catch { return sendJson(res, 400, { error: 'invalid_json' }); }
      if (!Array.isArray(notifications)) return sendJson(res, 400, { error: 'invalid_notifications' });
      const events = qboPurchaseOrderEvents(notifications);
      if (events.length) {
        const sql = getSql();
        await sql`INSERT INTO um_rows (tbl,id,data,deleted,updated_at)
          SELECT 'webhook_events',event->>'id',event,false,now()
          FROM jsonb_array_elements(${JSON.stringify(events)}::jsonb) AS events(event)
          ON CONFLICT (tbl,id) DO NOTHING`;
      }
      return sendJson(res, 200, { received: true });
    } catch {
      return sendJson(res, 503, { error: 'qbo_po_webhook_storage_unavailable' });
    }
  };
}

export default createQboPurchaseOrderWebhook();
