const MAX_RECENT_ERRORS = 15;
const MAX_BREADCRUMBS = 12;
const AUTO_REPORT_LIMIT = 8;

const recentErrors = [];
const recentBreadcrumbs = [];
const sentFingerprints = new Set();
let installed = false;
let autoReportsSent = 0;

function scrubPath(input) {
  try {
    const url = new URL(String(input || '/'), typeof window !== 'undefined' ? window.location.origin : 'https://staging.unitemedical.net');
    return url.pathname || '/';
  } catch {
    return String(input || '/').split(/[?#]/)[0] || '/';
  }
}

export function recordBreadcrumb({ type = 'action', label, path } = {}) {
  const cleanLabel = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!cleanLabel) return;
  recentBreadcrumbs.push({
    at: new Date().toISOString(),
    type: String(type || 'action').slice(0, 24),
    label: cleanLabel,
    ...(path ? { path: scrubPath(path) } : {}),
  });
  if (recentBreadcrumbs.length > MAX_BREADCRUMBS) {
    recentBreadcrumbs.splice(0, recentBreadcrumbs.length - MAX_BREADCRUMBS);
  }
}

export function getRecentBreadcrumbs() {
  return recentBreadcrumbs.slice();
}

export function recordClientError({ type = 'error', message, path, status } = {}) {
  const clean = String(message || '').trim().slice(0, 400);
  if (!clean) return;
  recentErrors.push({
    at: new Date().toISOString(),
    type: String(type || 'error').slice(0, 32),
    message: clean,
    ...(path ? { path: scrubPath(path) } : {}),
    ...(Number.isFinite(Number(status)) ? { status: Number(status) } : {}),
  });
  if (recentErrors.length > MAX_RECENT_ERRORS) {
    recentErrors.splice(0, recentErrors.length - MAX_RECENT_ERRORS);
  }
}

export function getRecentClientErrors() {
  return recentErrors.slice();
}

export function resetClientErrorState() {
  recentErrors.length = 0;
  recentBreadcrumbs.length = 0;
  sentFingerprints.clear();
  autoReportsSent = 0;
}

export async function fetchMyBugReports({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch_unavailable');
  const response = await fetchImpl('/api/bugs/report', {
    method: 'GET',
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `bug_reports_http_${response.status}`);
  }
  return Array.isArray(data?.items) ? data.items : [];
}

export async function submitBugReport(payload, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch_unavailable');
  const route = payload?.route || (typeof window !== 'undefined' ? window.location.pathname : '/');
  const viewport = typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const response = await fetchImpl('/api/bugs/report', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      route: scrubPath(route),
      viewport,
      user_agent: userAgent,
      recent_errors: getRecentClientErrors(),
      breadcrumbs: getRecentBreadcrumbs(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `bug_report_http_${response.status}`);
  }
  return data;
}

export function reportAutoError({ title, errorMessage, stack, route, severity = 'P1' } = {}, { fetchImpl = globalThis.fetch } = {}) {
  const message = String(errorMessage || title || '').trim();
  if (!message) return false;
  if (autoReportsSent >= AUTO_REPORT_LIMIT) return false;
  const cleanRoute = scrubPath(route || (typeof window !== 'undefined' ? window.location.pathname : '/'));
  const key = `${cleanRoute}|${message.slice(0, 140)}`;
  if (sentFingerprints.has(key)) return false;
  sentFingerprints.add(key);
  autoReportsSent += 1;

  submitBugReport({
    kind: 'auto',
    severity,
    title: title || `[Auto] ${message.slice(0, 120)}`,
    error_message: message,
    stack: stack ? String(stack).slice(0, 3000) : '',
    route: cleanRoute,
  }, { fetchImpl }).catch(() => {});
  return true;
}

export function installAutoBugCapture(win = typeof window !== 'undefined' ? window : null) {
  if (!win || installed) return () => {};
  installed = true;

  const onError = (event) => {
    const err = event?.error;
    const message = err?.message || event?.message || 'Unhandled window error';
    const stack = err?.stack || '';
    recordClientError({ type: 'window.error', message, path: win.location?.pathname });
    reportAutoError({ errorMessage: message, stack, route: win.location?.pathname });
  };

  const onRejection = (event) => {
    const reason = event?.reason;
    const message = reason instanceof Error ? reason.message : String(reason || 'Unhandled promise rejection');
    const stack = reason instanceof Error ? reason.stack : '';
    recordClientError({ type: 'unhandledrejection', message, path: win.location?.pathname });
    reportAutoError({ errorMessage: message, stack, route: win.location?.pathname });
  };

  const onClick = (event) => {
    try {
      const target = event?.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.um-bug-fab, .um-bug-backdrop')) return;
      const el = target.closest('button, a, [role="button"], [role="tab"], summary');
      if (!el) return;
      const label = el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.tagName;
      recordBreadcrumb({
        type: 'click',
        label: String(label || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        path: win.location?.pathname,
      });
    } catch {
      // Never interfere with user clicks.
    }
  };

  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  win.addEventListener('click', onClick, true);

  const originalFetch = typeof win.fetch === 'function' ? win.fetch.bind(win) : null;
  if (originalFetch) {
    win.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      try {
        const rawUrl = typeof input === 'string' ? input : input?.url || '';
        const parsed = new URL(rawUrl, win.location?.origin || 'https://staging.unitemedical.net');
        const isOwnApi = parsed.origin === win.location?.origin && parsed.pathname.startsWith('/api/');
        if (isOwnApi && parsed.pathname !== '/api/bugs/report' && response.status >= 500) {
          const message = `API ${response.status} on ${parsed.pathname}`;
          recordClientError({ type: 'api_5xx', message, path: parsed.pathname, status: response.status });
          reportAutoError({
            title: `[Auto] ${message}`,
            errorMessage: message,
            route: win.location?.pathname,
            severity: 'P1',
          }, { fetchImpl: originalFetch });
        }
      } catch {
        // Never disrupt app fetch calls.
      }
      return response;
    };
  }

  return () => {
    win.removeEventListener('error', onError);
    win.removeEventListener('unhandledrejection', onRejection);
    win.removeEventListener('click', onClick, true);
    if (originalFetch) win.fetch = originalFetch;
    installed = false;
  };
}
