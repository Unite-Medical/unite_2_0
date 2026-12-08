import test from 'node:test';
import assert from 'node:assert/strict';
import {isAshley, isAshleyOnly, isJacobe} from '../api/_lib/launchPolicy.js';
import {planRefundApproval} from '../api/_lib/refundApproval.js';
import {planFinancialDecision, paymentReleaseGate, financialFingerprint} from '../api/_lib/financialDecisions.js';

process.env.UNITE_ASHLEY_EMAIL = 'accounting@unitemedical.net';
const damon = {user_id: 'd', email: 'damon@unitemedical.net', role: 'admin'};
const ashley = {user_id: 'a', email: 'accounting@unitemedical.net', role: 'finance'};
const rep = {user_id: 'r', email: 'rep@unitemedical.net', role: 'sales'};

test('Damon can act as Jacobe and Ashley; other staff cannot', () => {
  assert.equal(isJacobe(damon), true);
  assert.equal(isAshley(damon), true);
  assert.equal(isJacobe(rep), false);
  assert.equal(isAshley(rep), false);
  assert.equal(isAshleyOnly(damon), false);
  assert.equal(isAshleyOnly(ashley), true);
});

test('two-person money controls keep Ashley as the reviewer, so Damon cannot review his own approval', () => {
  const rma = {id: 'rma1', order_id: 'o1', status: 'refund_pending', refund_total: 50, accepted_items: []};
  assert.equal(planRefundApproval(rma, {action: 'review_refund', actor: damon, reason: 'x'}).reason, 'ashley_review_required');
  assert.equal(planRefundApproval(rma, {action: 'review_refund', actor: ashley, reason: 'x'}).ok, true);
  const invoice = {id: 'inv1', customer_id: 'c1', amount: 100, balance: 100, paid_amount: 0, status: 'open'};
  const input = {action: 'request', kind: 'write_off', amount: 20, reason: 'x', reference: 'y'};
  assert.equal(planFinancialDecision({target: invoice, actor: damon, input}).reason, 'ashley_review_required');
  assert.equal(planFinancialDecision({target: invoice, actor: ashley, input}).ok, true);
});

test('a paid-order release recorded by Damon unblocks the order, even without UNITE_ASHLEY_EMAIL', () => {
  const order = {id: 'o1', customer_id: 'c1', total: 100, paid_amount: 100, payment_status: 'paid', payment_method: 'card'};
  const released = {...order, finance_release: {actor_id: 'd', actor_email: 'damon@unitemedical.net', reference: 'r', fingerprint: financialFingerprint(order, 'release')}};
  assert.equal(paymentReleaseGate(released).ok, true);
  const saved = process.env.UNITE_ASHLEY_EMAIL;
  delete process.env.UNITE_ASHLEY_EMAIL;
  try { assert.equal(paymentReleaseGate(released).ok, true); } finally { process.env.UNITE_ASHLEY_EMAIL = saved; }
  assert.equal(paymentReleaseGate({...released, finance_release: {...released.finance_release, actor_email: 'rep@unitemedical.net'}}).ok, false);
});
