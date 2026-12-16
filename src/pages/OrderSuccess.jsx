import { Link, useParams } from 'react-router-dom';
import { D } from '../tokens.js';
import { Nav } from '../components/layout/Nav.jsx';
import { Footer } from '../components/layout/Footer.jsx';
import { Icon } from '../components/shared/Icon.jsx';
import { Grad } from '../components/shared/Grad.jsx';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { useAccountBootstrapStatus } from '../lib/accountBootstrap.js';
import { orderConfirmation } from '../lib/orderConfirmation.js';
import { useViewport } from '../lib/viewport.js';
import { useSEO } from '../lib/seo.js';
import '../styles/workspace.css';

const SUPPORT = { phone: '833.868.6483', tel: '+18338686483', email: 'support@unitemedical.net' };

export function OrderSuccess() {
  const { id } = useParams();
  const { isMobile } = useViewport();
  const padX = isMobile ? 20 : 40;
  useSEO({ title: 'Order received', noindex: true });
  const bootstrapStatus = useAccountBootstrapStatus();
  const order = db.useRow('orders', id);
  const items = db.useTable('order_items', { where: { order_id: id } });
  const shipments = db.useTable('shipments', { where: { order_id: id } });
  const invoices = db.useTable('invoices', { where: { order_id: id } });
  const address = order ? db.get('addresses', order.ship_to_address_id) : null;
  const org = order ? db.get('organizations', order.customer_id) : null;
  const placedBy = order ? db.get('profiles', order.placed_by) : null;
  const repEmail = org?.account_owner_email;
  const contactEmail = repEmail || SUPPORT.email;
  const contactHref = `mailto:${contactEmail}?subject=${encodeURIComponent(`Order #${id}`)}`;
  const contactLabel = repEmail ? 'Email your rep' : 'Contact order support';

  const loading = !order && bootstrapStatus === 'loading';
  const failed = !order && bootstrapStatus === 'error';
  const lookupOutcome = !order && !loading ? (failed ? 'Couldn’t load your order' : 'Order not found') : null;
  const { label, tone, message, paymentUrl, paymentMessage, needsContact, invoiceId, invoiceLabel, tracking = [], highlightTracking } =
    order ? orderConfirmation(order, invoices, shipments) : {};
  const closed = tone === 'closed';
  const success = tone === 'success';
  const StatusIcon = success ? Icon.check : closed ? Icon.close : Icon.dot;
  const paymentTerms = order?.payment_terms || order?.payment_method;
  const units = items.reduce((sum, item) => sum + item.qty, 0);
  const trackingCard = tracking.length > 0 && (
    <section aria-label="Tracking" style={{ padding: highlightTracking ? 16 : 24, maxWidth: 720, background: D.card, border: `1px solid ${D.line}`, borderRadius: 16 }}>
      <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>TRACKING</div>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 8 }}>
        {tracking.map(({ carrier, number, eta }, index) => (
          <li key={`${carrier}-${number}`} style={{ fontSize: 14, color: D.ink2, overflowWrap: 'anywhere' }}>
            {tracking.length > 1 && <strong>Parcel {index + 1} · </strong>}
            {carrier.replaceAll('_', ' ').toUpperCase()} · {number}
            {eta && <div>Estimated delivery: {fmt.date(eta, { year: false })}</div>}
          </li>
        ))}
      </ul>
      <Link className="ws-button" to={`/orders/${encodeURIComponent(id)}/track`} style={{ marginTop: 12 }}>Track order</Link>
    </section>
  );

  return (
    <div style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
      <Nav />
      <main id="main" className="um-workspace" style={{ fontFamily: D.sans, color: D.ink, maxWidth: order ? 1080 : 640, padding: order ? `${isMobile ? 40 : 72}px ${padX}px` : '96px 24px', textAlign: order ? undefined : 'center' }}>
        {order ? <header style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: isMobile ? 12 : 20, alignItems: 'start' }}>
          <div aria-hidden="true" style={{ width: isMobile ? 42 : 56, height: isMobile ? 42 : 56, borderRadius: '50%', background: success ? D.plum : tone === 'attention' ? '#fff0dc' : D.card, color: success ? D.paper : tone === 'attention' ? '#805015' : D.ink2, border: success ? undefined : `1px solid ${D.line}`, display: 'grid', placeItems: 'center' }}>
            <StatusIcon width={success ? 26 : closed ? 22 : 12} height={success ? 26 : closed ? 22 : 12} />
          </div>
          <div>
            <div style={{ fontFamily: D.mono, fontSize: 11, letterSpacing: 1.4, color: D.plum, overflowWrap: 'anywhere' }}>ORDER #{order.id}</div>
            <span className={tone === 'attention' ? 'ws-pill attention' : 'ws-pill'} style={{ marginTop: 8 }}>{label}</span>
          </div>
          <h1 style={{ gridColumn: '1 / -1', fontFamily: D.display, fontSize: 'clamp(34px, 6.5vw, 68px)', fontWeight: 400, letterSpacing: 'clamp(-0.7px, -0.16vw, -1.5px)', lineHeight: 1.05, margin: '10px 0 0', overflowWrap: 'anywhere' }}>
            {closed ? 'Order update.' : <>Order received{placedBy?.name && <>, <Grad>{placedBy.name.split(' ')[0]}</Grad></>}.</>}
          </h1>
        </header> : <h1>{loading ? 'Loading your order…' : lookupOutcome}</h1>}
        <p id="order-next-step" role="status" aria-live="polite" aria-atomic="true" style={{ fontSize: 17, color: D.ink2, margin: order ? '22px 0 16px' : 0, maxWidth: 720, lineHeight: 1.55 }}>
          {message}
          {lookupOutcome && <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>{lookupOutcome}</span>}
        </p>
        {!order && !loading && <>
          <p>{failed ? 'Reload the page or contact us for help.' : 'Check the order number or open your dashboard.'}</p>
          {failed ? <a className="ws-button primary" href={contactHref}>{contactLabel}</a> : <Link className="ws-button primary" to="/dashboard">Open dashboard</Link>}
        </>}
        {highlightTracking && trackingCard}
        {paymentMessage && <p id="order-payment-due" style={{ color: D.ink2 }}>{paymentMessage}</p>}
        {(paymentUrl || needsContact || invoiceId) && (
          <div className="ws-actions" style={{ gap: 16, fontSize: 14, marginTop: highlightTracking && trackingCard ? 16 : undefined }}>
            {paymentUrl && <a href={paymentUrl} aria-describedby={paymentMessage ? 'order-payment-due' : 'order-next-step'} className="ws-button primary" style={isMobile ? { width: '100%' } : undefined}>Pay for this order</a>}
            {needsContact && <a href={contactHref} className="ws-button" aria-describedby="order-next-step">{contactLabel}</a>}
            {invoiceId && <Link to={`/invoices/${encodeURIComponent(invoiceId)}/print`} style={{ overflowWrap: 'anywhere' }}>{invoiceLabel}</Link>}
          </div>
        )}

        {order && <div style={{ marginTop: isMobile ? 28 : 40, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1.3fr) minmax(0, 1fr)', gap: isMobile ? 18 : 24 }}>
          <div style={{ background: D.card, borderRadius: 16, border: `1px solid ${D.line}`, padding: isMobile ? 22 : 32 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '4px 12px', marginBottom: 14 }}>
              <h2 style={{ font: `400 28px/1.25 ${D.display}`, letterSpacing: -0.4, margin: 0 }}>In this order</h2>
              <div style={{ fontFamily: D.mono, fontSize: 11, letterSpacing: 1, color: D.ink2 }}>{items.length} {items.length === 1 ? 'LINE' : 'LINES'} · {units} {units === 1 ? 'UNIT' : 'UNITS'}</div>
            </div>
            {items.map((it, i) => (
              <div key={it.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) max-content', gap: 12, padding: '12px 0', borderTop: i === 0 ? 'none' : `1px solid ${D.line}`, fontSize: 14 }}>
                <div style={{ color: D.ink, overflowWrap: 'anywhere' }}>
                  {it.name}
                  <div style={{ fontFamily: D.mono, fontSize: 11, lineHeight: 1.5, color: D.ink2, marginTop: 4 }}>Qty {it.qty}{it.sku && <> · {it.sku}</>}</div>
                </div>
                <div style={{ fontFamily: D.mono, color: D.ink, textAlign: 'right', whiteSpace: 'nowrap' }}>{fmt.money(it.ext_price)}</div>
              </div>
            ))}
            <div style={{ marginTop: 20, paddingTop: 20, borderTop: `2px solid ${D.plum}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, color: D.ink2 }}>
                <span>Subtotal</span><span>{fmt.money(order.subtotal)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, color: D.ink2, marginTop: 6 }}>
                <span>Freight</span><span>{order.freight === 0 ? 'Free' : fmt.money(order.freight)}</span>
              </div>
              <div style={{ marginTop: 16, display: 'flex', flexDirection: isMobile ? 'column' : 'row', flexWrap: 'wrap', gap: '2px 16px', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'baseline' }}>
                <div style={{ fontFamily: D.display, fontSize: 22, letterSpacing: -0.3, whiteSpace: 'nowrap' }}>Total{paymentTerms ? ` · ${paymentTerms.toUpperCase()}` : ''}</div>
                <div style={{ fontFamily: D.display, fontSize: 'clamp(30px, 9vw, 44px)', color: D.plum, letterSpacing: -0.9, whiteSpace: 'nowrap' }}>{fmt.money(order.total)}</div>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            {!highlightTracking && trackingCard}

            {address && (
              <div style={{ padding: 24, background: D.card, borderRadius: 16, border: `1px solid ${D.line}` }}>
                <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>SHIP TO</div>
                <div style={{ fontFamily: D.display, fontSize: 18, marginTop: 8, letterSpacing: -0.2 }}>{address.label}</div>
                <div style={{ fontSize: 13, color: D.ink2, marginTop: 4, lineHeight: 1.5 }}>{address.line1}<br />{address.city}, {address.state} {address.zip}</div>
                {order.po_number && <div style={{ marginTop: 14, fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>PO · {order.po_number}</div>}
              </div>
            )}

            <div style={{ padding: 24, background: D.card, borderRadius: 16, border: `1px solid ${D.line}` }}>
              <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>{org?.account_rep ? 'YOUR REP' : 'ORDER SUPPORT'}</div>
              {org?.account_rep && <div style={{ fontFamily: D.display, fontSize: 18, marginTop: 8, letterSpacing: -0.2 }}>{org.account_rep}</div>}
              <div style={{ display: 'grid', gap: 5, justifyItems: 'start', fontSize: 14, marginTop: 8, overflowWrap: 'anywhere' }}>
                <a href={contactHref}>{contactEmail}</a>
                <a href={`tel:${SUPPORT.tel}`}>{SUPPORT.phone}</a>
              </div>
            </div>
          </div>
        </div>}
      </main>
      <Footer />
    </div>
  );
}
