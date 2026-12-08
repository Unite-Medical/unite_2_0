import crypto from 'node:crypto';
import {atomicTransition} from './atomicTransition.js';
import {planPaidOrderRelease} from './orderLifecycle.js';
import {SHORTAGE_SHIPMENT_ID, shortageShipment} from './dropShip.js';

const CLOSED = ['cancelled', 'canceled', 'refunded', 'shipped', 'delivered', 'closed'];

// Once every supplier PO for an order's warehouse-bound shipment is received, that stock is held for the order
// so no other order can take it before Ashley releases the shipment. Payment is still checked at release.
export function planSupplierStockHold({order, items = [], pos = [], inventory = [], lots = [], ownerLots = [], reservations = [], now = new Date()} = {}) {
  const shipment = shortageShipment(order);
  if (!shipment || shipment.supply?.destination !== 'warehouse') return {ok: false, reason: 'no_warehouse_supplier_shipment'};
  if (CLOSED.includes(order.status)) return {ok: false, reason: 'order_closed'};
  if (shipment.status !== 'planned' || shipment.stock_held) return {ok: false, reason: 'already_held'};
  const active = pos.filter((p) => p.order_id === order.id && p.shipment_id === SHORTAGE_SHIPMENT_ID && p.status !== 'cancelled');
  if (!active.length || active.some((p) => p.status !== 'received')) return {ok: false, reason: 'waiting_on_supplier_stock'};
  if (reservations.some((r) => r.order_id === order.id && r.shipment_plan_id === shipment.id && ['held', 'committed'].includes(r.status))) return {ok: false, reason: 'already_held'};
  const selected = [];
  for (const allocation of shipment.items) {
    const matching = items.filter((i) => i.sku === allocation.sku);
    if (matching.length !== 1) return {ok: false, reason: 'ambiguous_split_line'};
    selected.push({...matching[0], id: `${matching[0].id}:${shipment.id}:hold`, qty: allocation.qty, fulfillment_qty: allocation.qty});
  }
  const plan = planPaidOrderRelease({order: {...order, payment_status: 'paid', shipment_plan: []}, items: selected, inventory, lots, ownerLots, reservations: [], now});
  if (!plan.ok) return plan;
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  const next = structuredClone(order);
  next.shipment_plan.find((s) => s.id === shipment.id).stock_held = {at, po_ids: active.map((p) => p.id)};
  next.shipping_plan_revision = Number(order.shipping_plan_revision || 0) + 1;
  next.updated_at = at;
  return {
    ok: true, order: next, inventory: plan.inventory, owner_lots: plan.owner_lots, lots: plan.lots,
    reservations: plan.reservations.map((r) => ({...r, shipment_plan_id: shipment.id, order_item_id: items.find((i) => i.sku === r.sku)?.id, hold_reason: 'supplier_stock_received'})),
  };
}

async function loadHoldContext(sql, orderId) {
  const all = (table) => sql`SELECT data FROM um_rows WHERE tbl=${table} AND deleted=false`.then((r) => r.map((row) => row.data));
  const forOrder = (table) => sql`SELECT data FROM um_rows WHERE tbl=${table} AND deleted=false AND data->>'order_id'=${orderId}`.then((r) => r.map((row) => row.data));
  const [orders, items, pos, inventory, lots, ownerLots, reservations] = await Promise.all([
    sql`SELECT data FROM um_rows WHERE tbl='orders' AND id=${orderId} AND deleted=false`.then((r) => r.map((row) => row.data)),
    forOrder('order_items'), forOrder('purchase_orders'), all('inventory'), all('lots'), all('inventory_lots'), forOrder('reservations'),
  ]);
  return {order: orders[0] || null, items, pos, inventory, lots, ownerLots, reservations};
}

// Read-only: why received supplier stock has not been held for the order (null once held or not applicable).
export async function supplierStockHoldBlocker(sql, orderId, {now = new Date()} = {}) {
  const ctx = await loadHoldContext(sql, orderId);
  if (!ctx.order) return {reason: 'order_not_found'};
  const plan = planSupplierStockHold({...ctx, now});
  return plan.ok ? null : {reason: plan.reason, sku: plan.sku || null, shortfall: plan.shortfall ?? null};
}

export async function holdReceivedSupplierStock(sql, orderId, {now = new Date()} = {}) {
  const {order, items, pos, inventory, lots, ownerLots, reservations} = await loadHoldContext(sql, orderId);
  if (!order) return {ok: false, reason: 'order_not_found'};
  const plan = planSupplierStockHold({order, items, pos, inventory, lots, ownerLots, reservations, now});
  if (!plan.ok) return plan;
  const tables = {inventory, lots, inventory_lots: ownerLots, reservations};
  const checks = [{table: 'orders', id: order.id, before: order}];
  const writes = [{table: 'orders', id: order.id, before: order, data: plan.order}];
  for (const [key, table] of [['inventory', 'inventory'], ['owner_lots', 'inventory_lots'], ['lots', 'lots'], ['reservations', 'reservations']]) {
    for (const next of plan[key] || []) {
      const before = tables[table].find((r) => r.id === next.id) || null;
      if (JSON.stringify(before) === JSON.stringify(next)) continue;
      if (before) checks.push({table, id: before.id, before});
      writes.push({table, id: next.id, before, data: next});
    }
  }
  const skus = new Set(items.map((i) => i.inventory_sku || i.sku));
  for (const [table, list] of [['lots', lots], ['inventory_lots', ownerLots]]) {
    for (const lot of list.filter((l) => skus.has(l.product_sku))) if (!checks.some((c) => c.table === table && c.id === lot.id)) checks.push({table, id: lot.id, before: lot});
  }
  writes.push({table: 'audit_log', id: `audit_${crypto.randomUUID()}`, before: null, data: {kind: 'shipment.supplier_stock_held', order_id: order.id, ref_id: order.id, actor_id: 'warehouse_receiving', payload: {shipment_id: SHORTAGE_SHIPMENT_ID, reservation_ids: plan.reservations.map((r) => r.id)}, created_at: plan.order.updated_at}});
  const saved = await atomicTransition(sql, {checks, writes});
  return saved.ok ? {ok: true, order: plan.order, reservations: plan.reservations} : saved;
}
