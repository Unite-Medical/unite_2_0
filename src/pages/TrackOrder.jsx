import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { D } from '../tokens.js';
import { Nav } from '../components/layout/Nav.jsx';
import { Footer } from '../components/layout/Footer.jsx';
import { PageHead } from '../components/layout/PageHead.jsx';
import { Grad } from '../components/shared/Grad.jsx';
import { OrderShipmentSummary, OrderTrackingTimeline } from '../components/account/OrderTracking.jsx';
import { SHIPMENT_PROGRESSION, nextShipmentStatus, shipmentProgressIndex } from '../components/account/OrderTrackingData.js';
import { db } from '../lib/db.js';
import { fmt } from '../lib/format.js';
import { accountShipmentDetails } from '../lib/accountShipmentDetails.js';
import { orderTracking } from '../lib/orderConfirmation.js';
import { useViewport } from '../lib/viewport.js';
import { useSEO } from '../lib/seo.js';

/** Bump the shipment forward every ~15s so the page feels alive in a demo. */
function useShipmentTicker(shipment) {
  useEffect(() => {
    if (!shipment) return undefined;
    const t = setInterval(() => {
      const fresh = db.get('shipments', shipment.id);
      if (!fresh) return;
      const next = nextShipmentStatus(fresh.status);
      if (!next) return;
      db.update('shipments', fresh.id, {
        status: next.status,
        events: [...(fresh.events || []), { ts: new Date().toISOString(), label: `${next.label} · ${next.sub}` }],
      });
      if (next.status === 'delivered') {
        db.update('orders', fresh.order_id, { status: 'delivered' });
      } else if (next.status === 'in_transit') {
        db.update('orders', fresh.order_id, { status: 'in_transit' });
      }
    }, 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipment?.id]);
}

export function TrackOrder() {
  const navigate = useNavigate();
  const { id } = useParams();
  const { isMobile } = useViewport();
  const padX = isMobile ? 20 : 40;
  useSEO({ title: 'Track order', noindex: true });
  const order = db.useRow('orders', id);
  const shipments = db.useTable('shipments', { where: { order_id: id } });
  const tracking = orderTracking(order, shipments);
  const shipment = tracking[0]?.shipment || shipments[0];
  const multipleParcels = tracking.length > 1;
  const items = db.useTable('order_items', { where: { order_id: id } });
  const wh = order ? db.get('warehouses', order.ship_from_warehouse) : null;
  useShipmentTicker(multipleParcels ? null : shipment);

  if (!order) {
    return (
      <div style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
        <Nav />
        <main style={{ maxWidth: 640, margin: '0 auto', padding: '120px 24px', textAlign: 'center' }}>
          <h1 style={{ fontFamily: D.display, fontSize: 56, fontWeight: 400, letterSpacing: -1.2, lineHeight: 1, margin: 0 }}>Tracking unavailable.</h1>
          <p style={{ color: D.ink2, marginTop: 14 }}>This order ID isn&apos;t in the system.</p>
          <button onClick={() => navigate('/dashboard')} style={{ marginTop: 16, background: D.plum, color: D.paper, border: 'none', padding: '13px 22px', borderRadius: 4, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>Back to dashboard</button>
        </main>
      </div>
    );
  }

  const completedIdx = shipmentProgressIndex(shipment?.status || 'label_created');
  const shipmentItems = multipleParcels
    ? accountShipmentDetails(order, shipments, items).find((detail) => detail.shipment === shipment)?.items || []
    : items;

  return (
    <div style={{ background: D.paper, fontFamily: D.sans, color: D.ink, minHeight: '100vh' }}>
      <Nav />
      <main id="main">
        <PageHead
          eyebrow={<>ORDER {order.id}{order.customer_name && <> · {order.customer_name.toUpperCase()}</>}</>}
          title={<>Live <Grad>tracking</Grad>.</>}
          sub={multipleParcels ? 'Tracking details for each parcel are listed below.' : `Live from ${(tracking[0]?.carrier || shipment?.carrier)?.replace('_', ' ').toUpperCase() || 'CARRIER'} + our ${wh?.name || 'DC'}. Refreshes automatically.`}
          right={
            <div style={{ padding: 24, background: D.card, color: D.ink, border: `1px solid ${D.line}`, borderRadius: 16 }}>
              <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>TRACKING</div>
              {tracking.length ? (
                <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 12 }}>
                  {tracking.map(({ number, carrier, eta }, index) => (
                    <li key={`${carrier}-${number}`} style={{ overflowWrap: 'anywhere' }}>
                      {multipleParcels && <strong>Parcel {index + 1} · </strong>}
                      <span style={{ fontSize: 14, color: D.ink2 }}>{carrier.replaceAll('_', ' ').toUpperCase()}</span>
                      <div style={{ fontFamily: D.display, fontSize: 24, letterSpacing: -0.5 }}>{number}</div>
                      {eta && <div style={{ fontSize: 13, color: D.ink2, marginTop: 4 }}>ETA {fmt.date(eta, { year: false })}</div>}
                    </li>
                  ))}
                </ul>
              ) : <div style={{ fontSize: 14, color: D.ink2, marginTop: 8 }}>Tracking is not available yet.</div>}
            </div>
          }
        />

        <div style={{ maxWidth: 1360, margin: '0 auto', padding: `24px ${padX}px ${isMobile ? 56 : 64}px`, display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : '1fr 380px', gap: isMobile ? 22 : 32 }}>
          <div>
            {multipleParcels && <h2 style={{ fontSize: 18, margin: '0 0 12px' }}>Parcel 1 progress</h2>}
            <div style={{ height: isMobile ? 160 : 220, borderRadius: 16, border: `1px solid ${D.line}`, background: D.paperAlt, position: 'relative', overflow: 'hidden', marginBottom: isMobile ? 18 : 24 }}>
              <div style={{ position: 'absolute', inset: 0, background: 'repeating-linear-gradient(45deg, transparent 0 18px, rgba(29,92,77,0.04) 18px 19px)' }} />
              <svg viewBox="0 0 400 100" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} preserveAspectRatio="none">
                <path d="M 60 70 Q 180 20 320 40" fill="none" stroke={D.plum} strokeWidth="0.8" strokeDasharray="3,3" />
                <circle cx="60" cy="70" r="2.5" fill={D.plum} /><circle cx="320" cy="40" r="2.5" fill={D.plum} />
                <circle cx={60 + (260 * (completedIdx / Math.max(1, SHIPMENT_PROGRESSION.length - 1)))} cy={70 - (30 * (completedIdx / Math.max(1, SHIPMENT_PROGRESSION.length - 1)))} r="4" fill={D.terra} />
              </svg>
              <div style={{ position: 'absolute', bottom: 18, left: 24, fontFamily: D.mono, fontSize: 11, letterSpacing: 0.8, color: D.plum }}>
                {(wh?.name || 'ATLANTA DC').toUpperCase()} → {(shipment?.carrier || '').toUpperCase()} → DESTINATION
              </div>
            </div>

            <OrderTrackingTimeline order={order} shipment={shipment} isMobile={isMobile} />
          </div>

          <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            <OrderShipmentSummary shipment={shipment} items={shipmentItems} shipmentCount={tracking.length || 1} />
            <div style={{ padding: 24, background: D.card, borderRadius: 16, border: `1px solid ${D.line}` }}>
              <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>ORDER VALUE</div>
              <div style={{ fontFamily: D.display, fontSize: 32, letterSpacing: -0.6, marginTop: 8, color: D.plum }}>{fmt.money(order.total)}</div>
              <div style={{ fontSize: 13, color: D.ink2, marginTop: 6 }}>{(order.payment_terms || 'net30').toUpperCase()} · {order.payment_status?.toUpperCase()}</div>
            </div>
            <button onClick={() => navigate('/contact')} style={{ background: D.plum, color: D.paper, border: 'none', padding: 14, borderRadius: 4, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>Contact rep about this order</button>
            <button style={{ background: 'transparent', color: D.ink, border: `1.5px solid ${D.ink}`, padding: 13, borderRadius: 4, fontSize: 14, cursor: 'pointer' }}>Download packing slip</button>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
