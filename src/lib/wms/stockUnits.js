// Verified orderable case and retail-pack pairs. A pack is one stock unit.
import { calendarDate } from '../warehouseForm.js';

const casePacks = [{ caseSku: 'UMRA9-E02802-C', packSku: 'UMRA9-E02802', packsPerCase: 144 }];

export function casePackForSku(sku) {
  return casePacks.find(({ caseSku, packSku }) => sku === caseSku || sku === packSku);
}

export function stockUnitForSku(sku) {
  const pack = casePackForSku(sku);
  return pack && pack.caseSku === sku
    ? { sku: pack.packSku, unitsPerSaleUnit: pack.packsPerCase }
    : { sku, unitsPerSaleUnit: 1 };
}

export function isUniteStock(row) {
  return (row.inventory_owner_type || row.owner_type || 'unite') === 'unite'
    && !(row.inventory_owner_org_id || row.owner_org_id);
}

export function hasVerifiedPackLot(lot) {
  return Boolean(String(lot.lot_number || '').trim())
    && !/^(?:n\/?a|not[ _-]?applicable)$/i.test(String(lot.lot_number).trim())
    && calendarDate(lot.expiration_date);
}

export function hasUnreconciledCaseStock(sku, inventory, lots = []) {
  const pack = casePackForSku(sku);
  if (!pack) return false;
  const packWarehouses = new Set();
  for (const row of inventory) {
    if (!isUniteStock(row)) continue;
    if (row.sku === pack.caseSku && (Number(row.on_hand) || Number(row.reserved))) return true;
    if (row.sku !== pack.packSku) continue;
    if (!row.warehouse_id || packWarehouses.has(row.warehouse_id)) return true;
    packWarehouses.add(row.warehouse_id);
  }
  return lots.some(lot => lot.product_sku === pack.caseSku && isUniteStock(lot) && Number(lot.qty_remaining));
}
