import { Badge } from '../ui/badge.jsx';
import { fulfillmentStatusLabel, paymentStatusLabel } from '../../lib/orderStatus.js';

const PAYMENT_GOOD = new Set(['paid', 'terms_approved']);
const FULFILLMENT_GOOD = new Set(['delivered', 'in_transit', 'ready_to_ship', 'shipped']);
const ATTENTION = new Set(['backordered', 'failed', 'fulfillment_hold', 'partially_backordered', 'partially_paid', 'payment_pending', 'payment_review_needed', 'pending']);

function toneFor(status, type) {
  const value = String(status || '').toLowerCase();
  if ((type === 'payment' ? PAYMENT_GOOD : FULFILLMENT_GOOD).has(value)) return 'good';
  if (ATTENTION.has(value)) return 'warn';
  return 'neutral';
}

export function OrderStatusBadges({ order }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <Badge tone={toneFor(order.payment_status, 'payment')} dot>{paymentStatusLabel(order.payment_status)}</Badge>
      <Badge tone={toneFor(order.status, 'fulfillment')} dot>{fulfillmentStatusLabel(order.status)}</Badge>
    </div>
  );
}
