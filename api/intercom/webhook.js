import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { readRawBody, sendJson } from '../_lib/http.js';
import {
  STAFF_BUG_ROLES,
  buildBugRecord,
  createLinearBugIssue,
  scrubText,
  triggerDevinBugWebhook,
} from '../_lib/bugReport.js';

function verifyIntercomSignature(rawBuf, headerSig, secret) {
  if (!secret || !headerSig) return false;
  const expected = `sha1=${crypto.createHmac('sha1', secret).update(rawBuf).digest('hex')}`;
  const a = Buffer.from(String(headerSig).trim());
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

async function isStaffEmail(email, { sql, env }) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return false;
  const allowedDomains = String(env.STAFF_EMAIL_DOMAINS || 'unitemedical.net')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (allowedDomains.some((domain) => clean.endsWith(`@${domain}`))) return true;
  if (!sql) return false;
  try {
    const rows = await sql`
      SELECT data->>'role' AS role, data->'roles' AS roles, data->>'status' AS status
      FROM um_rows
      WHERE tbl = 'profiles' AND deleted = false AND LOWER(data->>'email') = ${clean}
      LIMIT 1
    `;
    const row = rows?.[0];
    if (!row || row.status === 'removed' || row.status === 'disabled') return false;
    if (row.role && STAFF_BUG_ROLES.includes(row.role)) return true;
    if (Array.isArray(row.roles) && row.roles.some((r) => STAFF_BUG_ROLES.includes(r))) return true;
    return false;
  } catch {
    return false;
  }
}

async function postIntercomInternalNote(convId, body, { env, fetchImpl }) {
  const token = env.INTERCOM_ACCESS_TOKEN;
  if (!token || !convId) return;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'Intercom-Version': '2.11',
  };
  let adminId = env.INTERCOM_ADMIN_ID || null;
  if (!adminId) {
    try {
      const adminsRes = await fetchImpl('https://api.intercom.io/admins', { method: 'GET', headers });
      const adminsJson = await adminsRes.json().catch(() => ({}));
      adminId = adminsJson?.admins?.[0]?.id ? String(adminsJson.admins[0].id) : null;
    } catch {
      adminId = null;
    }
  }
  if (!adminId) return;
  await fetchImpl(`https://api.intercom.io/conversations/${encodeURIComponent(convId)}/reply`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message_type: 'note',
      type: 'admin',
      admin_id: adminId,
      body: scrubText(body, 2000),
    }),
  }).catch(() => {});
}

export function createIntercomWebhookHandler({
  createSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null),
  env = process.env,
  fetchImpl = fetch,
  now = () => new Date(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });

    const secret = env.INTERCOM_WEBHOOK_SECRET || env.INTERCOM_CLIENT_SECRET;
    if (!secret) return sendJson(res, 503, { error: 'webhook_not_configured' });

    const rawBuf = await readRawBody(req);
    const sig = req.headers?.['x-hub-signature'] || req.headers?.['X-Hub-Signature'];
    if (!verifyIntercomSignature(rawBuf, sig, secret)) {
      return sendJson(res, 401, { error: 'invalid_signature' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }

    const topic = String(payload?.topic || '');
    if (topic === 'ping') return sendJson(res, 200, { ok: true, pong: true });

    const item = payload?.data?.item || {};
    const convId = String(item?.id || '').trim();
    if (!convId) return sendJson(res, 200, { ok: true, ignored: true, reason: 'no_conversation_id' });

    const sql = createSql();
    const isAdminTagEvent = topic === 'conversation.admin.tagged' || topic === 'conversation_part.tag.created';
    const isUserMessageEvent = topic === 'conversation.user.created' || topic === 'conversation.user.replied';
    if (!isAdminTagEvent && !isUserMessageEvent) {
      return sendJson(res, 200, { ok: true, ignored: true, reason: 'unsupported_topic' });
    }

    const tags = Array.isArray(item?.tags?.tags)
      ? item.tags.tags
      : (Array.isArray(item?.tags) ? item.tags : []);
    const tagName = String(payload?.data?.item?.tag?.name || tags[tags.length - 1]?.name || '').trim();
    const hasBugTag = /^bug$/i.test(tagName) || tags.some((t) => /^bug$/i.test(String(t?.name || '').trim()));

    const parts = Array.isArray(item?.conversation_parts?.conversation_parts)
      ? item.conversation_parts.conversation_parts
      : [];
    const latestPart = parts.slice().reverse().find((p) => p?.body || p?.author);
    const actingAuthor = topic === 'conversation.user.replied'
      ? (latestPart?.author || {})
      : (item?.source?.author || item?.contacts?.contacts?.[0] || {});
    const authorEmail = String(actingAuthor?.email || '').trim();
    const authorName = String(actingAuthor?.name || '').trim();

    if (isAdminTagEvent) {
      if (!hasBugTag) {
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'non_bug_tag' });
      }
    } else {
      const staff = await isStaffEmail(authorEmail, { sql, env });
      if (!staff) {
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'non_staff_customer' });
      }
    }

    if (sql) {
      try {
        const existing = await sql`
          SELECT id FROM um_rows
          WHERE tbl = 'bug_reports'
            AND deleted = false
            AND data->>'intercom_conversation_id' = ${convId}
          LIMIT 1
        `;
        if (existing?.length) {
          return sendJson(res, 200, { ok: true, deduplicated: true, id: existing[0].id });
        }
      } catch {
        // Proceed if lookup fails.
      }
    }

    const bodyText = stripHtml(
      topic === 'conversation.user.replied'
        ? (latestPart?.body || item?.source?.body || '')
        : (item?.source?.body || latestPart?.body || ''),
    );
    const subjectText = stripHtml(item?.source?.subject || '');
    const title = (subjectText || bodyText.split('\n')[0] || `Intercom bug #${convId}`).slice(0, 140);

    const record = buildBugRecord(
      {
        kind: 'manual',
        severity: 'P1',
        title: `[Intercom] ${title}`,
        description: [
          bodyText,
          '',
          `Intercom conversation: https://app.intercom.com/a/apps/${env.INTERCOM_APP_ID || 'w9bdofob'}/inbox/inbox/all/conversations/${convId}`,
          isAdminTagEvent ? 'Escalated by staff via Intercom "bug" tag.' : 'Reported directly by staff via Intercom.',
        ].filter(Boolean).join('\n'),
        route: '/intercom',
      },
      {
        email: authorEmail || 'intercom@unitemedical.net',
        name: authorName || 'Intercom Staff',
        role: isAdminTagEvent ? 'intercom_tagged' : 'staff',
      },
      {
        environment: env.UNITE_ENVIRONMENT || env.VERCEL_ENV || 'production',
        now: now(),
      },
    );

    const linear = await createLinearBugIssue(record, { env, fetchImpl });
    const intercom = { ok: true, conversation_id: convId };
    const devin = await triggerDevinBugWebhook(record, { linear, intercom, env, fetchImpl });

    const stored = {
      ...record,
      status: 'open',
      hit_count: 1,
      last_seen_at: record.created_at,
      linear_issue_id: linear.ok ? linear.id : null,
      linear_issue_identifier: linear.ok ? linear.identifier : null,
      linear_issue_url: linear.ok ? linear.url : null,
      intercom_conversation_id: convId,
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
        // Non-blocking storage if external dispatch succeeded.
      }
    }

    if (!persisted && !linear.ok && !devin.ok) {
      return sendJson(res, 503, { error: 'bug_reporting_unavailable' });
    }

    const noteLines = [
      `Filed in Linear: ${linear.ok ? `${linear.identifier} (${linear.url})` : 'not configured'}`,
      devin.ok ? 'Devin has been triggered to investigate and open a fix PR.' : null,
    ].filter(Boolean).join('\n');
    await postIntercomInternalNote(convId, noteLines, { env, fetchImpl });

    return sendJson(res, 200, {
      ok: true,
      id: stored.id,
      linear_issue_identifier: stored.linear_issue_identifier,
      linear_issue_url: stored.linear_issue_url,
      devin_triggered: stored.devin_triggered,
    });
  };
}

export default createIntercomWebhookHandler();
