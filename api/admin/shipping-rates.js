import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../_lib/auth.js';
import {readRawBody, sendJson} from '../_lib/http.js';
import {ORDER_ENTRY_ROLES} from '../../src/lib/operationalAccess.js';
import {carrierQuoteKey} from '../../src/lib/salesOrderShipping.js';
import {audit} from '../_lib/dropShipStore.js';
import {ShippingInputError, normalizePackages, quoteStaffRates, shipstationProducts} from '../_lib/staffShippingRates.js';

export function createShippingRatesHandler({getSql = () => process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null, authorize = authorizeLiveRequest, env = process.env, fetchImpl = fetch, now = () => new Date()} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, {error: 'Method not allowed.'});
    const sql = getSql();
    if (!sql) return sendJson(res, 503, {error: 'Workspace unavailable.'});
    try {
      const live = await authorize(req, sql, {roles: ORDER_ENTRY_ROLES});
      if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, {error: 'Sign in with an order-entry role.'});
      if (req.method === 'GET') {
        if (live.session.role !== 'admin') return sendJson(res, 403, {error: 'Admins only.'});
        return sendJson(res, 200, await shipstationProducts({env, fetchImpl}));
      }
      const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
      if (body.action === 'quote') {
        const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 150).map(l => ({product_id: String(l?.product_id || ''), quantity: Number(l?.quantity)}));
        const ids = [...new Set(lines.map(l => l.product_id).filter(Boolean))];
        const products = ids.length ? (await sql`SELECT data FROM um_rows WHERE tbl='commerce_products' AND deleted=false AND id = ANY(${ids})`).map(r => r.data) : [];
        const key = carrierQuoteKey({lines, shipping_address: body.shipping_address});
        const result = await quoteStaffRates({lines, products, address: body.shipping_address, env, fetchImpl, now: now()});
        return sendJson(res, 200, {...result, key});
      }
      if (body.action === 'save_packaging') {
        const packages = normalizePackages(body.packages);
        const id = String(body.product_id || '');
        const product = (await sql`SELECT data FROM um_rows WHERE tbl='commerce_products' AND id=${id} AND deleted=false`)[0]?.data;
        if (!product || product.status !== 'active') throw new ShippingInputError('Choose an active catalog product.');
        const at = now().toISOString(), by = live.session.email || live.session.id || 'staff';
        await sql`UPDATE um_rows SET data=data||${JSON.stringify({shipping_packages: packages, shipping_packages_updated_at: at, shipping_packages_updated_by: by})}::jsonb, updated_at=now() WHERE tbl='commerce_products' AND id=${id} AND deleted=false`;
        await audit(sql, 'product_packaging_saved', {refId: id, actorId: by, at, payload: {sku: product.sku, before: product.shipping_packages || [], after: packages}});
        return sendJson(res, 200, {ok: true, packages});
      }
      return sendJson(res, 400, {error: 'Unknown action.'});
    } catch (error) {
      if (error instanceof ShippingInputError || error instanceof SyntaxError) return sendJson(res, 400, {error: error instanceof SyntaxError ? 'Invalid request.' : error.message});
      console.error('shipping_rates_failed', String(error?.message || error).slice(0, 160));
      return sendJson(res, 502, {error: 'Shipping rates are unavailable right now. Enter a manual rate.'});
    }
  };
}

export default createShippingRatesHandler();
