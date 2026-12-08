import {ordinaryParcelCharge} from './launchPolicy.js';

// Staff order entry: quote Unite's own ShipStation carrier accounts (UPS by default) from the boxes
// the order's items actually ship in. Staff see our carrier cost and the marked-up customer charge.
export const STAFF_MARKUP_PCT = 20;
export const STAFF_HANDLING = 15;
const LARGE_PACKAGES = 20, LARGE_WEIGHT_LB = 150;
export class ShippingInputError extends Error {}

const num = v => Number(v);
const positive = v => Number.isFinite(num(v)) && num(v) > 0;
const round2 = v => Math.round(v * 100) / 100;
export const validPackage = p => p && p.approved !== false && Number.isInteger(num(p.quantity)) && num(p.quantity) >= 1 && ['weight_lb', 'length_in', 'width_in', 'height_in'].every(k => positive(p[k]));

export function normalizePackages(input) {
  if (!Array.isArray(input) || !input.length || input.length > 5) throw new ShippingInputError('Enter one to five box sizes.');
  const packages = input.map(p => ({quantity: num(p?.quantity), weight_lb: round2(num(p?.weight_lb)), length_in: round2(num(p?.length_in)), width_in: round2(num(p?.width_in)), height_in: round2(num(p?.height_in)), approved: true}));
  if (!packages.every(validPackage)) throw new ShippingInputError('Every box needs whole units in the box, and a weight, length, width and height above zero.');
  if (packages.some(p => p.weight_lb > 150 || Math.max(p.length_in, p.width_in, p.height_in) > 108)) throw new ShippingInputError('That box is over the UPS parcel limit (150 lb or 108 in). Ship it as freight with a custom charge.');
  if (new Set(packages.map(p => p.quantity)).size !== packages.length) throw new ShippingInputError('Each box size needs a different number of units.');
  return packages.sort((a, b) => b.quantity - a.quantity);
}

// Full boxes of the largest pack first; any remainder goes in one more box of that size, weighted by unit.
export function packOrder(lines, products) {
  const packages = [], missing = [];
  for (const line of lines) {
    const qty = num(line.quantity);
    if (!Number.isInteger(qty) || qty < 1) continue;
    const product = products.find(p => p.id === line.product_id);
    const packs = (product?.shipping_packages || []).filter(validPackage).sort((a, b) => b.quantity - a.quantity);
    if (!packs.length) { if (!missing.some(m => m.product_id === line.product_id)) missing.push({product_id: line.product_id, sku: product?.sku || '', name: product?.name || 'Unknown product', variant: product?.variant || ''}); continue; }
    const big = packs[0], full = Math.floor(qty / big.quantity), rest = qty - full * big.quantity;
    const box = (p, weight, count) => ({weight_lb: round2(weight), length_in: num(p.length_in), width_in: num(p.width_in), height_in: num(p.height_in), count});
    if (full) packages.push(box(big, num(big.weight_lb), full));
    if (rest) { const exact = packs.find(p => p.quantity === rest); packages.push(exact ? box(exact, num(exact.weight_lb), 1) : box(big, Math.max(1, num(big.weight_lb) / big.quantity * rest), 1)); }
  }
  const merged = [];
  for (const p of packages) { const same = merged.find(m => ['weight_lb', 'length_in', 'width_in', 'height_in'].every(k => m[k] === p[k])); if (same) same.count += p.count; else merged.push({...p}); }
  return {packages: merged, missing, package_count: merged.reduce((n, p) => n + p.count, 0), total_weight_lb: round2(merged.reduce((n, p) => n + p.weight_lb * p.count, 0))};
}

const authHeader = env => 'Basic ' + Buffer.from(env.SHIPSTATION_API_KEY + ':' + env.SHIPSTATION_API_SECRET).toString('base64');

export async function quoteStaffRates({lines, products, address, env = process.env, fetchImpl = fetch, now = new Date()}) {
  const packed = packOrder(lines || [], products);
  if (packed.missing.length) return {ok: false, reason: 'packaging_required', missing: packed.missing};
  if (!packed.packages.length) throw new ShippingInputError('Add items to the order first.');
  if (!address?.zip || !address?.province) throw new ShippingInputError('Add the ship-to address first.');
  if (!env.SHIPSTATION_API_KEY || !env.SHIPSTATION_API_SECRET || !env.UNITE_SHIP_FROM_ZIP) throw new ShippingInputError('ShipStation is not connected.');
  const carriers = String(env.UNITE_STAFF_RATE_CARRIERS || 'ups').split(',').map(c => c.trim()).filter(Boolean);
  const headers = {Authorization: authHeader(env), 'Content-Type': 'application/json'};
  const ratesFor = async (carrier, p) => {
    const r = await fetchImpl('https://ssapi.shipstation.com/shipments/getrates', {method: 'POST', headers, signal: AbortSignal.timeout(20000), body: JSON.stringify({carrierCode: carrier, fromPostalCode: env.UNITE_SHIP_FROM_ZIP, toState: address.province, toCountry: address.country || 'US', toPostalCode: address.zip, toCity: address.city, weight: {value: p.weight_lb, units: 'pounds'}, dimensions: {length: p.length_in, width: p.width_in, height: p.height_in, units: 'inches'}, confirmation: 'none', residential: false})});
    if (!r.ok) throw new Error('ShipStation HTTP ' + r.status);
    const rates = await r.json();
    if (!Array.isArray(rates)) throw new Error('ShipStation returned no rates');
    return rates.filter(x => x.serviceCode && Number.isFinite(num(x.shipmentCost)));
  };
  const options = [], failures = [];
  for (const carrier of carriers) {
    try {
      const perPackage = await Promise.all(packed.packages.map(p => ratesFor(carrier, p)));
      for (const first of perPackage[0]) {
        const hits = perPackage.map(rates => rates.find(x => x.serviceCode === first.serviceCode));
        if (hits.some(h => !h)) continue;
        const cost = round2(hits.reduce((n, h, i) => n + (num(h.shipmentCost) + num(h.otherCost || 0)) * packed.packages[i].count, 0));
        const charge = ordinaryParcelCharge(cost, {arrangement: {markup_pct: STAFF_MARKUP_PCT, handling_flat: STAFF_HANDLING}});
        if (charge.ok) options.push({id: carrier + ':' + first.serviceCode, carrier, service: first.serviceCode, label: first.serviceName || first.serviceCode, carrier_cost: cost, charge: charge.final_amount, markup_pct: STAFF_MARKUP_PCT, handling: STAFF_HANDLING});
      }
    } catch (e) { failures.push(carrier + ': ' + String(e?.message || e).slice(0, 80)); }
  }
  if (!options.length) throw new ShippingInputError('No UPS rates came back for this address' + (failures.length ? ' (' + failures.join('; ') + ')' : '') + '. Check the ship-to address, or enter a manual rate.');
  options.sort((a, b) => a.carrier_cost - b.carrier_cost);
  return {ok: true, options, packages: packed.packages, package_count: packed.package_count, total_weight_lb: packed.total_weight_lb, large: packed.package_count > LARGE_PACKAGES || packed.total_weight_lb > LARGE_WEIGHT_LB, quoted_at: now.toISOString()};
}

// Read-only: the weights and sizes saved on ShipStation's own product list.
export async function shipstationProducts({env = process.env, fetchImpl = fetch} = {}) {
  if (!env.SHIPSTATION_API_KEY || !env.SHIPSTATION_API_SECRET) throw new ShippingInputError('ShipStation is not connected.');
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const r = await fetchImpl('https://ssapi.shipstation.com/products?pageSize=500&page=' + page, {headers: {Authorization: authHeader(env)}, signal: AbortSignal.timeout(20000)});
    if (!r.ok) throw new Error('ShipStation HTTP ' + r.status);
    const data = await r.json();
    all.push(...(data.products || []));
    if (page >= (data.pages || 1)) break;
  }
  const rows = all.map(p => ({sku: p.sku, name: p.name, weight_oz: p.weightOz ?? null, length_in: p.length ?? null, width_in: p.width ?? null, height_in: p.height ?? null, active: p.active !== false}));
  return {total: rows.length, with_weight: rows.filter(p => positive(p.weight_oz)).length, with_dimensions: rows.filter(p => [p.length_in, p.width_in, p.height_in].every(positive)).length, products: rows.filter(p => positive(p.weight_oz) || [p.length_in, p.width_in, p.height_in].some(positive))};
}
