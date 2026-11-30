import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import {__TABLES} from '../src/lib/db.js';
import {CLIENT_SYNC_TABLES} from '../src/lib/syncTables.js';
import {NON_SERVICE_HIDDEN_PREFIXES,NON_SERVICE_HIDDEN_TABLES,projectSyncPage} from '../api/_lib/syncPage.js';
const cutoff='2026-09-09T05:00:00.000Z';
test('sync pagination retains timestamp precision and counts every row exactly once',()=>{
 const rows=Array.from({length:501},(_,i)=>({tbl:'products',id:String(i),data:{id:String(i)},updated_at:'2026-09-09T04:00:00.123Z',cursor_at:'2026-09-09 04:00:00.123456+00'}));
 const first=projectSyncPage(rows,{cutoff});assert.equal(first.tables.products.length,500);
 assert.deepEqual(JSON.parse(Buffer.from(first.next_cursor,'base64url').toString()),{cutoff,at:rows[499].cursor_at,table:'products',id:'499'});
 const last=projectSyncPage(rows.slice(500),{cutoff});assert.equal(last.next_cursor,null);assert.equal(last.latest,cutoff);assert.equal(last.tables.products[0].id,'500');
});
test('sync never sends credential before-images or activation tokens to admin browsers',()=>{
 const rows=['profiles','activation_tokens','staging_before_images'].map(tbl=>({tbl,id:tbl,data:{id:tbl,password_hash:'secret',password_salt:'secret'},updated_at:cutoff,cursor_at:cutoff}));
 const result=projectSyncPage(rows,{cutoff});assert.deepEqual(result.tables,{profiles:[{id:'profiles'}]});
});
test('financial BI snapshots stay out of browser raw-sync caches',()=>{
 const rows=[{tbl:'business_reports',id:'r',data:{id:'r',private_accounting:true},updated_at:cutoff,cursor_at:cutoff}];
 assert.deepEqual(projectSyncPage(rows,{cutoff}).tables,{});
 assert.equal(projectSyncPage(rows,{cutoff,serviceAccess:true}).tables.business_reports.length,1);
});
test('non-service hidden tables and prefixes are exported and still filtered from sync pages',()=>{
 const expectedTables=['business_reports','welllink_requests','organization_merge_audits','auth_login_limits','telemetry_limits','staging_before_images','activation_tokens','commerce_agent_sessions','commerce_agent_requests'];
 assert.deepEqual([...NON_SERVICE_HIDDEN_TABLES].sort(),[...expectedTables].sort());
 assert.deepEqual(NON_SERVICE_HIDDEN_PREFIXES,['commerce_','bi_']);
 const rows=[...NON_SERVICE_HIDDEN_TABLES,'commerce_hidden_test','bi_hidden_test'].map(tbl=>({tbl,id:tbl,data:{id:tbl},updated_at:cutoff,cursor_at:cutoff}));
 assert.deepEqual(projectSyncPage(rows,{cutoff}).tables,{});
 assert.equal(Object.values(projectSyncPage(rows,{cutoff,serviceAccess:true}).tables).flat().length,rows.length);
});
test('db table registry matches the shared client sync list',()=>assert.deepEqual(__TABLES,CLIENT_SYNC_TABLES));
test('non-service sync keeps client tables and drops tables outside the browser store',()=>{
 const rows=['products','bi_records','ap_intake_queue','commerce_secret','business_reports','unrecognized_table'].map(tbl=>({tbl,id:tbl,data:{id:tbl},updated_at:cutoff,cursor_at:cutoff}));
 assert.deepEqual(projectSyncPage(rows,{cutoff}).tables,{products:[{id:'products'}]});
 assert.deepEqual(Object.keys(projectSyncPage(rows,{cutoff,serviceAccess:true}).tables).sort(),['ap_intake_queue','bi_records','business_reports','commerce_secret','products','unrecognized_table']);
});
test('sync pages stop at the byte budget but always make progress',()=>{
 const rows=Array.from({length:10},(_,i)=>({tbl:'orders',id:String(i),data:{id:String(i),note:'x'.repeat(1000)},updated_at:cutoff,cursor_at:cutoff}));
 const page=projectSyncPage(rows,{cutoff,pageSize:9,maxBytes:3500});
 assert.equal(page.row_count,3);assert.ok(page.next_cursor);
 assert.equal(projectSyncPage(rows,{cutoff,pageSize:9,maxBytes:10}).row_count,1);
 assert.equal(projectSyncPage(rows.slice(0,9),{cutoff,pageSize:9}).next_cursor,null);
});
