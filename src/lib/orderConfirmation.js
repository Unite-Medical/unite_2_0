const OPEN_PAYMENT = new Set(['awaiting_payment', 'pending', 'unpaid', 'failed', 'partial', 'partially_paid', 'invoiced']);
const RELEASED_PAYMENT = new Set(['paid', 'terms_approved', 'not_required']);
const UNTRACKABLE_SHIPMENT = new Set(['cancelled', 'canceled', 'voided', 'void', 'pickup_ready', 'picked_up']);
const UNAVAILABLE_INVOICE = new Set(['awaiting_approval', 'draft', 'voided', 'void', 'cancelled', 'canceled']);
const CLOSED_ORDER = new Set(['cancelled', 'canceled', 'refunded', 'declined']);
const text = (value) => String(value ?? '').trim();

function findTrackedShipment(shipments, order) {
  return shipments.find((shipment) => {
    const number = text(shipment.tracking_number);
    return !UNTRACKABLE_SHIPMENT.has(shipment.status) && number
      && (text(shipment.carrier) || (number === text(order?.tracking_number) && text(order?.carrier)));
  });
}

function nextSteps(order, paymentUrl) {
  const { status, payment_status: paymentStatus } = order;
  const approvalStatus = order.approval_status ?? order.approval?.status;
  if (status === 'refunded' || paymentStatus === 'refunded') return { label: 'Refunded', tone: 'closed', message: 'Your order was refunded.' };
  if (status === 'declined' || approvalStatus === 'rejected') return { label: 'Approval declined', tone: 'closed', message: 'This order wasn’t approved.' };
  if (CLOSED_ORDER.has(status)) return { label: 'Cancelled', tone: 'closed', message: 'This order was cancelled.' };
  if (status === 'delivered') return { label: 'Delivered', tone: 'success', message: 'Your order has been delivered.' };
  if (status === 'shipped' || status === 'in_transit') return { label: 'Shipped', tone: 'success', message: 'Your order is on its way.' };
  if (order.approval_required || status === 'pending_approval' || approvalStatus === 'pending') {
    const approver = text(order.approval_approver_name);
    return {
      label: 'Awaiting approval',
      tone: 'attention',
      message: approver ? `Waiting for approval from ${approver}. No action is needed yet.` : 'We’ll review your order. No action is needed yet.',
    };
  }
  if (status === 'fulfillment_hold' || status === 'payment_review_needed' || paymentStatus === 'payment_review_needed') {
    return { label: 'On hold', tone: 'attention', message: 'We’re reviewing your order before it can proceed.' };
  }
  if (OPEN_PAYMENT.has(paymentStatus) || (['payment_pending', 'awaiting_payment'].includes(status) && !RELEASED_PAYMENT.has(paymentStatus))) {
    return {
      label: 'Payment needed',
      tone: 'attention',
      paymentUrl,
      message: paymentUrl
        ? 'Pay now so we can prepare your order.'
        : 'Contact us for payment instructions.',
    };
  }
  if (status === 'ready_for_pickup') return { label: 'Ready for pickup', tone: 'success', message: 'Your order is ready for pickup.' };
  if (status === 'ready_to_ship') return { label: 'Ready to ship', tone: 'success', message: 'Your order is ready to ship.' };
  if (status === 'confirmed' || RELEASED_PAYMENT.has(paymentStatus)) {
    return { label: paymentStatus === 'paid' ? 'Paid' : 'Confirmed', tone: 'success', message: 'We’ll prepare your order for fulfillment.' };
  }
  return { label: 'Received', tone: 'neutral', message: 'We’ll update the status as your order moves forward.' };
}

export function orderTracking(order, shipments) {
  if (!order) return null;
  const pickup = order.fulfillment_mode === 'distributor_pickup' || order.status === 'ready_for_pickup';
  if (pickup) return null;
  const shipment = findTrackedShipment(shipments, order);
  const orderNumber = text(order.tracking_number);
  const blockedOrderTracking = shipments.some((row) => text(row.tracking_number) === orderNumber && UNTRACKABLE_SHIPMENT.has(row.status));
  const trackingNumber = text(shipment?.tracking_number) || (blockedOrderTracking ? '' : orderNumber);
  const carrier = text(shipment?.carrier) || (trackingNumber === orderNumber ? text(order.carrier) : '');
  return trackingNumber && carrier ? { number: trackingNumber, carrier, eta: shipment ? shipment.eta : order.eta, shipment } : null;
}

export function orderConfirmation(order, invoices, shipments) {
  const orderInvoices = invoices.filter((row) => row.id && row.kind !== 'shipment_freight' && !UNAVAILABLE_INVOICE.has(row.status));
  const invoice = orderInvoices.find((row) => row.id === `INV-${order.id}`) ?? orderInvoices[0];
  const paymentUrl = invoice && ['paid', 'refunded', 'settled', 'written_off'].includes(invoice.status)
    ? undefined : invoice?.payment_url || order.payment_url;
  const next = nextSteps(order, paymentUrl);
  return { ...next, invoiceId: invoice?.id, tracking: next.tone === 'closed' ? null : orderTracking(order, shipments) };
}
