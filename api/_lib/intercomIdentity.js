import crypto from 'node:crypto';

function optionalString(value) {
  if (value === null || value === undefined) return undefined;
  const result = String(value).trim();
  return result || undefined;
}

export function intercomUserJwt({ session, profile, organization }, { secret, now = Date.now() } = {}) {
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('intercom_not_configured');
  const iat = Math.floor(now / 1000);
  const payload = { user_id: String(session.user_id) };
  const email = optionalString(profile.email);
  const name = optionalString(profile.full_name) || optionalString(profile.name);
  const company = optionalString(organization.name);
  if (email) payload.email = email;
  if (name) payload.name = name;
  if (company) payload.unite_company = company;
  payload.iat = iat;
  payload.exp = iat + 3600;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signed = `${header}.${body}`;
  const signature = crypto.createHmac('sha256', secret).update(signed).digest('base64url');
  return `${signed}.${signature}`;
}
