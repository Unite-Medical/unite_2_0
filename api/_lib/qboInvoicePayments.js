import crypto from 'node:crypto';
import { orderApprovalGate } from './orderApproval.js';

const CLOSED_INVOICES = ['void', 'voided', 'cancelled', 'canceled', 'refunded', 'written_off', 'settled'];
const CLOSED_ORDERS = ['cancelled', 'canceled', 'refunded'];
const QBO_ACTOR = 'qbo_payment_sync';

export function usesQboInvoicePaymentSync(invoice, env = process.env) {
  return env.QBO_PAYMENT_SYNC_ENABLED === 'true' && Boolean(invoice?.qbo_invoice_id)
    && Boolean(invoice.order_id) && !['shipment_freight', 'shipment_invoice'].includes(invoice.kind);
}

export function cents(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const scaled = Number(value) * 100;
  const whole = Math.round(scaled);
  return Number.isSafeInteger(whole) && whole >= 0 && Math.abs(scaled - whole) < 0.00001 ? whole : null;
}

export function linkedQboPaymentIds(invoice) {
  return [...new Set((invoice.LinkedTxn || [])
    .filter(link => link.TxnType === 'Payment').map(link => String(link.TxnId || '')))];
}

function paymentId(invoice, context, qboId) {
  const source = JSON.stringify([invoice.id, context.environment, context.realmId, qboId]);
  return 'payment_qbo_' + crypto.createHash('sha256').update(source).digest('hex').slice(0, 32);
}

const review = reason => ({ status: 'review', reason });

function reconcileAllocations(remote, payments, expectedPaid) {
  const allocations = [];
  for (const id of linkedQboPaymentIds(remote).sort()) {
    const payment = payments.get(id);
    if (!payment) return review('payment_details_unavailable');
    if (payment.CustomerRef?.value !== remote.CustomerRef?.value
      || (payment.CurrencyRef?.value || 'USD') !== (remote.CurrencyRef?.value || 'USD')) {
      return review('payment_identity_changed');
    }
    let applied = 0;
    for (const line of payment.Line || []) {
      const links = line.LinkedTxn || [];
      if (!links.some(link => link.TxnType === 'Invoice' && String(link.TxnId) === String(remote.Id))) continue;
      const amount = cents(line.Amount);
      if (links.length !== 1 || amount === null) return review('payment_allocation_ambiguous');
      applied += amount;
    }
    const total = cents(payment.TotalAmt);
    const unapplied = cents(payment.UnappliedAmt ?? 0);
    if (total === null || unapplied === null || applied > total - unapplied
      || (payment.Line || []).some(line => line.LinkedTxn?.some(link => link.TxnType === 'CreditMemo'))) {
      return review('payment_allocation_ambiguous');
    }
    if (applied === 0) continue;
    const date = String(payment.TxnDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) return review('payment_date_missing');
    allocations.push({ id, cents: applied, reference: String(payment.PaymentRefNum || '').trim(), received_at: date + 'T00:00:00.000Z' });
  }
  if (allocations.reduce((total, payment) => total + payment.cents, 0) !== expectedPaid) return review('quickbooks_balance_does_not_match_payments');
  return { allocations };
}

export function planQboInvoicePaymentSync({ invoice, order, remote, payments, context, now = new Date() }) {
  if (CLOSED_INVOICES.includes(invoice.status) || CLOSED_ORDERS.includes(order?.status)) {
    return { status: 'skipped' };
  }
  if (!remote) return review('quickbooks_invoice_unavailable');
  if (!order || order.id !== invoice.order_id || String(remote.Id) !== String(invoice.qbo_invoice_id)
    || invoice.kind === 'shipment_freight' || !remote.CustomerRef?.value) return review('invoice_identity_changed');
  if ((invoice.qbo_realm_id && invoice.qbo_realm_id !== context.realmId)
    || (invoice.qbo_environment && invoice.qbo_environment !== context.environment)
    || (invoice.qbo_customer_id && invoice.qbo_customer_id !== remote.CustomerRef.value)) return review('invoice_identity_changed');
  if (!invoice.qbo_realm_id || !invoice.qbo_environment || !invoice.qbo_customer_id) {
    // Existing invoices have the provider ID but predate the stored company and customer mapping.
    const marker = 'Unite order ' + order.id;
    if (remote.PrivateNote !== marker && !String(remote.PrivateNote || '').startsWith(marker + ' · PO ')) {
      return review('invoice_identity_changed');
    }
  }

  const total = cents(invoice.amount ?? invoice.total);
  const balance = cents(remote.Balance);
  if (total === null || total !== cents(remote.TotalAmt) || balance === null || balance > total
    || total !== cents(order.total) || (invoice.currency || 'USD') !== 'USD'
    || (remote.CurrencyRef?.value || 'USD') !== 'USD') return review('quickbooks_invoice_totals_changed');

  const previousEvidence = invoice.payment_evidence || [];
  const managed = previousEvidence.filter(row => row.recorded_by === QBO_ACTOR && row.qbo_payment_id);
  const recorded = previousEvidence.filter(row => !managed.includes(row));
  const paid = total - balance;
  if (paid === 0 && !previousEvidence.length && !linkedQboPaymentIds(remote).length) return { status: 'checked' };
  if (invoice.status === 'awaiting_approval' || !orderApprovalGate(order).ok) return review('order_approval_pending');
  if (order.stripe_invoice_id || invoice.stripe_invoice_id) return review('stripe_payment_requires_reconciliation');

  const previousPaid = cents(invoice.paid_amount ?? 0);
  if (previousPaid === null || previousPaid !== cents(order.paid_amount ?? 0) || cents(invoice.written_off_amount ?? 0) !== 0
    || cents(invoice.balance ?? (total - previousPaid) / 100) !== total - previousPaid
    || previousEvidence.some(row => !(cents(row.amount) > 0))
    || previousEvidence.reduce((sum, row) => sum + cents(row.amount), 0) !== previousPaid) {
    return review('existing_payment_requires_reconciliation');
  }

  const { allocations, reason } = reconcileAllocations(remote, payments, paid);
  if (!allocations) return review(reason);
  const remaining = new Map(allocations.map(payment => [payment.id, payment]));
  for (const row of recorded) {
    const matches = allocations.filter(payment => payment.reference && payment.reference === row.payment_reference
      && payment.cents === cents(row.amount));
    if (!['qbo', 'off_platform'].includes(row.provider) || matches.length !== 1 || !remaining.delete(matches[0].id)) {
      return review('existing_payment_requires_reconciliation');
    }
  }

  const previousById = new Map(managed.map(row => [row.id, row]));
  const nextManaged = [...remaining.values()].map(payment => {
    const id = paymentId(invoice, context, payment.id);
    return {
      id, invoice_id: invoice.id, order_id: order.id, customer_id: invoice.customer_id || null,
      provider: 'qbo', qbo_payment_id: payment.id, payment_reference: payment.reference || 'QBO payment ' + payment.id,
      method: 'accounting', amount: payment.cents / 100, currency: 'USD', recorded_by: QBO_ACTOR,
      received_at: payment.received_at, status: 'applied',
    };
  });
  const changed = nextManaged.filter(row => {
    const prior = previousById.get(row.id);
    return !prior || Object.keys(row).some(key => prior[key] !== row[key]);
  });
  const nextIds = new Set(nextManaged.map(row => row.id));
  const reversed = managed.filter(row => !nextIds.has(row.id)).map(row => ({ ...row, status: 'reversed', amount: 0 }));
  if (paid === previousPaid && !changed.length && !reversed.length) return { status: 'checked' };

  const at = now.toISOString();
  const paidAt = balance === 0 ? allocations.map(payment => payment.received_at).sort().at(-1) || null : null;
  const renewedCredit = order.qbo_payment_prior_status === 'terms_approved' && !order.credit_hold;
  const termsApproved = order.payment_status === 'terms_approved' || renewedCredit;
  const orderStatus = balance === 0 ? 'paid' : termsApproved ? 'terms_approved' : paid > 0 ? 'partial' : 'unpaid';
  const paymentReopened = balance > 0 && !termsApproved
    && (order.payment_status === 'paid' || order.qbo_payment_reopened === true);
  return {
    status: 'updated',
    invoice: {
      ...invoice, status: balance === 0 ? 'paid' : paid > 0 ? 'partial'
        : invoice.due_date && String(invoice.due_date).slice(0, 10) < at.slice(0, 10) ? 'overdue' : 'open',
      balance: balance / 100, paid_amount: paid / 100, paid_at: paidAt,
      payment_evidence: [...recorded, ...nextManaged], updated_at: at,
    },
    order: {
      ...order, paid_amount: paid / 100, payment_status: orderStatus, paid_at: paidAt, updated_at: at,
      ...(termsApproved ? { qbo_payment_prior_status: 'terms_approved' } : {}),
      ...(paymentReopened || order.qbo_payment_reopened ? { qbo_payment_reopened: paymentReopened } : {}),
      // A new monetary state must pass the existing Ashley release review on its own fingerprint.
      ...(previousPaid !== paid && order.finance_release ? { finance_release: null } : {}),
    },
    payments: [...changed, ...reversed],
  };
}
