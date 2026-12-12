import {normalizePickupDetails, timeZoneLabel} from '../../src/lib/salesOrderShipping.js';
import crypto from 'node:crypto';
import {isOrderApprover} from './orderApproval.js';
import {hasPlannedShipments} from './shipmentPlanShape.js';

// Vendor drop-ship: a customer order fulfilled by a supplier shipping straight to the customer.
// The order never reserves warehouse stock and the PO never enters Darren's receiving queue.
export const DROP_SHIP_MODE = 'vendor_drop_ship';
export const DROP_SHIP_PO_TYPE = 'drop_ship';
export const DROP_SHIP_ROLES = ['admin', 'sales', 'sales_manager', 'finance'];
export const DROP_SHIP_DELIVERY = ['quickbooks', 'email'];
export const CUSTOMER_PO_TYPES = {'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg'};
export const CUSTOMER_PO_MAX_BYTES = 3 * 1024 * 1024;
export const UNITE_RETURN_ADDRESS = {name: 'Unite Medical', address1: '1487 Trae Lane', address2: '', city: 'Lithia Springs', province: 'GA', zip: '30122', country: 'US', phone: ''};
const ADDRESS_KEYS = ['recipient', 'company', 'address1', 'address2', 'city', 'province', 'zip', 'country', 'phone'];
const CLOSED_ORDER = new Set(['shipped', 'delivered', 'cancelled', 'canceled', 'refunded', 'closed']);

const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const cents = (value) => Math.round(Number(value) * 100) / 100;
const iso = (value) => (value instanceof Date ? value : new Date(value)).toISOString();

export class DropShipError extends Error {
  constructor(message, status = 400, details = {}) { super(message); this.status = status; this.details = details; }
}

export function isDropShipOrder(order) { return order?.fulfillment_mode === DROP_SHIP_MODE; }
export function isDropShipPo(po) { return po?.po_type === DROP_SHIP_PO_TYPE; }
export function dropShipPoId(orderId) { return 'po_ds_' + crypto.createHash('sha256').update(String(orderId)).digest('hex').slice(0, 20); }
export function dropShipDocNumber(orderId) { return 'DS-' + crypto.createHash('sha256').update(String(orderId)).digest('hex').slice(0, 8).toUpperCase(); }

// Shortage POs cover only the out-of-stock part of a split order. The supplier ships it to the
// warehouse (Darren receives it) or straight to the customer.
export const SHORTAGE_SCOPE = 'shortage';
// QuickBooks item a supplier PO's freight is booked to, found by name.
export const QBO_FREIGHT_KEY = '__supplier_freight';
export const QBO_FREIGHT_ITEM_NAMES = ['Freight', 'Freight In', 'Shipping'];
export const SHORTAGE_SHIPMENT_ID = 'backorder';
export const SHORTAGE_PO_TYPE = 'backorder';
export const SHORTAGE_DESTINATIONS = ['warehouse', 'customer'];
export const WAREHOUSE_ID = 'wh_unite';
export const WAREHOUSE_SHIP_TO = {recipient: 'Receiving', company: 'Unite Medical', address1: '1487 Trae Lane', address2: '', city: 'Lithia Springs', province: 'GA', zip: '30122', country: 'US', phone: ''};
export function shortagePoId(orderId, part = 1) {
  // The first supplier keeps the original id so existing split orders and their receiving links still match.
  if (Number(part) > 1) return dropShipPoId(`${orderId}:${SHORTAGE_SHIPMENT_ID}:${Number(part)}`);
  return dropShipPoId(`${orderId}:${SHORTAGE_SHIPMENT_ID}`);
}
// Customer arranges freight: their own carrier collects the goods from the supplier.
export function isCustomerPickupOrder(order) { return order?.shipping_selection?.kind === 'pickup'; }
const PICKUP_INSTRUCTIONS = 'Customer pickup. Do not ship. The customer’s carrier will collect this order from you; the address on this PO is its final destination. Pack it with only the Unite Medical packing slip. No invoice, pricing, or company paperwork with the goods. We will email you the customer’s carrier, pickup date and BOL/PRO number. Release the goods only to that carrier, then confirm the pickup at the link we emailed you.';
const BLIND_SHIP_INSTRUCTIONS = 'Blind drop-ship. Ship directly to the address on this PO. Include only the Unite Medical packing slip. Do not include your invoice, pricing, or company paperwork in the box.';
// Re-read from the order when the PO is approved or linked, so drafts saved before a shipping change still match the order.
export function withCustomerPickup(po, order) {
  if (!po || isWarehouseShortagePo(po)) return po;
  const pickup = isCustomerPickupOrder(order);
  const site = pickup && po.pickup_details_vendor_id && po.pickup_details_vendor_id === po.vendor_id ? orderPickupSite(order) : null;
  return {...po, customer_pickup: pickup, ...(site ? {pickup_site: site} : {}), vendor_delivery_instructions: pickup ? PICKUP_INSTRUCTIONS : BLIND_SHIP_INSTRUCTIONS};
}
// A PO linked or sent before its order switched to customer pickup gets the pickup flag when staff save the dock.
export function pickupFlagPatch(po, order) {
  if (po?.customer_pickup || !isCustomerPickupOrder(order)) return {};
  const flagged = withCustomerPickup(po, order);
  return flagged.customer_pickup ? {customer_pickup: true, vendor_delivery_instructions: flagged.vendor_delivery_instructions} : {};
}
export function isOrderSupplierPo(po) { return po?.source === 'drop_ship' || isDropShipPo(po); }
export function isWarehouseShortagePo(po) { return po?.po_type === SHORTAGE_PO_TYPE && po?.destination === 'warehouse'; }
export function shortageShipment(order) { return (order?.shipment_plan || []).find((s) => s.id === SHORTAGE_SHIPMENT_ID && s.supply) || null; }
// The order lines the shortage PO covers, with the quantity still to buy.
export function shortageItems(order, items = []) {
  const shipment = shortageShipment(order);
  if (!shipment) return [];
  return shipment.items.map((part) => {
    const item = items.find((i) => (i.sku || i.inventory_sku) === part.sku);
    return item ? {...item, qty: part.qty, quantity: part.qty} : null;
  }).filter(Boolean);
}
export function canApproveDropShip(actor, env = process.env) { return isOrderApprover(actor, env); }

export function normalizeAddress(value = {}) {
  return Object.fromEntries(ADDRESS_KEYS.map((key) => [key, text(value?.[key], 250)]));
}
export function orderShipTo(order = {}) {
  const a = order.shipping_address || order.ship_to || {};
  return normalizeAddress({...a, province: a.province || a.state, address1: a.address1 || a.line1, address2: a.address2 || a.line2});
}
export function addressIssues(address, label = 'ship-to address') {
  const a = address || {};
  return a.address1 && a.city && a.zip && a.country && (a.recipient || a.company) ? [] : [`Complete the ${label}.`];
}

// A customer order can switch to drop-ship until warehouse stock is reserved or it ships.
export function dropShipEligibility(order, reservations = []) {
  if (!order) return {ok: false, reason: 'Order not found.'};
  if (CLOSED_ORDER.has(order.status)) return {ok: false, reason: 'This order is already closed or shipped.'};
  if (hasPlannedShipments(order)) return {ok: false, reason: 'Split-shipment orders are handled in the shipment workspace.'};
  if (order.distributor_flow === 'blind_ship') return {ok: false, reason: 'Distributor pickup orders cannot be drop-shipped.'};
  if (reservations.some((row) => row.order_id === order.id && ['held', 'committed'].includes(row.status)) || ['inventory_reserved', 'ready_to_ship'].includes(order.status)) {
    return {ok: false, reason: 'Warehouse stock is already reserved for this order. Release it before switching to drop-ship.'};
  }
  return {ok: true};
}

// Rank suppliers by how many of the order's SKUs they have supplied before, then by recency.
export function suggestDropShipVendors({skus = [], purchaseOrders = [], products = [], vendors = []} = {}) {
  const wanted = new Set(skus.filter(Boolean));
  const byVendor = new Map();
  const vendorKey = (id, name) => id || 'name:' + String(name || '').trim().toLowerCase();
  const entry = (id, name) => {
    const key = vendorKey(id, name);
    if (!byVendor.has(key)) byVendor.set(key, {vendor_id: id || null, vendor_name: name || '', skus: new Map(), last_ordered_at: null, default_for: new Set()});
    return byVendor.get(key);
  };
  for (const po of purchaseOrders) {
    if (['draft', 'cancelled'].includes(po.status) || po.po_type === 'consignment_settlement') continue;
    if (!po.vendor_id && !po.vendor_name) continue;
    const at = po.sent_at || po.approved_at || po.txn_date || po.created_at || null;
    for (const line of po.line_items || []) {
      if (!wanted.has(line.sku)) continue;
      const row = entry(po.vendor_id, po.vendor_name);
      const prior = row.skus.get(line.sku);
      if (!prior || String(at || '') > String(prior.at || '')) row.skus.set(line.sku, {sku: line.sku, last_cost: Number.isFinite(Number(line.cost)) ? cents(line.cost) : null, at, supplier_sku: line.supplier_sku || null});
      if (String(at || '') > String(row.last_ordered_at || '')) row.last_ordered_at = at;
    }
  }
  for (const product of products) {
    if (!wanted.has(product.sku) || !(product.vendor_id || product.vendor)) continue;
    entry(product.vendor_id, product.vendor || product.vendor_name).default_for.add(product.sku);
  }
  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const vendorByName = new Map(vendors.map((v) => [String(v.name || '').trim().toLowerCase(), v]));
  const merged = new Map();
  for (const row of byVendor.values()) {
    const vendor = (row.vendor_id && vendorById.get(row.vendor_id)) || vendorByName.get(String(row.vendor_name).trim().toLowerCase());
    if (!vendor || vendor.status === 'archived' || vendor.active === false) continue;
    const current = merged.get(vendor.id) || {vendor_id: vendor.id, vendor_name: vendor.name, skus: new Map(), last_ordered_at: null, default_for: new Set()};
    for (const [sku, value] of row.skus) { const prior = current.skus.get(sku); if (!prior || String(value.at || '') > String(prior.at || '')) current.skus.set(sku, value); }
    for (const sku of row.default_for) current.default_for.add(sku);
    if (String(row.last_ordered_at || '') > String(current.last_ordered_at || '')) current.last_ordered_at = row.last_ordered_at;
    merged.set(vendor.id, current);
  }
  return [...merged.values()].map((row) => {
    const covered = new Set([...row.skus.keys(), ...row.default_for]);
    return {vendor_id: row.vendor_id, vendor_name: row.vendor_name, matched_skus: covered.size, total_skus: wanted.size, last_ordered_at: row.last_ordered_at, last_costs: Object.fromEntries([...row.skus.values()].map((s) => [s.sku, {cost: s.last_cost, at: s.at, supplier_sku: s.supplier_sku}]))};
  }).sort((a, b) => b.matched_skus - a.matched_skus || String(b.last_ordered_at || '').localeCompare(String(a.last_ordered_at || '')) || a.vendor_name.localeCompare(b.vendor_name));
}

export function defaultPackingSlip(order = {}, items = []) {
  return {
    show_from: true,
    from: {...UNITE_RETURN_ADDRESS},
    show_recipient: true, show_company: true, show_address: true,
    show_customer_po: Boolean(order.po_number), show_order_number: true, show_sku: true,
    title: 'Packing slip',
    note: 'Thank you for your order.',
    lines: items.map((item) => ({order_item_id: item.id, sku: item.sku || item.inventory_sku || '', description: item.name || item.sku || '', qty: Number(item.qty ?? item.quantity) || 0})),
  };
}

export function normalizePackingSlip(input = {}, fallback = {}) {
  const bool = (key) => (typeof input[key] === 'boolean' ? input[key] : fallback[key] !== false);
  const from = input.from || fallback.from || UNITE_RETURN_ADDRESS;
  const lines = Array.isArray(input.lines) ? input.lines : fallback.lines || [];
  if (lines.length > 150) throw new DropShipError('Use up to 150 packing-slip lines.');
  return {
    show_from: bool('show_from'),
    from: {name: text(from.name, 120), address1: text(from.address1), address2: text(from.address2), city: text(from.city, 100), province: text(from.province, 60), zip: text(from.zip, 20), country: text(from.country, 60), phone: text(from.phone, 40)},
    show_recipient: bool('show_recipient'), show_company: bool('show_company'), show_address: bool('show_address'),
    show_customer_po: bool('show_customer_po'), show_order_number: bool('show_order_number'), show_sku: bool('show_sku'),
    title: text(input.title ?? fallback.title ?? 'Packing slip', 60) || 'Packing slip',
    note: text(input.note ?? fallback.note, 1000),
    lines: lines.map((line) => {
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty < 0 || qty > 100000) throw new DropShipError('Enter whole packing-slip quantities.');
      return {order_item_id: text(line.order_item_id, 200), sku: text(line.sku, 100), description: text(line.description, 300), qty};
    }),
  };
}

// What prints on the slip. Prices and supplier details never appear here.
export function packingSlipView(po, {order = {}, now = new Date()} = {}) {
  const slip = normalizePackingSlip(po.packing_slip || {}, defaultPackingSlip(order));
  const ship = po.ship_to || {};
  const shipLines = [
    slip.show_recipient ? ship.recipient : '',
    slip.show_company ? ship.company : '',
    ...(slip.show_address ? [ship.address1, ship.address2, [ship.city, ship.province, ship.zip].filter(Boolean).join(' '), ship.country && ship.country !== 'US' ? ship.country : ''] : []),
  ].filter(Boolean);
  const from = slip.from || {};
  const fromLines = slip.show_from ? [from.name, from.address1, from.address2, [from.city, from.province, from.zip].filter(Boolean).join(' '), from.phone].filter(Boolean) : [];
  const references = [
    slip.show_order_number && (order.source_order_number || po.order_number) ? ['Order', order.source_order_number || po.order_number] : null,
    slip.show_customer_po && (order.po_number || po.customer_po_number) ? ['Your PO', order.po_number || po.customer_po_number] : null,
  ].filter(Boolean);
  return {
    title: slip.title, date: iso(now).slice(0, 10), from_lines: fromLines, ship_lines: shipLines, references,
    show_sku: slip.show_sku, note: slip.note,
    lines: slip.lines.filter((line) => line.qty > 0).map((line) => ({sku: slip.show_sku ? line.sku : '', description: line.description, qty: line.qty})),
  };
}

export function normalizeDropShipDraft({input = {}, order, items = [], vendor = null, existing = null, actor, shortage = null, part = 1, useOrderPickup = true, now = new Date()} = {}) {
  if (!order) throw new DropShipError('Order not found.', 404);
  if (existing && existing.status !== 'draft') throw new DropShipError('This drop-ship PO was already approved or sent. Cancel it before making changes.', 409);
  const at = iso(now);
  const byId = new Map(items.map((item) => [item.id, item]));
  const inputLines = Array.isArray(input.lines) ? input.lines : [];
  const lines = items.map((item) => {
    const given = inputLines.find((line) => line.order_item_id === item.id) || {};
    const rawCost = given.cost;
    const cost = rawCost === '' || rawCost == null ? null : Number(rawCost);
    if (cost != null && (!Number.isFinite(cost) || cost < 0 || cost > 10000000)) throw new DropShipError(`${item.sku || item.name}: enter a valid unit cost.`);
    const qty = Number(item.qty ?? item.quantity) || 0;
    return {order_item_id: item.id, sku: item.sku || item.inventory_sku || '', name: item.name || item.sku || '', supplier_sku: text(given.supplier_sku, 100), qty, cost: cost == null ? null : cents(cost), sell_price: cents(item.unit_price ?? item.price ?? 0), qbo_item_id: item.qbo_item_id || null};
  });
  if (inputLines.some((line) => line.order_item_id && !byId.has(line.order_item_id))) throw new DropShipError('An item no longer matches this order. Reload and try again.', 409);
  const complete = lines.length > 0 && lines.every((line) => line.cost != null);
  // Freight the supplier charges us is part of the cost of goods (margin), not a customer charge.
  const rawFreight = input.supplier_freight !== undefined ? input.supplier_freight : existing?.supplier_freight;
  const freight = rawFreight === '' || rawFreight == null ? 0 : Number(rawFreight);
  if (!Number.isFinite(freight) || freight < 0 || freight > 1000000) throw new DropShipError('Enter a valid supplier freight amount.');
  const total = complete ? cents(lines.reduce((sum, line) => sum + cents(line.qty * line.cost), 0) + freight) : null;
  const toWarehouse = shortage?.supply?.destination === 'warehouse';
  const shipTo = toWarehouse ? normalizeAddress(WAREHOUSE_SHIP_TO) : normalizeAddress(input.ship_to || existing?.ship_to || orderShipTo(order));
  const expected = text(input.expected_ship_date, 10);
  if (expected && !/^\d{4}-\d{2}-\d{2}$/.test(expected)) throw new DropShipError('Enter the expected ship date as YYYY-MM-DD.');
  const supplierPart = Number(existing?.supplier_part || part) || 1;
  const partKey = supplierPart > 1 ? `:${supplierPart}` : '';
  const id = existing?.id || (shortage ? shortagePoId(order.id, supplierPart) : dropShipPoId(order.id + partKey));
  const docKey = shortage ? `${order.id}:${SHORTAGE_SHIPMENT_ID}${partKey}` : order.id + partKey;
  return {
    ...(existing || {}),
    id, source: 'drop_ship', po_type: toWarehouse ? SHORTAGE_PO_TYPE : DROP_SHIP_PO_TYPE, status: 'draft',
    supplier_part: supplierPart,
    ...(shortage ? {scope: SHORTAGE_SCOPE, shipment_id: shortage.id, destination: shortage.supply.destination} : {}),
    ...(toWarehouse ? {warehouse_id: WAREHOUSE_ID} : {}),
    revision: Number(existing?.revision || 0) + 1,
    doc_number: existing?.doc_number || (toWarehouse ? dropShipDocNumber(docKey).replace(/^DS-/, 'BO-') : dropShipDocNumber(docKey)),
    order_id: order.id, order_number: order.source_order_number || order.id,
    customer_id: order.customer_id || null, customer_name: order.customer_name || '', customer_po_number: order.po_number || '',
    vendor_id: vendor?.id || null, vendor_name: vendor?.name || '', vendor_email: text(vendor?.contact_email || vendor?.email, 254).toLowerCase(),
    vendor_qbo_id: vendor?.qbo_vendor_id || vendor?.qbo_id || null,
    ship_to: shipTo, line_items: lines, supplier_freight: cents(freight), total_cost: total, total_cost_confirmed: complete,
    total_sell: cents(lines.reduce((sum, line) => sum + cents(line.qty * line.sell_price), 0)),
    currency: 'USD', payment_terms: text(input.payment_terms, 120), vendor_notes: text(input.vendor_notes, 2000),
    expected_ship_date: expected || null,
    packing_slip: normalizePackingSlip(input.packing_slip || existing?.packing_slip || {}, defaultPackingSlip(order, items)),
    customer_pickup: !toWarehouse && isCustomerPickupOrder(order),
    ...(!toWarehouse && isCustomerPickupOrder(order) ? {
      // A different supplier means a different dock: fall back to the new supplier's address, not the old one.
      // The rep's dock details on the order describe the first supplier; a switched supplier starts from its own record.
      ...pickupDock({input, existing, vendor, order, useOrderPickup}),
    } : {}),
    vendor_delivery_instructions: toWarehouse
      ? 'Ship to the Unite Medical warehouse at the address on this PO. Put the PO number on the packing list.'
      : isCustomerPickupOrder(order) ? PICKUP_INSTRUCTIONS : BLIND_SHIP_INSTRUCTIONS,
    created_by: existing?.created_by || actor?.user_id || null, created_at: existing?.created_at || at,
    updated_by: actor?.user_id || null, updated_at: at,
  };
}

// A cancelled PO is reopened as a fresh draft, without its old approval, QuickBooks or supplier-link state.
export function reopenCancelledPo(po) {
  return po?.status === 'cancelled' ? {...po, status: 'draft', approved_at: null, approved_by: null, approved_by_email: null, approved_by_name: null, qbo: null, delivery: null, shipments: [], vendor_review_token_hash: null, vendor_link_ciphertext: null} : po;
}
export const supplierPart = (po) => Number(po?.supplier_part) || 1;
const OPEN_PO = new Set(['draft', 'cancelled']);

// Supplier POs for a drop-ship order, or for the missing stock of a split / all-from-supplier order: one PO per supplier.
// Each line goes to the supplier picked for it; lines already on an approved/sent PO stay where they are.
// A split order's customer-bound leg is one tracked shipment, so it stays with a single supplier.
// Items left without a live supplier PO after staff cancelled one supplier's PO: the order can't be fully shipped yet.
export function uncoveredDropShipItems(pos = []) {
  const live = new Set(pos.filter((p) => p.status !== 'cancelled').flatMap((p) => (p.line_items || []).map((l) => l.order_item_id)));
  return [...new Set(pos.filter((p) => p.status === 'cancelled').flatMap((p) => (p.line_items || []).map((l) => l.order_item_id)))].filter((id) => !live.has(id));
}

export function planSupplierPos({order, items = [], pos = [], input = {}, vendors = [], actor, shortage = null, upload = null, now = new Date()} = {}) {
  if (!shortage && order?.fulfillment_mode !== DROP_SHIP_MODE) throw new DropShipError('Mark the order as drop-ship first.');
  const locked = pos.filter((po) => !OPEN_PO.has(po.status));
  const lockedIds = new Set(locked.flatMap((po) => (po.line_items || []).map((l) => l.order_item_id)));
  const openItems = items.filter((item) => !lockedIds.has(item.id));
  if (!openItems.length) throw new DropShipError('Every item is already on an approved supplier PO.', 409);
  const drafts = pos.filter((po) => po.status === 'draft');
  const inputLines = Array.isArray(input.lines) ? input.lines : [];
  if (inputLines.some((line) => lockedIds.has(line.order_item_id))) throw new DropShipError('An item is already on an approved supplier PO. Reload and try again.', 409);
  const groups = new Map();
  for (const item of openItems) {
    const given = inputLines.find((line) => line.order_item_id === item.id);
    const current = drafts.find((po) => (po.line_items || []).some((l) => l.order_item_id === item.id));
    const vendorId = String((given && given.vendor_id !== undefined ? given.vendor_id : current ? current.vendor_id : input.vendor_id) || '');
    if (vendorId && !vendors.some((v) => v.id === vendorId)) throw new DropShipError('Choose a supplier from the list.');
    if (!groups.has(vendorId)) groups.set(vendorId, []);
    groups.get(vendorId).push(item);
  }
  if (shortage && shortage.supply?.destination !== 'warehouse' && groups.size + locked.length > 1) {
    throw new DropShipError('The missing stock of a split order ships to the customer as one shipment, so pick the same supplier for every item.');
  }
  const editable = pos.filter((po) => OPEN_PO.has(po.status)).sort((a, b) => supplierPart(a) - supplierPart(b));
  const used = new Set();
  let nextPart = Math.max(0, ...pos.map(supplierPart)) + 1;
  const writes = [];
  const slipPoId = input.packing_slip_po_id || (drafts.find((po) => po.id === input.po_id) || drafts[0])?.id;
  for (const [vendorId, groupItems] of groups) {
    const reuse = editable.find((po) => !used.has(po.id) && (po.vendor_id || '') === vendorId && po.status === 'draft')
      || editable.find((po) => !used.has(po.id) && (po.vendor_id || '') === vendorId)
      || editable.find((po) => !used.has(po.id));
    if (reuse) used.add(reuse.id);
    const vendor = vendors.find((v) => v.id === vendorId) || null;
    const sameVendor = reuse && (reuse.vendor_id || '') === vendorId;
    const lines = groupItems.map((item) => {
      const given = inputLines.find((line) => line.order_item_id === item.id);
      const prior = pos.flatMap((po) => po.line_items || []).find((l) => l.order_item_id === item.id) || {};
      return {order_item_id: item.id, cost: given ? given.cost : prior.cost, supplier_sku: given ? given.supplier_sku : prior.supplier_sku};
    });
    const freightInput = input.freight_by_vendor && Object.hasOwn(input.freight_by_vendor, vendorId) ? input.freight_by_vendor[vendorId] : groups.size === 1 && input.supplier_freight !== undefined ? input.supplier_freight : sameVendor ? reuse.supplier_freight : 0;
    const groupIds = new Set(groupItems.map((item) => item.id));
    const editsSlip = slipPoId ? sameVendor && reuse.id === slipPoId : !pos.length && !writes.length;
    const priorSlip = sameVendor ? reuse.packing_slip : null;
    const slip = (editsSlip ? input.packing_slip : null) ?? priorSlip;
    const ownLines = (source) => (Array.isArray(source?.lines) ? source.lines.filter((l) => (l.order_item_id ? groupIds.has(l.order_item_id) : !writes.length)) : []);
    const editedLines = editsSlip || !pos.length ? ownLines(input.packing_slip) : [];
    const slipLines = editedLines.length ? editedLines : ownLines(priorSlip);
    const packingSlip = slip || slipLines.length ? {...slip, lines: slipLines.length ? slipLines : undefined} : {};
    const paymentTerms = groups.size === 1 && input.payment_terms !== undefined ? input.payment_terms : sameVendor && reuse.payment_terms ? reuse.payment_terms : vendor?.payment_terms;
    const draft = normalizeDropShipDraft({
      input: {...input, lines, supplier_freight: freightInput, payment_terms: paymentTerms, ship_to: input.ship_to ?? reuse?.ship_to, vendor_notes: input.vendor_notes ?? reuse?.vendor_notes, expected_ship_date: input.expected_ship_date ?? reuse?.expected_ship_date, packing_slip: packingSlip},
      order, items: groupItems, vendor, existing: reopenCancelledPo(reuse) || null, actor, shortage, part: reuse ? supplierPart(reuse) : nextPart++, now,
      // The pickup dock entered on the order belongs to one supplier; with several, each uses its own dock.
      useOrderPickup: groups.size + locked.length === 1,
    });
    if (upload && !writes.length) draft.customer_po_file = upload;
    writes.push({po: draft, previous: reuse || null});
  }
  const at = iso(now);
  const cancels = drafts.filter((po) => !used.has(po.id)).map((po) => ({previous: po, po: {...po, status: 'cancelled', cancelled_at: at, cancelled_by: actor?.user_id || null, cancel_reason: 'items_moved_to_another_supplier', updated_at: at}}));
  return {writes, cancels};
}

export function dropShipIssues(po, {vendor = null, order = null} = {}) {
  const issues = [];
  if (!po) return ['Set up the drop-ship purchase order.'];
  if (!po.vendor_id || !vendor || vendor.id !== po.vendor_id) issues.push('Choose the supplier.');
  else if (vendor.status && !['approved', 'active'].includes(vendor.status)) issues.push('This supplier needs approval in the supplier review workflow.');
  if (vendor && !(vendor.contact_email || vendor.email)) issues.push('Add the supplier’s email address on their vendor record.');
  issues.push(...addressIssues(po.ship_to));
  if (!po.line_items?.length) issues.push('The order has no items.');
  for (const line of po.line_items || []) {
    if (line.cost == null) issues.push(`${line.sku || line.name}: enter the cost of goods.`);
    if (!(line.qty > 0)) issues.push(`${line.sku || line.name}: quantity must be at least 1.`);
  }
  if (order && !po.shipment_id && !isDropShipOrder(order)) issues.push('Mark the customer order as drop-ship.');
  if (order && po.shipment_id && !shortageShipment(order)) issues.push('The split shipment for the missing stock was removed. Cancel this PO.');
  return [...new Set(issues)];
}

export function dropShipMargin(po) {
  const lines = (po?.line_items || []).map((line) => {
    const sell = cents(line.qty * (line.sell_price || 0));
    const cost = line.cost == null ? null : cents(line.qty * line.cost);
    return {sku: line.sku, sell, cost, margin: cost == null ? null : cents(sell - cost), below_cost: cost != null && line.cost > (line.sell_price || 0)};
  });
  const sell = cents(lines.reduce((n, l) => n + l.sell, 0));
  const known = lines.every((l) => l.cost != null);
  const freight = Number(po?.supplier_freight || 0);
  const cost = known ? cents(lines.reduce((n, l) => n + l.cost, 0) + freight) : null;
  return {lines, sell, freight, cost, margin: cost == null ? null : cents(sell - cost), margin_pct: cost == null || !sell ? null : Math.round(((sell - cost) / sell) * 1000) / 10, below_cost: lines.some((l) => l.below_cost)};
}

// The first approver wins. The conditional UPDATE in the API removes it from every queue at once.
export function planDropShipApproval(po, {actor, order, vendor, delivery = 'quickbooks', env = process.env, now = new Date()} = {}) {
  if (!canApproveDropShip(actor, env)) return {ok: false, reason: 'Only Damon or Ashley can approve drop-ship purchase orders.'};
  if (!po) return {ok: false, reason: 'Drop-ship purchase order not found.'};
  if (po.status !== 'draft') return {ok: false, reason: po.approved_by_name ? `Already approved by ${po.approved_by_name}.` : 'This purchase order was already handled.'};
  if (!DROP_SHIP_DELIVERY.includes(delivery)) return {ok: false, reason: 'Choose how to send the purchase order.'};
  const issues = dropShipIssues(po, {vendor, order});
  if (issues.length) return {ok: false, reason: 'Finish the purchase order before approving it.', issues};
  if (order?.approval?.status === 'pending') return {ok: false, reason: 'Approve the customer order first.'};
  if (order?.approval?.status === 'rejected') return {ok: false, reason: 'The customer order was rejected.'};
  const at = iso(now);
  return {ok: true, purchase_order: {...withCustomerPickup(po, order), status: 'approved', delivery, approved_at: at, approved_by: actor.user_id, approved_by_email: String(actor.email || '').toLowerCase(), approved_by_name: actor.name || actor.email || null, updated_at: at}};
}

const TRACKING_PATTERNS = {
  ups: /^1Z[0-9A-Z]{16}$/,
  fedex: /^(\d{12}|\d{15}|\d{20}|\d{22})$/,
  usps: /^(\d{20,22}|9\d{15,21}|[A-Z]{2}\d{9}US)$/,
  dhl: /^(\d{10}|\d{11}|JJD\d{10,20}|[A-Z]{3}\d{7,20})$/,
};
export const CARRIERS = [['ups', 'UPS'], ['fedex', 'FedEx'], ['usps', 'USPS'], ['dhl', 'DHL'], ['freight', 'Freight / LTL'], ['other', 'Other carrier']];

export function trackingUrl(carrier, number) {
  const n = encodeURIComponent(number || '');
  return {ups: `https://www.ups.com/track?tracknum=${n}`, fedex: `https://www.fedex.com/fedextrack/?trknbr=${n}`, usps: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`, dhl: `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${n}`}[carrier] || null;
}
export function carrierLabel(carrier, carrierName = '') {
  const known = CARRIERS.find(([id]) => id === carrier)?.[1];
  return ['freight', 'other'].includes(carrier) && carrierName ? carrierName : known || carrierName || 'Carrier';
}

export function validateTrackingInput(input = {}) {
  const carrier = text(input.carrier, 20).toLowerCase();
  if (!CARRIERS.some(([id]) => id === carrier)) return {ok: false, reason: 'Choose the carrier.'};
  const number = text(input.tracking_number, 60).toUpperCase().replace(/[\s-]+/g, '');
  if (!number) return {ok: false, reason: 'Enter the tracking number.'};
  const carrierName = text(input.carrier_name, 80);
  if (['freight', 'other'].includes(carrier) && !carrierName) return {ok: false, reason: 'Enter the carrier name.'};
  if (['freight', 'other'].includes(carrier) || input.kind === 'freight') {
    if (!/^[A-Z0-9]{4,40}$/.test(number)) return {ok: false, reason: 'Tracking or PRO numbers use 4–40 letters and digits.'};
  } else if (!TRACKING_PATTERNS[carrier].test(number)) {
    return {ok: false, reason: `That doesn’t look like a ${carrierLabel(carrier)} tracking number. Check it and try again.`};
  }
  const kind = ['package', 'master', 'freight'].includes(input.kind) ? input.kind : carrier === 'freight' ? 'freight' : 'package';
  const shipDate = text(input.ship_date, 10);
  if (shipDate && !/^\d{4}-\d{2}-\d{2}$/.test(shipDate)) return {ok: false, reason: 'Enter the ship date as YYYY-MM-DD.'};
  const reporter = text(input.responder || input.reported_by, 120);
  if (!reporter) return {ok: false, reason: 'Enter your name.'};
  return {ok: true, carrier, carrier_name: carrierName, tracking_number: number, kind, ship_date: shipDate || null, reporter, note: text(input.note, 500)};
}

// Records a tracking number on the PO. The first one marks the customer's order shipped.
export function planDropShipTracking({po, order, input, source = 'vendor', actorId = null, siblings = [], now = new Date()} = {}) {
  if (!isOrderSupplierPo(po)) return {ok: false, reason: 'Drop-ship purchase order not found.'};
  const inbound = isWarehouseShortagePo(po);
  if (!(inbound ? ['sent', 'partial'] : ['sent', 'shipped']).includes(po.status)) return {ok: false, reason: inbound && po.status === 'received' ? 'The warehouse already received this purchase order.' : 'This purchase order has not been sent to the supplier yet.'};
  if (!order) return {ok: false, reason: 'The customer order was not found.'};
  if (['cancelled', 'canceled', 'refunded'].includes(order.status)) return {ok: false, reason: 'The customer order was cancelled.'};
  // The supplier confirms the booking they were shown; if the customer rebooked since, they must see the new one first.
  if (po.customer_pickup && po.pickup_schedule && input?.pickup_version && input.pickup_version !== po.pickup_schedule.scheduled_at) return {ok: false, reason: 'The customer changed the pickup details. Reload this page to see the new carrier and BOL/PRO.'};
  const valid = validateTrackingInput(pickupTrackingInput(po, input));
  if (!valid.ok) return valid;
  const existing = (po.shipments || []).find((s) => s.tracking_number === valid.tracking_number);
  if (existing) return {ok: true, duplicate: true, purchase_order: po, order, shipment: existing};
  if ((po.shipments || []).length >= 50) return {ok: false, reason: 'This purchase order already has the maximum number of tracking numbers.'};
  const at = iso(now);
  const entry = {
    id: 'dst_' + crypto.createHash('sha256').update(`${po.id}:${valid.tracking_number}`).digest('hex').slice(0, 16),
    carrier: valid.carrier, carrier_name: valid.carrier_name, carrier_label: carrierLabel(valid.carrier, valid.carrier_name),
    tracking_number: valid.tracking_number, tracking_url: valid.kind === 'freight' ? null : trackingUrl(valid.carrier, valid.tracking_number), kind: valid.kind,
    ship_date: valid.ship_date, reported_by: valid.reporter, reported_by_user: actorId, source, note: valid.note, reported_at: at,
    ...(po.customer_pickup ? {pickup: true} : {}),
  };
  const first = !(po.shipments || []).length;
  if (inbound) {
    // Inbound to the warehouse: Darren receives it and the later shipment goes out from stock as usual.
    return {ok: true, duplicate: false, first, inbound: true, purchase_order: {...po, shipments: [...(po.shipments || []), entry], updated_at: at}, order, order_changed: false, shipment: null, entry};
  }
  const purchaseOrder = {...po, status: 'shipped', shipments: [...(po.shipments || []), entry], shipped_at: po.shipped_at || at, updated_at: at};
  let nextOrder = order;
  if (first && !CLOSED_ORDER.has(order.status)) {
    if (po.shipment_id) {
      const plan = (order.shipment_plan || []).map((s) => (s.id === po.shipment_id ? {...s, status: 'shipped', carrier: entry.carrier_label, tracking_number: entry.tracking_number, shipped_at: at, drop_ship_po_id: po.id} : s));
      const allShipped = plan.every((s) => ['shipped', 'cancelled'].includes(s.status));
      nextOrder = {...order, shipment_plan: plan, ...(allShipped ? {status: 'shipped', fulfillment_status: 'fulfilled', shipped_at: at} : {}), tracking_number: order.tracking_number || entry.tracking_number, carrier: order.carrier || entry.carrier_label};
    } else if (siblings.some((p) => p.id !== po.id && p.status !== 'cancelled' && p.status !== 'shipped') || uncoveredDropShipItems(siblings).length) {
      // Several suppliers: the customer hears about this one's shipment, and the order is shipped once the last supplier ships.
      nextOrder = {...order, fulfillment_status: 'partially_fulfilled', tracking_number: order.tracking_number || entry.tracking_number, carrier: order.carrier || entry.carrier_label, drop_ship_po_id: po.id};
    } else {
      nextOrder = {...order, status: 'shipped', fulfillment_status: 'fulfilled', tracking_number: entry.tracking_number, carrier: entry.carrier_label, shipped_at: at, drop_ship_po_id: po.id};
    }
  }
  const shipment = {
    id: 'shp_' + po.id.replace(/^po_/, '') + '_' + entry.id.slice(4), order_id: order.id, mode: DROP_SHIP_MODE, provider: 'supplier_reported',
    status: 'shipped', carrier: entry.carrier_label, tracking_number: entry.tracking_number, tracking_url: entry.tracking_url,
    handoff_reference: `drop_ship:${po.id}:${entry.tracking_number}`, shipped_at: entry.ship_date ? `${entry.ship_date}T12:00:00.000Z` : at, created_at: at, updated_at: at,
  };
  return {ok: true, duplicate: false, first, purchase_order: purchaseOrder, order: nextOrder, order_changed: nextOrder !== order, shipment, entry};
}

// Who hears about the customer's shipments: the order contact (or the end customer for blind orders) plus opted-in recipients.
export function customerNoticeRecipients({order, organizations = [], notificationRecipients = []} = {}) {
  const recipientOrgId = order.blind_ship ? (order.on_behalf_of_org_id || order.customer_id) : order.customer_id;
  const org = organizations.find((row) => row.id === recipientOrgId);
  const primary = order.blind_ship ? (org?.contact_email || org?.billing_email) : (order.contact_email || org?.contact_email || org?.billing_email);
  return [...new Set([primary, ...notificationRecipients
    .filter((row) => row.org_id === recipientOrgId && (!row.status || row.status === 'active'))
    .filter((row) => (row.events || ['order_placed', 'shipped', 'delivered', 'invoice', 'backorder']).includes('shipped'))
    .map((row) => row.email)].filter(Boolean).map((email) => String(email).trim().toLowerCase()))];
}

// Customer-facing shipping notice. It names Unite Medical only and never the supplier.
export function buildDropShipCustomerNotices({order, entry, organizations = [], notificationRecipients = [], now = new Date()} = {}) {
  const recipients = customerNoticeRecipients({order, organizations, notificationRecipients});
  const number = order.source_order_number || order.order_number || order.id;
  const pickup = Boolean(entry.pickup);
  const subject = pickup ? `Your carrier picked up Unite Medical order ${number}` : `Your Unite Medical order ${number} has shipped`;
  const lines = [
    pickup
      ? `Your carrier picked up a shipment for your order ${number}${order.po_number ? ` (your PO ${order.po_number})` : ''}${entry.ship_date ? ` on ${entry.ship_date}` : ''}.`
      : `Good news: your order ${number}${order.po_number ? ` (your PO ${order.po_number})` : ''} is on its way.`,
    '',
    `Carrier: ${entry.carrier_label}`,
    `${pickup ? 'BOL / PRO number' : 'Tracking number'}: ${entry.tracking_number}`,
    ...(entry.tracking_url ? [`Track it: ${entry.tracking_url}`] : []),
    '',
    'Questions? Reply to this email or contact support@unitemedical.net.',
    '',
    'Unite Medical',
  ];
  return recipients.map((to) => ({
    to,
    args: {
      idempotency_key: `order:${order.id}:drop_ship:${entry.tracking_number}:${crypto.createHash('sha256').update(to).digest('hex').slice(0, 12)}`,
      to, transactional_message_id: 'order_shipped', subject, body: lines.join('\n'),
      ref_type: 'order', ref_id: order.id,
      message_data: {order_id: order.id, order_number: number, tracking_number: entry.tracking_number, carrier: entry.carrier_label, tracking_url: entry.tracking_url || null, customer_pickup: pickup},
      now,
    },
  }));
}

export function sanitizeDropShipPoForVendor(po = {}) {
  return {
    id: po.id, po_type: isWarehouseShortagePo(po) ? SHORTAGE_PO_TYPE : DROP_SHIP_PO_TYPE, destination: isWarehouseShortagePo(po) ? 'warehouse' : 'customer', vendor_name: po.vendor_name || null,
    doc_number: (po.delivery === 'external_quickbooks' ? po.qbo?.doc_number : null) || po.qbo?.doc_number || po.doc_number || null,
    status: po.status, revision: po.revision || 1,
    ship_to: po.ship_to ? Object.fromEntries(ADDRESS_KEYS.map((key) => [key, String(po.ship_to[key] || '')])) : null,
    payment_terms: po.payment_terms || null, supplier_notes: po.vendor_notes || null,
    warehouse_delivery: po.vendor_delivery_instructions || null,
    expected_delivery: po.expected_ship_date || null,
    line_items: (po.line_items || []).map((line) => ({sku: line.sku, supplier_sku: line.supplier_sku || null, name: line.name || line.sku, qty: Number(line.qty || 0), cost: Number(line.cost || 0)})),
    supplier_freight: Number(po.supplier_freight || 0), total_cost: Number(po.total_cost || 0), currency: po.currency || 'USD',
    vendor_response: po.vendor_response || 'pending', vendor_response_note: po.vendor_response_note || null, vendor_responded_at: po.vendor_responded_at || null,
    sent_at: po.sent_at || null,
    shipments: (po.shipments || []).map((s) => ({carrier_label: s.carrier_label, tracking_number: s.tracking_number, kind: s.kind, ship_date: s.ship_date, reported_at: s.reported_at})),
    packing_slip_available: !isWarehouseShortagePo(po), tracking_requested: true, customer_pickup: Boolean(po.customer_pickup),
    pickup_schedule: po.customer_pickup && po.pickup_schedule ? scheduleView(po.pickup_schedule) : null,
    pickup_site: po.customer_pickup && po.pickup_site ? siteView(po.pickup_site, {includeEmail: true}) : null,
    pickup_address: po.customer_pickup && po.pickup_address ? normalizePickupAddress(po.pickup_address) : null, pickup_hours: po.customer_pickup ? po.pickup_hours || null : null,
  };
}

export function staffDropShipView(po, {canApprove = false, order = null} = {}) {
  if (!po) return null;
  const view = {...po};
  for (const key of ['vendor_review_token', 'vendor_review_token_hash', 'vendor_link_ciphertext', 'customer_pickup_token_hash', 'customer_pickup_link_ciphertext', 'delivery_claim', 'last_save_request_id']) delete view[key];
  if (view.customer_po_file) view.customer_po_file = {filename: view.customer_po_file.filename, content_type: view.customer_po_file.content_type, size: view.customer_po_file.size, uploaded_at: view.customer_po_file.uploaded_at};
  return {...view, margin: dropShipMargin(po), can_approve: canApprove, order_approval: order?.approval?.status || null};
}

// QuickBooks PO body for a drop-ship: ships to the customer and tells the supplier to ship blind.
export function buildQboDropShipPo(po, {vendorQboId, itemIds = {}, txnDate} = {}) {
  if (!vendorQboId) throw new DropShipError('Map the supplier to a QuickBooks vendor.');
  const missing = (po.line_items || []).filter((line) => !itemIds[line.sku]).map((line) => line.sku);
  if (Number(po.supplier_freight) > 0 && !itemIds[QBO_FREIGHT_KEY]) missing.push(QBO_FREIGHT_ITEM_NAMES[0]);
  if (missing.length) throw new DropShipError(`Map these SKUs to QuickBooks items: ${missing.join(', ')}.`);
  const a = po.ship_to || {};
  const lines = [a.recipient, a.company, a.address1, a.address2].filter(Boolean);
  return {
    DocNumber: String(po.doc_number).slice(0, 20), TxnDate: txnDate, VendorRef: {value: String(vendorQboId)}, CurrencyRef: {value: 'USD'},
    ...(po.vendor_email ? {POEmail: {Address: po.vendor_email}} : {}),
    ShipAddr: {...Object.fromEntries(lines.slice(0, 4).map((value, index) => [`Line${index + 1}`, value])), City: a.city, CountrySubDivisionCode: a.province, PostalCode: a.zip, Country: a.country},
    Memo: (isWarehouseShortagePo(po)
      ? `Ship to the Unite Medical warehouse above. Enter tracking at the link we emailed you.${po.vendor_notes ? ' ' + po.vendor_notes : ''}`
      : po.customer_pickup
        ? `CUSTOMER PICKUP: do not ship. The customer's carrier will collect this order from you; the address above is its final destination. Pack it with only the Unite Medical packing slip from the link we emailed you. No invoice, pricing or supplier paperwork with the goods. We will email you the customer's carrier, pickup date and BOL/PRO number; release the goods only to that carrier and confirm the pickup at that link.${po.vendor_notes ? ' ' + po.vendor_notes : ''}`
        : `BLIND DROP-SHIP: ship directly to the address above. Include only the Unite Medical packing slip from the tracking link we emailed you. No invoice, pricing or supplier paperwork in the box.${po.vendor_notes ? ' ' + po.vendor_notes : ''}`).slice(0, 4000),
    PrivateNote: `Unite ${po.shipment_id ? 'backorder' : 'drop-ship'} for order ${po.order_number} (${po.id}).`.slice(0, 4000),
    Line: (po.line_items || []).map((line) => ({
      Amount: cents(line.qty * line.cost), Description: `${line.name}${line.supplier_sku ? ` (supplier SKU ${line.supplier_sku})` : ''}`.slice(0, 4000),
      DetailType: 'ItemBasedExpenseLineDetail', ItemBasedExpenseLineDetail: {ItemRef: {value: String(itemIds[line.sku])}, Qty: line.qty, UnitPrice: line.cost},
    })).concat(Number(po.supplier_freight) > 0 ? [{
      Amount: cents(po.supplier_freight), Description: 'Supplier freight',
      DetailType: 'ItemBasedExpenseLineDetail', ItemBasedExpenseLineDetail: {ItemRef: {value: String(itemIds[QBO_FREIGHT_KEY])}, Qty: 1, UnitPrice: cents(po.supplier_freight)},
    }] : []),
  };
}

export function addBusinessDays(start, days) {
  const date = new Date(start);
  let added = 0;
  while (added < days) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return date;
}

// Reminder after 2 business days without tracking; a follow-up task for the order owner after 3.
export function dropShipFollowUp(po, now = new Date()) {
  if (!isDropShipPo(po) || po.status !== 'sent' || (po.shipments || []).length || !po.sent_at) return {action: 'none'};
  const nowMs = new Date(now).getTime();
  if (po.customer_pickup) {
    // The customer books the truck, so the supplier is only chased once the scheduled pickup date has passed.
    if (!po.pickup_schedule?.pickup_date) return {action: 'none'};
    const base = `${po.pickup_schedule.pickup_date}T12:00:00.000Z`;
    if (!po.tracking_reminder_at && addBusinessDays(base, 1).getTime() <= nowMs) return {action: 'remind'};
    if (po.tracking_reminder_at && !po.tracking_escalated_at && addBusinessDays(base, 2).getTime() <= nowMs) return {action: 'escalate'};
    return {action: 'none'};
  }
  if (!po.tracking_reminder_at && addBusinessDays(po.sent_at, 2).getTime() <= nowMs) return {action: 'remind'};
  if (po.tracking_reminder_at && !po.tracking_escalated_at && addBusinessDays(po.sent_at, 3).getTime() <= nowMs) return {action: 'escalate'};
  return {action: 'none'};
}

export function vendorTrackingEmail({po, link, reminder = false}) {
  const number = po.qbo?.doc_number || po.doc_number;
  if (isWarehouseShortagePo(po)) {
    return {
      subject: reminder ? `Reminder: tracking needed for Unite Medical PO ${number}` : `Unite Medical PO ${number}: tracking`,
      body: [
        reminder ? `We haven’t received tracking for purchase order ${number} yet.` : `Unite Medical has issued purchase order ${number}${po.delivery === 'quickbooks' ? ' (sent separately from QuickBooks)' : ''}.`,
        '', 'Ship it to our warehouse at the address on the purchase order.', '',
        'When it ships, enter the carrier and tracking number (or PRO/BOL for freight) here:', link, '',
        'You can also reply to this email with the tracking number.', '', 'Thank you,', 'Unite Medical Purchasing',
      ].join('\n'),
    };
  }
  if (po.customer_pickup) {
    const schedule = po.pickup_schedule;
    return {
      subject: reminder ? `Reminder: confirm the customer pickup for Unite Medical PO ${number}` : `Unite Medical PO ${number}: customer pickup`,
      body: [
        reminder ? `Please confirm whether the customer’s carrier collected purchase order ${number}.` : `Unite Medical has issued purchase order ${number}${po.delivery === 'quickbooks' ? ' (sent separately from QuickBooks)' : ''}.`,
        '',
        'This is a CUSTOMER PICKUP order:',
        '- Do not ship it. The customer’s carrier will collect it from you.',
        '- Pack it with only the Unite Medical packing slip (download it from the link below).',
        '- Do not include your invoice, pricing, or company paperwork with the goods.',
        '',
        ...(schedule ? pickupScheduleLines(schedule) : ['The customer is booking the truck. We will email you their carrier, pickup date and BOL or PRO number as soon as they send them.']),
        '',
        'Release the goods only to that carrier and BOL or PRO number. Once it’s picked up, confirm the pickup here:',
        link,
        '',
        'You can also reply to this email with the pickup details, or with the weight and dimensions if the carrier needs them.',
        '',
        'Thank you,',
        'Unite Medical Purchasing',
      ].join('\n'),
    };
  }
  const subject = reminder ? `Reminder: tracking needed for Unite Medical PO ${number}` : `Unite Medical PO ${number}: blind drop-ship and tracking`;
  const body = [
    reminder ? `We haven’t received tracking for purchase order ${number} yet.` : `Unite Medical has issued purchase order ${number}${po.delivery === 'quickbooks' ? ' (sent separately from QuickBooks)' : ''}.`,
    '',
    'This is a BLIND DROP-SHIP order:',
    '- Ship directly to the address on the purchase order.',
    '- Include only the Unite Medical packing slip (download it from the link below).',
    '- Do not include your invoice, pricing, or company paperwork in the box.',
    '',
    'When it ships, enter the carrier and tracking number (and the master tracking or PRO number when available) here:',
    link,
    '',
    'You can also reply to this email with the tracking number.',
    '',
    'Thank you,',
    'Unite Medical Purchasing',
  ].join('\n');
  return {subject, body};
}

// Customer-arranged freight. The customer books the truck and sends Unite the carrier, pickup date and BOL/PRO
// through a secure link; Unite passes them to the supplier, who confirms the pickup. The customer only ever sees
// the pickup street address, never the supplier's name.
export const PICKUP_ADDRESS_KEYS = ['address1', 'address2', 'city', 'province', 'zip', 'country'];
export function normalizePickupAddress(value = {}) {
  const a = Object.fromEntries(PICKUP_ADDRESS_KEYS.map((key) => [key, text(value?.[key], 200)]));
  if (a.address1 && !a.country) a.country = 'US';
  return a;
}
export function pickupAddressIssues(address) {
  const a = address || {};
  return a.address1 && a.city && a.province && a.zip ? [] : ['Enter the pickup address: the supplier’s dock where the customer’s carrier collects it.'];
}
export function pickupAddressLines(address) {
  const a = address || {};
  return [a.address1, a.address2, [a.city, [a.province, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), a.country && a.country !== 'US' ? a.country : ''].filter(Boolean);
}
// Pickup details the rep entered on the order (address, hours, dock, contacts, trailer), carried onto the supplier PO.
function orderPickupDetails(order) {
  const p = isCustomerPickupOrder(order) ? order?.shipping_selection?.pickup : null;
  return p ? normalizePickupDetails(p) : null;
}
function orderPickupAddress(order) {
  const p = orderPickupDetails(order);
  return p?.address1 ? p : null;
}
function pickupDock({input, existing, vendor, order, useOrderPickup = true}) {
  const vendorId = vendor?.id || null;
  const sameVendor = Boolean(existing) && existing.vendor_id === vendorId;
  const useOrder = useOrderPickup && (!existing || (sameVendor && existing.pickup_details_vendor_id === vendorId));
  const site = useOrder ? orderPickupSite(order) : null;
  return {
    pickup_address: normalizePickupAddress(input.pickup_address || (sameVendor ? existing.pickup_address : null) || (useOrder ? orderPickupAddress(order) : null) || vendor?.pickup_address || vendor?.address),
    pickup_hours: text(input.pickup_hours ?? (sameVendor ? existing.pickup_hours : null) ?? (useOrder ? orderPickupHours(order) : ''), 300),
    pickup_site: site,
    pickup_details_vendor_id: site || (useOrder && orderPickupAddress(order)) ? vendorId : null,
  };
}
function orderPickupHours(order) {
  const p = orderPickupDetails(order);
  return p?.hours ? [p.hours, timeZoneLabel(p.time_zone)].filter(Boolean).join(' · ') : '';
}
const SITE_KEYS = ['time_zone', 'site_first_name', 'site_last_name', 'site_phone', 'site_email', 'loading_dock', 'appointment_required', 'liftgate', 'trailer_type', 'instructions'];
export function orderPickupSite(order) {
  const p = orderPickupDetails(order);
  if (!p || !SITE_KEYS.some((key) => p[key])) return null;
  return Object.fromEntries(SITE_KEYS.map((key) => [key, p[key] || '']));
}
// The on-site contact's email usually carries the supplier's domain, so the customer never gets it.
function siteView(site = {}, {includeEmail = false} = {}) {
  const view = Object.fromEntries(SITE_KEYS.map((key) => [key, site[key] || '']));
  view.time_zone_label = timeZoneLabel(view.time_zone);
  view.site_contact_name = [view.site_first_name, view.site_last_name].filter(Boolean).join(' ');
  if (!includeEmail) delete view.site_email;
  return view;
}
const yesNoLabel = (value) => (value === 'yes' ? 'Yes' : value === 'no' ? 'No' : '');
export function pickupSiteLines(site, {includeEmail = false} = {}) {
  if (!site) return [];
  const v = siteView(site, {includeEmail});
  return [
    ...(v.site_contact_name || v.site_phone || v.site_email ? [`On-site contact: ${[v.site_contact_name, v.site_phone, includeEmail ? v.site_email : ''].filter(Boolean).join(', ')}`] : []),
    ...(v.loading_dock ? [`Loading dock: ${yesNoLabel(v.loading_dock)}`] : []),
    ...(v.appointment_required ? [`Appointment / call ahead required: ${yesNoLabel(v.appointment_required)}`] : []),
    ...(v.liftgate ? [`Liftgate needed: ${yesNoLabel(v.liftgate)}`] : []),
    ...(v.trailer_type ? [`Equipment: ${v.trailer_type}`] : []),
    ...(v.instructions ? [`Special instructions: ${v.instructions}`] : []),
  ];
}
// Where an individual order stands in the customer-pickup flow; copied onto the order so staff see it there.
export function orderPickupStatus(po = {}, now = new Date()) {
  const shipment = (po.shipments || []).at(-1);
  const s = po.pickup_schedule;
  const state = shipment || po.status === 'shipped' ? 'picked_up' : s ? 'scheduled' : po.customer_pickup_request_status === 'sent' ? 'awaiting_details' : po.status === 'sent' ? 'link_not_sent' : 'po_not_sent';
  return {
    state, purchase_order_id: po.id || null,
    carrier_name: shipment?.carrier_label || s?.carrier_name || null, bol_number: shipment?.tracking_number || s?.bol_number || null,
    pickup_date: s?.pickup_date || null, picked_up_on: shipment ? shipment.ship_date || String(shipment.reported_at || '').slice(0, 10) || null : null,
    link_sent_at: po.customer_pickup_emailed_at || null, supplier_notified_at: po.vendor_pickup_notice_status === 'sent' ? po.vendor_pickup_notice_at || null : null,
    updated_at: iso(now),
  };
}
// The order's contact plus the customer's freight contact entered on the order, who usually books the truck.
export function pickupRequestRecipients({order, organizations = [], notificationRecipients = []} = {}) {
  const freight = orderPickupDetails(order)?.freight_contact_email;
  return [...new Set([...customerNoticeRecipients({order, organizations, notificationRecipients}), ...(freight ? [freight] : [])])];
}
function scheduleView(s = {}) {
  return {carrier_name: s.carrier_name, bol_number: s.bol_number, pickup_date: s.pickup_date, contact_name: s.contact_name || null, contact_phone: s.contact_phone || null, note: s.note || null, scheduled_at: s.scheduled_at || null};
}
function pickupScheduleLines(s) {
  return [
    `Carrier: ${s.carrier_name}`,
    `BOL / PRO number: ${s.bol_number}`,
    `Pickup date: ${s.pickup_date}`,
    ...(s.contact_name || s.contact_phone ? [`Customer contact: ${[s.contact_name, s.contact_phone].filter(Boolean).join(', ')}`] : []),
    ...(s.note ? [`Note: ${s.note}`] : []),
  ];
}
// The supplier confirming a scheduled pickup only gives a name and date; the carrier and BOL come from the customer.
function pickupTrackingInput(po, input = {}) {
  const s = po?.customer_pickup ? po.pickup_schedule : null;
  if (!s) return input;
  const given = Object.fromEntries(Object.entries(input || {}).filter(([, value]) => value !== '' && value != null));
  const fallback = {carrier: 'freight', carrier_name: s.carrier_name, tracking_number: s.bol_number, kind: 'freight', ship_date: s.pickup_date};
  return given.tracking_number ? {...fallback, ...given} : {...given, ...fallback, responder: given.responder, reported_by: given.reported_by, ship_date: given.ship_date || s.pickup_date, note: given.note};
}

export function validatePickupSchedule(input = {}) {
  const carrierName = text(input.carrier_name, 80);
  if (!carrierName) return {ok: false, reason: 'Enter the carrier name.'};
  const bol = text(input.bol_number, 60).toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9]{4,40}$/.test(bol)) return {ok: false, reason: 'Enter the BOL or PRO number (4–40 letters and digits).'};
  const date = text(input.pickup_date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return {ok: false, reason: 'Enter the pickup date.'};
  const contact = text(input.contact_name, 120);
  if (!contact) return {ok: false, reason: 'Enter your name.'};
  return {ok: true, carrier_name: carrierName, bol_number: bol, pickup_date: date, contact_name: contact, contact_phone: text(input.contact_phone, 40), note: text(input.note, 500)};
}

export function planPickupSchedule({po, order, input, source = 'customer', actorId = null, now = new Date()} = {}) {
  if (!isOrderSupplierPo(po) || !po.customer_pickup || isWarehouseShortagePo(po)) return {ok: false, reason: 'Pickup order not found.'};
  if (po.status === 'shipped' || (po.shipments || []).length) return {ok: false, reason: 'This order was already picked up.'};
  if (po.status !== 'sent') return {ok: false, reason: 'This order isn’t ready for pickup yet.'};
  if (!order || ['cancelled', 'canceled', 'refunded'].includes(order.status)) return {ok: false, reason: 'The order was cancelled.'};
  const valid = validatePickupSchedule(input);
  if (!valid.ok) return valid;
  const current = po.pickup_schedule || null;
  if (current && ['carrier_name', 'bol_number', 'pickup_date', 'contact_phone', 'note'].every((key) => (current[key] || '') === (valid[key] || ''))) {
    return {ok: true, duplicate: true, purchase_order: po, schedule: current};
  }
  const at = iso(now);
  const {ok: _ok, ...fields} = valid;
  const schedule = {...fields, source, entered_by_user: actorId, scheduled_at: at};
  return {
    ok: true, duplicate: false, changed: Boolean(current), schedule,
    purchase_order: {...po, pickup_schedule: schedule, pickup_history: [...(po.pickup_history || []), ...(current ? [current] : [])].slice(-10), tracking_reminder_at: null, tracking_escalated_at: null, updated_at: at},
  };
}

export function customerPickupView(po = {}, order = {}) {
  const shipments = po.shipments || [];
  return {
    id: po.id, order_number: po.order_number || order.source_order_number || order.id, customer_po_number: po.customer_po_number || order.po_number || null,
    status: shipments.length || po.status === 'shipped' ? 'picked_up' : po.pickup_schedule ? 'scheduled' : 'awaiting_details',
    pickup_address: po.pickup_address ? normalizePickupAddress(po.pickup_address) : null, pickup_hours: po.pickup_hours || null,
    site: po.pickup_site ? siteView(po.pickup_site) : null,
    deliver_to: po.ship_to ? normalizeAddress(po.ship_to) : null,
    items: (po.line_items || []).map((line) => ({sku: line.sku, name: line.name || line.sku, qty: Number(line.qty || 0)})),
    schedule: po.pickup_schedule ? scheduleView(po.pickup_schedule) : null,
    picked_up: shipments.map((s) => ({carrier_label: s.carrier_label, tracking_number: s.tracking_number, ship_date: s.ship_date || null})),
  };
}

export function customerPickupRequestEmail({po, order = {}, link, reminder = false}) {
  const number = po.order_number || order.source_order_number || order.id;
  const poRef = po.customer_po_number || order.po_number;
  return {
    subject: reminder ? `Reminder: pickup details needed for Unite Medical order ${number}` : `Schedule your carrier for Unite Medical order ${number}`,
    body: [
      reminder ? `We still need your carrier details for order ${number}${poRef ? ` (your PO ${poRef})` : ''}.` : `Thank you for your order ${number}${poRef ? ` (your PO ${poRef})` : ''}. You’re arranging the freight, so your carrier collects it from:`,
      '',
      ...pickupAddressLines(po.pickup_address),
      ...(po.pickup_hours ? [`Pickup hours: ${po.pickup_hours}`] : []),
      ...pickupSiteLines(po.pickup_site),
      '',
      'Once your pickup is booked, send us the carrier, pickup date and BOL or PRO number here so we can release the order to your driver:',
      link,
      '',
      'You can also reply to this email with those details.',
      '',
      'Unite Medical',
    ].join('\n'),
  };
}

export function vendorPickupScheduledEmail({po, link}) {
  const number = po.qbo?.doc_number || po.doc_number;
  const changed = (po.pickup_history || []).length > 0;
  return {
    subject: `${changed ? 'Updated' : 'Scheduled'} customer pickup for Unite Medical PO ${number}`,
    body: [
      `The customer has ${changed ? 'updated' : 'booked'} the pickup for purchase order ${number}:`,
      '',
      ...pickupScheduleLines(po.pickup_schedule),
      '',
      'Release the goods only to this carrier with this BOL or PRO number. Pack them with only the Unite Medical packing slip; no invoice, pricing, or company paperwork.',
      '',
      'After the pickup, confirm it here:',
      link,
      '',
      'Thank you,',
      'Unite Medical Purchasing',
    ].join('\n'),
  };
}

// The customer is reminded 1 business day after the request; ops gets a task after 2.
export function pickupRequestFollowUp(po, now = new Date()) {
  if (!po?.customer_pickup || po.status !== 'sent' || po.pickup_schedule || (po.shipments || []).length || !po.customer_pickup_requested_at) return {action: 'none'};
  const nowMs = new Date(now).getTime();
  if (!po.customer_pickup_reminder_at && addBusinessDays(po.customer_pickup_requested_at, 1).getTime() <= nowMs) return {action: 'remind'};
  if (po.customer_pickup_reminder_at && !po.customer_pickup_escalated_at && addBusinessDays(po.customer_pickup_requested_at, 2).getTime() <= nowMs) return {action: 'escalate'};
  return {action: 'none'};
}
