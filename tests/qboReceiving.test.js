import assert from 'node:assert/strict';
import test from 'node:test';
import { createQboPurchaseOrderWebhook, qboPurchaseOrderEvents } from '../api/hooks/qbo.js';
import { hmacBase64 } from '../api/_lib/http.js';
import { importEmailedPurchaseOrder, QBO_RECEIVING_SOURCE } from '../api/_lib/qboReceiving.js';
import { validateVendorPurchaseOrderDelivery } from '../api/vendor/purchase-orders/send.js';
import { planPurchaseOrderReceipt } from '../api/wms/receive.js';
import { buildStaffWorkspace } from '../api/_lib/staffWorkspace.js';
import { createQboReceivingWorker } from '../api/qbo/receiving-import.js';

const now = new Date('2026-12-02T15:00:00Z');
const context = { realmId: '444', environment: 'sandbox' };
const notification = {
  id: 'sandbox-notification-1', type: 'qbo.purchaseorder.emailed.v1',
  intuitaccountid: '444', intuitentityid: '321', time: now.toISOString(),
};
const [event] = qboPurchaseOrderEvents([notification]);
const item = { sku: 'KNEE-A', name: 'Knee brace' };
const purchaseOrder = {
  Id: '321', SyncToken: '2', DocNumber: 'PO-321', TxnDate: '2026-12-02',
  POStatus: 'Open', EmailStatus: 'EmailSent', TotalAmt: 36,
  VendorRef: { value: '10', name: 'Fixture supplier' },
  ShipAddr: { Line1: 'Unite Medical', Line2: '1487 Trae Lane', Line3: 'Lithia Springs, GA 30122' },
  Line: [
    { DetailType: 'ItemBasedExpenseLineDetail', Amount: 36, ItemBasedExpenseLineDetail: { ItemRef: { value: '7' }, Qty: 3, UnitPrice: 12 } },
    { DetailType: 'DescriptionOnly', Amount: 0, Description: 'Instructions' },
  ],
};

function database({ goods = [item], mappings = [], nativeDuplicate = false } = {}) {
  let po;
  let writes = 0;
  const sql = async (strings, ...args) => {
    const query = strings.join('?').replace(/\s+/g, ' ');
    if (query.startsWith('SELECT data,deleted')) return po ? [{ data: structuredClone(po), deleted: false }] : [];
    if (query.includes("tbl='warehouses'")) return [{ data: { id: 'wh_unite', active: true } }];
    if (query.includes("tbl='commerce_products'")) return mappings.map((data) => ({ data }));
    if (query.includes("tbl='products'")) return goods.map((data) => ({ data }));
    if (query.startsWith('INSERT INTO um_rows')) {
      if (po || nativeDuplicate) return [];
      po = JSON.parse(args[1]);
      writes++;
      return [{ id: po.id }];
    }
    if (query.startsWith('UPDATE um_rows')) {
      assert.deepEqual(JSON.parse(args[2]), po);
      po = { ...po, ...JSON.parse(args[0]) };
      writes++;
      return [{ id: po.id }];
    }
    if (query.startsWith('SELECT id FROM um_rows')) return po ? [{ id: po.id }] : [];
    assert.fail(query);
  };
  return { sql, get po() { return po; }, set po(value) { po = value; }, get writes() { return writes; } };
}

function fixtureRequest(po = purchaseOrder, { missingSku = false, itemLookup = true } = {}) {
  return async (activeContext, route, options) => {
    assert.equal(activeContext, context);
    if (route === 'purchaseorder/321') return { PurchaseOrder: po };
    assert.equal(itemLookup, true);
    assert.equal(route, 'query');
    assert.match(options.query, /SELECT \* FROM Item where Id IN \('7'\)/i);
    assert.equal(options.body, undefined);
    return { QueryResponse: { Item: [{ Id: '7', Sku: missingSku ? 'UNMAPPED' : item.sku }] } };
  };
}

test('only the signed emailed CloudEvent is stored, and repeated deliveries share one event identity', async () => {
  const raw = JSON.stringify([notification, { ...notification, type: 'qbo.purchaseorder.created.v1' },
    { ...notification, intuitentityid: '' }]);
  const env = { DATABASE_URL: 'fixture', QBO_PO_WEBHOOK_VERIFIER: 'fixture-secret' };
  const storing = [];
  const handler = createQboPurchaseOrderWebhook({ env, getSql: () => async (strings, payload) => {
    assert.match(strings.join('?'), /ON CONFLICT \(tbl,id\) DO NOTHING/);
    storing.push(...JSON.parse(payload));
  } });
  const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  await handler({ method: 'POST', body: raw, headers: { 'intuit-signature': 'invalid' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(storing.length, 0);
  const req = { method: 'POST', body: raw, headers: { 'intuit-signature': hmacBase64(env.QBO_PO_WEBHOOK_VERIFIER, raw) } };
  await handler(req, res);
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(storing.length, 2);
  assert.equal(storing[0].id, storing[1].id);
  assert.equal(storing[0].type, 'purchase_order.emailed');
});

test('a sent QuickBooks PO becomes one receivable Unite PO with the original number and no email or stock write', async () => {
  const db = database();
  const first = await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(), now });
  assert.equal(first.status, 'processed');
  assert.equal(db.po.source, QBO_RECEIVING_SOURCE);
  assert.equal(db.po.doc_number, 'PO-321');
  assert.equal(db.po.warehouse_id, 'wh_unite');
  assert.equal(db.po.status, 'sent');
  assert.equal(db.po.line_items[0].sku, item.sku);
  assert.equal(db.po.line_items[0].accepted_qty, 0);
  assert.equal(db.po.sent_at, notification.time);
  assert.equal(validateVendorPurchaseOrderDelivery(db.po, {}).reason, 'purchase_order_sent_from_quickbooks');
  const replay = await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(), now });
  assert.equal(replay.poId, first.poId);
  assert.equal(db.writes, 1);

  const session = { user_id: 'darren-test', role: 'warehouse_operator' };
  const workspace = buildStaffWorkspace({ purchase_orders: [db.po] }, session, { now });
  assert.equal(workspace.items[0].title, 'Receive PO-321');
  assert.match(workspace.items[0].href, /admin\/inventory\/receive\?po=/);
  const body = { ref_type: 'purchase_order', ref_id: db.po.id, warehouse_id: 'wh_unite',
    idempotency_key: 'fixture-receipt-100', lines: [{ sku: item.sku, qty: 2, lot_number: 'L25', expiration_date: '2028-01-01' }] };
  assert.equal(planPurchaseOrderReceipt({ po: db.po, products: [item], body, session, now }).updated_po.status, 'partial');
  assert.equal(planPurchaseOrderReceipt({ po: db.po, products: [item], body: { ...body, warehouse_id: 'wh_cato' }, session, now }).reason,
    'qbo_po_warehouse_mismatch');
});

test('wrong company, drop-ship POs, unavailable email evidence and unmapped SKUs do not create a receiving PO', async () => {
  const db = database();
  assert.equal((await importEmailedPurchaseOrder(db.sql, event, { ...context, realmId: '999' },
    { request: () => assert.fail('Unrelated company was fetched'), now })).reason, 'qbo_other_company');
  const drop = { ...purchaseOrder, ShipAddr: { Line1: 'Other receiving address' } };
  assert.equal((await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(drop), now })).reason, 'qbo_po_different_ship_to');
  await assert.rejects(importEmailedPurchaseOrder(db.sql, event, context,
    { request: fixtureRequest({ ...purchaseOrder, EmailStatus: 'NotSet' }), now }), /qbo_po_email_status_pending/);
  const unmapped = await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(purchaseOrder, { missingSku: true }), now });
  assert.equal(unmapped.reason, 'qbo_po_item_mapping_required:7');
  assert.equal(db.writes, 0);
});

test('approved SKU mappings avoid name guesses and a prior manual PO is not duplicated', async () => {
  const db = database({ mappings: [{ sku: item.sku, qbo_item_id: '7' }], nativeDuplicate: true });
  const result = await importEmailedPurchaseOrder(db.sql, event, context,
    { request: fixtureRequest(purchaseOrder, { itemLookup: false }), now });
  assert.equal(result.reason, 'qbo_po_existing_unite_record');
  assert.equal(db.writes, 0);
});

test('resending a changed PO after a receipt preserves receiving history and holds it for review', async () => {
  const db = database();
  await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(), now });
  db.po = { ...db.po, status: 'partial', last_receipt_id: 'receipt-1', receiving_revision: 1,
    line_items: db.po.line_items.map((line) => ({ ...line, accepted_qty: 2, received_qty: 2 })) };
  const changed = structuredClone(purchaseOrder);
  changed.SyncToken = '3';
  changed.Line[0].ItemBasedExpenseLineDetail.Qty = 4;
  changed.Line[0].Amount = changed.TotalAmt = 48;
  const outcome = await importEmailedPurchaseOrder(db.sql, event, context, { request: fixtureRequest(changed), now });
  assert.equal(outcome.status, 'failed');
  assert.equal(db.po.qbo_receiving_hold, 'qbo_po_changed_after_receiving_started');
  assert.equal(db.po.receiving_revision, 2);
  assert.equal(db.po.line_items[0].accepted_qty, 2);
  assert.equal(db.po.line_items[0].qty, 3);
});

test('the cron authenticates, retries provider failures, and marks blocked imports for admin replay', async () => {
  const recorded = [];
  let claimToken;
  const sql = async (strings, ...args) => {
    const query = strings.join('?');
    if (query.startsWith('WITH due AS')) {
      assert.match(query, /FOR UPDATE SKIP LOCKED/);
      claimToken = args[0];
      return [1, 8, 1].map((attempts, index) => ({ data: { ...event, id: index, attempts } }));
    }
    assert.equal(args[2], claimToken);
    recorded[args[1]] = JSON.parse(args[0]);
    return [];
  };
  let contextReads = 0;
  const handler = createQboReceivingWorker({
    env: { DATABASE_URL: 'fixture', QBO_PO_WEBHOOK_VERIFIER: 'test-verifier', CRON_SECRET: 'cron-fixture' },
    getSql: () => sql,
    getContext: async () => { contextReads++; return context; },
    importOrder: async (_sql, queued) => {
      if (queued.id === 2) return { status: 'failed', reason: 'qbo_po_item_mapping_required:7' };
      throw new Error('quickbooks_request_failed');
    },
  });
  const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 403);
  await handler({ method: 'GET', headers: { authorization: 'Bearer cron-fixture' } }, res);
  assert.equal(contextReads, 1);
  assert.deepEqual(recorded.map((entry) => entry.status), ['retry', 'dead', 'failed']);
  assert.match(recorded[2].last_error, /mapping_required:7/);
});
