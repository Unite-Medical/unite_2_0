import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDropShipCustomerNotices, buildQboDropShipPo, dropShipEligibility, dropShipFollowUp, dropShipIssues, dropShipMargin,
  normalizeDropShipDraft, packingSlipView, planDropShipApproval, planDropShipTracking, sanitizeDropShipPoForVendor,
  staffDropShipView, suggestDropShipVendors, validateTrackingInput, vendorTrackingEmail,
} from '../api/_lib/dropShip.js';
import { validateCustomerPoUpload } from '../api/admin/drop-ship.js';
import { authorizeVendorPurchaseOrder, hashVendorReviewToken, sanitizePurchaseOrderForVendor } from '../api/vendor/purchase-orders/review.js';
import { planPurchaseOrderAction } from '../api/vendor/purchase-orders/action.js';
import { planPurchaseOrderReceipt } from '../api/wms/receive.js';
import { buildStaffWorkspace } from '../api/_lib/staffWorkspace.js';
import { renderPackingSlipPdf } from '../api/_lib/dropShipPackingSlip.js';

const env = { ORDER_APPROVER_EMAILS: 'ashley@unitemedical.net' };
const damon = { role: 'admin', email: 'damon@unitemedical.net', user_id: 'damon', name: 'Damon Reed' };
const ashley = { role: 'finance', email: 'ashley@unitemedical.net', user_id: 'ashley', name: 'Ashley' };
const jacobe = { role: 'sales', email: 'jacobe@unitemedical.net', user_id: 'jacobe', name: 'Jacobe' };
const now = new Date('2026-12-07T15:00:00Z');
const order = { id: 'ord_lux', source_order_number: 'UM-LUX1', customer_id: 'org_lux', customer_name: 'Lux Health', po_number: 'LUX-778', contact_email: 'buyer@lux.example', status: 'awaiting_approval', approval: { status: 'approved' }, fulfillment_mode: 'vendor_drop_ship', total: 900,
  shipping_address: { recipient: 'Receiving', company: 'Lux Health', address1: '10 Main St', city: 'Austin', province: 'TX', zip: '78701', country: 'US' } };
const items = [{ id: 'oi1', order_id: 'ord_lux', sku: 'GLV-100', name: 'Exam gloves', qty: 10, unit_price: 60 }, { id: 'oi2', order_id: 'ord_lux', sku: 'MSK-200', name: 'Masks', qty: 5, unit_price: 60 }];
const ford = { id: 'v_ford', name: 'Ford Medical', status: 'approved', contact_email: 'orders@ford.example', qbo_vendor_id: '77' };

function draft(lines = [{ order_item_id: 'oi1', cost: 40, supplier_sku: 'F-GLV' }, { order_item_id: 'oi2', cost: 30 }]) {
  return normalizeDropShipDraft({ input: { lines }, order, items, vendor: ford, actor: jacobe, now });
}
function sentPo(extra = {}) {
  return { ...draft(), status: 'sent', sent_at: '2026-12-01T15:00:00Z', approved_by_name: 'Ashley', ...extra };
}

test('drop-ship draft ships to the customer without a warehouse and requires every cost', () => {
  const po = draft([{ order_item_id: 'oi1', cost: 40 }]);
  assert.equal(po.po_type, 'drop_ship');
  assert.equal(po.warehouse_id, undefined);
  assert.equal(po.ship_to.address1, '10 Main St');
  assert.equal(po.total_cost, null);
  assert.ok(dropShipIssues(po, { vendor: ford, order }).includes('MSK-200: enter the cost of goods.'));
  const complete = draft();
  assert.equal(complete.total_cost, 550);
  assert.deepEqual(dropShipIssues(complete, { vendor: ford, order }), []);
  assert.equal(dropShipMargin(complete).margin, 350);
});

test('ship-to can be any address and is validated', () => {
  const po = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 1 }, { order_item_id: 'oi2', cost: 1 }], ship_to: { company: 'Clinic B', address1: '5 Oak', city: 'Dallas', zip: '75001', country: 'US' } }, order, items, vendor: ford, actor: jacobe, now });
  assert.equal(po.ship_to.company, 'Clinic B');
  const missing = normalizeDropShipDraft({ input: { lines: [], ship_to: { company: 'X' } }, order, items, vendor: ford, actor: jacobe, now });
  assert.ok(dropShipIssues(missing, { vendor: ford, order }).includes('Complete the ship-to address.'));
});

test('approved or sent drop-ship POs cannot be edited', () => {
  assert.throws(() => normalizeDropShipDraft({ input: {}, order, items, vendor: ford, existing: sentPo(), actor: jacobe, now }), /already approved or sent/);
});

test('only Damon or Ashley can approve, and only once', () => {
  const po = draft();
  assert.equal(planDropShipApproval(po, { actor: jacobe, order, vendor: ford, env }).ok, false);
  const byAshley = planDropShipApproval(po, { actor: ashley, order, vendor: ford, env, now });
  assert.equal(byAshley.ok, true);
  assert.equal(byAshley.purchase_order.status, 'approved');
  assert.equal(byAshley.purchase_order.approved_by_email, 'ashley@unitemedical.net');
  const second = planDropShipApproval(byAshley.purchase_order, { actor: damon, order, vendor: ford, env });
  assert.equal(second.ok, false);
  assert.match(second.reason, /Already approved by Ashley/);
  assert.equal(planDropShipApproval(po, { actor: damon, order: { ...order, approval: { status: 'pending' } }, vendor: ford, env }).reason, 'Approve the customer order first.');
});

test('orders with reserved warehouse stock cannot switch to drop-ship', () => {
  assert.equal(dropShipEligibility({ ...order, fulfillment_mode: null }, []).ok, true);
  assert.equal(dropShipEligibility({ ...order, status: 'inventory_reserved' }, []).ok, false);
  assert.equal(dropShipEligibility(order, [{ order_id: 'ord_lux', status: 'held' }]).ok, false);
  assert.equal(dropShipEligibility({ ...order, status: 'shipped' }, []).ok, false);
});

test('supplier suggestions rank by SKUs previously ordered and recall the last cost', () => {
  const vendors = [ford, { id: 'v_other', name: 'Other Supply', status: 'approved' }, { id: 'v_old', name: 'Archived', status: 'archived' }];
  const purchaseOrders = [
    { vendor_id: 'v_other', vendor_name: 'Other Supply', status: 'received', sent_at: '2026-11-20', line_items: [{ sku: 'GLV-100', cost: 45 }] },
    { vendor_id: 'v_ford', vendor_name: 'Ford Medical', status: 'closed', sent_at: '2026-10-01', line_items: [{ sku: 'GLV-100', cost: 41 }, { sku: 'MSK-200', cost: 31, supplier_sku: 'F-MSK' }] },
    { vendor_id: 'v_ford', vendor_name: 'Ford Medical', status: 'received', sent_at: '2026-11-01', line_items: [{ sku: 'GLV-100', cost: 39 }] },
    { vendor_id: 'v_old', vendor_name: 'Archived', status: 'received', line_items: [{ sku: 'GLV-100', cost: 1 }] },
    { vendor_id: 'v_other', status: 'draft', line_items: [{ sku: 'MSK-200', cost: 1 }] },
  ];
  const ranked = suggestDropShipVendors({ skus: ['GLV-100', 'MSK-200'], purchaseOrders, vendors });
  assert.deepEqual(ranked.map((r) => r.vendor_id), ['v_ford', 'v_other']);
  assert.equal(ranked[0].matched_skus, 2);
  assert.equal(ranked[0].last_costs['GLV-100'].cost, 39);
  assert.equal(ranked[0].last_costs['MSK-200'].supplier_sku, 'F-MSK');
});

test('supplier view never shows the customer order, customer PO, sell prices or file', () => {
  const po = { ...sentPo(), customer_po_file: { pathname: 'drop-ship/x.pdf', filename: 'lux.pdf' } };
  const view = sanitizePurchaseOrderForVendor(po);
  const text = JSON.stringify(view);
  for (const secret of ['LUX-778', 'UM-LUX1', 'ord_lux', 'sell_price', '"60"', 'lux.pdf', 'margin', 'org_lux']) assert.ok(!text.includes(secret), secret);
  assert.equal(view.po_type, 'drop_ship');
  assert.match(view.warehouse_delivery, /Blind drop-ship/);
  assert.equal(sanitizeDropShipPoForVendor(po).ship_to.address1, '10 Main St');
});

test('staff view strips supplier link secrets', () => {
  const view = staffDropShipView({ ...sentPo(), vendor_review_token_hash: 'h', vendor_link_ciphertext: 'c', customer_po_file: { pathname: 'p', filename: 'f.pdf', sha256: 's' } });
  assert.equal(view.vendor_review_token_hash, undefined);
  assert.equal(view.vendor_link_ciphertext, undefined);
  assert.equal(view.customer_po_file.pathname, undefined);
});

test('supplier link stays valid after the first tracking number so they can add the master number', () => {
  const token = 'secret-token';
  const po = sentPo({ status: 'shipped', revision: 1, vendor_review_revision: 1, vendor_review_token_hash: hashVendorReviewToken(token, 'x', 1), id: 'x' });
  assert.equal(authorizeVendorPurchaseOrder(po, token), true);
  assert.equal(authorizeVendorPurchaseOrder({ ...po, po_type: 'inventory' }, token), false);
  assert.equal(authorizeVendorPurchaseOrder({ ...po, status: 'cancelled' }, token), false);
});

test('tracking numbers are validated by carrier', () => {
  const base = { responder: 'Sam at Ford' };
  assert.equal(validateTrackingInput({ ...base, carrier: 'ups', tracking_number: '1Z999AA10123456784' }).ok, true);
  assert.equal(validateTrackingInput({ ...base, carrier: 'ups', tracking_number: '12345' }).ok, false);
  assert.equal(validateTrackingInput({ ...base, carrier: 'fedex', tracking_number: '7489 1234 5678' }).tracking_number, '748912345678');
  assert.equal(validateTrackingInput({ ...base, carrier: 'freight', tracking_number: 'PRO12345' }).ok, false);
  assert.equal(validateTrackingInput({ ...base, carrier: 'freight', carrier_name: 'Estes', tracking_number: 'PRO12345' }).kind, 'freight');
  assert.equal(validateTrackingInput({ carrier: 'ups', tracking_number: '1Z999AA10123456784' }).ok, false);
});

test('first tracking marks the order shipped; later numbers are added and duplicates are ignored', () => {
  const first = planDropShipTracking({ po: sentPo(), order, input: { responder: 'Ford', carrier: 'ups', tracking_number: '1Z999AA10123456784' }, now });
  assert.equal(first.ok, true);
  assert.equal(first.first, true);
  assert.equal(first.order.status, 'shipped');
  assert.equal(first.order.tracking_number, '1Z999AA10123456784');
  assert.equal(first.purchase_order.status, 'shipped');
  assert.equal(first.shipment.mode, 'vendor_drop_ship');
  const second = planDropShipTracking({ po: first.purchase_order, order: first.order, input: { responder: 'Ford', carrier: 'ups', tracking_number: '1Z999AA10123456785', kind: 'master' }, now });
  assert.equal(second.first, false);
  assert.equal(second.order_changed, false);
  assert.equal(second.purchase_order.shipments.length, 2);
  const dup = planDropShipTracking({ po: second.purchase_order, order: first.order, input: { responder: 'Ford', carrier: 'ups', tracking_number: '1Z999AA10123456785' }, now });
  assert.equal(dup.duplicate, true);
  assert.equal(planDropShipTracking({ po: draft(), order, input: { responder: 'x', carrier: 'ups', tracking_number: '1Z999AA10123456784' } }).ok, false);
  assert.equal(planDropShipTracking({ po: sentPo(), order: { ...order, status: 'cancelled' }, input: { responder: 'x', carrier: 'ups', tracking_number: '1Z999AA10123456784' } }).ok, false);
});

test('customer shipping notice has tracking only and never names the supplier', () => {
  const plan = planDropShipTracking({ po: sentPo(), order, input: { responder: 'Ford', carrier: 'ups', tracking_number: '1Z999AA10123456784' }, now });
  const notices = buildDropShipCustomerNotices({ order: plan.order, entry: plan.entry, organizations: [{ id: 'org_lux', contact_email: 'ops@lux.example' }], notificationRecipients: [{ org_id: 'org_lux', email: 'dock@lux.example', events: ['shipped'] }, { org_id: 'org_lux', email: 'billing@lux.example', events: ['invoice'] }], now });
  assert.deepEqual(notices.map((n) => n.to), ['buyer@lux.example', 'dock@lux.example']);
  const text = JSON.stringify(notices);
  for (const secret of ['Ford', 'ford.example', 'F-GLV', '"40"', 'po_ds_', 'supplier']) assert.ok(!text.includes(secret), secret);
  assert.match(notices[0].args.body, /1Z999AA10123456784/);
  assert.match(notices[0].args.body, /ups\.com/);
  assert.match(notices[0].args.subject, /UM-LUX1 has shipped/);
});

test('packing slip is editable and never prints prices or the supplier', async () => {
  const po = { ...draft(), packing_slip: { ...draft().packing_slip, show_recipient: false, show_from: false, show_sku: false, lines: [{ order_item_id: 'oi1', sku: 'GLV-100', description: 'Nitrile gloves (box)', qty: 10 }, { order_item_id: 'oi2', sku: 'MSK-200', description: 'Masks', qty: 0 }] } };
  const view = packingSlipView(po, { order, now });
  assert.deepEqual(view.from_lines, []);
  assert.ok(!view.ship_lines.includes('Receiving'));
  assert.deepEqual(view.lines, [{ sku: '', description: 'Nitrile gloves (box)', qty: 10 }]);
  assert.ok(!JSON.stringify(view).includes('Ford'));
  assert.ok(!JSON.stringify(view).includes('40'));
  const pdf = await renderPackingSlipPdf(view);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
});

test('QuickBooks PO ships to the customer with blind-ship memo and mapped items', () => {
  const body = buildQboDropShipPo(draft(), { vendorQboId: '77', itemIds: { 'GLV-100': '5', 'MSK-200': '6' }, txnDate: '2026-12-07' });
  assert.equal(body.VendorRef.value, '77');
  assert.equal(body.ShipAddr.Line3, '10 Main St');
  assert.equal(body.ShipAddr.City, 'Austin');
  assert.match(body.Memo, /BLIND DROP-SHIP/);
  assert.equal(body.Line[0].ItemBasedExpenseLineDetail.UnitPrice, 40);
  assert.equal(body.POEmail.Address, 'orders@ford.example');
  assert.throws(() => buildQboDropShipPo(draft(), { vendorQboId: '77', itemIds: { 'GLV-100': '5' } }), /MSK-200/);
});

test('reminder after two business days, then a follow-up task', () => {
  const po = sentPo({ sent_at: '2026-12-04T15:00:00Z' });
  assert.equal(dropShipFollowUp(po, new Date('2026-12-07T16:00:00Z')).action, 'none');
  assert.equal(dropShipFollowUp(po, new Date('2026-12-08T16:00:00Z')).action, 'remind');
  assert.equal(dropShipFollowUp({ ...po, tracking_reminder_at: '2026-12-08T16:00:00Z' }, new Date('2026-12-09T16:00:00Z')).action, 'escalate');
  assert.equal(dropShipFollowUp({ ...po, shipments: [{}] }, new Date('2026-12-20T16:00:00Z')).action, 'none');
});

test('drop-ship POs never reach receiving or the generic PO actions', () => {
  const po = { ...sentPo(), line_items: [{ sku: 'GLV-100', qty: 10 }] };
  const receipt = planPurchaseOrderReceipt({ po, products: [], body: { ref_type: 'purchase_order', ref_id: po.id, warehouse_id: 'wh_unite', idempotency_key: 'drop-ship-key-0001', lines: [{ sku: 'GLV-100', qty: 10, lot: 'L', expiry: '2028-01-01' }] }, session: { user_id: 'darren', role: 'warehouse_operator' } });
  assert.equal(receipt.ok, false);
  assert.equal(receipt.reason, 'drop_ship_not_received');
  assert.equal(planPurchaseOrderAction(draft(), { action: 'approve', actorId: 'damon' }).reason, 'use_drop_ship_workspace');
  const tables = { purchase_orders: [po, { ...draft(), id: 'po_draft' }], orders: [{ ...order, status: 'paid', payment_status: 'paid' }] };
  const darren = buildStaffWorkspace(tables, { role: 'warehouse_operator', email: 'darren@unitemedical.net', user_id: 'darren' }, { now });
  assert.ok(!darren.items.some((i) => i.category === 'Incoming' || i.category === 'Outgoing'));
  const finance = buildStaffWorkspace(tables, ashley, { now, ashleyEmail: ashley.email });
  assert.ok(finance.items.some((i) => i.category === 'Drop-ship approval'));
});

test('customer PO upload accepts real PDFs and images only', () => {
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
  assert.equal(validateCustomerPoUpload({ filename: 'lux po.pdf', content_type: 'application/pdf', data_base64: pdf }).ok, true);
  assert.equal(validateCustomerPoUpload({ filename: 'x.pdf', content_type: 'application/pdf', data_base64: Buffer.from('<html>').toString('base64') }).ok, false);
  assert.equal(validateCustomerPoUpload({ filename: 'x.exe', content_type: 'application/x-msdownload', data_base64: pdf }).ok, false);
});

test('drop-ship orders cannot be split into warehouse shipments and stay shipped when paid later', async () => {
  const { planShipmentExecution } = await import('../api/_lib/shipmentExecution.js');
  const { planSplitAction } = await import('../api/_lib/splitFulfillment.js');
  const { planOrderPaymentApplication } = await import('../api/_lib/orderLifecycle.js');
  const split = { ...order, shipment_plan: [{ id: 'a' }, { id: 'b' }] };
  assert.equal(planShipmentExecution({ order: split, input: { shipment_id: 'a' } }).reason, 'vendor_drop_ship');
  assert.equal(planSplitAction({ order, actor: damon, input: {} }).reason, 'vendor_drop_ship');
  const shipped = { ...order, approval: undefined, status: 'shipped', payment_status: 'unpaid', total: 100, paid_amount: 0 };
  const paid = planOrderPaymentApplication({ order: shipped, payment: { ok: true, order_id: 'ord_lux', amount: 100, canonical_payment_id: 'pi_1', event_id: 'evt' } });
  assert.equal(paid.ok, true);
  assert.equal(paid.order.status, 'shipped');
  assert.equal(paid.order.payment_status, 'paid');
});

test('customer-arranged freight: the supplier is told not to ship, records the BOL/PRO, and the customer hears "picked up"', () => {
  const pickupOrder = { ...order, shipping_selection: { kind: 'pickup', source: 'staff_review', note: 'Customer truck collects from supplier' } };
  const po = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }, { order_item_id: 'oi2', cost: 30 }] }, order: pickupOrder, items, vendor: ford, actor: jacobe, now });
  assert.equal(po.customer_pickup, true);
  assert.match(po.vendor_delivery_instructions, /Do not ship/);
  assert.equal(draft().customer_pickup, false);
  const memo = buildQboDropShipPo(po, { vendorQboId: '77', itemIds: { 'GLV-100': '5', 'MSK-200': '6' }, txnDate: '2026-12-07' }).Memo;
  assert.match(memo, /CUSTOMER PICKUP: do not ship/);
  assert.ok(!/BLIND DROP-SHIP/.test(memo));
  const email = vendorTrackingEmail({ po, link: 'https://example.test/link' });
  assert.match(email.subject, /customer pickup/);
  assert.match(email.body, /BOL or PRO number/);
  assert.equal(sanitizeDropShipPoForVendor(po).customer_pickup, true);
  const sent = { ...po, status: 'sent', sent_at: '2026-12-01T15:00:00Z' };
  const plan = planDropShipTracking({ po: sent, order: pickupOrder, input: { responder: 'Ford', carrier: 'freight', carrier_name: 'Luxe Freight', tracking_number: 'BOL 778812', kind: 'freight', ship_date: '2026-12-09' }, now });
  assert.equal(plan.ok, true);
  assert.equal(plan.entry.pickup, true);
  assert.equal(plan.order.status, 'shipped');
  const [notice] = buildDropShipCustomerNotices({ order: plan.order, entry: plan.entry, now });
  assert.match(notice.args.subject, /carrier picked up Unite Medical order UM-LUX1/);
  assert.match(notice.args.body, /picked up a shipment for your order UM-LUX1 \(your PO LUX-778\) on 2026-12-09/);
  assert.match(notice.args.body, /BOL \/ PRO number: BOL778812/);
  for (const secret of ['Ford', 'ford.example', '"40"', 'supplier']) assert.ok(!JSON.stringify(notice).includes(secret), secret);
});

test('a draft saved before the order switched to customer pickup gets pickup instructions at approval', () => {
  const pickupOrder = { ...order, approval: { status: 'approved' }, shipping_selection: { kind: 'pickup' } };
  const plan = planDropShipApproval(draft(), { actor: damon, order: pickupOrder, vendor: ford, env, now });
  assert.equal(plan.ok, true);
  assert.equal(plan.purchase_order.customer_pickup, true);
  assert.match(buildQboDropShipPo(plan.purchase_order, { vendorQboId: '77', itemIds: { 'GLV-100': '5', 'MSK-200': '6' }, txnDate: '2026-12-07' }).Memo, /CUSTOMER PICKUP/);
  assert.equal(validateTrackingInput({ responder: 'Ford', carrier: 'fedex', tracking_number: 'BOL778812', kind: 'freight' }).ok, true);
  assert.equal(validateTrackingInput({ responder: 'Ford', carrier: 'fedex', tracking_number: 'BOL778812' }).ok, false);
});

test('a freight PRO/BOL from a parcel carrier gets no parcel tracking link', () => {
  const plan = planDropShipTracking({ po: { ...draft(), status: 'sent', sent_at: '2026-12-01T15:00:00Z' }, order, input: { responder: 'Ford', carrier: 'fedex', tracking_number: 'BOL778812', kind: 'freight' }, now });
  assert.equal(plan.ok, true);
  assert.equal(plan.entry.tracking_url, null);
});
