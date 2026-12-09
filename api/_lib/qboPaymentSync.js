import crypto from 'node:crypto';
import { atomicTransition, storedRow } from './atomicTransition.js';
import { linkedQboPaymentIds, planQboInvoicePaymentSync } from './qboInvoicePayments.js';
import { qboAccessContext } from './qboTokens.js';

const BATCH_SIZE = 40;
export const QBO_PAYMENT_SYNC_TABLE = 'qbo_payment_sync';

function chunks(values, size) {
  const result = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

export async function readQboPaymentEntities(context, entity, ids, fetchImpl = fetch) {
  const validIds = [...new Set(ids)].filter(id => /^\d+$/.test(id));
  const host = context.environment === 'production' ? 'quickbooks.api.intuit.com' : 'sandbox-quickbooks.api.intuit.com';
  const rows = new Map();
  for (const group of chunks(validIds, BATCH_SIZE)) {
    const query = `SELECT * FROM ${entity} WHERE Id IN (${group.map(id => "'" + id + "'").join(',')})`;
    const url = new URL(`https://${host}/v3/company/${encodeURIComponent(context.realmId)}/query`);
    url.searchParams.set('minorversion', '75');
    url.searchParams.set('query', query);
    const res = await fetchImpl(url, {
      headers: { Authorization: 'Bearer ' + context.accessToken, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('quickbooks_payment_sync_read_failed');
    const body = await res.json();
    if (!body.QueryResponse || body.Fault) throw new Error('quickbooks_payment_sync_invalid_response');
    for (const row of body.QueryResponse[entity] || []) {
      const id = String(row.Id);
      if (!group.includes(id) || rows.has(id)) throw new Error('quickbooks_payment_sync_invalid_response');
      rows.set(id, row);
    }
  }
  return rows;
}

async function saveInvoiceSync(sql, { invoice, sync_state: state, order, duplicate_mapping }, remote, payments, context, now, save) {
  const plan = duplicate_mapping ? { status: 'review', reason: 'duplicate_invoice_mapping' }
    : planQboInvoicePaymentSync({ invoice, order, remote, payments, context, now });
  if (plan.status === 'skipped') return 'skipped';

  const id = invoice.id;
  const next = {
    id, status: plan.status === 'review' ? 'review' : 'synced',
    reason: plan.reason || null, checked_at: now.toISOString(),
    last_payment_update_at: plan.status === 'updated' ? now.toISOString() : state?.last_payment_update_at || null,
  };
  const checks = [{ table: 'invoices', id, before: invoice }, { table: QBO_PAYMENT_SYNC_TABLE, id, before: state }];
  if (order) checks.push({ table: 'orders', id: order.id, before: order });
  const writes = [{ table: QBO_PAYMENT_SYNC_TABLE, before: state, data: next }];
  if (plan.status === 'updated') {
    const previousPayments = await Promise.all(plan.payments.map(payment => storedRow(sql, 'payments', payment.id)));
    for (const [index, payment] of plan.payments.entries()) {
      const prior = previousPayments[index];
      writes.push({ table: 'payments', before: prior, data: { ...prior, ...payment, updated_at: now.toISOString() } });
    }
    writes.push(
      { table: 'invoices', before: invoice, data: plan.invoice },
      { table: 'orders', before: order, data: plan.order },
      { table: 'audit_log', data: {
        id: crypto.randomUUID(), kind: 'finance.qbo_payment_synced', ref_id: id, actor_id: 'qbo_payment_sync',
        created_at: now.toISOString(),
        payload: {
          qbo_invoice_id: invoice.qbo_invoice_id, previous_balance: invoice.balance, balance: plan.invoice.balance,
          payments: plan.payments.map(({ qbo_payment_id, amount, status }) => ({ qbo_payment_id, amount, status })),
        },
      } },
    );
  }
  const result = await save(sql, { checks, writes });
  return result.ok ? plan.status : 'retry';
}

export async function syncQboInvoicePayments(sql, {
  getContext = qboAccessContext, fetchImpl = fetch, now = new Date(), save = atomicTransition, env = process.env,
} = {}) {
  const candidates = await sql`SELECT invoice.data AS invoice, state.data AS sync_state, operational.data AS "order",
      COUNT(*) OVER (PARTITION BY invoice.data->>'qbo_invoice_id') > 1 AS duplicate_mapping
    FROM um_rows invoice
    LEFT JOIN um_rows state ON state.tbl=${QBO_PAYMENT_SYNC_TABLE} AND state.id=invoice.id AND state.deleted=false
    LEFT JOIN um_rows operational ON operational.tbl='orders' AND operational.id=invoice.data->>'order_id' AND operational.deleted=false
    WHERE invoice.tbl='invoices' AND invoice.deleted=false
      AND NULLIF(invoice.data->>'qbo_invoice_id','') IS NOT NULL
      AND NULLIF(invoice.data->>'order_id','') IS NOT NULL
      AND COALESCE(invoice.data->>'kind','') NOT IN ('shipment_freight','shipment_invoice')
      AND COALESCE(invoice.data->>'status','') NOT IN ('void','voided','cancelled','canceled','refunded','written_off','settled')
      AND COALESCE(operational.data->>'status','') NOT IN ('cancelled','canceled','refunded')
    ORDER BY state.updated_at ASC NULLS FIRST, invoice.id LIMIT ${BATCH_SIZE}`;
  if (!candidates.length) return { processed: 0, updated: 0, review: 0, retry: 0 };
  const context = await getContext(sql);
  if (env.UNITE_ENVIRONMENT === 'staging' && context.environment !== 'sandbox') {
    return { processed: 0, skipped: 'staging_requires_quickbooks_sandbox' };
  }
  const invoiceIds = candidates.filter(row => !row.duplicate_mapping).map(row => String(row.invoice.qbo_invoice_id));
  const remote = await readQboPaymentEntities(context, 'Invoice', invoiceIds, fetchImpl);
  const payments = await readQboPaymentEntities(context, 'Payment', [...remote.values()].flatMap(linkedQboPaymentIds), fetchImpl);
  const summary = { processed: candidates.length, updated: 0, review: 0, retry: 0 };
  for (const group of chunks(candidates, 5)) {
    const statuses = await Promise.allSettled(group.map(row =>
      saveInvoiceSync(sql, row, remote.get(String(row.invoice.qbo_invoice_id)), payments, context, now, save)));
    for (const status of statuses) {
      if (status.status === 'rejected') summary.retry++;
      else if (Object.hasOwn(summary, status.value)) summary[status.value]++;
    }
  }
  return summary;
}
