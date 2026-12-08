import {neon} from '@neondatabase/serverless';
import {logEvent, readRawBody, safeEqual, sendJson} from '../_lib/http.js';
import {hashCustomerPickupToken} from '../_lib/vendorPoLinks.js';
import {customerPickupView, isOrderSupplierPo, isWarehouseShortagePo} from '../_lib/dropShip.js';
import {getRow, recordPickupSchedule} from '../_lib/dropShipStore.js';

// The customer's secure pickup link: shows the pickup street address (never the supplier) and takes their carrier, date and BOL/PRO.
export function authorizeCustomerPickup(po, token) {
  const given = String(token || '');
  if (!po || !given || !isOrderSupplierPo(po) || !po.customer_pickup || isWarehouseShortagePo(po) || !['sent', 'shipped'].includes(po.status) || !po.customer_pickup_token_hash) return false;
  return safeEqual(po.customer_pickup_token_hash, hashCustomerPickupToken(given, po.id));
}

export function createCustomerPickupHandler({getSql = () => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null), record = recordPickupSchedule} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const sql = getSql();
    if (!sql) return sendJson(res, 503, {error: 'not_configured'});
    let body = {};
    if (req.method === 'POST') {
      try { body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}'); } catch { return sendJson(res, 400, {error: 'invalid_payload'}); }
    }
    const poId = String(req.query?.po_id || body.po_id || '');
    const token = String(req.query?.token || body.token || '');
    if (!poId || !token) return sendJson(res, 404, {error: 'not_found'});
    try {
      const po = await getRow(sql, 'purchase_orders', poId);
      if (!authorizeCustomerPickup(po, token)) return sendJson(res, 404, {error: 'not_found'});
      const order = po.order_id ? await getRow(sql, 'orders', po.order_id) : null;
      if (req.method === 'GET') return sendJson(res, 200, {pickup: customerPickupView(po, order || {})});
      if (req.method !== 'POST' || body.action !== 'schedule') return sendJson(res, 405, {error: 'method_not_allowed'});
      const result = await record(sql, {poId, input: body, source: 'customer'});
      if (!result.ok) return sendJson(res, 400, {error: result.reason});
      logEvent('customer.pickup', 'scheduled', {po_id: poId, duplicate: Boolean(result.duplicate)});
      return sendJson(res, 200, {pickup: customerPickupView(result.purchase_order, order || {}), duplicate: Boolean(result.duplicate)});
    } catch (error) {
      logEvent('customer.pickup', 'error', {po_id: poId, error: error.message});
      return sendJson(res, 500, {error: 'pickup_failed'});
    }
  };
}

export default createCustomerPickupHandler();
