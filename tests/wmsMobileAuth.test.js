import assert from 'node:assert/strict';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import { createSessionToken } from '../api/_lib/auth.js';
import mobile from '../api/wms/mobile.js';

const profile = {
  id: 'warehouse-user',
  email: 'warehouse@example.test',
  role: 'warehouse_operator',
  status: 'active',
};
const location = { warehouse_id: 'wh_test', bin_id: 'bin_test' };
const product = { id: 'product_test', sku: 'TEST-SKU' };
const order = { id: 'order_test', status: 'inventory_reserved' };
const item = { id: 'item_test', order_id: order.id, sku: product.sku, qty: 2 };
const lot = { id: 'lot_test', ...location, product_sku: product.sku, qty_remaining: 2 };
const po = { id: 'po_test', status: 'sent', line_items: [{ sku: product.sku, qty: 2 }] };
const tables = {
  profiles: [profile],
  products: [product],
  bins: [{ id: location.bin_id, warehouse_id: location.warehouse_id }],
  purchase_orders: [po],
  orders: [order],
  order_items: [item],
  lots: [lot],
  reservations: [{
    id: 'reservation_test',
    order_id: order.id,
    order_item_id: item.id,
    status: 'held',
    lot_id: lot.id,
    ...location,
  }],
};

function mockDatabase(t) {
  const env = {
    DATABASE_URL: 'postgresql://test:test@db.example.test/test',
    SESSION_SECRET: 'warehouse-mobile-test-only-secret',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  return t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, 'https://api.example.test/sql');
    const { query, params, queries } = JSON.parse(body);
    if (queries) {
      return Response.json({ results: queries.map(({ query }) =>
        query.startsWith('UPDATE um_rows SET') && query.endsWith('RETURNING id')
          ? { fields: [{ name: 'id', dataTypeID: 25 }], rows: [[po.id]] }
          : { fields: [], rows: [] },
      ) });
    }
    if (query.includes("FROM um_rows WHERE tbl IN ('products','commerce_products')")) {
      return Response.json({
        fields: [{ name: 'tbl', dataTypeID: 25 }, { name: 'data', dataTypeID: 3802 }],
        rows: tables.products.map(row => ['products', JSON.stringify(row)]),
      });
    }
    const table = query.match(/FROM um_rows WHERE tbl='([^']+)'/)?.[1] ??
      (query.includes('FROM um_rows WHERE tbl=$1') ? params[0] : null);
    const idParam = query.match(/ AND id=\$(\d+)/)?.[1];
    const rows = (tables[table] ?? []).filter(row => !idParam || row.id === params[Number(idParam) - 1]);
    return Response.json({
      fields: [{ name: 'data', dataTypeID: 3802 }],
      rows: rows.map(row => [JSON.stringify(row)]),
    });
  });
}

async function post(body, authenticated = true) {
  const req = new IncomingMessage(new Socket());
  req.method = 'POST';
  req.url = '/api/wms/mobile';
  req.headers = authenticated
    ? { cookie: `um_session=${createSessionToken({ ...profile, user_id: profile.id })}` }
    : {};
  req.push(JSON.stringify({ idempotency_key: 'mobile-test-request', confirmed: true, cases: 0, eaches: 2, ...location, ...body }));
  req.push(null);
  const res = {
    setHeader() {},
    end(payload) { this.body = JSON.parse(payload); },
  };
  await mobile(req, res);
  return res;
}

test('mobile Receive forwards the session cookie and records the authenticated receiver', async t => {
  mockDatabase(t);
  const res = await post({
    action: 'receive', sku: product.sku, po_id: po.id,
    lot_number: 'TEST-LOT', expiration_date: '2099-12-31',
  });

  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.receipt.received_by, profile.id);
  assert.equal(res.body.receipt.lines[0].qty, 2);
});

test('mobile Pick-scan forwards the session cookie and records the authenticated picker', async t => {
  mockDatabase(t);
  const res = await post({
    action: 'pick', barcode: product.sku, order_id: order.id, order_item_id: item.id, lot_id: lot.id,
  });

  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.event.scanned_by, profile.id);
  assert.equal(res.body.event.units_verified, 2);
});

test('mobile Receive and Pick-scan still reject requests without a session', async t => {
  const fetch = mockDatabase(t);
  for (const action of ['receive', 'pick']) {
    const res = await post({ action }, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error, 'authentication_required');
  }
  assert.equal(fetch.mock.callCount(), 0);
});
