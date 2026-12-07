import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  bugFingerprint,
  buildBugRecord,
  formatBugMarkdown,
  normalizeSeverity,
  scrubPath,
  scrubText,
  sendBugAlertToIntercom,
  withErrorCapture,
} from '../api/_lib/bugReport.js';
import { createBugReportHandler } from '../api/bugs/report.js';
import { createBugListHandler } from '../api/bugs/list.js';
import { createIntercomWebhookHandler } from '../api/intercom/webhook.js';
import {
  getRecentClientErrors,
  installAutoBugCapture,
  recordClientError,
  reportAutoError,
  resetClientErrorState,
} from '../src/lib/bugCapture.js';

function mockReq({ method = 'POST', body = {}, headers = {} } = {}) {
  return { method, body, headers };
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(chunk) { this.body = String(chunk || ''); },
  };
  return res;
}

test('scrubText and scrubPath redact tokens, secrets, and query strings', () => {
  assert.equal(scrubPath('https://staging.unitemedical.net/admin/orders?token=secret123#frag'), '/admin/orders');
  assert.equal(scrubPath('https://staging.unitemedical.net/q/qt_secret_token_999'), '/q/[redacted]');
  assert.equal(scrubPath('https://staging.unitemedical.net/quote/engine'), '/quote/engine');
  assert.equal(scrubText('Failed at /q/qt_secret_token_999 and /activate?token=abc123&email=test@x.com'), 'Failed at /q/[redacted] and /activate?token=[redacted]&email=[redacted]');
  assert.equal(scrubText('Authorization: Bearer supersecretvalue12345'), 'Authorization: Bearer [redacted]');
});

test('bugFingerprint stays stable across dynamic line numbers and IDs', () => {
  const a = bugFingerprint({
    kind: 'auto',
    route: '/admin/orders?id=1',
    errorMessage: 'Cannot read property total of undefined for order 12345',
    stack: 'TypeError: boom\n    at renderOrder (app.js:10:22)',
  });
  const b = bugFingerprint({
    kind: 'auto',
    route: '/admin/orders?id=2',
    errorMessage: 'Cannot read property total of undefined for order 99999',
    stack: 'TypeError: boom\n    at renderOrder (app.js:88:4)',
  });
  assert.equal(a, b);
  assert.equal(normalizeSeverity('p0'), 'P0');
  assert.equal(normalizeSeverity('invalid', 'auto'), 'P1');
  assert.equal(normalizeSeverity('invalid', 'manual'), 'P2');
});

test('buildBugRecord and formatBugMarkdown include staff context and recent errors', () => {
  const rec = buildBugRecord(
    {
      kind: 'manual',
      severity: 'P1',
      title: 'Receiving save fails',
      description: 'Clicked save on PO #441 and got 500.',
      route: '/admin/inventory/receive?po=441',
      recent_errors: [{ at: '2026-12-06T12:00:00Z', type: 'api_5xx', status: 500, path: '/api/wms/receive?foo=bar', message: 'API 500' }],
    },
    { email: 'darren@unitemedical.net', name: 'Darren', role: 'warehouse_manager' },
    { environment: 'staging', now: new Date('2026-12-06T12:01:00Z') },
  );
  assert.equal(rec.route, '/admin/inventory/receive');
  assert.equal(rec.recent_errors.length, 1);
  assert.equal(rec.recent_errors[0].path, '/api/wms/receive');
  const md = formatBugMarkdown(rec);
  assert.match(md, /Staff bug report/);
  assert.match(md, /warehouse_manager/);
  assert.match(md, /API 500/);
});

test('POST /api/bugs/report rejects non-staff for manual reports and dispatches Linear + Intercom + Devin for staff', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method, body: JSON.parse(init?.body || '{}') });
    if (url.includes('linear.app')) {
      return { ok: true, status: 200, json: async () => ({ data: { issueCreate: { success: true, issue: { id: 'lin-1', identifier: 'UNI-42', url: 'https://linear.app/unite/issue/UNI-42' } } } }) };
    }
    if (url.includes('contacts/search')) {
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'ic-contact-1' }] }) };
    }
    if (url.includes('api.intercom.io/conversations')) {
      return { ok: true, status: 200, json: async () => ({ conversation_id: 'ic-conv-9' }) };
    }
    return { ok: true, status: 202, json: async () => ({ ok: true }) };
  };

  const customerHandler = createBugReportHandler({
    createSql: () => null,
    getSession: () => ({ email: 'buyer@hospital.org', role: 'customer' }),
    env: { UNITE_ENVIRONMENT: 'staging' },
    fetchImpl,
  });
  const resForbidden = mockRes();
  await customerHandler(mockReq({ body: { kind: 'manual', title: 'Test' } }), resForbidden);
  assert.equal(resForbidden.statusCode, 403);

  const staffHandler = createBugReportHandler({
    createSql: () => null,
    getSession: () => ({ email: 'jacobe@unitemedical.net', name: 'Jacobe', role: 'sales' }),
    env: {
      UNITE_ENVIRONMENT: 'staging',
      LINEAR_API_KEY: 'lin_test',
      LINEAR_BUG_TEAM_ID: 'team_1',
      INTERCOM_ACCESS_TOKEN: 'ic_test',
      DEVIN_BUG_WEBHOOK_URL: 'https://api.devin.ai/webhooks/test',
      DEVIN_BUG_WEBHOOK_SECRET: 'whsec_test',
    },
    fetchImpl,
  });
  const resOk = mockRes();
  await staffHandler(mockReq({
    body: { kind: 'manual', severity: 'P1', title: 'Quote PDF fails', description: 'Blank screen', route: '/admin/quotes' },
  }), resOk);
  assert.equal(resOk.statusCode, 200);
  const payload = JSON.parse(resOk.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.linear_issue_identifier, 'UNI-42');
  assert.equal(payload.intercom_conversation_id, 'ic-conv-9');
  assert.equal(payload.devin_triggered, true);
  assert.equal(calls.length, 4);
});

test('POST /api/bugs/report deduplicates repeat auto-caught errors within 6 hours', async () => {
  const existingRow = { id: 'prev-1', linear_issue_url: 'https://linear.app/unite/issue/UNI-10', intercom_conversation_id: 'ic-1' };
  const fakeSql = async () => [{ data: existingRow }];
  let fetchCalled = false;
  const handler = createBugReportHandler({
    createSql: () => fakeSql,
    authorize: async () => ({ ok: true, session: { email: 'damon@unitemedical.net', role: 'admin' } }),
    env: { UNITE_ENVIRONMENT: 'staging', LINEAR_API_KEY: 'lin_test', LINEAR_BUG_TEAM_ID: 'team_1' },
    fetchImpl: async () => { fetchCalled = true; return { ok: true, json: async () => ({}) }; },
  });
  const res = mockRes();
  await handler(mockReq({
    body: { kind: 'auto', error_message: 'TypeError: x is not a function', route: '/work' },
  }), res);
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.deduplicated, true);
  assert.equal(data.id, 'prev-1');
  assert.equal(data.linear_issue_url, 'https://linear.app/unite/issue/UNI-10');
  assert.equal(fetchCalled, false);

  const customerHandler = createBugReportHandler({
    createSql: () => fakeSql,
    authorize: async () => ({ ok: true, session: { email: 'buyer@clinic.org', role: 'customer' } }),
    env: { UNITE_ENVIRONMENT: 'staging' },
  });
  const customerRes = mockRes();
  await customerHandler(mockReq({
    body: { kind: 'auto', error_message: 'TypeError: x is not a function', route: '/work' },
  }), customerRes);
  assert.equal(customerRes.statusCode, 200);
  const customerData = JSON.parse(customerRes.body);
  assert.equal(customerData.deduplicated, true);
  assert.equal('linear_issue_url' in customerData, false);
  assert.equal('intercom_conversation_id' in customerData, false);
});

test('POST /api/bugs/report rate-limits customer auto-reports and fails with 503 when no sink accepts the report', async () => {
  const unavailableHandler = createBugReportHandler({
    createSql: () => null,
    getSession: () => ({ email: 'damon@unitemedical.net', role: 'admin' }),
    env: { UNITE_ENVIRONMENT: 'staging' },
  });
  const unavailableRes = mockRes();
  await unavailableHandler(mockReq({
    body: { kind: 'manual', title: 'Lost report test' },
  }), unavailableRes);
  assert.equal(unavailableRes.statusCode, 503);

  const limitedHandler = createBugReportHandler({
    createSql: () => null,
    getSession: () => ({ email: 'buyer@clinic.org', role: 'customer' }),
    env: { UNITE_ENVIRONMENT: 'staging', DEVIN_BUG_WEBHOOK_URL: 'https://api.devin.ai/webhooks/test' },
    fetchImpl: async () => ({ ok: true, status: 202, json: async () => ({ ok: true }) }),
    autoRateLimitMax: 2,
  });
  const r1 = mockRes();
  await limitedHandler(mockReq({ body: { kind: 'auto', error_message: 'Err 1', route: '/a' } }), r1);
  assert.equal(r1.statusCode, 200);
  const r2 = mockRes();
  await limitedHandler(mockReq({ body: { kind: 'auto', error_message: 'Err 2', route: '/b' } }), r2);
  assert.equal(r2.statusCode, 200);
  const r3 = mockRes();
  await limitedHandler(mockReq({ body: { kind: 'auto', error_message: 'Err 3', route: '/c' } }), r3);
  assert.equal(r3.statusCode, 429);
});

test('client bugCapture records errors, deduplicates auto-reports, and intercepts own-origin API 5xx', async () => {
  resetClientErrorState();
  recordClientError({ type: 'test', message: 'Something broke', path: '/admin/orders?secret=1', status: 500 });
  assert.equal(getRecentClientErrors().length, 1);
  assert.equal(getRecentClientErrors()[0].path, '/admin/orders');

  const sent = [];
  const fakeFetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  assert.equal(reportAutoError({ errorMessage: 'Crash A', route: '/work' }, { fetchImpl: fakeFetch }), true);
  assert.equal(reportAutoError({ errorMessage: 'Crash A', route: '/work' }, { fetchImpl: fakeFetch }), false);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.kind, 'auto');

  resetClientErrorState();
  const listeners = new Map();
  const posted = [];
  const win = {
    location: { origin: 'https://staging.unitemedical.net', pathname: '/admin/finance' },
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
    fetch: async (url, init) => {
      if (url === '/api/bugs/report') {
        posted.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      return { ok: false, status: 502, json: async () => ({ error: 'bad_gateway' }) };
    },
  };
  const cleanup = installAutoBugCapture(win);
  await win.fetch('/api/finance/invoices');
  assert.equal(posted.length, 1);
  assert.match(posted[0].title, /API 502 on \/api\/finance\/invoices/);
  cleanup();
});

test('GET/PATCH /api/bugs/list returns spike summary and notifies on resolve', async () => {
  const now = new Date('2026-12-07T04:00:00Z');
  const rows = [
    {
      id: 'bug-1',
      updated_at: '2026-12-07T03:55:00Z',
      data: {
        id: 'bug-1',
        kind: 'auto',
        severity: 'P1',
        status: 'open',
        hit_count: 3,
        route: '/admin/orders',
        title: 'API 500 on /api/orders',
        created_at: '2026-12-07T03:50:00Z',
        last_seen_at: '2026-12-07T03:55:00Z',
      },
    },
  ];
  const alerted = [];
  const fakeSql = async (strings) => {
    const q = strings.join(' ');
    if (q.includes('UPDATE um_rows')) return [];
    return rows;
  };
  const fetchImpl = async (url, init) => {
    if (url.includes('intercom.io/admins')) return { ok: true, json: async () => ({ admins: [{ id: 'adm-1' }] }) };
    if (url.includes('contacts/search')) return { ok: true, json: async () => ({ data: [{ id: 'c-1' }] }) };
    if (url.includes('intercom.io/messages')) {
      alerted.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ id: 'ic-msg-1' }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const handler = createBugListHandler({
    createSql: () => fakeSql,
    authorize: async () => ({ ok: true, session: { email: 'alex@unitemedical.net', role: 'admin' } }),
    env: {
      INTERCOM_ACCESS_TOKEN: 'ic_test',
      BUG_ALERT_RECIPIENTS: 'alex@unitemedical.net,damon@unitemedical.net',
    },
    fetchImpl,
    now: () => now,
  });

  const getRes = mockRes();
  await handler(mockReq({ method: 'GET' }), getRes);
  assert.equal(getRes.statusCode, 200);
  const getData = JSON.parse(getRes.body);
  assert.equal(getData.summary.is_spiking, true);
  assert.equal(getData.summary.last_15m, 3);
  assert.equal(getData.summary.top_routes[0].route, '/admin/orders');

  const patchRes = mockRes();
  await handler(mockReq({ method: 'PATCH', body: { id: 'bug-1', status: 'resolved' } }), patchRes);
  assert.equal(patchRes.statusCode, 200);
  assert.equal(JSON.parse(patchRes.body).item.status, 'resolved');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(alerted.length, 2);
});

test('withErrorCapture and sendBugAlertToIntercom capture unhandled server throws', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('intercom.io/admins')) return { ok: true, json: async () => ({ admins: [{ id: 'adm-1' }] }) };
    if (url.includes('contacts/search')) return { ok: true, json: async () => ({ data: [{ id: 'c-1' }] }) };
    return { ok: true, json: async () => ({ id: 'ic-msg-1', conversation_id: 'ic-1', ok: true }) };
  };
  const wrapped = withErrorCapture(
    async () => { throw new Error('Neon connection lost'); },
    {
      route: '/api/orders/sync',
      env: { DEVIN_BUG_WEBHOOK_URL: 'https://api.devin.ai/webhooks/test' },
      fetchImpl,
    },
  );
  await assert.rejects(() => wrapped({ method: 'POST' }, mockRes()), /Neon connection lost/);
  assert.equal(calls.some((u) => u.includes('webhooks/test')), true);

  const alertRes = await sendBugAlertToIntercom({
    subject: '[Error Spike] Test',
    message: '3 errors in 15m',
    recipients: ['alex@unitemedical.net', 'damon@unitemedical.net'],
    env: { INTERCOM_ACCESS_TOKEN: 'ic_test' },
    fetchImpl,
  });
  assert.equal(alertRes.ok, true);
  assert.equal(alertRes.results.length, 2);
});

test('GET /api/bugs/report returns staff My Reports and POST uploads screenshots + breadcrumbs', async () => {
  const uploaded = [];
  let linearDesc = '';
  const fakeSql = async (strings) => {
    const q = strings.join(' ');
    if (q.includes('SELECT id, data FROM um_rows')) {
      return [{ id: 'b-mine-1', data: { title: 'PO button stuck', severity: 'P1', status: 'in_review', route: '/admin/purchase-orders', devin_triggered: true, linear_issue_identifier: 'UNI-55' } }];
    }
    return [];
  };
  const handler = createBugReportHandler({
    createSql: () => fakeSql,
    authorize: async (_req, _sql, opts) => {
      if (opts?.roles) return { ok: true, session: { email: 'damon@unitemedical.net', name: 'Damon', role: 'admin' } };
      return { ok: true, session: { email: 'damon@unitemedical.net', name: 'Damon', role: 'admin' } };
    },
    putBlob: async (path, buf, opts) => {
      uploaded.push({ path, size: buf.length, access: opts?.access });
      return { pathname: path, url: `https://blob.vercel-storage.com/${path}` };
    },
    env: {
      BLOB_READ_WRITE_TOKEN: 'blob_test',
      LINEAR_API_KEY: 'lin_test',
      LINEAR_BUG_TEAM_ID: 'team-1',
    },
    fetchImpl: async (url, init) => {
      if (url.includes('linear.app')) {
        const parsed = JSON.parse(init.body);
        linearDesc = parsed.variables.input.description;
        return { ok: true, json: async () => ({ data: { issueCreate: { success: true, issue: { id: 'lin-55', identifier: 'UNI-55', url: 'https://linear.app/unite/UNI-55' } } } }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  const getRes = mockRes();
  await handler({ method: 'GET', headers: {} }, getRes);
  assert.equal(getRes.statusCode, 200);
  const getData = JSON.parse(getRes.body);
  assert.equal(getData.items.length, 1);
  assert.equal(getData.items[0].linear_issue_identifier, 'UNI-55');

  const pngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const postRes = mockRes();
  await handler(mockReq({
    body: {
      kind: 'manual',
      severity: 'P1',
      title: 'PO Save fails',
      description: 'Clicked Save PO twice',
      route: '/admin/purchase-orders',
      screenshot: pngBase64,
      breadcrumbs: [{ at: '2026-12-06T22:00:00Z', type: 'click', label: 'Save PO', path: '/admin/purchase-orders' }],
    },
  }), postRes);
  assert.equal(postRes.statusCode, 200);
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].access, 'private');
  assert.match(linearDesc, /\[View staff screenshot\]\(https:\/\/staging\.unitemedical\.net\/api\/bugs\/report\?screenshot=/);
  assert.match(linearDesc, /Recent steps \(breadcrumbs\)/);
  assert.match(linearDesc, /Save PO/);
});

test('POST /api/intercom/webhook gates out customers and dispatches staff + bug-tagged tickets', async () => {
  const secret = 'ic_webhook_secret_test';
  const sign = (bodyStr) => `sha1=${crypto.createHmac('sha1', secret).update(Buffer.from(bodyStr)).digest('hex')}`;
  const dispatched = [];
  const savedConvIds = new Set();

  const fakeSql = async (strings, ...vals) => {
    const q = strings.join(' ');
    if (q.includes('intercom_conversation_id')) {
      return savedConvIds.has(vals[0]) ? [{ id: 'existing-1' }] : [];
    }
    if (q.includes('INSERT INTO um_rows')) {
      const data = JSON.parse(vals[1]);
      if (data.intercom_conversation_id) savedConvIds.add(data.intercom_conversation_id);
      return [];
    }
    return [];
  };

  const handler = createIntercomWebhookHandler({
    createSql: () => fakeSql,
    env: {
      INTERCOM_WEBHOOK_SECRET: secret,
      INTERCOM_ACCESS_TOKEN: 'ic_tok',
      LINEAR_API_KEY: 'lin_tok',
      LINEAR_BUG_TEAM_ID: 'team-1',
      DEVIN_BUG_WEBHOOK_URL: 'https://api.devin.ai/webhooks/bug',
    },
    fetchImpl: async (url) => {
      dispatched.push(url);
      if (url.includes('linear.app')) {
        return { ok: true, json: async () => ({ data: { issueCreate: { success: true, issue: { id: 'l1', identifier: 'UNI-77', url: 'https://linear.app/unite/UNI-77' } } } }) };
      }
      if (url.includes('intercom.io/admins')) return { ok: true, json: async () => ({ admins: [{ id: 'adm-1' }] }) };
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  // 1. Rejects invalid signature
  const badRes = mockRes();
  await handler(mockReq({ body: { topic: 'ping' }, headers: { 'x-hub-signature': 'sha1=bad' } }), badRes);
  assert.equal(badRes.statusCode, 401);

  // 2. Ignores customer messages on Beckett
  const custPayload = JSON.stringify({
    topic: 'conversation.user.created',
    data: { item: { id: 'conv-cust-1', source: { body: '<p>Need a quote</p>', author: { email: 'buyer@hospital.org', name: 'Buyer' } } } },
  });
  const custRes = mockRes();
  await handler(mockReq({ body: custPayload, headers: { 'x-hub-signature': sign(custPayload) } }), custRes);
  assert.equal(custRes.statusCode, 200);
  assert.equal(JSON.parse(custRes.body).reason, 'non_staff_customer');
  assert.equal(dispatched.length, 0);

  // 3. Dispatches staff message and deduplicates repeat events
  const staffPayload = JSON.stringify({
    topic: 'conversation.user.created',
    data: { item: { id: 'conv-staff-1', source: { body: '<p>Inventory search is broken</p>', author: { email: 'damon@unitemedical.net', name: 'Damon' } } } },
  });
  const staffRes = mockRes();
  await handler(mockReq({ body: staffPayload, headers: { 'x-hub-signature': sign(staffPayload) } }), staffRes);
  assert.equal(staffRes.statusCode, 200);
  const staffData = JSON.parse(staffRes.body);
  assert.equal(staffData.linear_issue_identifier, 'UNI-77');
  assert.equal(staffData.devin_triggered, true);
  assert.equal(dispatched.some((u) => u.includes('conversations/conv-staff-1/reply')), true);

  const dupRes = mockRes();
  await handler(mockReq({ body: staffPayload, headers: { 'x-hub-signature': sign(staffPayload) } }), dupRes);
  assert.equal(JSON.parse(dupRes.body).deduplicated, true);

  // 4. Dispatches customer conversation ONLY when admin tags it "bug"
  const tagPayload = JSON.stringify({
    topic: 'conversation.admin.tagged',
    data: { item: { id: 'conv-cust-2', tag: { name: 'bug' }, source: { body: '<p>Checkout 500 error</p>', author: { email: 'buyer@hospital.org', name: 'Buyer' } } } },
  });
  const tagRes = mockRes();
  await handler(mockReq({ body: tagPayload, headers: { 'x-hub-signature': sign(tagPayload) } }), tagRes);
  assert.equal(tagRes.statusCode, 200);
  assert.equal(JSON.parse(tagRes.body).devin_triggered, true);
});

test('buildBugRecord and formatBugMarkdown support staff feature requests', () => {
  const record = buildBugRecord(
    {
      kind: 'manual',
      category: 'feature',
      severity: 'P2',
      title: 'Add CSV export button on Orders',
      description: 'Allow staff to download filtered orders as CSV.',
      route: '/admin/orders',
    },
    { email: 'damon@unitemedical.net', name: 'Damon', role: 'admin' },
  );
  assert.equal(record.category, 'feature');
  const md = formatBugMarkdown(record);
  assert.match(md, /\*\*Source:\*\* Staff feature request/);
  assert.match(md, /Allow staff to download filtered orders as CSV/);
});
