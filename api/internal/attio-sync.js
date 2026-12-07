import process from 'node:process';
import { neon } from '@neondatabase/serverless';
import { safeEqual, sendJson } from '../_lib/http.js';
import { syncUniteToAttio } from '../_lib/attioSync.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.UNITE_ENVIRONMENT === 'staging') {
    return sendJson(res, 200, { ok: true, skipped: 'staging_manual_testing' });
  }
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!process.env.CRON_SECRET || !safeEqual(String(req.headers.authorization || ''), 'Bearer ' + process.env.CRON_SECRET)) {
    return sendJson(res, 401, { error: 'unauthorized' });
  }
  if (!process.env.DATABASE_URL || !process.env.ATTIO_API_KEY) {
    return sendJson(res, 503, { error: 'not_configured' });
  }
  const url = new URL(req.url || '/api/internal/attio-sync', 'http://localhost');
  const explicitDryRun = url.searchParams.get('dry_run') === '1' || url.searchParams.get('dry_run') === 'true';
  const liveEnabled = process.env.ATTIO_SYNC_ENABLED === 'true';
  const dryRun = explicitDryRun || !liveEnabled;
  const limitParam = Number(url.searchParams.get('limit') || 100);
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(250, Math.floor(limitParam)) : 100;
  try {
    const result = await syncUniteToAttio(neon(process.env.DATABASE_URL), { dryRun, limit });
    if (!liveEnabled && !explicitDryRun) result.dry_run_reason = 'ATTIO_SYNC_ENABLED_not_true';
    return sendJson(res, 200, result);
  } catch {
    return sendJson(res, 500, { error: 'attio_sync_failed' });
  }
}
