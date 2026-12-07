import test from 'node:test';
import assert from 'node:assert/strict';
import { planOrderApproval, publicOrderApproval } from '../api/_lib/orderApproval.js';
import { orderConfirmation, orderTracking } from '../src/lib/orderConfirmation.js';

test('a checkout awaiting payment does not show an invoice or tracking placeholders', () => {
  const order = { status: 'payment_pending', payment_status: 'pending', eta: '2027-01-12' };
  const details = orderConfirmation(order, [], [{ carrier: 'fedex', tracking_number: ' ' }]);
  assert.equal(details.label, 'Payment needed');
  assert.equal(details.tone, 'attention');
  assert.equal(details.needsContact, true);
  assert.match(details.message, /payment instructions/);
  assert.equal(details.paymentUrl, undefined);
  assert.equal(details.invoiceId, undefined);
  assert.deepEqual(details.tracking, []);
});

test('an issued invoice and payment link can be shown before fulfillment', () => {
  const order = { status: 'payment_pending', payment_status: 'pending' };
  const invoice = { id: 'inv-1', status: 'open', payment_url: 'https://example.test/pay' };
  const details = orderConfirmation(order, [invoice], []);
  assert.match(details.message, /Pay now so we can prepare your order/);
  assert.equal(details.paymentUrl, invoice.payment_url);
  assert.equal(details.needsContact, false);
  assert.equal(details.invoiceId, invoice.id);
  assert.deepEqual(details.tracking, []);
});

test('the server approval projection takes precedence over the checkout payment hold', () => {
  const order = { id: 'order-1', status: 'payment_pending', payment_status: 'pending', total: 10001 };
  const approval = publicOrderApproval(order);
  assert.deepEqual(approval, { approval_required: true, approval_status: null, approval_approver_name: 'Damon Reed' });
  const details = orderConfirmation({ ...order, ...approval, payment_url: 'https://example.test/pay' }, [], []);
  assert.equal(details.label, 'Awaiting approval');
  assert.equal(details.tone, 'attention');
  assert.match(details.message, /Damon Reed/);
  assert.equal(details.needsContact, undefined);
  assert.equal(details.paymentUrl, undefined);

  const { order: approved } = planOrderApproval({
    order, action: 'approve', reason: 'Reviewed',
    actor: { role: 'admin', email: 'damon@unitemedical.net', user_id: 'approver' },
  });
  assert.deepEqual(publicOrderApproval(approved), { approval_required: false, approval_status: 'approved', approval_approver_name: null });
  assert.equal(orderConfirmation({ ...approved, ...publicOrderApproval(approved) }, [], []).label, 'Payment needed');
});

test('an invoice staged for approval is not an issued invoice', () => {
  const order = { status: 'pending_approval', payment_status: 'unpaid' };
  const invoice = { id: 'inv-1', status: 'awaiting_approval', payment_url: 'https://example.test/pay' };
  const details = orderConfirmation(order, [invoice], []);
  assert.equal(details.label, 'Awaiting approval');
  assert.match(details.message, /We’ll review your order/);
  assert.equal(details.invoiceId, undefined);
  assert.equal(details.paymentUrl, undefined);
});

test('a split-shipment freight bill is not the order invoice', () => {
  const order = { id: 'order-1', status: 'ready_to_ship', payment_status: 'paid' };
  const freight = { id: 'freight-1', order_id: order.id, kind: 'shipment_freight', status: 'open' };
  const invoice = { id: 'inv-1', order_id: order.id, status: 'paid' };
  assert.equal(orderConfirmation(order, [freight], []).invoiceId, undefined);
  assert.equal(orderConfirmation(order, [freight, invoice], []).invoiceId, invoice.id);
});

test('approved terms or paid orders can proceed without a payment prompt', () => {
  for (const payment_status of ['paid', 'terms_approved']) {
    const details = orderConfirmation({ status: 'payment_pending', payment_status, payment_url: 'https://example.test/pay' }, [], []);
    assert.match(details.message, /prepare your order for fulfillment/);
    assert.equal(details.tone, 'success');
    assert.equal(details.paymentUrl, undefined);
    assert.deepEqual(details.tracking, []);
  }
});

test('tracking uses an active shipment with carrier and number, or real order-level tracking', () => {
  const order = { status: 'ready_to_ship', payment_status: 'terms_approved', tracking_number: 'order-tracking', carrier: 'ups' };
  const shipment = { tracking_number: 'parcel-123', carrier: 'fedex', eta: '2027-01-12' };
  const invoice = { id: 'inv-123', status: 'open' };
  const details = orderConfirmation(order, [invoice], [
    { tracking_number: null },
    { tracking_number: 'old-tracking', carrier: 'ups', status: 'voided' },
    { tracking_number: 'unknown-carrier' },
    shipment,
  ]);
  assert.match(details.message, /ready to ship/);
  assert.equal(details.invoiceId, 'inv-123');
  assert.deepEqual(details.tracking, [{ number: 'parcel-123', carrier: 'fedex', eta: '2027-01-12', shipment }]);
  assert.equal(orderConfirmation(order, [], []).tracking[0].number, 'order-tracking');
  assert.deepEqual(orderConfirmation(order, [], [{ tracking_number: 'order-tracking', status: 'cancelled' }]).tracking, []);
});

test('a shipped order and its tracking page list all distinct carrier-backed parcels', () => {
  const order = { status: 'shipped', tracking_number: 'parcel-1', carrier: 'ups' };
  const shipments = [
    { tracking_number: 'parcel-1', carrier: 'ups', status: 'shipped' },
    { tracking_number: 'parcel-1', carrier: 'UPS', status: 'shipped' },
    { tracking_number: 'parcel-2', carrier: 'fedex', status: 'in_transit' },
    { tracking_number: 'old-label', carrier: 'fedex', status: 'voided' },
  ];
  const details = orderConfirmation(order, [], shipments);
  assert.equal(details.highlightTracking, true);
  assert.deepEqual(details.tracking, orderTracking(order, shipments));
  assert.deepEqual(details.tracking.map((parcel) => parcel.number), ['parcel-1', 'parcel-2']);
});

test('a delivered order gives valid parcel tracking priority over its invoice', () => {
  const order = { id: 'order-1', status: 'delivered' };
  const invoice = { id: 'INV-order-1', status: 'paid' };
  const shipment = { tracking_number: 'parcel-1', carrier: 'ups', status: 'delivered' };
  const details = orderConfirmation(order, [invoice], [shipment]);
  assert.equal(details.label, 'Delivered');
  assert.equal(details.highlightTracking, true);
  assert.equal(details.invoiceId, invoice.id);
  assert.deepEqual(details.tracking.map(({ number }) => number), ['parcel-1']);
});

test('shipped and delivered receipts keep tracking first and show payment only when due with a valid link', () => {
  const invoice = { id: 'INV-order-1', status: 'open', balance: 50 };
  const paymentUrl = 'https://example.test/pay';
  for (const [status, label, message] of [
    ['shipped', 'Shipped', 'Your order is on its way.'],
    ['delivered', 'Delivered', 'Your order has been delivered.'],
  ]) {
    const order = { id: 'order-1', status, payment_status: 'unpaid' };
    const shipments = [{ tracking_number: 'parcel-1', carrier: 'ups', status }];
    const withLink = orderConfirmation(order, [{ ...invoice, payment_url: paymentUrl }], shipments);
    assert.equal(withLink.label, label);
    assert.equal(withLink.message, message);
    assert.equal(withLink.highlightTracking, true);
    assert.equal(withLink.tracking[0].number, 'parcel-1');
    assert.equal(withLink.paymentUrl, paymentUrl);
    assert.equal(withLink.paymentMessage, 'Payment is still due.');

    for (const details of [
      orderConfirmation(order, [invoice], shipments),
      orderConfirmation(order, [{ ...invoice, payment_url: 'not-a-url' }], shipments),
      orderConfirmation({ ...order, payment_status: 'paid' }, [{ ...invoice, payment_url: paymentUrl }], shipments),
    ]) {
      assert.equal(details.label, label);
      assert.equal(details.message, message);
      assert.equal(details.highlightTracking, true);
      assert.deepEqual(details.tracking, withLink.tracking);
      assert.equal(details.paymentUrl, undefined);
      assert.equal(details.paymentMessage, undefined);
    }
  }
});

test('a shipped payment link works without URL.canParse', () => {
  const original = Object.getOwnPropertyDescriptor(URL, 'canParse');
  Object.defineProperty(URL, 'canParse', { configurable: true, value: undefined });
  try {
    const order = { status: 'shipped', payment_status: 'unpaid', payment_url: 'https://example.test/pay' };
    assert.equal(orderConfirmation(order, [], []).paymentUrl, order.payment_url);
    assert.equal(orderConfirmation({ ...order, payment_url: 'javascript:void(0)' }, [], []).paymentUrl, undefined);
  } finally {
    if (original) Object.defineProperty(URL, 'canParse', original);
    else delete URL.canParse;
  }
});

test('prefer the canonical order invoice over other invoices and skip drafts, voids, and freight bills', () => {
  const order = { id: 'order-1', status: 'payment_pending', payment_status: 'pending' };
  const invoices = [
    { id: 'voided-1', status: 'void', payment_url: 'https://example.test/void' },
    { id: 'freight-1', kind: 'shipment_freight', status: 'open', payment_url: 'https://example.test/freight' },
    { id: 'draft-1', status: 'draft' },
    { id: 'other-1', status: 'open', payment_url: 'https://example.test/other' },
    { id: 'INV-order-1', status: 'open', payment_url: 'https://example.test/order' },
  ];
  const details = orderConfirmation(order, invoices, []);
  assert.equal(details.invoiceId, 'INV-order-1');
  assert.equal(details.paymentUrl, 'https://example.test/order');
  assert.equal(orderConfirmation(order, invoices.slice(0, 3), []).invoiceId, undefined);
});

test('cancelled, refunded and declined orders keep an issued invoice but never a payment or tracking action', () => {
  const invoices = [{ id: 'inv-1', status: 'open', payment_url: 'https://example.test/pay' }];
  const shipments = [{ tracking_number: 'old-tracking', carrier: 'ups' }];
  for (const [state, label] of [
    [{ status: 'cancelled' }, 'Cancelled'],
    [{ status: 'refunded' }, 'Refunded'],
    [{ status: 'cancelled', approval_status: 'rejected' }, 'Approval declined'],
  ]) {
    const details = orderConfirmation({ ...state, payment_status: 'pending' }, invoices, shipments);
    assert.equal(details.label, label);
    assert.equal(details.tone, 'closed');
    assert.equal(details.paymentUrl, undefined);
    assert.deepEqual(details.tracking, []);
    assert.equal(details.invoiceId, 'inv-1');
  }
});

test('closed orders only label invoices with a closed status and no balance as past', () => {
  const order = { status: 'cancelled' };
  for (const [invoice, label] of [
    [{ status: 'paid' }, 'View past invoice #inv-1'],
    [{ status: 'settled', balance: 0 }, 'View past invoice #inv-1'],
    [{ status: 'open', balance: 20 }, 'View invoice #inv-1 · balance due'],
    [{ status: 'open', amount: 50, paid_amount: 30 }, 'View invoice #inv-1 · balance due'],
    [{ status: 'paid', balance: 20 }, 'View invoice #inv-1 · balance due'],
    [{ status: 'open', balance: 0 }, 'View invoice #inv-1'],
  ]) {
    assert.equal(orderConfirmation(order, [{ id: 'inv-1', ...invoice }], []).invoiceLabel, label);
  }
});

test('pickup and missing-carrier orders do not advertise carrier tracking', () => {
  const pickup = { status: 'ready_for_pickup', fulfillment_mode: 'distributor_pickup', tracking_number: 'pickup-ref', carrier: 'manual' };
  const shipments = [{ tracking_number: 'pickup-ref', carrier: 'manual' }];
  assert.equal(orderConfirmation(pickup, [], shipments).label, 'Ready for pickup');
  assert.deepEqual(orderConfirmation(pickup, [], shipments).tracking, []);
  assert.deepEqual(orderConfirmation({ status: 'ready_to_ship', tracking_number: 'bare-number' }, [], [{ tracking_number: 'bare-number' }]).tracking, []);
});

test('a hold overrides a paid indicator and unknown statuses stay neutral', () => {
  assert.equal(orderConfirmation({ status: 'fulfillment_hold', payment_status: 'paid' }, [], []).label, 'On hold');
  assert.equal(orderConfirmation({ status: 'fulfillment_hold', payment_status: 'paid' }, [], []).tone, 'attention');
  assert.equal(orderConfirmation({ status: 'pending' }, [], []).tone, 'neutral');
});
