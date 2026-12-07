import test from 'node:test';
import assert from 'node:assert/strict';
import { planOrderApproval, publicOrderApproval } from '../api/_lib/orderApproval.js';
import { orderConfirmation } from '../src/lib/orderConfirmation.js';

test('a checkout awaiting payment does not show an invoice or tracking placeholders', () => {
  const order = { status: 'payment_pending', payment_status: 'pending', eta: '2027-01-12' };
  const details = orderConfirmation(order, [], [{ carrier: 'fedex', tracking_number: ' ' }]);
  assert.match(details.message, /awaiting payment.*Contact your rep/);
  assert.equal(details.paymentUrl, undefined);
  assert.equal(details.invoiceId, undefined);
  assert.equal(details.tracking, null);
});

test('an issued invoice and payment link can be shown before fulfillment', () => {
  const order = { status: 'payment_pending', payment_status: 'pending' };
  const invoice = { id: 'inv-1', status: 'open', payment_url: 'https://example.test/pay' };
  const details = orderConfirmation(order, [invoice], []);
  assert.match(details.message, /Complete payment/);
  assert.equal(details.paymentUrl, invoice.payment_url);
  assert.equal(details.invoiceId, invoice.id);
  assert.equal(details.tracking, null);
});

test('the server approval projection takes precedence over the checkout payment hold', () => {
  const order = { id: 'order-1', status: 'payment_pending', payment_status: 'pending', total: 10001 };
  const { approval_required, approval_status } = publicOrderApproval(order);
  assert.deepEqual({ approval_required, approval_status }, { approval_required: true, approval_status: null });
  const details = orderConfirmation({ ...order, approval_required, approval_status, payment_url: 'https://example.test/pay' }, [], []);
  assert.match(details.message, /awaiting approval/);
  assert.equal(details.paymentUrl, undefined);

  const { order: approved } = planOrderApproval({
    order, action: 'approve', reason: 'Reviewed',
    actor: { role: 'admin', email: 'damon@unitemedical.net', user_id: 'approver' },
  });
  assert.deepEqual(publicOrderApproval(approved), { approval_required: false, approval_status: 'approved' });
  assert.match(orderConfirmation({ ...approved, ...publicOrderApproval(approved) }, [], []).message, /awaiting payment/);
});

test('an invoice staged for approval is not an issued invoice', () => {
  const order = { status: 'pending_approval', payment_status: 'unpaid' };
  const invoice = { id: 'inv-1', status: 'awaiting_approval', payment_url: 'https://example.test/pay' };
  const details = orderConfirmation(order, [invoice], []);
  assert.match(details.message, /awaiting approval/);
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
    assert.equal(details.paymentUrl, undefined);
    assert.equal(details.tracking, null);
  }
});

test('tracking uses a shipment with a tracking number, or real order-level tracking', () => {
  const order = { status: 'ready_to_ship', payment_status: 'terms_approved', tracking_number: 'order-tracking' };
  const shipment = { tracking_number: 'parcel-123', carrier: 'fedex', eta: '2027-01-12' };
  const invoice = { id: 'inv-123', status: 'open' };
  const details = orderConfirmation(order, [invoice], [{ tracking_number: null }, shipment]);
  assert.match(details.message, /ready to ship/);
  assert.equal(details.invoiceId, 'inv-123');
  assert.deepEqual(details.tracking, { number: 'parcel-123', carrier: 'fedex', eta: '2027-01-12' });
  assert.equal(orderConfirmation(order, [], []).tracking.number, 'order-tracking');
});
