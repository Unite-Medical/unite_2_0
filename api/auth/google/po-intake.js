import crypto from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../../_lib/auth.js';
import {logEvent, safeEqual, sendJson} from '../../_lib/http.js';
import {PO_INTAKE_SCOPE, exchangeCode, gmailClient, mailboxAddress, oauthConfigured, redirectUriFor, storeCredential} from '../../_lib/poIntakeGmail.js';

// Connects the po-intake@ mailbox with a read-only Gmail grant. An administrator starts the flow;
// the callback only accepts the configured mailbox and stores the refresh token sealed in the database.
const COOKIE = 'po_intake_oauth_state';
const back = (res, query) => { res.statusCode = 302; res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/api/auth/google/po-intake; Max-Age=0; SameSite=Lax; Secure`); res.setHeader('Location', '/staff/emailed-pos?' + query); res.end(); };

export function createPoIntakeOAuthHandler({getSql = () => process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null, authorize = authorizeLiveRequest, env = process.env, fetchImpl = fetch} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') return sendJson(res, 405, {error: 'method_not_allowed'});
    const sql = getSql();
    if (!sql || !oauthConfigured(env)) return sendJson(res, 503, {error: 'not_configured'});
    const live = await authorize(req, sql, {roles: ['admin']});
    if (!live.ok) return sendJson(res, live.reason === 'authentication_required' ? 401 : 403, {error: live.reason});
    const {code, state, error} = req.query || {};
    if (!code && !error) {
      const nonce = crypto.randomBytes(24).toString('hex');
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({client_id: env.PO_INTAKE_GOOGLE_CLIENT_ID, redirect_uri: redirectUriFor(req), response_type: 'code', scope: PO_INTAKE_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', login_hint: mailboxAddress(env), hd: mailboxAddress(env).split('@')[1], state: nonce}).toString();
      res.statusCode = 302;
      res.setHeader('Set-Cookie', `${COOKIE}=${nonce}.${live.session.user_id}; HttpOnly; Path=/api/auth/google/po-intake; Max-Age=600; SameSite=Lax; Secure`);
      res.setHeader('Location', url.toString());
      return res.end();
    }
    const cookie = new RegExp(`${COOKIE}=([a-f0-9]{48})\\.([^;\\s]+)`).exec(req.headers.cookie || '');
    if (!cookie || !state || !safeEqual(cookie[1], String(state)) || cookie[2] !== live.session.user_id) return back(res, 'connect_error=state_mismatch');
    if (error) return back(res, 'connect_error=' + encodeURIComponent(String(error).slice(0, 60)));
    try {
      const tokens = await exchangeCode({code: String(code), redirectUri: redirectUriFor(req), env, fetchImpl});
      if (!tokens.refresh_token) return back(res, 'connect_error=no_refresh_token');
      const granted = String(tokens.scope || '').split(' ');
      if (!granted.includes(PO_INTAKE_SCOPE)) return back(res, 'connect_error=scope_not_granted');
      const profile = await gmailClient(tokens.access_token, fetchImpl).profile();
      const email = String(profile.emailAddress || '').toLowerCase();
      if (email !== mailboxAddress(env)) return back(res, 'connect_error=wrong_mailbox');
      await storeCredential(sql, {refreshToken: tokens.refresh_token, email, scope: PO_INTAKE_SCOPE, actor: live.session, env});
      const audit = {id: 'po-intake-connected-' + crypto.randomUUID(), kind: 'po_intake.connected', ref_id: 'po_intake_gmail', actor_id: live.session.user_id, created_at: new Date().toISOString(), payload: {mailbox: email, scope: PO_INTAKE_SCOPE}};
      await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('audit_log',${audit.id},${JSON.stringify(audit)}::jsonb,false,now())`;
      logEvent('po_intake', 'connected', {});
      return back(res, 'connected=1');
    } catch (e) {
      logEvent('po_intake', 'connect_failed', {reason: String(e.message || '').slice(0, 60)});
      return back(res, 'connect_error=connection_failed');
    }
  };
}
export default createPoIntakeOAuthHandler();
