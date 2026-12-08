import {planPaidOrderRelease} from './orderLifecycle.js';
import {isJacobe} from './launchPolicy.js';
import {DROP_SHIP_MODE, SHORTAGE_DESTINATIONS, SHORTAGE_SHIPMENT_ID} from './dropShip.js';

// How much of each ordered SKU the warehouse can reserve right now, using the same rules as release.
export function planOrderStock({items = [], inventory = [], lots = [], ownerLots = [], now = new Date()} = {}) {
  const bySku = new Map();
  for (const item of items) {
    const sku = item.sku || item.inventory_sku;
    const qty = Number(item.qty ?? item.quantity) || 0;
    const row = bySku.get(sku) || {sku, name: item.name || item.title || sku, ordered: 0, item};
    row.ordered += qty;
    bySku.set(sku, row);
  }
  // Lines are checked in order against the stock the earlier lines already took, so a case SKU and its
  // pack SKU never count the same units twice.
  const probe = {id: 'stock-check', customer_id: 'stock-check', status: 'payment_pending', payment_status: 'paid', total: 0};
  const taken = [];
  const lines = [...bySku.values()].map(({sku, name, ordered, item}, index) => {
    const line = {...item, id: `stock-check-${index}`, sku, qty: ordered};
    const result = planPaidOrderRelease({order: probe, items: [...taken, line], inventory, lots, ownerLots, reservations: [], now});
    const available = result.ok ? ordered : result.reason === 'allocation_shortfall' && result.sku === sku ? Math.max(0, ordered - Number(result.shortfall || 0)) : 0;
    if (available > 0) taken.push({...line, qty: available});
    return {sku, name, ordered, available, short: ordered - available, ...(result.ok || result.reason === 'allocation_shortfall' ? {} : {issue: result.reason})};
  });
  return {lines, all_in_stock: lines.length > 0 && lines.every((l) => l.short === 0), any_in_stock: lines.some((l) => l.available > 0)};
}

export async function loadOrderStock(sql, items, {now = new Date()} = {}) {
  const rows = (table) => sql`SELECT data FROM um_rows WHERE tbl=${table} AND deleted=false`.then((r) => r.map((row) => row.data));
  const [inventory, lots, ownerLots] = await Promise.all([rows('inventory'), rows('lots'), rows('inventory_lots')]);
  return planOrderStock({items, inventory, lots, ownerLots, now});
}

// Decides what happens when Jacobe submits: straight to the warehouse, split off the missing stock
// into a supplier PO, or the usual Damon/Ashley approval.
export function planSubmissionFulfillment({draft, stock, actor, choice = null}) {
  if (!isJacobe(actor)) return {mode: 'approval'};
  if (draft.fulfillment_mode === DROP_SHIP_MODE) return {mode: 'drop_ship'};
  if (stock.all_in_stock) return {mode: 'in_stock'};
  if (!choice?.action) return {mode: 'decision_required', stock};
  if (choice.action === 'approval') return {mode: 'approval'};
  if (choice.action !== 'split') throw new Error('Choose how to handle the missing stock.');
  if (stock.lines.some((l) => l.issue)) throw new Error('Some items need a stock review before they can be split. Send the order for approval.');
  if (!SHORTAGE_DESTINATIONS.includes(choice.destination)) throw new Error('Choose where the supplier ships the missing stock.');
  // Nothing in stock: buy all of it from one or more suppliers for the warehouse; it ships from stock once Darren receives it.
  // A supplier shipping everything straight to the customer is a drop-ship order instead.
  if (!stock.any_in_stock && choice.destination !== 'warehouse') throw new Error('Nothing on this order is in stock. To have the supplier ship it straight to the customer, check “Drop-ship from a supplier”.');
  const now = stock.lines.filter((l) => l.available > 0).map((l) => ({sku: l.sku, qty: l.available}));
  const later = stock.lines.filter((l) => l.short > 0).map((l) => ({sku: l.sku, qty: l.short}));
  const supplier = {id: SHORTAGE_SHIPMENT_ID, items: later, phase: 'later', expected_date: null, internal_origin: 'supplier', status: 'planned', charge: {final_amount: 0, waived: true, approval_status: 'approved'}, supply: {destination: choice.destination}};
  return {
    mode: 'split', destination: choice.destination, all_from_supplier: !now.length,
    shipment_plan: now.length
      ? [{id: 'initial', items: now, phase: 'now', expected_date: null, internal_origin: 'warehouse', status: 'planned', charge: {final_amount: 0, waived: true}}, supplier]
      : [supplier],
  };
}
