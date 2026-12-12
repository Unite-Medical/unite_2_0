import process from 'node:process';
import {financialFingerprint} from '../api/_lib/financialDecisions.js';
process.env.UNITE_ASHLEY_EMAIL='accounting@unitemedical.net';
function reviewed(order){return {...order,finance_release:{actor_id:'ashley',actor_email:'accounting@unitemedical.net',reference:'verified-test-payment',fingerprint:financialFingerprint(order,'release')}};}
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildLabelRequest, applyLabelEvidence, warehouseShipping, testLabelsEnabled, testLabel } from '../api/_lib/orderShipping.js';

const order = reviewed({
  ship_from:{street1:'1 Test Warehouse',city:'Atlanta',state:'GA',postalCode:'30303',country:'US'},
  shipping_package:{weight:{value:5,units:'pounds'},dimensions:{length:10,width:8,height:6,units:'inches'}},
  id: 'UM-SHIP-1', status: 'inventory_reserved', payment_status: 'paid',
  ship_to_address_id: 'addr_1', ship_method: 'fedex_ground', customer_name: 'Buyer ASC',
});
const address = {
  id: 'addr_1', label: 'Main', recipient: 'Receiving', company: 'Buyer ASC',
  line1: '100 Medical Way', line2: 'Dock 2', city: 'Atlanta', state: 'GA', zip: '30303', country: 'US',
};
const items = [{ sku: 'SKU-A', qty: 2 }];

test('server label request uses the owned destination and a deterministic provider reference', () => {
  const result = buildLabelRequest({ order, address, items, now: new Date('2026-07-18T12:00:00.000Z') });
  assert.equal(result.ok, true);
  assert.equal(result.provider_reference, order.id);
  assert.equal(result.body.shipTo.street1, '100 Medical Way');
  assert.equal(result.body.shipTo.street2, 'Dock 2');
  assert.equal(result.body.shipTo.postalCode, '30303');
  assert.equal(result.body.serviceCode, 'fedex_ground');
  assert.equal(result.body.testLabel, false);
});

test('label evidence moves order only to ready-to-ship and never implies custody', () => {
  const request = buildLabelRequest({ order, address, items });
  const applied = applyLabelEvidence({
    order,
    request,
    provider: { shipmentId: 99, trackingNumber: '1ZREAL', labelData: 'BASE64', shipmentCost: 12.5 },
    now: new Date('2026-07-18T13:00:00.000Z'),
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.order.status, 'ready_to_ship');
  assert.equal(applied.order.shipped_at, undefined);
  assert.equal(applied.shipment.status, 'label_created');
  assert.equal(applied.shipment.tracking_number, '1ZREAL');
  assert.equal(applied.shipment.handoff_reference, undefined);
});

test('server label request rejects unpaid, unreserved, or missing-address orders', () => {
  assert.equal(buildLabelRequest({ order: { ...order, payment_status: 'pending' }, address, items }).reason, 'payment_not_released');
  assert.equal(buildLabelRequest({ order: { ...order, status: 'payment_released' }, address, items }).reason, 'inventory_not_reserved');
  assert.equal(buildLabelRequest({ order, address: null, items }).reason, 'shipping_address_not_found');
});

test('staff orders without a checkout rate ship the approved carton from the warehouse', () => {
  const env = { UNITE_SHIP_FROM_STREET: '1487 Trae Lane', UNITE_SHIP_FROM_CITY: 'Lithia Springs', UNITE_SHIP_FROM_STATE: 'GA', UNITE_SHIP_FROM_ZIP: '30122' };
  const products = [{ sku: 'P', variants: [{ sku: 'SKU-A', shipping_packages: [{ approved: true, quantity: 2, weight_lb: 1, length_in: 8, width_in: 6, height_in: 4 }] }] }];
  const staff = reviewed({ ...order, ship_from: undefined, shipping_package: undefined, ship_method: null });
  const fallback = warehouseShipping(staff, items, products, env);
  const request = buildLabelRequest({ order: staff, address, items, fallback });
  assert.equal(request.ok, true);
  assert.equal(request.body.shipFrom.postalCode, '30122');
  assert.deepEqual(request.body.dimensions, { length: 8, width: 6, height: 4, units: 'inches' });
  assert.equal(buildLabelRequest({ order: staff, address, items, fallback: warehouseShipping(staff, items, [], env) }).reason, 'verified_shipping_package_required');
  assert.equal(warehouseShipping(order, items, products, env), null);
  assert.equal(warehouseShipping({ ...staff, fulfillment_mode: 'distributor_pickup' }, items, products, env), null);
});

test('ready-to-ship list: released parcel orders only, with ship-to and lines', async () => {
  const { readyToShipOrders, LABEL_ROLES } = await import('../api/_lib/orderShipping.js');
  assert.ok(LABEL_ROLES.includes('warehouse_operator'));
  const rows = readyToShipOrders({
    orders: [
      { id: 'a', status: 'inventory_reserved', customer_name: 'Clinic', ship_to_address_id: 'ad1', inventory_reserved_at: '2026-01-02' },
      { id: 'b', status: 'ready_to_ship', tracking_number: '1Z', carrier: 'ups', inventory_reserved_at: '2026-01-01' },
      { id: 'c', status: 'payment_pending' },
      { id: 'd', status: 'inventory_reserved', fulfillment_mode: 'customer_pickup' },
      { id: 'e', status: 'inventory_reserved', shipment_plan: [{ id: 's1' }, { id: 's2' }] },
    ],
    items: [{ order_id: 'a', sku: 'X', name: 'X item', qty: 2 }, { order_id: 'a', sku: 'Y', removed: true, qty: 1 }],
    addresses: [{ id: 'ad1', recipient: 'Dock', city: 'Malibu', state: 'CA', zip: '90265' }],
  });
  assert.deepEqual(rows.map((r) => r.id), ['b', 'a']);
  assert.deepEqual(rows[1].ship_to, { name: 'Dock', city: 'Malibu', state: 'CA', zip: '90265' });
  assert.deepEqual(rows[1].items, [{ sku: 'X', name: 'X item', qty: 2 }]);
  const [labelled] = readyToShipOrders({
    orders: [{ id: 'b', status: 'ready_to_ship', tracking_number: '1Z', carrier: 'ups' }],
    shipments: [{ order_id: 'b', tracking_number: 'OLD', service: 'ups_2nd_day', label_cost: 30 }, { order_id: 'b', tracking_number: '1Z', service: 'ups_ground', label_cost: 9.5 }],
  });
  assert.equal(labelled.service, 'ups_ground');
  assert.equal(labelled.label_cost, 9.5);
});

test('staff order label uses the warehouse-entered box, then the approved carton, then the saved store box', async () => {
  const { enteredBox, savedBox, readyToShipOrders } = await import('../api/_lib/orderShipping.js');
  const staff = { id: 'o1', status: 'inventory_reserved' }, env = {};
  const items = [{ order_id: 'o1', sku: 'A', qty: 100 }];
  const store = [{ sku: 'A', shipping_packages: [{ quantity: 150, weight_lb: 30, length_in: 20, width_in: 15, height_in: 10 }, { quantity: 1, weight_lb: 0.3, length_in: 4, width_in: 3, height_in: 2 }] }];
  const carton = [{ sku: 'A', shipping_packages: [{ approved: true, quantity: 100, weight_lb: 22, length_in: 18, width_in: 12, height_in: 9 }] }];

  assert.deepEqual(savedBox(items, store), { weight_lb: 20, length_in: 20, width_in: 15, height_in: 10 });
  assert.equal(savedBox([{ sku: 'A', qty: 150 }], store).weight_lb, 30);
  assert.equal(savedBox([{ sku: 'A', qty: 300 }], store), null, 'more than one box is never guessed');
  assert.equal(savedBox([...items, { sku: 'B', qty: 1 }], store), null);
  assert.equal(savedBox(items, [{ sku: 'A', shipping_packages: [{ quantity: 150, weight_lb: 30 }] }]), null);

  assert.equal(warehouseShipping(staff, items, [], env, { storeProducts: store }).box_source, 'saved_box');
  assert.equal(warehouseShipping(staff, items, carton, env, { storeProducts: store }).shipping_package.weight.value, 22);
  const twin = [...store, { id: 'p2', sku: 'A', shipping_packages: [{ quantity: 100, weight_lb: 9, length_in: 9, width_in: 9, height_in: 9 }] }];
  assert.equal(savedBox(items, twin), null, 'a SKU on two catalog rows is not guessed');
  assert.equal(savedBox([{ ...items[0], product_id: 'p2' }], twin).weight_lb, 9);
  const asShown = { box: enteredBox({ weight_lb: 20, length_in: 20, width_in: 15, height_in: 10 }).box, storeProducts: store };
  assert.equal(warehouseShipping(staff, items, [], {}, asShown).box_source, 'saved_box', 'an unchanged prefilled box keeps its source');
  assert.equal(warehouseShipping({ ...staff, shipping_selection: { kind: 'pickup' } }, items, [], {}, asShown).shipping_package, undefined, 'pickup never gets a typed or saved box');
  const typed = warehouseShipping(staff, items, carton, env, { box: enteredBox({ weight_lb: '31.456', length_in: 21, width_in: 16, height_in: 11 }).box, storeProducts: store });
  assert.equal(typed.box_source, 'warehouse_entry');
  assert.deepEqual(typed.shipping_package, { weight: { value: 31.46, units: 'pounds' }, dimensions: { length: 21, width: 16, height: 11, units: 'inches' } });
  assert.equal(warehouseShipping(staff, [{ sku: 'A', qty: 300 }], [], env, { storeProducts: store }).shipping_package, undefined);

  for (const bad of [null, {}, { weight_lb: 0, length_in: 1, width_in: 1, height_in: 1 }, { weight_lb: 151, length_in: 1, width_in: 1, height_in: 1 }, { weight_lb: 5, length_in: 109, width_in: 1, height_in: 1 }, { weight_lb: 5, length_in: 'x', width_in: 1, height_in: 1 }]) {
    assert.equal(enteredBox(bad).reason, 'box_weight_and_size_invalid');
  }

  const [row] = readyToShipOrders({ orders: [staff], items, storeProducts: store });
  assert.equal(row.box_entry, true);
  assert.deepEqual(row.box, { weight_lb: 20, length_in: 20, width_in: 15, height_in: 10 });
  const [quoted] = readyToShipOrders({ orders: [{ ...staff, shipping_package: { weight: { value: 1 } } }], items, storeProducts: store });
  assert.equal(quoted.box_entry, false);
  assert.equal(quoted.box, null);
});

test('staging test labels are off by default, only honoured on the staging project, and satisfy label evidence without postage', () => {
  assert.equal(testLabelsEnabled({}), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'www.unitemedical.net' }), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1', VERCEL_ENV: 'production' }), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: 'true', VERCEL_ENV: 'preview' }), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'staging.unitemedical.net' }), true);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1', VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'www.unitemedical.net' }), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1' }), false);
  assert.equal(testLabelsEnabled({ SHIPSTATION_TEST_LABELS: '1', VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'staging.unitemedical.net' }), true);
  const request = buildLabelRequest({ order, address, items });
  const provider = testLabel(request.body);
  assert.match(provider.trackingNumber, /^TEST[0-9A-F]{16}$/);
  assert.equal(provider.shipmentCost, 0);
  assert.deepEqual(testLabel(request.body), provider);
  const applied = applyLabelEvidence({ order, request, provider });
  assert.equal(applied.ok, true);
  assert.equal(applied.order.status, 'ready_to_ship');
  assert.ok(Buffer.from(applied.shipment.label_data_base64, 'base64').toString().startsWith('%PDF'));
});

test('customer pickup never appears in the label queue or buys postage with a known package', async () => {
  const {createOrderLabel, readyToShipOrders} = await import('../api/_lib/orderShipping.js');
  const pickup = reviewed({...order, shipping_selection: {kind: 'pickup'}});
  assert.deepEqual(readyToShipOrders({orders: [pickup], items, addresses: [address]}), []);
  assert.equal(buildLabelRequest({order: pickup, items, address}).reason, 'customer_pickup_no_label');
  const noStoredBox = {...pickup, shipping_package: null};
  const carton = [{sku: 'SKU-A', shipping_packages: [{approved: true, quantity: 2, weight_lb: 5, length_in: 10, width_in: 8, height_in: 6}]}];
  assert.equal(warehouseShipping(noStoredBox, items, carton).shipping_package, undefined);
  const sql = async (_strings, table) => { assert.equal(table, 'orders'); return [{data: noStoredBox}]; };
  const result = await createOrderLabel(sql, noStoredBox.id, {fetchImpl: () => assert.fail('pickup must not call ShipStation')});
  assert.equal(result.reason, 'customer_pickup_no_label');
});
