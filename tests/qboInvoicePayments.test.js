import assert from 'node:assert/strict';
import test from 'node:test';
import { paymentReleaseGate } from '../api/_lib/financialDecisions.js';
import { planQboInvoicePaymentSync, usesQboInvoicePaymentSync } from '../api/_lib/qboInvoicePayments.js';
import { syncQboInvoicePayments } from '../api/_lib/qboPaymentSync.js';

const now = new Date('2026-11-30T17:30:00Z');
const context = { realmId: '25', environment: 'sandbox', accessToken: 'test-token' };
const order = {
  id: 'UM-order-123', total: 100, paid_amount: 0, payment_status: 'unpaid', status: 'payment_pending',
  approval: { status: 'approved' }, fulfillment_revision: 4, payment_method: 'ach',
};
const invoice = {
  id: 'INV-123', order_id: order.id, customer_id: 'organization', total: 100, balance: 100,
  paid_amount: 0, qbo_invoice_id: '51', status: 'open', currency: 'USD',
};
const customer = { value: '110' };
const invoiceLink = (id = '51') => ({ TxnType: 'Invoice', TxnId: id });
const qboInvoice = (balance, ids = ['71']) => ({
  Id: '51', PrivateNote: 'Unite order UM-order-123 · PO X', CustomerRef: customer, TotalAmt: 100, Balance: balance,
  LinkedTxn: ids.map(TxnId => ({ TxnType: 'Payment', TxnId })),
});
const qboPayment = (amount, overrides = {}) => ({
  Id: '71', TxnDate: '2026-11-27', PaymentRefNum: 'CHECK 210', CustomerRef: customer,
  TotalAmt: amount, Line: [{ Amount: amount, LinkedTxn: [invoiceLink()] }], ...overrides,
});
function plan(overrides = {}) {
  return planQboInvoicePaymentSync({
    invoice, order, remote: qboInvoice(0), payments: new Map([['71', qboPayment(100)]]), context, now, ...overrides,
  });
}

test('a QBO payment updates the invoice and order balance while Ashley still has to release a prepaid order', () => {
  const result = plan({ order: { ...order, credit_hold: true, quality_hold: true } });
  assert.equal(result.status, 'updated');
  assert.equal(result.invoice.status, 'paid');
  assert.equal(result.invoice.balance, 0);
  assert.equal(result.invoice.paid_amount, 100);
  assert.equal(result.invoice.paid_at, '2026-11-27T00:00:00.000Z');
  assert.equal(result.payments[0].payment_reference, 'CHECK 210');
  assert.equal(result.order.payment_status, 'paid');
  assert.equal(result.order.status, 'payment_pending');
  assert.equal(result.order.fulfillment_revision, 4);
  assert.equal(result.order.credit_hold, true);
  assert.equal(result.order.quality_hold, true);
  assert.deepEqual(paymentReleaseGate(result.order), { ok: false, reason: 'ashley_release_required' });
  assert.equal(plan({ invoice: result.invoice, order: result.order }).status, 'checked');
});

test('only the amount applied to this invoice is recorded for a split payment', () => {
  const payment = qboPayment(100, { Line: [
    { Amount: 37.15, LinkedTxn: [invoiceLink()] },
    { Amount: 62.85, LinkedTxn: [invoiceLink('52')] },
  ] });
  const result = plan({ remote: qboInvoice(62.85), payments: new Map([['71', payment]]) });
  assert.equal(result.invoice.status, 'partial');
  assert.equal(result.invoice.paid_amount, 37.15);
  assert.equal(result.order.payment_status, 'partial');
  assert.equal(result.payments[0].amount, 37.15);
});

test('an edited or voided QBO payment corrects the previous sync using the same payment identity', () => {
  const paid = plan();
  const revised = plan({
    invoice: paid.invoice, order: { ...paid.order, finance_release: { actor_id: 'ashley' }, status: 'ready_to_ship' },
    remote: qboInvoice(55), payments: new Map([['71', qboPayment(45)]]),
  });
  assert.equal(revised.invoice.balance, 55);
  assert.equal(revised.payments[0].id, paid.payments[0].id);
  assert.equal(revised.payments[0].amount, 45);
  assert.equal(revised.order.status, 'ready_to_ship');
  assert.equal(revised.order.finance_release, null);
  assert.deepEqual(paymentReleaseGate(revised.order), { ok: false, reason: 'payment_not_released' });
  const voided = plan({
    invoice: revised.invoice, order: revised.order, remote: qboInvoice(100, []), payments: new Map(),
  });
  assert.equal(voided.invoice.balance, 100);
  assert.deepEqual(voided.invoice.payment_evidence, []);
  assert.equal(voided.order.payment_status, 'unpaid');
  assert.equal(voided.payments[0].status, 'reversed');
  assert.equal(voided.payments[0].amount, 0);
  assert.deepEqual(paymentReleaseGate(voided.order), { ok: false, reason: 'payment_not_released' });
  const repaid = plan({ invoice: voided.invoice, order: voided.order });
  assert.deepEqual(paymentReleaseGate(repaid.order), { ok: false, reason: 'ashley_release_required' });
});

test('a partial payment on approved Net 30 preserves the credit release and a reversal restores it', () => {
  const terms = { ...order, payment_method: 'net30', payment_status: 'terms_approved', status: 'inventory_reserved' };
  const partial = plan({ order: terms, remote: qboInvoice(60), payments: new Map([['71', qboPayment(40)]]) });
  assert.equal(partial.order.payment_status, 'terms_approved');
  const paid = plan({ invoice: partial.invoice, order: partial.order });
  const voided = plan({ invoice: paid.invoice, order: paid.order, remote: qboInvoice(100, []), payments: new Map() });
  assert.equal(voided.order.status, 'inventory_reserved');
  assert.equal(voided.order.payment_status, 'terms_approved');
  assert.deepEqual(paymentReleaseGate(voided.order), { ok: true });
});

test('a previously entered payment is counted once when its invoice, reference and amount match', () => {
  const existing = { id: 'local-check', provider: 'off_platform', payment_reference: 'CHECK 210', amount: 40 };
  const partial = { ...invoice, paid_amount: 40, balance: 60, payment_evidence: [existing], status: 'partial' };
  const second = qboPayment(60, { Id: '72', PaymentRefNum: 'CHECK 211' });
  const result = plan({
    invoice: partial, order: { ...order, paid_amount: 40, payment_status: 'partial' },
    remote: qboInvoice(0, ['71', '72']), payments: new Map([['71', qboPayment(40)], ['72', second]]),
  });
  assert.equal(result.invoice.paid_amount, 100);
  assert.deepEqual(result.invoice.payment_evidence[0], existing);
  assert.equal(result.payments.length, 1);
  assert.equal(result.payments[0].qbo_payment_id, '72');
  assert.deepEqual(plan({
    invoice: partial, order: { ...order, paid_amount: 40, payment_status: 'partial' },
    remote: qboInvoice(100, []), payments: new Map(),
  }), { status: 'review', reason: 'existing_payment_requires_reconciliation' });
});

test('identity conflicts, unmatched evidence and nonpayment balances go to review', () => {
  const cases = [
    [{ invoice: { ...invoice, qbo_realm_id: '26' } }, 'invoice_identity_changed'],
    [{ remote: { ...qboInvoice(0), PrivateNote: 'Unite order UM-order-1234' } }, 'invoice_identity_changed'],
    [{ order: { ...order, approval: { status: 'pending' } } }, 'order_approval_pending'],
    [{ order: { ...order, stripe_invoice_id: 'stripe-id' } }, 'stripe_payment_requires_reconciliation'],
    [{ invoice: { ...invoice, balance: 60, paid_amount: 40 }, order: { ...order, paid_amount: 40 } }, 'existing_payment_requires_reconciliation'],
    [{ payments: new Map([['71', qboPayment(70)]]) }, 'quickbooks_balance_does_not_match_payments'],
    [{ payments: new Map() }, 'payment_details_unavailable'],
    [{ remote: { ...qboInvoice(0, []), TotalAmt: 0 } }, 'quickbooks_invoice_totals_changed'],
  ];
  for (const [input, reason] of cases) assert.deepEqual(plan(input), { status: 'review', reason }, reason);
  assert.equal(plan({ invoice: { ...invoice, status: 'written_off' } }).status, 'skipped');
  assert.equal(usesQboInvoicePaymentSync(invoice, {}), false);
  assert.equal(usesQboInvoicePaymentSync(invoice, { QBO_PAYMENT_SYNC_ENABLED: 'true' }), true);
  assert.equal(usesQboInvoicePaymentSync({ ...invoice, kind: 'shipment_freight' }, { QBO_PAYMENT_SYNC_ENABLED: 'true' }), false);
});

test('worker queries the connected realm and atomically writes accounting rows only', async () => {
  const candidate = { invoice, order, sync_state: null };
  const queries = [];
  const fetchImpl = async (url, options) => {
    assert.equal(url.hostname, 'sandbox-quickbooks.api.intuit.com');
    assert.equal(url.pathname, '/v3/company/25/query');
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    const query = url.searchParams.get('query');
    queries.push(query);
    return {
      ok: true, json: async () => ({ QueryResponse: query.includes('FROM Invoice')
        ? { Invoice: [qboInvoice(0)] } : { Payment: [qboPayment(100)] } }),
    };
  };
  const sql = async (strings) => {
    if (strings.join('').includes('AS sync_state')) return [candidate];
    return [];
  };
  const getContext = async () => context;
  let written;
  const save = async (_sql, transaction) => { written = transaction; return { ok: true }; };
  const result = await syncQboInvoicePayments(sql, { getContext, fetchImpl, save, now, env: { UNITE_ENVIRONMENT: 'staging' } });
  assert.deepEqual(result, { processed: 1, updated: 1, review: 0, retry: 0 });
  assert.deepEqual(queries, ["SELECT * FROM Invoice WHERE Id IN ('51')", "SELECT * FROM Payment WHERE Id IN ('71')"]);
  assert.deepEqual(written.checks.map(row => row.table), ['invoices', 'qbo_payment_sync', 'orders']);
  assert.deepEqual(written.writes.map(row => row.table), ['qbo_payment_sync', 'payments', 'invoices', 'orders', 'audit_log']);
  const conflict = await syncQboInvoicePayments(sql, { getContext, fetchImpl, save: async () => ({ ok: false }), now, env: {} });
  assert.equal(conflict.retry, 1);
});

test('duplicate mappings require review and staging refuses a production QuickBooks connection', async () => {
  const sql = async () => [{ invoice, order, sync_state: null, duplicate_mapping: true }];
  const fetchImpl = () => assert.fail('No provider call is expected');
  const getContext = async () => ({ ...context, environment: 'production' });
  const staged = await syncQboInvoicePayments(sql, { getContext, fetchImpl, now, env: { UNITE_ENVIRONMENT: 'staging' } });
  assert.deepEqual(staged, { processed: 0, skipped: 'staging_requires_quickbooks_sandbox' });
  const result = await syncQboInvoicePayments(sql, {
    getContext, fetchImpl, now, env: {}, save: async (_sql, { writes }) => {
      assert.equal(writes.length, 1);
      assert.equal(writes[0].data.reason, 'duplicate_invoice_mapping');
      return { ok: true };
    },
  });
  assert.equal(result.review, 1);
});
