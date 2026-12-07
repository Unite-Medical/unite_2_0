import { neon } from '@neondatabase/serverless';
import { sendJson, safeEqual, readRawBody, logEvent } from './http.js';
import { authorizeLiveRequest } from './auth.js';

function wmsClient() {
  const url = process.env.DATABASE_URL;
  return url ? neon(url) : null;
}

/**
 * Standard guarded entrypoint for the api/wms/* POST routes.
 * Handles method + auth + config + body parsing, then calls `run(sql, body, session)`.
 */
export async function handleWmsRoute(req, res, run, options = {}) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  const sql = wmsClient();
  if (!sql) {
    return sendJson(res, 503, { error: 'not_configured', hint: 'Set DATABASE_URL to enable server-authoritative WMS writes.' });
  }
  const hasToken = Boolean(options.allowSyncToken && process.env.DB_SYNC_TOKEN && req.headers['x-sync-token']
    && safeEqual(req.headers['x-sync-token'], process.env.DB_SYNC_TOKEN));
  let session = null;
  if (!hasToken) {
    try {
      const live = await authorizeLiveRequest(req, sql, { roles: options.roles || ['admin', 'warehouse_manager', 'warehouse_operator'] });
      if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, { error: live.reason });
      session = live.session;
    } catch {
      return sendJson(res, 503, { error: 'authorization_unavailable' });
    }
  }
  try {
    const raw = await readRawBody(req);
    const body = JSON.parse(raw.toString('utf8') || '{}');
    await sql`CREATE TABLE IF NOT EXISTS um_rows (tbl TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), deleted BOOLEAN NOT NULL DEFAULT false, PRIMARY KEY (tbl, id))`;
    const result = await run(sql, body, session);
    return sendJson(res, result?.ok === false ? 400 : 200, result);
  } catch (err) {
    logEvent('wms', 'error', { route: req.url, error: err.message });
    return sendJson(res, 500, { error: 'wms_error', detail: err.message });
  }
}
