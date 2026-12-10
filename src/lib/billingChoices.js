const fields=['recipient','company','address1','address2','city','province','zip','country','phone'];
const choiceKey=a=>fields.map(k=>String(a?.[k]||'').trim().replace(/\s+/g,' ').toLowerCase()).join('|');
// Saved customer addresses first, then billing addresses from earlier orders, without repeats.
export function billingChoices({saved=[],prior=[]}){
 const seen=new Set(),out=[];
 for(const [address,label] of [...(saved||[]).filter(a=>!a.archived&&a.address1).map(a=>[a,a.is_default?'Saved · Default':'Saved']),...(prior||[]).map(row=>[row.address,row.order_number?'Used on order '+row.order_number:'Used on an earlier order'])]){
  const key=choiceKey(address);if(seen.has(key))continue;seen.add(key);out.push({key,address,label});
 }
 return out;
}
