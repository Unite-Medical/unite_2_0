import { neon } from '@neondatabase/serverless';
import { authorizeLiveRequest, sessionFromRequest } from '../_lib/auth.js';
import { allowedAppOrigins } from '../_lib/appOrigin.js';
import { readRawBody, sendJson } from '../_lib/http.js';
import {
  STAFF_BUG_ROLES,
  enrichBugWithLLM,
  scrubPath,
  scrubText,
} from '../_lib/bugReport.js';

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4),
  );
}

async function findSimilarOpenReports(sql, { route, note, category }) {
  if (!sql) return [];
  try {
    const cleanRoute = scrubPath(route || '/');
    const rows = await sql`
      SELECT id, data, updated_at
      FROM um_rows
      WHERE tbl = 'bug_reports'
        AND deleted = false
        AND COALESCE(data->>'status', 'open') NOT IN ('resolved', 'ignored')
      ORDER BY updated_at DESC
      LIMIT 40
    `;
    const noteTokens = tokenize(note);
    const scored = [];
    for (const row of rows || []) {
      const data = row?.data || {};
      const sameRoute = scrubPath(data.route || '/') === cleanRoute;
      const sameCategory = (data.category === 'feature' ? 'feature' : 'bug') === category;
      const rowTokens = tokenize(`${data.title || ''} ${data.description || ''}`);
      let overlap = 0;
      for (const tok of noteTokens) {
        if (rowTokens.has(tok)) overlap += 1;
      }
      const score = (sameRoute ? 2 : 0) + (sameCategory ? 1 : 0) + overlap * 2;
      if ((sameRoute && overlap >= 1) || overlap >= 2) {
        scored.push({
          score,
          id: row.id,
          title: scrubText(data.title, 120) || 'Open report',
          category: data.category === 'feature' ? 'feature' : 'bug',
          severity: data.severity || 'P2',
          status: data.status || 'open',
          route: scrubPath(data.route || '/'),
          linear_issue_identifier: data.linear_issue_identifier || null,
          linear_issue_url: data.linear_issue_url || null,
        });
      }
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((item) => ({
        id: item.id,
        title: item.title,
        category: item.category,
        severity: item.severity,
        status: item.status,
        route: item.route,
        linear_issue_identifier: item.linear_issue_identifier,
        linear_issue_url: item.linear_issue_url,
      }));
  } catch {
    return [];
  }
}

export function createBugEnrichHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  authorize = authorizeLiveRequest,
  getSession = sessionFromRequest,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST') {
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }

    const origin = req.headers?.origin;
    if (origin && !allowedAppOrigins(env).has(origin)) {
      return sendJson(res, 403, { error: 'forbidden_origin' });
    }

    const sql = createSql();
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

    let body = req.body;
    if (body === undefined || body === null || typeof body === 'string') {
      const raw = typeof body === 'string' ? body : await readRawBody(req, { maxBytes: 700_000 });
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(res, 400, { error: 'invalid_json' });
      }
    }

    const note = scrubText(body?.note || body?.description, 2500);
    if (!note && !body?.screenshot) {
      return sendJson(res, 400, { error: 'note_or_screenshot_required' });
    }

    const category = body?.category === 'feature' ? 'feature' : 'bug';
    const [llmResult, similarReports] = await Promise.all([
      enrichBugWithLLM(body, { env, fetchImpl }),
      findSimilarOpenReports(sql, { route: body?.route, note, category }),
    ]);

    return sendJson(res, 200, {
      ok: true,
      llm_ok: Boolean(llmResult.ok),
      model: llmResult.model || null,
      enriched: llmResult.ok ? llmResult.enriched : null,
      similar_reports: similarReports,
      reason: llmResult.ok ? null : (llmResult.reason || null),
    });
  };
}

export default createBugEnrichHandler();
