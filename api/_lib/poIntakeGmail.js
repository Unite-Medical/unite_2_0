import {decryptQboSecret, encryptQboSecret} from './qboTokens.js';

// One read-only Gmail grant for the po-intake@ mailbox. The refresh token is sealed in the database,
// never returned to a browser and never logged.
export const PO_INTAKE_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const CREDENTIAL_ID = 'po_intake_gmail';
export const mailboxAddress = (env = process.env) => String(env.PO_INTAKE_MAILBOX || 'po-intake@unitemedical.net').toLowerCase();
export const groupAddress = (env = process.env) => String(env.PO_INTAKE_GROUP || 'orders@unitemedical.net').toLowerCase();
export const oauthConfigured = (env = process.env) => Boolean(env.PO_INTAKE_GOOGLE_CLIENT_ID && env.PO_INTAKE_GOOGLE_CLIENT_SECRET && env.QBO_TOKEN_ENCRYPTION_KEY);
export const redirectUriFor = req => `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host'] || req.headers.host}/api/auth/google/po-intake`;

export async function readCredential(sql) {
  return (await sql`SELECT data FROM um_rows WHERE tbl='integration_credentials' AND id=${CREDENTIAL_ID} AND deleted=false`)[0]?.data || null;
}

export function connectionSummary(credential) {
  return credential ? {connected: credential.status === 'connected', email: credential.email, connected_at: credential.connected_at, connected_by: credential.connected_by_email || null, last_poll_at: credential.last_poll_at || null, last_poll_status: credential.last_poll_status || null} : {connected: false};
}

export async function exchangeCode({code, redirectUri, env = process.env, fetchImpl = fetch}) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(15000), body: new URLSearchParams({client_id: env.PO_INTAKE_GOOGLE_CLIENT_ID, client_secret: env.PO_INTAKE_GOOGLE_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: redirectUri})});
  if (!res.ok) throw new Error('token_exchange_failed');
  return res.json();
}

export async function storeCredential(sql, {refreshToken, email, scope, actor, env = process.env, now = new Date()}) {
  const data = {id: CREDENTIAL_ID, provider: 'google', status: 'connected', email, scope, refresh_token_sealed: encryptQboSecret(refreshToken, env.QBO_TOKEN_ENCRYPTION_KEY), connected_at: now.toISOString(), connected_by: actor.user_id, connected_by_email: actor.email || null};
  await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('integration_credentials',${CREDENTIAL_ID},${JSON.stringify(data)}::jsonb,false,now()) ON CONFLICT(tbl,id) DO UPDATE SET data=EXCLUDED.data,deleted=false,updated_at=now()`;
  return data;
}

export async function accessTokenFor(credential, {env = process.env, fetchImpl = fetch} = {}) {
  if (credential?.status !== 'connected') throw new Error('po_intake_not_connected');
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(15000), body: new URLSearchParams({client_id: env.PO_INTAKE_GOOGLE_CLIENT_ID, client_secret: env.PO_INTAKE_GOOGLE_CLIENT_SECRET, refresh_token: decryptQboSecret(credential.refresh_token_sealed, env.QBO_TOKEN_ENCRYPTION_KEY), grant_type: 'refresh_token'})});
  if (!res.ok) throw new Error(res.status === 400 || res.status === 401 ? 'po_intake_grant_revoked' : 'po_intake_token_unavailable');
  return (await res.json()).access_token;
}

export function gmailClient(accessToken, fetchImpl = fetch) {
  const call = async (path, query = {}) => {
    const url = new URL('https://gmail.googleapis.com/gmail/v1/users/me' + path);
    for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, String(v));
    const res = await fetchImpl(url, {headers: {Authorization: 'Bearer ' + accessToken}, signal: AbortSignal.timeout(20000)});
    if (!res.ok) throw new Error('gmail_' + res.status);
    return res.json();
  };
  return {
    profile: () => call('/profile'),
    list: ({q, maxResults = 25, pageToken}) => call('/messages', {q, maxResults, pageToken}),
    message: id => call('/messages/' + encodeURIComponent(id), {format: 'full'}),
    attachment: (messageId, attachmentId) => call('/messages/' + encodeURIComponent(messageId) + '/attachments/' + encodeURIComponent(attachmentId)),
  };
}
