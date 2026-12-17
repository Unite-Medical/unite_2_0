import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareAgreement} from '../api/_lib/contractPreview.js';
import {buildQuickQuoteCatalog} from '../api/_lib/quickQuoteCatalog.js';
import {buildAuthoritativeOrderDraft,priceOrderLines} from '../api/_lib/commerce.js';

function example() {
  const organization = {id:'org',name:'Buyer LLC',contact_email:'buyer@example.test',status:'active',approval_status:'manual_review'};
  const customer = {id:'customer',company:'Buyer, LLC',email:'buyer@example.test'};
  const variants = ['A','B','C','D','E'].map((sku,i)=>({sku,variant_id:'v'+i,id:'id'+i,retail:40,status:'active'}));
  const products=buildQuickQuoteCatalog([],variants,[{sku:'A', variants}]);
  const rows=variants.map(({sku,variant_id},i)=>({id:'r'+i,sku,variant_id,unit_price:i<2?20:15,minimum_quantity:1,status:'active'}));
  const schedules=[{name:'Agreed',id:'p1',rows:rows.slice(2),status:'active'},{name:'Company',id:'p2',rows:rows.slice(0,2),status:'active'}];
  const lines=variants.map(({sku},i)=>({sku,qty:[8,4,1,6,3][i],unit_price:1}));
  return {organization,customer,products,schedules,lines,contractRows:[]};
}
test('two authorized schedules, five exact variants, no cross-account discount or duplicate import',()=>{
  const ex=example(), result=compareAgreement(ex);
  assert.ok(result.check);assert.equal(result.subtotal,880);assert.equal(result.proposed,390);
  const saved={...ex,contractRows:result.additions};
  const again=compareAgreement(saved);
  assert.equal(again.subtotal,390);assert.equal(again.check,null);assert.ok(again.comparison.every(l=>l.matched));
  assert.equal(priceOrderLines({...saved,requestedLines:ex.lines,organization:{id:'other'}}).subtotal,880);
  const context={organization:ex.organization,profile:{id:'u',org_id:'org',role:'customer',status:'active'},
    session:{user_id:'u',org_id:'org',role:'customer'},membership:{org_id:'org',user_id:'u',role:'owner',status:'active'}};
  const input={...saved,context,request:{lines:ex.lines,payment_method:'card',ship_to_address_id:'a',po_number:'demo'},
    paymentMethods:[{method:'card',org_id:'org',status:'active'}],addresses:[{id:'a',org_id:'org'}]};
  assert.equal(buildAuthoritativeOrderDraft(input).reason,'account_not_approved');
  context.organization={...ex.organization,approval_status:'approved'};
  const draft=buildAuthoritativeOrderDraft(input);
  assert.equal(draft.order.subtotal,again.subtotal);assert.deepEqual(draft.lines.map(l=>l.inventory_sku),ex.lines.map(l=>l.sku));
});
test('reject mismatched identity, duplicate SKU, quote-only items, stale variant, missing price and changed agreement',()=>{
  const ex=example(), base=compareAgreement(ex);
  for (const patch of [{company:'Other'},{email:'other@example.test'},{status:'archived'}]) {
    assert.equal(compareAgreement({...ex,customer:{...ex.customer,...patch}}).ok,false);
  }
  assert.equal(compareAgreement({...ex,lines:[ex.lines[0],ex.lines[0]]}).ok,false);
  assert.equal(compareAgreement({...ex,lines:[{sku:'id0',qty:1}]}).ok,false);
  assert.equal(compareAgreement({...ex,schedules:[]}).check,null);
  ex.schedules[0].rows[0].unit_price=16;
  assert.notEqual(compareAgreement(ex).check,base.check);
  assert.equal(compareAgreement({...ex,contractRows:base.additions}).check,null);
  ex.products[0].variant_id='wrong';
  assert.equal(compareAgreement(ex).check,null);
  ex.products[0].quote_only=true;
  assert.equal(compareAgreement(ex).ok,false);
});
test('active catalog wins over retired duplicate, ambiguous active SKUs are not orderable',()=>{
  const active={sku:'A',retail:10,status:'active'}, stale={...active,status:'archived'};
  assert.equal(buildQuickQuoteCatalog([],[stale,active],[active])[0].price,10);
  assert.ok(buildQuickQuoteCatalog([],[active,active],[active]).every(p=>p.quote_only));
});
