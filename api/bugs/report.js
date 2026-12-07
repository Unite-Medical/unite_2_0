import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest, sessionFromRequest } from '../_lib/auth.js';
import { allowedAppOrigins } from '../_lib/appOrigin.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import {
  STAFF_BUG_ROLES,
  buildBugRecord,
  createLinearBugIssue,
  logBugToIntercom,
  sendBugAlertToIntercom,
  triggerDevinBugWebhook,
} from '../_lib/bugReport.js';

const DEDUP_WINDOW_MS = 6 * 60 * 60 * 1000;
const AUTO_RATE_WINDOW_MS = 60 * 60 * 1000;
const AUTO_RATE_MAX = 5;
const SPIKE_WINDOW_MS = 15 * 60 * 1000;
const SPIKE_THRESHOLD = 3;
const SPIKE_COOLDOWN_MS = 30 * 60 * 1000;

function buildResponseBody({ isStaff, deduplicated, id, fingerprint, stored }) {
  const base = { ok: true, deduplicated, id, fingerprint };
  if (!isStaff) return base;
  return {
    ...base,
    linear_issue_identifier: stored?.linear_issue_identifier || null,
    linear_issue_url: stored?.linear_issue_url || null,
    intercom_conversation_id: stored?.intercom_conversation_id || null,
    devin_triggered: Boolean(stored?.devin_triggered),
  };
}

const MAX_SCREENSHOT_BYTES = 400_000;
const SCREENSHOT_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

async function uploadScreenshotIfConfigured(dataUrl, id, { env, putBlob }) {
  if (typeof dataUrl !== 'string' || !env?.BLOB_READ_WRITE_TOKEN) return null;
  const match = SCREENSHOT_DATA_URL_RE.exec(dataUrl);
  if (!match) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (!buf.length || buf.length > MAX_SCREENSHOT_BYTES) return null;
  try {
    const uploader = putBlob || (await import('@vercel/blob')).put;
    const blob = await uploader(`bug-reports/${id}.${ext}`, buf, {
      access: 'private',
      contentType: `image/${match[1]}`,
      addRandomSuffix: false,
      token: env.BLOB_READ_WRITE_TOKEN,
    });
    const pathname = blob?.pathname || `bug-reports/${id}.${ext}`;
    const baseUrl = env.APP_BASE_URL
      || ((env.UNITE_ENVIRONMENT || env.VERCEL_ENV) === 'production'
        ? 'https://www.unitemedical.net'
        : 'https://staging.unitemedical.net');
    return {
      pathname,
      contentType: `image/${match[1]}`,
      url: `${baseUrl.replace(/\/$/, '')}/api/bugs/report?screenshot=${encodeURIComponent(id)}`,
    };
  } catch {
    return null;
  }
}

export function createBugReportHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  authorize = authorizeLiveRequest,
  getSession = sessionFromRequest,
  putBlob = null,
  getBlob = null,
  env = process.env,
  fetchImpl = fetch,
  now = () => new Date(),
  autoRateLimitMax = AUTO_RATE_MAX,
} = {}) {
  const autoBuckets = new Map();
  let lastSpikeAlertMs = 0;

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST' && req.method !== 'GET') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }

    const origin = req.headers?.origin;
    if (origin && !allowedAppOrigins(env).has(origin)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }

    const sql = createSql();
    if (req.method === 'GET') {
      let session = null;
      if (sql) {
        const live = await authorize(req, sql, { roles: STAFF_BUG_ROLES });
        if (!live.ok) return sendJson(res, live.reason === 'forbidden' ? 403 : 401, { error: live.reason });
        session = live.session;
      } else {
        session = getSession(req);
        if (!session) return sendJson(res, 401, { error: 'sign_in_required' });
        if (!STAFF_BUG_ROLES.includes(session.role)) return sendJson(res, 403, { error: 'forbidden' });
      }
      const urlObj = new URL(req.url || '/api/bugs/report', 'https://staging.unitemedical.net');
      const screenshotId = urlObj.searchParams.get('screenshot');
      if (screenshotId) {
        if (!sql || !env?.BLOB_READ_WRITE_TOKEN) return sendJson(res, 404, { error: 'screenshot_not_found' });
        const rows = await sql`
          SELECT data FROM um_rows
          WHERE tbl = 'bug_reports' AND id = ${screenshotId} AND deleted = false
          LIMIT 1
        `;
        const pathname = rows?.[0]?.data?.screenshot_pathname;
        if (!pathname) return sendJson(res, 404, { error: 'screenshot_not_found' });
        try {
          const getter = getBlob || (await import('@vercel/blob')).get;
          const result = await getter(pathname, { access: 'private', token: env.BLOB_READ_WRITE_TOKEN });
          if (!result?.stream) return sendJson(res, 404, { error: 'screenshot_not_found' });
          const chunks = [];
          for await (const chunk of result.stream) chunks.push(chunk);
          res.statusCode = 200;
          res.setHeader('Content-Type', rows[0].data.screenshot_content_type || 'image/jpeg');
          res.end(Buffer.concat(chunks));
          return;
        } catch {
          return sendJson(res, 404, { error: 'screenshot_not_found' });
        }
      }
      if (!sql || !session?.email) return sendJson(res, 200, { ok: true, items: [] });
      const rows = await sql`
        SELECT id, data FROM um_rows
        WHERE tbl = 'bug_reports'
          AND deleted = false
          AND LOWER(data->>'reporter_email') = LOWER(${session.email})
        ORDER BY updated_at DESC
        LIMIT 25
      `;
      const items = rows.map((row) => ({
        id: row.id,
        category: row.data?.category === 'feature' ? 'feature' : 'bug',
        title: row.data?.title || 'Bug report',
        severity: row.data?.severity || 'P2',
        status: row.data?.status || 'open',
        route: row.data?.route || '/',
        created_at: row.data?.created_at || null,
        status_updated_at: row.data?.status_updated_at || null,
        devin_triggered: Boolean(row.data?.devin_triggered),
        linear_issue_identifier: row.data?.linear_issue_identifier || null,
        linear_issue_url: row.data?.linear_issue_url || null,
      }));
      return sendJson(res, 200, { ok: true, items });
    }

    let body;
    try {
      body = JSON.parse((await readRawBody(req)).toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }

    const kind = body?.kind === 'auto' ? 'auto' : 'manual';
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

    if (kind === 'manual' && !String(body?.title || body?.description || '').trim() && !body?.screenshot) {
      return sendJson(res, 400, { error: 'title_or_description_required' });
    }
    if (kind === 'auto' && !String(body?.error_message || body?.errorMessage || body?.title || '').trim()) {
      return sendJson(res, 400, { error: 'error_message_required' });
    }

    const isStaff = STAFF_BUG_ROLES.includes(session.role);
    const current = now();
    const record = buildBugRecord(
      { ...body, screenshot_url: undefined, screenshotUrl: undefined },
      session,
      {
        environment: env.UNITE_ENVIRONMENT || env.VERCEL_ENV || 'staging',
        now: current,
      },
    );
    if (!isStaff && record.severity === 'P0') {
      record.severity = 'P1';
    }
    if (isStaff && body?.screenshot) {
      const uploaded = await uploadScreenshotIfConfigured(body.screenshot, record.id, { env, putBlob });
      if (uploaded) {
        record.screenshot_url = uploaded.url;
        record.screenshot_pathname = uploaded.pathname;
        record.screenshot_content_type = uploaded.contentType;
      } else if (!String(body?.title || body?.description || '').trim()) {
        return sendJson(res, 503, { error: 'screenshot_upload_failed' });
      }
    }

    const maybeSendAlert = async (storedRecord) => {
      if (!env.BUG_ALERT_RECIPIENTS || storedRecord.category === 'feature') return;
      const nowMs = current.getTime();
      let shouldAlert = isStaff && storedRecord.severity === 'P0';
      let spikeHits = 0;
      if (!shouldAlert && sql && nowMs - lastSpikeAlertMs >= SPIKE_COOLDOWN_MS) {
        try {
          const spikeCutoff = new Date(nowMs - SPIKE_WINDOW_MS).toISOString();
          const rows = await sql`
            SELECT COALESCE(SUM(COALESCE((data->>'hit_count')::int, 1)), 0)::int AS hits
            FROM um_rows
            WHERE tbl = 'bug_reports'
              AND deleted = false
              AND COALESCE(data->>'category', 'bug') != 'feature'
              AND COALESCE(data->>'last_seen_at', data->>'created_at') >= ${spikeCutoff}
          `;
          spikeHits = Number(rows?.[0]?.hits || 0);
          if (spikeHits >= SPIKE_THRESHOLD) shouldAlert = true;
        } catch {
          // Non-blocking spike check.
        }
      }
      if (!shouldAlert) return;
      lastSpikeAlertMs = nowMs;
      const baseUrl = env.APP_BASE_URL
        || (storedRecord.environment === 'production'
          ? 'https://www.unitemedical.net'
          : 'https://staging.unitemedical.net');
      const subject = isStaff && storedRecord.severity === 'P0'
        ? `[P0 Alert] ${storedRecord.title}`
        : `[Error Spike] ${spikeHits} error hits in 15m on ${storedRecord.environment}`;
      const message = [
        `Latest issue: ${storedRecord.title}`,
        `Severity: ${storedRecord.severity} · Route: ${storedRecord.route}`,
        storedRecord.linear_issue_url ? `Linear: ${storedRecord.linear_issue_url}` : null,
        `Monitor: ${baseUrl.replace(/\/$/, '')}/admin/errors`,
      ].filter(Boolean).join('\n');
      await sendBugAlertToIntercom({ subject, message, env, fetchImpl }).catch(() => {});
    };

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
          const updated = {
            ...prev,
            hit_count: Number(prev.hit_count || 1) + 1,
            last_seen_at: current.toISOString(),
          };
          try {
            await sql`
              UPDATE um_rows
              SET data = ${JSON.stringify(updated)}::jsonb, updated_at = NOW()
              WHERE tbl = 'bug_reports' AND id = ${prev.id}
            `;
          } catch {
            // Non-blocking hit counter update.
          }
          await maybeSendAlert(updated);
          return sendJson(res, 200, buildResponseBody({
            isStaff,
            deduplicated: true,
            id: prev.id,
            fingerprint: record.fingerprint,
            stored: updated,
          }));
        }
      } catch {
        // Proceed if deduplication lookup fails so bug reports are never dropped.
      }
    }

    if (kind === 'auto' && !isStaff) {
      const actorKey = record.reporter_email || session.id || 'unknown';
      const nowMs = current.getTime();
      const recent = (autoBuckets.get(actorKey) || []).filter((ts) => nowMs - ts < AUTO_RATE_WINDOW_MS);
      if (recent.length >= autoRateLimitMax) {
        return sendJson(res, 429, { error: 'auto_report_rate_limited' });
      }
      if (sql) {
        try {
          const rateCutoff = new Date(nowMs - AUTO_RATE_WINDOW_MS).toISOString();
          const rows = await sql`
            SELECT COUNT(*)::int AS cnt FROM um_rows
            WHERE tbl = 'bug_reports'
              AND deleted = false
              AND data->>'kind' = 'auto'
              AND data->>'reporter_email' = ${record.reporter_email}
              AND data->>'created_at' >= ${rateCutoff}
          `;
          if (Number(rows?.[0]?.cnt || 0) >= autoRateLimitMax) {
            return sendJson(res, 429, { error: 'auto_report_rate_limited' });
          }
        } catch {
          // Fall back to in-memory bucket check above.
        }
      }
      recent.push(nowMs);
      autoBuckets.set(actorKey, recent);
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
      hit_count: 1,
      last_seen_at: record.created_at,
      linear_issue_id: linear.ok ? linear.id : null,
      linear_issue_identifier: linear.ok ? linear.identifier : null,
      linear_issue_url: linear.ok ? linear.url : null,
      intercom_conversation_id: intercom.ok ? intercom.conversation_id : null,
      devin_triggered: Boolean(devin.ok),
    };

    let persisted = false;
    if (sql) {
      try {
        await sql`
          INSERT INTO um_rows(tbl, id, data)
          VALUES('bug_reports', ${stored.id}, ${JSON.stringify(stored)}::jsonb)
        `;
        persisted = true;
      } catch {
        // Keep response successful only if an external integration accepted it.
      }
    }

    if (!persisted && !linear.ok && !intercom.ok && !devin.ok) {
      return sendJson(res, 503, { error: 'bug_reporting_unavailable' });
    }

    await maybeSendAlert(stored);

    return sendJson(res, 200, buildResponseBody({
      isStaff,
      deduplicated: false,
      id: stored.id,
      fingerprint: stored.fingerprint,
      stored,
    }));
  };
}

export default createBugReportHandler();
