import crypto from 'node:crypto';
import {buildCustomerIoOutbox} from './customerioOutbox.js';
import {customerIoConfigured, sendTransactionalEmail} from './transactionalEmail.js';
import {buildOrderShippedEvent, resolveOrderIntercomRecipient, trackIntercomEvent} from './intercomEvents.js';
import {qboAccessContext} from './qboTokens.js';
import {qboPoRequest} from './qboPurchaseOrders.js';
import {decryptVendorToken, encryptVendorToken, hashCustomerPickupToken, hashVendorReviewToken, publicAppOrigin} from './vendorPoLinks.js';
import {QBO_FREIGHT_ITEM_NAMES, QBO_FREIGHT_KEY, uncoveredDropShipItems, buildDropShipCustomerNotices, buildQboDropShipPo, customerPickupRequestEmail, orderPickupStatus, pickupRequestRecipients, DropShipError, isWarehouseShortagePo, pickupAddressIssues, planDropShipTracking, planPickupSchedule, vendorPickupScheduledEmail, vendorTrackingEmail} from './dropShip.js';

const SUPPLIER_FROM = 'purchasing@unitemedical.net';
const CUSTOMER_FROM = 'support@unitemedical.net';
const buildCustomerPickupLink = ({poId, token, origin}) => `${new URL(origin).origin}/pickup/${encodeURIComponent(poId)}?token=${encodeURIComponent(token)}`;
const buildVendorPurchaseOrderReviewLink = ({poId, token, origin}) => `${new URL(origin).origin}/vendor/purchase-orders/${encodeURIComponent(poId)}?token=${encodeURIComponent(token)}`;
const json = (value) => JSON.stringify(value);
const sha = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

export async function getRow(sql, table, id) {
  const rows = await sql`SELECT data FROM um_rows WHERE tbl=${table} AND id=${String(id)} AND deleted=false LIMIT 1`;
  return rows[0]?.data || null;
}
export async function rowsWhere(sql, table, predicate) {
  const rows = await sql`SELECT data FROM um_rows WHERE tbl=${table} AND deleted=false AND data @> ${json(predicate)}::jsonb`;
  return rows.map((row) => row.data);
}
export async function patchPo(sql, id, patch, {status = null} = {}) {
  const rows = status
    ? await sql`UPDATE um_rows SET data=data || ${json(patch)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${id} AND deleted=false AND data->>'status'=${status} RETURNING data`
    : await sql`UPDATE um_rows SET data=data || ${json(patch)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${id} AND deleted=false RETURNING data`;
  return rows[0]?.data || null;
}
export async function audit(sql, kind, {refId, orderId = null, actorId = null, payload = {}, at = new Date().toISOString()}) {
  const id = `${kind}-${refId}-${sha(at + json(payload)).slice(0, 10)}`;
  await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('audit_log',${id},${json({id, kind, ref_id: refId, order_id: orderId, actor_id: actorId, payload, created_at: at})}::jsonb,false,now()) ON CONFLICT(tbl,id) DO NOTHING`;
}

const qboText = (value) => String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function qboQueryOne(context, query) {
  const result = await qboPoRequest(context, 'query', {query});
  const response = result?.QueryResponse || {};
  const key = Object.keys(response).find((name) => Array.isArray(response[name]));
  return key ? response[key][0] || null : null;
}

// Finds the QuickBooks vendor and item IDs a PO needs, so nothing is approved that QuickBooks would reject.
export async function resolveQboRefs(sql, context, po, vendor) {
  const issues = [];
  let vendorQboId = vendor?.qbo_vendor_id || vendor?.qbo_id || po.vendor_qbo_id || null;
  if (!vendorQboId && vendor?.name) {
    const found = await qboQueryOne(context, `select * from Vendor where DisplayName = '${qboText(vendor.name)}'`).catch(() => null);
    vendorQboId = found?.Active === false ? null : found?.Id || null;
  }
  if (!vendorQboId) issues.push(`QuickBooks has no active vendor named “${vendor?.name || po.vendor_name}”. Add the QuickBooks vendor ID on the vendor record or match the name exactly.`);
  const itemIds = {};
  const products = await sql`SELECT data FROM um_rows WHERE tbl IN ('commerce_products','products') AND deleted=false AND data->>'sku' = ANY(${(po.line_items || []).map((line) => line.sku)})`;
  for (const line of po.line_items || []) {
    const product = products.map((row) => row.data).find((row) => row.sku === line.sku && (row.qbo_item_id || row.qbo_id));
    let id = line.qbo_item_id || product?.qbo_item_id || product?.qbo_id || null;
    if (!id) {
      const found = await qboQueryOne(context, `select * from Item where Sku = '${qboText(line.sku)}'`).catch(() => null)
        || await qboQueryOne(context, `select * from Item where Name = '${qboText(line.sku)}'`).catch(() => null);
      id = found?.Active === false ? null : found?.Id || null;
    }
    if (id) itemIds[line.sku] = String(id);
    else issues.push(`${line.sku}: no active QuickBooks item with this SKU or name.`);
  }
  if (Number(po.supplier_freight) > 0) {
    for (const name of QBO_FREIGHT_ITEM_NAMES) {
      const found = await qboQueryOne(context, `select * from Item where Name = '${qboText(name)}'`).catch(() => null);
      if (found?.Id && found.Active !== false) { itemIds[QBO_FREIGHT_KEY] = String(found.Id); break; }
    }
    if (!itemIds[QBO_FREIGHT_KEY]) issues.push('Supplier freight: QuickBooks needs an active item named “Freight” to book it on the PO.');
  }
  return {vendorQboId, itemIds, issues};
}

export async function qboPrecheck(sql, po, vendor) {
  let context;
  try { context = await qboAccessContext(sql); } catch { return {ok: false, issues: ['QuickBooks is not connected. Reconnect QuickBooks or choose “Email the supplier from Unite”.']}; }
  const refs = await resolveQboRefs(sql, context, po, vendor);
  if (refs.issues.length) return {ok: false, issues: refs.issues};
  const clash = await qboQueryOne(context, `select * from PurchaseOrder where DocNumber = '${qboText(po.doc_number)}'`).catch(() => null);
  if (clash && !String(clash.PrivateNote || '').includes(po.id)) return {ok: false, issues: [`QuickBooks already has PO ${po.doc_number}.`]};
  return {ok: true, context, refs};
}

async function vendorLink(sql, po) {
  if (po.vendor_link_ciphertext) {
    try { return {link: buildVendorPurchaseOrderReviewLink({poId: po.id, token: decryptVendorToken(po.vendor_link_ciphertext), origin: publicAppOrigin()}), po}; } catch { /* rotate below */ }
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const updated = await patchPo(sql, po.id, {vendor_review_token_hash: hashVendorReviewToken(token, po.id, Number(po.revision || 1)), vendor_review_revision: Number(po.revision || 1), vendor_link_ciphertext: encryptVendorToken(token)});
  return {link: buildVendorPurchaseOrderReviewLink({poId: po.id, token, origin: publicAppOrigin()}), po: updated || po};
}

// Emails the supplier the blind-ship instructions and the tracking link.
export async function emailVendorTrackingLink(sql, po, {reminder = false, actorId = null, now = new Date()} = {}) {
  if (!po.vendor_email) throw new DropShipError('Add the supplier’s email on their vendor record.');
  const {link, po: current} = await vendorLink(sql, po);
  const message = vendorTrackingEmail({po: current, link, reminder});
  const count = Number(current.vendor_email_count || 0) + 1;
  const result = await sendTransactionalEmail({
    to: current.vendor_email, transactional_message_id: 'supplier_purchase_order', from: SUPPLIER_FROM, ...message,
    message_data: {purchase_order_id: current.id, purchase_order_number: current.qbo?.doc_number || current.doc_number, drop_ship: true},
    idempotency_key: `drop_ship_vendor:${current.id}:${count}`,
  });
  const at = new Date(now).toISOString();
  const patch = result.ok
    ? {vendor_email_status: 'sent', vendor_emailed_at: at, vendor_email_count: count, ...(reminder ? {tracking_reminder_at: at} : {})}
    : {vendor_email_status: 'failed', vendor_email_error: String(result.reason || 'send_failed').slice(0, 200)};
  const updated = await patchPo(sql, current.id, patch);
  await audit(sql, reminder ? 'drop_ship.vendor_reminded' : 'drop_ship.vendor_emailed', {refId: current.id, orderId: current.order_id, actorId, payload: {ok: Boolean(result.ok), reason: result.reason || null}, at});
  return {ok: Boolean(result.ok), reason: result.reason || null, purchase_order: updated};
}

// Creates the PO in QuickBooks, has QuickBooks email it, then emails the tracking link. Safe to retry.
export async function deliverDropShipPo(sql, poId, {actorId = null, vendor = null, now = new Date()} = {}) {
  const claimAt = new Date(now).toISOString();
  const stale = new Date(new Date(now).getTime() - 120000).toISOString();
  const claimed = await sql`UPDATE um_rows SET data=data || ${json({delivery_claim: claimAt})}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${poId} AND deleted=false AND data->>'status'='approved' AND (data->>'delivery_claim' IS NULL OR data->>'delivery_claim' < ${stale}) RETURNING data`;
  let po = claimed[0]?.data;
  if (!po) return {ok: false, reason: 'delivery_in_progress'};
  try {
    if (po.delivery === 'quickbooks') {
      let context;
      try { context = await qboAccessContext(sql); } catch { throw new DropShipError('QuickBooks is not connected.'); }
      if (!po.qbo?.po_id) {
        const refs = await resolveQboRefs(sql, context, po, vendor);
        if (refs.issues.length) throw new DropShipError(refs.issues.join(' '));
        const body = buildQboDropShipPo(po, {vendorQboId: refs.vendorQboId, itemIds: refs.itemIds, txnDate: claimAt.slice(0, 10)});
        const created = (await qboPoRequest(context, 'purchaseorder', {body, requestId: `${po.id}-r${po.revision || 1}`}))?.PurchaseOrder;
        if (!created?.Id) throw new DropShipError('QuickBooks did not return the new purchase order.');
        po = await patchPo(sql, po.id, {vendor_qbo_id: refs.vendorQboId, qbo: {...(po.qbo || {}), status: 'created', po_id: String(created.Id), doc_number: created.DocNumber || po.doc_number, created_at: claimAt}});
      }
      if (!po.qbo?.sent_at) {
        await qboPoRequest(context, `purchaseorder/${po.qbo.po_id}/send`, {method: 'POST', params: po.vendor_email ? {sendTo: po.vendor_email} : {}});
        po = await patchPo(sql, po.id, {qbo: {...po.qbo, status: 'sent', sent_at: new Date().toISOString(), error: null}});
      }
    }
    const sentAt = new Date().toISOString();
    po = await patchPo(sql, po.id, {status: 'sent', sent_at: po.sent_at || sentAt, delivery_error: null, delivery_claim: null}, {status: 'approved'}) || po;
    await audit(sql, 'drop_ship.po_sent', {refId: po.id, orderId: po.order_id, actorId, payload: {delivery: po.delivery, qbo_po_id: po.qbo?.po_id || null}});
    const email = await emailVendorTrackingLink(sql, po, {actorId});
    const pickup = po.customer_pickup ? await emailCustomerPickupRequest(sql, email.purchase_order || po, {actorId}) : null;
    return {ok: true, purchase_order: pickup?.purchase_order || email.purchase_order || po, vendor_email: email.ok ? 'sent' : 'failed', vendor_email_reason: email.reason, customer_pickup_request: pickup ? (pickup.ok ? 'sent' : pickup.reason) : null};
  } catch (error) {
    const message = error instanceof DropShipError ? error.message : `QuickBooks error: ${String(error.message || error).slice(0, 300)}`;
    po = await patchPo(sql, poId, {delivery_error: message, delivery_claim: null, qbo: {...(po.qbo || {}), status: po.qbo?.po_id ? 'created' : 'failed', error: message}});
    await audit(sql, 'drop_ship.delivery_failed', {refId: poId, orderId: po?.order_id, actorId, payload: {error: message}});
    return {ok: false, reason: message, purchase_order: po};
  }
}

// Two suppliers reporting tracking at the same moment can each see the other as unshipped; settle the order afterwards.
async function markDropShipOrderShippedIfDone(sql, orderId, at) {
  const pos = await sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'order_id'=${orderId} AND data->>'source'='drop_ship' AND data->>'shipment_id' IS NULL`.then((r) => r.map((row) => row.data));
  if (uncoveredDropShipItems(pos).length) return;
  await sql`UPDATE um_rows SET data=data || ${json({status: 'shipped', fulfillment_status: 'fulfilled', shipped_at: at, updated_at: at})}::jsonb, updated_at=now()
    WHERE tbl='orders' AND id=${orderId} AND deleted=false AND data->>'fulfillment_mode'='vendor_drop_ship' AND data->>'status' NOT IN ('shipped','delivered','cancelled','canceled','refunded','closed')
    AND NOT EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'order_id'=${orderId} AND data->>'source'='drop_ship' AND data->>'shipment_id' IS NULL AND data->>'status' NOT IN ('shipped','cancelled'))`;
}

// Saves a tracking number from the supplier link or staff, marks the order shipped and queues the customer notice.
export async function recordDropShipTracking(sql, {poId, input, source, actorId = null, now = new Date()}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const po = await getRow(sql, 'purchase_orders', poId);
    const order = po?.order_id ? await getRow(sql, 'orders', po.order_id) : null;
    const siblings = order && !po.shipment_id ? await sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'order_id'=${order.id} AND data->>'source'='drop_ship' AND data->>'shipment_id' IS NULL`.then((rows) => rows.map((row) => row.data)) : [];
    const plan = planDropShipTracking({po, order, input, source, actorId, siblings, now});
    if (!plan.ok || plan.duplicate) return plan;
    const [organizations, notificationRecipients] = await Promise.all([
      sql`SELECT data FROM um_rows WHERE tbl='organizations' AND deleted=false`.then((rows) => rows.map((row) => row.data)),
      sql`SELECT data FROM um_rows WHERE tbl='account_notification_recipients' AND deleted=false`.then((rows) => rows.map((row) => row.data)).catch(() => []),
    ]);
    const notices = plan.inbound || !plan.order_changed ? [] : buildDropShipCustomerNotices({order: plan.order, entry: plan.entry, organizations, notificationRecipients, now}).map((notice) => buildCustomerIoOutbox(notice.args));
    const at = plan.entry.reported_at;
    const poLink = po.shipment_id ? {shortage_po_id: po.id} : {drop_ship_po_id: po.id};
    const shippedFields = ['status', 'fulfillment_status', 'tracking_number', 'carrier', 'shipped_at', ...(po.shipment_id ? ['shipment_plan'] : [])];
    const orderPatch = plan.order_changed ? {...Object.fromEntries(shippedFields.filter((k) => plan.order[k] !== undefined).map((k) => [k, plan.order[k]])), ...poLink, updated_at: at} : {...poLink, updated_at: at};
    const auditRow = {id: `drop_ship.tracking-${plan.entry.id}`, kind: 'drop_ship.tracking_recorded', ref_id: po.id, order_id: order.id, actor_id: actorId, payload: {source, carrier: plan.entry.carrier_label, tracking_number: plan.entry.tracking_number, kind: plan.entry.kind, customer_notices: notices.length}, created_at: at};
    const task = notices.length || plan.inbound || !plan.order_changed ? null : {id: `task_tracking_${order.id}`, kind: 'tracking_recipient_required', subject: `Send drop-ship tracking to the customer · ${order.source_order_number || order.id}`, owner_email: 'ops@unitemedical.net', status: 'open', ref_type: 'order', ref_id: order.id, payload: {tracking_number: plan.entry.tracking_number, carrier: plan.entry.carrier_label}, created_at: at};
    const results = await sql.transaction((tx) => [
      // A split order's shipment plan is rewritten whole, so only save if the warehouse leg didn't change it meanwhile.
      po.shipment_id && plan.order_changed
        ? tx`UPDATE um_rows SET data=${json(plan.purchase_order)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${po.id} AND deleted=false AND data=${json(po)}::jsonb AND EXISTS (SELECT 1 FROM um_rows WHERE tbl='orders' AND id=${order.id} AND deleted=false AND data->'shipment_plan' IS NOT DISTINCT FROM ${json(order.shipment_plan ?? null)}::jsonb AND data->>'status' IS NOT DISTINCT FROM ${order.status ?? null}) RETURNING id`
        : tx`UPDATE um_rows SET data=${json(plan.purchase_order)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${po.id} AND deleted=false AND data=${json(po)}::jsonb RETURNING id`,
      tx`UPDATE um_rows SET data=data || ${json(orderPatch)}::jsonb, updated_at=now() WHERE tbl='orders' AND id=${order.id} AND deleted=false AND EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb) RETURNING id`,
      ...(plan.shipment ? [tx`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'shipments',${plan.shipment.id},${json(plan.shipment)}::jsonb,false,now() WHERE EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb) ON CONFLICT(tbl,id) DO NOTHING`] : []),
      ...(plan.order_changed && plan.order.status === 'shipped' && order.commerce_order_id ? [tx`UPDATE um_rows SET data=data || ${json({fulfillment_status: 'fulfilled', tracking_number: plan.entry.tracking_number, shipped_at: at, updated_at: at})}::jsonb, updated_at=now() WHERE tbl='commerce_orders' AND id=${order.commerce_order_id} AND deleted=false AND EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb)`] : []),
      ...notices.map((row) => tx`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'customerio_outbox',${row.id},${json(row)}::jsonb,false,now() WHERE EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb) ON CONFLICT(tbl,id) DO NOTHING`),
      ...(task ? [tx`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'tasks',${task.id},${json(task)}::jsonb,false,now() WHERE EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb) ON CONFLICT(tbl,id) DO NOTHING`] : []),
      tx`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'audit_log',${auditRow.id},${json(auditRow)}::jsonb,false,now() WHERE EXISTS (SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND id=${po.id} AND data->'shipments' @> ${json([{id: plan.entry.id}])}::jsonb) ON CONFLICT(tbl,id) DO NOTHING`,
    ]);
    if (!results[0]?.length) continue;
    if (siblings.length > 1) await markDropShipOrderShippedIfDone(sql, order.id, at);
    if (plan.purchase_order?.customer_pickup) await syncOrderPickupStatus(sql, plan.purchase_order, now);
    if (notices.length && !customerIoConfigured()) await sendQueuedNoticesDirect(sql, notices);
    if (plan.first && plan.order_changed) {
      try {
        const recipient = await resolveOrderIntercomRecipient(sql, plan.order);
        const event = recipient && buildOrderShippedEvent({order: plan.order, shipment: plan.shipment, ...recipient, createdAt: at});
        if (event) await trackIntercomEvent(event);
      } catch { /* the email notice is already queued */ }
    }
    return {...plan, customer_notices: notices.length};
  }
  return {ok: false, reason: 'This purchase order changed. Try again.'};
}

// Without Customer.io the outbox never drains, so send these notices now and mark them sent.
async function sendQueuedNoticesDirect(sql, notices) {
  for (const row of notices) {
    const result = await sendTransactionalEmail({to: row.to_address, from: row.from_address, subject: row.subject, body: row.body, idempotency_key: row.idempotency_key});
    if (!result.ok) continue;
    const at = new Date().toISOString();
    await sql`UPDATE um_rows SET data=data || ${json({status: 'sent', provider: result.provider, provider_message_id: result.provider_message_id || null, attempts: 1, last_attempt_at: at, next_retry_at: null, updated_at: at})}::jsonb, updated_at=now()
      WHERE tbl='customerio_outbox' AND id=${row.id} AND data->>'status'='queued'`.catch(() => null);
  }
}

async function customerPickupLink(sql, po) {
  if (po.customer_pickup_link_ciphertext) {
    try { return {link: buildCustomerPickupLink({poId: po.id, token: decryptVendorToken(po.customer_pickup_link_ciphertext), origin: publicAppOrigin()}), po}; } catch { /* rotate below */ }
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const updated = await patchPo(sql, po.id, {customer_pickup_token_hash: hashCustomerPickupToken(token, po.id), customer_pickup_link_ciphertext: encryptVendorToken(token)});
  return {link: buildCustomerPickupLink({poId: po.id, token, origin: publicAppOrigin()}), po: updated || po};
}

async function noticeContacts(sql) {
  return Promise.all([
    sql`SELECT data FROM um_rows WHERE tbl='organizations' AND deleted=false`.then((rows) => rows.map((row) => row.data)),
    sql`SELECT data FROM um_rows WHERE tbl='account_notification_recipients' AND deleted=false`.then((rows) => rows.map((row) => row.data)).catch(() => []),
  ]);
}

// Emails the customer a Unite-branded link to send their carrier, pickup date and BOL/PRO. Never names the supplier.
export async function emailCustomerPickupRequest(sql, po, {reminder = false, actorId = null, now = new Date()} = {}) {
  if (!po?.customer_pickup || isWarehouseShortagePo(po)) return {ok: false, reason: 'not_customer_pickup', purchase_order: po};
  const at = new Date(now).toISOString();
  if (pickupAddressIssues(po.pickup_address).length) {
    const updated = await patchPo(sql, po.id, {customer_pickup_request_status: 'needs_pickup_address'});
    await syncOrderPickupStatus(sql, updated || po, now);
    return {ok: false, reason: 'pickup_address_required', purchase_order: updated || po};
  }
  const order = po.order_id ? await getRow(sql, 'orders', po.order_id) : null;
  if (!order) return {ok: false, reason: 'order_not_found', purchase_order: po};
  const [organizations, notificationRecipients] = await noticeContacts(sql);
  const recipients = pickupRequestRecipients({order, organizations, notificationRecipients});
  if (!recipients.length) {
    const updated = await patchPo(sql, po.id, {customer_pickup_request_status: 'no_customer_email'});
    return {ok: false, reason: 'no_customer_email', purchase_order: updated || po};
  }
  const {link, po: current} = await customerPickupLink(sql, po);
  const message = customerPickupRequestEmail({po: current, order, link, reminder});
  const count = Number(current.customer_pickup_email_count || 0) + 1;
  const results = [];
  for (const to of recipients) {
    results.push(await sendTransactionalEmail({
      to, transactional_message_id: 'customer_pickup_request', from: CUSTOMER_FROM, ...message,
      message_data: {order_id: order.id, order_number: current.order_number, pickup_link: link, reminder},
      idempotency_key: `customer_pickup:${current.id}:${count}:${sha(to).slice(0, 12)}`,
    }));
  }
  const ok = results.some((result) => result.ok);
  const reason = ok ? null : String(results.find((result) => result.reason)?.reason || 'send_failed').slice(0, 200);
  const patch = ok
    ? {customer_pickup_request_status: 'sent', customer_pickup_requested_at: current.customer_pickup_requested_at || at, customer_pickup_emailed_at: at, customer_pickup_email_count: count, customer_pickup_recipients: recipients, ...(reminder ? {customer_pickup_reminder_at: at} : {})}
    : {customer_pickup_request_status: 'failed', customer_pickup_request_error: reason};
  const updated = await patchPo(sql, current.id, patch);
  await audit(sql, reminder ? 'drop_ship.customer_pickup_reminded' : 'drop_ship.customer_pickup_requested', {refId: current.id, orderId: current.order_id, actorId, payload: {ok, reason, recipients: recipients.length}, at});
  await syncOrderPickupStatus(sql, updated || current, now);
  return {ok, reason, purchase_order: updated || current};
}

// Copies the pickup state onto the order (and its order-workspace record) so the order page shows where it stands.
export async function syncOrderPickupStatus(sql, po, now = new Date()) {
  if (!po?.customer_pickup || !po.order_id) return null;
  const status = orderPickupStatus(po, now);
  try {
    const rows = await sql`UPDATE um_rows SET data=data || ${json({pickup_status: status})}::jsonb, updated_at=now() WHERE tbl='orders' AND id=${po.order_id} AND deleted=false RETURNING data->>'commerce_order_id' AS commerce_order_id`;
    const commerceId = rows[0]?.commerce_order_id;
    if (commerceId) await sql`UPDATE um_rows SET data=data || ${json({pickup_status: status})}::jsonb, updated_at=now() WHERE tbl='commerce_orders' AND id=${commerceId} AND deleted=false`;
  } catch { /* the PO remains the source of truth; the order copy refreshes on the next pickup event */ }
  return status;
}

async function emailVendorPickupScheduled(sql, po, {actorId = null} = {}) {
  if (!po.vendor_email) return {ok: false, reason: 'no_vendor_email', purchase_order: po};
  const {link, po: current} = await vendorLink(sql, po);
  const message = vendorPickupScheduledEmail({po: current, link});
  const result = await sendTransactionalEmail({
    to: current.vendor_email, transactional_message_id: 'supplier_pickup_scheduled', from: SUPPLIER_FROM, ...message,
    message_data: {purchase_order_id: current.id, purchase_order_number: current.qbo?.doc_number || current.doc_number, bol_number: current.pickup_schedule.bol_number},
    // Every change to the booking (carrier, BOL, date, contact) gets a new scheduled_at, so the supplier always hears about it.
    idempotency_key: `pickup_scheduled:${current.id}:${current.pickup_schedule.scheduled_at}:${current.vendor_pickup_notice_failures || 0}`,
  });
  const at = new Date().toISOString();
  const updated = await patchPo(sql, current.id, result.ok ? {vendor_pickup_notice_status: 'sent', vendor_pickup_notice_at: at, vendor_pickup_notice_for: current.pickup_schedule.scheduled_at} : {vendor_pickup_notice_status: 'failed', vendor_pickup_notice_failures: (current.vendor_pickup_notice_failures || 0) + 1, vendor_pickup_notice_error: String(result.reason || 'send_failed').slice(0, 200)});
  await audit(sql, 'drop_ship.vendor_pickup_notified', {refId: current.id, orderId: current.order_id, actorId, payload: {ok: Boolean(result.ok), reason: result.reason || null}, at});
  return {ok: Boolean(result.ok), reason: result.reason || null, purchase_order: updated || current};
}

// Saves the customer's carrier, pickup date and BOL/PRO on the PO, then passes them to the supplier.
export async function recordPickupSchedule(sql, {poId, input, source, actorId = null, now = new Date()}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const po = await getRow(sql, 'purchase_orders', poId);
    const order = po?.order_id ? await getRow(sql, 'orders', po.order_id) : null;
    const plan = planPickupSchedule({po, order, input, source, actorId, now});
    if (!plan.ok) return plan;
    if (plan.duplicate) {
      // Resubmitting the same details retries a supplier email that never went out.
      if (po.vendor_pickup_notice_status === 'sent' && po.vendor_pickup_notice_for === po.pickup_schedule?.scheduled_at) return plan;
      const vendor = await emailVendorPickupScheduled(sql, po, {actorId});
      await syncOrderPickupStatus(sql, vendor.purchase_order || po, now);
      return {...plan, purchase_order: vendor.purchase_order || po, vendor_email: vendor.ok ? 'sent' : vendor.reason};
    }
    const saved = await sql`UPDATE um_rows SET data=${json(plan.purchase_order)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${po.id} AND deleted=false AND data=${json(po)}::jsonb RETURNING data`;
    if (!saved.length) continue;
    await audit(sql, 'drop_ship.pickup_scheduled', {refId: po.id, orderId: po.order_id, actorId, payload: {source, carrier_name: plan.schedule.carrier_name, bol_number: plan.schedule.bol_number, pickup_date: plan.schedule.pickup_date, changed: plan.changed}, at: plan.schedule.scheduled_at});
    const vendor = await emailVendorPickupScheduled(sql, saved[0].data, {actorId});
    await syncOrderPickupStatus(sql, vendor.purchase_order || saved[0].data, now);
    return {...plan, purchase_order: vendor.purchase_order || saved[0].data, vendor_email: vendor.ok ? 'sent' : vendor.reason};
  }
  return {ok: false, reason: 'This order changed. Try again.'};
}
