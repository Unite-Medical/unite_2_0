/**
 * Account · Quotes — PRD-14 / PRD-19.
 *
 * The customer's quote history: every quote for their org, with status,
 * validity, and signing guidance.
 */

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { D } from '../tokens.js';
import { Nav } from '../components/layout/Nav.jsx';
import { auth } from '../lib/auth.js';
import { getAccountQuoteState, getNextQuoteExpiryDelay, getQuoteSupportUrl } from '../lib/accountQuotes.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { useViewport } from '../lib/viewport.js';
import { useSEO } from '../lib/seo.js';

const STATUS_COLOR = {
  sent: '#1d5c4d', accepted: '#286347', expired: '#8d451e', declined: '#a42920',
};

const QUOTE_SURFACE = { background: D.card, border: `1px solid ${D.line}`, borderRadius: 14 };
const QUOTE_ACTION = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 44,
  padding: '8px 14px', border: `1px solid ${D.plum}`, borderRadius: 6,
  color: D.plum, background: D.paperAlt, fontSize: 14, fontWeight: 600, textDecoration: 'none',
};

function QuoteStatus({ status }) {
  const color = STATUS_COLOR[status];
  return (
    <span style={{ display: 'inline-block', fontFamily: D.mono, fontSize: 10, letterSpacing: 1, padding: '4px 8px', borderRadius: 4, background: color ? `${color}20` : D.paperAlt, color: color || D.ink2 }}>
      {status.toUpperCase()}
    </span>
  );
}

function QuoteNextStep({ q, signingPath }) {
  if (signingPath === 'accept') {
    return <Link to={`/q/${q.acceptance_token}`} aria-label={`Accept quote ${q.id}`} style={{ ...QUOTE_ACTION, background: D.plum, color: D.paper }}>Accept</Link>;
  }
  if (signingPath === 'email') {
    return (
      <div style={{ display: 'grid', justifyItems: 'start', gap: 8 }}>
        <p style={{ margin: 0, maxWidth: 260, color: D.ink2, fontSize: 13, lineHeight: 1.45 }}>
          The signing link is sent to the designated signer. Didn’t receive it?
        </p>
        <Link to={getQuoteSupportUrl(q.id)} aria-label={`Contact your rep about quote ${q.id}`} style={QUOTE_ACTION}>Contact your rep</Link>
      </div>
    );
  }
  return <span style={{ color: D.ink3 }}>—</span>;
}

function QuoteCard({ q, status, signingPath }) {
  return (
    <li style={{ ...QUOTE_SURFACE, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ margin: 0, fontFamily: D.mono, fontSize: 14, overflowWrap: 'anywhere' }}>{q.id}</h2>
        <QuoteStatus status={status} />
      </div>
      <p style={{ margin: '8px 0 12px', color: D.plum, fontFamily: D.display, fontSize: 26, lineHeight: 1.15, overflowWrap: 'anywhere' }}>{fmt.money(q.total || 0)}</p>
      <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, margin: 0, fontSize: 13, color: D.ink2 }}>
        <div><dt style={{ fontWeight: 600 }}>Created</dt><dd style={{ margin: '2px 0 0' }}>{fmt.date(q.created_at)}</dd></div>
        <div><dt style={{ fontWeight: 600 }}>Valid until</dt><dd style={{ margin: '2px 0 0' }}>{fmt.date(q.valid_until)}</dd></div>
      </dl>
      {signingPath && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${D.line}` }}>
          <QuoteNextStep q={q} signingPath={signingPath} />
        </div>
      )}
    </li>
  );
}

export function AccountQuotes() {
  const navigate = useNavigate();
  const session = auth.use();
  const { isMobile } = useViewport();
  const orgId = session.org_id;
  const pad = isMobile ? 20 : 40;

  const all = db.useTable('quotes', { orderBy: 'created_at', dir: 'desc' });
  const quotes = useMemo(() => all.filter((q) => q.customer_id === orgId), [all, orgId]);

  useSEO({ title: 'Your quotes', description: 'Quote history and acceptance.', canonical: '/account/quotes', noindex: true });

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const delay = getNextQuoteExpiryDelay(quotes, now);
    if (delay === null) return;
    const elapsed = Math.max(0, Date.now() - now);
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, delay - elapsed));
    return () => clearTimeout(timer);
  }, [quotes, now]);

  return (
    <div style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
      <Nav />
      <main id="main">
        <div style={{ padding: `${isMobile ? 32 : 56}px ${pad}px 24px`, maxWidth: 1100, margin: '0 auto' }}>
          <div style={{ fontFamily: D.mono, fontSize: 11, letterSpacing: 1.4, color: D.plum }}>YOUR ACCOUNT</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: isMobile ? 12 : 16, flexWrap: 'wrap', marginTop: 12 }}>
            <h1 style={{ fontFamily: D.display, fontSize: 'clamp(34px, 6vw, 60px)', fontWeight: 400, letterSpacing: -1.2, margin: 0 }}>Quotes</h1>
            <button type="button" onClick={() => navigate('/portal/quote')} style={{ background: D.plum, color: D.paper, border: 'none', minHeight: 44, padding: isMobile ? '10px 14px' : '12px 20px', borderRadius: 4, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>Build a new quote</button>
          </div>
        </div>

        <div style={{ maxWidth: 1100, margin: '0 auto', padding: `8px ${pad}px 80px` }}>
          {quotes.length === 0 ? (
            <div style={{ ...QUOTE_SURFACE, padding: 24, textAlign: 'center', color: D.ink2 }}>
              No quotes yet. <Link to="/portal/quote" style={{ color: D.plum }}>Build your first quote →</Link>
            </div>
          ) : isMobile ? (
            <ul aria-label="Quotes" style={{ display: 'grid', gap: 12, listStyle: 'none', padding: 0, margin: 0 }}>
              {quotes.map((q) => <QuoteCard key={q.id} q={q} {...getAccountQuoteState(q, now)} />)}
            </ul>
          ) : (
            <div style={{ ...QUOTE_SURFACE, overflow: 'auto' }}>
              <table style={{ width: '100%', minWidth: 680, borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: D.paperAlt, fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3, textAlign: 'left' }}>
                    {['QUOTE', 'CREATED', 'ITEMS', 'TOTAL', 'VALID UNTIL', 'STATUS', 'NEXT STEP'].map((h) => <th key={h} scope="col" style={{ padding: '12px 16px' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {quotes.map((q, i) => {
                    const { status, signingPath } = getAccountQuoteState(q, now);
                    return (
                      <tr key={q.id} style={{ borderTop: i === 0 ? 'none' : `1px solid ${D.line}` }}>
                        <td style={{ padding: '14px 16px', fontFamily: D.mono, fontSize: 12 }}>{q.id}</td>
                        <td style={{ padding: '14px 16px', color: D.ink2 }}>{fmt.date(q.created_at)}</td>
                        <td style={{ padding: '14px 16px' }}>{q.line_count ?? '—'}</td>
                        <td style={{ padding: '14px 16px', fontFamily: D.display, fontSize: 16, color: D.plum }}>{fmt.money(q.total || 0)}</td>
                        <td style={{ padding: '14px 16px', color: D.ink2 }}>{fmt.date(q.valid_until)}</td>
                        <td style={{ padding: '14px 16px' }}><QuoteStatus status={status} /></td>
                        <td style={{ padding: '14px 16px' }}><QuoteNextStep q={q} signingPath={signingPath} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
