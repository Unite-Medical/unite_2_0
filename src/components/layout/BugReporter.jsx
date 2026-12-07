import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bug, X } from 'lucide-react';
import { auth } from '../../lib/auth.js';
import { STAFF_ROLES } from '../../lib/staffWorkspace.js';
import { getRecentClientErrors, installAutoBugCapture, submitBugReport } from '../../lib/bugCapture.js';
import './BugReporter.css';

const SEVERITIES = [
  { id: 'P0', label: 'P0', hint: 'Blocker' },
  { id: 'P1', label: 'P1', hint: 'Broken' },
  { id: 'P2', label: 'P2', hint: 'Workaround' },
  { id: 'P3', label: 'P3', hint: 'Cosmetic' },
];

export function BugReporter() {
  const session = auth.use();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState('P2');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const isStaff = Boolean(session && STAFF_ROLES.includes(session.role));

  useEffect(() => {
    return installAutoBugCapture();
  }, []);

  useEffect(() => {
    if (!isStaff) return undefined;
    const onKeyDown = (event) => {
      if (event.altKey && event.shiftKey && String(event.key).toLowerCase() === 'b') {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStaff]);

  if (!isStaff) return null;

  const recentCount = getRecentClientErrors().length;

  const resetForm = () => {
    setTitle('');
    setSeverity('P2');
    setDescription('');
    setError('');
    setResult(null);
  };

  const close = () => {
    setOpen(false);
    if (result) resetForm();
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!title.trim() && !description.trim()) {
      setError('Add a short summary or description so engineering knows what went wrong.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const data = await submitBugReport({
        kind: 'manual',
        severity,
        title: title.trim() || description.trim().slice(0, 100),
        description: description.trim(),
        route: pathname,
      });
      setResult(data);
    } catch (err) {
      setError(err?.message || 'Could not submit bug report right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          className="um-bug-fab"
          onClick={() => setOpen(true)}
          aria-label="Report a bug"
          title="Report a bug (Alt+Shift+B)"
        >
          <Bug size={15} aria-hidden="true" />
          <span>Report a bug</span>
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
          <div className="um-bug-panel">
            <div className="um-bug-head">
              <strong id="um-bug-title">
                <Bug size={16} aria-hidden="true" />
                Report a bug
              </strong>
              <button type="button" className="um-bug-close" onClick={close} aria-label="Close bug reporter">
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {result ? (
              <div className="um-bug-done">
                <h3>Bug reported</h3>
                <p>
                  Logged for engineering ({result.linear_issue_identifier || result.id?.slice(0, 8)}).
                  {result.devin_triggered ? ' Devin has started investigating.' : ''}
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
                  <button type="button" className="um-bug-btn" onClick={resetForm}>Report another</button>
                  <button type="button" className="um-bug-btn primary" onClick={close}>Done</button>
                </div>
              </div>
            ) : (
              <form className="um-bug-form" onSubmit={onSubmit}>
                <div className="um-bug-field">
                  <label htmlFor="um-bug-summary">What went wrong?</label>
                  <input
                    id="um-bug-summary"
                    type="text"
                    placeholder="e.g. Receiving PO button doesn't save"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    autoFocus
                    maxLength={180}
                  />
                </div>

                <div className="um-bug-field">
                  <label>Severity</label>
                  <div className="um-bug-severities" role="group" aria-label="Severity">
                    {SEVERITIES.map((item) => (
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

                <div className="um-bug-field">
                  <label htmlFor="um-bug-details">What did you expect vs. what happened? (optional)</label>
                  <textarea
                    id="um-bug-details"
                    placeholder="Steps, order/quote number, or anything helpful..."
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={6000}
                  />
                </div>

                <div className="um-bug-context">
                  Auto-attaches page <code>{pathname}</code>, role <code>{session.role}</code>
                  {recentCount > 0 ? `, and ${recentCount} recent error${recentCount === 1 ? '' : 's'}` : ''}.
                </div>

                {error && <div className="um-bug-error" role="alert">{error}</div>}

                <div className="um-bug-actions">
                  <button type="button" className="um-bug-btn" onClick={close}>Cancel</button>
                  <button type="submit" className="um-bug-btn primary" disabled={submitting}>
                    {submitting ? 'Sending...' : 'Submit bug'}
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
