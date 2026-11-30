import { neon } from '@neondatabase/serverless';
import { logEvent, sendJson } from '../_lib/http.js';
import { syncQboInvoicePayments } from '../_lib/qboPaymentSync.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!process.env.CRON_SECRET || req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET) {
    return sendJson(res, 403, { error: 'unauthorized' });
  }
  if (process.env.QBO_PAYMENT_SYNC_ENABLED !== 'true') return sendJson(res, 200, { ok: true, skipped: 'disabled' });
  if (!process.env.DATABASE_URL) return sendJson(res, 503, { error: 'not_configured' });
  try {
    const summary = await syncQboInvoicePayments(neon(process.env.DATABASE_URL));
    if (summary.retry) logEvent('qbo.payment_sync', 'retry_required', { count: summary.retry });
    return sendJson(res, 200, { ok: true, ...summary });
  } catch {
    logEvent('qbo.payment_sync', 'retry_required', {});
    return sendJson(res, 503, { error: 'quickbooks_payment_sync_retry' });
  }
}
