import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest } from '../_lib/auth.js';
import { readRawBody, safeEqual, sendJson } from '../_lib/http.js';
import { importEmailedPurchaseOrder } from '../_lib/qboReceiving.js';
import { qboAccessContext } from '../_lib/qboTokens.js';

export function createQboReceivingWorker({ env = process.env, getSql = () => neon(env.DATABASE_URL),
  getContext = qboAccessContext, importOrder = importEmailedPurchaseOrder } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
    if (!env.DATABASE_URL || !env.QBO_PO_WEBHOOK_VERIFIER) {
      return sendJson(res, 200, { ok: true, skipped: 'qbo_po_import_not_configured' });
    }
    if (req.method === 'GET' && (!env.CRON_SECRET || !safeEqual(req.headers.authorization || '', `Bearer ${env.CRON_SECRET}`))) {
      return sendJson(res, 403, { error: 'not_authorized' });
    }
    try {
      const sql = getSql();
      if (req.method === 'POST') {
        const live = await authorizeLiveRequest(req, sql, { roles: ['admin'] });
        if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, { error: live.reason });
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
          return sendJson(res, 415, { error: 'json_required' });
        }
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
          return sendJson(res, 403, { error: 'same_origin_required' });
        }
        const { event_id: eventId } = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
        if (!/^whe_[a-f0-9]{28}$/.test(eventId)) return sendJson(res, 400, { error: 'invalid_event_id' });
        const rows = await sql`UPDATE um_rows SET data=data || '{"status":"pending","attempts":0,"last_error":null,"claimed_at":null,"claim_token":null,"processed_at":null}'::jsonb,updated_at=now()
          WHERE tbl='webhook_events' AND id=${eventId} AND deleted=false AND data->>'source'='qbo'
            AND data->>'type'='purchase_order.emailed' AND data->>'verified'='true' AND data->>'status' IN ('failed','dead')
          RETURNING id`;
        return rows.length ? sendJson(res, 200, { ok: true }) : sendJson(res, 409, { error: 'qbo_po_event_not_retryable' });
      }

      const token = randomUUID();
      const claimed = await sql`WITH due AS (
        SELECT id FROM um_rows WHERE tbl='webhook_events' AND deleted=false AND data->>'source'='qbo'
          AND data->>'type'='purchase_order.emailed' AND data->>'verified'='true'
          AND (data->>'status'='pending' OR (data->>'status'='retry' AND updated_at<now()-interval '5 minutes')
            OR (data->>'status'='in_flight' AND updated_at<now()-interval '5 minutes'))
          ORDER BY updated_at ASC LIMIT 5 FOR UPDATE SKIP LOCKED
      ) UPDATE um_rows SET data=data || jsonb_build_object('status','in_flight','claim_token',${token}::text,'claimed_at',now(),
        'attempts',COALESCE((data->>'attempts')::int,0)+1),updated_at=now()
        WHERE tbl='webhook_events' AND id IN (SELECT id FROM due) RETURNING data`;
      let contextPromise;
      const outcomes = await Promise.all(claimed.map(async ({ data: event }) => {
        let outcome;
        try {
          contextPromise ||= getContext(sql);
          outcome = await importOrder(sql, event, await contextPromise);
        } catch (error) {
          const code = /^[a-z_]{1,90}$/.test(error.message) ? error.message : 'qbo_po_import_temporarily_unavailable';
          outcome = { status: event.attempts < 8 ? 'retry' : 'dead', reason: code };
        }
        const patch = { status: outcome.status, outcome: outcome.reason, ref_id: outcome.poId || null,
          last_error: outcome.status === 'processed' ? null : `${outcome.reason} (QuickBooks PO ID ${event.payload.qbo_id})`,
          claimed_at: null, claim_token: null, processed_at: new Date().toISOString() };
        await sql`UPDATE um_rows SET data=data || ${JSON.stringify(patch)}::jsonb,updated_at=now()
          WHERE tbl='webhook_events' AND id=${event.id} AND data->>'claim_token'=${token}`;
        return outcome.status;
      }));
      return sendJson(res, 200, { ok: true, statuses: outcomes });
    } catch {
      return sendJson(res, 503, { error: 'qbo_po_worker_unavailable' });
    }
  };
}

export default createQboReceivingWorker();
