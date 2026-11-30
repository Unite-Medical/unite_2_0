import { domain } from './prospectCrm.js';
import { enrichmentSpec } from './prospectExa.js';
import {assembleSearchInput,buildSearchQuery} from '../../src/lib/prospectQuery.js';
export {assembleSearchInput,buildSearchQuery};

export const TOP_STATES = ['GA','FL','NJ','NY','PA','CA','SC','MD','NC','MI','TX'];
export const SOCIAL_DOMAINS = new Set(['linkedin.com','facebook.com','instagram.com','x.com','twitter.com','youtube.com','tiktok.com']);
const GENERIC_EMAIL_DOMAINS = new Set(['gmail.com','yahoo.com','hotmail.com','outlook.com','aol.com','icloud.com','live.com','msn.com','comcast.net','att.net','sbcglobal.net','me.com']);
const DOMAIN_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const PROSPECT_TEMPLATES = [
  {name:'DME / O&P suppliers',query:'Independent DMEPOS suppliers dispensing ankle, knee, and back braces and walking boots, with 5–200 staff; exclude national chains Apria, Lincare, and AdaptHealth.',criteria:['Dispenses ankle, knee, or back braces','Dispenses walking boots','Independent supplier, not Apria, Lincare, or AdaptHealth'],states:TOP_STATES},
  {name:'Retail & quick commerce',query:'Grocery, convenience, quick-commerce chains, and regional pharmacies selling OTC tests, masks, and gloves; 10+ stores.',criteria:['Sells OTC tests, masks, or gloves','Operates at least 10 stores'],states:TOP_STATES},
  {name:'Physician practices',query:'Podiatry, orthopedic, sports medicine, spine, and pain practices with in-office DME and at least two providers.',criteria:['Podiatry, orthopedic, sports medicine, spine, or pain practice','Provides in-office DME','Has at least two providers'],states:TOP_STATES},
  {name:'Health systems',query:'Acute-care hospitals and health systems with orthopedic or emergency departments and a vendor-registration process.',criteria:['Acute-care hospital or health system','Has an orthopedic or emergency department','Has a vendor-registration process'],states:TOP_STATES},
];

export const ENRICHMENT_LIBRARY = [
  {title:'Buying contact',description:'Find a publicly named buying contact and title. Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'Business email',description:'Find a publicly listed business email for the buying contact. Cite the source and return "Not found" rather than guessing.',format:'email'},
  {title:'Business phone',description:'Find the main business phone number. Cite the source and return "Not found" rather than guessing.',format:'phone'},
  {title:'Product fit',description:'Describe public evidence that this organization uses or sells orthopedic braces, walking boots, or related medical supplies. Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'Segment',description:'Classify the organization as a DME supplier, retailer, physician practice, health system, or other. Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'Medicare DMEPOS accreditation',description:'Determine whether the supplier has Medicare DMEPOS accreditation (yes/no). Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'GPO affiliation',description:'Identify GPO affiliation (Vizient, Premier, HealthTrust, other). Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'Bed count',description:'Find the number of beds. Cite the source and return "Not found" rather than guessing.',format:'number'},
  {title:'Number of locations',description:'Find the number of operating locations. Cite the source and return "Not found" rather than guessing.',format:'number'},
  {title:'NPI',description:'Find the organization National Provider Identifier (NPI). Cite the source and return "Not found" rather than guessing.',format:'text'},
  {title:'Vendor/supplier portal URL',description:'Find the public vendor or supplier registration portal URL. Cite the source and return "Not found" rather than guessing.',format:'url'},
  {title:'LinkedIn company URL',description:'Find the official LinkedIn company page URL. Cite the source and return "Not found" rather than guessing.',format:'url'},
  {title:'Main product lines',description:'List the organization’s main relevant product lines. Cite the source and return "Not found" rather than guessing.',format:'text'},
];

export function fitGrade(evaluations=[]) {
  if(!evaluations.length)return 'C';
  const satisfied=evaluations.filter(item=>item.satisfied==='yes').length;
  if(satisfied===evaluations.length)return 'A';
  return satisfied>=Math.ceil(evaluations.length/2)?'B':'C';
}

export function validateEnrichmentSelection(enrichments=[]) {
  if(!Array.isArray(enrichments)||enrichments.length>10)throw new Error('Choose no more than 10 enrichment columns.');
  return enrichments.map(enrichmentSpec);
}

const addDomain=(set,value,{email=false}={})=>{
  const raw=String(value||'').trim();
  const d=domain(email?raw.split('@').pop():raw);
  if(d&&DOMAIN_NAME.test(d)&&!SOCIAL_DOMAINS.has(d)&&!GENERIC_EMAIL_DOMAINS.has(d))set.add(d);
};
export function exclusionDomainSet({customers=[],attioCompanies=[],leads=[],dnc=[],uploaded=[]}={}) {
  const result=new Set();
  const records=[...customers,...attioCompanies,...leads,...dnc];
  for(const record of records){
    addDomain(result,record.email,{email:true});
    addDomain(result,record.website);
    addDomain(result,record.domain);
    addDomain(result,record.web_url);
    addDomain(result,record.primary_domain);
  }
  for(const value of uploaded)addDomain(result,value);
  return result;
}

export function attioRecordPayload(lead,{ownerEmail='jacobe@unitemedical.net',mode='Autopilot',object='companies',companyId=''}={}) {
  if(object==='people'){
    const [firstName,...lastName]=String(lead.contact_name||'').trim().split(/\s+/);
    const first=firstName||lead.email||lead.company,last=lastName.join(' ');
    const values={name:{first_name:first,last_name:last,full_name:[first,last].filter(Boolean).join(' ')}};
    if(lead.email)values.email_addresses=[{email_address:lead.email}];
    if(companyId)values.company=[{target_object:'companies',target_record_id:companyId}];
    return {data:{values}};
  }
  const values={name:[{value:lead.company}],domains:[{domain:domain(lead.website)}]};
  if(ownerEmail)values.lead_owner_email=[{value:ownerEmail}];
  if(mode)values.lead_mode=[{value:mode}];
  return {data:{values}};
}
