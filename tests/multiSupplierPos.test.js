import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAdminDraft, planAdminOrderSubmission} from '../api/_lib/adminOrderDraft.js';
import {planOrderStock, planSubmissionFulfillment} from '../api/_lib/orderStock.js';
import {buildQboDropShipPo, dropShipIssues, dropShipMargin, normalizeDropShipDraft, planDropShipTracking, planSupplierPos, QBO_FREIGHT_KEY, shortageItems, shortagePoId, shortageShipment, WAREHOUSE_SHIP_TO} from '../api/_lib/dropShip.js';
import {planSupplierStockHold} from '../api/_lib/supplierStockHold.js';
import {planShipmentExecution} from '../api/_lib/shipmentExecution.js';
import {shippedParts} from '../api/_lib/shipmentInvoicing.js';
import {hasPlannedShipments} from '../api/_lib/shipmentPlanShape.js';

const jacobe = {user_id: 'u_jacobe', email: 'jacobe@unitemedical.net', role: 'sales', name: 'Jacobe'};
const customer = {id: 'c1', name: 'Arc', company: 'Arc Herkimer', email: 'buyer@arc.example', status: 'active', terms: 'net30', credit_limit: 500000};
const products = [
  {id: 'p1', variant_id: 'v1', name: 'TyFast 1 test', sku: 'TYF-1', retail: 5.45, cost: 3, status: 'active'},
  {id: 'p2', variant_id: 'v2', name: 'Genabio 2-pack', sku: 'GEN-2', retail: 9, cost: 5, status: 'active'},
];
const vendors = [
  {id: 'v_cordx', name: 'CorDx', email: 'po@cordx.example', status: 'approved', payment_terms: 'Net 30'},
  {id: 'v_gen', name: 'Genabio', email: 'po@genabio.example', status: 'approved', payment_terms: 'Prepaid'},
];
const input = {id: '12345678-1234-1234-1234-123456789012', customer_id: 'c1', payment_method: 'net30', po_number: 'PO251557',
  lines: [{id: 'l1', product_id: 'p1', quantity: 9000, unit_price: 5.45}, {id: 'l2', product_id: 'p2', quantity: 100, unit_price: 9}],
  shipping: 900, shipping_confirmed: true, tax: 0, tax_confirmed: true,
  shipping_address: {recipient: 'Receiving', company: 'Arc Herkimer', address1: '10 Main St', city: 'Herkimer', province: 'NY', zip: '13350', country: 'US'}};
const at = new Date('2026-12-08T15:00:00Z');
const draft = (patch = {}) => normalizeAdminDraft({input: {...input, ...patch}, customer, products, schedules: [], actor: jacobe});
const noStock = planOrderStock({items: [{sku: 'TYF-1', name: 'TyFast', qty: 9000}, {sku: 'GEN-2', name: 'Genabio', qty: 100}], inventory: []});

function zeroStockOrder() {
  const fulfillment = planSubmissionFulfillment({draft: draft(), stock: noStock, actor: jacobe, choice: {action: 'split', destination: 'warehouse'}});
  const plan = planAdminOrderSubmission(draft(), customer, jacobe, at, {autoApprove: true, approvalPolicy: 'jacobe_split_shortage', shipmentPlan: fulfillment.shipment_plan});
  return {fulfillment, plan, order: plan.order, items: shortageItems(plan.order, plan.items)};
}
const lineFor = (items, sku, patch) => ({order_item_id: items.find((i) => i.sku === sku).id, ...patch});

test('zero stock: everything is bought from suppliers for the warehouse, in one planned shipment', () => {
  const {fulfillment, order} = zeroStockOrder();
  assert.equal(fulfillment.mode, 'split');
  assert.equal(fulfillment.all_from_supplier, true);
  assert.equal(order.shipment_plan.length, 1);
  assert.equal(hasPlannedShipments(order), true);
  assert.deepEqual(shortageShipment(order).items, [{sku: 'TYF-1', qty: 9000}, {sku: 'GEN-2', qty: 100}]);
});

test('two suppliers get two warehouse-bound POs, each with only its own lines', () => {
  const {order, items} = zeroStockOrder();
  const {writes, cancels} = planSupplierPos({order, items, vendors, actor: jacobe, shortage: shortageShipment(order), now: at, input: {
    lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx', cost: 3.1}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen', cost: 4.5})],
    freight_by_vendor: {v_gen: 40},
  }});
  assert.equal(cancels.length, 0);
  assert.equal(writes.length, 2);
  const [cordx, gen] = writes.map((w) => w.po);
  assert.equal(cordx.id, shortagePoId(order.id));
  assert.equal(gen.id, shortagePoId(order.id, 2));
  assert.notEqual(cordx.doc_number, gen.doc_number);
  assert.deepEqual(cordx.line_items.map((l) => [l.sku, l.qty]), [['TYF-1', 9000]]);
  assert.deepEqual(gen.line_items.map((l) => [l.sku, l.qty]), [['GEN-2', 100]]);
  for (const po of [cordx, gen]) {
    assert.equal(po.po_type, 'backorder');
    assert.equal(po.destination, 'warehouse');
    assert.equal(po.warehouse_id, 'wh_unite');
    assert.equal(po.ship_to.address1, WAREHOUSE_SHIP_TO.address1);
    assert.deepEqual(dropShipIssues(po, {vendor: vendors.find((v) => v.id === po.vendor_id), order}), []);
  }
  assert.equal(cordx.payment_terms, 'Net 30');
  assert.equal(gen.payment_terms, 'Prepaid');
  assert.equal(gen.supplier_freight, 40);
  assert.equal(gen.total_cost, 490);
  assert.equal(cordx.supplier_freight, 0);
});

test('moving every line to one supplier cancels the other draft; approved POs keep their lines', () => {
  const {order, items} = zeroStockOrder();
  const shortage = shortageShipment(order);
  const first = planSupplierPos({order, items, vendors, actor: jacobe, shortage, now: at, input: {lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx'}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen'})]}}).writes.map((w) => w.po);
  const merged = planSupplierPos({order, items, pos: first, vendors, actor: jacobe, shortage, now: at, input: {lines: [lineFor(items, 'GEN-2', {vendor_id: 'v_cordx'})]}});
  assert.equal(merged.writes.length, 1);
  assert.equal(merged.writes[0].po.id, first[0].id);
  assert.equal(merged.writes[0].po.line_items.length, 2);
  assert.deepEqual(merged.cancels.map((c) => [c.po.id, c.po.status]), [[first[1].id, 'cancelled']]);

  const sent = [{...first[0], status: 'sent'}, first[1]];
  assert.throws(() => planSupplierPos({order, items, pos: sent, vendors, actor: jacobe, shortage, now: at, input: {lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_gen'})]}}), /already on an approved supplier PO/);
  const rest = planSupplierPos({order, items, pos: sent, vendors, actor: jacobe, shortage, now: at, input: {lines: [lineFor(items, 'GEN-2', {vendor_id: 'v_gen', cost: 4})]}});
  assert.deepEqual(rest.writes.map((w) => [w.po.id, w.po.line_items.map((l) => l.sku)]), [[first[1].id, ['GEN-2']]]);
});

test('each warehouse PO is tracked separately and never marks the customer order shipped or invoiced', () => {
  const {order, items} = zeroStockOrder();
  const [cordx] = planSupplierPos({order, items, vendors, actor: jacobe, shortage: shortageShipment(order), now: at, input: {lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx'}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen'})]}}).writes.map((w) => w.po);
  const result = planDropShipTracking({po: {...cordx, status: 'sent'}, order, input: {carrier: 'ups', tracking_number: '1Z999AA10123456784', responder: 'CorDx'}, now: at});
  assert.equal(result.inbound, true);
  assert.equal(result.order_changed, false);
  assert.equal(result.shipment, null);
  assert.deepEqual(shippedParts({order, items: zeroStockOrder().plan.items}), []);
});

test('zero-stock orders bill the order freight on their supplier shipment once it ships to the customer', () => {
  const {order, plan} = zeroStockOrder();
  const shipped = {...order, shipment_plan: order.shipment_plan.map((s) => ({...s, status: 'shipped', shipped_at: at.toISOString()}))};
  const parts = shippedParts({order: shipped, items: plan.items});
  assert.equal(parts.length, 1);
  assert.equal(parts[0].freight, Number(order.freight));
  assert.ok(Number(order.freight) > 0);
});

test('a split order sending its missing stock to the customer stays with one supplier', () => {
  const stock = planOrderStock({items: [{sku: 'TYF-1', name: 'TyFast', qty: 9000}, {sku: 'GEN-2', name: 'Genabio', qty: 100}], inventory: [{id: 'inv1', sku: 'TYF-1', warehouse_id: 'wh_unite', on_hand: 10, reserved: 0}]});
  const fulfillment = planSubmissionFulfillment({draft: draft(), stock, actor: jacobe, choice: {action: 'split', destination: 'customer'}});
  const plan = planAdminOrderSubmission(draft(), customer, jacobe, at, {autoApprove: true, approvalPolicy: 'jacobe_split_shortage', shipmentPlan: fulfillment.shipment_plan});
  const items = shortageItems(plan.order, plan.items);
  assert.throws(() => planSupplierPos({order: plan.order, items, vendors, actor: jacobe, shortage: shortageShipment(plan.order), now: at, input: {lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx'}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen'})]}}), /same supplier/);
});

test('drop-ship orders can use several suppliers; the order ships when the last supplier ships', () => {
  const plan = planAdminOrderSubmission(draft({fulfillment_mode: 'vendor_drop_ship'}), customer, jacobe, at, {autoApprove: true});
  const order = {...plan.order, fulfillment_mode: 'vendor_drop_ship'};
  const items = plan.items;
  const [a, b] = planSupplierPos({order, items, vendors, actor: jacobe, now: at, input: {lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx', cost: 3}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen', cost: 4})]}}).writes.map((w) => ({...w.po, status: 'sent'}));
  assert.notEqual(a.id, b.id);
  assert.equal(a.po_type, 'drop_ship');
  assert.equal(b.ship_to.city, 'Herkimer');
  const first = planDropShipTracking({po: a, order, siblings: [a, b], input: {carrier: 'ups', tracking_number: '1Z999AA10123456784', responder: 'CorDx'}, now: at});
  assert.equal(first.order_changed, true);
  assert.notEqual(first.order.status, 'shipped');
  assert.ok(first.shipment);
  const second = planDropShipTracking({po: b, order: first.order, siblings: [first.purchase_order, b], input: {carrier: 'ups', tracking_number: '1Z999AA10123456793', responder: 'Genabio'}, now: at});
  assert.equal(second.order.status, 'shipped');
  const parts = shippedParts({order: second.order, items, purchaseOrders: [first.purchase_order, second.purchase_order]});
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => p.lines.map((l) => l.sku)), [['TYF-1'], ['GEN-2']]);
});

test('supplier freight counts in cost of goods and is booked on the QuickBooks PO', () => {
  const {order, items} = zeroStockOrder();
  const po = normalizeDropShipDraft({order, items: items.slice(0, 1), vendor: vendors[0], actor: jacobe, shortage: shortageShipment(order), now: at, input: {lines: [lineFor(items, 'TYF-1', {cost: 3})], supplier_freight: 125.5}});
  assert.equal(po.total_cost, 27125.5);
  assert.equal(dropShipMargin(po).cost, 27125.5);
  assert.throws(() => buildQboDropShipPo(po, {vendorQboId: '9', itemIds: {'TYF-1': '1'}, txnDate: '2026-12-08'}), /Freight/);
  const qbo = buildQboDropShipPo(po, {vendorQboId: '9', itemIds: {'TYF-1': '1', [QBO_FREIGHT_KEY]: '77'}, txnDate: '2026-12-08'});
  assert.deepEqual(qbo.Line.at(-1).ItemBasedExpenseLineDetail, {ItemRef: {value: '77'}, Qty: 1, UnitPrice: 125.5});
  assert.equal(qbo.Line.reduce((n, l) => n + l.Amount, 0), 27125.5);
  assert.throws(() => normalizeDropShipDraft({order, items, actor: jacobe, shortage: shortageShipment(order), input: {supplier_freight: -1}}), /supplier freight/);
});

test('received supplier stock is held for the order once every supplier PO is in, and release keeps that hold', () => {
  const {order, plan} = zeroStockOrder();
  const items = plan.items;
  const pos = [
    {id: 'po_a', order_id: order.id, shipment_id: 'backorder', status: 'received'},
    {id: 'po_b', order_id: order.id, shipment_id: 'backorder', status: 'partial'},
  ];
  const inventory = [
    {id: 'inv_unite_TYF-1', sku: 'TYF-1', warehouse_id: 'wh_unite', on_hand: 9000, reserved: 0},
    {id: 'inv_unite_GEN-2', sku: 'GEN-2', warehouse_id: 'wh_unite', on_hand: 100, reserved: 0},
  ];
  assert.equal(planSupplierStockHold({order, items, pos, inventory, now: at}).reason, 'waiting_on_supplier_stock');
  const held = planSupplierStockHold({order, items, pos: [pos[0], {...pos[1], status: 'received'}], inventory, now: at});
  assert.equal(held.ok, true, held.reason);
  assert.ok(held.order.shipment_plan[0].stock_held);
  assert.equal(held.order.shipment_plan[0].status, 'planned');
  assert.deepEqual(held.inventory.map((i) => i.reserved), [9000, 100]);
  assert.ok(held.reservations.every((r) => r.shipment_plan_id === 'backorder' && r.status === 'held'));
  assert.equal(planSupplierStockHold({order: held.order, items, pos: [pos[0], {...pos[1], status: 'received'}], inventory: held.inventory, now: at}).reason, 'already_held');

  const before = process.env.UNITE_ASHLEY_EMAIL;
  process.env.UNITE_ASHLEY_EMAIL = 'ashley@unitemedical.net';
  try {
    const ashley = {user_id: 'u_ashley', email: 'ashley@unitemedical.net', role: 'finance'};
    const paid = {...held.order, payment_status: 'terms_approved'};
    const release = planShipmentExecution({order: paid, items, reservations: held.reservations, inventory: held.inventory, actor: ashley, input: {action: 'release', shipment_id: 'backorder', expected_revision: paid.shipping_plan_revision, reason: 'ok', reference: 'ref'}, now: at});
    assert.equal(release.ok, true, release.reason);
    assert.equal(release.order.shipment_plan[0].status, 'inventory_reserved');
    assert.equal(release.reservations, undefined);
    assert.equal(release.record.status, 'inventory_reserved');
  } finally { if (before === undefined) delete process.env.UNITE_ASHLEY_EMAIL; else process.env.UNITE_ASHLEY_EMAIL = before; }
});

test('review fixes: cancelled supplier items keep the order open; slips and pickup docks follow each supplier', () => {
  const plan = planAdminOrderSubmission(draft({fulfillment_mode: 'vendor_drop_ship'}), customer, jacobe, at, {autoApprove: true});
  const order = {...plan.order, fulfillment_mode: 'vendor_drop_ship'};
  const items = plan.items;
  const slip = {show_address: false, lines: items.map((i) => ({order_item_id: i.id, sku: i.sku, description: i.name, qty: i.qty}))};
  const [a, b] = planSupplierPos({order, items, vendors, actor: jacobe, now: at, input: {packing_slip: slip, lines: [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx', cost: 3}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen', cost: 4})]}}).writes.map((w) => w.po);
  assert.deepEqual(a.packing_slip.lines.map((l) => l.sku), ['TYF-1']);
  assert.deepEqual(b.packing_slip.lines.map((l) => l.sku), ['GEN-2']);
  assert.equal(b.packing_slip.show_address, false);
  const result = planDropShipTracking({po: {...a, status: 'sent'}, order, siblings: [{...a, status: 'sent'}, {...b, status: 'cancelled'}], input: {carrier: 'ups', tracking_number: '1Z999AA10123456784', responder: 'CorDx'}, now: at});
  assert.notEqual(result.order.status, 'shipped');
  assert.equal(result.order.fulfillment_status, 'partially_fulfilled');
});

test('re-saving keeps each supplier its own saved packing-slip lines', () => {
  const plan = planAdminOrderSubmission(draft({fulfillment_mode: 'vendor_drop_ship'}), customer, jacobe, at, {autoApprove: true});
  const order = {...plan.order, fulfillment_mode: 'vendor_drop_ship'};
  const items = plan.items;
  const lines = [lineFor(items, 'TYF-1', {vendor_id: 'v_cordx', cost: 3}), lineFor(items, 'GEN-2', {vendor_id: 'v_gen', cost: 4})];
  const first = planSupplierPos({order, items, vendors, actor: jacobe, now: at, input: {lines}}).writes.map((w) => w.po);
  first[1].packing_slip.lines = [{order_item_id: items[1].id, sku: 'GEN-2', description: 'Custom', qty: 100}];
  first[1].packing_slip.show_address = false;
  first[1].packing_slip.note = 'Supplier B note';
  const again = planSupplierPos({order, items, pos: first, vendors, actor: jacobe, now: at, input: {lines, packing_slip: first[0].packing_slip}}).writes.map((w) => w.po);
  assert.equal(again[1].packing_slip.lines[0].description, 'Custom');
  assert.equal(again[1].packing_slip.show_address, false);
  assert.equal(again[1].packing_slip.note, 'Supplier B note');
  assert.deepEqual(again[0].packing_slip.lines.map((l) => l.sku), ['TYF-1']);
  const updated = planSupplierPos({order, items, pos: again, vendors, actor: jacobe, now: at, input: {lines, packing_slip_po_id: again[1].id, packing_slip: {...again[1].packing_slip, note: 'Updated B'}}}).writes.map((w) => w.po);
  assert.deepEqual(updated[0].packing_slip, again[0].packing_slip);
  assert.equal(updated[1].packing_slip.note, 'Updated B');
});
