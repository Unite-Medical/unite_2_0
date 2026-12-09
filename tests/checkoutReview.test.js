import test from 'node:test';
import assert from 'node:assert/strict';
import {neonConfig} from '@neondatabase/serverless';
import estimate from '../api/orders/estimate.js';
import {createSessionToken} from '../api/_lib/auth.js';
import {estimateBinding} from '../api/_lib/checkoutEstimate.js';
import {applyAccountBootstrap} from '../src/lib/accountBootstrap.js';
import {db} from '../src/lib/db.js';
import {checkoutReviewFingerprint,checkoutReviewStorageKey,matchesCheckoutReview,readCheckoutReview,requestCheckoutEstimate,writeCheckoutReview} from '../src/lib/checkoutReview.js';
import {postWorkspace} from '../src/lib/workspaceRequest.js';

const orgId='fixture-org',otherOrg='other-org',buyer='buyer',viewer='viewer',owner='owner';
const reviewId=char=>'packing_'+char.repeat(64);
const email=id=>id+'@example.invalid';
const now=new Date('2026-12-01T10:00:00Z');
const past='2026-12-01T09:00:00.000Z',future='2026-12-01T11:00:00.000Z';

function databaseFixture(t){
 const env={SESSION_SECRET:'fixture-signing-key-not-for-production',DATABASE_URL:'postgres://fixture:fixture@fixture.invalid/db'};
 for(const [key,value] of Object.entries(env)){
  const previous=process.env[key];
  process.env[key]=value;
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
 }
 t.mock.timers.enable({apis:['Date'],now});
 const contextReads=[],reviewReads=[];
 const reviews={
  [reviewId('1')]:{customer_id:orgId,status:'pending',draft:{private:'address'},reason:'staff notes'},
  [reviewId('2')]:{customer_id:orgId,status:'approved',estimate_id:'ready',binding:'same',reviewed_by:'staff-id'},
  [reviewId('3')]:{customer_id:orgId,status:'approved',estimate_id:'expired',binding:'same'},
  [reviewId('4')]:{customer_id:otherOrg,status:'pending'},
  [reviewId('5')]:{customer_id:orgId,status:'approved',estimate_id:'foreign',binding:'same'},
 };
 const estimates={
  ready:{customer_id:orgId,binding:'same',expires_at:future,options:[{shipping_evidence:'internal'}]},
  expired:{customer_id:orgId,binding:'same',expires_at:past},
  foreign:{customer_id:otherOrg,binding:'same',expires_at:future},
 };
 const originalFetch=neonConfig.fetchFunction;
 t.after(()=>{neonConfig.fetchFunction=originalFetch;});
 neonConfig.fetchFunction=async (_url,{body})=>{
  const {query,params}=JSON.parse(body);
  const [first,second]=params;
  const table=/tbl='([^']+)'/.exec(query)?.[1];
  if(query.includes('FROM um_rows r')){
   reviewReads.push(params);
   assert.match(query,/r\.data->>'customer_id'=\$2/);
   assert.match(query,/e\.data->>'customer_id'=r\.data->>'customer_id'/);
   assert.match(query,/e\.data->>'binding'=r\.data->>'binding'/);
   const row=reviews[first],linked=estimates[row?.estimate_id];
   const expires=linked?.customer_id===row?.customer_id&&linked?.binding===row?.binding?linked?.expires_at:null;
   const values=row?.customer_id===second?[[row.status,expires]]:[];
   return Response.json({fields:[{name:'status',dataTypeID:25},{name:'expires_at',dataTypeID:25}],rows:values});
  }
  contextReads.push(table);
  let data;
  if(table==='profiles'&&[buyer,viewer,owner].includes(first))data={id:first,email:email(first),role:'customer',org_id:orgId,status:'active'};
  else if(table==='organizations'&&first===orgId)data={id:orgId,status:'active',approval_status:'approved'};
  else if(table==='organization_users'&&second===orgId)data={user_id:first,org_id:orgId,status:'active',role:first};
  else assert.fail(`Unexpected fixture query: ${query}`);
  return Response.json({fields:[{name:'data',dataTypeID:3802}],rows:[[JSON.stringify(data)]]});
 };
 return {contextReads,reviewReads};
}

async function get(url,user=buyer){
 const headers=user?{authorization:'Bearer '+createSessionToken({user_id:user,role:'customer',org_id:orgId,email:email(user)})}:{};
 const res={headers:{},setHeader(name,value){this.headers[name]=value;},end(body){this.body=JSON.parse(body);}};
 await estimate({method:'GET',url:'/api/orders/estimate'+url,headers},res);
 assert.equal(res.headers['Cache-Control'],'no-store, private');
 return {status:res.statusCode,body:res.body};
}

test('GET projects only buyer-safe pending, ready and expired status',async t=>{
 const {reviewReads}=databaseFixture(t);
 for(const [char,status,expires_at,user] of [['1','pending',null,buyer],['2','ready',future,owner],['3','expired',past,buyer],['5','expired',null,buyer]]){
  const id=reviewId(char);
  assert.deepEqual(await get('?review_id='+id,user),{status:200,body:{ok:true,review_id:id,status,...(expires_at?{expires_at}:{})}});
  assert.deepEqual(reviewReads.at(-1),[id,orgId]);
 }
});

test('GET enforces authentication and buyer authority before reading a review',async t=>{
 const {contextReads,reviewReads}=databaseFixture(t);
 const url='?review_id='+reviewId('1');
 assert.deepEqual(await get(url,null),{status:401,body:{error:'authentication_required'}});
 assert.deepEqual(contextReads,[]);
 assert.deepEqual(await get(url,viewer),{status:403,body:{error:'buyer_authority_required'}});
 assert.deepEqual(reviewReads,[]);
});

test('GET returns identical errors for foreign and missing reviews and rejects malformed IDs',async t=>{
 const {reviewReads}=databaseFixture(t);
 const notFound={status:404,body:{error:'packing_review_not_found'}};
 assert.deepEqual(await get('?review_id='+reviewId('4')),notFound);
 assert.deepEqual(await get('?review_id='+reviewId('0')),notFound);
 for(const query of ['', '?review_id=bad', '?review_id='+reviewId('1')+'&review_id='+reviewId('2')]){
  assert.deepEqual(await get(query),{status:400,body:{error:'invalid_review_id'}});
 }
 assert.equal(reviewReads.length,2);
});

test('only the checkout request helper preserves the manual-review 422',async t=>{
 let response,status;
 const request={ship_to_address_id:'destination',lines:[{sku:'a',qty:1}]};
 const mocked=t.mock.method(globalThis,'fetch',async ()=>Response.json(response,{status}));
 status=422;
 response={error:'shipping_review_requested',review_id:reviewId('1'),detail:'internal'};
 assert.deepEqual(await requestCheckoutEstimate(request),{ok:false,error:response.error,review_id:response.review_id});
 assert.equal(mocked.mock.calls[0].arguments[0],'/api/orders/estimate');
 assert.deepEqual(JSON.parse(mocked.mock.calls[0].arguments[1].body),request);
 await assert.rejects(postWorkspace('/api/orders/estimate',request),/Your shipping and tax review is queued/);
 response={error:'shipping_review_requested'};
 await assert.rejects(requestCheckoutEstimate(request),/Your shipping and tax review is queued/);
 status=401;
 response={error:'authentication_required'};
 await assert.rejects(requestCheckoutEstimate(request),/Please sign in again/);
 status=200;
 response={ok:true,estimate:{id:'estimate'}};
 assert.deepEqual(await requestCheckoutEstimate(request),response);
});

test('checkout review storage is scoped to buyer and org and invalidates changed checkout fingerprints',t=>{
 const data=new Map();
 const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
  getItem:key=>data.get(key)??null,
  setItem:(key,value)=>data.set(key,value),
  removeItem:key=>data.delete(key),
 }});
 t.after(()=>{if(original)Object.defineProperty(globalThis,'sessionStorage',original);else delete globalThis.sessionStorage;});
 const address={id:'destination',line1:'100 Demo Ave',zip:'02110'};
 const lines=[{sku:'a',qty:1},{sku:'b',qty:2}];
 const fingerprint=checkoutReviewFingerprint(address,'ach',lines);
 const review={reviewId:reviewId('1'),fingerprint,addressChoice:null,payment:'ach'};
 const session={user_id:buyer,org_id:orgId};
 const key=checkoutReviewStorageKey(session);
 writeCheckoutReview(key,review);
 const restored=readCheckoutReview(key);
 assert.deepEqual(restored,review);
 assert.equal(matchesCheckoutReview(restored,checkoutReviewFingerprint(address,'ach',lines)),true);
 assert.equal(readCheckoutReview(checkoutReviewStorageKey({...session,user_id:owner})),null);
 assert.equal(readCheckoutReview(checkoutReviewStorageKey({...session,org_id:otherOrg})),null);
 assert.equal(readCheckoutReview(checkoutReviewStorageKey(null)),null);
 for(const invalid of [
  checkoutReviewFingerprint({...address,id:'other-address'},'ach',lines),
  checkoutReviewFingerprint({...address,zip:'02111'},'ach',lines),
  checkoutReviewFingerprint(address,'card',lines),
  checkoutReviewFingerprint(address,'ach',[{sku:'a',qty:3},lines[1]]),
  checkoutReviewFingerprint(address,'ach',lines.slice(1)),
  checkoutReviewFingerprint(address,'ach',[]),
 ]){
  assert.equal(matchesCheckoutReview(restored,invalid),false);
 }
 writeCheckoutReview(key,null);
 assert.equal(readCheckoutReview(key),null);
});

test('changing the default address invalidates an estimate binding and saved review',t=>{
 const address={id:'test-address-revision',org_id:orgId,line1:'100 Demo Ave',zip:'02110',is_default:true,updated_at:past};
 const updated={...address,is_default:false,updated_at:future};
 const lines=[{sku:'a',qty:1,unit_price:15}];
 const order={customer_id:orgId,payment_method:'ach'};
 t.after(()=>db.remove('addresses',address.id));
 applyAccountBootstrap({addresses:[address]});
 const saved={reviewId:reviewId('1'),fingerprint:checkoutReviewFingerprint(db.get('addresses',address.id),'ach',lines)};
 applyAccountBootstrap({addresses:[address]});
 assert.equal(matchesCheckoutReview(saved,checkoutReviewFingerprint(db.get('addresses',address.id),'ach',lines)),true);
 applyAccountBootstrap({addresses:[updated]});
 assert.notEqual(estimateBinding({order,lines,address}),estimateBinding({order,lines,address:updated}));
 assert.equal(db.get('addresses',address.id).updated_at,future);
 assert.equal(matchesCheckoutReview(saved,checkoutReviewFingerprint(db.get('addresses',address.id),'ach',lines)),false);
 assert.equal(matchesCheckoutReview(saved,checkoutReviewFingerprint({...updated,is_default:true},'ach',lines)),false);
});
