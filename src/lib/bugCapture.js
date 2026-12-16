const MAX_RECENT_ERRORS = 15;
const MAX_BREADCRUMBS = 15;
const MAX_NETWORK_EVENTS = 15;
const AUTO_REPORT_LIMIT = 8;

const recentErrors = [];
const recentBreadcrumbs = [];
const recentNetwork = [];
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

function scrubLogText(input, maxLen = 300) {
  return String(input || '')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/([?&](?:token|key|secret|password|auth|code|session|jwt|email)=)[^&#\s]+/gi, '$1[redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function recordBreadcrumb({ type = 'action', label, path } = {}) {
  const cleanLabel = scrubLogText(label, 120);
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

export function recordNetworkEvent({ method = 'GET', path, status, durationMs } = {}) {
  const cleanPath = scrubPath(path);
  if (!cleanPath || cleanPath.startsWith('/api/bugs/')) return;
  recentNetwork.push({
    at: new Date().toISOString(),
    method: String(method || 'GET').toUpperCase().slice(0, 10),
    path: cleanPath,
    ...(Number.isFinite(Number(status)) ? { status: Number(status) } : {}),
    ...(Number.isFinite(Number(durationMs)) ? { duration_ms: Math.max(0, Math.round(Number(durationMs))) } : {}),
  });
  if (recentNetwork.length > MAX_NETWORK_EVENTS) {
    recentNetwork.splice(0, recentNetwork.length - MAX_NETWORK_EVENTS);
  }
}

export function getRecentNetworkEvents() {
  return recentNetwork.slice();
}

export function recordClientError({ type = 'error', message, path, status } = {}) {
  const clean = scrubLogText(message, 400);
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

export function capturePageContext(win = typeof window !== 'undefined' ? window : null, doc = typeof document !== 'undefined' ? document : null) {
  if (!win && !doc) return {};
  const pathname = scrubPath(win?.location?.pathname || '/');
  const queryKeys = [];
  try {
    const params = new URLSearchParams(win?.location?.search || '');
    for (const key of params.keys()) {
      const cleanKey = String(key || '').trim().slice(0, 40);
      if (cleanKey && !queryKeys.includes(cleanKey) && queryKeys.length < 10) {
        queryKeys.push(cleanKey);
      }
    }
  } catch {
    // Ignore malformed query string.
  }

  const headingEl = doc?.querySelector?.('main h1, h1');
  const heading = scrubLogText(headingEl?.textContent || '', 120);
  const pageTitle = scrubLogText(doc?.title || '', 120);

  let entityRef = '';
  const segments = pathname.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const prev = segments[i - 1] || '';
    if (['orders', 'customers', 'pricing', 'purchase-orders', 'edit', 'quotes', 'invoices'].includes(prev)
      && seg && !['new', 'edit', 'print', 'onboard'].includes(seg.toLowerCase())) {
      entityRef = `${prev.replace(/s$/, '')}:${seg.slice(0, 64)}`;
      break;
    }
  }

  return {
    ...(pageTitle ? { page_title: pageTitle } : {}),
    ...(heading ? { heading } : {}),
    ...(entityRef ? { entity_ref: entityRef } : {}),
    ...(queryKeys.length ? { query_keys: queryKeys } : {}),
    ...(typeof win?.devicePixelRatio === 'number' ? { dpr: Number(win.devicePixelRatio.toFixed(2)) } : {}),
    ...(typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? { online: navigator.onLine } : {}),
  };
}

export function describeElementTarget(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  const tag = String(el.tagName || '').toLowerCase();
  const id = el.id ? `#${String(el.id).slice(0, 48)}` : '';
  const role = el.getAttribute?.('role') || '';
  const ariaLabel = scrubLogText(el.getAttribute?.('aria-label') || '', 80);
  const isFormField = tag === 'input' || tag === 'textarea' || tag === 'select';
  const rawText = isFormField
    ? (el.getAttribute?.('placeholder') || el.getAttribute?.('name') || '')
    : (el.textContent || '');
  const text = scrubLogText(rawText, 100);
  const classes = typeof el.className === 'string'
    ? el.className.split(/\s+/).filter((c) => c && !c.startsWith('um-bug-')).slice(0, 3)
    : [];
  const selector = [tag, id, ...classes.map((c) => `.${c}`)].filter(Boolean).join('').slice(0, 120);
  const rect = el.getBoundingClientRect();
  return {
    tag,
    selector: selector || tag,
    ...(role ? { role: role.slice(0, 32) } : {}),
    ...(ariaLabel ? { aria_label: ariaLabel } : {}),
    ...(text ? { text } : {}),
    rect: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
  };
}

export function resetClientErrorState() {
  recentErrors.length = 0;
  recentBreadcrumbs.length = 0;
  recentNetwork.length = 0;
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

export async function enrichBugReport(payload, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch_unavailable');
  const route = payload?.route || (typeof window !== 'undefined' ? window.location.pathname : '/');
  const viewport = typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '';
  const response = await fetchImpl('/api/bugs/enrich', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      route: scrubPath(route),
      viewport,
      page_context: payload?.page_context || capturePageContext(),
      recent_errors: getRecentClientErrors(),
      breadcrumbs: getRecentBreadcrumbs(),
      recent_network: getRecentNetworkEvents(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `bug_enrich_http_${response.status}`);
  }
  return data;
}

export async function transcribeVoiceMemo({ audioBase64, mimeType = 'audio/webm' }, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch_unavailable');
  const response = await fetchImpl('/api/bugs/transcribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio_base64: audioBase64,
      mime_type: mimeType,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `bug_transcribe_http_${response.status}`);
  }
  return data;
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
      page_context: payload?.page_context || capturePageContext(),
      recent_errors: getRecentClientErrors(),
      breadcrumbs: getRecentBreadcrumbs(),
      recent_network: getRecentNetworkEvents(),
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
      if (target.closest('.um-bug-fab, .um-bug-backdrop, .um-bug-picker-bar')) return;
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

  const originalConsoleError = typeof console?.error === 'function' ? console.error.bind(console) : null;
  const originalConsoleWarn = typeof console?.warn === 'function' ? console.warn.bind(console) : null;
  if (originalConsoleError) {
    console.error = (...args) => {
      try {
        const msg = args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : '')).filter(Boolean).join(' ');
        if (msg) recordClientError({ type: 'console.error', message: msg, path: win.location?.pathname });
      } catch {
        // Never disrupt console.
      }
      return originalConsoleError(...args);
    };
  }
  if (originalConsoleWarn) {
    console.warn = (...args) => {
      try {
        const msg = args.map((a) => (typeof a === 'string' ? a : '')).filter(Boolean).join(' ');
        if (msg && !msg.includes('React Router')) {
          recordClientError({ type: 'console.warn', message: msg, path: win.location?.pathname });
        }
      } catch {
        // Never disrupt console.
      }
      return originalConsoleWarn(...args);
    };
  }

  const originalFetch = typeof win.fetch === 'function' ? win.fetch.bind(win) : null;
  if (originalFetch) {
    win.fetch = async (input, init) => {
      const startedAt = Date.now();
      const method = String(init?.method || (typeof input !== 'string' ? input?.method : null) || 'GET').toUpperCase();
      let response;
      try {
        response = await originalFetch(input, init);
      } catch (err) {
        try {
          const rawUrl = typeof input === 'string' ? input : input?.url || '';
          const parsed = new URL(rawUrl, win.location?.origin || 'https://staging.unitemedical.net');
          const isOwnApi = parsed.origin === win.location?.origin && parsed.pathname.startsWith('/api/');
          if (isOwnApi && !parsed.pathname.startsWith('/api/bugs/')) {
            recordNetworkEvent({ method, path: parsed.pathname, status: 0, durationMs: Date.now() - startedAt });
            recordClientError({ type: 'api_network', message: `Network error on ${method} ${parsed.pathname}: ${err?.message || 'failed'}`, path: parsed.pathname });
          }
        } catch {
          // Never disrupt app fetch calls.
        }
        throw err;
      }
      try {
        const rawUrl = typeof input === 'string' ? input : input?.url || '';
        const parsed = new URL(rawUrl, win.location?.origin || 'https://staging.unitemedical.net');
        const isOwnApi = parsed.origin === win.location?.origin && parsed.pathname.startsWith('/api/');
        if (isOwnApi && !parsed.pathname.startsWith('/api/bugs/')) {
          recordNetworkEvent({ method, path: parsed.pathname, status: response.status, durationMs: Date.now() - startedAt });
          if (response.status >= 500) {
            const message = `API ${response.status} on ${parsed.pathname}`;
            recordClientError({ type: 'api_5xx', message, path: parsed.pathname, status: response.status });
            reportAutoError({
              title: `[Auto] ${message}`,
              errorMessage: message,
              route: win.location?.pathname,
              severity: 'P1',
            }, { fetchImpl: originalFetch });
          } else if (response.status >= 400) {
            recordClientError({ type: 'api_4xx', message: `API ${response.status} on ${method} ${parsed.pathname}`, path: parsed.pathname, status: response.status });
          }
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
    if (originalConsoleError) console.error = originalConsoleError;
    if (originalConsoleWarn) console.warn = originalConsoleWarn;
    if (originalFetch) win.fetch = originalFetch;
    installed = false;
  };
}
