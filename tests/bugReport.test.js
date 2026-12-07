import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bugFingerprint,
  buildBugRecord,
  formatBugMarkdown,
  normalizeSeverity,
  scrubPath,
  scrubText,
} from '../api/_lib/bugReport.js';
import { createBugReportHandler } from '../api/bugs/report.js';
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
