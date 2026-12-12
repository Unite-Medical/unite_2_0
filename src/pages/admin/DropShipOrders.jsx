import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AdminShell } from '../../components/layout/AdminShell.jsx';
import { Badge } from '../../components/ui/badge.jsx';
import { Button, ButtonLink } from '../../components/ui/button.jsx';
import { Card } from '../../components/ui/card.jsx';
import { EmptyState } from '../../components/ui/empty-state.jsx';
import { fmt } from '../../lib/format.js';
import { useSEO } from '../../lib/seo.js';
import { cn } from '../../lib/cn.js';
import '../../styles/ui.css';

const API = '/api/admin/drop-ship';
const when = (at) => (at ? new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const field = 'mt-1 block min-h-10 w-full rounded-lg border border-line bg-card px-3 text-sm text-ink focus:border-brand focus:outline-none';
const STAGES = [['setup', 'Needs setup'], ['approval', 'Waiting for approval'], ['tracking', 'Waiting on tracking'], ['shipped', 'Shipped']];
const STAGE_LABEL = { setup: 'Needs setup', approval: 'Waiting for approval', sending: 'Sending', tracking: 'Waiting on tracking', shipped: 'Shipped' };

async function call(body) {
  const res = await fetch(API, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const error = new Error(json.error || 'That didn’t work. Try again.'); error.issues = json.issues || []; throw error; }
  return json;
}

export function DropShipOrders() {
  const { orderId } = useParams();
  return orderId ? <DropShipDetail orderId={orderId} /> : <DropShipList />;
}

function DropShipList() {
  useSEO({ title: 'Drop-ship orders · Unite', noindex: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('approval');
  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch(API, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error);
      setData(json);
    } catch { setError('We couldn’t load drop-ship orders.'); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);
  const rows = data?.rows || [];
  const byStage = (stage) => rows.filter((r) => (stage === 'tracking' ? ['tracking', 'sending'].includes(r.stage) : r.stage === stage));
  const list = byStage(tab);
  return (
    <AdminShell active="drop-ship">
      <main id="main" className="ui-root mx-auto w-full max-w-[1100px] px-4 py-6 font-sans text-sm text-ink md:px-8">
        <header className="mb-5">
          <h1 className="m-0 font-display text-2xl font-semibold md:text-[28px]">Drop-ship orders</h1>
          <p className="m-0 mt-1 text-ink-2">Orders the supplier ships straight to the customer. Darren never receives these.</p>
        </header>
        {error && <p role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-warn-soft bg-[#f8ede4] px-4 py-3 text-warn">{error}<Button size="sm" onClick={load}>Try again</Button></p>}
        <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-line">
          {STAGES.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn('-mb-px min-h-11 border-b-2 px-3 font-medium', tab === id ? 'border-brand text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
              {label} <span className="ml-1 text-ink-3">{byStage(id).length}</span>
            </button>
          ))}
        </div>
        {!data && !error && <p className="text-ink-2">Loading…</p>}
        {data && !list.length && <Card><EmptyState title="Nothing here" description="Check “Drop-ship from a supplier” when creating an order to start one." /></Card>}
        <div className="grid gap-3">
          {list.map((r) => (
            <Link key={r.order_id} to={`/staff/drop-ship/${encodeURIComponent(r.order_id)}`} className="block no-underline">
              <Card className="p-4 hover:border-brand">
                <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2"><span className="font-display text-base font-semibold text-ink">{r.number}</span><Badge tone={r.stage === 'shipped' ? 'good' : r.delivery_error ? 'warn' : 'neutral'} dot>{r.delivery_error ? 'Needs attention' : STAGE_LABEL[r.stage]}</Badge>{r.shortage && <Badge tone="neutral">{r.shortage.destination === 'warehouse' ? 'Split · missing stock to warehouse' : 'Split · missing stock to customer'}</Badge>}</div>
                    <div className="mt-1 font-medium text-ink">{r.customer_name}</div>
                    <div className="mt-1 text-ink-2">{r.vendor_name ? `Supplier: ${r.vendor_name}` : 'No supplier yet'}{r.po_number ? ` · PO ${r.po_number}` : ''}{r.approved_by_name ? ` · approved by ${r.approved_by_name}` : ''}</div>
                    {r.tracking.length > 0 && <div className="mt-1 font-mono text-xs text-ink-2">{r.tracking.join(', ')}</div>}
                  </div>
                  <div className="text-right"><div className="font-display text-lg font-semibold text-ink">{fmt.money(r.total)}</div>{r.total_cost != null && <div className="text-ink-2">Cost {fmt.money(r.total_cost)}</div>}</div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      </main>
    </AdminShell>
  );
}

// Each item's current supplier, cost and supplier SKU, from whichever supplier PO it is on.
function linesFrom(items, pos) {
  return items.map((item) => {
    const po = pos.find((p) => p.line_items?.some((l) => l.order_item_id === item.id));
    const line = po?.line_items?.find((l) => l.order_item_id === item.id) || {};
    return { order_item_id: item.id, vendor_id: po?.vendor_id || '', cost: line.cost ?? '', supplier_sku: line.supplier_sku || '', locked: Boolean(po && !['draft', 'cancelled'].includes(po.status)) };
  });
}
const PO_STATUS = { draft: 'Waiting for approval', approved: 'Sending', sent: 'Waiting on tracking', partial: 'Partly received', received: 'Received', shipped: 'Shipped', cancelled: 'Cancelled' };

function DropShipDetail({ orderId }) {
  useSEO({ title: 'Drop-ship order · Unite', noindex: true });
  const [params] = useSearchParams();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [issues, setIssues] = useState([]);
  const [notice, setNotice] = useState(params.get('new') ? 'Order submitted. Upload the customer’s PO, pick the supplier and enter the cost of goods, then save.' : '');
  const [busy, setBusy] = useState('');
  const [selectedPoId, setSelectedPoId] = useState('');
  const [slipEdit, setSlipEdit] = useState(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}?order_id=${encodeURIComponent(orderId)}`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'We couldn’t load this order.');
      setData(json);
      const po = json.purchase_order;
      const pos = json.purchase_orders?.length ? json.purchase_orders : po ? [po] : [];
      setForm({
        vendor_id: po?.vendor_id || '', lines: linesFrom(json.items, pos), ship_to: po?.ship_to || shipFromOrder(json.order),
        payment_terms: po?.payment_terms || '', vendor_notes: po?.vendor_notes || '', expected_ship_date: po?.expected_ship_date || '',
        freight_by_vendor: Object.fromEntries(pos.filter((p) => p.vendor_id).map((p) => [p.vendor_id, p.supplier_freight ? String(p.supplier_freight) : ''])),
      });
      setSlipEdit(null);
      setIssues(json.issues || []);
    } catch (e) { setError(e.message); }
  }, [orderId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  async function run(name, body, done) {
    setBusy(name); setError(''); setNotice('');
    try {
      const current = (data?.purchase_orders || []).find((p) => p.id === selectedPoId) || data?.purchase_order;
      const json = await call({ order_id: orderId, po_id: current?.id, revision: current?.revision, ...body });
      if (json.issues) setIssues(json.issues);
      await load();
      if (done) setNotice(typeof done === 'function' ? done(json) : done);
    } catch (e) { setError(e.message); setIssues(e.issues || []); }
    finally { setBusy(''); }
  }

  if (error && !data) return <Frame><p role="alert" className="text-warn">{error}</p></Frame>;
  if (!data || !form) return <Frame><p className="text-ink-2">Loading…</p></Frame>;
  const { order, items, can_approve: canApprove } = data;
  const pos = data.purchase_orders || [];
  const po = pos.find((p) => p.id === selectedPoId) || data.purchase_order;
  const multi = Boolean(data.multi_supplier);
  // Lines not yet on an approved PO can still be assigned and costed, even when another supplier's PO has gone out.
  const editable = !po || ['draft', 'cancelled'].includes(po.status) || (multi && form.lines.some((l) => !l.locked));
  const poEditable = !po || ['draft', 'cancelled'].includes(po.status);
  const slipItems = po ? items.filter((item) => po.line_items?.some((line) => line.order_item_id === item.id)) : items;
  const selectedSlip = slipEdit?.poId === (po?.id || null) ? slipEdit.value : po?.packing_slip;
  const saveBody = () => ({
    action: 'save_draft', ...form, revisions: Object.fromEntries(pos.map((p) => [p.id, p.revision])),
    ...(slipEdit ? {packing_slip: slipEdit.value, packing_slip_po_id: slipEdit.poId} : {}),
    lines: form.lines.filter((l) => !l.locked).map((l) => ({ order_item_id: l.order_item_id, cost: l.cost, supplier_sku: l.supplier_sku, vendor_id: multi ? l.vendor_id || form.vendor_id : form.vendor_id })),
  });
  const shortage = data.shortage;
  const toWarehouse = shortage?.destination === 'warehouse';
  const enabled = order.fulfillment_mode === 'vendor_drop_ship' || Boolean(shortage);
  return (
    <Frame>
      <Link to="/staff/drop-ship" className="text-brand">← Drop-ship orders</Link>
      <header className="mb-4 mt-2 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="m-0 font-display text-2xl font-semibold">{order.number} · {order.customer_name}</h1>
          <p className="m-0 mt-1 text-ink-2">{fmt.money(order.total)}{order.po_number ? ` · Customer PO ${order.po_number}` : ''} · Order {order.approval?.status === 'pending' ? 'waiting for approval' : order.approval?.status || order.status}</p>
        </div>
        {po && <Badge tone={po.status === 'shipped' ? 'good' : po.delivery_error ? 'warn' : 'neutral'} dot>{po.delivery_error ? 'Needs attention' : { draft: 'Waiting for approval', approved: 'Sending', sent: 'Waiting on tracking', shipped: 'Shipped', cancelled: 'Cancelled' }[po.status]}</Badge>}
      </header>
      {notice && <p role="status" className="mb-4 rounded-lg border border-brand-soft bg-[#eaf2ee] px-4 py-3 text-brand">{notice}</p>}
      {error && <div role="alert" className="mb-4 rounded-lg border border-warn-soft bg-[#f8ede4] px-4 py-3 text-warn">{error}{issues.length > 0 && <ul className="m-0 mt-1 pl-5">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}</div>}

      {!enabled ? (
        <Card className="p-4">
          <p className="m-0">This order ships from the warehouse.</p>
          {data.eligibility?.ok ? <Button className="mt-3" variant="primary" disabled={!!busy} onClick={() => run('enable', { action: 'enable' })}>Switch to drop-ship from a supplier</Button> : <p className="m-0 mt-2 text-ink-2">{data.eligibility?.reason}</p>}
        </Card>
      ) : (
        <div className="grid gap-4">
          {shortage && <Card className="p-4"><p className="m-0">{shortage.all_from_supplier ? <><strong>Nothing was in stock.</strong> Everything is bought from suppliers ({shortage.items.map((i) => `${i.qty} × ${i.sku}`).join(', ')}) and shipped to the warehouse. Darren receives it, the stock is held for this order, then it ships to the customer from the warehouse.</> : <><strong>Split order.</strong> The warehouse ships the in-stock items. This PO buys only the missing stock ({shortage.items.map((i) => `${i.qty} × ${i.sku}`).join(', ')}) and the supplier ships it {toWarehouse ? 'to the warehouse. Darren receives it, then it ships to the customer from stock.' : 'straight to the customer.'}</>}</p></Card>}
          {pos.length > 1 && <SupplierPosCard pos={pos} selected={po} onSelect={setSelectedPoId} />}
          {po && !poEditable && <StatusCard po={po} orderId={orderId} canApprove={canApprove} carriers={data.carriers} busy={busy} run={run} />}
          {po?.status === 'draft' && <ApprovalCard po={po} order={order} canApprove={canApprove} issues={issues} busy={busy} run={run} setError={setError} />}
          <CustomerPoCard po={po} orderId={orderId} busy={busy} run={run} setError={setError} />
          <SupplierCard data={data} form={form} setForm={setForm} editable={editable} multi={multi} />
          <ItemsCard items={items} form={form} setForm={setForm} editable={editable} multi={multi} vendors={data.vendors} suggestions={data.suggestions} />
          <FreightCard data={data} form={form} setForm={setForm} editable={editable} multi={multi} />
          {toWarehouse ? <Section title="Ship to"><p className="m-0 text-ink-2">Unite Medical warehouse (receiving).</p></Section> : <ShipToCard form={form} setForm={setForm} editable={editable} order={order} />}
          {!toWarehouse && order.customer_pickup && <PickupCard po={po} busy={busy} run={run} />}
          {!toWarehouse && <PackingSlipCard po={po} slip={selectedSlip} onChange={(value) => setSlipEdit({poId: po?.id || null, value})} editable={poEditable} orderId={orderId} items={slipItems} order={order} />}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={!!busy} onClick={() => run('save', saveBody(), (json) => (json.purchase_orders?.length > 1 ? `Saved as ${json.purchase_orders.length} supplier POs, one per supplier. Damon and Ashley approve each one.` : 'Saved. Damon and Ashley can now approve it.'))}>{busy === 'save' ? 'Saving…' : po?.status === 'draft' ? 'Save changes' : 'Save and send for approval'}</Button>
              {(!po || po.status === 'cancelled') && !shortage && <Button disabled={!!busy} onClick={() => run('disable', { action: 'disable' }, 'Switched back to warehouse fulfillment.')}>Ship from the warehouse instead</Button>}
              {po?.status === 'draft' && <Button variant="ghost" className="text-warn" disabled={!!busy} onClick={() => run('cancel', { action: 'cancel' }, 'Drop-ship PO cancelled.')}>Cancel PO</Button>}
            </div>
          )}
          {po?.status === 'draft' && canApprove && <LinkExistingCard busy={busy} run={run} />}
        </div>
      )}
    </Frame>
  );
}

function Frame({ children }) {
  return <AdminShell active="drop-ship"><main id="main" className="ui-root mx-auto w-full max-w-[1100px] px-4 py-6 font-sans text-sm text-ink md:px-8">{children}</main></AdminShell>;
}
function Section({ title, children, aside }) {
  return <Card className="p-4"><div className="mb-3 flex items-center justify-between gap-2"><h2 className="m-0 font-display text-base font-semibold">{title}</h2>{aside}</div>{children}</Card>;
}
function shipFromOrder(order) {
  const a = order.shipping_address || {};
  return { recipient: a.recipient || a.name || [a.first_name, a.last_name].filter(Boolean).join(' '), company: a.company || '', address1: a.address1 || a.line1 || '', address2: a.address2 || a.line2 || '', city: a.city || '', province: a.province || a.state || '', zip: a.zip || a.postal_code || '', country: a.country || 'US', phone: a.phone || '' };
}

function ApprovalCard({ po, order, canApprove, issues, busy, run, setError }) {
  const [delivery, setDelivery] = useState('quickbooks');
  async function approve() {
    if (order.approval?.status === 'pending') {
      const res = await fetch('/api/admin/order-approvals', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order_id: order.id, action: 'approve', reason: `Approved with drop-ship supplier PO to ${po.vendor_name || 'supplier'}` }) });
      if (!res.ok) { const json = await res.json().catch(() => ({})); setError(json.error === 'damon_approval_authority_required' ? 'Orders over $10,000 need Damon’s approval.' : 'The customer order couldn’t be approved.'); return; }
    }
    run('approve', { action: 'approve', delivery }, (json) => json.delivered ? `Approved and sent to ${po.vendor_name}.${json.vendor_email === 'sent' ? ' The supplier has the tracking link.' : ' The tracking-link email didn’t send; use Resend tracking link.'}` : `Approved, but sending failed: ${json.delivery_error}`);
  }
  return (
    <Section title="Approval">
      <p className="m-0 text-ink-2">Damon or Ashley approves. The first approval sends the PO to the supplier and removes it from the other person’s queue.</p>
      {issues.length > 0 && <ul className="m-0 mt-2 pl-5 text-warn">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      {po.margin?.below_cost && <p className="m-0 mt-2 font-medium text-warn">At least one item sells below cost.</p>}
      {canApprove ? (
        <div className="mt-3 flex flex-col gap-2 md:flex-row md:items-end">
          <label className="text-ink-2">Send by
            <select className={field} value={delivery} onChange={(e) => setDelivery(e.target.value)}>
              <option value="quickbooks">QuickBooks PO, emailed from QuickBooks</option>
              <option value="email">Email from Unite only (no QuickBooks PO)</option>
            </select>
          </label>
          <Button variant="primary" disabled={!!busy || issues.length > 0} onClick={approve}>{busy === 'approve' ? 'Approving…' : order.approval?.status === 'pending' ? 'Approve order and send PO' : 'Approve and send PO'}</Button>
        </div>
      ) : <p className="m-0 mt-2">Waiting for Damon or Ashley.</p>}
    </Section>
  );
}

function StatusCard({ po, canApprove, carriers, busy, run }) {
  const [track, setTrack] = useState({ carrier: 'ups', carrier_name: '', tracking_number: '', kind: 'package' });
  return (
    <Section title="Status">
      <dl className="m-0 grid gap-x-6 gap-y-1 md:grid-cols-2">
        <div><dt className="inline text-ink-2">Approved: </dt><dd className="inline m-0">{po.approved_by_name || '—'} {when(po.approved_at)}</dd></div>
        <div><dt className="inline text-ink-2">PO number: </dt><dd className="inline m-0">{po.qbo?.doc_number || po.doc_number}{po.delivery === 'external_quickbooks' ? ' (sent from QuickBooks)' : po.delivery === 'quickbooks' ? ' (QuickBooks)' : ''}</dd></div>
        <div><dt className="inline text-ink-2">Supplier email: </dt><dd className="inline m-0">{po.vendor_email_status === 'sent' ? `tracking link sent ${when(po.vendor_emailed_at)}` : po.vendor_email_status === 'failed' ? 'failed to send' : 'not sent'}{po.tracking_reminder_at ? ` · reminded ${when(po.tracking_reminder_at)}` : ''}</dd></div>
        <div><dt className="inline text-ink-2">Cost: </dt><dd className="inline m-0">{po.total_cost == null ? '—' : fmt.money(po.total_cost)}{po.margin?.margin != null ? ` · margin ${fmt.money(po.margin.margin)} (${po.margin.margin_pct}%)` : ''}</dd></div>
      </dl>
      {po.delivery_error && <p className="m-0 mt-2 text-warn">{po.delivery_error}</p>}
      {(po.shipments || []).length > 0 && (
        <ul className="m-0 mt-3 list-none p-0">{po.shipments.map((s) => <li key={s.id} className="font-mono text-xs">{s.carrier_label} · {s.tracking_url ? <a href={s.tracking_url} target="_blank" rel="noreferrer" className="text-brand">{s.tracking_number}</a> : s.tracking_number}{s.kind !== 'package' ? ` (${s.kind})` : ''} · from {s.source === 'vendor' ? 'supplier' : 'staff'} {when(s.reported_at)}</li>)}</ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {po.status === 'approved' && canApprove && <Button variant="primary" disabled={!!busy} onClick={() => run('retry', { action: 'retry_delivery' }, 'Sent to the supplier.')}>Retry sending</Button>}
        {po.status === 'approved' && !po.qbo?.po_id && <Button variant="ghost" className="text-warn" disabled={!!busy} onClick={() => run('cancel', { action: 'cancel' }, 'Drop-ship PO cancelled.')}>Cancel PO</Button>}
        {['sent', 'shipped'].includes(po.status) && <Button disabled={!!busy} onClick={() => run('email', { action: 'email_vendor' }, 'Tracking link emailed to the supplier.')}>Resend tracking link</Button>}
      </div>
      {['sent', 'shipped'].includes(po.status) && (
        <form className="mt-4 grid gap-2 md:grid-cols-[150px_1fr_1fr_140px_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); run('track', { action: 'record_tracking', ...track }, (json) => json.duplicate ? 'That tracking number is already saved.' : `Tracking saved.${json.customer_notices ? ' The customer was notified.' : ''}`); }}>
          <label className="text-ink-2">Carrier<select className={field} value={track.carrier} onChange={(e) => setTrack({ ...track, carrier: e.target.value })}>{carriers.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          {['freight', 'other'].includes(track.carrier) ? <label className="text-ink-2">Carrier name<input className={field} value={track.carrier_name} onChange={(e) => setTrack({ ...track, carrier_name: e.target.value })} /></label> : <span className="hidden md:block" />}
          <label className="text-ink-2">Tracking number<input className={cn(field, 'font-mono')} value={track.tracking_number} onChange={(e) => setTrack({ ...track, tracking_number: e.target.value })} /></label>
          <label className="text-ink-2">Type<select className={field} value={track.kind} onChange={(e) => setTrack({ ...track, kind: e.target.value })}><option value="package">Package</option><option value="master">Master</option><option value="freight">Freight PRO / BOL</option></select></label>
          <Button type="submit" disabled={!!busy || !track.tracking_number}>Add tracking</Button>
        </form>
      )}
    </Section>
  );
}

function CustomerPoCard({ po, orderId, busy, run, setError }) {
  async function upload(file) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { setError('The file must be 3 MB or smaller.'); return; }
    const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = reject; r.readAsDataURL(file); });
    run('upload', { action: 'upload_customer_po', filename: file.name, content_type: file.type, data_base64: data }, 'Customer PO uploaded.');
  }
  const file = po?.customer_po_file;
  return (
    <Section title="Customer’s purchase order">
      {file ? <p className="m-0"><a className="font-medium text-brand" href={`${API}?order_id=${encodeURIComponent(orderId)}&po_id=${encodeURIComponent(po.id)}&document=customer_po`} target="_blank" rel="noreferrer">{file.filename}</a> <span className="text-ink-2">uploaded {when(file.uploaded_at)}</span></p> : <p className="m-0 text-ink-2">Upload the PO the customer sent (PDF, PNG or JPG, up to 3 MB). It stays internal and never goes to the supplier.</p>}
      {(!po || ['draft', 'cancelled'].includes(po.status)) && <label className="mt-2 inline-block"><span className="sr-only">Upload customer PO</span><input type="file" accept="application/pdf,image/png,image/jpeg" disabled={!!busy} onChange={(e) => upload(e.target.files?.[0])} /></label>}
    </Section>
  );
}

function SupplierCard({ data, form, setForm, editable, multi }) {
  const suggested = new Map(data.suggestions.map((s) => [s.vendor_id, s]));
  const vendors = [...data.vendors].sort((a, b) => (suggested.get(b.id)?.matched_skus || 0) - (suggested.get(a.id)?.matched_skus || 0));
  const chosen = data.vendors.find((v) => v.id === form.vendor_id);
  return (
    <Section title={multi ? 'Main supplier' : 'Supplier'}>
      {multi && <p className="m-0 mb-3 text-ink-2">Items use this supplier unless you pick a different one for an item below. Each supplier gets its own PO, approved separately.</p>}
      {data.suggestions.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">{data.suggestions.slice(0, 4).map((s) => (
          <button key={s.vendor_id} type="button" disabled={!editable} onClick={() => setForm({ ...form, vendor_id: s.vendor_id, payment_terms: form.payment_terms || data.vendors.find((v) => v.id === s.vendor_id)?.payment_terms || '' })} className={cn('rounded-lg border px-3 py-2 text-left', form.vendor_id === s.vendor_id ? 'border-brand bg-[#eaf2ee]' : 'border-line bg-card hover:border-brand')}>
            <div className="font-medium">{s.vendor_name}</div>
            <div className="text-xs text-ink-2">Supplied {s.matched_skus} of {s.total_skus} items{s.last_ordered_at ? ` · last PO ${new Date(s.last_ordered_at).toLocaleDateString()}` : ''}</div>
          </button>
        ))}</div>
      )}
      <label className="block text-ink-2">Supplier
        <select className={field} disabled={!editable} value={form.vendor_id} onChange={(e) => setForm({ ...form, vendor_id: e.target.value })}>
          <option value="">Choose a supplier…</option>
          {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{suggested.has(v.id) ? ` — supplied ${suggested.get(v.id).matched_skus} of these items` : ''}</option>)}
        </select>
      </label>
      {chosen && <p className="m-0 mt-1 text-xs text-ink-2">{chosen.email ? `PO and tracking link go to ${chosen.email}` : 'This supplier has no email on file. Add one on the vendor record.'}</p>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="text-ink-2">Payment terms<input className={field} disabled={!editable} value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} placeholder="e.g. Net 30" /></label>
        <label className="text-ink-2">Ship by<input type="date" className={field} disabled={!editable} value={form.expected_ship_date || ''} onChange={(e) => setForm({ ...form, expected_ship_date: e.target.value })} /></label>
      </div>
      <label className="mt-3 block text-ink-2">Notes for the supplier<textarea rows={2} className={cn(field, 'py-2')} disabled={!editable} value={form.vendor_notes} onChange={(e) => setForm({ ...form, vendor_notes: e.target.value })} placeholder="Blind-ship instructions are added automatically." /></label>
    </Section>
  );
}

function ItemsCard({ items, form, setForm, editable, multi, vendors, suggestions }) {
  const setLine = (id, patch) => setForm({ ...form, lines: form.lines.map((l) => (l.order_item_id === id ? { ...l, ...patch } : l)) });
  const totals = useMemo(() => {
    let sell = 0, cost = 0, known = true;
    for (const item of items) { const line = form.lines.find((l) => l.order_item_id === item.id); sell += item.qty * item.unit_price; if (line?.cost === '' || line?.cost == null) known = false; else cost += item.qty * Number(line.cost); }
    return { sell, cost: known ? cost : null };
  }, [items, form.lines]);
  return (
    <Section title="Items and cost of goods">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead><tr className="text-xs text-ink-3"><th className="py-2 pr-2">Item</th>{multi && <th className="py-2 pr-2">Supplier</th>}<th className="py-2 pr-2 text-right">Qty</th><th className="py-2 pr-2 text-right">Sell</th><th className="py-2 pr-2">Supplier SKU</th><th className="py-2 pr-2">Unit cost</th><th className="py-2 text-right">Margin</th></tr></thead>
          <tbody>{items.map((item) => {
            const line = form.lines.find((l) => l.order_item_id === item.id) || {};
            const vendorId = (multi && line.vendor_id) || form.vendor_id;
            const last = suggestions.find((s) => s.vendor_id === vendorId)?.last_costs?.[item.sku];
            const lineEditable = editable && !line.locked;
            const cost = line.cost === '' || line.cost == null ? null : Number(line.cost);
            const margin = cost == null ? null : item.qty * (item.unit_price - cost);
            return (
              <tr key={item.id} className="border-t border-line align-top">
                <td className="py-2 pr-2"><div className="font-medium">{item.name}</div><div className="font-mono text-xs text-ink-2">{item.sku}</div>{line.locked && <div className="text-xs text-ink-2">On an approved PO</div>}</td>
                {multi && <td className="py-2 pr-2"><select aria-label={`Supplier for ${item.sku}`} className={field} disabled={!lineEditable} value={line.vendor_id || ''} onChange={(e) => setLine(item.id, { vendor_id: e.target.value })}><option value="">Main supplier</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></td>}
                <td className="py-2 pr-2 text-right">{item.qty}</td>
                <td className="py-2 pr-2 text-right">{fmt.money(item.unit_price)}</td>
                <td className="py-2 pr-2"><input aria-label={`Supplier SKU for ${item.sku}`} className={field} disabled={!lineEditable} value={line.supplier_sku || ''} placeholder={last?.supplier_sku || ''} onChange={(e) => setLine(item.id, { supplier_sku: e.target.value })} /></td>
                <td className="py-2 pr-2"><input aria-label={`Unit cost for ${item.sku}`} required inputMode="decimal" className={field} disabled={!lineEditable} value={line.cost ?? ''} onChange={(e) => setLine(item.id, { cost: e.target.value })} placeholder="Required" />
                  {last?.cost != null && lineEditable && <button type="button" className="mt-1 text-xs text-brand" onClick={() => setLine(item.id, { cost: String(last.cost), supplier_sku: line.supplier_sku || last.supplier_sku || '' })}>Use last cost {fmt.money(last.cost)}</button>}</td>
                <td className={cn('py-2 text-right', margin != null && margin < 0 && 'font-semibold text-warn')}>{margin == null ? '—' : fmt.money(margin)}</td>
              </tr>
            );
          })}</tbody>
          <tfoot><tr className="border-t-2 border-ink font-semibold"><td className="py-2" colSpan={multi ? 3 : 2}>Total</td><td className="py-2 pr-2 text-right">{fmt.money(totals.sell)}</td><td /><td className="py-2 pr-2">{totals.cost == null ? '—' : fmt.money(totals.cost)}</td><td className="py-2 text-right">{totals.cost == null ? '—' : fmt.money(totals.sell - totals.cost)}</td></tr></tfoot>
        </table>
      </div>
    </Section>
  );
}

function SupplierPosCard({ pos, selected, onSelect }) {
  return (
    <Section title={`Supplier POs (${pos.length})`}>
      <p className="m-0 mb-2 text-ink-2">One PO per supplier. Each one is approved, sent, tracked and received on its own. Pick one to see or act on it.</p>
      <ul className="m-0 grid list-none gap-2 p-0">{pos.map((p) => (
        <li key={p.id}><button type="button" onClick={() => onSelect(p.id)} className={cn('w-full rounded-lg border px-3 py-2 text-left', selected?.id === p.id ? 'border-brand bg-[#eaf2ee]' : 'border-line bg-card hover:border-brand')}>
          <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{p.vendor_name || 'No supplier yet'} · {p.qbo?.doc_number || p.doc_number}</span><span>{p.delivery_error ? 'Needs attention' : PO_STATUS[p.status] || p.status}</span></div>
          <div className="text-xs text-ink-2">{(p.line_items || []).map((l) => `${l.qty} × ${l.sku}`).join(', ')}{p.total_cost != null ? ` · cost ${fmt.money(p.total_cost)}` : ''}{p.supplier_freight ? ` incl. ${fmt.money(p.supplier_freight)} freight` : ''}</div>
        </button></li>
      ))}</ul>
    </Section>
  );
}

// Freight the supplier charges us, per supplier. It counts in the cost of goods, not in what the customer pays.
function FreightCard({ data, form, setForm, editable, multi }) {
  const ids = [...new Set(form.lines.map((l) => (multi && l.vendor_id) || form.vendor_id).filter(Boolean))];
  if (!ids.length) return null;
  const locked = new Set(form.lines.filter((l) => l.locked).map((l) => (multi && l.vendor_id) || form.vendor_id));
  return (
    <Section title="Supplier freight">
      <p className="m-0 mb-2 text-ink-2">What each supplier charges us for shipping. It’s added to the PO and to cost of goods. Leave blank if there’s none.</p>
      <div className="grid gap-3 md:grid-cols-3">{ids.map((id) => (
        <label key={id} className="text-ink-2">{data.vendors.find((v) => v.id === id)?.name || 'Supplier'}
          <input inputMode="decimal" className={field} disabled={!editable || locked.has(id)} value={form.freight_by_vendor?.[id] ?? ''} placeholder="0.00" onChange={(e) => setForm({ ...form, freight_by_vendor: { ...form.freight_by_vendor, [id]: e.target.value } })} />
        </label>
      ))}</div>
    </Section>
  );
}

function ShipToCard({ form, setForm, editable, order }) {
  const a = form.ship_to || {};
  const set = (patch) => setForm({ ...form, ship_to: { ...a, ...patch } });
  const input = (key, label, cls = '') => <label className={cn('text-ink-2', cls)}>{label}<input className={field} disabled={!editable} value={a[key] || ''} onChange={(e) => set({ [key]: e.target.value })} /></label>;
  return (
    <Section title="Ship to" aside={editable && <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, ship_to: shipFromOrder(order) })}>Use order address</Button>}>
      <p className="m-0 mb-2 text-ink-2">{order?.customer_pickup ? <><strong>Customer arranges freight.</strong> The supplier doesn’t ship: the customer’s carrier collects it at the pickup address below and the customer sends us the BOL/PRO number. This is the final destination.</> : 'The supplier ships here. Change it to drop-ship to another location.'}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {input('recipient', 'Recipient')}{input('company', 'Company')}{input('address1', 'Address', 'md:col-span-2')}{input('address2', 'Address line 2', 'md:col-span-2')}
        {input('city', 'City')}{input('province', 'State')}{input('zip', 'ZIP')}{input('country', 'Country')}{input('phone', 'Phone')}
      </div>
    </Section>
  );
}

function PackingSlipCard({ po, slip: savedSlip, onChange, editable, orderId, items, order }) {
  const slip = savedSlip || defaultSlip(items, order);
  const set = (patch) => onChange({ ...slip, ...patch });
  const from = slip.from || {};
  const toggle = (key, label) => <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={slip[key] !== false} onChange={(e) => set({ [key]: e.target.checked })} />{label}</label>;
  return (
    <Section title="Packing slip for the supplier" aside={po && <ButtonLink size="sm" to={`${API}?order_id=${encodeURIComponent(orderId)}&po_id=${encodeURIComponent(po.id)}&document=packing_slip`} target="_blank" reloadDocument>Preview PDF</ButtonLink>}>
      <p className="m-0 mb-3 text-ink-2">The supplier downloads this from their tracking link. It never shows prices or the supplier’s name. Save to update the preview.</p>
      <div className="grid gap-2 md:grid-cols-3">
        {toggle('show_from', 'Show return address')}{toggle('show_recipient', 'Show recipient name')}{toggle('show_company', 'Show company')}
        {toggle('show_address', 'Show street address')}{toggle('show_order_number', 'Show our order number')}{toggle('show_customer_po', 'Show customer’s PO number')}{toggle('show_sku', 'Show SKUs')}
      </div>
      {slip.show_from !== false && (
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {[['name', 'From name'], ['address1', 'Address'], ['city', 'City'], ['province', 'State'], ['zip', 'ZIP'], ['phone', 'Phone']].map(([key, label]) => (
            <label key={key} className="text-ink-2">{label}<input className={field} disabled={!editable} value={from[key] || ''} onChange={(e) => set({ from: { ...from, [key]: e.target.value } })} /></label>
          ))}
        </div>
      )}
      <div className="mt-3 grid gap-2">
        {(slip.lines || []).map((line, index) => (
          <div key={line.order_item_id || index} className="grid gap-2 md:grid-cols-[1fr_100px]">
            <label className="text-ink-2">Description{line.sku ? ` (${line.sku})` : ''}<input className={field} disabled={!editable} value={line.description} onChange={(e) => set({ lines: slip.lines.map((l, i) => (i === index ? { ...l, description: e.target.value } : l)) })} /></label>
            <label className="text-ink-2">Qty<input className={field} disabled={!editable} inputMode="numeric" value={line.qty} onChange={(e) => set({ lines: slip.lines.map((l, i) => (i === index ? { ...l, qty: Number(e.target.value.replace(/\D/g, '')) || 0 } : l)) })} /></label>
          </div>
        ))}
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-[200px_1fr]">
        <label className="text-ink-2">Title<input className={field} disabled={!editable} value={slip.title || ''} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="text-ink-2">Note at the bottom<input className={field} disabled={!editable} value={slip.note || ''} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>
    </Section>
  );
}

function defaultSlip(items, order) {
  return { show_from: true, from: { name: 'Unite Medical', address1: '1487 Trae Lane', city: 'Lithia Springs', province: 'GA', zip: '30122', phone: '' }, show_recipient: true, show_company: true, show_address: true, show_customer_po: Boolean(order.po_number), show_order_number: true, show_sku: true, title: 'Packing slip', note: 'Thank you for your order.', lines: items.map((i) => ({ order_item_id: i.id, sku: i.sku, description: i.name, qty: i.qty })) };
}

function LinkExistingCard({ busy, run }) {
  const [number, setNumber] = useState('');
  return (
    <Section title="Already sent this PO from QuickBooks?">
      <p className="m-0 text-ink-2">Enter the QuickBooks PO number to link it. Nothing new is created in QuickBooks. The supplier gets the blind-ship instructions and tracking link by email.</p>
      <form className="mt-2 flex flex-col gap-2 md:flex-row md:items-end" onSubmit={(e) => { e.preventDefault(); run('link', { action: 'link_external', qbo_doc_number: number }, (json) => `Linked to QuickBooks PO ${number}.${json.vendor_email === 'sent' ? ' The supplier has the tracking link.' : ''}`); }}>
        <label className="text-ink-2">QuickBooks PO number<input className={field} value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        <Button type="submit" disabled={!!busy || !number.trim()}>Link and email tracking link</Button>
      </form>
    </Section>
  );
}

const PICKUP_REQUEST = { sent: 'pickup link emailed', failed: 'email failed', needs_pickup_address: 'waiting on the pickup address', no_customer_email: 'no customer email on file' };

// Customer-arranged freight: where the truck goes (street address only; the customer never sees the supplier's name),
// the customer's pickup link, and their carrier, date and BOL/PRO.
function PickupCard({ po, busy, run }) {
  const [address, setAddress] = useState(() => ({ address1: '', address2: '', city: '', province: '', zip: '', country: 'US', ...(po?.pickup_address || {}) }));
  const [hours, setHours] = useState(po?.pickup_hours || '');
  const [sched, setSched] = useState({ carrier_name: '', bol_number: '', pickup_date: '', contact_name: '', contact_phone: '', note: '' });
  const savedDock = JSON.stringify([po?.vendor_id, po?.pickup_address || null, po?.pickup_hours || '']);
  // Reload the dock fields when the saved PO changes (e.g. a new supplier), without touching the schedule form.
  useEffect(() => {
    setAddress({ address1: '', address2: '', city: '', province: '', zip: '', country: 'US', ...(po?.pickup_address || {}) });
    setHours(po?.pickup_hours || '');
  }, [savedDock]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!po) return <Section title="Customer pickup"><p className="m-0 text-ink-2">Save the purchase order first, then enter the pickup address.</p></Section>;
  const locked = ['cancelled', 'shipped'].includes(po.status);
  const s = po.pickup_schedule;
  const input = (key, label, cls = '') => <label className={cn('text-ink-2', cls)}>{label}<input className={field} disabled={locked} value={address[key] || ''} onChange={(e) => setAddress({ ...address, [key]: e.target.value })} /></label>;
  const sinput = (key, label, type = 'text') => <label className="text-ink-2">{label}<input type={type} className={field} value={sched[key]} onChange={(e) => setSched({ ...sched, [key]: e.target.value })} /></label>;
  return (
    <Section title="Customer pickup">
      {po.status !== 'cancelled' && !po.pickup_address?.address1 && <p className="m-0 mb-2 text-warn">Enter the pickup address. The customer can’t be sent their pickup link without it.</p>}
      {po.pickup_site && <p className="m-0 mb-2">From the order: {[[po.pickup_site.site_first_name, po.pickup_site.site_last_name].filter(Boolean).join(' '), po.pickup_site.site_phone].filter(Boolean).join(', ')}{po.pickup_site.trailer_type ? ` · ${po.pickup_site.trailer_type}` : ''}{po.pickup_site.loading_dock ? ` · dock ${po.pickup_site.loading_dock}` : ''}{po.pickup_site.appointment_required === 'yes' ? ' · appointment required' : ''}{po.pickup_site.liftgate === 'yes' ? ' · liftgate' : ''}{po.pickup_site.instructions ? ` · ${po.pickup_site.instructions}` : ''}</p>}
      <p className="m-0 mb-2 text-ink-2">Where the customer’s carrier collects it, usually the supplier’s dock. The customer sees only this street address and the hours, never the supplier’s name.</p>
      <div className="grid gap-3 md:grid-cols-2">
        {input('address1', 'Pickup address', 'md:col-span-2')}{input('address2', 'Address line 2', 'md:col-span-2')}
        {input('city', 'City')}{input('province', 'State')}{input('zip', 'ZIP')}{input('country', 'Country')}
        <label className="text-ink-2 md:col-span-2">Pickup hours<input className={field} disabled={locked} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="e.g. Mon–Fri 8am–3pm, call ahead" /></label>
      </div>
      {!locked && <Button className="mt-3" disabled={!!busy} onClick={() => run('pickup', { action: 'save_pickup', pickup_address: address, pickup_hours: hours }, (json) => `Pickup address saved.${json.customer_pickup_request === 'sent' ? ' The customer was emailed the pickup link.' : ''}`)}>Save pickup address</Button>}
      {po.status === 'sent' && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="m-0">Customer link: {PICKUP_REQUEST[po.customer_pickup_request_status] || 'not sent'}{po.customer_pickup_emailed_at ? ` ${when(po.customer_pickup_emailed_at)}` : ''}{po.customer_pickup_reminder_at ? ` · reminded ${when(po.customer_pickup_reminder_at)}` : ''}</p>
          <Button className="mt-2" disabled={!!busy} onClick={() => run('pickup_email', { action: 'email_customer_pickup' }, 'Pickup link emailed to the customer.')}>{po.customer_pickup_emailed_at ? 'Resend pickup link to the customer' : 'Email the customer for pickup details'}</Button>
        </div>
      )}
      {s && (
        <dl className="m-0 mt-4 grid gap-x-6 gap-y-1 md:grid-cols-2">
          <div><dt className="inline text-ink-2">Carrier: </dt><dd className="inline m-0">{s.carrier_name}</dd></div>
          <div><dt className="inline text-ink-2">BOL / PRO: </dt><dd className="inline m-0 font-mono">{s.bol_number}</dd></div>
          <div><dt className="inline text-ink-2">Pickup date: </dt><dd className="inline m-0">{s.pickup_date}</dd></div>
          <div><dt className="inline text-ink-2">From: </dt><dd className="inline m-0">{[s.contact_name, s.contact_phone].filter(Boolean).join(', ')} ({s.source === 'staff' ? 'entered by staff' : 'customer link'}) {when(s.scheduled_at)}</dd></div>
          <div><dt className="inline text-ink-2">Supplier told: </dt><dd className="inline m-0">{po.vendor_pickup_notice_status === 'sent' ? when(po.vendor_pickup_notice_at) : po.vendor_pickup_notice_status === 'failed' ? 'email failed' : 'not yet'}</dd></div>
        </dl>
      )}
      {po.status === 'sent' && (
        <form className="mt-4 grid gap-2 md:grid-cols-3 md:items-end" onSubmit={(e) => { e.preventDefault(); run('pickup_schedule', { action: 'record_pickup_schedule', ...sched }, (json) => json.duplicate ? 'Those pickup details are already saved.' : `Pickup details saved.${json.vendor_email === 'sent' ? ' The supplier has them.' : ''}`); }}>
          <p className="m-0 text-ink-2 md:col-span-3">Customer sent the details by email or phone? Enter them here{s ? ' to replace the ones above' : ''}.</p>
          {sinput('carrier_name', 'Carrier')}{sinput('bol_number', 'BOL / PRO number')}{sinput('pickup_date', 'Pickup date', 'date')}
          {sinput('contact_name', 'Customer contact')}{sinput('contact_phone', 'Phone')}{sinput('note', 'Note')}
          <Button type="submit" disabled={!!busy || !sched.bol_number}>Save pickup details</Button>
        </form>
      )}
    </Section>
  );
}
