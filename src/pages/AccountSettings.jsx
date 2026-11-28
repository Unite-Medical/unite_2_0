import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { D } from '../tokens.js';
import { Nav } from '../components/layout/Nav.jsx';
import { Footer } from '../components/layout/Footer.jsx';
import { PageHead } from '../components/layout/PageHead.jsx';
import { Badge } from '../components/ui/badge.jsx';
import { auth } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { useViewport } from '../lib/viewport.js';
import { useSEO } from '../lib/seo.js';
import { postWorkspace } from '../lib/workspaceRequest.js';
import { customerBillingSummary } from '../lib/customerAccountPresentation.js';
import '../styles/customer-account-review.css';

const TABS = ['Profile', 'Team & access', 'Saved addresses', 'Payment methods', 'Billing & terms', 'Integrations', 'Audit log'];
const TAB_HASHES = {
  Profile: 'profile',
  'Team & access': 'team',
  'Saved addresses': 'addresses',
  'Payment methods': 'payment',
  'Billing & terms': 'billing',
  Integrations: 'integrations',
  'Audit log': 'audit',
};
const HASH_TABS = Object.fromEntries(Object.entries(TAB_HASHES).map(([tab, hash]) => [hash, tab]));

function tabForHash(hash) {
  return HASH_TABS[String(hash || '').replace(/^#/, '')] || 'Profile';
}

export function AccountSettings() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = auth.use();
  const { isMobile } = useViewport();
  const padX = isMobile ? 20 : 40;
  useSEO({ title: 'Account settings', noindex: true });
  const orgId = session?.org_id || null;
  const profile = db.useRow('profiles', session?.user_id || '__none__');
  const org = db.useRow('organizations', orgId || '__none__');
  const addresses = db.useTable('addresses', { where: orgId ? { org_id: orgId } : { org_id: '__none__' } });
  const teammates = db.useTable('profiles', { where: orgId ? { org_id: orgId } : { org_id: '__none__' } });
  const auditLog = db.useTable('audit_log', { orderBy: 'created_at', dir: 'desc', limit: 8 });

  const paymentMethods = db.useTable('account_payment_methods', { where: { org_id: orgId || '__none__' } });
  const billing = customerBillingSummary(paymentMethods, orgId);
  const [saving, setSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [tab, setTab] = useState(() => tabForHash(location.hash));
  const [name, setName] = useState(profile?.name || '');
  const [title, setTitle] = useState(profile?.title || '');
  const [editing, setEditing] = useState(false);
  const [addressDraft, setAddressDraft] = useState(null);
  const [addressKey, setAddressKey] = useState('');
  const [addressBusy, setAddressBusy] = useState(false);
  const [addressNotice, setAddressNotice] = useState('');

  useEffect(() => {
    setTab(tabForHash(location.hash));
  }, [location.hash]);

  if (!session) {
    return (
      <div className="customer-account-settings" style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
        <Nav />
        <main style={{ maxWidth: 640, margin: '0 auto', padding: '120px 24px', textAlign: 'center' }}>
          <h1 style={{ fontFamily: D.display, fontSize: 56, fontWeight: 400, letterSpacing: -1.2, lineHeight: 1, margin: 0 }}>Sign in to view settings.</h1>
          <button onClick={() => navigate('/login')} style={{ marginTop: 16, background: D.plum, color: D.paper, border: 'none', padding: '13px 22px', borderRadius: 4, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>Sign in</button>
        </main>
      </div>
    );
  }

  async function saveProfile() {
    setSaving(true); setProfileNotice('');
    try {
      const result = await postWorkspace('/api/account/profile', {name, title});
      if (!result.ok) throw new Error(result.error || 'Profile could not be saved.');
      await auth.bootstrap();
      db.applyRemoteSnapshot({profiles: [{...profile, ...result.profile}]});
      setEditing(false); setProfileNotice('Profile saved.');
    } catch (error) { setProfileNotice(`Not saved: ${error.message}`); }
    finally { setSaving(false); }
  }

  function addAddress() {
    setAddressDraft({label:'Delivery address',recipient:profile?.name || session.name || '',company:org?.name || '',line1:'',line2:'',city:'',state:'',zip:'',country:'US'});
    setAddressKey(crypto.randomUUID()); setAddressNotice('');
  }
  async function saveAddress(event) {
    event.preventDefault(); setAddressBusy(true); setAddressNotice('');
    try {
      const result=await postWorkspace('/api/account/addresses',{action:'create',idempotency_key:addressKey,address:addressDraft});
      db.applyRemoteSnapshot({addresses:[result.address]}); setAddressDraft(null); setAddressNotice('Delivery address saved.');
    } catch(error) { setAddressNotice(`Not saved: ${error.message}`); }
    finally { setAddressBusy(false); }
  }
  async function setDefault(id) {
    setAddressBusy(true); setAddressNotice('');
    try { const result=await postWorkspace('/api/account/addresses',{action:'set_default',address_id:id}); db.applyRemoteSnapshot({addresses:result.addresses}); setAddressNotice('Default delivery address saved.'); }
    catch(error) { setAddressNotice(`Not saved: ${error.message}`); }
    finally { setAddressBusy(false); }
  }

  function selectTab(section) {
    setTab(section);
    navigate({ pathname: location.pathname, search: location.search, hash: `#${TAB_HASHES[section]}` });
  }

  return (
    <div className="customer-account-settings" style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
      <Nav />
      <main id="main">
        <PageHead eyebrow={`ACCOUNT · ${(org?.name || '').toUpperCase()}`} title="Settings" sub="Organization profile, team access, billing terms, and integrations — all in one pane." />
        <div style={{ maxWidth: 1360, margin: '0 auto', padding: `24px ${padX}px ${isMobile ? 56 : 64}px`, display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '240px 1fr', gap: isMobile ? 18 : 32 }}>
          <nav aria-label="Settings sections" className={isMobile ? 'um-scroll-x' : ''} style={isMobile ? { display: 'flex', gap: 6, paddingBottom: 6 } : undefined}>
            {TABS.map((s) => (
              <button key={s} onClick={() => selectTab(s)} aria-current={tab === s ? 'page' : undefined} style={{ display: isMobile ? 'inline-block' : 'block', width: isMobile ? 'auto' : '100%', textAlign: 'left', padding: isMobile ? '8px 14px' : '11px 14px', borderRadius: isMobile ? 999 : 8, fontSize: 13, background: tab === s ? D.plum : (isMobile ? D.card : 'transparent'), color: tab === s ? D.paper : D.ink2, fontWeight: tab === s ? 600 : 500, cursor: 'pointer', marginBottom: isMobile ? 0 : 2, border: isMobile ? `1px solid ${tab === s ? D.plum : D.line}` : 'none', fontFamily: D.sans, whiteSpace: 'nowrap' }}>{s}</button>
            ))}
          </nav>

          <div style={{ display: 'grid', gap: 18 }}>
            {tab === 'Profile' && (
              <Card title="Your profile" action={editing ? <button onClick={saveProfile} disabled={saving} style={{ background: D.plum, color: D.paper, border: 'none', padding: '8px 16px', borderRadius: 4, fontSize: 12, cursor: 'pointer' }}>{saving ? 'Saving…' : 'Save'}</button> : <button onClick={() => {setName(profile?.name || session.name || '');setTitle(profile?.title || '');setProfileNotice('');setEditing(true);}} style={{ background: 'transparent', color: D.plum, border: `1px solid ${D.plum}`, padding: '8px 16px', borderRadius: 4, fontSize: 12, cursor: 'pointer' }}>Edit</button>}>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 20 }}>
                  <Cell label="Name">{editing ? <Input label="Name" value={name} onChange={setName} /> : (profile?.name || session.name || '—')}</Cell>
                  <Cell label="Title">{editing ? <Input label="Title" value={title} onChange={setTitle} /> : (profile?.title || '—')}</Cell>
                  <Cell label="Email">{profile?.email || session.email}</Cell>
                  <Cell label="Role">{(profile?.role || '').toUpperCase()}</Cell>
                </div>
                {profileNotice && <p role={profileNotice.startsWith('Not saved') ? 'alert' : 'status'}>{profileNotice}</p>}
              </Card>
            )}

            {tab === 'Profile' && (
              <Card title="Organization">
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 20 }}>
                  <Cell label="Legal name">{org?.name}</Cell>
                  <Cell label="Segment">{org?.segment?.toUpperCase()}</Cell>
                  <Cell label="Tier">{org?.tier}</Cell>
                  <Cell label="Account rep">{org?.account_rep}</Cell>
                  <Cell label="Total spend">{fmt.money(org?.total_spend || 0)}</Cell>
                  <Cell label="Customer since">{fmt.date(org?.created_at, { year: true })}</Cell>
                </div>
              </Card>
            )}

            {tab === 'Team & access' && (
              <Card title={`Team · ${teammates.length} members`}>
                {teammates.map((t, i) => (
                  <div key={t.id} style={{ display: 'grid', gridTemplateColumns: '44px 1.3fr 1.2fr 120px', gap: 16, padding: '14px 0', borderTop: i === 0 ? 'none' : `1px solid ${D.line}`, alignItems: 'center' }}>
                    <div style={{ width: 36, height: 36, borderRadius: 18, background: D.plumSoft }} />
                    <div>
                      <div style={{ fontSize: 14, color: D.ink }}>{t.name}</div>
                      <div style={{ fontSize: 12, color: D.ink2 }}>{t.title}</div>
                    </div>
                    <div style={{ fontSize: 13, color: D.ink2 }}>{t.email}</div>
                    <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>{(t.role || '').toUpperCase()}</div>
                  </div>
                ))}
              </Card>
            )}

            {tab === 'Saved addresses' && (
              <div id="addresses">
              <Card title="Addresses" action={<button disabled={addressBusy || Boolean(addressDraft)} onClick={addAddress} style={{ background: D.plum, color: D.paper, border: 'none', padding: '8px 16px', borderRadius: 4, fontSize: 12, cursor: 'pointer' }}>+ Add address</button>}>
                {addressNotice && <p role={addressNotice.startsWith('Not saved')?'alert':'status'}>{addressNotice}</p>}
                {addressDraft && <form onSubmit={saveAddress} className="customer-address-form">
                  <h3>New delivery address</h3><div className="customer-address-fields">{[['label','Address label'],['recipient','Recipient'],['company','Company'],['line1','Street address'],['line2','Address line 2'],['city','City'],['state','State / province'],['zip','ZIP / postal code'],['country','Country code']].map(([key,label])=><label key={key}>{label}<input value={addressDraft[key]} required={!['company','line2'].includes(key)} maxLength={key.startsWith('line')?200:key==='country'?2:120} disabled={addressBusy} onChange={e=>setAddressDraft({...addressDraft,[key]:e.target.value})}/></label>)}</div>
                  <div className="customer-address-actions"><button type="submit" disabled={addressBusy}>{addressBusy?'Saving…':'Save delivery address'}</button><button type="button" disabled={addressBusy} onClick={()=>setAddressDraft(null)}>Cancel</button></div>
                </form>}
                {!addresses.length && !addressDraft && <p>No delivery addresses yet. Add one to continue to checkout.</p>}
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
                  {addresses.map((a) => (
                    <button key={a.id} disabled={addressBusy} aria-label={`Make ${a.label} the default address`} onClick={() => setDefault(a.id)} style={{ padding: 18, background: D.paper, borderRadius: 10, border: `${a.is_default ? 2 : 1}px solid ${a.is_default ? D.plum : D.line}`, cursor: 'pointer', textAlign: 'left', fontFamily: D.sans, color: D.ink }}>
                      <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>{(a.label || '').toUpperCase()}{a.is_default ? ' · DEFAULT' : ''}</div>
                      <div style={{ fontFamily: D.display, fontSize: 18, letterSpacing: -0.2, marginTop: 8 }}>{a.label}</div>
                      <div style={{ fontSize: 13, color: D.ink2, marginTop: 4, lineHeight: 1.5 }}>{a.recipient && <>{a.recipient}<br /></>}{a.line1}{a.line2 && <><br />{a.line2}</>}<br />{a.city}, {a.state} {a.zip}</div>
                    </button>
                  ))}
                </div>
              </Card>
              </div>
            )}

            {tab === 'Payment methods' && (
              <div id="payment"><PaymentMethodsPanel /></div>
            )}

            {tab === 'Billing & terms' && (
              <Card title="Billing & terms">
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 20 }}>
                  <Cell label="Payment terms">{(org?.terms || '').toUpperCase()}</Cell>
                  <Cell label="Credit limit">{fmt.money(org?.credit_limit || 0)}</Cell>
                  <Cell label="Approved payment methods">{billing.approvedMethods}</Cell>
                  <Cell label="Bank account">{billing.bankDetails}</Cell>
                  <Cell label="Payment instructions">{billing.collection}</Cell>
                </div>
              </Card>
            )}

            {tab === 'Integrations' && (
              <Card title="Connected systems">
                {[
                  ['Invoice payments', 'check invoice', 'Use the payment options and instructions on your invoice.'],
                  ['Order tracking', 'check order', 'Open the order to see recorded shipment and tracking details.'],
                  ['Accounting connection', 'not shown', 'Connection health and sync times are not available on this page.'],
                ].map(([n, st, sub], i) => (
                  <div key={n} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 16, padding: '14px 0', borderTop: i === 0 ? 'none' : `1px solid ${D.line}`, alignItems: 'center' }}>
                    <div>
                      <div style={{ fontFamily: D.display, fontSize: 18, letterSpacing: -0.2 }}>{n}</div>
                      <div style={{ fontSize: 12, color: D.ink2, marginTop: 4 }}>{sub}</div>
                    </div>
                    <span style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, padding: '4px 10px', borderRadius: 4, background: st === 'connected' ? 'rgba(29,92,77,.1)' : D.terraSoft, color: st === 'connected' ? D.plum : D.terra }}>{st.toUpperCase()}</span>
                  </div>
                ))}
              </Card>
            )}

            {tab === 'Audit log' && (
              <Card title="Audit log · last 8 events">
                {auditLog.length === 0 && <div style={{ padding: 16, color: D.ink3 }}>No events yet.</div>}
                {auditLog.map((e, i) => (
                  <div key={e.id} style={{ display: 'grid', gridTemplateColumns: '1fr 200px', gap: 16, padding: '14px 0', borderTop: i === 0 ? 'none' : `1px solid ${D.line}` }}>
                    <div>
                      <div style={{ fontFamily: D.mono, fontSize: 12, color: D.plum, fontWeight: 600 }}>{e.kind}</div>
                      <div style={{ fontSize: 12, color: D.ink2, marginTop: 4, fontFamily: D.mono }}>{e.ref_id}</div>
                    </div>
                    <div style={{ fontSize: 12, color: D.ink3, fontFamily: D.mono, textAlign: 'right' }}>{fmt.dateTime(e.created_at).toUpperCase()}</div>
                  </div>
                ))}
              </Card>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function PaymentMethodsPanel() {
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/account/payment-methods', { credentials: 'include' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'payment_methods_unavailable');
        return Array.isArray(body.cards) ? body.cards : [];
      })
      .then((savedCards) => { if (active) { setCards(savedCards); setError(''); } })
      .catch((requestError) => { if (active) setError(paymentMethodError(requestError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function manageCards() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/account/payment-methods', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'portal' }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'payment_methods_unavailable');
      const portalUrl = new URL(body.url);
      if (portalUrl.protocol !== 'https:') throw new Error('billing_portal_unavailable');
      window.location.assign(portalUrl.href);
    } catch (requestError) {
      setError(paymentMethodError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Payment methods" action={<button onClick={manageCards} disabled={busy} style={{ background: D.plum, color: D.paper, border: 'none', padding: '8px 16px', borderRadius: 4, fontSize: 12, cursor: busy ? 'wait' : 'pointer' }}>{busy ? 'Opening…' : 'Add or manage cards'}</button>}>
      {error && <p role="alert" style={{ color: D.terra }}>{error}</p>}
      {loading ? <p role="status" style={{ color: D.ink2 }}>Loading saved cards…</p>
        : !error && cards.length === 0 ? <p>No saved cards yet. Cards you use at checkout can be saved here.</p>
          : cards.map((card, index) => (
            <div key={card.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, padding: '14px 0', borderTop: index === 0 ? 'none' : `1px solid ${D.line}` }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{card.brand ? `${card.brand[0].toUpperCase()}${card.brand.slice(1)}` : 'Card'} · •••• {card.last4}</div>
                <div style={{ fontSize: 12, color: D.ink2, marginTop: 4 }}>Expires {String(card.exp_month || '').padStart(2, '0')}/{card.exp_year || '—'}</div>
              </div>
              {card.is_default && <Badge tone="good">Default</Badge>}
            </div>
          ))}
    </Card>
  );
}

function paymentMethodError(error) {
  if (error.message === 'stripe_not_configured') return 'Saved payment methods are unavailable because Stripe is not configured. Contact Unite for help.';
  if (error.message === 'customer_sign_in_required') return 'Please sign in again to view your saved payment methods.';
  return 'Saved payment methods could not be loaded. Please try again or contact Unite.';
}

function Card({ title, action, children }) {
  return (
    <div style={{ background: D.card, borderRadius: 14, border: `1px solid ${D.line}`, padding: 28 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
        <div style={{ fontFamily: D.display, fontSize: 24, letterSpacing: -0.4 }}>{title}</div>
        {action}
      </div>
      {children}
    </div>
  );
}

function Cell({ label, children }) {
  return (
    <div>
      <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3 }}>{label.toUpperCase()}</div>
      <div style={{ fontSize: 14, color: D.ink, marginTop: 6 }}>{children}</div>
    </div>
  );
}

function Input({ label, value, onChange }) {
  return (
    <input
      aria-label={label}
      maxLength={120}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      style={{ width: '100%', padding: '8px 12px', background: D.paper, border: `1px solid ${D.line}`, borderRadius: 8, fontSize: 14, color: D.ink, outline: 'none', fontFamily: D.sans }}
    />
  );
}
