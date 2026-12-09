import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  customerPickupRequestEmail, customerPickupView, dropShipFollowUp, dropShipIssues, normalizeDropShipDraft, pickupRequestFollowUp,
  planDropShipTracking, planPickupSchedule, sanitizeDropShipPoForVendor, staffDropShipView, vendorPickupScheduledEmail, vendorTrackingEmail,
} from '../api/_lib/dropShip.js';
import { authorizeCustomerPickup, createCustomerPickupHandler } from '../api/pickup/review.js';
import { hashCustomerPickupToken } from '../api/_lib/vendorPoLinks.js';

const now = new Date('2026-12-07T15:00:00Z');
const jacobe = { role: 'sales', email: 'jacobe@unitemedical.net', user_id: 'jacobe', name: 'Jacobe' };
const order = { id: 'ord_lux', source_order_number: 'UM-LUX1', customer_id: 'org_lux', customer_name: 'Lux Health', po_number: 'LUX-778', contact_email: 'buyer@lux.example', status: 'awaiting_payment', approval: { status: 'approved' }, fulfillment_mode: 'vendor_drop_ship', total: 900,
  shipping_selection: { kind: 'pickup' }, shipping_address: { recipient: 'Receiving', company: 'Lux Health', address1: '10 Main St', city: 'Austin', province: 'TX', zip: '78701', country: 'US' } };
const items = [{ id: 'oi1', order_id: 'ord_lux', sku: 'GLV-100', name: 'Exam gloves', qty: 10, unit_price: 60 }];
const ford = { id: 'v_ford', name: 'Ford Medical', status: 'approved', contact_email: 'orders@ford.example', qbo_vendor_id: '77' };
const dock = { address1: '400 Dock Rd', city: 'Leesburg', province: 'FL', zip: '34748', company: 'Ford Medical LLC', recipient: 'Henry' };

function pickupPo(extra = {}) {
  const draft = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }], pickup_address: dock, pickup_hours: 'Mon–Fri 8–3' }, order, items, vendor: ford, actor: jacobe, now });
  return { ...draft, status: 'sent', sent_at: '2026-12-07T15:00:00Z', ...extra };
}
const schedule = { contact_name: 'Dana Buyer', contact_phone: '555-0100', carrier_name: 'Estes', bol_number: 'bol 55-1234', pickup_date: '2026-12-10' };
const SUPPLIER_SECRETS = ['Ford', 'ford.example', 'Henry', '"cost"', 'supplier_sku'];

test('the pickup address keeps only the street address and comes from the supplier record when not entered', () => {
  const po = pickupPo();
  assert.deepEqual(Object.keys(po.pickup_address), ['address1', 'address2', 'city', 'province', 'zip', 'country']);
  assert.equal(po.pickup_address.country, 'US');
  assert.deepEqual(dropShipIssues(po, { vendor: ford, order }), []);
  const fromVendor = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: { ...ford, address: dock }, actor: jacobe, now });
  assert.equal(fromVendor.pickup_address.address1, '400 Dock Rd');
  assert.equal(fromVendor.pickup_address.company, undefined);
  const shipped = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order: { ...order, shipping_selection: { kind: 'manual' } }, items, vendor: ford, actor: jacobe, now });
  assert.equal(shipped.pickup_address, undefined);
});

test('the customer link and email show the pickup street address but never the supplier', () => {
  const po = pickupPo();
  const view = customerPickupView(po, order);
  assert.equal(view.status, 'awaiting_details');
  assert.equal(view.pickup_address.address1, '400 Dock Rd');
  assert.equal(view.items[0].qty, 10);
  const email = customerPickupRequestEmail({ po, order, link: 'https://unitemedical.net/pickup/x?token=t' });
  assert.match(email.subject, /Schedule your carrier for Unite Medical order UM-LUX1/);
  assert.match(email.body, /400 Dock Rd\nLeesburg, FL 34748\nPickup hours: Mon–Fri 8–3/);
  assert.match(email.body, /carrier, pickup date and BOL or PRO number here/);
  for (const secret of SUPPLIER_SECRETS) {
    assert.ok(!JSON.stringify(view).includes(secret), secret);
    assert.ok(!JSON.stringify(email).includes(secret), secret);
  }
});

test('the customer’s carrier, date and BOL go on the PO and to the supplier; changes keep history', () => {
  const po = pickupPo();
  assert.equal(planPickupSchedule({ po, order, input: { ...schedule, bol_number: '' } }).ok, false);
  assert.equal(planPickupSchedule({ po: { ...po, status: 'draft' }, order, input: schedule }).ok, false);
  const plan = planPickupSchedule({ po, order, input: schedule, now });
  assert.equal(plan.ok, true);
  assert.equal(plan.purchase_order.pickup_schedule.bol_number, 'BOL551234');
  assert.equal(plan.purchase_order.pickup_schedule.source, 'customer');
  assert.equal(planPickupSchedule({ po: plan.purchase_order, order, input: schedule }).duplicate, true);
  const changed = planPickupSchedule({ po: plan.purchase_order, order, input: { ...schedule, pickup_date: '2026-12-11' }, now });
  assert.equal(changed.changed, true);
  assert.equal(changed.purchase_order.pickup_history.length, 1);
  const vendorEmail = vendorPickupScheduledEmail({ po: changed.purchase_order, link: 'https://unitemedical.net/vendor/x' });
  assert.match(vendorEmail.subject, /Updated customer pickup/);
  assert.match(vendorEmail.body, /Carrier: Estes\nBOL \/ PRO number: BOL551234\nPickup date: 2026-12-11/);
  assert.match(vendorEmail.body, /Release the goods only to this carrier/);
  const vendorView = sanitizeDropShipPoForVendor(changed.purchase_order);
  assert.equal(vendorView.pickup_schedule.bol_number, 'BOL551234');
  assert.match(vendorTrackingEmail({ po: changed.purchase_order, link: 'L' }).body, /BOL \/ PRO number: BOL551234/);
  assert.equal(customerPickupView(changed.purchase_order, order).status, 'scheduled');
});

test('the supplier confirms a scheduled pickup with just a name; the customer’s BOL becomes the shipment', () => {
  const po = planPickupSchedule({ po: pickupPo(), order, input: schedule, now }).purchase_order;
  const plan = planDropShipTracking({ po, order, input: { responder: 'Henry', carrier: 'freight', carrier_name: '', tracking_number: '', kind: 'freight', ship_date: '' }, now });
  assert.equal(plan.ok, true);
  assert.equal(plan.entry.tracking_number, 'BOL551234');
  assert.equal(plan.entry.carrier_label, 'Estes');
  assert.equal(plan.entry.ship_date, '2026-12-10');
  assert.equal(plan.entry.tracking_url, null);
  assert.equal(plan.entry.pickup, true);
  assert.equal(plan.order.status, 'shipped');
  assert.equal(planPickupSchedule({ po: plan.purchase_order, order, input: schedule }).ok, false);
});

test('follow-ups: the customer is reminded after 1 business day and ops after 2; the supplier only after the pickup date', () => {
  const requested = pickupPo({ customer_pickup_requested_at: '2026-12-07T15:00:00Z' });
  assert.equal(pickupRequestFollowUp(requested, new Date('2026-12-07T20:00:00Z')).action, 'none');
  assert.equal(pickupRequestFollowUp(requested, new Date('2026-12-08T16:00:00Z')).action, 'remind');
  assert.equal(pickupRequestFollowUp({ ...requested, customer_pickup_reminder_at: '2026-12-08T16:00:00Z' }, new Date('2026-12-09T16:00:00Z')).action, 'escalate');
  assert.equal(dropShipFollowUp(requested, new Date('2026-12-14T16:00:00Z')).action, 'none');
  const scheduled = planPickupSchedule({ po: requested, order, input: schedule, now }).purchase_order;
  assert.equal(pickupRequestFollowUp(scheduled, new Date('2026-12-14T16:00:00Z')).action, 'none');
  assert.equal(dropShipFollowUp(scheduled, new Date('2026-12-10T20:00:00Z')).action, 'none');
  assert.equal(dropShipFollowUp(scheduled, new Date('2026-12-11T13:00:00Z')).action, 'remind');
});

test('the customer link needs its own token and staff views never expose it', () => {
  process.env.VENDOR_PO_TOKEN_SECRET ||= 'test-secret-test-secret-test-secret';
  const po = pickupPo({ customer_pickup_token_hash: hashCustomerPickupToken('tok', 'po_x'), id: 'po_x', customer_pickup_link_ciphertext: 'enc' });
  assert.equal(authorizeCustomerPickup(po, 'tok'), true);
  assert.equal(authorizeCustomerPickup(po, 'nope'), false);
  assert.equal(authorizeCustomerPickup({ ...po, status: 'draft' }, 'tok'), false);
  assert.equal(authorizeCustomerPickup({ ...po, customer_pickup: false }, 'tok'), false);
  const staff = staffDropShipView(po, { order });
  assert.equal(staff.customer_pickup_token_hash, undefined);
  assert.equal(staff.customer_pickup_link_ciphertext, undefined);
});

test('the pickup API returns the customer view and saves the schedule', async () => {
  const po = pickupPo({ id: 'po_x', customer_pickup_token_hash: hashCustomerPickupToken('tok', 'po_x') });
  const sql = async (strings, ...values) => (values.includes('po_x') ? [{ data: po }] : values.includes('ord_lux') ? [{ data: order }] : []);
  let recorded = null;
  const handler = createCustomerPickupHandler({ getSql: () => sql, record: async (_sql, args) => { recorded = args; return { ok: true, purchase_order: planPickupSchedule({ po, order, input: args.input, now }).purchase_order }; } });
  const call = async (req) => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = JSON.parse(body); } }; await handler(req, res); return res; };
  const denied = await call({ method: 'GET', query: { po_id: 'po_x', token: 'bad' } });
  assert.equal(denied.statusCode, 404);
  const got = await call({ method: 'GET', query: { po_id: 'po_x', token: 'tok' } });
  assert.equal(got.body.pickup.order_number, 'UM-LUX1');
  for (const secret of SUPPLIER_SECRETS) assert.ok(!JSON.stringify(got.body).includes(secret), secret);
  const saved = await call({ method: 'POST', query: {}, headers: {}, body: { po_id: 'po_x', token: 'tok', action: 'schedule', ...schedule } });
  assert.equal(recorded.source, 'customer');
  assert.equal(saved.body.pickup.status, 'scheduled');
});

test('changing the supplier on a pickup draft takes the new supplier’s dock', () => {
  const first = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }], pickup_address: dock, pickup_hours: 'Mon–Fri 8–3' }, order, items, vendor: ford, actor: jacobe, now });
  const acme = { id: 'v_acme', name: 'Acme', status: 'approved', contact_email: 'a@acme.example', address: { address1: '9 Acme Way', city: 'Dallas', province: 'TX', zip: '75201' } };
  const moved = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: acme, existing: first, actor: jacobe, now });
  assert.equal(moved.pickup_address.address1, '9 Acme Way');
  assert.equal(moved.pickup_hours, '');
  const kept = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: ford, existing: first, actor: jacobe, now });
  assert.equal(kept.pickup_address.address1, '400 Dock Rd');
  assert.equal(kept.pickup_hours, 'Mon–Fri 8–3');
});

test('a supplier confirming a booking the customer has since changed is told to reload', () => {
  const first = planPickupSchedule({ po: pickupPo(), order, input: schedule, now }).purchase_order;
  const shown = first.pickup_schedule.scheduled_at;
  const rebooked = planPickupSchedule({ po: first, order, input: { ...schedule, carrier_name: 'XPO', bol_number: 'XPO99887' }, now: new Date('2026-12-08T15:00:00Z') }).purchase_order;
  const stale = planDropShipTracking({ po: rebooked, order, input: { responder: 'Henry', pickup_version: shown }, now });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /changed the pickup/);
  const fresh = planDropShipTracking({ po: rebooked, order, input: { responder: 'Henry', pickup_version: rebooked.pickup_schedule.scheduled_at }, now });
  assert.equal(fresh.entry.tracking_number, 'XPO99887');
});

test('a PO linked before the order became customer pickup is flagged when staff save the dock', async () => {
  const { pickupFlagPatch } = await import('../api/_lib/dropShip.js');
  const order = { id: 'o1', shipping_selection: { kind: 'pickup' } };
  const patch = pickupFlagPatch({ id: 'po1', source: 'drop_ship', status: 'sent', delivery: 'external_quickbooks' }, order);
  assert.equal(patch.customer_pickup, true);
  assert.match(patch.vendor_delivery_instructions, /Customer pickup/);
  assert.deepEqual(pickupFlagPatch({ id: 'po1', source: 'drop_ship', customer_pickup: true }, order), {});
  assert.deepEqual(pickupFlagPatch({ id: 'po1', source: 'drop_ship' }, { shipping_selection: { kind: 'manual' } }), {});
});
