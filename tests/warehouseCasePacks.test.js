import test from 'node:test';
import assert from 'node:assert/strict';
import { planPurchaseOrderReceipt } from '../api/wms/receive.js';
import { planOrderHandoff, planPaidOrderRelease } from '../api/_lib/orderLifecycle.js';
import { planPickScan } from '../api/_lib/pickScanning.js';
import { financialFingerprint } from '../api/_lib/financialDecisions.js';
import { mobileProduct, quantityFrom, resolveMobileBarcode } from '../api/_lib/warehouseMobile.js';
import { planRmaInspection } from '../api/returns/action.js';
import { db } from '../src/lib/db.js';
import { availability } from '../src/lib/wms/availability.js';
import { stockUnitForSku } from '../src/lib/wms/stockUnits.js';

const pack = 'UMRA9-E02802';
process.env.UNITE_ASHLEY_EMAIL = 'accounting@unitemedical.net';
const carton = 'UMRA9-E02802-C';
const warehouse = 'wh_case_test';
const now = new Date('2026-12-02T15:00:00Z');
const stock = { id: 'inv_case_test', sku: pack, warehouse_id: warehouse, on_hand: 288, reserved: 0 };
const early = { id: 'lot_case_early', product_sku: pack, warehouse_id: warehouse, qty_remaining: 144, lot_number: 'CASE-LOT-1', expiration_date: '2028-09-01' };
const late = { ...early, id: 'lot_case_late', lot_number: 'CASE-LOT-2', expiration_date: '2028-12-01' };
const paid = { id: 'case_test_order', payment_status: 'paid', total: 400, customer_id: 'test_customer' };
const caseLine = { id: 'carton_line', order_id: paid.id, sku: carton, qty: 1, unit_price: 300 };
const packLine = { id: 'pack_line', order_id: paid.id, sku: pack, qty: 3, unit_price: 10 };

test('receiving cases preserves the PO unit and records lot stock in 2-packs', () => {
  const products = [{ id: pack, sku: pack, variants: [{ sku: carton }] }];
  const po = { id: 'case_test_po', status: 'sent', line_items: [{ sku: carton, qty: 2, cost: 288 }] };
  const line = { sku: carton, qty: 2, lot_number: early.lot_number, expiration_date: early.expiration_date };
  const request = {
    po, products, now, session: { user_id: 'tester', role: 'warehouse_operator' },
    body: { ref_type: 'purchase_order', ref_id: po.id, warehouse_id: warehouse, idempotency_key: 'case-receipt-test', lines: [line] },
  };
  const plan = planPurchaseOrderReceipt(request);
  assert.equal(plan.ok, true);
  assert.equal(plan.received, 2);
  assert.equal(plan.updated_po.line_items[0].accepted_qty, 2);
  assert.deepEqual(plan.receipt.lines[0], {
    sku: carton, qty: 2, lot_id: plan.lots[0].id, inventory_sku: pack, inventory_qty: 288, unit_cost: 288,
  });
  assert.equal(plan.movements[0].sku, pack);
  assert.equal(plan.movements[0].qty_delta, 288);
  assert.equal(plan.lots[0].qty_remaining, 288);
  assert.equal(plan.lots[0].unit_cost, 2);
  assert.equal(plan.lots[0].expiration_date, early.expiration_date);
  assert.equal(planPurchaseOrderReceipt({ ...request, body: { ...request.body, lines: [{ ...line, expiration_date: '2028-02-30' }] } }).reason, 'verified_lot_and_expiration_required');
});

test('case and pack orders share stock, ship FEFO, and return in the original sale unit', () => {
  const released = planPaidOrderRelease({ order: paid, items: [caseLine, packLine], inventory: [stock], lots: [late, early], now });
  assert.equal(released.ok, true);
  assert.equal(released.inventory[0].reserved, 147);
  assert.deepEqual(released.reservations.map(row => [row.sku, row.inventory_sku, row.qty]), [
    [carton, pack, 144], [pack, pack, 3],
  ]);
  assert.equal(planPaidOrderRelease({
    order: { ...paid, id: 'another_order' }, items: [caseLine], inventory: released.inventory, lots: [early, late], now,
  }).shortfall, 1);

  const pick = planPickScan({
    order: released.order, item: caseLine, reservations: released.reservations, lots: [early, late],
    barcodeResolution: { ok: true, sku: carton }, actorId: 'tester', now,
    body: { warehouse_id: warehouse, lot_id: early.id, idempotency_key: 'case-pick-test', scan_count: 1 },
  });
  assert.equal(pick.complete, true);
  assert.equal(pick.event.units_verified, 144);
  assert.equal(pick.event.sku, pack);

  const ready = { ...released.order, status: 'ready_to_ship' };
  const handoff = planOrderHandoff({
    order: { ...ready, finance_release: {
      actor_id: 'finance', actor_email: process.env.UNITE_ASHLEY_EMAIL,
      reference: 'verified-payment-test', fingerprint: financialFingerprint(ready, 'release'),
    } },
    shipment: { id: 'test_case_label', status: 'label_created' }, reservations: released.reservations,
    inventory: released.inventory, lots: [late, early], pickScans: [pick.event],
    actorId: 'tester', handoffReference: 'test-case-handoff', now,
  });
  assert.equal(handoff.ok, true, handoff.reason);
  assert.equal(handoff.inventory[0].on_hand, 141);
  assert.equal(handoff.inventory[0].reserved, 0);
  assert.deepEqual(handoff.genealogy.map(row => [row.ordered_sku, row.product_sku, row.lot_number, row.qty]), [
    [carton, pack, early.lot_number, 144], [pack, pack, late.lot_number, 3],
  ]);
  const returnLine = { order_item_id: caseLine.id, sku: carton, qty: 1, lot_id: early.id };
  const result = planRmaInspection({
    rma: { id: 'rma_case_test', order_id: paid.id, status: 'quarantined', items: [returnLine] },
    orderItems: [caseLine, packLine], lots: handoff.lots, inventory: handoff.inventory, genealogy: handoff.genealogy,
    acceptedItems: [returnLine], disposition: 'restock_sellable', actorId: 'admin', actorRole: 'admin', now,
  });
  assert.equal(result.ok, true);
  assert.equal(result.rma.merchandise_value, 300);
  assert.equal(result.movements[0].sku, pack);
  assert.equal(result.movements[0].qty_delta, 144);
  assert.equal(result.inventory[0].on_hand, 285);
});

test('case stock cannot combine partial quantities across warehouses or bypass old balances', () => {
  const input = { order: paid, items: [caseLine], inventory: [stock], lots: [early, late], now };
  const elsewhere = 'wh_case_other';
  const partial = planPaidOrderRelease({
    ...input, inventory: [{ ...stock, on_hand: 100 }, { ...stock, id: 'other_inv', warehouse_id: elsewhere, on_hand: 100 }],
    lots: [{ ...early, qty_remaining: 100 }, { ...late, warehouse_id: elsewhere, qty_remaining: 100 }],
  });
  assert.equal(partial.reason, 'allocation_shortfall');
  assert.equal(partial.shortfall, 1);
  const legacy = { id: 'legacy_inventory', sku: carton, warehouse_id: warehouse, on_hand: 2, reserved: 1 };
  const legacyHold = { id: 'legacy_hold', order_id: paid.id, order_item_id: caseLine.id, warehouse_id: warehouse, inventory_sku: carton, status: 'held', qty: 1 };
  assert.equal(planPaidOrderRelease({ ...input, inventory: [stock, legacy] }).reason, 'case_stock_reconciliation_required');
  assert.equal(planPaidOrderRelease({ ...input, inventory: [stock, legacy], reservations: [legacyHold] }).idempotent, true);
  const pick = planPickScan({
    order: { ...paid, status: 'ready_to_ship' }, item: caseLine, reservations: [legacyHold],
    barcodeResolution: { ok: true, sku: carton }, actorId: 'tester', now,
    body: { warehouse_id: warehouse, idempotency_key: 'legacy-case-pick-test', scan_count: 1 },
  });
  assert.equal(pick.event.units_verified, 1);
  assert.equal(planPaidOrderRelease({ ...input, lots: [] }).reason, 'allocation_shortfall');
});

test('warehouse counts and availability use verified packs per case', () => {
  const products = [{ id: pack, sku: pack, variants: [{ sku: carton, barcode: '20810143620126' }] }];
  assert.equal(resolveMobileBarcode('20810143620126', products).product.sku, carton);
  const count = { cases: 37, eaches: 0, units_per_case: 144 };
  assert.equal(quantityFrom(count, mobileProduct(products[0])).units, 5328);
  assert.equal(quantityFrom({ ...count, units_per_case: 288, pack_confirmed: true }, mobileProduct(products[0])).reason, 'verified_case_size_mismatch');
  db.insert('inventory', { ...stock, reserved: 1 });
  db.insert('lots', early);
  db.insert('lots', late);
  assert.equal(availability.onHand(carton, warehouse), 2);
  assert.equal(availability.availableToPromise(pack, warehouse), 287);
  assert.equal(availability.availableToPromise(carton, warehouse), 1);
});

test('stock unit lookup without a SKU stays a single unit', () => {
  assert.deepEqual(stockUnitForSku(undefined), { sku: undefined, unitsPerSaleUnit: 1 });
  assert.deepEqual(stockUnitForSku('UMRA9-E02802-C'), { sku: pack, unitsPerSaleUnit: 144 });
});
