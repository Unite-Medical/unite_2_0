import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bug, Camera, CheckCircle2, ImagePlus, Mic, MicOff, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { auth } from '../../lib/auth.js';
import { STAFF_ROLES } from '../../lib/staffWorkspace.js';
import {
  fetchMyBugReports,
  getRecentBreadcrumbs,
  getRecentClientErrors,
  installAutoBugCapture,
  recordBreadcrumb,
  resetClientErrorState,
  submitBugReport,
} from '../../lib/bugCapture.js';
import './BugReporter.css';

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MAX_SCREENSHOT_BYTES = 350_000;
const STAFF_ROUTE_RE = /^\/(?:admin|work|staff|warehouse|sales|rep)(?:\/|$)|^\/quote\/engine(?:\/|$)/;

const URGENCY = [
  { id: 'P0', label: 'Blocking me', hint: 'Can’t finish work' },
  { id: 'P1', label: 'Broken', hint: 'Feature isn’t working' },
  { id: 'P2', label: 'Minor', hint: 'Glitch or polish' },
];

const FEATURE_PRIORITY = [
  { id: 'P1', label: 'Need soon', hint: 'High team impact' },
  { id: 'P2', label: 'Nice to have', hint: 'Helpful upgrade' },
  { id: 'P3', label: 'Someday', hint: 'Low priority idea' },
];

function deriveTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Staff bug report';
  const firstSentence = clean.split(/(?<=[.!?])\s+|\n/)[0] || clean;
  return firstSentence.length > 96 ? `${firstSentence.slice(0, 93)}...` : firstSentence;
}

function friendlyStatus(item) {
  const status = String(item?.status || 'open').toLowerCase();
  if (status === 'resolved') return { label: 'Fixed', tone: 'fixed' };
  if (status === 'in_review') return { label: 'Fix in review', tone: 'review' };
  if (status === 'ignored') return { label: 'Closed', tone: 'muted' };
  if (item?.devin_triggered) return { label: 'Devin fixing', tone: 'active' };
  return { label: 'Reported', tone: 'open' };
}

function relativeTime(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

async function capturePageScreenshot() {
  if (typeof document === 'undefined' || !document.body) return '';
  try {
    const capturePromise = (async () => {
      const { domToJpeg } = await import('modern-screenshot');
      const scrollX = Math.max(0, window.scrollX || window.pageXOffset || 0);
      const scrollY = Math.max(0, window.scrollY || window.pageYOffset || 0);
      const dataUrl = await domToJpeg(document.body, {
        scale: 0.65,
        quality: 0.62,
        width: Math.min(window.innerWidth || 1280, 1440),
        height: Math.min(window.innerHeight || 800, 900),
        style: scrollX || scrollY ? {
          transform: `translate(${-scrollX}px, ${-scrollY}px)`,
          transformOrigin: 'top left',
        } : undefined,
        filter: (node) => {
          if (!(node instanceof Element)) return true;
          return !node.classList.contains('um-bug-fab') && !node.classList.contains('um-bug-backdrop');
        },
      });
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') && dataUrl.length <= MAX_SCREENSHOT_BYTES) {
        return dataUrl;
      }
      return '';
    })();
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(''), 1500));
    return await Promise.race([capturePromise, timeoutPromise]);
  } catch {
    return '';
  }
}

function compressFileToDataUrl(file) {
  return new Promise((resolve) => {
    if (!file || !file.type?.startsWith('image/')) return resolve('');
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) return resolve('');
      if (src.length <= MAX_SCREENSHOT_BYTES) return resolve(src);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * ratio));
          canvas.height = Math.max(1, Math.round(img.height * ratio));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', 0.68);
          resolve(out.length <= MAX_SCREENSHOT_BYTES ? out : '');
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = src;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export function BugReporter() {
  const session = auth.use();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('report');
  const [category, setCategory] = useState('bug');
  const [note, setNote] = useState('');
  const [severity, setSeverity] = useState('P1');
  const [screenshot, setScreenshot] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [listening, setListening] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [myReports, setMyReports] = useState([]);
  const [loadingReports, setLoadingReports] = useState(false);

  const panelRef = useRef(null);
  const fabRef = useRef(null);
  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const sessionKey = session ? `${session.id || ''}:${session.email || ''}:${session.role || ''}` : '';
  const prevSessionKey = useRef(sessionKey);

  const isStaff = Boolean(session && STAFF_ROLES.includes(session.role));
  const isStaffRoute = STAFF_ROUTE_RE.test(pathname || '');
  const showWidget = isStaff && isStaffRoute;
  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    return installAutoBugCapture();
  }, []);

  useEffect(() => {
    if (pathname) {
      recordBreadcrumb({ type: 'navigate', label: `Opened ${pathname}`, path: pathname });
    }
  }, [pathname]);

  const stopVoice = () => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
    setListening(false);
  };

  const loadMyReports = async () => {
    setLoadingReports(true);
    try {
      const items = await fetchMyBugReports();
      setMyReports(items);
    } catch {
      // Keep previous list if offline/unavailable.
    } finally {
      setLoadingReports(false);
    }
  };

  const openReporter = async () => {
    setTab('report');
    setError('');
    setCapturing(true);
    const snapped = await capturePageScreenshot();
    setCapturing(false);
    setScreenshot((prev) => prev || snapped);
    setOpen(true);
    loadMyReports();
  };

  const openReporterRef = useRef(openReporter);
  useEffect(() => {
    openReporterRef.current = openReporter;
  });

  useEffect(() => {
    if (prevSessionKey.current !== sessionKey) {
      prevSessionKey.current = sessionKey;
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch { /* ignore */ }
        recognitionRef.current = null;
      }
      setListening(false);
      setOpen(false);
      setTab('report');
      setCategory('bug');
      setNote('');
      setSeverity('P1');
      setScreenshot('');
      setSubmitting(false);
      setError('');
      setResult(null);
      setMyReports([]);
      resetClientErrorState();
    }
  }, [sessionKey]);

  useEffect(() => {
    if (!showWidget) return undefined;
    const onKeyDown = (event) => {
      if (event.altKey && event.shiftKey && String(event.key).toLowerCase() === 'b') {
        event.preventDefault();
        if (open) {
          if (recognitionRef.current) {
            try { recognitionRef.current.stop(); } catch { /* ignore */ }
            recognitionRef.current = null;
          }
          setListening(false);
          setOpen(false);
          requestAnimationFrame(() => fabRef.current?.focus());
        } else {
          openReporterRef.current?.();
        }
      }
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        if (recognitionRef.current) {
          try { recognitionRef.current.stop(); } catch { /* ignore */ }
          recognitionRef.current = null;
        }
        setListening(false);
        setOpen(false);
        requestAnimationFrame(() => fabRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showWidget, open]);

  useEffect(() => {
    if (!open || !panelRef.current) return undefined;
    const panel = panelRef.current;
    if (!panel.contains(document.activeElement)) {
      const initial = panel.querySelector('textarea, input, button');
      initial?.focus();
    }
    const onTrapKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const focusables = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR));
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener('keydown', onTrapKeyDown);
    return () => panel.removeEventListener('keydown', onTrapKeyDown);
  }, [open, result, tab]);

  useEffect(() => () => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
  }, []);

  if (!showWidget) return null;

  const recentErrorCount = getRecentClientErrors().length;
  const breadcrumbCount = getRecentBreadcrumbs().length;

  const resetForm = () => {
    stopVoice();
    setCategory('bug');
    setNote('');
    setSeverity('P1');
    setScreenshot('');
    setError('');
    setResult(null);
  };

  const selectCategory = (next) => {
    setCategory(next);
    setSeverity(next === 'feature' ? 'P2' : 'P1');
    setError('');
  };

  const close = () => {
    stopVoice();
    setOpen(false);
    if (result) resetForm();
    requestAnimationFrame(() => fabRef.current?.focus());
  };

  const toggleVoice = () => {
    if (!speechSupported) return;
    if (listening) {
      stopVoice();
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (event) => {
        const transcript = Array.from(event.results || [])
          .map((r) => r[0]?.transcript || '')
          .join(' ')
          .trim();
        if (transcript) {
          setNote((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => stopVoice();
      rec.onend = () => stopVoice();
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      stopVoice();
    }
  };

  const handlePaste = async (event) => {
    const items = Array.from(event.clipboardData?.items || []);
    const imgItem = items.find((item) => item.type?.startsWith('image/'));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    const dataUrl = await compressFileToDataUrl(file);
    if (dataUrl) setScreenshot(dataUrl);
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const dataUrl = await compressFileToDataUrl(file);
    if (dataUrl) setScreenshot(dataUrl);
    else setError('Image must be a PNG, JPG, or WebP under 350 KB after compression.');
  };

  const retakeScreenshot = async () => {
    setOpen(false);
    setScreenshot('');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const snapped = await capturePageScreenshot();
    setScreenshot(snapped);
    setOpen(true);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    stopVoice();
    if (!note.trim() && !screenshot) {
      setError(category === 'feature'
        ? 'Describe the feature or improvement you want in one quick sentence.'
        : 'Tell us what went wrong in one quick sentence.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const text = note.trim();
      const data = await submitBugReport({
        kind: 'manual',
        category,
        severity,
        title: deriveTitle(text || (category === 'feature' ? `Feature idea on ${pathname}` : `Screenshot report on ${pathname}`)),
        description: text,
        route: pathname,
        ...(screenshot ? { screenshot } : {}),
      });
      setResult(data);
      loadMyReports();
    } catch (err) {
      setError(err?.message || 'Could not send report right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          ref={fabRef}
          type="button"
          className="um-bug-fab"
          onClick={openReporter}
          disabled={capturing}
          aria-label="Report a bug or request a feature"
          title="Report a bug or request a feature (Alt+Shift+B)"
        >
          <Bug size={15} aria-hidden="true" />
          <span>{capturing ? 'Snapping...' : 'Bug / Feature'}</span>
        </button>
      )}

      {open && (
        <div
          className="um-bug-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="um-bug-title"
          onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        >
          <div className="um-bug-panel" ref={panelRef}>
            <div className="um-bug-head">
              <strong id="um-bug-title">
                {category === 'feature' ? <Sparkles size={16} aria-hidden="true" /> : <Bug size={16} aria-hidden="true" />}
                {category === 'feature' ? 'Request a feature' : 'Report a bug'}
              </strong>
              <div className="um-bug-tabs" role="tablist" aria-label="Bug reporter sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'report'}
                  className={`um-bug-tab ${tab === 'report' ? 'active' : ''}`}
                  onClick={() => setTab('report')}
                >
                  New
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'mine'}
                  className={`um-bug-tab ${tab === 'mine' ? 'active' : ''}`}
                  onClick={() => { setTab('mine'); loadMyReports(); }}
                >
                  My reports{myReports.length > 0 ? ` (${myReports.length})` : ''}
                </button>
              </div>
              <button type="button" className="um-bug-close" onClick={close} aria-label="Close bug reporter">
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {tab === 'mine' ? (
              <div className="um-bug-mine">
                <div className="um-bug-mine-bar">
                  <span>Your recent reports</span>
                  <button type="button" className="um-bug-mini" onClick={loadMyReports} disabled={loadingReports}>
                    <RefreshCw size={12} aria-hidden="true" />
                    {loadingReports ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>
                {myReports.length === 0 ? (
                  <p className="um-bug-empty">
                    {loadingReports ? 'Loading your reports...' : 'No bugs reported yet. When you send one, live status updates appear right here.'}
                  </p>
                ) : (
                  <ul className="um-bug-list">
                    {myReports.map((item) => {
                      const badge = friendlyStatus(item);
                      return (
                        <li key={item.id} className="um-bug-item">
                          <div className="um-bug-item-top">
                            <div className="um-bug-item-pills">
                              <span className={`um-bug-pill ${badge.tone}`}>{badge.label}</span>
                              {item.category === 'feature' && <span className="um-bug-pill feature">Feature</span>}
                            </div>
                            <span className="um-bug-item-time">{relativeTime(item.status_updated_at || item.created_at)}</span>
                          </div>
                          <div className="um-bug-item-title">{item.title}</div>
                          <div className="um-bug-item-meta">
                            <code>{item.route || '/'}</code>
                            {item.linear_issue_url && (
                              <a href={item.linear_issue_url} target="_blank" rel="noreferrer">
                                {item.linear_issue_identifier || 'Linear'}
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : result ? (
              <div className="um-bug-done">
                <div className="um-bug-done-icon"><CheckCircle2 size={28} aria-hidden="true" /></div>
                <h3>{category === 'feature' ? 'Feature requested' : 'Bug reported'}</h3>
                <p>
                  Sent to engineering ({result.linear_issue_identifier || result.id?.slice(0, 8)}).
                  {result.devin_triggered ? (category === 'feature' ? ' Devin has started building it.' : ' Devin has started investigating.') : ''}
                </p>
                {result.linear_issue_url && (
                  <a
                    className="um-bug-link"
                    href={result.linear_issue_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View in Linear ({result.linear_issue_identifier || 'issue'})
                  </a>
                )}
                <div className="um-bug-actions">
                  <button type="button" className="um-bug-btn" onClick={() => { resetForm(); setTab('mine'); }}>
                    Track in My reports
                  </button>
                  <button type="button" className="um-bug-btn primary" onClick={close}>Done</button>
                </div>
              </div>
            ) : (
              <form className="um-bug-form" onSubmit={onSubmit}>
                <div className="um-bug-mode-switch" role="group" aria-label="Submission type">
                  <button
                    type="button"
                    className={`um-bug-mode-btn ${category === 'bug' ? 'active' : ''}`}
                    aria-pressed={category === 'bug'}
                    onClick={() => selectCategory('bug')}
                  >
                    <Bug size={13} aria-hidden="true" />
                    Report a bug
                  </button>
                  <button
                    type="button"
                    className={`um-bug-mode-btn ${category === 'feature' ? 'active' : ''}`}
                    aria-pressed={category === 'feature'}
                    onClick={() => selectCategory('feature')}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    Request a feature
                  </button>
                </div>

                <div className="um-bug-field">
                  <div className="um-bug-label-row">
                    <label htmlFor="um-bug-note">
                      {category === 'feature' ? 'What should we add or improve?' : 'What went wrong?'}
                    </label>
                    {speechSupported && (
                      <button
                        type="button"
                        className={`um-bug-mini ${listening ? 'recording' : ''}`}
                        onClick={toggleVoice}
                        aria-pressed={listening}
                      >
                        {listening ? <MicOff size={12} aria-hidden="true" /> : <Mic size={12} aria-hidden="true" />}
                        {listening ? 'Stop voice' : 'Voice'}
                      </button>
                    )}
                  </div>
                  <textarea
                    id="um-bug-note"
                    placeholder={category === 'feature'
                      ? 'Describe the feature — e.g. Add a CSV export button on the Orders page. (Paste a mockup or screenshot too)'
                      : "One sentence is enough — e.g. Clicking Save on a PO doesn't do anything. (Paste any screenshot here too)"}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    onPaste={handlePaste}
                    autoFocus
                    maxLength={6000}
                  />
                </div>

                <div className="um-bug-field">
                  <label>{category === 'feature' ? 'Priority' : 'How urgent is this?'}</label>
                  <div className="um-bug-severities three" role="group" aria-label={category === 'feature' ? 'Priority' : 'Urgency'}>
                    {(category === 'feature' ? FEATURE_PRIORITY : URGENCY).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="um-bug-sev"
                        aria-pressed={severity === item.id}
                        onClick={() => setSeverity(item.id)}
                      >
                        {item.label}
                        <small>{item.hint}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="um-bug-shot">
                  <div className="um-bug-label-row">
                    <span>Screenshot</span>
                    <div className="um-bug-shot-tools">
                      <button type="button" className="um-bug-mini" onClick={retakeScreenshot}>
                        <Camera size={12} aria-hidden="true" />
                        Retake
                      </button>
                      <button type="button" className="um-bug-mini" onClick={() => fileInputRef.current?.click()}>
                        <ImagePlus size={12} aria-hidden="true" />
                        Attach
                      </button>
                      {screenshot && (
                        <button type="button" className="um-bug-mini" onClick={() => setScreenshot('')} aria-label="Remove screenshot">
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      )}
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="um-bug-hidden-input"
                        onChange={handleFileChange}
                      />
                    </div>
                  </div>
                  {screenshot ? (
                    <img className="um-bug-shot-img" src={screenshot} alt="Captured screen preview" />
                  ) : (
                    <div className="um-bug-shot-empty">Paste an image or click Retake / Attach (optional).</div>
                  )}
                </div>

                <div className="um-bug-context">
                  Auto-attached: <code>{pathname}</code> · role <code>{session.role}</code>
                  {breadcrumbCount > 0 ? ` · last ${breadcrumbCount} steps` : ''}
                  {recentErrorCount > 0 ? ` · ${recentErrorCount} recent error${recentErrorCount === 1 ? '' : 's'}` : ''}.
                </div>

                {error && <div className="um-bug-error" role="alert">{error}</div>}

                <div className="um-bug-actions">
                  <button type="button" className="um-bug-btn" onClick={close}>Cancel</button>
                  <button type="submit" className="um-bug-btn primary" disabled={submitting}>
                    {submitting ? 'Sending...' : (category === 'feature' ? 'Send feature idea' : 'Send bug')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
