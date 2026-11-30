import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import {assembleSearchInput,buildSearchQuery,ENRICHMENT_LIBRARY,exclusionDomainSet,fitGrade,validateEnrichmentSelection,attioRecordPayload} from '../api/_lib/prospectBuilder.js';
import {pushLeadToAttio} from '../api/_lib/prospectAttio.js';
import {createDomainImport,DEFAULT_ENRICHMENTS,searchSpec} from '../api/_lib/prospectExa.js';

test('search input assembles examples, states, size, exclusions and at most five criteria',()=>{
 const form={query:'Regional DME suppliers',examples:[{name:'Example Medical',website:'example.org'}],states:['GA','FL'],minEmployees:'5',maxEmployees:'200',excludeKeywords:'national chains',criteria:['braces','boots']};
 const built=assembleSearchInput(form);assert.match(built.query,/Example Medical \(example\.org\)/);assert.match(built.query,/GA, FL/);assert.match(built.query,/5–200 employees/);assert.deepEqual(built.criteria,['braces','boots','Headquartered in or operates a location in one of these US states: GA, FL']);
 assert.equal(buildSearchQuery({...form,override:'Edited query'}),'Edited query');
});
test('selected states append the location criterion last, while searches without states omit it',()=>{
 const selected=assembleSearchInput({criteria:['Brace supplier','Independent company'],states:['GA','FL']});
 assert.deepEqual(selected.criteria,['Brace supplier','Independent company','Headquartered in or operates a location in one of these US states: GA, FL']);
 assert.deepEqual(assembleSearchInput({criteria:['Brace supplier']}).criteria,['Brace supplier']);
});
test('four must-haves plus the state location criterion make the five-criterion maximum',()=>{
 const assembled=assembleSearchInput({criteria:['one','two','three','four','five'],states:['GA']});
 assert.deepEqual(assembled.criteria,['one','two','three','four','Headquartered in or operates a location in one of these US states: GA']);
 assert.equal(assembled.criteria.length,5);
});
test('fit grade reflects satisfied criteria and preserves no-evaluation fallback',()=>{
 assert.equal(fitGrade([]),'C');assert.equal(fitGrade([{satisfied:'yes'},{satisfied:'yes'}]),'A');assert.equal(fitGrade([{satisfied:'yes'},{satisfied:'no'}]),'B');assert.equal(fitGrade([{satisfied:'no'},{satisfied:'no'},{satisfied:'yes'}]),'C');
});
test('exclusion domains normalize and deduplicate customer, lead, DNC and upload sources while ignoring social providers',()=>{
 const set=exclusionDomainSet({customers:[{email:'buyer@acme.org',website:'https://www.acme.org'}],attioCompanies:[{web_url:'https://attio.example'}],leads:[{website:'lead.example'}],dnc:[{email:'stop@blocked.example'}],uploaded:['https://upload.example/path','linkedin.com/company/nope','youtube.com/c/nope','acme.org','gmail.com','domain,company']});
 assert.deepEqual([...set].sort(),['acme.org','attio.example','blocked.example','lead.example','upload.example']);
});
test('enrichment selection uses Exa validation and enforces the ten-column limit',()=>{
 const good=Array.from({length:10},(_,i)=>({title:`Column ${i}`,description:'Cite the source and do not guess.',format:'text'}));assert.equal(validateEnrichmentSelection(good).length,10);assert.throws(()=>validateEnrichmentSelection([...good,{title:'Eleventh',description:'Cite the source and do not guess.'}]),/10/);assert.throws(()=>validateEnrichmentSelection([{description:'short'}]),/8/);assert.equal(ENRICHMENT_LIBRARY.length,13);assert.equal(DEFAULT_ENRICHMENTS.length,5);assert.ok(DEFAULT_ENRICHMENTS.every(c=>/cite the source/i.test(c.description)&&/not found/i.test(c.description)));
});
test('search spec references Exa imports by ID',()=>{
 assert.deepEqual(searchSpec({query:'Independent medical suppliers',exclude_import_id:'import_1'}).search.exclude,[{source:'import',id:'import_1'}]);
});
test('Attio payload maps company domain, person email, owner and mode without sending outreach',()=>{
 const payload=attioRecordPayload({company:'Example Medical',website:'https://www.example.org',email:'buyer@example.org'},{ownerEmail:'jacobe@unitemedical.net',mode:'Autonomous'});
 assert.deepEqual(payload.data.values.domains,[{domain:'example.org'}]);assert.deepEqual(payload.data.values.lead_owner_email,[{value:'jacobe@unitemedical.net'}]);assert.deepEqual(payload.data.values.lead_mode,[{value:'Autonomous'}]);assert.deepEqual(payload.data.values.name,[{value:'Example Medical'}]);assert.equal(payload.data.values.email_addresses,undefined);
 const person=attioRecordPayload({contact_name:'Alex Buyer',email:'buyer@example.org'},{object:'people',companyId:'company-1'});assert.deepEqual(person.data.values.name,{first_name:'Alex',last_name:'Buyer',full_name:'Alex Buyer'});assert.deepEqual(person.data.values.email_addresses,[{email_address:'buyer@example.org'}]);assert.deepEqual(person.data.values.company,[{target_object:'companies',target_record_id:'company-1'}]);
});
test('existing Attio companies receive only owner and mode updates',async()=>{
 const previous=process.env.ATTIO_API_KEY;process.env.ATTIO_API_KEY='test-attio-key';const calls=[];
 const fetcher=async(url,options)=>{calls.push({url,options});let data={};if(url.endsWith('/objects/companies/records/query'))data={data:[{id:{record_id:'company-existing'}}]};else if(url.endsWith('/objects/companies/records/company-existing'))data={data:{id:{record_id:'company-existing'}}};else if(url.includes('/lists?'))data={data:[{name:'Search',id:{list_id:'list-existing'}}]};else if(url.endsWith('/lists/list-existing/entries'))data={data:{id:{entry_id:'entry-existing'}}};else throw new Error(`Unexpected Attio request: ${url}`);return {ok:true,status:200,json:async()=>data};};
 try{
  await pushLeadToAttio({company:'A replacement name',website:'https://replacement.example'},{listTitle:'Search',fetcher});
  const patch=calls.find(call=>call.options.method==='PATCH'&&call.url.endsWith('/objects/companies/records/company-existing'));
  assert.deepEqual(JSON.parse(patch.options.body),{data:{values:{lead_owner_email:[{value:'jacobe@unitemedical.net'}],lead_mode:[{value:'Autopilot'}]}}});
 }finally{if(previous===undefined)delete process.env.ATTIO_API_KEY;else process.env.ATTIO_API_KEY=previous;}
});
test('existing Attio people receive only the company-link update',async()=>{
 const previous=process.env.ATTIO_API_KEY;process.env.ATTIO_API_KEY='test-attio-key';const calls=[];
 const fetcher=async(url,options)=>{calls.push({url,options});let data={};if(url.endsWith('/objects/companies/records/query'))data={data:[{id:{record_id:'company-existing'}}]};else if(url.endsWith('/objects/companies/records/company-existing'))data={data:{id:{record_id:'company-existing'}}};else if(url.endsWith('/objects/people/records/query'))data={data:[{id:{record_id:'person-existing'}}]};else if(url.endsWith('/objects/people/records/person-existing'))data={data:{id:{record_id:'person-existing'}}};else if(url.includes('/lists?'))data={data:[{name:'Search',id:{list_id:'list-existing'}}]};else if(url.endsWith('/lists/list-existing/entries'))data={data:{id:{entry_id:'entry-existing'}}};else throw new Error(`Unexpected Attio request: ${url}`);return {ok:true,status:200,json:async()=>data};};
 try{
  await pushLeadToAttio({company:'Current name',website:'https://current.example',contact_name:'Different Person',email:'person@current.example'},{listTitle:'Search',fetcher});
  const patch=calls.find(call=>call.options.method==='PATCH'&&call.url.endsWith('/objects/people/records/person-existing'));
  assert.deepEqual(JSON.parse(patch.options.body),{data:{values:{company:[{target_object:'companies',target_record_id:'company-existing'}]}}});
 }finally{if(previous===undefined)delete process.env.ATTIO_API_KEY;else process.env.ATTIO_API_KEY=previous;}
});
test('Exa domain import uses a CSV of company URLs and uploads it as text/csv',async()=>{
 let create,upload;const result=await createDomainImport(['acme.org','example.net'],{request:async(path,body)=>{create={path,body};return {id:'import_1',uploadUrl:'https://upload.example/presigned'};},fetcher:async(url,options)=>{upload={url,options};return {ok:true,status:200};}});
 assert.equal(create.path,'/imports');assert.equal(create.body.format,'csv');assert.equal(create.body.count,2);assert.equal(upload.url,'https://upload.example/presigned');assert.equal(upload.options.method,'PUT');assert.equal(upload.options.headers['Content-Type'],'text/csv');assert.match(upload.options.body,/^url\nhttps:\/\/acme\.org\nhttps:\/\/example\.net/);assert.equal(result.id,'import_1');
});
test('Attio list creation and entry payloads include required fields',async()=>{
 const {pushLeadToAttio}=await import('../api/_lib/prospectAttio.js');process.env.ATTIO_API_KEY='test';const calls=[];
 const fetcher=async(url,opts)=>{const body=opts.body?JSON.parse(opts.body):null;calls.push({url,method:opts.method,body});const ok=d=>({ok:true,json:async()=>d});
  if(url.includes('/records/query'))return ok({data:[]});if(url.endsWith('/objects/companies/records'))return ok({data:{id:{record_id:'co1'}}});
  if(url.includes('/lists?'))return ok({data:[]});if(url.endsWith('/lists'))return ok({data:{id:{list_id:'l1'}}});return ok({data:{id:{entry_id:'e1'}}});};
 await pushLeadToAttio({company:'Acme DME',website:'https://acme.org'},{listTitle:'Live test – DME GA/FL',fetcher});
 const list=calls.find(c=>c.url.endsWith('/lists')&&c.method==='POST').body.data;assert.match(list.api_slug,/^live_test_dme_ga_fl_[a-z0-9]+$/);assert.deepEqual(list.workspace_member_access,[]);
 const entry=calls.find(c=>c.url.endsWith('/entries')).body.data;assert.deepEqual(entry,{parent_record_id:'co1',parent_object:'companies',entry_values:{}});
});
