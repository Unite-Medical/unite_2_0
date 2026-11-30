import {attioRecordPayload} from './prospectBuilder.js';
import {domain} from './prospectCrm.js';

const API='https://api.attio.com/v2';
async function attioRequest(path,{method='GET',body,fetcher=fetch}={}){
 if(!process.env.ATTIO_API_KEY)throw new Error('ATTIO_API_KEY is not configured.');
 const response=await fetcher(API+path,{method,headers:{Authorization:`Bearer ${process.env.ATTIO_API_KEY}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(`Attio request failed (HTTP ${response.status}): ${String((result?.message||result?.error?.message||'Please check Attio permissions and attributes.')+(result?.validation_errors?.length?' '+result.validation_errors.map(e=>(e.path||[]).join('.')+': '+e.message).join('; '):'')).slice(0,300)}`);
 return result;
}
const recordId=result=>result?.data?.id?.record_id||result?.data?.id||result?.data?.record_id;
async function query(object,filter,fetcher){return attioRequest(`/objects/${object}/records/query`,{method:'POST',body:{filter,limit:1},fetcher});}
async function upsert(object,lead,options,fetcher){
 const domainValue=domain(lead.website),filter=object==='companies'&&domainValue?{domains:{domain:{$eq:domainValue}}}:object==='people'&&lead.email?{email_addresses:{email_address:{$eq:lead.email}}}:null;
 if(object==='companies'&&!domainValue)throw new Error('A company website domain is required to match the Attio company.');
 const payload=attioRecordPayload(lead,{...options,object}),found=filter?(await query(object,filter,fetcher)).data?.[0]:null,id=found?.id?.record_id;
 const fields=object==='companies'?['lead_owner_email','lead_mode']:['company'];
 const safePayload={data:{values:Object.fromEntries(fields.filter(field=>Object.hasOwn(payload.data.values,field)).map(field=>[field,payload.data.values[field]]))}};
 const result=found?await attioRequest(`/objects/${object}/records/${id}`,{method:'PATCH',body:safePayload,fetcher}):await attioRequest(`/objects/${object}/records`,{method:'POST',body:payload,fetcher});
 return recordId(result)||id;
}
function hasAttributeValue(value){
 if(Array.isArray(value))return value.some(hasAttributeValue);
 if(value&&typeof value==='object')return Object.values(value).some(hasAttributeValue);
 return String(value??'').trim()!=='';
}
export async function loadAttioCompanies({fetcher=fetch}={}){
 if(!process.env.ATTIO_API_KEY)return [];
 const records=[];
 for(let page=0;page<10;page++){
  const offset=page*500,result=await attioRequest('/objects/companies/records/query',{method:'POST',body:{limit:500,offset},fetcher}),pageRecords=result.data||[];
  for(const record of pageRecords){
   const values=record.values||{},orderCount=Number(values.order_count?.[0]?.value??values.order_count?.value??0),lifetimeSpend=Number(values.lifetime_spend?.[0]?.currency_value??values.lifetime_spend?.currency_value??0);
   if(!(orderCount>0)&&!(lifetimeSpend>0)&&!hasAttributeValue(values.unite_customer_ids))continue;
   const name=values.name?.[0]?.value||values.name?.value||'',domains=[...(values.domains||[]),...(values.websites||[]),...(values.website||[])].map(x=>x.domain||x.website||x.value).filter(Boolean),emails=Object.entries(values).filter(([key])=>/email/i.test(key)&&key.toLowerCase()!=='lead_owner_email').flatMap(([,value])=>(Array.isArray(value)?value:[value]).map(item=>item.email_address||item.email||item.value||'')).filter(value=>/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value)).filter(value=>{const emailDomain=value.slice(value.lastIndexOf('@')+1).toLowerCase();return emailDomain!=='unitemedical.net'&&!emailDomain.endsWith('.unitemedical.net');});
   records.push({name,company:name,domain:domains[0]||'',website:domains[0]?`https://${domains[0]}`:'',email:emails[0]||''});
  }
  if(pageRecords.length<500)break;
 }
 return records;
}
export const listSlug=title=>(String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40)||'prospects')+'_'+Date.now().toString(36);
async function findOrCreateList(title,fetcher){
 let cursor,found;
 for(let page=0;page<5&&!found;page++){const result=await attioRequest('/lists?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{fetcher});found=(result.data||[]).find(x=>x.name===title);cursor=result.next_cursor;if(!cursor)break;}
 if(found)return found.id?.list_id||found.id;
 const result=await attioRequest('/lists',{method:'POST',body:{data:{name:title,api_slug:listSlug(title),parent_object:'companies',workspace_access:'full-access',workspace_member_access:[]}},fetcher});
 return result.data?.id?.list_id||result.data?.id;
}
async function addCompanyToList(listId,recordIdValue,fetcher){
 const result=await attioRequest(`/lists/${listId}/entries`,{method:'PUT',body:{data:{parent_record_id:recordIdValue,parent_object:'companies',entry_values:{}}},fetcher});
 return result.data?.id?.entry_id||result.data?.id;
}
export async function pushLeadToAttio(lead,{listTitle,ownerEmail='jacobe@unitemedical.net',mode='Autopilot',fetcher=fetch}={}){
 if(!['jacobe@unitemedical.net','damon@unitemedical.net'].includes(ownerEmail))throw new Error('Choose Jacobe or Damon as the lead owner.');
 if(!['Autopilot','Autonomous'].includes(mode))throw new Error('Choose a valid lead mode.');
 const companyId=await upsert('companies',lead,{ownerEmail,mode},fetcher);
 let personId='';
 if(lead.email)personId=await upsert('people',lead,{companyId},fetcher);
 const listId=await findOrCreateList(String(listTitle||'Prospects').slice(0,140),fetcher);
 await addCompanyToList(listId,companyId,fetcher);
 return {companyId,personId,listId};
}
