import {CustomerTools} from './CustomerTools.jsx';
import { Link } from 'react-router-dom';
import '../../styles/workspace.css';
import '../../styles/customer-account-review.css';
import { accountContacts } from '../../lib/customerAccountPresentation.js';
import { useState } from 'react';
import { D } from '../../tokens.js';
import { AdminShell } from '../../components/layout/AdminShell.jsx';
import { db } from '../../lib/db.js';
import { fmt } from '../../lib/format.js';
import { useViewport } from '../../lib/viewport.js';
import { auth } from '../../lib/auth.js';
import { PAYMENT_METHODS, METHOD_LABEL, TERMS_METHODS, approvedMethodsFor } from '../../lib/paymentMethods.js';
import { NOTIFY_EVENTS } from '../../lib/notifications.js';
import { updateAccountPaymentMethod, updateContractPrice, updateNotificationRecipient, updateOrganizationPolicy } from '../../lib/serverAccountAdmin.js';

const TIER_COLOR = { A: '#3b8760', B: D.plum, C: D.terra };
const TIERS = ['A', 'B', 'C'];
const TERMS = ['ach', 'net15', 'net30', 'net60', 'card', 'mspv', 'wire'];
const SEGMENTS = ['asc', 'pharmacy', 'gov', 'distributors', 'ems', 'hospital'];


export function AdminCustomers() {
  const { isMobile } = useViewport();
  const profiles = db.useTable('profiles');
  const orgs = db.useTable('organizations', { orderBy: 'total_spend', dir: 'desc' }).filter(org=>!org.workspace_internal);
  const reps = db.useTable('reps');
  const repNames = [...new Set([...reps.filter(rep => !['inactive','disabled','terminated'].includes(rep.status)).map(rep => rep.name), ...orgs.map(org => org.account_rep)].filter(Boolean))].sort();
  const [search, setSearch] = useState('');
  const visibleOrgs = orgs.filter(o=>`${o.name||''} ${o.account_rep||''} ${accountContacts(profiles,o.id).map(p=>`${p.name} ${p.email}`).join(' ')}`.toLowerCase().includes(search.toLowerCase()));
  const [activeId, setActiveId] = useState(orgs[0]?.id);
  const active = db.useRow('organizations', activeId);
  const recentOrders = db.useTable('orders', { where: { customer_id: activeId }, orderBy: 'placed_at', dir: 'desc' }).slice(0, 6);
  const teammates = accountContacts(profiles, activeId);
  const addresses = db.useTable('addresses', { where: { org_id: activeId } });
  const [notice, setNotice] = useState('');

  async function patchOrg(p) {
    if (!active) return;
    setNotice('Saving…');
    try {
      await updateOrganizationPolicy(active.id, p);
      setNotice('Saved');
    } catch (error) {
      setNotice(`Not saved: ${error.message}`);
    }
  }

  return (
    <AdminShell active="customers">
      <CustomerTools/>
      <header className="uco-header">
        <div style={{ fontSize: 12, fontWeight: 600, color: D.ink2, marginBottom: 12 }}>Sales</div>
        <Link to="/admin/launch?tab=customers" style={{float:'right',color:D.plum}}>Review customer activation →</Link>
        <h1>Customer accounts <span>{orgs.length}</span></h1><p>Review access, contacts and commercial terms. Changes save immediately.</p>
      </header>
      <div className="uco-layout">
        <aside className="uco-rail">
          <label style={{display:'grid',gap:8,padding:16,fontSize:14}}>Find a customer<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Company, contact, email or rep" style={{padding:12,fontSize:16,border:`1px solid ${D.line}`,borderRadius:5}}/></label>
          {!visibleOrgs.length && <p style={{padding:16}}>No matching customers.</p>}
          {visibleOrgs.map((o) => (
            <button key={o.id} onClick={() => setActiveId(o.id)} style={{ width: '100%', textAlign: 'left', padding: '14px 16px', borderTop: `1px solid ${D.line}`, background: activeId === o.id ? 'rgba(29,92,77,.06)' : 'transparent', cursor: 'pointer', fontFamily: D.sans, color: D.ink, display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{o.name}</div>
                <div className="uco-contact-preview">{accountContacts(profiles,o.id).map(p=>p.name).join(', ') || o.contact_email || 'No contact recorded'}</div><div style={{ fontSize: 12, color: D.ink2 }}>{(o.segment || '').toUpperCase()} · {o.account_rep}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontFamily: D.display, fontSize: 16, color: D.plum }}>{fmt.short(o.total_spend)}</div>
                <div style={{ fontFamily: D.mono, fontSize: 9, letterSpacing: 1, color: TIER_COLOR[o.tier] || D.ink3 }}>TIER {o.tier}</div>
              </div>
            </button>
          ))}
        </aside>

        <section className="uco-detail">
          {!active && <div style={{ color: D.ink3 }}>Select an organization.</div>}
          {active && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ flex: '1 1 320px' }}>
                  <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>{(active.segment || '').toUpperCase()} · TIER {active.tier}</div>
                  <h2>{active.name}</h2><p className="uco-status">{(active.approval_status || 'manual_review').replaceAll('_',' ')} · {(active.terms || '').toUpperCase()}</p>
                  {notice && <div style={{ marginTop: 6, fontSize: 12, color: notice.startsWith('Not saved') ? D.terra : D.ink3 }}>{notice}</div>}
                </div>
              </div>

              <section className="uco-contacts" aria-label="Customer contacts"><h3>People on this account</h3>{teammates.length ? teammates.map(p=><div key={p.id}><strong>{p.name}</strong><span>{p.email}</span><small>{p.title}</small></div>) : <p>No customer contact is recorded.</p>}</section>
              <div className="uco-policy-grid">
                <EditField label="Approval">
                  <select value={active.approval_status || 'manual_review'} onChange={(e) => patchOrg({ approval_status: e.target.value })} style={inputStyle}>
                    <option value="manual_review">Manual review</option>
                    <option value="approved">Approved</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </EditField>
                <EditField label="Account rep">
                  <select aria-label="Account rep" value={active.account_rep || ''} onChange={(e) => patchOrg({ account_rep: e.target.value })} style={inputStyle}>
                    <option value="">Unassigned</option>{repNames.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </EditField>
                <EditField label="Segment">
                  <select value={active.segment || ''} onChange={(e) => patchOrg({ segment: e.target.value })} style={inputStyle}>
                    {SEGMENTS.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}
                  </select>
                </EditField>
                <EditField label="Tier">
                  <select value={active.tier || 'B'} onChange={(e) => patchOrg({ tier: e.target.value })} style={inputStyle}>
                    {TIERS.map((t) => <option key={t} value={t}>Tier {t}</option>)}
                  </select>
                </EditField>
                <EditField label="Terms">
                  <select value={active.terms || ''} onChange={(e) => patchOrg({ terms: e.target.value })} style={inputStyle}>
                    {TERMS.map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}
                  </select>
                </EditField>
                <EditField label="Credit limit">
                  <input
                    type="number"
                    value={active.credit_limit || 0}
                    onChange={(e) => patchOrg({ credit_limit: Number(e.target.value) || 0 })}
                    style={inputStyle}
                  />
                </EditField>
                <EditField label="Lifetime spend">
                  <div style={{ ...inputStyle, border: 'none', paddingLeft: 0 }}>{fmt.money(active.total_spend || 0)}</div>
                </EditField>
                <EditField label="Status">
                  <select value={active.status || 'active'} onChange={(e) => patchOrg({ status: e.target.value })} style={inputStyle}>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </EditField>
                <div style={{ display: 'flex', alignItems: 'end' }}>
                  <button
                    onClick={() => {
                      if (window.confirm(`Disable customer ${active.name}? Existing sessions will be revoked.`)) patchOrg({ status: 'disabled' });
                    }}
                    style={{ background: 'transparent', color: D.terra, border: `1px solid ${D.terra}`, padding: '8px 14px', borderRadius: 4, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', width: '100%' }}
                  >
                    Disable customer
                  </button>
                </div>
              </div>
              <div style={{ marginTop: 24, display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4,1fr)', gap: 12 }}>
                {[
                  [fmt.money(active.total_spend), 'Lifetime spend'],
                  [String(recentOrders.length), 'Recent orders'],
                  [String(teammates.length), 'Users'],
                  [String(addresses.length), 'Addresses'],
                ].map(([b, s]) => (
                  <div key={s} style={{ padding: 16, background: D.paper, borderRadius: 10, border: `1px solid ${D.line}` }}>
                    <div style={{ fontFamily: D.display, fontSize: 22, color: D.ink, letterSpacing: -0.4 }}>{b}</div>
                    <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3, marginTop: 4 }}>{s.toUpperCase()}</div>
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 24, fontSize: 12, fontWeight: 600, color: D.ink3 }}>Recent orders</div>
              <div className="um-scroll-x">
              <table style={{ width: '100%', minWidth: 480, borderCollapse: 'collapse', fontSize: 13, marginTop: 8 }}>
                <thead>
                  <tr style={{ background: D.paperAlt, fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3 }}>
                    {['ORDER', 'DATE', 'TOTAL', 'STATUS'].map((h) => <th key={h} style={{ padding: '10px 12px', textAlign: 'left' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((o) => (
                    <tr key={o.id} style={{ borderTop: `1px solid ${D.line}` }}>
                      <td style={{ padding: '10px 12px', fontFamily: D.mono, color: D.plum }}>{o.id}</td>
                      <td style={{ padding: '10px 12px', color: D.ink2 }}>{fmt.date(o.placed_at)}</td>
                      <td style={{ padding: '10px 12px', fontFamily: D.mono }}>{fmt.money(o.total)}</td>
                      <td style={{ padding: '10px 12px', color: D.ink2 }}>{o.status?.replace('_', ' ').toUpperCase()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>

              <details className="ws-details"><summary>Customer pricing</summary><ContractPricingPanel key={active.id} org={active} /></details>
              <details className="ws-details"><summary>Payment methods</summary><PaymentMethodsPanel org={active} /></details>
              <details className="ws-details"><summary>Email recipients</summary><NotificationsPanel org={active} /></details>
            </>
          )}
        </section>
      </div>
    </AdminShell>
  );
}

// PRD-26 §5/§12 Phase 1 — per-customer contract pricing editor.
function ContractPricingPanel({ org }) {
  const allRows = db.useTable('customer_contract_prices', { where: { org_id: org.id }, orderBy: 'product_sku' });
  const rows = allRows.filter((row) => !row.status || row.status === 'active');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('');
  const [minQty, setMinQty] = useState('1');
  const [notice, setNotice] = useState('');

  const actor = auth.use();

  async function add() {
    const s = sku.trim().toUpperCase();
    if (!s || !price) return;
    setNotice('Saving contract price…');
    try {
      await updateContractPrice(org.id, s, 'set', { unit_price: Number(price), min_qty: Number(minQty) || 1 });
      setSku(''); setPrice(''); setMinQty('1'); setNotice('Contract price saved');
    } catch (error) {
      setNotice(error.minimum_price ? `Not saved: 35% margin floor requires at least ${fmt.money(error.minimum_price)}` : `Not saved: ${error.message}`);
    }
  }

  return (
    <>
      <div style={{ marginTop: 28, fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3 }}>CONTRACT PRICING · {org.name.toUpperCase()}</div>
      <div style={{ fontSize: 12, color: D.ink2, marginTop: 4 }}>Per-SKU negotiated prices for this account. Highest precedence — beats volume breaks and tier. Shown to this customer everywhere.</div>
      <div className="um-scroll-x" style={{ marginTop: 10 }}>
        <table style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: D.paperAlt, fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.ink3 }}>
              {['SKU', 'PRODUCT', 'MIN QTY', 'CONTRACT PRICE', 'LIST', ''].map((h) => <th key={h} style={{ padding: '10px 12px', textAlign: 'left' }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} style={{ padding: '12px', color: D.ink3 }}>No contract prices yet — add one below.</td></tr>}
            {rows.map((r) => {
              const prod = db.get('products', r.product_sku);
              return (
                <tr key={r.id} style={{ borderTop: `1px solid ${D.line}` }}>
                  <td style={{ padding: '10px 12px', fontFamily: D.mono, color: D.plum }}>{r.product_sku}</td>
                  <td style={{ padding: '10px 12px', color: D.ink2 }}>{prod?.name || '—'}</td>
                  <td style={{ padding: '10px 12px', fontFamily: D.mono }}>{r.min_qty || 1}+</td>
                  <td style={{ padding: '10px 12px', fontFamily: D.mono, fontWeight: 600 }}>{fmt.money(r.unit_price)}</td>
                  <td style={{ padding: '10px 12px', color: D.ink3 }}>{prod ? fmt.money(prod.price) : '—'}</td>
                  <td style={{ padding: '10px 12px' }}>
                    <button onClick={() => updateContractPrice(org.id, r.product_sku, 'suspend', { min_qty: r.min_qty || 1 }).catch((error) => setNotice(`Not removed: ${error.message}`))} style={{ background: 'transparent', color: D.terra, border: 'none', cursor: 'pointer', fontSize: 12 }}>remove</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {notice && <div style={{ marginTop: 8, fontSize: 12, color: notice.startsWith('Not') ? D.terra : D.ink3 }}>{notice}</div>}
      <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <label style={{ flex: '1 1 160px' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: D.ink3, marginBottom: 4 }}>SKU</div>
          <input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. UM-0001" style={inputStyle} />
        </label>
        <label style={{ flex: '0 1 110px' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: D.ink3, marginBottom: 4 }}>Min qty</div>
          <input type="number" min="1" value={minQty} onChange={(e) => setMinQty(e.target.value)} style={inputStyle} />
        </label>
        <label style={{ flex: '0 1 130px' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: D.ink3, marginBottom: 4 }}>Unit price</div>
          <input type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" style={inputStyle} />
        </label>
        <button onClick={add} disabled={!sku || !price} style={{ background: D.plum, color: D.paper, border: 'none', padding: '9px 16px', borderRadius: 8, fontSize: 12, fontFamily: D.mono, letterSpacing: 0.6, cursor: sku && price ? 'pointer' : 'default', opacity: sku && price ? 1 : 0.5 }}>ADD CONTRACT PRICE</button>
      </div>
      {actor?.role === 'admin' && actor.email?.toLowerCase() === 'damon@unitemedical.net' && <ContractReview org={org} />}
    </>
  );
}

// PRD-26 §6 — per-account pre-approved payment methods allowlist.
function PaymentMethodsPanel({ org }) {
  const rows = db.useTable('account_payment_methods', { where: { org_id: org.id } });
  const active = approvedMethodsFor(org);
  const configured = rows.length > 0;
  const [notice, setNotice] = useState('');
  async function mutate(method, action, limit = null) {
    setNotice('Saving payment policy…');
    try {
      await updateAccountPaymentMethod(org.id, method, action, limit);
      setNotice('Payment policy saved');
    } catch (error) {
      setNotice(`Not saved: ${error.message}`);
    }
  }
  return (
    <>
      <div style={{ marginTop: 28, fontSize: 12, fontWeight: 600, color: D.ink3 }}>Pre-approved payment methods</div>
      <div style={{ fontSize: 12, color: D.ink2, marginTop: 4 }}>
        Only these rails appear at checkout — anything else is server-rejected. {configured ? '' : 'No explicit list yet (showing derived defaults from terms).'}
      </div>
      {notice && <div style={{ fontSize: 12, color: notice.startsWith('Not saved') ? D.terra : D.ink3, marginTop: 4 }}>{notice}</div>}
      <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {PAYMENT_METHODS.map((m) => {
          const row = rows.find((r) => r.method === m);
          const on = row ? row.status === 'active' : active.some((a) => a.method === m && configured);
          return (
            <button key={m} onClick={() => mutate(m, on && row ? 'suspend' : 'enable', TERMS_METHODS.has(m) ? (org.credit_limit || 0) : null)}
              style={{ padding: '8px 14px', borderRadius: 4, border: `1.5px solid ${on ? D.plum : D.line}`, background: on ? 'rgba(29,92,77,.06)' : D.paper, color: on ? D.plum : D.ink2, cursor: 'pointer', fontSize: 12, fontFamily: D.sans }}>
              {on ? '✓ ' : ''}{METHOD_LABEL[m]}
              {on && TERMS_METHODS.has(m) && row?.credit_limit != null ? ` · ${fmt.money(row.credit_limit, { cents: false })}` : ''}
            </button>
          );
        })}
      </div>
      {rows.filter((r) => TERMS_METHODS.has(r.method) && r.status === 'active').map((r) => (
        <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 12, color: D.ink2 }}>
          {METHOD_LABEL[r.method]} credit limit
          <input type="number" defaultValue={r.credit_limit || 0} onBlur={(e) => mutate(r.method, 'set_limit', Number(e.target.value) || 0)} style={inputStyle} />
        </label>
      ))}
    </>
  );
}

// PRD-26 §8 — multi-recipient order notifications.
function NotificationsPanel({ org }) {
  const rows = db.useTable('account_notification_recipients', { where: { org_id: org.id } });
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  async function mutate(targetEmail, action, events) {
    setNotice('Saving recipients…');
    try {
      await updateNotificationRecipient(org.id, targetEmail, action, events);
      setNotice('Recipients saved');
      return true;
    } catch (error) {
      setNotice(`Not saved: ${error.message}`);
      return false;
    }
  }
  async function add() {
    if (!email.includes('@')) return;
    if (await mutate(email, 'upsert', NOTIFY_EVENTS)) setEmail('');
  }
  return (
    <>
      <div style={{ marginTop: 28, fontSize: 12, fontWeight: 600, color: D.ink3 }}>Notification recipients (cc)</div>
      <div style={{ fontSize: 12, color: D.ink2, marginTop: 4 }}>Order/ship/deliver/invoice/backorder emails fan out to every subscribed recipient.</div>
      {notice && <div style={{ fontSize: 12, color: notice.startsWith('Not saved') ? D.terra : D.ink3, marginTop: 4 }}>{notice}</div>}
      <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
        {rows.length === 0 && <div style={{ fontSize: 12, color: D.ink3 }}>No recipients — the buyer on the order gets the default.</div>}
        {rows.map((r) => (
          <div key={r.id} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '10px 12px', border: `1px solid ${D.line}`, borderRadius: 10, background: D.paper }}>
            <div style={{ fontSize: 13, fontWeight: 600, minWidth: 200 }}>{r.email}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, flex: 1 }}>
              {NOTIFY_EVENTS.map((ev) => {
                const on = (r.events || NOTIFY_EVENTS).includes(ev);
                return (
                  <button key={ev} onClick={() => mutate(r.email, 'upsert', on ? (r.events || NOTIFY_EVENTS).filter((x) => x !== ev) : [...(r.events || NOTIFY_EVENTS), ev])}
                    style={{ padding: '4px 8px', borderRadius: 6, border: `1px solid ${on ? D.plum : D.line}`, background: on ? 'rgba(29,92,77,.06)' : 'transparent', color: on ? D.plum : D.ink3, cursor: 'pointer', fontSize: 10, fontFamily: D.mono }}>{ev}</button>
                );
              })}
            </div>
            <button onClick={() => mutate(r.email, 'remove', r.events)} style={{ background: 'transparent', color: D.terra, border: 'none', cursor: 'pointer', fontSize: 12 }}>remove</button>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="add recipient email" style={{ ...inputStyle, flex: '0 1 280px' }} />
        <button onClick={add} disabled={!email.includes('@')} style={{ background: D.plum, color: D.paper, border: 'none', padding: '9px 16px', borderRadius: 8, fontSize: 12, fontFamily: D.mono, letterSpacing: 0.6, cursor: email.includes('@') ? 'pointer' : 'default', opacity: email.includes('@') ? 1 : 0.5 }}>ADD</button>
      </div>
    </>
  );
}

function EditField({ label, children }) {
  return (
    <label style={{ display: 'block' }}>
      <div style={{ fontFamily: D.mono, fontSize: 9, letterSpacing: 1, color: D.ink3, marginBottom: 4 }}>{label.toUpperCase()}</div>
      {children}
    </label>
  );
}

const inputStyle = { width: '100%', padding: '8px 10px', background: D.paperAlt, border: `1px solid ${D.line}`, borderRadius: 6, fontSize: 12, color: D.ink, outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' };

function ContractReview({ org }) {
  const [customer, setCustomer] = useState('');
  const [items, setItems] = useState('');
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  function reset() { setView(null); setMessage(''); }
  async function review(apply = false) {
    const lines = items.trim().split(/\n/).map(line => {
      const [sku, qty, ...extra] = line.trim().split(/[\s,]+/);
      return { sku: sku.toUpperCase(), qty: extra.length ? 0 : Number(qty || 1) };
    });
    const send = async action => {
      const response = await fetch('/api/admin/contract-prices', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, organization_id: org.id, customer_id: customer.trim(), lines, check: view?.check }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not verify the prices.');
      return data;
    };
    setBusy(true);
    reset();
    let count = 0;
    try {
      if (apply) {
        const saved = await send('import');
        count = saved.saved.length;
        db.applyRemoteSnapshot({ customer_contract_prices: saved.saved });
      }
      const result = await send('preview');
      setView(result);
      if (count) setMessage(count + ' prices saved. Approval unchanged.');
    } catch (err) {
      setMessage((apply ? 'Recheck saved prices before retrying. ' : '') + err.message);
    } finally { setBusy(false); }
  }
  return <div style={{marginTop:24, borderTop:'1px solid '+D.line, paddingTop:16, fontSize:13}}>
    <strong>Checkout price preview</strong>
    <p>Compare this account with its existing schedules. Enter one SKU and quantity per line. No order or approval is created.</p>
    <label>Imported customer number<input style={inputStyle} disabled={busy} value={customer} onChange={e=>{reset(); setCustomer(e.target.value);}} /></label>
    <label>SKUs and quantities<textarea style={{...inputStyle, display:'block', minHeight:88}} disabled={busy} value={items} onChange={e=>{reset(); setItems(e.target.value);}} /></label>
    <button className="ws-button" type="button" disabled={busy || !customer.trim() || !items.trim()} onClick={()=>review()}>Preview checkout prices</button>
    <p role="status">{busy ? 'Checking prices…' : message}</p>
    {view && <>
      <div className="um-scroll-x"><table style={{width:'100%',textAlign:'left',lineHeight:1.8}}>
        <thead><tr>{['SKU','Qty','Current unit','Current line','Agreed unit','Source','Result'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{view.comparison.map(r=><tr key={r.sku}><td>{r.sku}</td><td>{r.qty}</td><td>{fmt.money(r.unit_price)}</td><td>{fmt.money(r.ext_price)}</td><td>{r.agreed==null?'—':fmt.money(r.agreed)}</td><td>{r.source}</td><td>{r.issue || (r.matched?'Contract verified':'Not attached')}</td></tr>)}</tbody>
      </table></div>
      <p><b>Current merchandise subtotal {fmt.money(view.subtotal)}</b>{view.check && ' · After import '+fmt.money(view.proposed)}</p>
      <p>{view.approval.replaceAll('_',' ')} · {view.addresses} saved addresses · Payment methods {view.methods.join(', ') || 'none'}</p>
      <p>Excludes shipping, tax and card fees. {view.packingReview && 'Packing review required for a new shipping estimate.'}</p>
      {view.check && <button type="button" className="ws-button" disabled={busy} onClick={()=>review(true)}>Attach {view.count} agreed prices to {org.name}</button>}
    </>}
  </div>;
}
