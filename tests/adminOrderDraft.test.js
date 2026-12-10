import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {normalizeAdminDraft,draftSubmissionIssues,planAdminOrderSubmission} from '../api/_lib/adminOrderDraft.js';
import {buildOrderInvoice,postOrderInvoice} from '../api/_lib/orderAccounting.js';
const actor={user_id:'test-admin',email:'damon@unitemedical.net',role:'admin'};
const customer={id:'c1',name:'Test customer',email:'test@example.test',status:'active',terms:'due_on_receipt'};
const products=[{id:'p1',variant_id:'v1',name:'Test item',sku:'SKU1',retail:100,cost:40,status:'active'}];
const schedules=[{id:'s1',name:'Agreement',status:'active',rows:[{id:'tier1',variant_id:'v1',minimum_quantity:1,unit_price:80,status:'active'},{id:'tier2',variant_id:'v1',minimum_quantity:10,unit_price:65,status:'active'}]}];
const input={id:'12345678-1234-1234-1234-123456789012',customer_id:'c1',lines:[{id:'l1',product_id:'p1',quantity:2,unit_price:.01}],shipping:10,shipping_confirmed:true,tax:0,tax_confirmed:true,shipping_address:{recipient:'Test customer',address1:'1 Test St',city:'Test',province:'NY',zip:'10001',country:'US'}};
const draft=(patch={},extra={})=>normalizeAdminDraft({input:{...input,...patch},customer,products,schedules,actor,...extra});
test('server prices override supplied price and respond to quantity tiers',()=>{assert.equal(draft().total,170);assert.equal(draft({lines:[{...input.lines[0],quantity:10}]}).total,660);});
test('manual prices retain authority without requiring catalog cost',()=>{assert.throws(()=>draft({lines:[{...input.lines[0],manual_price:true,unit_price:50}]},{actor:{role:'admin',email:'someone@example.test'}}),/approval/);assert.equal(draft({discount_percent:10},{products:[{...products[0],cost:null}]}).pricing_issues.length,0);assert.equal(draft({lines:[{...input.lines[0],manual_price:true,unit_price:50}]}).total,110);});
test('missing shipping, tax and invalid credit terms cannot become live orders',()=>{const incomplete=draft({shipping_confirmed:false,tax_confirmed:false});assert.equal(draftSubmissionIssues(incomplete,customer).length,2);assert.throws(()=>planAdminOrderSubmission(incomplete,customer,actor),/shipping/);assert.throws(()=>draft({payment_method:'net30'}),/terms/);});
test('historical or submitted orders are immutable through draft editor',()=>{for(const existing of [{historical:true},{draft:false}])assert.throws(()=>draft({}, {existing}),/unsubmitted/);});
test('submission carries matching totals, address and stable IDs to operations, finance and outbox',()=>{const a=planAdminOrderSubmission(draft(),customer,actor),b=planAdminOrderSubmission(draft(),customer,actor);assert.equal(a.order.id,b.order.id);assert.equal(a.invoice.order_id,a.order.id);assert.equal(a.job.order_id,a.order.id);assert.equal(a.invoice.amount,a.order.total);assert.equal(a.address.id,a.order.ship_to_address_id);assert.equal(a.address.line1,'1 Test St');assert.equal(a.items[0].qty,2);assert.equal(a.items[0].unfulfilled_quantity,2);assert.equal(a.order.status,'pending_approval');assert.equal(a.order.approval.status,'pending');assert.equal(a.source.draft,false);assert.equal(a.order.payment_status,'unpaid');assert.equal(a.job.status,'awaiting_approval');});
const plan=()=>planAdminOrderSubmission(draft(),customer,actor);
const mapping={customer_id:'42',items:{SKU1:'9'},shipping_item_id:'10'};
test('QuickBooks invoice matches total and fails closed on absent customer or item mapping',()=>{const {order,items}=plan();const invoice=buildOrderInvoice(order,items,mapping);assert.equal(invoice.Line.reduce((s,l)=>s+l.Amount,0),170);assert.equal(invoice.CustomerRef.value,'42');assert.equal(invoice.EmailStatus,'NotSet');assert.throws(()=>buildOrderInvoice(order,items,{...mapping,items:{}}),/Match every product/);assert.throws(()=>buildOrderInvoice({...order,total:171},items,mapping),/total/);});
const context = {realmId: '1', environment: 'sandbox', accessToken: 'fake'};
const qboResponse = data => ({ok: true, json: async () => data});

test('QuickBooks retry reuses a legacy invoice without creating or renumbering it', async () => {
 const {order, items} = plan();
 const payload = buildOrderInvoice(order, items, mapping);
 const number = 'UM-' + createHash('sha256').update(order.id).digest('hex').slice(0, 16).toUpperCase();
 const calls = [];
 const result = await postOrderInvoice({
  order, items, mapping, context, legacyOutcomeUnknown: true,
  fetchImpl: async (url, options) => {
   calls.push(options.method);
   assert.match(new URL(url).searchParams.get('query'), new RegExp(number));
   return qboResponse({QueryResponse: {Invoice: [{
    Id: '12', DocNumber: number, PrivateNote: payload.PrivateNote,
    CustomerRef: payload.CustomerRef, TotalAmt: 170, Balance: 170,
   }]}});
  },
 });
 assert.equal(result.id, '12');
 assert.equal(result.doc_number, number);
 assert.deepEqual(calls, ['GET']);
});

test('QuickBooks assigns the invoice number and retries send the same request', async () => {
 const {order, items} = plan();
 const attempts = [];
 const posts = [];
 const options = {
  order, items, mapping, context, prepareCreate: async attempt => attempts.push(attempt),
  fetchImpl: async (url, request) => {
   if (url.includes('/query?')) return qboResponse({QueryResponse: {}});
   if (url.includes('/preferences?')) {
    return qboResponse({Preferences: {SalesFormsPrefs: {CustomTxnNumbers: false}}});
   }
   assert.equal(request.method, 'POST');
   assert.equal(attempts.length, posts.length + 1);
   posts.push({url, body: request.body});
   if (posts.length === 1) throw new Error('Lost response after create');
   return qboResponse({Invoice: {Id: '12', DocNumber: '40459', TotalAmt: 170, Balance: 170}});
  },
 };
 await assert.rejects(() => postOrderInvoice(options), /Lost response/);
 const result = await postOrderInvoice(options);
 assert.equal(result.doc_number, '40459');
 assert.equal(result.id, '12');
 assert.deepEqual(posts[0], posts[1]);
 assert.deepEqual(attempts[0], attempts[1]);
 assert.equal(new URL(posts[0].url).searchParams.get('requestid'), attempts[0].request_id);
 assert.match(attempts[0].request_id, /^[a-f0-9]{40}$/);
 const body = JSON.parse(posts[0].body);
 assert.equal(Object.hasOwn(body, 'DocNumber'), false);
 assert.equal(body.EmailStatus, 'NotSet');
});

test('QuickBooks skips creation when automatic numbering is unconfirmed or an old attempt is unresolved', async () => {
 const {order, items} = plan();
 for (const [legacyOutcomeUnknown, preference, expectedStatus] of [
  [false, true, 'numbering_setup_required'],
  [false, undefined, 'numbering_setup_required'],
  [true, false, 'invoice_review_required'],
 ]) {
  const calls = [];
  await assert.rejects(() => postOrderInvoice({
   order, items, mapping, context, legacyOutcomeUnknown,
   fetchImpl: async (url, request) => {
    assert.equal(request.method, 'GET');
    calls.push(url);
    if (url.includes('/query?')) return qboResponse({QueryResponse: {}});
    return qboResponse({Preferences: {SalesFormsPrefs: {CustomTxnNumbers: preference}}});
   },
  }), {status: expectedStatus});
  assert.equal(calls.length, legacyOutcomeUnknown ? 1 : 2);
 }
});

test('QuickBooks preserves a provider invoice reference for an amount or numbering problem', async () => {
 const {order, items} = plan();
 for (const [number, total, expectedStatus] of [
  ['40459', 171, 'invoice_review_required'],
  ['UM-OTHER', 170, 'numbering_review'],
  ['40458', 170, 'numbering_review'],
  ['100000', 170, 'numbering_review'],
  [undefined, 170, 'numbering_review'],
 ]) {
  await assert.rejects(() => postOrderInvoice({
   order, items, mapping, context,
   fetchImpl: async (url, options) => {
    if (options.method === 'POST') return qboResponse({Invoice: {Id: '12', DocNumber: number, TotalAmt: total}});
    if (url.includes('/query?')) return qboResponse({QueryResponse: {}});
    return qboResponse({Preferences: {SalesFormsPrefs: {CustomTxnNumbers: false}}});
   },
  }), error => error.status === expectedStatus && error.invoice.id === '12' && error.invoice.doc_number === number);
 }
});

test('missing cost permits creation at the entered selling price without cost mutation',()=>{
 const patch={lines:[{...input.lines[0],manual_price:true,unit_price:43.89,quantity:400}]};
 for(const cost of [null,undefined,0,'',NaN,-1]){
  const catalog=[{...products[0],cost}],before=structuredClone(catalog);
  const approved=draft(patch,{products:catalog,allowPricingReview:true});
  assert.equal(approved.subtotal,17556);assert.equal(approved.total,17566);
  assert.equal(approved.lines[0].pricing_source,'Approved manual price');
  assert.deepEqual(approved.pricing_issues,[]);
  assert.equal(approved.lines[0].pricing_approval.gross_margin,null);
  assert.equal(approved.lines[0].pricing_approval.cost_available,false);
  const plan=planAdminOrderSubmission(approved,customer,actor);
  assert.equal(plan.order.subtotal,17556);assert.equal(plan.items[0].unit_price,43.89);
  assert.equal(plan.items[0].pricing_approval.approved_by,actor.email);
  assert.equal(plan.source.draft,false);assert.deepEqual(catalog,before);
  assert.equal(draft(patch,{products:catalog}).pricing_issues.length,0);
 }
});
test('missing cost does not skip shipping tax address or unauthorized pricing checks',()=>{
 const patch={lines:[{...input.lines[0],manual_price:true,unit_price:43.89,quantity:400}],shipping_confirmed:false,tax_confirmed:false};
 const pending=draft(patch,{products:[{...products[0],cost:null}]});
 assert.deepEqual(draftSubmissionIssues(pending,customer),['Confirm the shipping charge.','Review and confirm tax.']);
 assert.throws(()=>planAdminOrderSubmission(pending,customer,actor),/shipping.*tax/);
 assert.throws(()=>planAdminOrderSubmission({...pending,shipping_address:{}},customer,actor),/shipping address/);
 for(const role of ['admin','sales','customer','finance'])assert.throws(()=>draft(patch,{products:[{...products[0],cost:null}],actor:{role,email:'other@example.test'}}),/approval/);
});
test('retaining an existing agreed price is not new pricing even with no imported cost',()=>{
 const result=draft({lines:[{...input.lines[0],manual_price:true,unit_price:80}]},{products:[{...products[0],cost:null}]});
 assert.equal(result.pricing_issues.length,0);assert.equal(result.lines[0].pricing_source,'Agreement');
});
test('review drafts do not bypass authority, margin or malformed-price checks',()=>{
 const patch={lines:[{...input.lines[0],manual_price:true,unit_price:50}]};
 const jacobe={role:'sales',email:'jacobe@unitemedical.net'};
 const pending=draft(patch,{actor:jacobe,allowPricingReview:true});
 assert.match(pending.pricing_issues[0],/Damon.*35%/);
 assert.throws(()=>draft(patch,{actor:jacobe}),/Damon/);
 assert.match(draft(patch,{actor:{role:'admin',email:'other@example.test'},allowPricingReview:true}).pricing_issues[0],/Jacobe/);
 for(const value of [0,-1,'',null,'abc',Infinity])assert.throws(()=>draft({lines:[{...input.lines[0],manual_price:true,unit_price:value}]},{allowPricingReview:true}));
 assert.equal(draft({lines:[{...input.lines[0],manual_price:true,unit_price:'75.25'}]}).subtotal,150.5);
});

test('the customer PO date is kept only as a calendar date', () => {
  assert.equal(draft({po_date: '2026-12-01'}).po_date, '2026-12-01');
  assert.equal(draft({po_date: 'Dec 1'}).po_date, '');
});
