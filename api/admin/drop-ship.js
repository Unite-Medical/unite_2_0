import crypto from 'node:crypto';
import {get, put} from '@vercel/blob';
import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../_lib/auth.js';
import {readRawBody, sendJson} from '../_lib/http.js';
import {customerInScope, operationalCustomerScope} from '../_lib/operationalScope.js';
import {
  canApproveDropShip, CARRIERS, CUSTOMER_PO_MAX_BYTES, CUSTOMER_PO_TYPES, DROP_SHIP_MODE, DROP_SHIP_ROLES, DropShipError,
  dropShipEligibility, dropShipIssues, dropShipPoId, isDropShipOrder, packingSlipView,
  SHORTAGE_SHIPMENT_ID, shortagePoId, shortageShipment, shortageItems, planSupplierPos, supplierPart,
  planDropShipApproval, staffDropShipView, suggestDropShipVendors,
  isCustomerPickupOrder, withCustomerPickup, pickupFlagPatch, normalizePickupAddress,
} from '../_lib/dropShip.js';
import {renderPackingSlipPdf} from '../_lib/dropShipPackingSlip.js';
import {holdReceivedSupplierStock, supplierStockHoldBlocker} from '../_lib/supplierStockHold.js';
import {atomicTransition} from '../_lib/atomicTransition.js';
import {audit, deliverDropShipPo, emailCustomerPickupRequest, emailVendorTrackingLink, getRow, patchPo, qboPrecheck, recordDropShipTracking, recordPickupSchedule, rowsWhere} from '../_lib/dropShipStore.js';

const json = (value) => JSON.stringify(value);
const MAGIC = {pdf: (b) => b.subarray(0, 4).toString('latin1') === '%PDF', png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff};

export function validateCustomerPoUpload({filename, content_type: contentType, data_base64: data} = {}) {
  const ext = CUSTOMER_PO_TYPES[String(contentType || '').toLowerCase()];
  if (!ext) return {ok: false, reason: 'Upload a PDF, PNG or JPG.'};
  if (typeof data !== 'string' || !data) return {ok: false, reason: 'Choose a file to upload.'};
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || bytes.length > CUSTOMER_PO_MAX_BYTES) return {ok: false, reason: 'The file must be 3 MB or smaller.'};
  if (!MAGIC[ext](bytes)) return {ok: false, reason: 'The file doesn’t match its type. Upload the original PDF or image.'};
  const name = String(filename || `customer-po.${ext}`).replace(/[^\w .()-]+/g, '_').slice(0, 120) || `customer-po.${ext}`;
  return {ok: true, ext, bytes, filename: name, content_type: String(contentType).toLowerCase(), sha256: crypto.createHash('sha256').update(bytes).digest('hex')};
}

async function supplierPos(sql, order, shortage) {
  const rows = await sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'order_id'=${order.id} AND data->>'source'='drop_ship'`;
  return rows.map((row) => row.data).filter((po) => (shortage ? po.shipment_id === SHORTAGE_SHIPMENT_ID : !po.shipment_id)).sort((a, b) => supplierPart(a) - supplierPart(b));
}
// An order can be bought from several suppliers, one PO each. `po` is the one being acted on
// (by po_id, defaulting to the first supplier's), `pos` all of them.
async function orderContext(sql, orderId, poId = null) {
  const order = await getRow(sql, 'orders', orderId);
  if (!order) throw new DropShipError('Order not found.', 404);
  const shortage = shortageShipment(order);
  const [allItems, pos] = await Promise.all([rowsWhere(sql, 'order_items', {order_id: order.id}), supplierPos(sql, order, shortage)]);
  const baseId = shortage ? shortagePoId(order.id) : dropShipPoId(order.id);
  const po = poId ? pos.find((p) => p.id === poId) : (pos.find((p) => p.id === baseId && p.status !== 'cancelled') || pos.find((p) => p.status !== 'cancelled') || pos[0] || null);
  if (poId && !po) throw new DropShipError('That purchase order isn’t on this order.', 404);
  return {order, items: shortage ? shortageItems(order, allItems) : allItems, po: po || null, pos, shortage};
}
async function vendorsList(sql) {
  return (await sql`SELECT data FROM um_rows WHERE tbl='vendors' AND deleted=false`).map((row) => row.data)
    .filter((v) => v.status !== 'archived' && v.active !== false);
}
function vendorChoice(v) {
  return {id: v.id, name: v.name || v.id, email: v.contact_email || v.email || '', status: v.status || null, payment_terms: v.payment_terms || ''};
}
const actorFrom = (live) => ({...live.session, name: live.profile?.name || live.profile?.full_name || live.session.name || live.session.email});

async function staffScope(sql, live, req) {
  return canApproveDropShip(live.session) ? null : operationalCustomerScope(sql, live.session, req);
}
async function ensureScope(sql, live, req, order) {
  const scope = await staffScope(sql, live, req);
  if (scope !== null && !customerInScope(scope, order.commerce_customer_id || order.customer_id)) throw new DropShipError('This order belongs to another rep’s customer.', 403);
  return scope;
}

async function listView(sql, live, req) {
  const [orderRows, poRows] = await Promise.all([
    sql`SELECT data FROM um_rows WHERE tbl='orders' AND deleted=false AND (data->>'fulfillment_mode'=${DROP_SHIP_MODE} OR data->'shipment_plan' @> ${json([{supply: {}}])}::jsonb) ORDER BY data->>'created_at' DESC LIMIT 300`,
    sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'source'='drop_ship'`,
  ]);
  const scope = await staffScope(sql, live, req);
  const pos = new Map();
  for (const {data: po} of poRows) pos.set(po.order_id, [...(pos.get(po.order_id) || []), po]);
  const STAGES = ['setup', 'approval', 'sending', 'tracking', 'shipped'];
  const stageOf = (po) => (!po || po.status === 'cancelled' ? 'setup' : po.status === 'draft' ? 'approval' : po.status === 'approved' ? 'sending' : po.status === 'sent' ? 'tracking' : 'shipped');
  const rows = orderRows.map((row) => row.data).filter((o) => scope === null || customerInScope(scope, o.commerce_customer_id || o.customer_id)).map((o) => {
    const all = (pos.get(o.id) || []).sort((a, b) => supplierPart(a) - supplierPart(b));
    const active = all.filter((p) => p.status !== 'cancelled');
    // An order with several supplier POs sits at its least advanced PO's stage.
    const po = active.slice().sort((a, b) => STAGES.indexOf(stageOf(a)) - STAGES.indexOf(stageOf(b)))[0] || all[0];
    const stage = stageOf(active.length ? po : null);
    const shortage = shortageShipment(o);
    return {order_id: o.id, number: o.source_order_number || o.id, shortage: shortage ? {destination: shortage.supply.destination, items: shortage.items} : null, customer_name: o.customer_name || '', total: Number(o.total) || 0, order_status: o.status, order_approval: o.approval?.status || null, created_at: o.created_at,
      stage, po_id: po?.id || null, po_status: po?.status || null, supplier_count: active.length,
      po_number: (active.length > 1 ? active : [po]).map((p) => p?.qbo?.doc_number || p?.doc_number).filter(Boolean).join(', ') || null,
      vendor_name: (active.length > 1 ? active : [po]).map((p) => p?.vendor_name).filter(Boolean).join(', '),
      total_cost: active.length > 1 ? (active.every((p) => p.total_cost != null) ? Math.round(active.reduce((sum, p) => sum + Number(p.total_cost), 0) * 100) / 100 : null) : po?.total_cost ?? null,
      approved_by_name: po?.approved_by_name || null, sent_at: po?.sent_at || null, tracking: (active.length > 1 ? active : [po]).flatMap((p) => (p?.shipments || []).map((s) => s.tracking_number)), delivery_error: active.find((p) => p.delivery_error)?.delivery_error || po?.delivery_error || null};
  });
  return {ok: true, can_approve: canApproveDropShip(live.session), rows};
}

async function detailView(sql, live, req, orderId) {
  const {order, items, po, pos, shortage} = await orderContext(sql, orderId);
  await ensureScope(sql, live, req, order);
  const [vendors, purchaseOrders, products, reservations] = await Promise.all([
    vendorsList(sql),
    sql`SELECT data FROM um_rows WHERE tbl='purchase_orders' AND deleted=false`.then((rows) => rows.map((row) => row.data)),
    sql`SELECT data FROM um_rows WHERE tbl IN ('products','commerce_products') AND deleted=false AND data->>'sku' = ANY(${items.map((i) => i.sku || i.inventory_sku).filter(Boolean)})`.then((rows) => rows.map((row) => row.data)),
    rowsWhere(sql, 'reservations', {order_id: order.id}),
  ]);
  const canApprove = canApproveDropShip(live.session);
  const vendor = po?.vendor_id ? vendors.find((v) => v.id === po.vendor_id) : null;
  return {
    ok: true, can_approve: canApprove, carriers: CARRIERS,
    order: {id: order.id, number: order.source_order_number || order.id, customer_name: order.customer_name || '', po_number: order.po_number || '', status: order.status, total: Number(order.total) || 0, approval: order.approval || null, fulfillment_mode: order.fulfillment_mode || null, shipping_address: order.shipping_address || null, customer_pickup: isCustomerPickupOrder(order), created_at: order.created_at},
    items: items.map((i) => ({id: i.id, sku: i.sku || i.inventory_sku || '', name: i.name || i.title || i.sku || '', qty: Number(i.qty ?? i.quantity) || 0, unit_price: Number(i.unit_price ?? i.price) || 0})),
    shortage: shortage ? {destination: shortage.supply.destination, items: shortage.items, shipped: shortage.status === 'shipped', all_from_supplier: !(order.shipment_plan || []).some((s) => !s.supply), stock_held: Boolean(shortage.stock_held), stock_hold_blocker: shortage.supply.destination === 'warehouse' && !shortage.stock_held && pos.some((p) => p.status === 'received') ? await supplierStockHoldBlocker(sql, order.id) : null} : null,
    eligibility: isDropShipOrder(order) || shortage ? {ok: true} : dropShipEligibility(order, reservations),
    purchase_order: staffDropShipView(po, {canApprove, order}),
    issues: po?.status === 'draft' ? dropShipIssues(po, {vendor, order}) : [],
    // Every supplier PO for the missing stock (one per supplier), with what each still needs before approval.
    purchase_orders: pos.filter((p) => p.status !== 'cancelled').map((p) => ({...staffDropShipView(p, {canApprove, order}), issues: p.status === 'draft' ? dropShipIssues(p, {vendor: vendors.find((v) => v.id === p.vendor_id) || null, order}) : []})),
    multi_supplier: !shortage || shortage.supply.destination === 'warehouse',
    unassigned_item_ids: items.filter((i) => !pos.some((p) => p.status !== 'cancelled' && (p.line_items || []).some((l) => l.order_item_id === i.id))).map((i) => i.id),
    vendors: vendors.filter((v) => ['approved', 'active', undefined, null].includes(v.status)).map(vendorChoice).sort((a, b) => a.name.localeCompare(b.name)),
    suggestions: suggestDropShipVendors({skus: items.map((i) => i.sku || i.inventory_sku), purchaseOrders, products, vendors}).slice(0, 8),
  };
}

async function sendFile(res, {buffer, contentType, filename}) {
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `inline; filename="${filename.replace(/"/g, '')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
}

async function saveSupplierDrafts(sql, live, {order, items, pos, shortage}, body, upload) {
  for (const po of pos) {
    const expected = body.revisions?.[po.id];
    if (expected != null && Number(expected) !== Number(po.revision)) throw new DropShipError('Someone else changed these purchase orders. Reload to see their changes.', 409);
  }
  const vendors = await vendorsList(sql);
  const input = {
    lines: body.lines, vendor_id: body.vendor_id, ship_to: body.ship_to, payment_terms: body.payment_terms,
    vendor_notes: body.vendor_notes, expected_ship_date: body.expected_ship_date, packing_slip: body.packing_slip,
    packing_slip_po_id: body.packing_slip_po_id, po_id: body.po_id,
    supplier_freight: body.supplier_freight, freight_by_vendor: body.freight_by_vendor && typeof body.freight_by_vendor === 'object' ? body.freight_by_vendor : undefined,
  };
  const {writes, cancels} = planSupplierPos({order, items, pos, input, vendors, actor: live.session, shortage, upload});
  const at = new Date().toISOString();
  const auditRow = (kind, po) => ({table: 'audit_log', id: `audit_${crypto.randomUUID()}`, before: null, data: {kind, ref_id: po.id, order_id: order.id, actor_id: live.session.user_id, created_at: at, payload: {revision: po.revision, vendor_id: po.vendor_id, total_cost: po.total_cost, supplier_part: po.supplier_part, reason: po.cancel_reason || null}}});
  // All-or-nothing: if any supplier PO changed underneath us, none of the writes (or their audit rows) land.
  const saved = await atomicTransition(sql, {writes: [
    ...[...writes, ...cancels].map(({po, previous}) => ({table: 'purchase_orders', id: po.id, data: po, before: previous})),
    ...writes.map(({po}) => auditRow(upload ? 'drop_ship.customer_po_uploaded' : 'drop_ship.draft_saved', po)),
    ...cancels.map(({po}) => auditRow('drop_ship.po_cancelled', po)),
  ]});
  if (!saved.ok) throw new DropShipError('Someone else changed these purchase orders. Reload to see their changes.', 409);
  const canApprove = canApproveDropShip(live.session);
  const first = writes[0].po;
  return {
    ok: true, purchase_order: staffDropShipView(first, {canApprove, order}),
    purchase_orders: writes.map(({po}) => ({...staffDropShipView(po, {canApprove, order}), issues: dropShipIssues(po, {vendor: vendors.find((v) => v.id === po.vendor_id) || null, order})})),
    issues: [...new Set(writes.flatMap(({po}) => dropShipIssues(po, {vendor: vendors.find((v) => v.id === po.vendor_id) || null, order})))],
  };
}

async function saveDraft(sql, live, req, body, {upload = null} = {}) {
  const context = await orderContext(sql, body.order_id);
  const {order, po, shortage} = context;
  await ensureScope(sql, live, req, order);
  if (!isDropShipOrder(order) && !shortage) throw new DropShipError('Mark the order as drop-ship first.');
  if (po && body.revision != null && !body.revisions && Number(body.revision) !== Number(po.revision)) throw new DropShipError('Someone else changed this purchase order. Reload to see their changes.', 409);
  return saveSupplierDrafts(sql, live, context, body, upload);
}

export function createDropShipHandler({getSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null), authorize = authorizeLiveRequest} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, {error: 'method_not_allowed'});
    const sql = getSql();
    if (!sql) return sendJson(res, 503, {error: 'not_configured'});
    try {
      const live = await authorize(req, sql, {roles: DROP_SHIP_ROLES});
      if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, {error: live.reason});
      if (req.method === 'GET') {
        const url = new URL(req.url || '/', 'https://local');
        const orderId = url.searchParams.get('order_id');
        if (!orderId) return sendJson(res, 200, await listView(sql, live, req));
        const document = url.searchParams.get('document');
        if (!document) return sendJson(res, 200, await detailView(sql, live, req, orderId));
        const {order, po} = await orderContext(sql, orderId, url.searchParams.get('po_id'));
        await ensureScope(sql, live, req, order);
        if (!po) return sendJson(res, 404, {error: 'Save the drop-ship PO first.'});
        if (document === 'packing_slip') return sendFile(res, {buffer: await renderPackingSlipPdf(packingSlipView(po, {order})), contentType: 'application/pdf', filename: `packing-slip-${order.source_order_number || order.id}.pdf`});
        if (document === 'customer_po' && po.customer_po_file?.pathname) {
          const blob = await get(po.customer_po_file.pathname, {access: 'private', useCache: false, token: process.env.BLOB_READ_WRITE_TOKEN});
          if (!blob?.stream) return sendJson(res, 404, {error: 'document_unavailable'});
          const buffer = Buffer.from(await new Response(blob.stream).arrayBuffer());
          if (crypto.createHash('sha256').update(buffer).digest('hex') !== po.customer_po_file.sha256) return sendJson(res, 409, {error: 'document_integrity_failed'});
          return sendFile(res, {buffer, contentType: po.customer_po_file.content_type, filename: po.customer_po_file.filename});
        }
        return sendJson(res, 404, {error: 'document_not_found'});
      }
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return sendJson(res, 415, {error: 'json_required'});
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return sendJson(res, 403, {error: 'same_origin_required'});
      const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
      const actor = actorFrom(live);
      if (!body.order_id) return sendJson(res, 400, {error: 'order_id is required.'});

      if (body.action === 'enable' || body.action === 'disable') {
        const {order, pos} = await orderContext(sql, body.order_id);
        await ensureScope(sql, live, req, order);
        if (body.action === 'enable') {
          if (isDropShipOrder(order)) return sendJson(res, 200, {ok: true});
          const eligibility = dropShipEligibility(order, await rowsWhere(sql, 'reservations', {order_id: order.id}));
          if (!eligibility.ok) return sendJson(res, 409, {error: eligibility.reason});
        } else if (pos.some((p) => !['draft', 'cancelled'].includes(p.status))) {
          return sendJson(res, 409, {error: 'The drop-ship PO was already sent. Cancel it with the supplier first.'});
        }
        const mode = body.action === 'enable' ? DROP_SHIP_MODE : null;
        const updated = await sql`UPDATE um_rows SET data=data || ${json({fulfillment_mode: mode, updated_at: new Date().toISOString()})}::jsonb, updated_at=now() WHERE tbl='orders' AND id=${order.id} AND deleted=false AND COALESCE(data->>'status','')=${order.status || ''} RETURNING id`;
        if (!updated.length) return sendJson(res, 409, {error: 'The order changed. Reload and try again.'});
        if (mode === null) for (const draft of pos.filter((p) => p.status === 'draft')) await patchPo(sql, draft.id, {status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: actor.user_id}, {status: 'draft'});
        await audit(sql, `drop_ship.${body.action}d`, {refId: order.id, orderId: order.id, actorId: actor.user_id});
        return sendJson(res, 200, {ok: true});
      }
      if (body.action === 'save_draft') return sendJson(res, 200, await saveDraft(sql, live, req, body));
      if (body.action === 'hold_stock') {
        if (!canApproveDropShip(actor)) return sendJson(res, 403, {error: 'Only Damon or Ashley can hold received stock for an order.'});
        const {order} = await orderContext(sql, body.order_id);
        await ensureScope(sql, live, req, order);
        const held = await holdReceivedSupplierStock(sql, order.id);
        if (!held.ok) return sendJson(res, 409, {error: held.reason, sku: held.sku || null, shortfall: held.shortfall ?? null});
        await audit(sql, 'drop_ship.stock_hold_retried', {refId: order.id, orderId: order.id, actorId: actor.user_id});
        return sendJson(res, 200, {ok: true, reservations: held.reservations.length});
      }
      if (body.action === 'upload_customer_po') {
        const file = validateCustomerPoUpload(body);
        if (!file.ok) return sendJson(res, 400, {error: file.reason});
        if (!process.env.BLOB_READ_WRITE_TOKEN) return sendJson(res, 503, {error: 'File storage is not configured.'});
        const target = await orderContext(sql, body.order_id);
        await ensureScope(sql, live, req, target.order);
        if (target.po && target.po.status !== 'draft' && target.po.status !== 'cancelled') return sendJson(res, 409, {error: 'This purchase order was already approved or sent.'});
        const nonce = crypto.randomBytes(12).toString('hex');
        const orderKey = crypto.createHash('sha256').update(String(body.order_id)).digest('hex').slice(0, 24);
        const blob = await put(`drop-ship/customer-po/${orderKey}/${nonce}.${file.ext}`, file.bytes, {access: 'private', contentType: file.content_type, addRandomSuffix: false, token: process.env.BLOB_READ_WRITE_TOKEN});
        const upload = {pathname: blob.pathname, filename: file.filename, content_type: file.content_type, size: file.bytes.length, sha256: file.sha256, uploaded_at: new Date().toISOString(), uploaded_by: actor.user_id};
        return sendJson(res, 200, await saveDraft(sql, live, req, {order_id: body.order_id, revision: body.revision}, {upload}));
      }

      const {order, po} = await orderContext(sql, body.order_id, body.po_id || null);
      await ensureScope(sql, live, req, order);
      if (!po) return sendJson(res, 404, {error: 'Save the drop-ship PO first.'});
      const vendors = await vendorsList(sql);
      const vendor = vendors.find((v) => v.id === po.vendor_id) || null;
      const view = (next) => staffDropShipView(next, {canApprove: canApproveDropShip(actor), order});

      if (body.action === 'approve') {
        const delivery = body.delivery || 'quickbooks';
        const plan = planDropShipApproval(po, {actor, order, vendor, delivery});
        if (!plan.ok) return sendJson(res, 409, {error: plan.reason, issues: plan.issues || []});
        if (body.revision != null && Number(body.revision) !== Number(po.revision)) return sendJson(res, 409, {error: 'This purchase order changed. Reload before approving.'});
        if (delivery === 'quickbooks') {
          const check = await qboPrecheck(sql, po, vendor);
          if (!check.ok) return sendJson(res, 409, {error: 'QuickBooks needs attention before this can be approved.', issues: check.issues});
        }
        // Single approval: only the request that flips draft -> approved wins; everyone else's queue clears.
        const approved = await sql`UPDATE um_rows SET data=${json(plan.purchase_order)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${po.id} AND deleted=false AND data->>'status'='draft' AND COALESCE((data->>'revision')::integer,0)=${Number(po.revision || 0)} RETURNING id`;
        if (!approved.length) {
          const current = await getRow(sql, 'purchase_orders', po.id);
          return sendJson(res, 409, {error: current?.approved_by_name ? `Already approved by ${current.approved_by_name}.` : 'This purchase order changed. Reload and try again.'});
        }
        await audit(sql, 'drop_ship.po_approved', {refId: po.id, orderId: order.id, actorId: actor.user_id, payload: {delivery, total_cost: po.total_cost, approver_email: plan.purchase_order.approved_by_email}});
        const result = await deliverDropShipPo(sql, po.id, {actorId: actor.user_id, vendor});
        return sendJson(res, 200, {ok: true, delivered: result.ok, delivery_error: result.ok ? null : result.reason, vendor_email: result.vendor_email || null, customer_pickup_request: result.customer_pickup_request || null, purchase_order: view(result.purchase_order || plan.purchase_order)});
      }
      if (body.action === 'retry_delivery') {
        if (!canApproveDropShip(actor)) return sendJson(res, 403, {error: 'Only Damon or Ashley can resend an approved purchase order.'});
        if (po.status !== 'approved') return sendJson(res, 409, {error: 'This purchase order is not waiting to be sent.'});
        const result = await deliverDropShipPo(sql, po.id, {actorId: actor.user_id, vendor});
        return sendJson(res, result.ok ? 200 : 409, {ok: result.ok, error: result.ok ? undefined : result.reason, purchase_order: view(result.purchase_order || po)});
      }
      if (body.action === 'link_external') {
        if (!canApproveDropShip(actor)) return sendJson(res, 403, {error: 'Only Damon or Ashley can link a QuickBooks purchase order.'});
        const docNumber = String(body.qbo_doc_number || '').trim().slice(0, 21);
        if (!docNumber) return sendJson(res, 400, {error: 'Enter the QuickBooks PO number.'});
        if (po.status !== 'draft') return sendJson(res, 409, {error: 'This purchase order was already approved or sent.'});
        const issues = dropShipIssues(po, {vendor, order});
        if (issues.length) return sendJson(res, 409, {error: 'Finish the purchase order before linking it.', issues});
        const at = new Date().toISOString();
        // A warehouse-bound PO takes the QuickBooks number so the QuickBooks receiving import matches it instead of adding a second receivable PO.
        const receivingKeys = po.warehouse_id ? {doc_number: docNumber, qbo_doc_number: docNumber, qbo_vendor_id: po.vendor_qbo_id || null} : {};
        const linked = {...withCustomerPickup(po, order), ...receivingKeys, status: 'sent', delivery: 'external_quickbooks', qbo: {status: 'sent', doc_number: docNumber, linked_at: at, linked_by: actor.user_id}, sent_at: at, approved_at: at, approved_by: actor.user_id, approved_by_email: String(actor.email || '').toLowerCase(), approved_by_name: `${actor.name} (sent from QuickBooks)`, updated_at: at};
        const saved = await sql`UPDATE um_rows SET data=${json(linked)}::jsonb, updated_at=now() WHERE tbl='purchase_orders' AND id=${po.id} AND deleted=false AND data->>'status'='draft' AND COALESCE((data->>'revision')::integer,0)=${Number(po.revision || 0)} RETURNING id`;
        if (!saved.length) return sendJson(res, 409, {error: 'This purchase order changed. Reload and try again.'});
        await audit(sql, 'drop_ship.linked_quickbooks_po', {refId: po.id, orderId: order.id, actorId: actor.user_id, payload: {qbo_doc_number: docNumber}});
        const email = body.email_vendor === false ? {ok: false, reason: 'not_requested', purchase_order: linked} : await emailVendorTrackingLink(sql, linked, {actorId: actor.user_id});
        const pickup = linked.customer_pickup && body.email_customer !== false ? await emailCustomerPickupRequest(sql, email.purchase_order || linked, {actorId: actor.user_id}) : null;
        return sendJson(res, 200, {ok: true, vendor_email: email.ok ? 'sent' : email.reason, customer_pickup_request: pickup ? (pickup.ok ? 'sent' : pickup.reason) : null, purchase_order: view(pickup?.purchase_order || email.purchase_order || linked)});
      }
      if (body.action === 'save_pickup') {
        if (!po.customer_pickup && !isCustomerPickupOrder(order)) return sendJson(res, 409, {error: 'This order isn’t set to customer pickup.'});
        if (['cancelled', 'shipped'].includes(po.status)) return sendJson(res, 409, {error: 'This order was already picked up or cancelled.'});
        const next = await patchPo(sql, po.id, {...pickupFlagPatch(po, order), pickup_address: normalizePickupAddress(body.pickup_address), pickup_hours: String(body.pickup_hours || '').trim().slice(0, 300), updated_at: new Date().toISOString()}, {status: po.status});
        if (!next) return sendJson(res, 409, {error: 'This purchase order changed. Reload and try again.'});
        await audit(sql, 'drop_ship.pickup_address_saved', {refId: po.id, orderId: order.id, actorId: actor.user_id});
        // A PO sent before the address was known gets its customer pickup request now.
        const pickup = next.status === 'sent' && next.customer_pickup && !next.customer_pickup_requested_at && !next.pickup_schedule ? await emailCustomerPickupRequest(sql, next, {actorId: actor.user_id}) : null;
        return sendJson(res, 200, {ok: true, customer_pickup_request: pickup ? (pickup.ok ? 'sent' : pickup.reason) : null, purchase_order: view(pickup?.purchase_order || next)});
      }
      if (body.action === 'email_customer_pickup') {
        if (po.status !== 'sent' || !po.customer_pickup) return sendJson(res, 409, {error: 'Send the purchase order to the supplier first.'});
        const result = await emailCustomerPickupRequest(sql, po, {actorId: actor.user_id});
        const reasons = {pickup_address_required: 'Enter the pickup address first.', no_customer_email: 'The customer has no email on file. Add one to their account.'};
        return sendJson(res, result.ok ? 200 : 409, {ok: result.ok, error: result.ok ? undefined : reasons[result.reason] || 'The email didn’t send. Try again shortly.', purchase_order: view(result.purchase_order || po)});
      }
      if (body.action === 'record_pickup_schedule') {
        const result = await recordPickupSchedule(sql, {poId: po.id, input: body, source: 'staff', actorId: actor.user_id});
        if (!result.ok) return sendJson(res, 409, {error: result.reason});
        return sendJson(res, 200, {ok: true, duplicate: Boolean(result.duplicate), vendor_email: result.vendor_email || null, purchase_order: view(result.purchase_order)});
      }
      if (body.action === 'email_vendor') {
        if (!['sent', 'shipped'].includes(po.status)) return sendJson(res, 409, {error: 'Send the purchase order first.'});
        const email = await emailVendorTrackingLink(sql, po, {actorId: actor.user_id});
        return sendJson(res, email.ok ? 200 : 502, {ok: email.ok, error: email.ok ? undefined : 'The email didn’t send. Try again shortly.', purchase_order: view(email.purchase_order || po)});
      }
      if (body.action === 'record_tracking') {
        const result = await recordDropShipTracking(sql, {poId: po.id, input: {...body, reported_by: body.reported_by || actor.name}, source: 'staff', actorId: actor.user_id});
        if (!result.ok) return sendJson(res, 409, {error: result.reason});
        return sendJson(res, 200, {ok: true, duplicate: result.duplicate, customer_notices: result.customer_notices ?? 0, purchase_order: view(result.purchase_order)});
      }
      if (body.action === 'cancel') {
        if (!['draft', 'approved'].includes(po.status) || po.qbo?.po_id) return sendJson(res, 409, {error: 'This purchase order already went to the supplier. Cancel it with them and in QuickBooks.'});
        if (po.status === 'approved' && !canApproveDropShip(actor)) return sendJson(res, 403, {error: 'Only Damon or Ashley can cancel an approved purchase order.'});
        const next = await patchPo(sql, po.id, {status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: actor.user_id, delivery_claim: null}, {status: po.status});
        if (!next) return sendJson(res, 409, {error: 'This purchase order changed. Reload and try again.'});
        await audit(sql, 'drop_ship.po_cancelled', {refId: po.id, orderId: order.id, actorId: actor.user_id});
        return sendJson(res, 200, {ok: true, purchase_order: view(next)});
      }
      return sendJson(res, 400, {error: 'Unknown action.'});
    } catch (error) {
      if (error instanceof DropShipError) return sendJson(res, error.status, {error: error.message});
      if (error instanceof SyntaxError) return sendJson(res, 400, {error: 'invalid_json'});
      console.error('drop_ship_failed', error?.message || error);
      return sendJson(res, 500, {error: 'Something went wrong. Try again.'});
    }
  };
}

export default createDropShipHandler();
