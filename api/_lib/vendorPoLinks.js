import crypto from 'node:crypto';

// Secure supplier links: the token is hashed on the PO and kept encrypted only so it can be resent.
function tokenKey() {
  const secret = process.env.VENDOR_PO_TOKEN_SECRET || process.env.SESSION_SECRET;
  if (!secret || secret.length < 24) throw new Error('vendor_po_token_secret_required');
  return crypto.createHash('sha256').update(secret).digest();
}
export function encryptVendorToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}
export function decryptVendorToken(value) {
  const [iv, tag, encrypted] = String(value || '').split('.');
  if (!iv || !tag || !encrypted) throw new Error('invalid_retry_token');
  const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}
export function publicAppOrigin() {
  if (process.env.PUBLIC_APP_ORIGIN) return process.env.PUBLIC_APP_ORIGIN;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return 'https://unitemedical.net';
}
export function hashVendorReviewToken(token, poId, revision = 1) {
  return crypto.createHash('sha256').update(`${poId}:${revision}:${token}`).digest('hex');
}
export function hashCustomerPickupToken(token, poId) {
  return crypto.createHash('sha256').update(`customer_pickup:${poId}:${token}`).digest('hex');
}
