import { neon } from '@neondatabase/serverless';
import { sessionFromRequest } from '../_lib/auth.js';
import { loadCommerceContext } from '../_lib/commerce.js';
import { readRawBody, sendJson } from '../_lib/http.js';

const ALLOWED_ORIGINS = new Set([
  'https://staging.unitemedical.net',
  'https://unitemedical.net',
]);

async function stripeRequest(fetchImpl, stripeKey, path, { method = 'GET', body, idempotencyKey } = {}) {
  const response = await fetchImpl(`https://api.stripe.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${stripeKey}`,
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(body ? { body: new URLSearchParams(body).toString() } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('stripe_request_failed');
    error.code = 'stripe_request_failed';
    throw error;
  }
  return payload;
}

function paymentMethodId(method) {
  return typeof method === 'string' ? method : method?.id || '';
}

function accountOriginAllowed(req) {
  const origin = req.headers?.origin || '';
  if (origin && !ALLOWED_ORIGINS.has(origin)) return false;
  return req.method !== 'POST' || ALLOWED_ORIGINS.has(origin);
}

export function createPaymentMethodsHandler({
  sqlFactory = neon,
  getSession = sessionFromRequest,
  loadContext = loadCommerceContext,
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
    if (!accountOriginAllowed(req)) return sendJson(res, 403, { error: 'forbidden' });

    const session = getSession(req);
    if (!session || !['customer', 'distributor'].includes(session.role)) {
      return sendJson(res, 401, { error: 'customer_sign_in_required' });
    }
    if (!env.DATABASE_URL) return sendJson(res, 503, { error: 'not_configured' });

    try {
      const sql = sqlFactory(env.DATABASE_URL);
      const context = await loadContext(sql, session);
      if (!context?.ok) {
        const status = context?.reason === 'authentication_required' ? 401 : 403;
        return sendJson(res, status, { error: context?.reason || 'account_not_authorized' });
      }
      const organization = context.organization;
      const organizationId = String(organization?.id || '');
      if (!organizationId || organizationId !== String(session.org_id || '')) {
        return sendJson(res, 403, { error: 'organization_mismatch' });
      }

      const stripeKey = env.STRIPE_SECRET_KEY;
      if (!stripeKey) return sendJson(res, 503, { error: 'stripe_not_configured' });

      if (req.method === 'GET') {
        const search = new URLSearchParams({ query: `metadata['organization_id']:'${organizationId}'` });
        const customers = await stripeRequest(fetchImpl, stripeKey, `/customers/search?${search}`);
        const customer = (customers.data || []).find((row) => row.metadata?.organization_id === organizationId);
        if (!customer) return sendJson(res, 200, { cards: [] });

        const methodsQuery = new URLSearchParams({ customer: customer.id, type: 'card' });
        const methods = await stripeRequest(fetchImpl, stripeKey, `/payment_methods?${methodsQuery}`);
        const defaultId = paymentMethodId(customer.invoice_settings?.default_payment_method);
        const cards = (methods.data || []).filter((method) => method?.id && method.card).map((method) => ({
          id: String(method.id),
          brand: String(method.card.brand || ''),
          last4: String(method.card.last4 || ''),
          exp_month: Number(method.card.exp_month) || null,
          exp_year: Number(method.card.exp_year) || null,
          is_default: String(method.id) === String(defaultId),
        }));
        return sendJson(res, 200, { cards });
      }

      let body;
      try {
        body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: 'invalid_request' });
      }
      if (!body || Array.isArray(body) || body.action !== 'portal' || Object.keys(body).some((key) => key !== 'action')) {
        return sendJson(res, 400, { error: 'invalid_action' });
      }

      const search = new URLSearchParams({ query: `metadata['organization_id']:'${organizationId}'` });
      const customers = await stripeRequest(fetchImpl, stripeKey, `/customers/search?${search}`);
      let customer = (customers.data || []).find((row) => row.metadata?.organization_id === organizationId);
      if (!customer) {
        const customerData = {
          name: String(organization.name || organizationId),
          'metadata[organization_id]': organizationId,
        };
        const email = String(organization.contact_email || context.profile?.email || session.email || '').trim();
        if (email) customerData.email = email;
        customer = await stripeRequest(fetchImpl, stripeKey, '/customers', {
          method: 'POST',
          body: customerData,
          idempotencyKey: `organization:${organizationId}:customer`,
        });
      }
      if (!customer?.id) return sendJson(res, 502, { error: 'stripe_unavailable' });

      const portal = await stripeRequest(fetchImpl, stripeKey, '/billing_portal/sessions', {
        method: 'POST',
        body: {
          customer: customer.id,
          return_url: `${req.headers.origin}/account/settings#payment`,
        },
      });
      if (!portal.url) return sendJson(res, 502, { error: 'stripe_unavailable' });
      return sendJson(res, 200, { url: portal.url });
    } catch {
      return sendJson(res, 502, { error: 'stripe_unavailable' });
    }
  };
}

export default createPaymentMethodsHandler();
