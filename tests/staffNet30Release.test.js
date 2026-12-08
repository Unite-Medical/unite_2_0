import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrderApprovalHandler } from '../api/admin/order-approvals.js';
import { releasePaidOrder } from '../api/_lib/orderLifecycle.js';
import { planOrderApproval } from '../api/_lib/orderApproval.js';
import { readyToShipOrders } from '../api/_lib/orderShipping.js';

const damon = { user_id: 'damon', role: 'admin', email: 'damon@unitemedical.net' };
const pending = {
  id: 'test_order', customer_id: 'org', commerce_order_id: 'commerce_order',
  commerce_customer_id: 'commerce_customer', order_source: 'admin',
  status: 'pending_approval', payment_method: 'net30', payment_status: 'unpaid',
  total: 100, totals_verified: true,
  approval: { status: 'pending', requested_by: 'jacobe@unitemedical.net', requested_at: '2026-11-29T00:00:00Z' },
};

async function decide(order, { action = 'approve', actor = damon, releaseOrder, conflict = false } = {}) {
  let savedOrder = order;
  const sql = async () => [{ data: savedOrder }];
  sql.transaction = async (build) => {
    const [approval] = build((_query, ...params) => params);
    if (conflict) return [[]];
    savedOrder = JSON.parse(approval[0]);
    return [[{ id: order.id }]];
  };
  const handler = createOrderApprovalHandler({
    getSql: () => sql,
    authorize: async () => ({ ok: true, session: actor }),
    syncAccounting: async () => ({ status: 'synced' }),
    releaseOrder: (...params) => releaseOrder(savedOrder, ...params),
  });
  const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  await handler({ method: 'POST', body: { action, reason: 'Order reviewed', order_id: order.id } }, res);
  return res;
}

test('Damon approval commits before reserving a Jacobe Net 30 order; a stock race is retried once', async () => {
  let attempts = 0;
  const res = await decide(pending, { releaseOrder: async (order, _sql, id, options) => {
    assert.equal(order.approval.status, 'approved');
    assert.equal(order.status, 'payment_pending');
    assert.equal(id, order.id);
    assert.deepEqual(options, { actorId: damon.user_id, approvedStaffNet30: true });
    attempts++;
    return attempts === 1 ? { ok: false, reason: 'inventory_changed_retry' } : { ok: true };
  } });
  assert.equal(res.statusCode, 200);
  assert.equal(attempts, 2);
  assert.deepEqual(res.body.warehouse_release, { status: 'released' });
  assert.equal(res.body.accounting.status, 'synced');
});

test('release failure reports a warehouse exception after approval has succeeded', async () => {
  const res = await decide(pending, { releaseOrder: async () => { throw new Error('temporary database failure'); } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.approval.status, 'approved');
  assert.equal(res.body.warehouse_release.status, 'needs_review');
  assert.equal(res.body.accounting.status, 'synced');
});

test('rejecting, losing the approval write, or approving other orders leaves the existing workflow in place', async () => {
  const releaseOrder = () => assert.fail('No reservation should be attempted');
  assert.equal((await decide(pending, { action: 'reject', releaseOrder })).body.warehouse_release, null);
  assert.equal((await decide(pending, { conflict: true, releaseOrder })).statusCode, 409);
  assert.equal((await decide({ ...pending, payment_method: 'ach' }, { releaseOrder })).body.warehouse_release, null);
  assert.equal((await decide({ ...pending, approval: { ...pending.approval, requested_by: 'other@example.test' } }, { releaseOrder })).body.warehouse_release, null);
});

test('rejecting a pending order cancels its unsent supplier PO draft; approving does not', async () => {
  async function writes(action) {
    let texts = [];
    const sql = async () => [{ data: pending }];
    sql.transaction = async (build) => {
      texts = build((query) => query.join('?'));
      return [[{ id: pending.id }]];
    };
    const handler = createOrderApprovalHandler({ getSql: () => sql, authorize: async () => ({ ok: true, session: damon }), syncAccounting: async () => ({ status: 'synced' }), releaseOrder: async () => ({ ok: true }) });
    const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
    await handler({ method: 'POST', body: { action, reason: 'Customer cancelled', order_id: pending.id } }, res);
    assert.equal(res.body.ok, true);
    return texts.filter(text => text.includes("tbl='purchase_orders'"));
  }
  const rejected = await writes('reject');
  assert.equal(rejected.length, 1);
  assert.match(rejected[0], /data->>'source'='drop_ship' AND data->>'status'='draft'/);
  assert.deepEqual(await writes('approve'), []);
});

function releaseFixture(order, { limit = 500, stock = 10, reservations = [] } = {}) {
  let writes = [];
  const tables = {
    orders: [order],
    commerce_customers: [{ terms: 'net30', credit_limit: limit }],
    order_items: [{ id: 'item', order_id: order.id, sku: 'test_sku', qty: 2 }],
    inventory: [{ id: 'inventory', sku: 'test_sku', warehouse_id: 'warehouse', on_hand: stock, reserved: 0 }],
    reservations,
  };
  const sql = async (query, table) => {
    const name = query[0].includes("tbl='commerce_customers'") ? 'commerce_customers' : table;
    return (tables[name] || []).map(data => ({ data }));
  };
  sql.transaction = async (build) => {
    writes = build((query, ...values) => ({ text: query.join('?'), values }));
    return writes.map(write => write.text.includes('UPDATE um_rows SET data=?::jsonb') && write.text.includes("WHERE tbl='orders'")
      ? [{ id: order.id }] : []);
  };
  return { sql, writes: () => writes };
}

function approved() {
  return planOrderApproval({ order: pending, actor: damon, action: 'approve', reason: 'Order reviewed' }).order;
}

test('Net 30 release persists approval of terms with the reservation and makes the order visible to Darren', async () => {
  const order = approved();
  const fixture = releaseFixture(order);
  assert.equal((await releasePaidOrder(fixture.sql, order.id)).reason, 'payment_not_released');
  const result = await releasePaidOrder(fixture.sql, order.id, { approvedStaffNet30: true });
  assert.equal(result.order.payment_status, 'terms_approved');
  assert.equal(result.order.status, 'inventory_reserved');
  assert.equal(result.reservations[0].qty, 2);
  assert.equal(result.inventory[0].reserved, 2);
  const update = fixture.writes().find(write => write.text.includes("WHERE tbl='orders'"));
  assert.equal(JSON.parse(update.values[0]).payment_status, 'terms_approved');
  assert.match(update.text, /customer\.data=\?::jsonb/);
  assert.deepEqual(readyToShipOrders({ orders: [result.order] }).map(row => row.id), [order.id]);

  const retry = releaseFixture(result.order, { reservations: result.reservations });
  assert.equal((await releasePaidOrder(retry.sql, order.id, { approvedStaffNet30: true })).idempotent, true);
  assert.deepEqual(retry.writes(), []);
});

test('credit, stock, split shipments and order holds leave an approved order out of Ready to ship', async () => {
  for (const [patch, fixtureOptions, reason] of [
    [{}, { limit: 99 }, 'net30_credit_review_required'],
    [{}, { stock: 1 }, 'allocation_shortfall'],
    [{ shipment_plan: [{}, {}] }, {}, 'use_shipment_workspace'],
    [{ credit_hold: true }, {}, 'other_order_holds_remain'],
    [{ fulfillment_blocked: true }, {}, 'other_order_holds_remain'],
    [{ total: 99 }, {}, 'review_approved_net30_order'],
  ]) {
    const order = { ...approved(), ...patch };
    const fixture = releaseFixture(order, fixtureOptions);
    const result = await releasePaidOrder(fixture.sql, order.id, { approvedStaffNet30: true });
    assert.equal(result.reason, reason);
    assert.deepEqual(fixture.writes(), []);
    assert.deepEqual(readyToShipOrders({ orders: [order] }), []);
  }
});
