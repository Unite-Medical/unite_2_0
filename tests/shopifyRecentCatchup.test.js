import test from 'node:test';
import assert from 'node:assert/strict';
import { planShopifyCatchup } from '../api/_lib/shopifyCatchup.js';

const retrievedAt = '2026-10-22T12:00:00Z';
function order(id, number) {
  return {
    id,
    name: `#${number}`,
    customer: { id: '2001', first_name: 'Recent' },
    created_at: '2026-10-21T20:00:00Z',
    updated_at: retrievedAt,
    currency: 'USD',
    current_total_price: '45.00',
    current_subtotal_price: '40.00',
    current_total_tax: '0.00',
    total_outstanding: '0.00',
    line_items: [{
      id: '3001',
      variant_id: '4001',
      product_id: '5001',
      price: '25.00',
      quantity: 2,
      current_quantity: 2,
      fulfillable_quantity: 2,
      total_discount: '10.00',
      discount_allocations: [{ amount: '10.00' }],
    }],
    fulfillments: [],
    refunds: [],
  };
}

function oneOrderPlan(sourceOrder, products = []) {
  return planShopifyCatchup({
    allowedIds: [sourceOrder.id],
    sourceOrders: [sourceOrder],
    customers: [{ id: '2001', name: 'Recent customer' }],
    products,
    runId: 'recent-run',
    retrievedAt,
    actor: { user_id: 'local-script' },
    baselinePlanHash: 'a'.repeat(64),
    scope: { kind: 'recent', expectedCount: 1 },
  });
}

function recentPlan(count) {
  const ids = Array.from({ length: count }, (_, index) => String(1001 + index));
  return planShopifyCatchup({
    allowedIds: ids,
    sourceOrders: ids.map((id, index) => order(id, 3102 + index)),
    customers: [{ id: '2001', name: 'Recent customer' }],
    products: [{ id: '4001', variant_id: '4001', product_id: '5001', sku: 'RECENT-SKU', retail: 999 }],
    runId: 'recent-run',
    retrievedAt,
    actor: { user_id: 'local-script' },
    baselinePlanHash: 'a'.repeat(64),
    scope: { kind: 'recent', expectedCount: count },
  });
}

test('recent scope accepts 1 and 250 orders and threads the recent import kind', () => {
  const one = recentPlan(1);
  assert.equal(one.counts.insert, 1);
  assert.equal(one.inserts[0].data.catchup_import.kind, 'shopify_recent_catchup_v1');
  assert.equal(one.inserts[0].data.historical, true);
  assert.equal(one.inserts[0].data.financial_status, 'payment_review_needed');
  assert.equal(one.inserts[0].data.payment_reconciliation_status, 'pending_quickbooks');

  const max = recentPlan(250);
  assert.equal(max.counts.insert, 250);
  assert.ok(max.inserts.every(row => row.data.catchup_import.kind === 'shopify_recent_catchup_v1'));
});

test('recent scope rejects zero and more than 250 orders', () => {
  assert.throws(() => recentPlan(0), /invalid_catchup_scope/);
  assert.throws(() => recentPlan(251), /invalid_catchup_scope/);
});

test('maps a Shopify line with no product or variant IDs as a custom line', () => {
  const sourceOrder = order('1001', 3102);
  sourceOrder.line_items = [{
    ...sourceOrder.line_items[0],
    product_id: null,
    variant_id: null,
    title: 'Shoe Cover Sample',
    name: 'Shoe Cover Sample',
    sku: '',
    price: '3.25',
    total_discount: '0.00',
    discount_allocations: [],
  }];
  const plan = oneOrderPlan(sourceOrder);
  assert.equal(plan.counts.insert, 1);
  const line = plan.inserts[0].data.lines[0];
  assert.equal(line.custom, true);
  assert.equal(line.product_id, null);
  assert.equal(line.variant_id, null);
  assert.equal(line.sku, '');
  assert.equal(line.name, 'Shoe Cover Sample');
  assert.equal(line.quantity, 2);
  assert.equal(line.unit_price, 3.25);
  assert.equal(line.retail, 3.25);
});

test('continues to block a variant-backed line when its variant is unmapped', () => {
  const sourceOrder = order('1001', 3102);
  const plan = oneOrderPlan(sourceOrder);
  assert.equal(plan.conflicts[0].reason, 'missing_variant_mapping');
});
