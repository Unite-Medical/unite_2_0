import { appOrigin, liveEnvironment } from './appOrigin.js';

const EVENT_API_URL = 'https://api.intercom.io/events';
const CONTACTS_API_URL = 'https://api.intercom.io/contacts';
export const INTERCOM_STAGING_ORIGIN = 'https://staging.unitemedical.net';

function optionalString(value) {
  if (value === null || value === undefined) return undefined;
  const result = String(value).trim();
  return result || undefined;
}

function userIdString(value) {
  if (value === null || value === undefined || String(value).trim() === '') return undefined;
  return String(value);
}

function money(value) {
  if (value === null || value === undefined || String(value).trim() === '') return undefined;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return undefined;
  return { amount: Math.round(amount * 100), currency: 'usd' };
}

function customerRole(profile) {
  const roles = [profile?.role, ...(Array.isArray(profile?.roles) ? profile.roles : [])];
  return roles.some((role) => ['customer', 'distributor'].includes(role));
}

function eventInput({ userId, email, eventName, metadata, createdAt } = {}) {
  const resolvedUserId = userIdString(userId);
  if (!resolvedUserId) return null;
  const resolvedEmail = optionalString(email);
  return {
    userId: resolvedUserId,
    ...(resolvedEmail ? { email: resolvedEmail } : {}),
    eventName,
    metadata,
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

export function buildOrderPlacedEvent({ order, userId, email, itemCount, createdAt, env = process.env } = {}) {
  if (!order?.id) return null;
  const count = Number(itemCount);
  return eventInput({
    userId: userId ?? order.placed_by,
    email: email ?? order.contact_email,
    eventName: 'order-placed',
    metadata: {
      order_number: order.order_number || order.source_order_number || order.id,
      total: money(order.total),
      item_count: Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0,
      payment_status: optionalString(order.payment_status),
      order_url: `${appOrigin(env)}/account/orders/${encodeURIComponent(String(order.id))}`,
    },
    createdAt,
  });
}

export function buildOrderShippedEvent({ order, shipment, userId, email, createdAt, env = process.env } = {}) {
  if (!order?.id) return null;
  return eventInput({
    userId: userId ?? order.placed_by,
    email: email ?? order.contact_email,
    eventName: 'order-shipped',
    metadata: {
      order_number: order.order_number || order.source_order_number || order.id,
      carrier: optionalString(shipment?.carrier || order.carrier),
      tracking_number: optionalString(shipment?.tracking_number || order.tracking_number),
      order_url: `${appOrigin(env)}/account/orders/${encodeURIComponent(String(order.id))}`,
    },
    createdAt,
  });
}

export function buildQuoteSentEvent({ quote, userId, email, quoteUrl, createdAt } = {}) {
  if (!quote?.id) return null;
  return eventInput({
    userId,
    email,
    eventName: 'quote-sent',
    metadata: {
      quote_number: quote.quote_number || quote.number || quote.id,
      total: money(quote.total),
      expires_at: optionalString(quote.expires_at || quote.valid_until),
      quote_url: optionalString(quoteUrl),
    },
    createdAt,
  });
}

export function buildQuoteAcceptedEvent({ quote, userId, email, createdAt } = {}) {
  if (!quote?.id) return null;
  return eventInput({
    userId,
    email,
    eventName: 'quote-accepted',
    metadata: {
      quote_number: quote.quote_number || quote.number || quote.id,
      total: money(quote.total),
    },
    createdAt,
  });
}

export function buildAccountApprovedEvent({ organization, profile, createdAt } = {}) {
  if (!organization?.id || !profile?.id) return null;
  return eventInput({
    userId: profile.id,
    email: profile.email,
    eventName: 'account-approved',
    metadata: {
      organization_id: String(organization.id),
      organization_name: optionalString(organization.name),
    },
    createdAt,
  });
}

export async function findIntercomCustomerProfile(sql, organizationId, email) {
  const orgId = optionalString(organizationId);
  const normalizedEmail = optionalString(email)?.toLowerCase();
  if (!orgId || !normalizedEmail || typeof sql !== 'function') return null;
  const rows = await sql`SELECT data FROM um_rows
    WHERE tbl='profiles' AND deleted=false AND data->>'org_id'=${orgId}
      AND lower(data->>'email')=${normalizedEmail}
    LIMIT 1`;
  const profile = rows[0]?.data;
  if (!profile?.id || profile.status !== 'active' || !customerRole(profile)) return null;
  return profile;
}

export async function resolveOrderIntercomRecipient(sql, order) {
  const placedBy = userIdString(order?.placed_by);
  if (placedBy) return { userId: placedBy, email: optionalString(order?.contact_email) };
  const orgId = optionalString(order?.customer_id);
  if (!orgId || typeof sql !== 'function') return null;
  const rows = await sql`SELECT data FROM um_rows
    WHERE tbl='organizations' AND id=${orgId} AND deleted=false
    LIMIT 1`;
  const profile = await findIntercomCustomerProfile(sql, orgId, rows[0]?.data?.contact_email);
  return profile ? { userId: String(profile.id), email: optionalString(profile.email) } : null;
}

function filteredMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const result = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (Object.keys(result).length >= 10) break;
    if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      result[key] = value;
      continue;
    }
    if (
      value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === 2
      && Number.isInteger(value.amount)
      && typeof value.currency === 'string'
      && /^[a-z]{3}$/i.test(value.currency)
    ) {
      result[key] = { amount: value.amount, currency: value.currency.toLowerCase() };
    }
  }
  return result;
}

function logResult(eventName, status) {
  try {
    console.info(eventName, status);
  } catch { /* ignore */ }
}

export async function trackIntercomEvent(input = {}, options = {}) {
  let eventName = '';
  try {
    const {
      userId, email, metadata = {}, createdAt = new Date(),
    } = input || {};
    eventName = optionalString(input?.eventName) || '';
    const {
      token = process.env.INTERCOM_ACCESS_TOKEN,
      environment = process.env.UNITE_ENVIRONMENT,
      fetchImpl = fetch,
    } = options || {};
    const accessToken = optionalString(token);
    if (!liveEnvironment({ UNITE_ENVIRONMENT: environment }) || !accessToken) return { skipped: 'disabled' };
    const resolvedUserId = userIdString(userId);
    if (!resolvedUserId) return { skipped: 'no_user' };

    const timestamp = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
    if (!Number.isFinite(timestamp)) return { ok: false, status: 0 };
    const resolvedEmail = optionalString(email);
    const body = {
      event_name: eventName,
      created_at: Math.floor(timestamp / 1000),
      user_id: resolvedUserId,
      ...(resolvedEmail ? { email: resolvedEmail } : {}),
      metadata: filteredMetadata(metadata),
    };
    const post = (url, payload) => fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Intercom-Version': '2.11',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });
    let response = await post(EVENT_API_URL, body);
    if (Number(response?.status) === 404) {
      const contact = await post(CONTACTS_API_URL, {
        role: 'user',
        external_id: resolvedUserId,
        ...(resolvedEmail ? { email: resolvedEmail } : {}),
      });
      if (contact?.ok || Number(contact?.status) === 409) response = await post(EVENT_API_URL, body);
    }
    const status = Number(response?.status) || 0;
    logResult(eventName, status);
    return { ok: response?.ok === true, status };
  } catch {
    logResult(eventName, 0);
    return { ok: false, status: 0 };
  }
}
