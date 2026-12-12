import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { D } from '../tokens.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { verifyVendorReviewToken } from '../lib/vendorPoTokens.js';
import { useSEO } from '../lib/seo.js';

function localView(po) {
  return {
    id: po.id,
    vendor_name: po.vendor_name,
    status: po.status,
    revision: po.revision || 1,
    expected_delivery: po.expected_delivery || null,
    doc_number: po.doc_number || null,
    reference: po.source==='manual_composer'?po.reference||null:null,
    payment_terms: po.source==='manual_composer'?po.payment_terms||null:null,
    supplier_notes: po.source==='manual_composer'?po.notes||null:null,
    ship_to: po.source==='manual_composer'?po.ship_to||null:null,
    line_items: (po.line_items || []).map((line) => ({
      supplier_sku: po.source==='manual_composer'?line.supplier_sku||null:null, sku: line.sku, name: line.name || line.sku,
      qty: Number(line.qty || 0), cost: Number(line.cost || 0),
    })),
    total_cost: Number(po.total_cost || 0),
    currency: po.currency || po.settlement_currency || 'USD',
    vendor_response: po.vendor_response || 'pending',
    vendor_response_note: po.vendor_response_note || null,
    vendor_responded_at: po.vendor_responded_at || null,
    sent_at: po.sent_at || null,
  };
}

export function VendorPurchaseOrderReview() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [po, setPo] = useState(null);
  const [status, setStatus] = useState('loading');
  const [responder, setResponder] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useSEO({ title: `Review purchase order ${id || ''}`, description: 'Secure supplier purchase-order review.', noindex: true });

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(`/api/vendor/purchase-orders/review?po_id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`);
        if (response.ok) {
          const body = await response.json();
          if (active) { setPo(body.purchase_order); setStatus('ready'); }
          return;
        }
        if (!import.meta.env.DEV) {
          if (active) setStatus('not_found');
          return;
        }
      } catch {
        if (!import.meta.env.DEV) {
          if (active) setStatus('not_found');
          return;
        }
      }
      const local = db.get('purchase_orders', id);
      if (local && ((local.vendor_review_token && local.vendor_review_token === token) || await verifyVendorReviewToken(local, token))) {
        if (active) { setPo(localView(local)); setStatus('ready'); }
      } else if (active) setStatus('not_found');
    }
    load();
    return () => { active = false; };
  }, [id, token]);

  async function respond(action) {
    if (!responder.trim()) { setError('Enter your name before responding.'); return; }
    if (action !== 'acknowledge' && !note.trim()) { setError('Add a note describing the requested change or fulfillment issue.'); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/vendor/purchase-orders/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ po_id: id, token, action, responder: responder.trim(), note: note.trim() }),
      });
      if (response.ok) {
        const body = await response.json();
        setPo(body.purchase_order);
        return;
      }
      if (!import.meta.env.DEV && response.status === 409) {
        const latest = await fetch(`/api/vendor/purchase-orders/review?po_id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`);
        if (latest.ok) setPo((await latest.json()).purchase_order);
        setError('A final supplier response was already recorded. The authoritative response is shown.');
        return;
      }
      throw new Error('server_response_failed');
    } catch {
      if (!import.meta.env.DEV) {
        setError('The server did not record this response. Reload to see the authoritative purchase-order state.');
        return;
      }
      const current = db.get('purchase_orders', id);
      const authorized = current && ((current.vendor_review_token && current.vendor_review_token === token) || await verifyVendorReviewToken(current, token));
      const responseMap = { acknowledge: 'acknowledged', request_changes: 'changes_requested', cannot_fulfill: 'cannot_fulfill' };
      const response = responseMap[action];
      if (authorized && response && (!current.vendor_response || current.vendor_response === 'pending')) {
        const respondedAt = new Date().toISOString();
        const updated = db.update('purchase_orders', current.id, {
          vendor_response: response,
          vendor_response_note: note.trim() || null,
          vendor_responded_by: responder.trim(),
          vendor_responded_at: respondedAt,
          vendor_acknowledged_at: response === 'acknowledged' ? respondedAt : null,
        });
        setPo(localView(updated));
      } else if (authorized && current.vendor_response === response) {
        setPo(localView(current));
      } else {
        setError(authorized ? 'A final response has already been recorded.' : 'This secure link is invalid or expired. Ask Unite for a new link.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (status === 'loading') return <Shell><div style={{ color: D.ink2 }}>Loading secure purchase order…</div></Shell>;
  if (status === 'not_found' || !po) return <Shell><h1 style={title}>Purchase order link not found</h1><p style={{ color: D.ink2 }}>The link is invalid or has been revoked. Contact <a href="mailto:suppliers@unitemedical.net">suppliers@unitemedical.net</a>.</p></Shell>;

  const responded = po.vendor_response && po.vendor_response !== 'pending';
  const dropShip = po.po_type === 'drop_ship' || Boolean(po.tracking_requested);
  return (
    <Shell>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap', alignItems: 'start' }}>
        <div>
          <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1.2, color: D.plum }}>SUPPLIER PURCHASE ORDER · REV {po.revision}</div>
          <h1 style={title}>{po.doc_number||po.id}</h1>
          <div style={{ color: D.ink2 }}>{po.vendor_name}{po.expected_delivery ? ` · requested delivery ${fmt.date(po.expected_delivery, { year: true })}` : ''}</div>
        </div>
        <div style={{ padding: '7px 11px', border: `1px solid ${D.line}`, borderRadius: 6, fontFamily: D.mono, fontSize: 10 }}>{String(po.vendor_response || po.status).replaceAll('_', ' ').toUpperCase()}</div>
      </div>

      {dropShip && <DropShipPanel po={po} id={id} token={token} onSaved={setPo} />}

      {po.ship_to&&<section aria-label="Receiving address and PO terms" style={{marginTop:24,padding:18,border:`1px solid ${D.line}`,borderRadius:8}}><h2 style={{fontSize:16}}>{po.customer_pickup ? 'Final destination (the customer’s carrier delivers it)' : 'Deliver to'}</h2>{[po.ship_to.recipient,po.ship_to.company,po.ship_to.address1,po.ship_to.address2,[po.ship_to.city,po.ship_to.province,po.ship_to.zip].filter(Boolean).join(' '),po.ship_to.country].filter(Boolean).map((value,index)=><div key={index}>{value}</div>)}{po.reference&&<p>Supplier reference: {po.reference}</p>}{po.payment_terms&&<p>Payment terms: {po.payment_terms}</p>}{po.supplier_notes&&<p style={{whiteSpace:'pre-wrap'}}>Notes: {po.supplier_notes}</p>}</section>}
      <div style={{ marginTop: 28, border: `1px solid ${D.line}`, borderRadius: 10, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: D.paperAlt, fontFamily: D.mono, fontSize: 10, color: D.ink3 }}>{['SKU', 'PRODUCT', 'QTY', 'UNIT COST', 'EXTENDED'].map((heading) => <th key={heading} style={{ padding: 11, textAlign: 'left' }}>{heading}</th>)}</tr></thead>
          <tbody>{po.line_items.map((line, index) => <tr key={`${line.sku}-${index}`} style={{ borderTop: `1px solid ${D.line}` }}><td style={{ padding: 11, fontFamily: D.mono }}>{line.sku}</td><td style={{ padding: 11 }}>{line.name}{line.supplier_sku&&<small style={{display:'block',marginTop:4}}>Supplier SKU: {line.supplier_sku}</small>}</td><td style={{ padding: 11 }}>{line.qty}</td><td style={{ padding: 11 }}>{fmt.money(line.cost)}</td><td style={{ padding: 11 }}>{fmt.money(line.qty * line.cost)}</td></tr>)}</tbody>
          <tfoot>{Number(po.supplier_freight) > 0 && <tr style={{ borderTop: `1px solid ${D.line}` }}><td colSpan={4} style={{ padding: 11 }}>Freight</td><td style={{ padding: 11 }}>{fmt.money(po.supplier_freight)}</td></tr>}<tr style={{ borderTop: `2px solid ${D.ink}` }}><td colSpan={4} style={{ padding: 12, fontWeight: 600 }}>Total</td><td style={{ padding: 12, fontFamily: D.display, fontSize: 20 }}>{fmt.money(po.total_cost)}</td></tr></tfoot>
        </table>
      </div>

      {dropShip && responded ? null : responded ? (
        <div style={{ marginTop: 24, padding: 18, borderRadius: 10, background: D.paperAlt }}>
          Response recorded: <strong>{String(po.vendor_response).replaceAll('_', ' ')}</strong>{po.vendor_response_note ? ` · ${po.vendor_response_note}` : ''}
        </div>
      ) : (
        <div style={{ marginTop: 24, padding: 20, border: `1px solid ${D.line}`, borderRadius: 10, background: D.card }}>
          <label style={{ display: 'block' }}><span style={label}>YOUR NAME</span><input value={responder} onChange={(event) => setResponder(event.target.value)} style={input} /></label>
          <label style={{ display: 'block', marginTop: 12 }}><span style={label}>NOTE FOR UNITE</span><textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Required for changes or inability to fulfill" style={{ ...input, resize: 'vertical' }} /></label>
          {error && <div style={{ marginTop: 10, color: '#a43127', fontSize: 13 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', marginTop: 14 }}>
            <button disabled={busy} onClick={() => respond('acknowledge')} style={primary}>Acknowledge PO</button>
            <button disabled={busy} onClick={() => respond('request_changes')} style={secondary}>Request changes</button>
            <button disabled={busy} onClick={() => respond('cannot_fulfill')} style={{ ...secondary, color: '#a43127' }}>Cannot fulfill</button>
          </div>
        </div>
      )}

      <div style={{ marginTop: 24, fontSize: 12, color: D.ink3 }}>This page contains supplier-facing PO terms only. Reply questions to <a href="mailto:suppliers@unitemedical.net">suppliers@unitemedical.net</a>.</div>
      <Link to="/" style={{ display: 'inline-block', marginTop: 20, color: D.plum }}>unitemedical.net</Link>
    </Shell>
  );
}

const CARRIERS = [['ups', 'UPS'], ['fedex', 'FedEx'], ['usps', 'USPS'], ['dhl', 'DHL'], ['freight', 'Freight / LTL'], ['other', 'Other carrier']];

function DropShipPanel({ po, id, token, onSaved }) {
  const pickup = Boolean(po.customer_pickup);
  const scheduled = pickup ? po.pickup_schedule : null;
  const [form, setForm] = useState({ responder: '', carrier: pickup ? 'freight' : 'ups', carrier_name: '', tracking_number: '', kind: pickup ? 'freight' : 'package', ship_date: new Date().toISOString().slice(0, 10) });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const custom = ['freight', 'other'].includes(form.carrier);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/vendor/purchase-orders/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ po_id: id, token, action: 'submit_tracking', ...(scheduled ? { responder: form.responder, ship_date: form.ship_date, pickup_version: scheduled.scheduled_at } : form) }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || (pickup ? 'We couldn’t save those pickup details. Try again.' : 'We couldn’t save that tracking number. Try again.'));
      onSaved(body.purchase_order);
      set(pickup ? { tracking_number: '' } : { tracking_number: '', kind: 'master' });
      setMessage({ ok: true, text: body.duplicate ? 'We already have that number.' : pickup ? 'Thank you. Pickup confirmed.' : 'Thank you. Tracking saved.' });
    } catch (error) {
      setMessage({ ok: false, text: error.message });
    } finally {
      setBusy(false);
    }
  }
  const slipUrl = `/api/vendor/purchase-orders/review?po_id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}&document=packing_slip`;
  return (
    <section aria-label={po.destination === 'warehouse' ? 'Tracking' : 'Blind drop-ship instructions and tracking'} style={{ marginTop: 24, display: 'grid', gap: 16 }}>
      {po.destination === 'warehouse' ? (
        <div style={{ padding: 18, border: `2px solid ${D.plum}`, borderRadius: 10, background: D.card }}>
          <h2 style={{ fontSize: 18, margin: '0 0 8px' }}>Ship to our warehouse</h2>
          <p style={{ margin: 0, lineHeight: 1.6 }}>Ship to the Unite Medical warehouse address below and put the PO number on the packing list.</p>
        </div>
      ) : pickup ? <div style={{ padding: 18, border: `2px solid ${D.plum}`, borderRadius: 10, background: D.card }}>
        <h2 style={{ fontSize: 18, margin: '0 0 8px' }}>Customer pickup — do not ship</h2>
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
          <li>The customer’s carrier will collect this order from you.</li>
          <li>Release it only to the carrier and BOL/PRO number below.</li>
          <li>Pack it with only the Unite Medical packing slip.</li>
          <li>Do not include your invoice, pricing, or company paperwork with the goods.</li>
        </ul>
        {scheduled ? (
          <dl style={{ margin: '14px 0 0', display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px' }}>
            <dt style={label}>CARRIER</dt><dd style={{ margin: 0 }}>{scheduled.carrier_name}</dd>
            <dt style={label}>BOL / PRO</dt><dd style={{ margin: 0, fontFamily: D.mono }}>{scheduled.bol_number}</dd>
            <dt style={label}>PICKUP DATE</dt><dd style={{ margin: 0 }}>{scheduled.pickup_date}</dd>
            {(scheduled.contact_name || scheduled.contact_phone) && <><dt style={label}>CUSTOMER CONTACT</dt><dd style={{ margin: 0 }}>{[scheduled.contact_name, scheduled.contact_phone].filter(Boolean).join(', ')}</dd></>}
            {scheduled.note && <><dt style={label}>NOTE</dt><dd style={{ margin: 0 }}>{scheduled.note}</dd></>}
          </dl>
        ) : <p style={{ margin: '14px 0 0', color: D.ink2 }}>The customer is booking the truck. We’ll email you their carrier, pickup date and BOL/PRO number as soon as they send them.</p>}
        {(po.pickup_address || po.pickup_site) && <div style={{ marginTop: 14, fontSize: 14 }}>
          <div style={label}>PICKUP DETAILS WE GAVE THE CUSTOMER</div>
          {po.pickup_address && <div>{[po.pickup_address.address1, po.pickup_address.address2, [po.pickup_address.city, po.pickup_address.province, po.pickup_address.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</div>}
          {po.pickup_hours && <div>Hours: {po.pickup_hours}</div>}
          {po.pickup_site?.site_contact_name && <div>On-site contact: {[po.pickup_site.site_contact_name, po.pickup_site.site_phone, po.pickup_site.site_email].filter(Boolean).join(', ')}</div>}
          {po.pickup_site?.loading_dock && <div>Loading dock: {po.pickup_site.loading_dock === 'yes' ? 'Yes' : 'No'} · Appointment: {po.pickup_site.appointment_required === 'yes' ? 'Required' : 'Not required'} · Liftgate: {po.pickup_site.liftgate === 'yes' ? 'Needed' : 'Not needed'}</div>}
          {po.pickup_site?.trailer_type && <div>Equipment: {po.pickup_site.trailer_type}</div>}
          {po.pickup_site?.instructions && <div style={{ whiteSpace: 'pre-wrap' }}>Instructions: {po.pickup_site.instructions}</div>}
          <div style={{ color: D.ink2, fontSize: 12, marginTop: 4 }}>If any of this is wrong, reply to our email so we can correct it before the truck arrives.</div>
        </div>}
        <a href={slipUrl} style={{ ...primary, display: 'inline-block', marginTop: 14, textDecoration: 'none' }}>Download packing slip (PDF)</a>
      </div> : <div style={{ padding: 18, border: `2px solid ${D.plum}`, borderRadius: 10, background: D.card }}>
        <h2 style={{ fontSize: 18, margin: '0 0 8px' }}>Blind drop-ship order</h2>
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
          <li>Ship directly to the address below.</li>
          <li>Put only the Unite Medical packing slip in the box.</li>
          <li>Do not include your invoice, pricing, or company paperwork.</li>
        </ul>
        <a href={slipUrl} style={{ ...primary, display: 'inline-block', marginTop: 14, textDecoration: 'none' }}>Download packing slip (PDF)</a>
      </div>}
      <form onSubmit={submit} style={{ padding: 20, border: `1px solid ${D.line}`, borderRadius: 10, background: D.card }}>
        <h2 style={{ fontSize: 18, margin: '0 0 4px' }}>{scheduled ? 'Confirm the pickup' : pickup ? 'Carrier already collected it?' : 'Enter tracking'}</h2>
        <p style={{ margin: '0 0 14px', color: D.ink2, fontSize: 13 }}>{scheduled ? 'Once the customer’s carrier collects the order, enter your name and the pickup date.' : pickup ? 'If the customer’s carrier collected the order before we sent you their details, enter the carrier, the BOL or PRO number and the pickup date.' : 'Add each tracking number as it’s available, including the master tracking or PRO number for multi-box or freight shipments. Come back to this link to add more.'}</p>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
          <label><span style={label}>YOUR NAME</span><input required value={form.responder} onChange={(e) => set({ responder: e.target.value })} style={input} /></label>
          {!scheduled && <><label><span style={label}>CARRIER</span><select value={form.carrier} onChange={(e) => set({ carrier: e.target.value })} style={input}>{CARRIERS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
          {custom && <label><span style={label}>CARRIER NAME</span><input required value={form.carrier_name} onChange={(e) => set({ carrier_name: e.target.value })} style={input} /></label>}
          <label><span style={label}>{pickup ? 'BOL / PRO NUMBER' : 'TRACKING / PRO NUMBER'}</span><input required={!scheduled} value={form.tracking_number} onChange={(e) => set({ tracking_number: e.target.value })} style={{ ...input, fontFamily: D.mono }} /></label>
          <label><span style={label}>TYPE</span><select value={form.kind} onChange={(e) => set({ kind: e.target.value })} style={input}><option value="package">Package tracking</option><option value="master">Master tracking</option><option value="freight">Freight PRO / BOL</option></select></label></>}
          <label><span style={label}>{pickup ? 'PICKUP DATE' : 'SHIP DATE'}</span><input type="date" value={form.ship_date} onChange={(e) => set({ ship_date: e.target.value })} style={input} /></label>
        </div>
        {message && <div role={message.ok ? 'status' : 'alert'} style={{ marginTop: 10, color: message.ok ? D.plum : '#a43127', fontSize: 13 }}>{message.text}</div>}
        <button type="submit" disabled={busy} style={{ ...primary, marginTop: 14 }}>{busy ? 'Saving…' : scheduled ? 'Confirm picked up' : pickup ? 'Save pickup' : 'Save tracking'}</button>
        {po.shipments?.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <span style={label}>{pickup ? 'PICKUP RECEIVED' : 'TRACKING RECEIVED'}</span>
            <ul style={{ margin: 0, paddingLeft: 18 }}>{po.shipments.map((s) => <li key={s.tracking_number} style={{ fontFamily: D.mono, fontSize: 13 }}>{s.carrier_label} · {s.tracking_number}{s.kind !== 'package' ? ` (${s.kind})` : ''}</li>)}</ul>
          </div>
        )}
      </form>
    </section>
  );
}

function Shell({ children }) {
  return <main style={{ minHeight: '100vh', background: D.paper, color: D.ink, fontFamily: D.sans, padding: '48px 22px' }}><div style={{ maxWidth: 900, margin: '0 auto' }}>{children}</div></main>;
}

const title = { fontFamily: D.display, fontSize: 'clamp(36px,6vw,58px)', fontWeight: 400, margin: '7px 0' };
const label = { display: 'block', fontFamily: D.mono, fontSize: 9, letterSpacing: 1, color: D.ink3, marginBottom: 5 };
const input = { width: '100%', boxSizing: 'border-box', padding: '11px 12px', border: `1px solid ${D.line}`, borderRadius: 7, background: D.paper, color: D.ink, fontFamily: D.sans };
const primary = { background: D.plum, color: D.paper, border: 'none', borderRadius: 4, padding: '11px 16px', cursor: 'pointer', fontWeight: 600 };
const secondary = { background: 'transparent', color: D.ink, border: `1px solid ${D.line}`, borderRadius: 4, padding: '11px 16px', cursor: 'pointer', fontWeight: 600 };
