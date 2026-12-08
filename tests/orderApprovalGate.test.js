import test from 'node:test';
import assert from 'node:assert/strict';
import {orderApprovalGate,planOrderApproval} from '../api/_lib/orderApproval.js';
import {planPaidOrderRelease} from '../api/_lib/orderLifecycle.js';
import {buildLabelRequest} from '../api/_lib/orderShipping.js';
const order={id:'big',customer_id:'c',total:10001,payment_status:'paid',status:'payment_pending'};
const actor={user_id:'damon',role:'admin',email:'damon@unitemedical.net'};
test('high-value gate blocks paid release and label creation until Damon approves',()=>{
 assert.equal(orderApprovalGate({...order,total:10000}).ok,true);
 assert.equal(planPaidOrderRelease({order}).reason,'damon_approval_required');
 assert.equal(buildLabelRequest({order}).reason,'damon_approval_required');
 const approved=planOrderApproval({order,actor,action:'approve',reason:'Reviewed customer commitment'});
 assert.equal(orderApprovalGate(approved.order).ok,true);
 assert.equal(orderApprovalGate({...approved.order,total:10002}).reason,'damon_approval_required');
});
test('another admin cannot approve, rejection and missing reasons hold order',()=>{
 assert.equal(planOrderApproval({order,actor:{...actor,email:'other@example.com'},action:'approve',reason:'yes'}).ok,false);
 assert.equal(planOrderApproval({order,actor,action:'approve',reason:''}).ok,false);
 assert.equal(orderApprovalGate(planOrderApproval({order,actor,action:'reject',reason:'Unconfirmed price'}).order).reason,'order_rejected');
});

test('approval fingerprint survives Postgres jsonb reordering nested object keys', async () => {
  const { orderApprovalFingerprint } = await import('../api/_lib/orderApproval.js');
  const base = { id: 'UM-1', customer_id: 'c1', total: 49950, subtotal: 49050, freight: 900, tax: 0, po_number: 'PO1', payment_method: 'net30' };
  const submitted = { ...base, tax_basis: { source: 'staff_review', note: 'No tax on PO.', reviewed_by: 'usr_admin' } };
  const stored = { ...base, tax_basis: { note: 'No tax on PO.', source: 'staff_review', reviewed_by: 'usr_admin' } };
  assert.equal(orderApprovalFingerprint(submitted), orderApprovalFingerprint(stored));
  // Unchanged for orders already stored in jsonb order, so existing approvals still match.
  assert.equal(orderApprovalFingerprint({ ...base, tax_basis: { note: 'a', source: 'b', reviewed_by: 'c' } }), 'cf86c55b56f1e2399f76440e4ee0912190b9bcb79b2176ea55f8298a7da4568d');
});
