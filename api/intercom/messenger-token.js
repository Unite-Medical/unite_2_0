import { neon } from '@neondatabase/serverless';
import { sessionFromRequest } from '../_lib/auth.js';
import { allowedAppOrigins, liveEnvironment } from '../_lib/appOrigin.js';
import { finCustomerContext } from '../_lib/fin.js';
import { intercomUserJwt } from '../_lib/intercomIdentity.js';
import { sendJson } from '../_lib/http.js';

export function createMessengerTokenHandler({
  createSql = () => neon(process.env.DATABASE_URL),
  getSession = sessionFromRequest,
  env = process.env,
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, private');
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    const secret = env.INTERCOM_MESSENGER_SECRET;
    if (!liveEnvironment(env) || !secret) return sendJson(res, 404, { error: 'not_enabled' });
    if (!allowedAppOrigins(env).has(req.headers?.origin)) return sendJson(res, 403, { error: 'forbidden' });
    try {
      const session = getSession(req);
      if (!session || !['customer', 'distributor'].includes(session.role)) return sendJson(res, 401, { error: 'customer_sign_in_required' });
      const context = await finCustomerContext(createSql(), session);
      if (!context) return sendJson(res, 403, { error: 'account_not_authorized' });
      const token = intercomUserJwt({ session, ...context }, { secret });
      return sendJson(res, 200, { token, expires_in: 3600 });
    } catch {
      return sendJson(res, 503, { error: 'customer_verification_unavailable' });
    }
  };
}

export default createMessengerTokenHandler();
