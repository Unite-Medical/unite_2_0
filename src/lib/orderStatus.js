const PAYMENT_STATUS_LABELS = {
  awaiting_payment: 'Payment pending',
  failed: 'Payment failed',
  invoiced: 'Invoice sent',
  paid: 'Paid',
  partially_paid: 'Partially paid',
  payment_review_needed: 'Payment review',
  pending: 'Payment pending',
  refunded: 'Refunded',
  terms_approved: 'Terms approved',
  unpaid: 'Unpaid',
};

const FULFILLMENT_STATUS_LABELS = {
  backordered: 'Backordered',
  cancelled: 'Cancelled',
  delivered: 'Delivered',
  fulfillment_hold: 'On hold',
  in_transit: 'In transit',
  label_created: 'Label printed',
  partially_backordered: 'Partially backordered',
  partially_shipped: 'Partially shipped',
  payment_pending: 'Awaiting payment',
  payment_review_needed: 'Payment review',
  pending: 'Processing',
  processing: 'Preparing order',
  ready_to_ship: 'Ready to ship',
  shipped: 'Shipped',
};

function humanizeStatus(status) {
  return String(status || 'pending')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function paymentStatusLabel(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return PAYMENT_STATUS_LABELS[normalized] || humanizeStatus(normalized);
}

export function fulfillmentStatusLabel(status) {
  const normalized = String(status || '').trim().toLowerCase();
  return FULFILLMENT_STATUS_LABELS[normalized] || humanizeStatus(normalized);
}
