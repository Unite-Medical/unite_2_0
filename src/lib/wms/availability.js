/**
 * UniteWMS — availability reads (PRD-25 §4.2).
 *
 * Read helpers off the `inventory` projection and the `lots`/`stock_movements`
 * ledger. These are the ONLY supported way the rest of the app should ask
 * "how much do we have?" — never sum `inventory.on_hand` ad hoc.
 *
 *   available = on_hand - reserved          (available-to-promise)
 *
 * Pure functions (no React) so they run in the browser, in Node verifiers,
 * and in serverless routes. Callers that need reactivity subscribe to the
 * `inventory` table (e.g. db.useTable('inventory')) and call these in a memo.
 */

import { db } from '../db.js';
import { isLotSellable } from './lots.js';
import { casePackForSku, hasUnreconciledCaseStock, hasVerifiedPackLot, isUniteStock, stockUnitForSku } from './stockUnits.js';

function num(v) { return Number(v) || 0; }

/** All inventory rows for a sku, optionally narrowed to one warehouse. */
function rows(sku, warehouse_id) {
  const where = { sku };
  if (warehouse_id) where.warehouse_id = warehouse_id;
  return db.list('inventory', { where })
    .filter(isUniteStock);
}

function caseQuantity(sku, warehouseId, read) {
  const unit = stockUnitForSku(sku);
  const pools = rows(unit.sku, warehouseId);
  const warehouses = new Set(pools.map(row => row.warehouse_id).filter(Boolean));
  return [...warehouses].reduce((sum, id) => sum
    + Math.floor(Math.max(0, read(unit.sku, id)) / unit.unitsPerSaleUnit), 0);
}

/** On-hand units for a sku (summed across warehouses unless one is given). */
export function onHand(sku, warehouse_id = null) {
  if (stockUnitForSku(sku).unitsPerSaleUnit > 1) return caseQuantity(sku, warehouse_id, onHand);
  return rows(sku, warehouse_id).reduce((a, r) => a + num(r.on_hand), 0);
}

/** Reserved (allocated) units for a sku. */
export function reserved(sku, warehouse_id = null) {
  if (stockUnitForSku(sku).unitsPerSaleUnit > 1) {
    return onHand(sku, warehouse_id) - caseQuantity(sku, warehouse_id,
      (packSku, id) => onHand(packSku, id) - reserved(packSku, id));
  }
  return rows(sku, warehouse_id).reduce((a, r) => a + num(r.reserved), 0);
}

/** Available-to-promise = on_hand − reserved. */
export function availableToPromise(sku, warehouse_id = null) {
  const pack = casePackForSku(sku);
  if (pack && hasUnreconciledCaseStock(sku, db.list('inventory'), db.list('lots'))) return 0;
  if (stockUnitForSku(sku).unitsPerSaleUnit > 1) return caseQuantity(sku, warehouse_id, availableToPromise);
  if (pack && !warehouse_id) {
    const warehouses = new Set(rows(sku).map(row => row.warehouse_id));
    return [...warehouses].reduce((total, id) => total + availableToPromise(sku, id), 0);
  }
  const base = onHand(sku, warehouse_id) - reserved(sku, warehouse_id);
  const trackedLots = db.list('lots', { where: { product_sku: sku } })
    .filter((lot) => !warehouse_id || lot.warehouse_id === warehouse_id)
    .filter((lot) => (lot.inventory_owner_type || lot.owner_type || 'unite') === 'unite'
      && !(lot.inventory_owner_org_id || lot.owner_org_id));
  const held = trackedLots.filter((lot) => !isLotSellable(lot))
    .reduce((sum, lot) => sum + num(lot.qty_remaining), 0);
  if (pack) {
    const eligible = trackedLots.filter(lot => isLotSellable(lot) && hasVerifiedPackLot(lot))
      .reduce((sum, lot) => sum + Math.max(0, num(lot.qty_remaining)), 0);
    return Math.max(0, Math.min(base - held, eligible - reserved(sku, warehouse_id)));
  }
  if (!trackedLots.length) return base;
  return Math.max(0, base - held);
}

/** Lots holding a sku (qty_remaining > 0), FEFO-ordered (earliest expiry first). */
export function byLot(sku, warehouse_id = null) {
  const where = { product_sku: sku };
  if (warehouse_id) where.warehouse_id = warehouse_id;
  return db.list('lots', { where })
    .filter((lot) => (lot.inventory_owner_type || lot.owner_type || 'unite') === 'unite'
      && !(lot.inventory_owner_org_id || lot.owner_org_id))
    .filter((l) => num(l.qty_remaining) > 0)
    .filter((l) => isLotSellable(l))
    .sort((a, b) => {
      const ax = a.expiration_date || '9999-12-31';
      const bx = b.expiration_date || '9999-12-31';
      return ax < bx ? -1 : ax > bx ? 1 : 0;
    });
}

/** Raw movement history for a sku (most recent first), optionally per-warehouse. */
export function movements(sku, warehouse_id = null) {
  const all = db.list('stock_movements', { orderBy: 'occurred_at', dir: 'desc' });
  return all.filter((m) => (m.sku || m.product_sku) === sku
    && (!warehouse_id || m.warehouse_id === warehouse_id)
    && (m.inventory_owner_type || m.owner_type || 'unite') === 'unite'
    && !(m.inventory_owner_org_id || m.owner_org_id));
}

/** Sum of movement deltas for a sku — the ledger's own answer for on-hand. */
export function ledgerOnHand(sku, warehouse_id = null) {
  return movements(sku, warehouse_id).reduce((a, m) => a + num(m.qty_delta), 0);
}

/**
 * Map of sku -> { on_hand, reserved, available } summed across warehouses.
 * Used by the inventory dashboard so its totals come through this module.
 */
export function stockBySku() {
  const m = new Map();
  for (const r of db.list('inventory').filter((row) => (row.inventory_owner_type || row.owner_type || 'unite') === 'unite'
    && !(row.inventory_owner_org_id || row.owner_org_id))) {
    const cur = m.get(r.sku) || { on_hand: 0, reserved: 0, available: 0 };
    cur.on_hand += num(r.on_hand);
    cur.reserved += num(r.reserved);
    cur.available = cur.on_hand - cur.reserved;
    m.set(r.sku, cur);
  }
  for (const sku of [...m.keys()]) {
    const pack = casePackForSku(sku);
    if (!pack) continue;
    for (const displaySku of [pack.packSku, pack.caseSku]) {
      m.set(displaySku, { on_hand: onHand(displaySku), reserved: reserved(displaySku), available: availableToPromise(displaySku) });
    }
  }
  return m;
}

/** Portfolio-level rollup for the /admin/inventory header cards. */
export function summary() {
  const inv = db.list('inventory').filter((row) => (row.inventory_owner_type || row.owner_type || 'unite') === 'unite'
    && !(row.inventory_owner_org_id || row.owner_org_id));
  const totalOnHand = inv.reduce((a, r) => a + num(r.on_hand), 0);
  const totalReserved = inv.reduce((a, r) => a + num(r.reserved), 0);
  const low = inv.filter((r) => num(r.on_hand) <= num(r.reorder_at)).length;
  const out = inv.filter((r) => num(r.on_hand) === 0).length;
  return {
    total_on_hand: totalOnHand,
    total_reserved: totalReserved,
    total_available: totalOnHand - totalReserved,
    low,
    out,
  };
}

export const availability = {
  onHand,
  reserved,
  availableToPromise,
  byLot,
  movements,
  ledgerOnHand,
  stockBySku,
  summary,
};
