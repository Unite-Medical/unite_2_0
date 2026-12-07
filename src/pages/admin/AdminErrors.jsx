import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bug, CheckCircle2, ExternalLink, RefreshCw, Sparkles } from 'lucide-react';
import { AdminShell } from '../../components/layout/AdminShell.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'auto', label: 'Auto-caught' },
  { id: 'manual', label: 'Staff reported' },
  { id: 'resolved', label: 'Resolved' },
];

const SEV_STYLE = {
  P0: { background: '#fef3f2', color: '#b42318', border: '1px solid #fecdca' },
  P1: { background: '#fffaeb', color: '#b54708', border: '1px solid #fedf89' },
  P2: { background: '#eff8ff', color: '#175cd3', border: '1px solid #b2ddff' },
  P3: { background: '#f2f4f7', color: '#475467', border: '1px solid #d0d5dd' },
};

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function AdminErrors() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/bugs/list', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSummary(data.summary || null);
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setError(err?.message || 'Could not load error monitor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/bugs/list', { credentials: 'include' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      })
      .then((data) => {
        if (!active) return;
        setSummary(data.summary || null);
        setItems(Array.isArray(data.items) ? data.items : []);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Could not load error monitor.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const mutate = async (id, payload) => {
    setBusyId(id);
    try {
      const res = await fetch('/api/bugs/list', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (payload.action === 'trigger_devin' && data.devin && !data.devin.ok) {
        throw new Error(`Devin dispatch failed: ${data.devin.reason || `HTTP ${data.devin.status || 'error'}`}`);
      }
      if (data.item) {
        setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...data.item } : it)));
      }
      await load();
    } catch (err) {
      setError(err?.message || 'Action failed.');
    } finally {
      setBusyId('');
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'open' && item.status !== 'open' && item.status !== 'in_review') return false;
      if (filter === 'resolved' && item.status !== 'resolved') return false;
      if (filter === 'auto' && item.kind !== 'auto') return false;
      if (filter === 'manual' && item.kind !== 'manual') return false;
      if (!q) return true;
      return (
        String(item.title || '').toLowerCase().includes(q)
        || String(item.route || '').toLowerCase().includes(q)
        || String(item.reporter_email || '').toLowerCase().includes(q)
        || String(item.error_message || '').toLowerCase().includes(q)
      );
    });
  }, [items, filter, query]);

  return (
    <AdminShell active="errors">
      <div style={{ padding: '20px 24px', maxWidth: 1120, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 18 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Errors &amp; Health</h1>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--uw-muted, #75787e)' }}>
              Live auto-caught crashes, API 5xx errors, and staff bug reports synced to Linear, Intercom, and Devin.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a
              href="https://linear.app/unite-medical/view/all-open-bugs-104497236a63"
              target="_blank"
              rel="noreferrer"
              className="uw-btn"
            >
              Linear Bugs <ExternalLink size={13} />
            </a>
            <a
              href="https://app.intercom.com/a/inbox/w9bdofob"
              target="_blank"
              rel="noreferrer"
              className="uw-btn"
            >
              Intercom Inbox <ExternalLink size={13} />
            </a>
            <button type="button" className="uw-btn primary" onClick={load} disabled={loading}>
              <RefreshCw size={13} /> {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
      {summary?.is_spiking && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 16px',
            borderRadius: 10,
            marginBottom: 16,
            background: '#fef3f2',
            border: '1px solid #fecdca',
            color: '#b42318',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          <AlertTriangle size={16} />
          Error spike detected: {summary.last_15m} error hits in the last 15 minutes. Alerts have been sent to Alex &amp; Damon.
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            marginBottom: 16,
            background: '#fef3f2',
            border: '1px solid #fecdca',
            color: '#b42318',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 18 }}>
        {[
          { label: 'Last 15 min', value: summary?.last_15m ?? '—', hint: summary?.is_spiking ? 'Spike active' : 'Normal rate' },
          { label: 'Last 24 hours', value: summary?.last_24h ?? '—', hint: `${summary?.auto_24h ?? 0} auto · ${summary?.manual_24h ?? 0} staff` },
          { label: 'Open issues', value: summary?.open_count ?? '—', hint: 'Open + In Review' },
          { label: 'P0 critical', value: summary?.p0_open ?? '—', hint: 'Immediate action' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            style={{
              background: 'var(--uw-surface, #fff)',
              border: '1px solid var(--uw-border, #e4e5e8)',
              borderRadius: 12,
              padding: '14px 16px',
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--uw-muted, #75787e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{kpi.value}</div>
            <div style={{ fontSize: 11, color: 'var(--uw-muted, #75787e)', marginTop: 2 }}>{kpi.hint}</div>
          </div>
        ))}
      </div>

      {summary?.top_routes?.length > 0 && (
        <div
          style={{
            background: 'var(--uw-surface, #fff)',
            border: '1px solid var(--uw-border, #e4e5e8)',
            borderRadius: 12,
            padding: '12px 16px',
            marginBottom: 18,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          <strong style={{ color: 'var(--uw-muted, #75787e)' }}>Hot routes (24h):</strong>
          {summary.top_routes.map((r) => (
            <button
              key={r.route}
              type="button"
              onClick={() => setQuery(r.route)}
              style={{
                border: '1px solid var(--uw-border, #e4e5e8)',
                borderRadius: 999,
                padding: '3px 10px',
                background: 'var(--uw-subtle, #f6f7f8)',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              <code>{r.route}</code> ({r.hits})
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              style={{
                padding: '6px 12px',
                borderRadius: 999,
                border: '1px solid var(--uw-border, #e4e5e8)',
                background: filter === f.id ? 'var(--uw-primary, #24262a)' : 'var(--uw-surface, #fff)',
                color: filter === f.id ? 'var(--uw-on-primary, #fff)' : 'var(--uw-ink, #202124)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Filter by route, title, or reporter…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            minWidth: 240,
            padding: '7px 11px',
            borderRadius: 8,
            border: '1px solid var(--uw-border, #e4e5e8)',
            background: 'var(--uw-surface, #fff)',
            fontSize: 12,
          }}
        />
      </div>

      {loading && items.length === 0 ? (
        <div style={{ padding: 32, textAlign: 'center', color: 'var(--uw-muted, #75787e)' }}>Loading error feed…</div>
      ) : filtered.length === 0 ? (
        <div
          style={{
            padding: 36,
            textAlign: 'center',
            background: 'var(--uw-surface, #fff)',
            border: '1px solid var(--uw-border, #e4e5e8)',
            borderRadius: 12,
            color: 'var(--uw-muted, #75787e)',
          }}
        >
          <CheckCircle2 size={24} style={{ marginBottom: 8, opacity: 0.7 }} />
          <div>No matching bug reports or runtime errors.</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {filtered.map((item) => (
            <div
              key={item.id}
              style={{
                background: 'var(--uw-surface, #fff)',
                border: '1px solid var(--uw-border, #e4e5e8)',
                borderRadius: 12,
                padding: '14px 16px',
                display: 'grid',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      ...(SEV_STYLE[item.severity] || SEV_STYLE.P2),
                      padding: '2px 8px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {item.severity}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--uw-muted, #75787e)', textTransform: 'uppercase' }}>
                    {item.kind === 'auto' ? 'Auto-caught' : 'Staff report'}
                  </span>
                  {item.hit_count > 1 && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#b54708' }}>×{item.hit_count}</span>
                  )}
                  <strong style={{ fontSize: 14 }}>{item.title}</strong>
                </div>
                <div style={{ fontSize: 11, color: 'var(--uw-muted, #75787e)' }}>
                  Last seen {fmtTime(item.last_seen_at || item.created_at)}
                </div>
              </div>

              <div style={{ fontSize: 12, color: 'var(--uw-muted, #75787e)', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <span>Route: <code>{item.route}</code></span>
                <span>Reporter: {item.reporter_email || 'system'} ({item.reporter_role || 'unknown'})</span>
                <span>Status: <strong>{item.status}</strong></span>
                {item.devin_triggered && (
                  <span style={{ color: '#027a48', fontWeight: 600 }}>Devin triggered</span>
                )}
              </div>

              {(item.description || item.error_message) && (
                <div
                  style={{
                    fontSize: 12,
                    background: 'var(--uw-subtle, #f6f7f8)',
                    border: '1px solid var(--uw-border, #e4e5e8)',
                    borderRadius: 8,
                    padding: '8px 10px',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {item.description || item.error_message}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {item.linear_issue_url && (
                  <a
                    href={item.linear_issue_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 12, fontWeight: 600, color: 'var(--uw-accent, #de7960)', textDecoration: 'underline' }}
                  >
                    Linear {item.linear_issue_identifier || 'issue'}
                  </a>
                )}
                {item.intercom_conversation_id && (
                  <a
                    href={`https://app.intercom.com/a/inbox/w9bdofob/inbox/conversation/${item.intercom_conversation_id}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 12, fontWeight: 600, color: '#175cd3', textDecoration: 'underline' }}
                  >
                    Intercom #{item.intercom_conversation_id}
                  </a>
                )}
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="uw-btn"
                    disabled={busyId === item.id}
                    onClick={() => mutate(item.id, { action: 'trigger_devin' })}
                  >
                    <Sparkles size={12} /> {item.devin_triggered ? 'Re-run Devin' : 'Send to Devin'}
                  </button>
                  {item.status !== 'resolved' ? (
                    <button
                      type="button"
                      className="uw-btn primary"
                      disabled={busyId === item.id}
                      onClick={() => mutate(item.id, { status: 'resolved' })}
                    >
                      <Bug size={12} /> Mark resolved
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="uw-btn"
                      disabled={busyId === item.id}
                      onClick={() => mutate(item.id, { status: 'open' })}
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      </div>
    </AdminShell>
  );
}
