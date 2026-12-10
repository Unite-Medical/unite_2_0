import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest } from '../_lib/auth.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import { isOrderApprover } from '../_lib/orderApproval.js';
import { invoicesAwaitingReview, releaseInvoiceEmail } from '../_lib/orderAccounting.js';

// Customer invoices wait here after QuickBooks creates them. Finance and admins can see the list; only Damon or
// Ashley can send, one invoice or several at once.
export function createInvoiceReviewHandler({getSql = () => process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null, authorize = authorizeLiveRequest, list = invoicesAwaitingReview, release = releaseInvoiceEmail, env = process.env} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, {error: 'method_not_allowed'});
    const sql = getSql();
    if (!sql) return sendJson(res, 503, {error: 'not_configured'});
    try {
      const live = await authorize(req, sql, {roles: ['admin', 'finance']});
      if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, {error: live.reason});
      const canSend = isOrderApprover(live.session, env);
      if (req.method === 'GET') return sendJson(res, 200, {ok: true, can_send: canSend, invoices: await list(sql)});
      const origin = req.headers.origin;
      if (!origin || new URL(origin).host !== (req.headers['x-forwarded-host'] || req.headers.host)) return sendJson(res, 403, {error: 'Use Finance to send invoices.'});
      if (!canSend) return sendJson(res, 403, {error: 'Only Damon or Ashley can send customer invoices.'});
      const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
      const ids = [...new Set((Array.isArray(body.job_ids) ? body.job_ids : []).map(String))];
      if (ids.length > 25) return sendJson(res, 400, {error: 'Send at most 25 invoices at a time.'});
      if (!ids.length) return sendJson(res, 400, {error: 'Choose at least one invoice.'});
      const results = [];
      for (const id of ids) results.push(await release(sql, id, live.session));
      return sendJson(res, 200, {ok: true, results});
    } catch {
      return sendJson(res, 400, {error: 'Unable to send invoices.'});
    }
  };
}
export default createInvoiceReviewHandler();
