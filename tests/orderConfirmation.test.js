import test from 'node:test';
import assert from 'node:assert/strict';
import { planOrderApproval, publicOrderApproval } from '../api/_lib/orderApproval.js';
import { orderConfirmation } from '../src/lib/orderConfirmation.js';

test('a checkout awaiting payment does not show an invoice or tracking placeholders', () => {
  const order = { status: 'payment_pending', payment_status: 'pending', eta: '2027-01-12' };
  const details = orderConfirmation(order, [], [{ carrier: 'fedex', tracking_number: ' ' }]);
  assert.equal(details.label, 'Payment needed');
  assert.equal(details.tone, 'attention');
  assert.match(details.message, /payment instructions/);
  assert.equal(details.paymentUrl, undefined);
  assert.equal(details.invoiceId, undefined);
  assert.equal(details.tracking, null);
});

test('an issued invoice and payment link can be shown before fulfillment', () => {
  const order = { status: 'payment_pending', payment_status: 'pending' };
  const invoice = { id: 'inv-1', status: 'open', payment_url: 'https://example.test/pay' };
  const details = orderConfirmation(order, [invoice], []);
  assert.match(details.message, /Pay now so we can prepare your order/);
  assert.equal(details.paymentUrl, invoice.payment_url);
  assert.equal(details.invoiceId, invoice.id);
  assert.equal(details.tracking, null);
});

test('the server approval projection takes precedence over the checkout payment hold', () => {
  const order = { id: 'order-1', status: 'payment_pending', payment_status: 'pending', total: 10001 };
  const approval = publicOrderApproval(order);
  assert.deepEqual(approval, { approval_required: true, approval_status: null, approval_approver_name: 'Damon Reed' });
  const details = orderConfirmation({ ...order, ...approval, payment_url: 'https://example.test/pay' }, [], []);
  assert.equal(details.label, 'Awaiting approval');
  assert.equal(details.tone, 'attention');
  assert.match(details.message, /Damon Reed/);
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
    assert.equal(details.tracking, null);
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
  assert.deepEqual(details.tracking, { number: 'parcel-123', carrier: 'fedex', eta: '2027-01-12', shipment });
  assert.equal(orderConfirmation(order, [], []).tracking.number, 'order-tracking');
  assert.equal(orderConfirmation(order, [], [{ tracking_number: 'order-tracking', status: 'cancelled' }]).tracking, null);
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
    assert.equal(details.tracking, null);
    assert.equal(details.invoiceId, 'inv-1');
  }
});

test('pickup and missing-carrier orders do not advertise carrier tracking', () => {
  const pickup = { status: 'ready_for_pickup', fulfillment_mode: 'distributor_pickup', tracking_number: 'pickup-ref', carrier: 'manual' };
  const shipments = [{ tracking_number: 'pickup-ref', carrier: 'manual' }];
  assert.equal(orderConfirmation(pickup, [], shipments).label, 'Ready for pickup');
  assert.equal(orderConfirmation(pickup, [], shipments).tracking, null);
  assert.equal(orderConfirmation({ status: 'ready_to_ship', tracking_number: 'bare-number' }, [], [{ tracking_number: 'bare-number' }]).tracking, null);
});

test('a hold overrides a paid indicator and unknown statuses stay neutral', () => {
  assert.equal(orderConfirmation({ status: 'fulfillment_hold', payment_status: 'paid' }, [], []).label, 'On hold');
  assert.equal(orderConfirmation({ status: 'fulfillment_hold', payment_status: 'paid' }, [], []).tone, 'attention');
  assert.equal(orderConfirmation({ status: 'pending' }, [], []).tone, 'neutral');
});
