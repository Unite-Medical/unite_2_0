const clean=(value,max=200)=>String(value??'').trim().slice(0,max);
const yesNo=value=>value===true||value==='yes'?'yes':value===false||value==='no'?'no':'';
export const PICKUP_TIME_ZONES=[['America/New_York','Eastern (ET)'],['America/Chicago','Central (CT)'],['America/Denver','Mountain (MT)'],['America/Phoenix','Arizona (MST)'],['America/Los_Angeles','Pacific (PT)'],['America/Anchorage','Alaska (AKT)'],['Pacific/Honolulu','Hawaii (HT)']];
export const PICKUP_TRAILERS=['53 ft dry van (tractor-trailer)','48 ft flatbed','26 ft box truck','Sprinter / cargo van','Other — see instructions'];
export const timeZoneLabel=zone=>(PICKUP_TIME_ZONES.find(([id])=>id===zone)||[zone,zone])[1]||'';
// Everything a carrier needs to collect the order, as it would appear on a BOL. The rep enters it when choosing customer pickup.
export function normalizePickupDetails(value={}){
 const v=value||{};
 return {
  address1:clean(v.address1),address2:clean(v.address2),city:clean(v.city),province:clean(v.province,60),zip:clean(v.zip,20),country:clean(v.country,60)||'US',
  hours:clean(v.hours,200),time_zone:PICKUP_TIME_ZONES.some(([id])=>id===v.time_zone)?v.time_zone:'',
  site_first_name:clean(v.site_first_name,80),site_last_name:clean(v.site_last_name,80),site_phone:clean(v.site_phone,40),site_email:clean(v.site_email,254).toLowerCase(),
  loading_dock:yesNo(v.loading_dock),appointment_required:yesNo(v.appointment_required),liftgate:yesNo(v.liftgate),
  trailer_type:PICKUP_TRAILERS.includes(v.trailer_type)?v.trailer_type:'',
  instructions:clean(v.instructions,1000),
  freight_contact_name:clean(v.freight_contact_name,120),freight_contact_email:clean(v.freight_contact_email,254).toLowerCase(),freight_contact_phone:clean(v.freight_contact_phone,40),
 };
}
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function pickupDetailIssues(value){
 const p=normalizePickupDetails(value),missing=[];
 if(!p.address1||!p.city||!p.province||!p.zip)missing.push('pickup address');
 if(!p.hours)missing.push('pickup hours');
 if(!p.time_zone)missing.push('time zone');
 if(!p.site_first_name||!p.site_last_name)missing.push('on-site contact name');
 if(!p.site_phone)missing.push('on-site contact phone');
 if(!EMAIL.test(p.site_email))missing.push('on-site contact email');
 if(!p.loading_dock)missing.push('loading dock (yes/no)');
 if(!p.appointment_required)missing.push('appointment / call-ahead (yes/no)');
 if(!p.liftgate)missing.push('liftgate (yes/no)');
 if(!p.trailer_type)missing.push('trailer type');
 if(!p.freight_contact_name)missing.push('customer freight contact name');
 if(!EMAIL.test(p.freight_contact_email))missing.push('customer freight contact email');
 return missing.length?['Complete the customer pickup details: '+missing.join(', ')+'.']:[];
}
const quoteAmount=v=>{const n=Math.round(Number(v)*100)/100;return Number.isFinite(n)&&n>=0?n:null;};
export function carrierQuoteKey(d={}){
 const a=d.shipping_address||{},n=v=>String(v??'').trim().toLowerCase();
 const lines=(Array.isArray(d.lines)?d.lines:[]).filter(l=>l?.product_id).map(l=>String(l.product_id)+'x'+Number(l.quantity)).sort();
 return [lines.join(','),n(a.address1),n(a.city),n(a.province),n(a.zip),n(a.country||'US')].join('|');
}
// A UPS quote only holds for the boxes and ship-to it was rated on, and only when Unite's warehouse ships the order.
export function carrierQuoteIssue(d={}){
 if(d.shipping_kind!=='carrier')return '';
 if(d.fulfillment_mode==='vendor_drop_ship')return 'UPS rates quote from our warehouse. For drop-ship, enter the supplier’s freight as a manual rate.';
 if(Array.isArray(d.lines)&&d.shipping_quote&&d.shipping_quote.key!==carrierQuoteKey(d))return 'The items or ship-to changed since the UPS quote. Get UPS rates again.';
 return '';
}
export function normalizeCarrierQuote(q={}){
 const cost=quoteAmount(q?.carrier_cost),charge=quoteAmount(q?.charge);
 if(cost==null||charge==null||!q?.service)throw new Error('Get UPS rates and choose a service.');
 return {carrier:String(q.carrier||'ups').slice(0,40),service:String(q.service).slice(0,80),label:String(q.label||q.service).slice(0,100),carrier_cost:cost,charge,markup_pct:quoteAmount(q.markup_pct)??20,handling:quoteAmount(q.handling)??15,package_count:Math.max(1,Math.round(Number(q.package_count)||1)),total_weight_lb:quoteAmount(q.total_weight_lb),quoted_at:String(q.quoted_at||'').slice(0,40),key:String(q.key||'').slice(0,20000)};
}
export function reviewedSalesShipping(input={}){
 const kind=input.shipping_kind||'manual';
 if(!['carrier','manual','pickup','free'].includes(kind))throw new Error('Choose a carrier rate, manual shipping, pickup or free shipping.');
 const charge=Math.round(Number(input.shipping??0)*100)/100;
 if(!Number.isFinite(charge)||charge<0||charge>100000000)throw new Error('Enter a valid shipping charge.');
 if(!['manual','carrier'].includes(kind)&&charge!==0)throw new Error('Pickup and free shipping must have a $0.00 charge.');
 const quote=kind==='carrier'?normalizeCarrierQuote(input.shipping_quote):null;
 const name=String(input.shipping_name||'').trim().slice(0,100)||quote?.label||({manual:'Manual agreed rate',pickup:'Customer pickup',free:'Free shipping'})[kind];
 return {shipping_kind:kind,shipping:charge,shipping_name:name,shipping_note:String(input.shipping_note||'').trim().slice(0,300),...(kind==='pickup'?{shipping_pickup:normalizePickupDetails(input.shipping_pickup)}:{}),...(quote?{shipping_quote:quote}:{})};
}
