import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { D } from '../tokens.js';
import { useSEO } from '../lib/seo.js';

const blank = { contact_name: '', contact_phone: '', carrier_name: '', bol_number: '', pickup_date: '', note: '' };

export function CustomerPickup() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [pickup, setPickup] = useState(null);
  const [status, setStatus] = useState('loading');
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  useSEO({ title: 'Schedule your pickup · Unite Medical', description: 'Send your carrier details for a Unite Medical order.', noindex: true });

  useEffect(() => {
    let active = true;
    fetch(`/api/pickup/review?po_id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`)
      .then(async (response) => {
        if (!active) return;
        if (!response.ok) { setStatus('not_found'); return; }
        const body = await response.json();
        setPickup(body.pickup);
        if (body.pickup.schedule) setForm({ ...blank, ...Object.fromEntries(Object.entries(body.pickup.schedule).filter(([key]) => key in blank).map(([key, value]) => [key, value || ''])) });
        setStatus('ready');
      })
      .catch(() => active && setStatus('not_found'));
    return () => { active = false; };
  }, [id, token]);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/pickup/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ po_id: id, token, action: 'schedule', ...form }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'We couldn’t save your pickup details. Try again.');
      setPickup(body.pickup);
      setMessage({ ok: true, text: body.duplicate ? 'We already have these details.' : 'Thank you. We’ve passed these details on so your order is released to your driver.' });
    } catch (error) {
      setMessage({ ok: false, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  if (status === 'loading') return <Shell><p>Loading…</p></Shell>;
  if (status === 'not_found') return <Shell><h1 style={title}>Link not found</h1><p>This pickup link is invalid or has expired. Reply to our email or contact <a href="mailto:support@unitemedical.net">support@unitemedical.net</a>.</p></Shell>;
  const a = pickup.pickup_address;
  const pickedUp = pickup.status === 'picked_up';
  return (
    <Shell>
      <div style={{ fontFamily: D.mono, fontSize: 11, letterSpacing: 1, color: D.ink3 }}>UNITE MEDICAL · CUSTOMER PICKUP</div>
      <h1 style={title}>Order {pickup.order_number}</h1>
      {pickup.customer_po_number && <p style={{ margin: 0, color: D.ink2 }}>Your PO {pickup.customer_po_number}</p>}

      <section style={{ ...card, marginTop: 24, border: `2px solid ${D.plum}` }}>
        <h2 style={h2}>Pickup address</h2>
        {a ? <address style={{ fontStyle: 'normal', lineHeight: 1.6 }}>{[a.address1, a.address2, [a.city, [a.province, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).map((line) => <div key={line}>{line}</div>)}</address> : <p style={{ margin: 0 }}>We’ll email you the pickup address shortly.</p>}
        {pickup.pickup_hours && <p style={{ margin: '8px 0 0' }}><strong>Pickup hours:</strong> {pickup.pickup_hours}</p>}
{pickup.site && <dl style={{ margin: '10px 0 0', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: 14 }}>
          {pickup.site.site_contact_name && <><dt style={label}>ON-SITE CONTACT</dt><dd style={{ margin: 0 }}>{[pickup.site.site_contact_name, pickup.site.site_phone].filter(Boolean).join(', ')}</dd></>}
          {pickup.site.loading_dock && <><dt style={label}>LOADING DOCK</dt><dd style={{ margin: 0 }}>{pickup.site.loading_dock === 'yes' ? 'Yes' : 'No'}</dd></>}
          {pickup.site.appointment_required && <><dt style={label}>APPOINTMENT</dt><dd style={{ margin: 0 }}>{pickup.site.appointment_required === 'yes' ? 'Required — call ahead' : 'Not required'}</dd></>}
          {pickup.site.liftgate && <><dt style={label}>LIFTGATE</dt><dd style={{ margin: 0 }}>{pickup.site.liftgate === 'yes' ? 'Needed' : 'Not needed'}</dd></>}
          {pickup.site.trailer_type && <><dt style={label}>EQUIPMENT</dt><dd style={{ margin: 0 }}>{pickup.site.trailer_type}</dd></>}
          {pickup.site.instructions && <><dt style={label}>INSTRUCTIONS</dt><dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{pickup.site.instructions}</dd></>}
        </dl>}
        <p style={{ margin: '12px 0 0', color: D.ink2, fontSize: 13 }}>Your carrier collects the order here. Tell the driver to reference your PO{pickup.customer_po_number ? ` ${pickup.customer_po_number}` : ''} and the BOL number below.</p>
      </section>

      <section style={{ ...card, marginTop: 16 }}>
        <h2 style={h2}>Items</h2>
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{pickup.items.map((item, index) => <li key={`${item.sku}-${index}`}>{item.qty} × {item.name}</li>)}</ul>
      </section>

      {pickedUp ? (
        <section style={{ ...card, marginTop: 16 }}>
          <h2 style={h2}>Picked up</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{pickup.picked_up.map((p) => <li key={p.tracking_number}>{p.carrier_label} · BOL/PRO {p.tracking_number}{p.ship_date ? ` · ${p.ship_date}` : ''}</li>)}</ul>
        </section>
      ) : (
        <form onSubmit={submit} style={{ ...card, marginTop: 16 }}>
          <h2 style={h2}>{pickup.schedule ? 'Your pickup details' : 'Send your pickup details'}</h2>
          <p style={{ margin: '0 0 14px', color: D.ink2, fontSize: 13 }}>We release the order only to the carrier and BOL or PRO number you give us. You can update them here if your booking changes.</p>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
            <label><span style={label}>YOUR NAME</span><input required value={form.contact_name} onChange={(e) => set({ contact_name: e.target.value })} style={input} /></label>
            <label><span style={label}>PHONE (OPTIONAL)</span><input value={form.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} style={input} /></label>
            <label><span style={label}>CARRIER</span><input required value={form.carrier_name} onChange={(e) => set({ carrier_name: e.target.value })} placeholder="e.g. Estes, XPO, your own truck" style={input} /></label>
            <label><span style={label}>BOL / PRO NUMBER</span><input required value={form.bol_number} onChange={(e) => set({ bol_number: e.target.value })} style={{ ...input, fontFamily: D.mono }} /></label>
            <label><span style={label}>PICKUP DATE</span><input required type="date" value={form.pickup_date} onChange={(e) => set({ pickup_date: e.target.value })} style={input} /></label>
          </div>
          <label style={{ display: 'block', marginTop: 12 }}><span style={label}>NOTE (OPTIONAL)</span><textarea rows={2} value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder="Pickup window, driver name, liftgate…" style={{ ...input, resize: 'vertical' }} /></label>
          {message && <div role={message.ok ? 'status' : 'alert'} style={{ marginTop: 10, color: message.ok ? D.plum : '#a43127', fontSize: 13 }}>{message.text}</div>}
          <button type="submit" disabled={busy} style={{ ...primary, marginTop: 14 }}>{busy ? 'Saving…' : pickup.schedule ? 'Update pickup' : 'Send pickup details'}</button>
        </form>
      )}

      <div style={{ marginTop: 24, fontSize: 12, color: D.ink3 }}>Questions? Reply to our email or contact <a href="mailto:support@unitemedical.net">support@unitemedical.net</a>.</div>
      <Link to="/" style={{ display: 'inline-block', marginTop: 20, color: D.plum }}>unitemedical.net</Link>
    </Shell>
  );
}

function Shell({ children }) {
  return <main style={{ minHeight: '100vh', background: D.paper, color: D.ink, fontFamily: D.sans, padding: '48px 22px' }}><div style={{ maxWidth: 760, margin: '0 auto' }}>{children}</div></main>;
}

const title = { fontFamily: D.display, fontSize: 'clamp(32px,5vw,48px)', fontWeight: 400, margin: '7px 0' };
const h2 = { fontSize: 18, margin: '0 0 8px' };
const card = { padding: 20, border: `1px solid ${D.line}`, borderRadius: 10, background: D.card };
const label = { display: 'block', fontFamily: D.mono, fontSize: 9, letterSpacing: 1, color: D.ink3, marginBottom: 5 };
const input = { width: '100%', boxSizing: 'border-box', padding: '11px 12px', border: `1px solid ${D.line}`, borderRadius: 7, background: D.paper, color: D.ink, fontFamily: D.sans };
const primary = { background: D.plum, color: D.paper, border: 'none', borderRadius: 4, padding: '11px 16px', cursor: 'pointer', fontWeight: 600 };
