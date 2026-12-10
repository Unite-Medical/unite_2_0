import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {billingChoices} from '../src/lib/billingChoices.js';
const a=(patch={})=>({recipient:'Synthetic AP',company:'Fixture Co',address1:'1 Test Rd',city:'Test',province:'GA',zip:'30000',country:'US',...patch});
test('billing picker lists saved addresses then earlier-order billing addresses without repeats',()=>{
 const choices=billingChoices({saved:[a({id:'s1',is_default:true}),a({id:'s2',address1:'2 Test Rd'}),a({id:'s3',address1:'3 Gone Rd',archived:true})],prior:[{order_number:'1002',address:a({recipient:'Synthetic  AP',address1:'1 TEST   rd '})},{order_number:'1003',address:a({address1:'9 Ledger Way'})},{order_number:'',address:a({address1:'5 Old Ln'})}]});
 assert.deepEqual(choices.map(c=>[c.address.address1,c.label]),[['1 Test Rd','Saved · Default'],['2 Test Rd','Saved'],['9 Ledger Way','Used on order 1003'],['5 Old Ln','Used on an earlier order']]);
 assert.deepEqual(billingChoices({saved:undefined,prior:undefined}),[]);
});
test('Create order offers a billing address picker and pre-fills the billing company for editing',()=>{
 const source=readFileSync(new URL('../src/pages/admin/CommerceOrderCreate.jsx',import.meta.url),'utf8');
 assert.match(source,/Choose billing address/);assert.match(source,/Same as shipping address/);
 assert.match(source,/order-drafts\?billing=1&customer_id=/);
 assert.match(source,/company:customer\?\.company\|\|''/);
});
