import { requiresMfa } from './mfa.js';
import crypto from 'node:crypto';
import { safeEqual, sendJson } from './http.js';

const COOKIE_NAME = 'um_session';
export const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;

function secretOrThrow(secret) {
  const value = secret || process.env.SESSION_SECRET;
  if (!value || String(value).length < 24) throw new Error('SESSION_SECRET must be at least 24 characters');
  return String(value);
}

function signature(body, secret) {
  return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

export function createSessionToken(session, { secret, now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  const key = secretOrThrow(secret);
  const payload = {
    user_id: String(session.user_id),
    email: (session.login_email || session.email) ? String(session.login_email || session.email).toLowerCase() : null,
    name: session.name || null,
    role: String(session.role || ''),
    roles: Array.isArray(session.roles)?session.roles:[String(session.role||'')],
    org_id: session.org_id || null,
    approval_status: session.approval_status || null,
    commerce_hold_reason: session.commerce_hold_reason || null,
    tier: session.tier || null,
    session_revision: Number(session.session_revision || 0),
    mfa_verified: session.mfa_verified === true,
    ...(session.remember_until ? { remember_until: session.remember_until } : {}),
    ...(session.mfa_at ? { mfa_at: Number(session.mfa_at) } : {}),
    iat: Math.floor(now / 1000),
    exp: Math.floor((now + ttlMs) / 1000),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${signature(body, key)}`;
}

export function verifySessionToken(token, { secret, now = Date.now() } = {}) {
  try {
    const key = secretOrThrow(secret);
    const [body, provided, extra] = String(token || '').split('.');
    if (!body || !provided || extra || !safeEqual(provided, signature(body, key))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.user_id || !payload.role || !Number.isFinite(payload.exp)) return null;
    if (payload.exp <= Math.floor(now / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function hashStoredPassword(password, { salt = crypto.randomBytes(16).toString('hex'), allowShortLegacy = false } = {}) {
  const value = String(password || '');
  if (value.length < 8 && !allowShortLegacy) throw new Error('password_too_short');
  return {
    password_salt: String(salt),
    password_hash: crypto.scryptSync(value, String(salt), 32).toString('hex'),
    password_algorithm: 'scrypt-v1',
  };
}

export function verifyStoredPassword(profile, password, { allowLegacy = false } = {}) {
  if (profile?.password_hash && profile?.password_salt) {
    const digest = profile.password_algorithm === 'scrypt-v1'
      ? crypto.scryptSync(String(password), String(profile.password_salt), 32).toString('hex')
      : crypto.createHash('sha256').update(`${profile.password_salt}:${String(password)}`).digest('hex');
    return safeEqual(digest, profile.password_hash);
  }
  return Boolean(allowLegacy && profile?.password !== undefined && safeEqual(String(profile.password), String(password)));
}

export function passwordNeedsUpgrade(profile) {
  return profile?.password_algorithm !== 'scrypt-v1';
}

// Staging only: UNITE_STAGING_ALIAS_IDENTITIES="alias@x=person@x,..." lets QA aliases act as the named person. Never set in production.
export function aliasIdentityMap(env = process.env) {
  if (env.VERCEL_ENV === 'production' && !String(env.VERCEL_PROJECT_PRODUCTION_URL || '').toLowerCase().startsWith('staging.')) return new Map();
  return new Map(String(env.UNITE_STAGING_ALIAS_IDENTITIES || '').split(',').map((pair) => pair.split('=').map((v) => String(v || '').trim().toLowerCase())).filter(([alias, target]) => alias && target && alias !== target));
}

export function withPolicyIdentity(session, env = process.env) {
  if (!session || session.login_email) return session;
  const login = String(session.email || '').trim().toLowerCase(), target = aliasIdentityMap(env).get(login);
  return target ? { ...session, email: target, login_email: session.email } : session;
}

export function authorizeLiveProfile(session, profile, { roles = null } = {}) {
  if (!session || !profile || String(profile.id) !== String(session.user_id)) return { ok: false, reason: 'profile_not_found' };
  if (profile.status !== 'active') return { ok: false, reason: 'profile_inactive' };
  if (![profile.role,...(profile.roles||[])].includes(session.role)) return { ok: false, reason: 'session_role_stale' };
  if (String(profile.org_id || '') !== String(session.org_id || '')) return { ok: false, reason: 'session_organization_stale' };
  if (Number(profile.session_revision || 0) !== Number(session.session_revision || 0)) return { ok: false, reason: 'session_revoked' };
  if (String(profile.email||'').trim().toLowerCase()!==String(session.login_email||session.email||'').trim().toLowerCase()) return {ok:false,reason:'session_identity_stale'};
  if (requiresMfa([profile.role,...(profile.roles||[])])&&session.mfa_verified!==true) return {ok:false,reason:'mfa_required'};
  if (roles && !roles.includes(session.role)) return { ok: false, reason: 'forbidden' };
  return { ok: true, profile };
}

const TRUST_COOKIE = 'um_mfa_trust';
export const TRUST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Signed over a prefixed body so a trust token can never verify as a session token.
const trustSignature = (body, key) => signature(`mfa_trust.${body}`, key);

function appendSetCookie(res, value) {
  const previous = res.getHeader?.('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(previous) ? previous : previous ? [String(previous)] : []), value]);
}

/** Remember that this browser passed a second-factor check, for 30 days or until the profile's sessions are revoked. */
export function setTrustedDeviceCookie(res, profile, { secret, now = Date.now() } = {}) {
  const key = secretOrThrow(secret);
  const body = Buffer.from(JSON.stringify({ kind: 'mfa_trust', user_id: String(profile.id), session_revision: Number(profile.session_revision || 0), exp: Math.floor((now + TRUST_TTL_MS) / 1000) })).toString('base64url');
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  appendSetCookie(res, `${TRUST_COOKIE}=${body}.${trustSignature(body, key)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TRUST_TTL_MS / 1000)}${secure}`);
}

export function trustedDevice(req, profile, { secret, now = Date.now() } = {}) {
  try {
    const key = secretOrThrow(secret);
    const [body, provided, extra] = String(parseCookies(req.headers?.cookie || '')[TRUST_COOKIE] || '').split('.');
    if (!body || !provided || extra || !safeEqual(provided, trustSignature(body, key))) return false;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload.kind === 'mfa_trust'
      && payload.user_id === String(profile?.id)
      && payload.session_revision === Number(profile?.session_revision || 0)
      && Number.isFinite(payload.exp) && payload.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

function parseCookies(header = '') {
  return Object.fromEntries(String(header).split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return [part.trim(), ''];
    try { return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())]; } catch { return ['', '']; }
  }).filter(([key]) => key));
}

export function sessionFromRequest(req, options = {}) {
  const authorization = String(req.headers?.authorization || '');
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : null;
  const cookie = parseCookies(req.headers?.cookie || '')[COOKIE_NAME];
  const session=verifySessionToken(bearer || cookie, options);
  return session && (!requiresMfa([session.role,...(session.roles||[])]) || session.mfa_verified===true) ? withPolicyIdentity(session) : null;
}

export async function authorizeLiveRequest(req, sql, { roles = null } = {}) {
  const session = sessionFromRequest(req);
  if (!session) return { ok: false, reason: 'authentication_required' };
  const rows = await sql`SELECT data FROM um_rows WHERE tbl='profiles' AND id=${String(session.user_id)} AND deleted=false LIMIT 1`;
  const authorization = authorizeLiveProfile(session, rows[0]?.data || null, { roles });
  return authorization.ok ? { ...authorization, session } : authorization;
}

export function setSessionCookie(res, token, { maxAgeSeconds = Math.floor(DEFAULT_TTL_MS / 1000) } = {}) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`);
}

export function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

export function requireSession(req, res, { roles = null } = {}) {
  const session = sessionFromRequest(req);
  if (!session) {
    sendJson(res, 401, { error: 'authentication_required' });
    return null;
  }
  if (roles && !roles.includes(session.role)) {
    sendJson(res, 403, { error: 'forbidden' });
    return null;
  }
  return session;
}

// A verified personal-device session has a fixed end date, never a sliding 30-day window.
export function issueSession(res, session, { remember = false, now = Date.now() } = {}) {
  if (remember && !session.remember_until) session.remember_until = Math.floor((now + REMEMBER_TTL_MS) / 1000);
  const ttlMs = session.remember_until
    ? Math.max(0, Math.min(REMEMBER_TTL_MS, session.remember_until * 1000 - now))
    : DEFAULT_TTL_MS;
  setSessionCookie(res, createSessionToken(session, { now, ttlMs }), { maxAgeSeconds: Math.floor(ttlMs / 1000) });
}
