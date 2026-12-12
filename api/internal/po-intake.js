import {neon} from '@neondatabase/serverless';
import {safeEqual, sendJson} from '../_lib/http.js';
import {pollMailbox} from '../_lib/poIntakeProcess.js';

// Every 5 minutes: read new mail in po-intake@ and prepare draft orders. Staging polls only from the
// "Check inbox now" button so test mail isn't picked up twice.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.PO_INTAKE_ENABLED !== '1') return sendJson(res, 200, {ok: true, skipped: 'po_intake_disabled'});
  if (process.env.UNITE_ENVIRONMENT === 'staging') return sendJson(res, 200, {ok: true, skipped: 'staging_manual_testing'});
  if (req.method !== 'GET') return sendJson(res, 405, {error: 'method_not_allowed'});
  if (!process.env.CRON_SECRET || !safeEqual(String(req.headers.authorization || ''), 'Bearer ' + process.env.CRON_SECRET)) return sendJson(res, 401, {error: 'unauthorized'});
  if (!process.env.DATABASE_URL) return sendJson(res, 503, {error: 'not_configured'});
  try {
    const result = await pollMailbox(neon(process.env.DATABASE_URL));
    return sendJson(res, 200, {ok: result.ok, reason: result.reason || null, processed: result.processed.map(p => p.status), remaining: result.remaining || 0});
  } catch (error) {
    console.error('po_intake_poll_failed', error?.message || error);
    return sendJson(res, 500, {error: 'po_intake_poll_failed'});
  }
}
