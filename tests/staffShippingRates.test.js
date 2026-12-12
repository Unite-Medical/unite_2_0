import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePackages, packOrder, quoteStaffRates} from '../api/_lib/staffShippingRates.js';
import {reviewedSalesShipping} from '../src/lib/salesOrderShipping.js';
import {createShippingRatesHandler} from '../api/admin/shipping-rates.js';
import {planAdminOrderSubmission} from '../api/_lib/adminOrderDraft.js';

const tyfastBox = {id: 'p-box', sku: 'ACT21002-1 OTC 1', name: 'CorDx TyFast', variant: 'Box (1 Test)', status: 'active', shipping_packages: [
  {quantity: 150, weight_lb: 10.36, length_in: 18.5, width_in: 9.25, height_in: 13.18, approved: true},
  {quantity: 1, weight_lb: 0.066, length_in: 6.2, width_in: 3, height_in: 0.7, approved: true},
]};
const tyfastCase = {id: 'p-case', sku: 'ACT21002-1 OTC 1-CASE', name: 'CorDx TyFast', variant: 'Case (150 Tests)', status: 'active', shipping_packages: [{quantity: 1, weight_lb: 10.36, length_in: 18.5, width_in: 9.25, height_in: 13.18, approved: true}]};
const env = {SHIPSTATION_API_KEY: 'k', SHIPSTATION_API_SECRET: 's', UNITE_SHIP_FROM_ZIP: '30122'};
const address = {address1: '1 Main', city: 'Herkimer', province: 'NY', zip: '13350', country: 'US'};

test('Orders pack into full cases, then one partial case weighted by the units in it', () => {
  assert.deepEqual(packOrder([{product_id: 'p-box', quantity: 9000}], [tyfastBox]).packages, [{weight_lb: 10.36, length_in: 18.5, width_in: 9.25, height_in: 13.18, count: 60}]);
  const mixed = packOrder([{product_id: 'p-box', quantity: 160}, {product_id: 'p-case', quantity: 2}], [tyfastBox, tyfastCase]);
  assert.equal(mixed.package_count, 4);
  assert.deepEqual(mixed.packages.map(p => [p.weight_lb, p.count]), [[10.36, 3], [1, 1]]);
  assert.deepEqual(packOrder([{product_id: 'p-box', quantity: 1}], [tyfastBox]).packages[0].weight_lb, 0.07);
  assert.deepEqual(packOrder([{product_id: 'p-x', quantity: 1}], [{id: 'p-x', sku: 'X', name: 'No box', status: 'active'}]).missing.map(m => m.sku), ['X']);
});

test('Box sizes need whole units and positive weight and dimensions within parcel limits', () => {
  assert.equal(normalizePackages([{quantity: 1, weight_lb: 2, length_in: 3, width_in: 4, height_in: 5}, {quantity: 12, weight_lb: 20, length_in: 10, width_in: 10, height_in: 10}])[0].quantity, 12);
  for (const bad of [[], [{quantity: 1.5, weight_lb: 1, length_in: 1, width_in: 1, height_in: 1}], [{quantity: 1, weight_lb: 0, length_in: 1, width_in: 1, height_in: 1}], [{quantity: 1, weight_lb: 200, length_in: 1, width_in: 1, height_in: 1}]])
    assert.throws(() => normalizePackages(bad));
});

test('UPS quotes cost every box and charge the customer a flat $15 per box', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { const body = JSON.parse(opts.body); calls.push(body); return {ok: true, json: async () => body.weight.value === 1 ? [{serviceCode: 'ups_ground', serviceName: 'UPS Ground', shipmentCost: 9, otherCost: 1}] : [{serviceCode: 'ups_ground', serviceName: 'UPS Ground', shipmentCost: 18, otherCost: 2}, {serviceCode: 'ups_next_day_air', serviceName: 'UPS Next Day Air', shipmentCost: 90, otherCost: 0}]}; };
  const q = await quoteStaffRates({lines: [{product_id: 'p-box', quantity: 160}], products: [tyfastBox], address, env, fetchImpl});
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.carrierCode === 'ups' && c.toPostalCode === '13350' && c.dimensions.units === 'inches'));
  assert.deepEqual(q.options.map(o => [o.service, o.carrier_cost, o.charge]), [['ups_ground', 30, 30]], 'next day air was not offered for every box');
  const missing = await quoteStaffRates({lines: [{product_id: 'p-x', quantity: 1}], products: [{id: 'p-x', status: 'active'}], address, env, fetchImpl});
  assert.equal(missing.reason, 'packaging_required');
  await assert.rejects(quoteStaffRates({lines: [{product_id: 'p-box', quantity: 1}], products: [tyfastBox], address: {}, env, fetchImpl}), /ship-to address/);
});

test('A carrier-rate shipping choice keeps our cost and allows a custom customer charge', () => {
  const quote = {carrier: 'ups', service: 'ups_ground', label: 'UPS Ground', carrier_cost: 30, charge: 51, package_count: 2};
  const s = reviewedSalesShipping({shipping_kind: 'carrier', shipping: 45, shipping_quote: quote});
  assert.equal(s.shipping, 45);
  assert.equal(s.shipping_name, 'UPS Ground');
  assert.equal(s.shipping_quote.carrier_cost, 30);
  assert.throws(() => reviewedSalesShipping({shipping_kind: 'carrier', shipping: 45}), /Get UPS rates/);
  assert.equal(reviewedSalesShipping({shipping_kind: 'manual', shipping: 10, shipping_quote: quote}).shipping_quote, undefined);
});

function mockRes() { return {statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(c) { this.body = String(c || ''); }}; }
test('Saving a box size updates the product once and records who changed it', async () => {
  const queries = [];
  const sql = async (strings, ...v) => { const q = strings.join('?'); queries.push([q, v]); if (q.startsWith('SELECT')) return [{data: {id: 'p-box', sku: 'S', status: 'active'}}]; return []; };
  const handler = createShippingRatesHandler({getSql: () => sql, authorize: async () => ({ok: true, session: {role: 'sales', email: 'jacoby@unitemedical.net'}}), env});
  const res = mockRes();
  await handler({method: 'POST', headers: {}, body: {action: 'save_packaging', product_id: 'p-box', packages: [{quantity: 150, weight_lb: 10.36, length_in: 18.5, width_in: 9.25, height_in: 13.18}]}}, res);
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(queries.some(([q, v]) => q.startsWith('UPDATE um_rows') && JSON.parse(v[0]).shipping_packages[0].quantity === 150));
  assert.ok(queries.some(([q]) => q.includes("VALUES('audit_log'")));
  const bad = mockRes();
  await handler({method: 'POST', headers: {}, body: {action: 'save_packaging', product_id: 'p-box', packages: [{quantity: 1}]}}, bad);
  assert.equal(bad.statusCode, 400);
  const get = mockRes();
  await handler({method: 'GET', headers: {}, query: {}}, get);
  assert.equal(get.statusCode, 403, 'only admins read ShipStation’s product list');
});

test('A UPS quote goes stale when items, ship-to or drop-ship change, and the draft loses its shipping review', async () => {
  const {carrierQuoteIssue, carrierQuoteKey} = await import('../src/lib/salesOrderShipping.js');
  const draft = {shipping_kind: 'carrier', lines: [{product_id: 'p-box', quantity: 150}], shipping_address: address};
  const quote = {service: 'ups_ground', carrier_cost: 7.86, charge: 24.43, key: carrierQuoteKey(draft)};
  assert.equal(carrierQuoteIssue({...draft, shipping_quote: quote}), '');
  assert.match(carrierQuoteIssue({...draft, lines: [{product_id: 'p-box', quantity: 300}], shipping_quote: quote}), /changed/);
  assert.match(carrierQuoteIssue({...draft, shipping_address: {...address, zip: '10001'}, shipping_quote: quote}), /changed/);
  assert.match(carrierQuoteIssue({...draft, fulfillment_mode: 'vendor_drop_ship', shipping_quote: quote}), /drop-ship/);
  assert.equal(reviewedSalesShipping({...draft, shipping: 24.43, shipping_quote: quote}).shipping_quote.key, quote.key);
});

test('The quote is keyed to the request and the submitted order retains the rated service', async () => {
  const {carrierQuoteIssue} = await import('../src/lib/salesOrderShipping.js');
  const handler = createShippingRatesHandler({
    getSql: () => async () => [{data: tyfastBox}],
    authorize: async () => ({ok: true, session: {role: 'sales'}}),
    fetchImpl: async () => ({ok: true, json: async () => [{serviceCode: 'ups_ground', shipmentCost: 12}]}),
    env,
  });
  const draft = {id: 'd1', customer_id: 'c1', shipping_kind: 'carrier', shipping_confirmed: true, tax_confirmed: true, events: [],
    lines: [{product_id: 'p-box', quantity: 150}], shipping_address: {...address, recipient: 'Buyer'}, billing_address: address};
  const res = mockRes();
  await handler({method: 'POST', headers: {}, body: {action: 'quote', lines: draft.lines, shipping_address: draft.shipping_address}}, res);
  assert.equal(res.statusCode, 200, res.body);
  const {options, key} = JSON.parse(res.body);
  const shipping_quote = {...options[0], key};
  assert.equal(carrierQuoteIssue({...draft, shipping_quote}), '');
  assert.match(carrierQuoteIssue({...draft, shipping_quote, lines: [{product_id: 'p-box', quantity: 300}]}), /changed/);
  const {order} = planAdminOrderSubmission({...draft, shipping_quote}, {id: 'c1'}, {user_id: 'staff'});
  assert.deepEqual([order.carrier, order.ship_method], ['ups', 'ups_ground']);
});
