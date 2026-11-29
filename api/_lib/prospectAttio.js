import {attioRecordPayload} from './prospectBuilder.js';
import {domain} from './prospectCrm.js';

const API='https://api.attio.com/v2';
async function attioRequest(path,{method='GET',body,fetcher=fetch}={}){
 if(!process.env.ATTIO_API_KEY)throw new Error('ATTIO_API_KEY is not configured.');
 const response=await fetcher(API+path,{method,headers:{Authorization:`Bearer ${process.env.ATTIO_API_KEY}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(`Attio request failed (HTTP ${response.status}): ${String(result?.message||result?.error?.message||'Please check Attio permissions and attributes.').slice(0,180)}`);
 return result;
}
const recordId=result=>result?.data?.id?.record_id||result?.data?.id||result?.data?.record_id;
async function query(object,filter){return attioRequest(`/objects/${object}/records/query`,{method:'POST',body:{filter,limit:1}});}
async function upsert(object,lead,options){
 const domainValue=domain(lead.website),filter=object==='companies'&&domainValue?{domains:{domain:{$eq:domainValue}}}:object==='people'&&lead.email?{email_addresses:{email_address:{$eq:lead.email}}}:null;
 if(object==='companies'&&!domainValue)throw new Error('A company website domain is required to match the Attio company.');
 const payload=attioRecordPayload(lead,{...options,object}),found=filter?(await query(object,filter)).data?.[0]:null,id=found?.id?.record_id;
 const result=found?await attioRequest(`/objects/${object}/records/${id}`,{method:'PATCH',body:payload}):await attioRequest(`/objects/${object}/records`,{method:'POST',body:payload});
 return recordId(result)||id;
}
export async function loadAttioCompanies(){
 if(!process.env.ATTIO_API_KEY)return [];
 const records=[];let cursor;
 for(let page=0;page<10;page++){const result=await attioRequest('/objects/companies/records/query',{method:'POST',body:{limit:100,...(cursor?{cursor}:{})}});for(const record of result.data||[]){const values=record.values||{},name=values.name?.[0]?.value||values.name?.value||'',domains=[...(values.domains||[]),...(values.websites||[]),...(values.website||[])].map(x=>x.domain||x.website||x.value).filter(Boolean),emails=Object.entries(values).filter(([key])=>/email/i.test(key)).flatMap(([,value])=>(Array.isArray(value)?value:[value]).map(item=>item.email_address||item.email||item.value||'')).filter(value=>/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value));records.push({name,company:name,domain:domains[0]||'',website:domains[0]?`https://${domains[0]}`:'',email:emails[0]||''});}cursor=result.next_cursor;if(!cursor)break;}
 return records;
}
async function findOrCreateList(title){
 let cursor,found;
 for(let page=0;page<5&&!found;page++){const result=await attioRequest('/lists?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''));found=(result.data||[]).find(x=>x.name===title);cursor=result.next_cursor;if(!cursor)break;}
 if(found)return found.id?.list_id||found.id;
 const result=await attioRequest('/lists',{method:'POST',body:{data:{name:title,parent_object:'companies',workspace_access:'full-access'}}});
 return result.data?.id?.list_id||result.data?.id;
}
async function addCompanyToList(listId,recordIdValue){
 const result=await attioRequest(`/lists/${listId}/entries`,{method:'PUT',body:{data:{parent_record_id:recordIdValue}}});
 return result.data?.id?.entry_id||result.data?.id;
}
export async function pushLeadToAttio(lead,{listTitle,ownerEmail='jacobe@unitemedical.net',mode='Autopilot'}={}){
 if(!['jacobe@unitemedical.net','damon@unitemedical.net'].includes(ownerEmail))throw new Error('Choose Jacobe or Damon as the lead owner.');
 if(!['Autopilot','Autonomous'].includes(mode))throw new Error('Choose a valid lead mode.');
 const companyId=await upsert('companies',lead,{ownerEmail,mode});
 let personId='';
 if(lead.email)personId=await upsert('people',lead,{companyId});
 const listId=await findOrCreateList(String(listTitle||'Prospects').slice(0,140));
 await addCompanyToList(listId,companyId);
 return {companyId,personId,listId};
}
