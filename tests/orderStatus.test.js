import test from 'node:test';
import assert from 'node:assert/strict';
import { fulfillmentStatusLabel, paymentStatusLabel } from '../src/lib/orderStatus.js';

test('order status labels are customer-friendly and tolerate unknown values', () => {
  assert.equal(paymentStatusLabel('paid'), 'Paid');
  assert.equal(paymentStatusLabel('invoiced'), 'Invoice sent');
  assert.equal(paymentStatusLabel('partially_paid'), 'Partially paid');
  assert.equal(fulfillmentStatusLabel('ready_to_ship'), 'Ready to ship');
  assert.equal(fulfillmentStatusLabel('in_transit'), 'In transit');
  assert.equal(fulfillmentStatusLabel('unknown_state'), 'Unknown State');
  assert.equal(paymentStatusLabel(''), 'Pending');
});
