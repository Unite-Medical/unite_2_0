import {trackFunnel} from '../lib/funnelTelemetry.js';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {Nav} from '../components/layout/Nav.jsx';
import {useCart,cartStore} from '../store/cart.js';
import {auth} from '../lib/auth.js';
import {db} from '../lib/db.js';
import {placeCustomerOrder} from '../lib/orders.js';
import {METHOD_LABEL} from '../lib/paymentMethods.js';
import {fmt} from '../lib/format.js';
import {useSEO} from '../lib/seo.js';
import {commerceAccessFor} from '../lib/accessPolicy.js';
import {checkoutReviewFingerprint,checkoutReviewStorageKey,fetchCheckoutReview,matchesCheckoutReview,readCheckoutReview,requestCheckoutEstimate,writeCheckoutReview} from '../lib/checkoutReview.js';
import '../styles/workspace.css';
export function Checkout(){
 const session=auth.use(),reviewKey=checkoutReviewStorageKey(session);
 return <CheckoutForBuyer key={reviewKey} session={session} reviewKey={reviewKey}/>;
}
function CheckoutForBuyer({session,reviewKey}){
 useSEO({title:'Checkout',noindex:true});const navigate=useNavigate(),cart=useCart(),orgId=session?.org_id||'__none__';
 const addresses=db.useTable('addresses',{where:{org_id:orgId}}),methods=db.useTable('account_payment_methods',{where:{org_id:orgId}}),org=db.useRow('organizations',orgId);
 const [tracked,setTracked]=useState(()=>readCheckoutReview(reviewKey)),[checked,setChecked]=useState(null);
 const [addressChoice,setAddress]=useState(()=>tracked?.addressChoice??null),[payment,setPayment]=useState(()=>tracked?.payment||''),[po,setPo]=useState(''),[estimate,setEstimate]=useState(null),[option,setOption]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const preferred=(addresses.find(a=>a.is_default)||(addresses.length===1?addresses[0]:null))?.id||'';
 const address=addressChoice??preferred;
 const [idempotencyKey]=useState(()=>crypto.randomUUID());const allowed=commerceAccessFor(session,org).can_order;
 const request={ship_to_address_id:address,payment_method:payment,po_number:po.trim(),lines:cart.items.map(i=>({sku:i.sku,qty:i.qty}))};
 const fingerprint=checkoutReviewFingerprint(addresses.find(a=>a.id===address),payment,request.lines);
 const active=matchesCheckoutReview(tracked,fingerprint)?tracked:null;
 if(tracked&&addresses.length&&!active)setTracked(null);
 const status=active&&(checked?.review===active?checked.status:'checking');
 const expiresAt=checked?.review===active?checked.expiresAt:null;
 const key=JSON.stringify([request,fingerprint]);const current=estimate?.input===key&&status!=='expired'?estimate:null;const selected=current?.options.find(o=>o.id===option);
 const canEstimate=Boolean(fingerprint&&po.trim());
 const poInput=useRef(null);

 useEffect(()=>writeCheckoutReview(reviewKey,tracked),[reviewKey,tracked]);
 const updateStatus=useCallback((review,result)=>{
  if(result.status==='unavailable')setTracked(previous=>previous===review?null:previous);
  else setChecked({review,status:result.status,expiresAt:result.expires_at});
 },[]);
 const statusError=useCallback((review,error)=>{
  setChecked(previous=>previous?.review===review?previous:{review,status:'unknown'});
  setError(error.message);
 },[]);
 useEffect(()=>{
  if(!allowed||!active||status!=='checking')return;
  const controller=new AbortController();
  fetchCheckoutReview(active.reviewId,controller.signal).then(result=>{
   if(!controller.signal.aborted)updateStatus(active,result);
  },error=>{
   if(!controller.signal.aborted)statusError(active,error);
  });
  return ()=>controller.abort();
 },[allowed,active,status,updateStatus,statusError]);
 useEffect(()=>{
  if(status!=='ready'||!expiresAt)return;
  const timer=setTimeout(()=>setChecked(previous=>previous===checked?{...previous,status:'expired'}:previous),Math.max(0,Date.parse(expiresAt)-Date.now()));
  return ()=>clearTimeout(timer);
 },[status,expiresAt,checked]);

 async function refreshStatus(){
  setBusy(true);setError('');
  try{updateStatus(active,await fetchCheckoutReview(active.reviewId));}
  catch(error){statusError(active,error);}
  finally{setBusy(false);}
 }
 async function review(){
  if(!canEstimate){poInput.current?.focus();return;}
  setBusy(true);setError('');setEstimate(null);
  try{
   const result=await requestCheckoutEstimate(request);
   if(result.review_id){
    const next={reviewId:result.review_id,fingerprint,addressChoice,payment};
    setTracked(next);setChecked({review:next,status:'pending'});
   }else{
    if(status==='expired')setTracked(null);
    setEstimate({...result.estimate,input:key});setOption(result.estimate.options[0]?.id||'');trackFunnel('shipping_zip_entered');
   }
  }catch(e){setError(e.message);}finally{setBusy(false);}
 }
 async function place(){if(!selected)return;setBusy(true);setError('');try{const r=await placeCustomerOrder({...request,idempotency_key:idempotencyKey,estimate_id:current.id,shipping_option_id:selected.id,ship_method:selected.service});trackFunnel('order_created');writeCheckoutReview(reviewKey,null);cartStore.clear();if(payment==='card'&&r.order?.payment_url){window.location.assign(r.order.payment_url);return;}navigate(`/orders/${r.order.id}/confirmed`);}catch(e){setError(e.message.replaceAll('_',' '));}finally{setBusy(false);}}
 return <><Nav/><main id="main" className="um-workspace" style={{maxWidth:960}}><header className="ws-header"><div><h1>Checkout</h1><p>Confirm your delivery details, review the total, then place your order.</p></div><Link to="/cart">Back to cart</Link></header>{!allowed?<section className="ws-card"><p>Your company account must be approved for ordering.</p><Link to="/quote">Request a quote</Link></section>:!cart.items.length?<p className="ws-empty">Your cart is empty. <Link to="/catalog">Browse products</Link></p>:<>
 <section className="ws-card"><h2>1. Delivery and payment</h2><div className="ws-grid"><label>Ship to<select value={address} onChange={e=>setAddress(e.target.value)} disabled={busy}><option value="">Choose an address</option>{addresses.map(a=><option key={a.id} value={a.id}>{a.label||a.name||'Saved address'} · {a.line1}, {a.city} {a.zip}</option>)}</select></label><label>Payment<select value={payment} onChange={e=>setPayment(e.target.value)} disabled={busy}><option value="">Choose payment</option>{methods.filter(m=>m.status==='active').map(m=><option key={m.id} value={m.method}>{METHOD_LABEL[m.method]||m.method}</option>)}</select></label><label>Customer PO number<input ref={poInput} value={po} onChange={e=>setPo(e.target.value)} disabled={busy} required/></label></div>{payment==='card'&&<p className="ws-note">Card payments add a 3% processing fee. You’ll enter your card on Stripe’s secure page after placing the order.</p>}<p>ACH is payable before release. Pay-later terms require prior approval.</p><Link to="/account/settings">Manage delivery details</Link></section>
 <section className="ws-card"><h2>2. Review shipping and total</h2><ul className="ws-list">{cart.items.map(i=><li className="ws-row" key={i.sku}><span>{i.qty} × {i.name}</span><span>{fmt.money(i.unit_price*i.qty)}</span></li>)}</ul><p>Review current prices, shipping and applicable tax before placing your order. Mixed cartons or missing package data need a packing review.</p>
 {active?<PackingReviewStatus status={status} expiresAt={expiresAt} busy={busy} canEstimate={canEstimate} loaded={Boolean(current)} onCheck={refreshStatus} onEstimate={review}/>:<button className="ws-button" disabled={busy||!canEstimate} onClick={review}>{busy?'Working…':'Get shipping and tax'}</button>}
 {error&&<div role="alert" className="ws-error">{error} <Link to="/contact">Ask Unite for help</Link></div>}{current&&<><p>Valid until {new Date(current.expires_at).toLocaleTimeString()}.</p>{current.options.map((o,i)=><label className="ws-row" key={o.id}><span><input type="radio" name="shipping" checked={option===o.id} onChange={()=>{setOption(o.id);trackFunnel('rate_selected');}} disabled={busy}/>{o.label}{i===0?' · Lowest available rate':''}</span><span>{fmt.money(o.freight)}</span></label>)}</>}</section>
 {selected&&<section className="ws-card"><h2>3. Place your order</h2><p>Shipping and handling: {fmt.money(selected.freight)} · Tax: {fmt.money(selected.tax)}{selected.card_surcharge>0&&<> · Card processing fee (3%): {fmt.money(selected.card_surcharge)}</>}</p><p className="ws-count">{fmt.money(selected.total)}</p>{selected.total>10000&&<p className="ws-note">This order will wait for Damon’s approval before payment setup and fulfillment.</p>}<button className="ws-button primary" disabled={busy} onClick={place}>{busy?'Submitting…':payment==='card'?'Place order and pay by card':'Place order'}</button></section>}
 </>}</main></>;
}

function PackingReviewStatus({status,expiresAt,busy,canEstimate,loaded,onCheck,onEstimate}){
 const ready=status==='ready',expired=status==='expired',checking=status==='checking',pending=status==='pending';
 const needsEstimate=(ready&&!loaded)||expired;
 return <div className={`ws-packing-status${expired?' is-expired':''}`}>
  <div role="status">
   <h3>{ready?'Packing review ready':expired?'Packing review expired':pending?'Packing review pending':checking?'Checking packing review':'Packing review status unavailable'}</h3>
   <p>{ready?<>Unite approved your packing review.{expiresAt&&<> Your estimate is valid until <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})}</time>.</>}</>
    :expired?'The approved shipping and tax estimate has expired. Request a fresh estimate to continue.'
    :pending?'Unite is reviewing how to pack your order before confirming shipping and tax.'
    :checking?'Looking up your saved review.':'Try checking the status again.'}</p>
   {needsEstimate&&!canEstimate&&<p>Enter your customer PO number to continue.</p>}
  </div>
  {needsEstimate?<button className="ws-button primary" disabled={busy} onClick={onEstimate}>{expired?'Request fresh estimate':'Load shipping and tax'}</button>
   :!ready&&<button className="ws-button" disabled={busy||checking} onClick={onCheck}>Check status</button>}
 </div>;
}
