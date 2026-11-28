import { D } from '../../tokens.js';
import { fmt } from '../../lib/format.js';
import { shipmentMetricsLabel } from '../../lib/shipmentMetrics.js';

export const SHIPMENT_PROGRESSION = [
  { status: 'label_created', label: 'Label printed', sub: 'our WMS issued tracking' },
  { status: 'in_transit', label: 'In transit', sub: 'Picked up by carrier' },
  { status: 'out_for_delivery', label: 'Out for delivery', sub: 'On the truck' },
  { status: 'delivered', label: 'Delivered', sub: 'Signed for at receiving' },
];

export function nextShipmentStatus(current) {
  const index = SHIPMENT_PROGRESSION.findIndex((step) => step.status === current);
  if (index === -1 || index === SHIPMENT_PROGRESSION.length - 1) return null;
  return SHIPMENT_PROGRESSION[index + 1];
}

export function shipmentProgressIndex(status) {
  return Math.max(0, SHIPMENT_PROGRESSION.findIndex((step) => step.status === status));
}

export function OrderShipmentSummary({ shipment, plan, items = [], shipmentIndex = 1, shipmentCount = 1, compact = false }) {
  const shipmentMetrics = shipmentMetricsLabel(shipment);
  return (
    <div style={{ padding: compact ? '12px 0' : 24, background: compact ? 'transparent' : D.card, borderRadius: compact ? 0 : 16, border: compact ? 'none' : `1px solid ${D.line}` }}>
      <div style={{ fontFamily: D.mono, fontSize: 10, letterSpacing: 1, color: D.plum }}>SHIPMENT {shipmentIndex} OF {shipmentCount}</div>
      {shipmentMetrics && <div style={{ fontFamily: D.display, fontSize: 22, letterSpacing: -0.3, marginTop: 8 }}>{shipmentMetrics}</div>}
      <div style={{ fontSize: 13, color: D.ink2, marginTop: 6 }}>{items.length} lines · {items.reduce((total, item) => total + Number(item.qty || 0), 0)} units</div>
      {plan && (
        <div style={{ fontSize: 13, color: D.ink2, marginTop: 6 }}>
          {plan.phase && <>Ships {plan.phase} · </>}{plan.timing || 'Awaiting supplier confirmation'}
          <br />
          Freight {plan.freight == null ? (plan.freight_status === 'waived' ? 'waived' : 'pending') : fmt.money(plan.freight)} · {(plan.freight_status || 'pending').replaceAll('_', ' ')}
        </div>
      )}
      {(shipment?.carrier || shipment?.tracking_number) && (
        <div style={{ fontSize: 13, color: D.ink2, marginTop: 6 }}>
          {shipment.carrier?.replaceAll('_', ' ')}{shipment.carrier && shipment.tracking_number ? ' · ' : ''}{shipment.tracking_number}
          {shipment.eta && <> · ETA {fmt.date(shipment.eta, { year: false })}</>}
        </div>
      )}
    </div>
  );
}

export function OrderTrackingTimeline({ order, shipment, isMobile = false, compact = false }) {
  const completedIndex = shipmentProgressIndex(shipment?.status || 'label_created');
  return (
    <div style={{ background: compact ? 'transparent' : D.card, borderRadius: compact ? 0 : 16, border: compact ? 'none' : `1px solid ${D.line}`, padding: compact ? '12px 0' : isMobile ? 22 : 32 }}>
      <div style={{ fontFamily: D.display, fontSize: isMobile ? 24 : 30, letterSpacing: -0.5, marginBottom: 20 }}>Timeline</div>
      {SHIPMENT_PROGRESSION.map((step, index) => {
        const done = index <= completedIndex;
        const now = index === completedIndex;
        const event = (shipment?.events || []).slice().reverse().find((entry) => entry.label?.startsWith(step.label));
        return (
          <div key={step.status} style={{ display: 'grid', gridTemplateColumns: '40px 1fr 160px', gap: 14, padding: '14px 0', borderTop: index === 0 ? 'none' : `1px solid ${D.line}`, alignItems: 'start' }}>
            <div>
              <div style={{ width: 16, height: 16, borderRadius: 8, background: done ? D.plum : D.line, marginTop: 2, boxShadow: now ? '0 0 0 6px rgba(29,92,77,.18)' : 'none' }} />
            </div>
            <div>
              <div style={{ fontFamily: D.display, fontSize: 18, letterSpacing: -0.2, color: done ? D.ink : D.ink3 }}>{step.label}</div>
              <div style={{ fontSize: 13, color: D.ink2, marginTop: 4 }}>{step.sub}</div>
            </div>
            <div style={{ fontFamily: D.mono, fontSize: 11, letterSpacing: 0.6, color: D.ink3, textAlign: 'right' }}>
              {event ? fmt.dateTime(event.ts).toUpperCase() : index === 0 ? fmt.dateTime(order.placed_at).toUpperCase() : '—'}
            </div>
          </div>
        );
      })}
    </div>
  );
}
