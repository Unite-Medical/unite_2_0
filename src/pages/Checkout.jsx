import {trackFunnel} from '../lib/funnelTelemetry.js';
import {useEffect,useState} from 'react';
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
import {postWorkspace} from '../lib/workspaceRequest.js';
import {checkoutPlacementRequest,refreshedShippingOption,reviewDeadline,reviewedPricesChanged,reviewTimeRemaining} from '../lib/checkoutReview.js';
import '../styles/workspace.css';
export function Checkout(){
 useSEO({title:'Checkout',noindex:true});const navigate=useNavigate(),session=auth.use(),cart=useCart(),orgId=session?.org_id||'__none__';
 const addresses=db.useTable('addresses',{where:{org_id:orgId}}),methods=db.useTable('account_payment_methods',{where:{org_id:orgId}}),org=db.useRow('organizations',orgId);
 const [addressChoice,setAddress]=useState(null),[payment,setPayment]=useState(''),[po,setPo]=useState(''),[estimate,setEstimate]=useState(null),[option,setOption]=useState(''),[pending,setPending]=useState(null),[error,setError]=useState('');
 const [refreshIssue,setRefreshIssue]=useState(null);
 const [placementAttempt,setPlacementAttempt]=useState(null);
 const preferred=(addresses.find(a=>a.is_default)||(addresses.length===1?addresses[0]:null))?.id||'';
 const address=addressChoice??preferred;
 const [idempotencyKey]=useState(()=>crypto.randomUUID());const allowed=commerceAccessFor(session,org).can_order;
 const request={ship_to_address_id:address,payment_method:payment,po_number:po.trim(),lines:cart.items.map(i=>({sku:i.sku,qty:i.qty}))};
 const key=JSON.stringify(request);const current=(placementAttempt||estimate?.input===key)?estimate:null;const selected=current?.options.find(o=>o.id===option);
 const busy=Boolean(pending);
 const reviewLocked=busy||Boolean(placementAttempt);
 const issue=refreshIssue?.review===current?refreshIssue.reason:null;
 const pricesChanged=current&&reviewedPricesChanged(current.lines,cart.items);
 const blocked=Boolean(issue)&&!placementAttempt;
 const blockingReason=issue==='expired'?'This review expired.':'Prices or order details changed after this review.';
 const actionNote=placementAttempt
  ? 'We couldn’t confirm whether your order went through. Your details are locked so you can resend the same order. If we find the original order, we’ll show it instead of creating a duplicate.'
  : blocked?`${blockingReason} Refresh your review before placing your order.`:'';
 const canReview=!reviewLocked&&address&&payment&&po.trim();
 useEffect(()=>{
  if(!current)return;
  const timer=setTimeout(()=>setRefreshIssue({review:current,reason:'expired'}),reviewTimeRemaining(current.deadline));
  return ()=>clearTimeout(timer);
 },[current]);
 async function review(){
  setPending('review');setError('');
  try{
   const r=await postWorkspace('/api/orders/estimate',request);
   if(!r.estimate.lines?.length)throw new Error('Could not load reviewed prices. Try again.');
   const deadline=reviewDeadline(r.estimate);
   const valid=reviewTimeRemaining(deadline)>0;
   const shipping=refreshedShippingOption(r.estimate.options,selected);
   const feedback=current&&valid
    ? shipping.changed
      ? `Review refreshed. Your shipping option changed${shipping.option?` to ${shipping.option.label}`:''}.`
      : 'Review refreshed.'
    : '';
   const fresh={...r.estimate,input:key,deadline,feedback};
   setEstimate(fresh);
   setRefreshIssue(valid?null:{review:fresh,reason:'expired'});
   setOption(shipping.option?.id||'');
   trackFunnel('shipping_zip_entered');
  }catch(e){setError(e.message);}finally{setPending(null);}
 }
 async function place(){
  if(busy)return;
  const expired=current&&!reviewTimeRemaining(current.deadline);
  const payload=checkoutPlacementRequest({attempt:placementAttempt,request,idempotencyKey,estimate:current,selected,blocked:issue||expired});
  if(!payload){
   if(expired)setRefreshIssue({review:current,reason:'expired'});
   return;
  }
  setPending(placementAttempt?'resubmit':'place');setError('');
  try{
   const r=await placeCustomerOrder(payload);
   trackFunnel('order_created');cartStore.clear();
   if(payload.payment_method==='card'&&r.order?.payment_url){window.location.assign(r.order.payment_url);return;}
   navigate(`/orders/${r.order.id}/confirmed`);
  }catch(e){
   if(e.code&&(e.status===400||(e.status===409&&!['idempotency_conflict','order_creation_conflict'].includes(e.code))))setPlacementAttempt(null);
   else setPlacementAttempt(payload);
   if(e.code==='refresh_shipping_and_tax')setRefreshIssue({review:current,reason:reviewTimeRemaining(current.deadline)?'changed':'expired'});
   else setError(e.message.replaceAll('_',' '));
  }finally{setPending(null);}
 }
 return <><Nav/><main id="main" className="um-workspace" style={{maxWidth:960}}><header className="ws-header"><div><h1>Checkout</h1><p>Confirm your delivery details, review the total, then place your order.</p></div><Link to="/cart">Back to cart</Link></header>{!allowed?<section className="ws-card"><p>Your company account must be approved for ordering.</p><Link to="/quote">Request a quote</Link></section>:!cart.items.length&&!placementAttempt?<p className="ws-empty">Your cart is empty. <Link to="/catalog">Browse products</Link></p>:<>
 <section className="ws-card"><h2>1. Delivery and payment</h2><div className="ws-grid"><label>Ship to<select value={address} onChange={e=>setAddress(e.target.value)} disabled={reviewLocked}><option value="">Choose an address</option>{addresses.map(a=><option key={a.id} value={a.id}>{a.label||a.name||'Saved address'} · {a.line1}, {a.city} {a.zip}</option>)}</select></label><label>Payment<select value={payment} onChange={e=>setPayment(e.target.value)} disabled={reviewLocked}><option value="">Choose payment</option>{methods.filter(m=>m.status==='active').map(m=><option key={m.id} value={m.method}>{METHOD_LABEL[m.method]||m.method}</option>)}</select></label><label>Customer PO number<input value={po} onChange={e=>setPo(e.target.value)} disabled={reviewLocked} required/></label></div>{payment==='card'&&<p className="ws-note">Card payments add a 3% processing fee. You’ll enter your card on Stripe’s secure page after placing the order.</p>}<p>ACH is payable before release. Pay-later terms require prior approval.</p><Link to="/account/settings">Manage delivery details</Link></section>
 <section className="ws-card">
  <h2>2. Review shipping and total</h2>
  <ul className="ws-list">{(current?.lines||cart.items).map(i=><li className="ws-row ws-checkout-line" key={i.sku}><span><strong>{i.name}</strong><span className="ws-muted">Qty {i.qty}{current&&<> · {fmt.money(i.unit_price)} each</>}</span></span><span>{fmt.money(current?i.ext_price:i.unit_price*i.qty)}</span></li>)}</ul>
  <p>Review current prices, shipping and applicable tax before placing your order. If we can’t calculate shipping yet, Unite will review it before you can place your order.</p>
  <div role="status">
   {!issue&&pending!=='review'&&current?.feedback&&<p>{current.feedback}</p>}
   {!issue&&pricesChanged&&<p className="ws-note">Your prices have changed. The prices shown here are what you’ll pay for the items.</p>}
   {!selected&&blocked&&<div className="ws-error" id="checkout-review-note">{actionNote}</div>}
  </div>
  {!placementAttempt&&(!blocked||!selected)&&<button className={blocked?'ws-button primary':'ws-button'} disabled={!canReview} aria-describedby={blocked?'checkout-review-note':undefined} onClick={review}>{pending==='review'?'Refreshing…':current?'Refresh review':'Get shipping and tax'}</button>}
  <div role="alert">{!selected&&error&&<div className="ws-error">{error} <Link to="/contact">Ask Unite for help</Link></div>}</div>
  {current&&<>{!issue&&<p>Valid until {new Date(current.expires_at).toLocaleTimeString()}.</p>}{current.options.map((o,i)=><label className="ws-row" key={o.id}><span><input type="radio" name="shipping" checked={option===o.id} onChange={()=>{setOption(o.id);trackFunnel('rate_selected');}} disabled={reviewLocked||Boolean(issue)}/>{o.label}{i===0?' · Lowest available rate':''}</span><span>{fmt.money(o.freight)}</span></label>)}</>}
 </section>
 <section className={selected?'ws-card':undefined}>
  {selected&&<>
   <h2>3. {blocked?'Review your total':placementAttempt?'Order submission':'Place your order'}</h2>
   <p>Shipping and handling: {fmt.money(selected.freight)} · Tax: {fmt.money(selected.tax)}{selected.card_surcharge>0&&<> · Card processing fee (3%): {fmt.money(selected.card_surcharge)}</>}</p>
   <p className="ws-count">{issue==='expired'?'Expired total: ':issue?'Previous total: ':''}{fmt.money(selected.total)}</p>
   {!blocked&&!placementAttempt&&selected.total>10000&&<p className="ws-note">This order will wait for Damon’s approval before payment setup and fulfillment.</p>}
  </>}
  <div role="status">{selected&&actionNote&&<div className={blocked?'ws-error':'ws-note'} id="checkout-action-note">{actionNote}</div>}</div>
  <div role="alert">{selected&&error&&<div className="ws-error">{error} <Link to="/contact">Ask Unite for help</Link></div>}</div>
  {selected&&(blocked
   ? <button className="ws-button primary" disabled={!canReview} aria-describedby="checkout-action-note" onClick={review}>{pending==='review'?'Refreshing…':'Refresh review'}</button>
   : <button className="ws-button primary" disabled={busy} aria-describedby={placementAttempt?'checkout-action-note':undefined} onClick={place}>{pending==='resubmit'?'Resubmitting…':pending==='place'?'Submitting…':placementAttempt?'Resubmit order':payment==='card'?'Place order and pay by card':'Place order'}</button>)}
 </section>
 </>}</main></>;
}
