const OPEN_PAYMENT = new Set(['awaiting_payment', 'pending', 'unpaid', 'failed', 'partial', 'partially_paid', 'invoiced']);
const RELEASED_PAYMENT = new Set(['paid', 'terms_approved', 'not_required']);

export function findTrackedShipment(shipments) {
  return shipments.find((shipment) => String(shipment.tracking_number ?? '').trim());
}

function nextSteps(order, paymentUrl) {
  const { status, payment_status: paymentStatus } = order;
  const approvalStatus = order.approval_status ?? order.approval?.status;
  if (status === 'cancelled' || status === 'canceled' || approvalStatus === 'rejected') {
    return { message: 'This order will not move into fulfillment. Contact your rep if you have questions.' };
  }
  if (status === 'refunded') return { message: 'This order was refunded. Contact your rep if you have questions.' };
  if (status === 'delivered') return { message: 'This order has been delivered.' };
  if (status === 'shipped' || status === 'in_transit') return { message: 'This order has shipped. Tracking details are shown below when available.' };
  if (order.approval_required || status === 'pending_approval' || approvalStatus === 'pending') {
    return { message: 'Your order is awaiting approval. Payment setup and fulfillment will wait until it is approved.' };
  }
  if (status === 'fulfillment_hold' || status === 'payment_review_needed' || paymentStatus === 'payment_review_needed') {
    return { message: 'Your order is on hold for review. Contact your rep if you have questions.' };
  }
  if (OPEN_PAYMENT.has(paymentStatus) || (['payment_pending', 'awaiting_payment'].includes(status) && !RELEASED_PAYMENT.has(paymentStatus))) {
    return {
      paymentUrl,
      message: paymentUrl
        ? 'Your order is awaiting payment. Complete payment so we can move it into fulfillment.'
        : 'Your order is awaiting payment before fulfillment can begin. Contact your rep if you need payment instructions.',
    };
  }
  if (status === 'ready_to_ship') return { message: 'Your order is ready to ship.' };
  return { message: 'We’ll prepare your order for fulfillment. Tracking details will appear here when available.' };
}

export function orderConfirmation(order, invoices, shipments) {
  const invoice = invoices.find((row) => row.id && row.kind !== 'shipment_freight' && !['awaiting_approval', 'draft'].includes(row.status));
  const shipment = findTrackedShipment(shipments);
  const trackingNumber = String(shipment?.tracking_number ?? order.tracking_number ?? '').trim();
  const paymentUrl = invoice?.payment_url || order.payment_url;
  return {
    ...nextSteps(order, paymentUrl),
    invoiceId: invoice?.id,
    tracking: trackingNumber ? {
      number: trackingNumber,
      carrier: shipment?.carrier || order.carrier,
      eta: shipment?.eta || order.eta,
    } : null,
  };
}
