import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest, sessionFromRequest } from '../_lib/auth.js';
import { allowedAppOrigins } from '../_lib/appOrigin.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import {
  STAFF_BUG_ROLES,
  buildBugRecord,
  createLinearBugIssue,
  logBugToIntercom,
  triggerDevinBugWebhook,
} from '../_lib/bugReport.js';

const DEDUP_WINDOW_MS = 6 * 60 * 60 * 1000;

export function createBugReportHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  authorize = authorizeLiveRequest,
  getSession = sessionFromRequest,
  env = process.env,
  fetchImpl = fetch,
  now = () => new Date(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });

    const origin = req.headers?.origin;
    if (origin && !allowedAppOrigins(env).has(origin)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }

    let body;
    try {
      body = JSON.parse((await readRawBody(req)).toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }

    const kind = body?.kind === 'auto' ? 'auto' : 'manual';
    const sql = createSql();
    let session = null;

    if (sql) {
      const live = await authorize(req, sql, kind === 'manual' ? { roles: STAFF_BUG_ROLES } : {});
      if (!live.ok) return sendJson(res, live.reason === 'forbidden' ? 403 : 401, { error: live.reason });
      session = live.session;
    } else {
      session = getSession(req);
      if (!session) return sendJson(res, 401, { error: 'sign_in_required' });
      if (kind === 'manual' && !STAFF_BUG_ROLES.includes(session.role)) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
    }

    if (kind === 'manual' && !String(body?.title || body?.description || '').trim()) {
      return sendJson(res, 400, { error: 'title_or_description_required' });
    }
    if (kind === 'auto' && !String(body?.error_message || body?.errorMessage || body?.title || '').trim()) {
      return sendJson(res, 400, { error: 'error_message_required' });
    }

    const current = now();
    const record = buildBugRecord(body, session, {
      environment: env.UNITE_ENVIRONMENT || env.VERCEL_ENV || 'staging',
      now: current,
    });

    if (sql && kind === 'auto') {
      try {
        const cutoff = new Date(current.getTime() - DEDUP_WINDOW_MS).toISOString();
        const existing = await sql`
          SELECT data FROM um_rows
          WHERE tbl = 'bug_reports'
            AND deleted = false
            AND data->>'fingerprint' = ${record.fingerprint}
            AND data->>'created_at' >= ${cutoff}
          ORDER BY updated_at DESC
          LIMIT 1
        `;
        if (existing?.length) {
          const prev = existing[0].data;
          return sendJson(res, 200, {
            ok: true,
            deduplicated: true,
            id: prev.id,
            fingerprint: record.fingerprint,
            linear_issue_url: prev.linear_issue_url || null,
            intercom_conversation_id: prev.intercom_conversation_id || null,
          });
        }
      } catch {
        // Proceed if deduplication lookup fails so bug reports are never dropped.
      }
    }

    const linear = await createLinearBugIssue(record, { env, fetchImpl });
    const intercom = await logBugToIntercom(record, {
      linearUrl: linear.ok ? linear.url : null,
      env,
      fetchImpl,
    });
    const devin = await triggerDevinBugWebhook(record, { linear, intercom, env, fetchImpl });

    const stored = {
      ...record,
      linear_issue_id: linear.ok ? linear.id : null,
      linear_issue_identifier: linear.ok ? linear.identifier : null,
      linear_issue_url: linear.ok ? linear.url : null,
      intercom_conversation_id: intercom.ok ? intercom.conversation_id : null,
      devin_triggered: Boolean(devin.ok),
    };

    if (sql) {
      try {
        await sql`
          INSERT INTO um_rows(tbl, id, data)
          VALUES('bug_reports', ${stored.id}, ${JSON.stringify(stored)}::jsonb)
        `;
      } catch {
        // Keep response successful when external tracking succeeded.
      }
    }

    return sendJson(res, 200, {
      ok: true,
      deduplicated: false,
      id: stored.id,
      fingerprint: stored.fingerprint,
      linear_issue_identifier: stored.linear_issue_identifier,
      linear_issue_url: stored.linear_issue_url,
      intercom_conversation_id: stored.intercom_conversation_id,
      devin_triggered: stored.devin_triggered,
    });
  };
}

export default createBugReportHandler();
