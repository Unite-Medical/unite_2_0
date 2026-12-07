import crypto from 'node:crypto';
import { hmacHex } from './http.js';

export const STAFF_BUG_ROLES = [
  'admin',
  'sales',
  'sales_manager',
  'customer_service',
  'warehouse_operator',
  'warehouse_manager',
  'finance',
  'sourcing',
  'sourcing_manager',
];

export const VALID_SEVERITIES = ['P0', 'P1', 'P2', 'P3'];

const LINEAR_PRIORITY = { P0: 1, P1: 2, P2: 3, P3: 4 };
const REDACT_PARAM_RE = /([?&](?:token|key|secret|password|auth|code|session|jwt|email)=)[^&#\s]+/gi;
const TOKEN_PATH_RE = /(\/(?:q|invite|reset-password|verify|magic-link)\/)[^/?#\s]+/gi;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;

export function scrubText(value, maxLen = 4000) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(REDACT_PARAM_RE, '$1[redacted]')
    .replace(TOKEN_PATH_RE, '$1[redacted]')
    .replace(BEARER_RE, '$1[redacted]')
    .trim()
    .slice(0, maxLen);
}

export function scrubPath(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) return '/';
  let pathname;
  try {
    const parsed = new URL(text, 'https://staging.unitemedical.net');
    pathname = parsed.pathname;
  } catch {
    pathname = text.split(/[?#]/)[0];
  }
  return (pathname.replace(TOKEN_PATH_RE, '$1[redacted]').slice(0, 240)) || '/';
}

export function normalizeSeverity(value, kind = 'manual') {
  const upper = String(value || '').trim().toUpperCase();
  if (VALID_SEVERITIES.includes(upper)) return upper;
  return kind === 'auto' ? 'P1' : 'P2';
}

export function bugFingerprint({ kind = 'auto', route = '/', title = '', errorMessage = '', stack = '' } = {}) {
  const topFrame = String(stack || '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('at ')) || '';
  const base = [
    String(kind),
    scrubPath(route),
    scrubText(errorMessage || title, 200).replace(/\b\d+\b/g, '#'),
    scrubText(topFrame, 200).replace(/:\d+:\d+/g, ''),
  ].join('|');
  return crypto.createHash('sha256').update(base).digest('hex').slice(0, 24);
}

export function sanitizeRecentErrors(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-15).map((entry) => ({
    at: scrubText(entry?.at, 40),
    type: scrubText(entry?.type, 32) || 'error',
    message: scrubText(entry?.message, 400),
    path: entry?.path ? scrubPath(entry.path) : undefined,
    status: Number.isFinite(Number(entry?.status)) ? Number(entry.status) : undefined,
  })).filter((entry) => entry.message);
}

export function sanitizeBreadcrumbs(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-12).map((entry) => ({
    at: scrubText(entry?.at, 40),
    type: scrubText(entry?.type, 24) || 'action',
    label: scrubText(entry?.label, 120),
    path: entry?.path ? scrubPath(entry.path) : undefined,
  })).filter((entry) => entry.label);
}

export function buildBugRecord(body, session, { environment = 'staging', now = new Date() } = {}) {
  const kind = body?.kind === 'auto' ? 'auto' : 'manual';
  const category = kind === 'manual' && body?.category === 'feature' ? 'feature' : 'bug';
  const severity = normalizeSeverity(body?.severity, kind);
  const route = scrubPath(body?.route || body?.url || '/');
  const errorMessage = scrubText(body?.error_message || body?.errorMessage, 600);
  const stack = scrubText(body?.stack, 3000);
  const rawTitle = scrubText(body?.title, 180);
  const defaultTitle = category === 'feature' ? `Feature request on ${route}` : `Bug on ${route}`;
  const title = rawTitle || (errorMessage ? `[Auto] ${errorMessage.slice(0, 120)}` : defaultTitle);
  const description = scrubText(body?.description || body?.notes, 6000);
  const recentErrors = sanitizeRecentErrors(body?.recent_errors || body?.recentErrors);
  const breadcrumbs = sanitizeBreadcrumbs(body?.breadcrumbs);
  const rawScreenshotUrl = typeof body?.screenshot_url === 'string' && body.screenshot_url.startsWith('https://')
    ? body.screenshot_url.slice(0, 500)
    : null;
  const fingerprint = bugFingerprint({ kind, route, title, errorMessage, stack });

  return {
    id: crypto.randomUUID(),
    kind,
    category,
    severity,
    title,
    description,
    route,
    environment: scrubText(environment, 32) || 'staging',
    error_message: errorMessage || null,
    stack: stack || null,
    recent_errors: recentErrors,
    breadcrumbs,
    screenshot_url: rawScreenshotUrl,
    user_agent: scrubText(body?.user_agent || body?.userAgent, 240) || null,
    viewport: scrubText(body?.viewport, 40) || null,
    reporter_email: session?.email || null,
    reporter_name: session?.name || null,
    reporter_role: session?.role || 'anonymous',
    fingerprint,
    created_at: now.toISOString(),
  };
}

export function formatBugMarkdown(record) {
  const sourceLabel = record.kind === 'auto'
    ? 'Auto-caught error'
    : (record.category === 'feature' ? 'Staff feature request' : 'Staff bug report');
  const lines = [
    `**Source:** ${sourceLabel}`,
    `**Severity:** ${record.severity}`,
    `**Environment:** ${record.environment}`,
    `**Route:** \`${record.route}\``,
    `**Reporter:** ${record.reporter_name || record.reporter_email || 'Unknown'} (${record.reporter_role})`,
    `**Fingerprint:** \`${record.fingerprint}\``,
  ];
  if (record.description) {
    lines.push('', '### Details', record.description);
  }
  if (record.screenshot_url) {
    lines.push('', '### Screenshot', `[View staff screenshot](${record.screenshot_url})`);
  }
  if (record.breadcrumbs?.length) {
    lines.push('', '### Recent steps (breadcrumbs)');
    for (const step of record.breadcrumbs.slice(-10)) {
      const meta = [step.type, step.path].filter(Boolean).join(' · ');
      lines.push(`- ${step.at || ''} (${meta}): ${step.label}`);
    }
  }
  if (record.error_message) {
    lines.push('', '### Error', '```', record.error_message, '```');
  }
  if (record.stack) {
    lines.push('', '### Stack trace', '```', record.stack.slice(0, 2000), '```');
  }
  if (record.recent_errors?.length) {
    lines.push('', '### Recent console / API errors');
    for (const err of record.recent_errors.slice(-8)) {
      const meta = [err.type, err.status ? `HTTP ${err.status}` : null, err.path].filter(Boolean).join(' · ');
      lines.push(`- ${err.at || ''} (${meta}): ${err.message}`);
    }
  }
  return lines.join('\n');
}

export async function createLinearBugIssue(record, { env = process.env, fetchImpl = fetch } = {}) {
  const apiKey = env.LINEAR_API_KEY;
  const teamId = env.LINEAR_BUG_TEAM_ID;
  if (!apiKey || !teamId) return { ok: false, skipped: true, reason: 'linear_not_configured' };

  const prefix = record.kind === 'auto'
    ? `[Auto][${record.severity}]`
    : (record.category === 'feature' ? '[Feature]' : `[${record.severity}]`);
  const title = record.title.startsWith('[') ? record.title : `${prefix} ${record.title}`;
  const labelIds = [
    ...(record.category === 'feature'
      ? [env.LINEAR_FEATURE_LABEL_ID]
      : String(env.LINEAR_BUG_LABEL_IDS || '').split(',')),
    record.kind === 'auto' ? env.LINEAR_AUTO_LABEL_ID : env.LINEAR_STAFF_LABEL_ID,
  ]
    .map((s) => String(s || '').trim())
    .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
  const subscriberIds = String(env.LINEAR_ALERT_SUBSCRIBER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const mutation = `
    mutation IssueCreate($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue { id identifier url }
      }
    }
  `;
  const input = {
    teamId,
    title: title.slice(0, 240),
    description: formatBugMarkdown(record),
    priority: LINEAR_PRIORITY[record.severity] || 3,
    ...(labelIds.length ? { labelIds } : {}),
    ...(subscriberIds.length ? { subscriberIds } : {}),
  };

  try {
    const response = await fetchImpl('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: mutation, variables: { input } }),
    });
    const json = await response.json().catch(() => ({}));
    const issue = json?.data?.issueCreate?.issue;
    if (!response.ok || !issue?.url) {
      return { ok: false, reason: 'linear_create_failed', status: response.status };
    }
    return { ok: true, id: issue.id, identifier: issue.identifier, url: issue.url };
  } catch (err) {
    return { ok: false, reason: err?.message || 'linear_network_error' };
  }
}

export async function logBugToIntercom(record, { linearUrl = null, env = process.env, fetchImpl = fetch } = {}) {
  const token = env.INTERCOM_ACCESS_TOKEN;
  if (!token) return { ok: false, skipped: true, reason: 'intercom_not_configured' };

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'Intercom-Version': '2.11',
  };

  try {
    const email = record.reporter_email || 'system-bugs@unitemedical.net';
    const searchRes = await fetchImpl('https://api.intercom.io/contacts/search', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query: { field: 'email', operator: '=', value: email },
      }),
    });
    const searchJson = await searchRes.json().catch(() => ({}));
    let contactId = searchJson?.data?.[0]?.id;

    if (!contactId) {
      const createRes = await fetchImpl('https://api.intercom.io/contacts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          role: 'user',
          email,
          name: record.reporter_name || email.split('@')[0],
        }),
      });
      const createJson = await createRes.json().catch(() => ({}));
      contactId = createJson?.id;
    }

    if (!contactId) return { ok: false, reason: 'intercom_contact_unavailable' };

    const tag = record.kind === 'auto'
      ? `${record.severity} · Auto-caught`
      : (record.category === 'feature' ? 'Feature request' : `${record.severity} · Staff bug`);
    const bodyLines = [
      `[${tag}] ${record.title}`,
      `Route: ${record.route} (${record.environment})`,
      linearUrl ? `Linear: ${linearUrl}` : null,
      record.description ? `\n${record.description}` : null,
      record.error_message ? `\nError: ${record.error_message}` : null,
    ].filter(Boolean);

    const convRes = await fetchImpl('https://api.intercom.io/conversations', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        from: { type: 'user', id: contactId },
        body: bodyLines.join('\n').slice(0, 6000),
      }),
    });
    const convJson = await convRes.json().catch(() => ({}));
    const conversationId = convJson?.conversation_id || convJson?.id;
    if (!convRes.ok || !conversationId) {
      return { ok: false, reason: 'intercom_conversation_failed', status: convRes.status };
    }
    return { ok: true, conversation_id: String(conversationId) };
  } catch (err) {
    return { ok: false, reason: err?.message || 'intercom_network_error' };
  }
}

export async function triggerDevinBugWebhook(record, { linear = null, intercom = null, env = process.env, fetchImpl = fetch } = {}) {
  const url = env.DEVIN_BUG_WEBHOOK_URL;
  if (!url) return { ok: false, skipped: true, reason: 'devin_webhook_not_configured' };

  const payload = JSON.stringify({
    event: 'unite_bug_report',
    bug: record,
    linear: linear?.ok ? { id: linear.id, identifier: linear.identifier, url: linear.url } : null,
    intercom: intercom?.ok ? { conversation_id: intercom.conversation_id } : null,
  });

  const headers = { 'Content-Type': 'application/json' };
  if (env.DEVIN_BUG_WEBHOOK_SECRET) {
    headers['X-Webhook-Secret'] = env.DEVIN_BUG_WEBHOOK_SECRET;
    headers['X-Unite-Signature'] = `sha256=${hmacHex(env.DEVIN_BUG_WEBHOOK_SECRET, payload)}`;
  }

  try {
    const response = await fetchImpl(url, { method: 'POST', headers, body: payload });
    return { ok: response.ok, status: response.status };
  } catch (err) {
    return { ok: false, reason: err?.message || 'devin_webhook_network_error' };
  }
}

export async function sendBugAlertToIntercom({ subject, message, recipients, env = process.env, fetchImpl = fetch } = {}) {
  const token = env.INTERCOM_ACCESS_TOKEN;
  if (!token) return { ok: false, skipped: true, reason: 'intercom_not_configured' };

  const emails = (Array.isArray(recipients)
    ? recipients
    : String(recipients || env.BUG_ALERT_RECIPIENTS || '').split(','))
    .map((s) => String(s || '').trim().toLowerCase())
    .filter((v, i, arr) => Boolean(v) && v.includes('@') && arr.indexOf(v) === i);

  if (!emails.length) return { ok: false, skipped: true, reason: 'no_alert_recipients' };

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
  if (!adminId) return { ok: false, reason: 'intercom_admin_unavailable' };

  const results = [];
  for (const email of emails) {
    try {
      const searchRes = await fetchImpl('https://api.intercom.io/contacts/search', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: { field: 'email', operator: '=', value: email } }),
      });
      const searchJson = await searchRes.json().catch(() => ({}));
      let contactId = searchJson?.data?.[0]?.id;
      if (!contactId) {
        const createRes = await fetchImpl('https://api.intercom.io/contacts', {
          method: 'POST',
          headers,
          body: JSON.stringify({ role: 'user', email, name: email.split('@')[0] }),
        });
        const createJson = await createRes.json().catch(() => ({}));
        contactId = createJson?.id;
      }
      if (!contactId) {
        results.push({ email, ok: false, reason: 'contact_unavailable' });
        continue;
      }
      const msgRes = await fetchImpl('https://api.intercom.io/messages', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message_type: 'email',
          subject: scrubText(subject, 180),
          body: scrubText(message, 4000),
          template: 'plain',
          from: { type: 'admin', id: adminId },
          to: { type: 'user', id: contactId },
        }),
      });
      const msgJson = await msgRes.json().catch(() => ({}));
      results.push({ email, ok: msgRes.ok, message_id: msgJson?.id || null });
    } catch (err) {
      results.push({ email, ok: false, reason: err?.message || 'network_error' });
    }
  }
  return { ok: results.some((r) => r.ok), results };
}

export function withErrorCapture(handler, { route = '/api/unknown', createSql = null, env = process.env, fetchImpl = fetch } = {}) {
  return async function wrappedHandler(req, res) {
    try {
      return await handler(req, res);
    } catch (err) {
      const message = scrubText(err?.message || 'Unhandled server error', 400);
      const stack = scrubText(err?.stack || '', 4000);
      const record = buildBugRecord(
        {
          kind: 'auto',
          severity: 'P1',
          title: `[Server] ${req?.method || 'REQ'} ${route}: ${message.slice(0, 100)}`,
          error_message: message,
          stack,
          route,
        },
        { email: 'server@unitemedical.net', name: 'Server Runtime', role: 'system' },
        { environment: env.UNITE_ENVIRONMENT || env.VERCEL_ENV || 'staging' },
      );
      try {
        const linear = await createLinearBugIssue(record, { env, fetchImpl });
        const intercom = await logBugToIntercom(record, { linearUrl: linear.ok ? linear.url : null, env, fetchImpl });
        const devin = await triggerDevinBugWebhook(record, { linear, intercom, env, fetchImpl });
        const sql = typeof createSql === 'function' ? createSql() : null;
        if (sql) {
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
          await sql`
            INSERT INTO um_rows(tbl, id, data)
            VALUES('bug_reports', ${stored.id}, ${JSON.stringify(stored)}::jsonb)
          `;
        }
      } catch {
        // Never mask the original handler failure if reporting fails.
      }
      throw err;
    }
  };
}
