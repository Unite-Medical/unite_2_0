import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAdminDraft, planAdminOrderSubmission} from '../api/_lib/adminOrderDraft.js';
import {isDamonApprovedJacobeNet30, isInStockAutoApproval, orderApprovalGate} from '../api/_lib/orderApproval.js';
import {planOrderStock, planSubmissionFulfillment} from '../api/_lib/orderStock.js';
import {normalizeDropShipDraft, planDropShipTracking, sanitizeDropShipPoForVendor, shortageItems, shortageShipment, WAREHOUSE_SHIP_TO} from '../api/_lib/dropShip.js';
import {planShipmentExecution} from '../api/_lib/shipmentExecution.js';
import {planSplitAction} from '../api/_lib/splitFulfillment.js';
import {canUseOrderAction} from '../src/lib/operationalAccess.js';

const jacobe = {user_id: 'u_jacobe', email: 'jacobe@unitemedical.net', role: 'sales', name: 'Jacobe'};
const damon = {user_id: 'u_damon', email: 'damon@unitemedical.net', role: 'admin', name: 'Damon'};
const customer = {id: 'c1', name: 'Lux', company: 'Lux Health', email: 'buyer@lux.example', status: 'active', terms: 'net30', credit_limit: 50000};
const products = [{id: 'p1', variant_id: 'v1', name: 'Genobio 2-pack', sku: 'GENO-2', retail: 1000, cost: 400, status: 'active'}];
const input = {id: '12345678-1234-1234-1234-123456789012', customer_id: 'c1', payment_method: 'net30', lines: [{id: 'l1', product_id: 'p1', quantity: 15, unit_price: 1000}], shipping: 0, shipping_confirmed: true, tax: 0, tax_confirmed: true,
  shipping_address: {recipient: 'Receiving', company: 'Lux Health', address1: '10 Main St', city: 'Austin', province: 'TX', zip: '78701', country: 'US'}};
const draft = (actor = jacobe, patch = {}) => normalizeAdminDraft({input: {...input, ...patch}, customer, products, schedules: [], actor});
const stockOf = (onHand) => planOrderStock({items: [{sku: 'GENO-2', name: 'Genobio 2-pack', qty: 15}], inventory: [{id: 'inv1', sku: 'GENO-2', warehouse_id: 'wh_unite', on_hand: onHand, reserved: 0}]});
const at = new Date('2026-12-07T15:00:00Z');

test('stock check reports what the warehouse can ship and what is short', () => {
  assert.deepEqual(stockOf(10).lines[0], {sku: 'GENO-2', name: 'Genobio 2-pack', ordered: 15, available: 10, short: 5});
  assert.equal(stockOf(10).all_in_stock, false);
  assert.equal(stockOf(20).all_in_stock, true);
  assert.equal(stockOf(0).any_in_stock, false);
});

test('only Jacobe (or Damon) skips approval; everyone else still goes to Damon or Ashley', () => {
  const rep = {...jacobe, user_id: 'u_rep', email: 'rep@unitemedical.net'};
  assert.equal(planSubmissionFulfillment({draft: draft(), stock: stockOf(20), actor: jacobe}).mode, 'in_stock');
  assert.equal(planSubmissionFulfillment({draft: draft(damon), stock: stockOf(20), actor: damon}).mode, 'in_stock');
  assert.equal(planSubmissionFulfillment({draft: draft(rep), stock: stockOf(20), actor: rep}).mode, 'approval');
  assert.equal(planSubmissionFulfillment({draft: draft(), stock: stockOf(10), actor: jacobe}).mode, 'decision_required');
  assert.equal(planSubmissionFulfillment({draft: draft(), stock: stockOf(10), actor: jacobe, choice: {action: 'approval'}}).mode, 'approval');
  assert.equal(planSubmissionFulfillment({draft: {fulfillment_mode: 'vendor_drop_ship'}, stock: null, actor: jacobe}).mode, 'drop_ship');
  assert.throws(() => planSubmissionFulfillment({draft: draft(), stock: stockOf(0), actor: jacobe, choice: {action: 'split', destination: 'customer'}}), /Nothing on this order is in stock/);
  const allFromSupplier = planSubmissionFulfillment({draft: draft(), stock: stockOf(0), actor: jacobe, choice: {action: 'split', destination: 'warehouse'}});
  assert.equal(allFromSupplier.all_from_supplier, true);
  assert.deepEqual(allFromSupplier.shipment_plan.map((s) => [s.id, s.items, s.supply?.destination]), [['backorder', [{sku: 'GENO-2', qty: 15}], 'warehouse']]);
  assert.throws(() => planSubmissionFulfillment({draft: draft(), stock: stockOf(10), actor: jacobe, choice: {action: 'split', destination: 'moon'}}), /where the supplier ships/);
  assert.equal(canUseOrderAction(jacobe, 'stock_check'), true);
});

test('in-stock Jacobe orders over $10,000 are released without Damon, and edits void the auto-approval', () => {
  const plan = planAdminOrderSubmission(draft(), customer, jacobe, at, {autoApprove: true, approvalReason: 'In stock'});
  assert.ok(plan.order.total > 10000);
  assert.equal(plan.order.status, 'payment_pending');
  assert.equal(plan.invoice.status, 'open');
  assert.equal(plan.job.status, 'queued');
  assert.equal(isInStockAutoApproval(plan.order), true);
  assert.deepEqual(orderApprovalGate(plan.order), {ok: true});
  assert.equal(isDamonApprovedJacobeNet30(plan.order), true);
  assert.equal(orderApprovalGate({...plan.order, total: plan.order.total + 1}).reason, 'damon_approval_required');
  const pending = planAdminOrderSubmission(draft(), customer, jacobe, at);
  assert.equal(pending.order.approval.status, 'pending');
  assert.equal(isInStockAutoApproval(planAdminOrderSubmission(draft(damon), customer, damon, at, {autoApprove: true}).order), true);
  const rep = {...jacobe, user_id: 'u_rep', email: 'rep@unitemedical.net'};
  const forged = planAdminOrderSubmission(draft(rep), customer, rep, at, {autoApprove: true});
  assert.equal(isInStockAutoApproval(forged.order), false);
});

function splitOrder(destination) {
  const fulfillment = planSubmissionFulfillment({draft: draft(), stock: stockOf(10), actor: jacobe, choice: {action: 'split', destination}});
  const plan = planAdminOrderSubmission(draft(), customer, jacobe, at, {autoApprove: true, approvalPolicy: 'jacobe_split_shortage', shipmentPlan: fulfillment.shipment_plan});
  const po = normalizeDropShipDraft({order: plan.order, items: shortageItems(plan.order, plan.items), actor: jacobe, shortage: shortageShipment(plan.order), now: at});
  return {plan, po};
}

test('split reserves the in-stock 10 from the warehouse and drafts a supplier PO for only the missing 5', () => {
  const {plan, po} = splitOrder('warehouse');
  assert.deepEqual(plan.order.shipment_plan.map((s) => s.items), [[{sku: 'GENO-2', qty: 10}], [{sku: 'GENO-2', qty: 5}]]);
  assert.equal(orderApprovalGate(plan.order).ok, true);
  assert.equal(po.status, 'draft');
  assert.equal(po.po_type, 'backorder');
  assert.equal(po.warehouse_id, 'wh_unite');
  assert.equal(po.ship_to.address1, WAREHOUSE_SHIP_TO.address1);
  assert.deepEqual(po.line_items.map((l) => [l.sku, l.qty]), [['GENO-2', 5]]);
  assert.match(po.doc_number, /^BO-/);
  const vendorView = sanitizeDropShipPoForVendor({...po, status: 'sent'});
  assert.equal(vendorView.destination, 'warehouse');
  assert.equal(vendorView.packing_slip_available, false);
  assert.equal(JSON.stringify(vendorView).includes('Lux'), false);
});

test('a warehouse-bound shortage PO is received by Darren; supplier tracking does not mark the customer shipped', () => {
  const {plan, po} = splitOrder('warehouse');
  const result = planDropShipTracking({po: {...po, status: 'sent'}, order: plan.order, input: {carrier: 'ups', tracking_number: '1Z999AA10123456784', responder: 'Ford'}, source: 'vendor', now: at});
  assert.equal(result.ok, true);
  assert.equal(result.inbound, true);
  assert.equal(result.order_changed, false);
  assert.equal(result.shipment, null);
});

test('a customer-bound shortage PO ships its leg only; the order is shipped once the warehouse leg also ships', () => {
  const {plan, po} = splitOrder('customer');
  assert.equal(po.po_type, 'drop_ship');
  assert.equal(po.ship_to.address1, '10 Main St');
  const input = {carrier: 'ups', tracking_number: '1Z999AA10123456784', responder: 'Ford'};
  const first = planDropShipTracking({po: {...po, status: 'sent'}, order: plan.order, input, source: 'vendor', now: at});
  assert.equal(first.order_changed, true);
  assert.equal(first.order.status, 'payment_pending');
  assert.equal(first.order.shipment_plan.find((s) => s.id === 'backorder').status, 'shipped');
  const warehouseShipped = {...plan.order, shipment_plan: plan.order.shipment_plan.map((s) => (s.id === 'initial' ? {...s, status: 'shipped'} : s))};
  const done = planDropShipTracking({po: {...po, status: 'sent'}, order: warehouseShipped, input, source: 'vendor', now: at});
  assert.equal(done.order.status, 'shipped');
});

test('the shipment workspace never releases warehouse stock for the supplier leg or rewrites a supplier split', () => {
  const {plan} = splitOrder('customer');
  assert.equal(planShipmentExecution({order: plan.order, actor: damon, input: {expected_revision: 1, shipment_id: 'backorder'}}).reason, 'supplier_ships_direct');
  assert.equal(planSplitAction({order: plan.order, actor: damon, input: {action: 'save_plan'}}).reason, 'supplier_po_split');
});

test('a case SKU and its pack SKU share the same stock instead of counting it twice', () => {
  const stock = planOrderStock({
    items: [{sku: 'UMRA9-E02802-C', qty: 1}, {sku: 'UMRA9-E02802', qty: 100}],
    inventory: [{id: 'inv_pack', sku: 'UMRA9-E02802', warehouse_id: 'wh_unite', on_hand: 200, reserved: 0}],
    lots: [{id: 'lot_pack', product_sku: 'UMRA9-E02802', warehouse_id: 'wh_unite', lot_number: 'L1', expiration_date: '2028-01-01', qty_remaining: 200}],
  });
  assert.equal(stock.all_in_stock, false);
  assert.deepEqual(stock.lines.map((l) => [l.sku, l.available, l.short]), [['UMRA9-E02802-C', 1, 0], ['UMRA9-E02802', 56, 44]]);
});
