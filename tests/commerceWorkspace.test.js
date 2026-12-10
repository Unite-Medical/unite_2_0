import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolveSchedulePrice,validateCommercePatch,summarize,readCommerce} from '../api/_lib/commerceWorkspace.js';
const product={variant_id:'v1',retail:100};
const fixed={id:'fixed',name:'Customer agreement',status:'active',rows:[{id:'f',variant_id:'v1',status:'active',minimum_quantity:1,unit_price:49}]};
const volume={id:'volume',name:'Volume',status:'active',rows:[{id:'v',variant_id:'v1',status:'active',minimum_quantity:10,unit_price:40}]};
test('agreed customer price takes precedence without stacking or quantity dependence',()=>{assert.equal(resolveSchedulePrice(product,100,[fixed,volume]).unit_price,49);assert.equal(resolveSchedulePrice(product,1,[fixed,volume]).unit_price,49);assert.equal(resolveSchedulePrice(product,10,[volume]).unit_price,40);assert.equal(resolveSchedulePrice(product,1,[volume]).unit_price,100);});
test('held pricing and unrelated variants never leak to a customer',()=>{assert.equal(resolveSchedulePrice(product,100,[{...fixed,status:'held'},volume]).unit_price,40);assert.equal(resolveSchedulePrice({...product,variant_id:'v2'},100,[fixed,volume]).unit_price,100);assert.throws(()=>resolveSchedulePrice(product,0,[fixed]));});
test('new shipment readiness requires recipient and company and SKU',()=>{assert.throws(()=>validateCommercePatch('orders',{revision:0,shipping_address:{address1:'A'},lines:[]},{workflow_state:'ready'}),/recipient/);const address={recipient:'A',company:'B',address1:'C',city:'D',zip:'E',country:'US'};assert.throws(()=>validateCommercePatch('orders',{revision:0,shipping_address:address,lines:[{quantity:1}]},{workflow_state:'ready'}),/SKUs/);assert.equal(validateCommercePatch('orders',{revision:0,shipping_address:address,lines:[{sku:'s',quantity:1}]},{workflow_state:'ready'}).workflow_state,'ready');});
test('cannot modify source evidence, role or imported accounting balances',()=>{for(const patch of [{source:{}},{role:'admin'},{financial_status:'paid'},{refund_liability:15}])assert.throws(()=>validateCommercePatch('orders',{id:'1'},patch));assert.throws(()=>validateCommercePatch('customers',{id:'1'},{tax_exempt:'yes'}));});
test('editing a draft updates total while historical financial evidence stays intact',()=>{const lines=[{id:'1',quantity:2,unit_price:10},{id:'2',quantity:3,unit_price:99,removed:true}];assert.equal(validateCommercePatch('orders',{id:'1',revision:1,total:99,shipping:5,tax:1},{lines}).total,26);assert.equal(validateCommercePatch('orders',{id:'1',revision:1,total:99,historical:true},{lines}).total,99);});
test('one default address, positive active prices and known product required',()=>{assert.throws(()=>validateCommercePatch('customers',{id:'1'},{addresses:[{id:'1',is_default:true},{id:'2',is_default:true}]}));assert.throws(()=>validateCommercePatch('pricing',{id:'1'},{rows:[{id:'1',unit_price:0,minimum_quantity:1,status:'active',variant_id:'v'}]}));assert.throws(()=>validateCommercePatch('pricing',{id:'1'},{rows:[{id:'1',unit_price:9,minimum_quantity:1,status:'active'}]}));});
test('customer table omits raw source and detailed address book',()=>{const r=summarize('customers',{id:'1',addresses:[{id:'a',is_default:true}],source:{private:'x'},events:['event']});assert.equal(r.source,undefined);assert.equal(r.addresses,undefined);assert.equal(r.default_address.id,'a');});
const file=new URL('../api/_data/commerce-snapshot.json',import.meta.url);const hasSource=existsSync(file);const rows=hasSource?JSON.parse(readFileSync(file,'utf8')).rows:[];
test('migration accounts for full source collections and stable unique IDs',{skip:!hasSource},()=>{assert.equal(rows.filter(r=>r.table==='commerce_customers').length,571);assert.equal(rows.filter(r=>r.table==='commerce_orders').length,2052);assert.equal(new Set(rows.map(r=>r.table+':'+r.id)).size,rows.length);const schedules=rows.filter(r=>r.table==='commerce_price_lists'&&r.data.kind==='SparkLayer');assert.equal(schedules.length,35);assert.equal(schedules.reduce((n,r)=>n+r.data.rows.length,0),2540);});
test('Damon decisions preserve known open work and close old refund liabilities',{skip:!hasSource},()=>{const order=n=>rows.find(r=>r.table==='commerce_orders'&&r.data.number===n).data;assert.equal(order('#1057').workflow_state,'archived');assert.notEqual(order('#2879').workflow_state,'archived');assert.notEqual(order('#2568').workflow_state,'archived');assert.match(order('#3021').review_note,/12/);assert.equal(order('#2343').refund_liability,0);assert.match(order('#2965').review_note,/contradictory/);});
test('Synergy rows retain source pack prices; pending customers not activated',{skip:!hasSource},()=>{const synergy=rows.find(r=>r.table==='commerce_price_lists'&&r.id==='synergy-medical').data;assert.equal(synergy.rows.length,26);assert.ok(synergy.rows.some(r=>r.unit_price===678.9));assert.ok(rows.filter(r=>r.table==='commerce_customers').every(r=>r.data.approval_status==='review_required'));});
test('store order fulfillment follows the warehouse order: shipped, partly shipped, and never overrides cancelled or imported orders',async()=>{
 const {shipmentFulfillment,withShipmentFulfillment}=await import('../api/_lib/commerceWorkspace.js');
 const o={id:'c1',operational_order_id:'UM-1',fulfillment_status:'unfulfilled'};
 assert.equal(shipmentFulfillment(o,'shipped').fulfillment_status,'fulfilled');
 assert.equal(shipmentFulfillment({...o,workflow_state:'ready'},'shipped').workflow_state,'complete');
 assert.equal(shipmentFulfillment({...o,workflow_state:'ready'},'partially_shipped').workflow_state,'ready');
 assert.equal(shipmentFulfillment({...o,workflow_state:'archived'},'shipped').workflow_state,'archived');
 assert.equal(shipmentFulfillment({...o,fulfillment_status:undefined},'partially_shipped').fulfillment_status,'partial');
 assert.equal(shipmentFulfillment(o,'inventory_reserved'),o);
 assert.equal(shipmentFulfillment({...o,fulfillment_status:'cancelled'},'shipped').fulfillment_status,'cancelled');
 assert.equal(shipmentFulfillment({id:'h',fulfillment_status:'unfulfilled'},'shipped').fulfillment_status,'unfulfilled');
 let calls=0;const sql=async(strings,...values)=>{calls++;assert.deepEqual(values,[['UM-1']]);return [{id:'UM-1',status:'shipped'}];};
 assert.deepEqual((await withShipmentFulfillment(sql,[o,{id:'h'},{...o,id:'c2'}])).map(r=>r.fulfillment_status),['fulfilled',undefined,'fulfilled']);
 assert.equal(calls,1);assert.deepEqual(await withShipmentFulfillment(async()=>{throw new Error('no query expected');},[{id:'h'}]),[{id:'h'}]);
});
test('printed invoice Bill to falls back to the invoice customer name before the internal ID',()=>{
 assert.match(readFileSync('src/pages/InvoicePrint.jsx','utf8'),/org\?\.name \|\| invoice\.customer_name \|\| invoice\.customer_id/);
 assert.match(readFileSync('src/lib/documents.js','utf8'),/order\?\.customer_name \|\| invoice\.customer_name \|\| invoice\.customer_id/);
});
test('Show selected applies the same warehouse fulfillment as the orders list',()=>{
 assert.match(readFileSync('api/admin/commerce-workspace.js','utf8'),/list_selected[^\n]*withShipmentFulfillment\(sql,data\.rows\)/);
});

test('The Orders list filters and sorts on the warehouse order’s shipped state, not only the stored value',async()=>{
 let text='',params=[];const sql=async(strings,...values)=>{text=strings.join('?');params=values;return [];};
 await readCommerce(sql,{kind:'orders',fulfillment:'fulfilled',sort:'fulfillment_status',dir:'asc'});
 assert.match(text,/LEFT JOIN um_rows o ON \?='orders' AND o\.tbl='orders' AND o\.deleted=false AND o\.id=r\.data->>'operational_order_id'/);
 assert.match(text,/o\.data->>'status' IN \('shipped','partially_shipped'\) AND COALESCE\(r\.data->>'fulfillment_status',''\) IN \('','unfulfilled','partial'\)/);
 assert.equal(params[0],'orders');
 assert.doesNotMatch(text,/\b(UPDATE|INSERT|DELETE)\b/);
});
