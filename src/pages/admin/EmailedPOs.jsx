import {useCallback, useEffect, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {AdminShell} from '../../components/layout/AdminShell.jsx';
import {Badge} from '../../components/ui/badge.jsx';
import {Button} from '../../components/ui/button.jsx';
import {Card} from '../../components/ui/card.jsx';
import {EmptyState} from '../../components/ui/empty-state.jsx';
import {auth} from '../../lib/auth.js';
import {orderWorkspacePath} from '../../lib/operationalAccess.js';
import {IntakeDetail} from '../../components/commerce/EmailedPoDetail.jsx';
import '../../styles/ui.css';

const API = '/api/admin/po-intake';
const when = at => (at ? new Date(at).toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '');
const money = n => (n == null ? '' : Number(n).toLocaleString('en-US', {style: 'currency', currency: 'USD'}));
const INTAKE_STATUS = {
  processing: ['Reading…', 'neutral'], draft_created: ['Draft ready', 'good'], needs_customer: ['Needs customer', 'warn'], needs_review: ['Needs review', 'warn'],
  duplicate: ['Possible duplicate', 'warn'], not_an_order: ['Not an order', 'neutral'], held_patient_info: ['Held: patient info', 'warn'], blocked_sender: ['Blocked sender', 'warn'],
  failed: ['Couldn’t read', 'warn'], dismissed: ['Dismissed', 'neutral'],
};
const TABS = [['open', 'To review'], ['done', 'Done & ignored'], ['all', 'All']];
const OPEN = ['processing', 'draft_created', 'needs_customer', 'needs_review', 'duplicate', 'held_patient_info', 'blocked_sender', 'failed'];
const CONNECT_ERRORS = {wrong_mailbox: 'Sign in as po-intake@unitemedical.net, not another account.', no_refresh_token: 'Google didn’t grant offline access. Try again.', scope_not_granted: 'Allow Unite to read the mailbox when Google asks.', state_mismatch: 'The sign-in expired. Start again.', access_denied: 'Google sign-in was cancelled.'};

async function call(body) {
  const res = await fetch(API, {method: 'POST', credentials: 'include', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'That didn’t work. Try again.');
  return json;
}

export function EmailedPOs() {
  const session = auth.use(), base = orderWorkspacePath(session);
  const [params] = useSearchParams();
  const [data, setData] = useState(null), [error, setError] = useState(() => params.get('connect_error') ? CONNECT_ERRORS[params.get('connect_error')] || 'Connecting the mailbox didn’t work. Try again.' : ''), [notice, setNotice] = useState(() => params.get('connected') ? 'po-intake@ is connected. Unite checks it every 5 minutes.' : ''), [busy, setBusy] = useState(''), [tab, setTab] = useState('open'), [open, setOpen] = useState('');
  const load = useCallback(() => fetch(API, {credentials: 'include'}).then(r => r.json().then(j => { if (!r.ok) throw new Error(j.error || 'Emailed POs unavailable.'); setData(j); })).catch(e => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  async function act(body, message) {
    setBusy(body.action + (body.id || '')); setError(''); setNotice('');
    try { const r = await call(body); setNotice(typeof message === 'function' ? message(r) : message); await load(); return r; } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  const rows = (data?.rows || []).filter(r => tab === 'all' || (tab === 'open' ? OPEN.includes(r.status) : !OPEN.includes(r.status)));
  const c = data?.connection;
  return <AdminShell active="emailed-pos"><main id="main" className="ui-root mx-auto w-full max-w-[1200px] px-4 py-6 font-sans text-sm text-ink md:px-8">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h1>Emailed POs</h1><p className="mt-1 text-ink-2">Customer POs sent to orders@unitemedical.net become draft orders here. Check each draft against the PO, then submit it as usual. Nothing is sent, invoiced or shipped before that.</p></div>
      <div className="flex flex-wrap gap-2">
        {c?.connected && <Button disabled={Boolean(busy)} onClick={() => act({action: 'check_now'}, r => r.processed ? `Read ${r.processed} new email${r.processed === 1 ? '' : 's'}.${r.remaining ? ' More are waiting; check again.' : ''}` : 'No new emails.')}>{busy === 'check_now' ? 'Checking…' : 'Check inbox now'}</Button>}
        {c && (!c.connected || c.last_poll_status === 'po_intake_grant_revoked') && c.can_connect && c.configured && <a className="inline-flex min-h-10 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline" href="/api/auth/google/po-intake">{c.connected ? 'Reconnect po-intake@' : 'Connect po-intake@'}</a>}
      </div>
    </div>
    {c && <p className="mt-3 text-ink-2" role="status">{c.connected ? <>Reading <strong>{c.email}</strong> (read-only){c.last_poll_at ? ' · last checked ' + when(c.last_poll_at) : ''}{c.last_poll_status && c.last_poll_status !== 'ok' ? <span className="text-warn"> · {c.last_poll_status === 'po_intake_grant_revoked' ? 'Google access was revoked. An admin needs to reconnect.' : 'Last check failed.'}</span> : null}</> : c.configured ? (c.can_connect ? 'The mailbox isn’t connected yet. Sign in with Google as po-intake@unitemedical.net.' : 'The mailbox isn’t connected yet. Ask an admin to connect it.') : 'Email PO intake isn’t configured on this site yet.'}</p>}
    {error && <p className="cw-error mt-3" role="alert">{error}</p>}
    {notice && <p className="co-success mt-3" role="status">{notice}</p>}
    <Card className="mt-5 overflow-hidden">
      <div role="tablist" aria-label="Emailed PO status" className="flex gap-1 border-b border-line px-4">{TABS.map(([v, t]) => <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={'cursor-pointer whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ' + (tab === v ? 'border-brand text-brand' : 'border-transparent text-ink-2')}>{t}</button>)}</div>
      {!data && !error ? <p className="p-4 text-ink-2">Loading…</p> : rows.length ? <ul className="m-0 list-none divide-y divide-line p-0">{rows.map(r => {
        const [label, tone] = INTAKE_STATUS[r.status] || [r.status, 'neutral'];
        const expanded = open === r.id;
        return <li key={r.id} className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <button className="min-w-0 flex-1 cursor-pointer text-left" aria-expanded={expanded} onClick={() => setOpen(expanded ? '' : r.id)}>
              <span className="flex flex-wrap items-center gap-2"><strong>{r.customer_name || r.sender_email || 'Unknown sender'}</strong><Badge tone={tone}>{label}</Badge>{r.po_number && <span className="text-ink-2">PO {r.po_number}</span>}{r.total != null && <span className="font-mono">{money(r.total)}</span>}</span>
              <span className="mt-1 block truncate text-xs text-ink-2">{when(r.received_at)} · {r.sender_email}{r.subject ? ' · ' + r.subject : ''}</span>
              {r.flags?.length > 0 && <span className="mt-1 block text-xs text-warn">{r.flags.length} thing{r.flags.length === 1 ? '' : 's'} to check</span>}
            </button>
            <div className="flex flex-wrap gap-2">
              {r.draft_id && !['dismissed'].includes(r.status) && <Link className="inline-flex min-h-10 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline" to={`${base}/new?draft=${r.draft_id}`}>Review draft</Link>}
              {['duplicate', 'needs_review'].includes(r.status) && r.flags?.every(f => f.code !== 'draft_failed') && <Button disabled={Boolean(busy)} onClick={() => act({action: 'create_draft', id: r.id}, 'Draft created.')}>Create draft anyway</Button>}
              {r.status === 'failed' && <Button disabled={Boolean(busy)} onClick={() => act({action: 'retry', id: r.id}, x => x.status === 'failed' ? 'Unite still couldn’t read this email.' : x.status === 'not_found' ? 'Queued to be read again. If it doesn’t update, press “Check inbox now”; if it still doesn’t, forward the email again.' : 'Email read.')}>{busy === 'retry' + r.id ? 'Trying…' : 'Try again'}</Button>}
              {r.status !== 'dismissed' && <Button variant="ghost" disabled={Boolean(busy)} onClick={() => { const reason = window.prompt('Why dismiss this email? Any unsubmitted draft from it is removed.', r.status === 'duplicate' ? 'Duplicate PO' : 'Not an order'); if (reason !== null) act({action: 'dismiss', id: r.id, reason}, 'Dismissed.'); }}>Dismiss</Button>}
            </div>
          </div>
          {expanded && <IntakeDetail row={r}/>}
        </li>;
      })}</ul> : <EmptyState title={tab === 'open' ? 'Nothing to review' : 'No emails here'} description="New POs emailed to orders@unitemedical.net show up here within about 5 minutes."/>}
    </Card>
  </main></AdminShell>;
}
