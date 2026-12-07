import {postWorkspace,workspaceRequest} from './workspaceRequest.js';

const ESTIMATE_URL='/api/orders/estimate';

export function requestCheckoutEstimate(request){
 return postWorkspace(ESTIMATE_URL,request,(response,body)=>{
  if(response.status===422&&body?.error==='shipping_review_requested'&&typeof body.review_id==='string'&&body.review_id){
   return {ok:false,error:body.error,review_id:body.review_id};
  }
 });
}

export function fetchCheckoutReview(id,signal){
 return workspaceRequest(`${ESTIMATE_URL}?review_id=${encodeURIComponent(id)}`,{signal},(response,body)=>{
  if(response.status===404&&body?.error==='packing_review_not_found')return {status:'unavailable'};
 });
}

export function checkoutReviewStorageKey(session){
 return session?.org_id&&session?.user_id?`unite.checkout.review.${JSON.stringify([session.org_id,session.user_id])}`:null;
}

export function checkoutReviewFingerprint(address,payment,lines){
 if(!address||!payment||!lines.length)return null;
 const {id,line1,line2,city,state,zip,country,is_default,updated_at}=address;
 return JSON.stringify([[id,line1,line2,city,state,zip,country,is_default,updated_at],payment,lines.map(({sku,qty})=>[sku,qty])]);
}

export function matchesCheckoutReview(review,fingerprint){
 return Boolean(fingerprint&&review?.reviewId&&review.fingerprint===fingerprint);
}

export function readCheckoutReview(key){
 if(!key)return null;
 try{
  const review=JSON.parse(sessionStorage.getItem(key));
  return typeof review?.reviewId==='string'&&review.reviewId&&typeof review.fingerprint==='string'
   &&(review.addressChoice===null||typeof review.addressChoice==='string')&&typeof review.payment==='string'?review:null;
 }catch{return null;}
}

export function writeCheckoutReview(key,review){
 if(!key)return;
 try{
  if(review)sessionStorage.setItem(key,JSON.stringify(review));
  else sessionStorage.removeItem(key);
 }catch{/* Checkout works without browser storage. */}
}
