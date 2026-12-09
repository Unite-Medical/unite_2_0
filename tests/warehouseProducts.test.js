import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWarehouseProducts } from '../api/_lib/wms.js';
import { trackingPolicyForProduct } from '../src/lib/productTracking.js';
import { planPurchaseOrderReceipt } from '../api/wms/receive.js';

const catalog = [
  { id: '45649979965606', sku: 'ACT21002-1 OTC 1', name: 'CorDx TyFast Flu A/B & COVID-19 | 1 Test', barcode: '850042559529', status: 'active' },
  { id: 'old', sku: 'OLD-1', name: 'Gone', status: 'archived' },
  { id: 'dup', sku: 'GLV-100', name: 'Store glove', status: 'active' },
];
const legacy = [{ id: 'GLV-100', sku: 'GLV-100', name: 'Glove', lot_required: true }];

test('store catalog SKUs join the warehouse product list; legacy rows win and archived items stay out', () => {
  const merged = mergeWarehouseProducts(legacy, catalog);
  assert.deepEqual(merged.map((p) => p.sku), ['GLV-100', 'ACT21002-1 OTC 1']);
  assert.equal(merged[0].lot_required, true);
  assert.equal(merged[1].upc, '850042559529');
});

test('a supplier PO for a store-catalog SKU can be received at the warehouse', () => {
  const po = { id: 'po_ds_test', doc_number: 'BO-TEST', status: 'sent', po_type: 'backorder', warehouse_id: 'wh_unite', line_items: [{ sku: 'ACT21002-1 OTC 1', name: 'TyFast', qty: 9000, received_qty: 0 }] };
  const body = { ref_type: 'purchase_order', ref_id: po.id, warehouse_id: 'wh_unite', idempotency_key: 'catalog-receipt-0001', lines: [{ sku: 'ACT21002-1 OTC 1', qty: 9000, lot_number: 'LOT1', expiration_date: '2028-01-31', capture_method: 'scan' }] };
  const session = { user_id: 'darren', role: 'warehouse_operator' };
  assert.equal(planPurchaseOrderReceipt({ po, products: legacy, body, session }).reason, 'product_not_found');
  const plan = planPurchaseOrderReceipt({ po, products: mergeWarehouseProducts(legacy, catalog), body, session });
  assert.equal(plan.ok, true, plan.reason);
});

test('a catalog case SKU that is a legacy pack variant keeps the legacy product; other variant SKUs still join', () => {
  const legacy = [{ id: 'p1', sku: 'UMRA9-E02802', variants: [{ sku: 'UMRA9-E02802-C' }, { sku: 'OTHER-VARIANT' }] }];
  const merged = mergeWarehouseProducts(legacy, [
    { sku: 'UMRA9-E02802-C', name: 'Case', status: 'active' },
    { sku: 'OTHER-VARIANT', name: 'Other', status: 'active' },
  ]);
  assert.deepEqual(merged.map((p) => p.sku), ['UMRA9-E02802', 'OTHER-VARIANT']);
});

test('store SKU matching a non-case legacy variant keeps the legacy tracking policy', () => {
  const legacy = [{ id: 'p1', sku: 'GLOVE-BOX', lot_tracking: 'required', expiration_tracking: 'required', variants: [{ sku: 'GLOVE-CASE-X' }] }];
  const merged = mergeWarehouseProducts(legacy, [{ sku: 'GLOVE-CASE-X', name: 'Glove case', status: 'active' }]);
  const row = merged.find((p) => p.sku === 'GLOVE-CASE-X');
  assert.equal(row.lot_tracking, 'required');
  assert.equal(row.expiration_tracking, 'required');
  assert.equal(trackingPolicyForProduct(row).lot, 'required');
});
