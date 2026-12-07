import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest } from '../_lib/auth.js';
import { allowedAppOrigins } from '../_lib/appOrigin.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import {
  sendBugAlertToIntercom,
  triggerDevinBugWebhook,
} from '../_lib/bugReport.js';

const VALID_STATUSES = ['open', 'in_review', 'resolved', 'ignored'];
const FIFTEEN_MIN_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function createBugListHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  authorize = authorizeLiveRequest,
  env = process.env,
  fetchImpl = fetch,
  now = () => new Date(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'GET' && req.method !== 'PATCH') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }

    const origin = req.headers?.origin;
    if (origin && !allowedAppOrigins(env).has(origin)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }

    const sql = createSql();
    if (!sql) return sendJson(res, 503, { error: 'database_unavailable' });

    const live = await authorize(req, sql, { roles: ['admin'] });
    if (!live.ok) {
      return sendJson(res, live.reason === 'forbidden' ? 403 : 401, { error: live.reason });
    }

    if (req.method === 'GET') {
      const rows = await sql`
        (
          SELECT id, data, updated_at FROM um_rows
          WHERE tbl = 'bug_reports' AND deleted = false
            AND COALESCE(data->>'status', 'open') IN ('open', 'in_review')
          ORDER BY updated_at DESC
          LIMIT 250
        )
        UNION ALL
        (
          SELECT id, data, updated_at FROM um_rows
          WHERE tbl = 'bug_reports' AND deleted = false
            AND COALESCE(data->>'status', 'open') NOT IN ('open', 'in_review')
          ORDER BY updated_at DESC
          LIMIT 250
        )
        ORDER BY updated_at DESC
      `;
      const currentMs = now().getTime();
      const items = rows.map((row) => ({
        ...row.data,
        id: row.id,
        status: row.data?.status || 'open',
        hit_count: Number(row.data?.hit_count || 1),
        last_seen_at: row.data?.last_seen_at || row.data?.created_at || row.updated_at,
      }));

      let last15m = 0;
      let last24h = 0;
      let auto24h = 0;
      let manual24h = 0;
      let openCount = 0;
      let p0Open = 0;
      const routeCounts = new Map();

      for (const item of items) {
        const seenMs = Date.parse(item.last_seen_at || item.created_at || '') || 0;
        const age = currentMs - seenMs;
        if (age <= FIFTEEN_MIN_MS) last15m += item.hit_count;
        if (age <= DAY_MS) {
          last24h += item.hit_count;
          if (item.kind === 'auto') auto24h += item.hit_count;
          else manual24h += item.hit_count;
          const r = item.route || '/';
          routeCounts.set(r, (routeCounts.get(r) || 0) + item.hit_count);
        }
        if (item.status === 'open' || item.status === 'in_review') {
          openCount += 1;
          if (item.severity === 'P0') p0Open += 1;
        }
      }

      const topRoutes = Array.from(routeCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([route, hits]) => ({ route, hits }));

      return sendJson(res, 200, {
        ok: true,
        summary: {
          last_15m: last15m,
          is_spiking: last15m >= 3,
          last_24h: last24h,
          auto_24h: auto24h,
          manual_24h: manual24h,
          open_count: openCount,
          p0_open: p0Open,
          top_routes: topRoutes,
        },
        items,
      });
    }

    let body;
    try {
      body = JSON.parse((await readRawBody(req)).toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }

    const id = String(body?.id || '').trim();
    if (!id) return sendJson(res, 400, { error: 'id_required' });

    const existing = await sql`
      SELECT data FROM um_rows
      WHERE tbl = 'bug_reports' AND id = ${id} AND deleted = false
      LIMIT 1
    `;
    if (!existing?.length) return sendJson(res, 404, { error: 'not_found' });

    const current = existing[0].data;
    const patch = {};

    if (body?.status) {
      if (!VALID_STATUSES.includes(body.status)) {
        return sendJson(res, 400, { error: 'invalid_status' });
      }
      patch.status = body.status;
      patch.status_updated_at = now().toISOString();
      patch.status_updated_by = live.session?.email || null;
    }

    let devinResult = null;
    if (body?.action === 'trigger_devin') {
      devinResult = await triggerDevinBugWebhook({ ...current, ...patch }, {
        linear: current.linear_issue_url
          ? { ok: true, id: current.linear_issue_id, identifier: current.linear_issue_identifier, url: current.linear_issue_url }
          : null,
        intercom: current.intercom_conversation_id
          ? { ok: true, conversation_id: current.intercom_conversation_id }
          : null,
        env,
        fetchImpl,
      });
      if (devinResult.ok) patch.devin_triggered = true;
    }

    let next = { ...current, ...patch };
    if (Object.keys(patch).length > 0) {
      const updatedRows = await sql`
        UPDATE um_rows
        SET data = data || ${JSON.stringify(patch)}::jsonb, updated_at = NOW()
        WHERE tbl = 'bug_reports' AND id = ${id}
        RETURNING data
      `;
      if (updatedRows?.[0]?.data) next = updatedRows[0].data;
    }

    if (body?.status === 'resolved' && env.BUG_ALERT_RECIPIENTS) {
      const subject = `[Bug Fixed] ${next.title}`;
      const message = [
        `Resolved by ${live.session?.email || 'engineering'}.`,
        `Route: ${next.route} · Severity: ${next.severity}`,
        next.linear_issue_url ? `Linear: ${next.linear_issue_url}` : null,
      ].filter(Boolean).join('\n');
      await sendBugAlertToIntercom({ subject, message, env, fetchImpl }).catch(() => {});
    }

    return sendJson(res, 200, {
      ok: true,
      item: next,
      ...(devinResult ? { devin: devinResult } : {}),
    });
  };
}

export default createBugListHandler();
