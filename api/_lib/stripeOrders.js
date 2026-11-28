import crypto from 'node:crypto';
import {orderApprovalGate} from './orderApproval.js';
function cents(value) { return Math.round(Number(value || 0) * 100); }

async function stripeResponse(response) {
  const payload = await response.json().catch(async () => ({ error: { message: await response.text() } }));
  if (!response.ok) {
    const error = new Error(payload.error?.message || `Stripe request failed: ${response.status}`);
    error.code = 'stripe_request_failed';
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function stripeGet(path, { stripeKey, fetchImpl }) {
  const response = await fetchImpl(`https://api.stripe.com/v1${path}`, {
    headers: { Authorization: 'Bearer ' + stripeKey },
  });
  return stripeResponse(response);
}

async function stripePost(path, form, { stripeKey, fetchImpl, idempotencyKey }) {
  const response = await fetchImpl(`https://api.stripe.com/v1${path}`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + stripeKey,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': idempotencyKey,
    },
    body: new URLSearchParams(form).toString(),
  });
  return stripeResponse(response);
}

export async function findOrCreateStripeCustomer(
  { organizationId, email, name } = {},
  { stripeKey = process.env.STRIPE_SECRET_KEY, fetchImpl = fetch } = {},
) {
  const id = String(organizationId || '').trim();
  if (!id) throw new Error('stripe_customer_organization_required');
  if (!stripeKey) throw new Error('stripe_not_configured');

  const search = new URLSearchParams({ query: `metadata['organization_id']:'${id}'` });
  const customers = await stripeGet(`/customers/search?${search}`, { stripeKey, fetchImpl });
  const existing = (customers.data || []).find((customer) => customer.metadata?.organization_id === id);
  if (existing) return existing;

  const customerEmail = String(email || '').trim().toLowerCase();
  const customerName = String(name || '').trim();
  const suffix = crypto.createHash('sha256').update(`${customerEmail}|${customerName}`).digest('hex').slice(0, 12);
  return stripePost('/customers', {
    ...(customerEmail ? { email: customerEmail } : {}),
    ...(customerName ? { name: customerName } : {}),
    'metadata[organization_id]': id,
  }, { stripeKey, fetchImpl, idempotencyKey: `organization:${id}:customer:${suffix}` });
}

export async function createHostedOrderPayment({
  order,
  items = [],
  stripeKey = process.env.STRIPE_SECRET_KEY,
  fetchImpl = fetch,
} = {}) {
  if (!stripeKey) return { ok: false, reason: 'stripe_not_configured' };
  if (!order?.id) return { ok: false, reason: 'order_required' };
  if(['cancelled','refunded','shipped','delivered'].includes(order.status))return {ok:false,reason:'order_already_closed'};
  const gate=orderApprovalGate(order);if(!gate.ok)return gate;
  const email = String(order.contact_email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: 'customer_email_required' };
  if (!items.length) return { ok: false, reason: 'order_lines_required' };
  const amounts=items.map(item=>cents(item.ext_price ?? Number(item.qty)*Number(item.unit_price)));
  const freight=cents(order.freight??order.shipping_cost??0),tax=cents(order.tax),surcharge=order.payment_method==='card'?cents(order.card_surcharge):0;
  if(!amounts.every(v=>Number.isSafeInteger(v)&&v>0)||![freight,tax,surcharge].every(v=>Number.isSafeInteger(v)&&v>=0)||amounts.reduce((a,b)=>a+b,0)+freight+tax+surcharge!==cents(order.total))return {ok:false,reason:'payment_total_mismatch'};

  try {
    const customer = await findOrCreateStripeCustomer({
      organizationId: order.customer_id,
      email,
      name: order.customer_name || order.customer_id,
    }, { stripeKey, fetchImpl });

    const invoice = await stripePost('/invoices', {
      customer: customer.id,
      collection_method: 'send_invoice',
      pending_invoice_items_behavior: 'exclude',
      days_until_due: '0',
      description: `Unite Medical order ${order.id}`,
      'metadata[order_id]': order.id,
      'metadata[organization_id]': order.customer_id,
      'payment_settings[payment_method_types][0]': order.payment_method === 'card' ? 'card' : 'us_bank_account',
    }, { stripeKey, fetchImpl, idempotencyKey: `order:${order.id}:invoice` });

    for (const [index, item] of items.entries()) {
      const amount = cents(item.ext_price ?? Number(item.qty || 0) * Number(item.unit_price || 0));

      await stripePost('/invoiceitems', {
        customer: customer.id,
        invoice: invoice.id,
        currency: 'usd',
        amount,
        description: `${item.name || item.sku} · ${Number(item.qty || 0)} × $${Number(item.unit_price || 0).toFixed(2)}`,
        'metadata[order_id]': order.id,
        'metadata[sku]': item.sku,
      }, { stripeKey, fetchImpl, idempotencyKey: `order:${order.id}:line:${item.id || index + 1}` });
    }
    const shippingAmount = freight;
    if (shippingAmount > 0) {
      await stripePost('/invoiceitems', {
        customer: customer.id,
        invoice: invoice.id,
        currency: 'usd',
        amount: shippingAmount,
        description: 'Shipping',
        'metadata[order_id]': order.id,
        'metadata[sku]': 'SHIPPING',
      }, { stripeKey, fetchImpl, idempotencyKey: `order:${order.id}:shipping` });
    }

    if(cents(order.tax)>0)await stripePost('/invoiceitems',{customer:customer.id,invoice:invoice.id,currency:'usd',amount:cents(order.tax),description:'Sales tax','metadata[order_id]':order.id},{stripeKey,fetchImpl,idempotencyKey:`order:${order.id}:tax`});
    if(surcharge>0)await stripePost('/invoiceitems',{customer:customer.id,invoice:invoice.id,currency:'usd',amount:surcharge,description:'Card processing fee (3%)','metadata[order_id]':order.id,'metadata[sku]':'CARD_SURCHARGE'},{stripeKey,fetchImpl,idempotencyKey:`order:${order.id}:card_surcharge`});
    const finalized = await stripePost(`/invoices/${encodeURIComponent(invoice.id)}/finalize`, {}, {
      stripeKey, fetchImpl, idempotencyKey: `order:${order.id}:invoice:finalize`,
    });
    if(finalized.currency!=='usd'||finalized.total!==cents(order.total)||finalized.amount_due!==cents(order.total))return {ok:false,reason:'provider_invoice_total_mismatch',provider_invoice_id:invoice.id};
    const sent = await stripePost(`/invoices/${encodeURIComponent(invoice.id)}/send`, {}, {
      stripeKey, fetchImpl, idempotencyKey: `order:${order.id}:invoice:send`,
    });
    const provider = sent || finalized;
    return {
      ok: true,
      provider_customer_id: customer.id,
      provider_invoice_id: provider.id || invoice.id,
      payment_url: provider.hosted_invoice_url || finalized.hosted_invoice_url || null,
      status: provider.status || finalized.status || 'open',
    };
  } catch (error) {
    return { ok: false, reason: error.code || 'stripe_payment_request_failed', detail: error.message, status: error.status };
  }
}
