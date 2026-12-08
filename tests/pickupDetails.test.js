import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePickupDetails, pickupDetailIssues, reviewedSalesShipping } from '../src/lib/salesOrderShipping.js';
import { draftSubmissionIssues } from '../api/_lib/adminOrderDraft.js';
import { customerPickupRequestEmail, customerPickupView, normalizeDropShipDraft, orderPickupStatus, pickupRequestRecipients, sanitizeDropShipPoForVendor, withCustomerPickup } from '../api/_lib/dropShip.js';

const details = {
  address1: '400 Dock Rd', city: 'Leesburg', province: 'FL', zip: '34748', hours: 'Mon–Fri 8am–3pm', time_zone: 'America/New_York',
  site_first_name: 'Henry', site_last_name: 'Shipping', site_phone: '555-0199', site_email: 'henry@ford.example',
  loading_dock: 'yes', appointment_required: 'yes', liftgate: 'no', trailer_type: '53 ft dry van (tractor-trailer)',
  instructions: 'Check in at door 4. Two pallets.', freight_contact_name: 'Pat Logistics', freight_contact_email: 'Freight@Lux.example',
};
const order = { id: 'ord_lux', source_order_number: 'UM-LUX1', customer_id: 'org_lux', po_number: 'LUX-778', contact_email: 'buyer@lux.example', status: 'awaiting_payment', approval: { status: 'approved' }, fulfillment_mode: 'vendor_drop_ship',
  shipping_selection: { kind: 'pickup', pickup: details }, shipping_address: { recipient: 'Receiving', address1: '10 Main St', city: 'Austin', province: 'TX', zip: '78701', country: 'US' } };
const items = [{ id: 'oi1', order_id: 'ord_lux', sku: 'GLV-100', name: 'Exam gloves', qty: 10, unit_price: 60 }];
const ford = { id: 'v_ford', name: 'Ford Medical', status: 'approved', contact_email: 'orders@ford.example', address: { address1: '1 Ford HQ', city: 'Elsewhere', province: 'FL', zip: '30000' } };
const actor = { role: 'sales', user_id: 'jacobe', email: 'jacobe@unitemedical.net' };
const now = new Date('2026-12-07T15:00:00Z');

test('customer pickup requires every BOL detail before the order can be submitted', () => {
  assert.deepEqual(pickupDetailIssues(details), []);
  const issues = pickupDetailIssues({ ...details, time_zone: '', site_last_name: '', loading_dock: '', freight_contact_email: 'not-an-email' })[0];
  for (const missing of ['time zone', 'on-site contact name', 'loading dock', 'customer freight contact email']) assert.match(issues, new RegExp(missing));
  assert.equal(normalizePickupDetails({ loading_dock: 'maybe', trailer_type: 'spaceship' }).loading_dock, '');
  assert.equal(reviewedSalesShipping({ shipping_kind: 'pickup', shipping: 0, shipping_pickup: details }).shipping_pickup.freight_contact_email, 'freight@lux.example');
  assert.equal(reviewedSalesShipping({ shipping_kind: 'free', shipping: 0, shipping_pickup: details }).shipping_pickup, undefined);
  const draft = { customer_id: 'c1', lines: [{}], shipping_confirmed: true, tax_confirmed: true, payment_method: 'due_on_receipt', shipping_address: { address1: 'x', city: 'y', zip: 'z', country: 'US', recipient: 'r' }, shipping_kind: 'pickup' };
  assert.ok(draftSubmissionIssues({ ...draft, shipping_pickup: {} }, { id: 'c1' }).some((issue) => /customer pickup details/.test(issue)));
  assert.deepEqual(draftSubmissionIssues({ ...draft, shipping_pickup: details }, { id: 'c1' }), []);
});

test('the order’s pickup details flow onto the supplier PO; the customer never sees the on-site email or supplier', () => {
  const po = { ...normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: ford, actor, now }), status: 'sent' };
  assert.equal(po.pickup_address.address1, '400 Dock Rd');
  assert.equal(po.pickup_hours, 'Mon–Fri 8am–3pm · Eastern (ET)');
  assert.equal(po.pickup_site.trailer_type, '53 ft dry van (tractor-trailer)');
  const view = customerPickupView(po, order);
  assert.equal(view.site.site_contact_name, 'Henry Shipping');
  assert.equal(view.site.site_email, undefined);
  const email = customerPickupRequestEmail({ po, order, link: 'https://x/pickup' });
  assert.match(email.body, /Loading dock: Yes/);
  assert.match(email.body, /Appointment \/ call ahead required: Yes/);
  assert.match(email.body, /Check in at door 4/);
  for (const secret of ['Ford', 'ford.example']) assert.doesNotMatch(JSON.stringify(view) + email.body, new RegExp(secret));
  assert.equal(sanitizeDropShipPoForVendor(po).pickup_site.site_email, 'henry@ford.example');
  assert.equal(withCustomerPickup({ ...po, pickup_site: null }, order).pickup_site.liftgate, 'no');
});

test('the pickup link also goes to the customer’s freight contact', () => {
  assert.deepEqual(pickupRequestRecipients({ order }), ['buyer@lux.example', 'freight@lux.example']);
  assert.deepEqual(pickupRequestRecipients({ order: { ...order, shipping_selection: { kind: 'pickup' } } }), ['buyer@lux.example']);
});

test('the order shows each pickup stage through to picked up by the customer’s carrier', () => {
  const base = { id: 'po1', customer_pickup: true, status: 'approved' };
  assert.equal(orderPickupStatus(base, now).state, 'po_not_sent');
  assert.equal(orderPickupStatus({ ...base, status: 'sent' }, now).state, 'link_not_sent');
  assert.equal(orderPickupStatus({ ...base, status: 'sent', customer_pickup_request_status: 'sent' }, now).state, 'awaiting_details');
  const scheduled = orderPickupStatus({ ...base, status: 'sent', pickup_schedule: { carrier_name: 'Estes', bol_number: 'BOL551234', pickup_date: '2026-12-10' } }, now);
  assert.deepEqual([scheduled.state, scheduled.carrier_name, scheduled.pickup_date], ['scheduled', 'Estes', '2026-12-10']);
  const done = orderPickupStatus({ ...base, status: 'shipped', pickup_schedule: { carrier_name: 'Estes', bol_number: 'BOL551234', pickup_date: '2026-12-10' }, shipments: [{ carrier_label: 'Estes', tracking_number: 'BOL551234', ship_date: '2026-12-11' }] }, now);
  assert.deepEqual([done.state, done.picked_up_on, done.bol_number], ['picked_up', '2026-12-11', 'BOL551234']);
});

test('switching the supplier drops the first supplier’s dock details from the order', () => {
  const first = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: ford, actor, now });
  assert.equal(first.pickup_details_vendor_id, 'v_ford');
  const acme = { id: 'v_acme', name: 'Acme', status: 'approved', contact_email: 'po@acme.example', address: { address1: '9 Acme Way', city: 'Macon', province: 'GA', zip: '31201' } };
  const switched = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: acme, actor, existing: first, now });
  assert.equal(switched.pickup_address.address1, '9 Acme Way');
  assert.equal(switched.pickup_hours, '');
  assert.equal(switched.pickup_site, null);
  assert.equal(withCustomerPickup({ ...switched, status: 'approved' }, order).pickup_site, null);
  const resaved = normalizeDropShipDraft({ input: { lines: [{ order_item_id: 'oi1', cost: 40 }] }, order, items, vendor: ford, actor, existing: first, now });
  assert.equal(resaved.pickup_site.site_first_name, 'Henry');
});
