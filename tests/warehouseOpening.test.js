import test from 'node:test';
import assert from 'node:assert/strict';
import {planOpeningCount,planStockRecord,countPostingWrites,inventorySnapshot} from '../api/_lib/warehouseMobile.js';
import {loadWarehouseProducts} from '../api/_lib/wms.js';
const inventory={id:'i',sku:'SKU',warehouse_id:'w',on_hand:100,reserved:0};
const product={id:'p',sku:'SKU',name:'Product',lot_tracking:'required',expiration_tracking:'required'};
const session={user_id:'u',role:'warehouse_manager'};
const bins=[{id:'a',warehouse_id:'w'},{id:'b',warehouse_id:'w'},{id:'foreign',warehouse_id:'other'}];
const line=(bin,lot,units)=>({bin_id:bin,lot_number:lot,expiration_date:'2028-01-01',cases:0,eaches:units});
const body=()=>({confirmed:true,whole_sku_confirmed:true,reason:'Initial count',snapshot:inventorySnapshot(inventory,[]),idempotency_key:'opening-test-001',allocations:[line('a','LOT1',60),line('b','LOT2',35)]});
const plan=(changes={},extra={})=>planOpeningCount({body:{...body(),...changes},session,inventory,lots:[],product,bins,...extra});
test('opening worksheet reconciles total once and creates distinct physical lots atomically',()=>{
 const result=plan();assert.equal(result.ok,true);assert.equal(result.record.units,95);assert.equal(result.record.variance,-5);
 const posted=countPostingWrites(result.record,inventory,[],session,product);assert.equal(posted.ok,true);
 assert.equal(posted.writes.find(w=>w.table==='inventory').data.on_hand,95);
 const lots=posted.writes.filter(w=>w.table==='lots');assert.deepEqual(lots.map(l=>l.data.qty_remaining),[60,35]);assert.notEqual(lots[0].data.id,lots[1].data.id);
 const move=posted.writes.find(w=>w.table==='stock_movements').data;assert.equal(move.qty_delta,-5);assert.equal(move.lot_id,null);
 assert.equal(posted.writes.find(w=>w.table==='warehouse_counts').before,result.record);
 assert.equal(posted.writes.find(w=>w.table==='warehouse_counts').data.posted_lot_ids.length,2);
});
test('opening worksheet rejects duplicates, invalid scope, stale data and incomplete evidence',()=>{
 for(const change of [{confirmed:false},{whole_sku_confirmed:false},{allocations:[]},{snapshot:'stale'},{allocations:[line('a','SAME',10),line('a','SAME',20)]},{allocations:[line('foreign','L',10)]},{allocations:[line('a','',10)]},{allocations:[line('a','L',-10)]},{allocations:[{...line('a','L',10),expiration_date:'2028-02-31'}]}])assert.equal(plan(change).ok,false,JSON.stringify(change));
 assert.equal(plan({}, {lots:[{id:'l',product_sku:'SKU',warehouse_id:'w'}]}).ok,false);
});
test('opening approval preserves restrictions and detects concurrent stock changes',()=>{
 const record=plan().record;
 assert.equal(countPostingWrites(record,inventory,[],{role:'warehouse_operator'},product).ok,false);
 assert.equal(countPostingWrites(record,{...inventory,on_hand:200},[],session,product).ok,false);
 assert.equal(countPostingWrites({...record,units:99},inventory,[],session,product).ok,false);
 assert.equal(countPostingWrites({...record,status:'posted'},inventory,[],session,product).ok,false);
});
test('manager starts an empty stock record that the opening count then posts once',()=>{
 const products=[{id:'g',sku:'UMRA9-E02802',lot_tracking:'required',expiration_tracking:'required'},{id:'gc',sku:'UMRA9-E02802-C'}];
 const warehouses=[{id:'wh_unite',active:true},{id:'wh_old',active:false}];
 const start=(changes={},extra={})=>planStockRecord({body:{sku:'UMRA9-E02802',warehouse_id:'wh_unite',...changes},session,inventory:[],products,warehouses,...extra});
 const started=start();assert.equal(started.ok,true);
 assert.deepEqual([started.record.id,started.record.on_hand,started.record.reserved,started.record.owner_type],['inv_unite_UMRA9-E02802',0,0,'unite']);
 assert.equal(start({}, {session:{user_id:'d',role:'warehouse_operator'}}).reason,'manager_access_required');
 assert.equal(start({sku:'UMRA9-E02802-C'}).reason,'count_cases_under_pack_sku');
 assert.equal(start({sku:'NOPE'}).reason,'product_required');
 assert.equal(start({warehouse_id:'wh_old'}).reason,'warehouse_required');
 assert.equal(start({}, {inventory:[started.record]}).reason,'stock_record_exists');
 assert.equal(start({}, {inventory:[{...started.record,id:'x',owner_type:'distributor',owner_org_id:'o'}]}).ok,true);
 const inv=started.record,bin=[{id:'bin1',warehouse_id:'wh_unite'}];
 const opening=planOpeningCount({body:{confirmed:true,whole_sku_confirmed:true,reason:'Opening count',snapshot:inventorySnapshot(inv,[]),idempotency_key:'opening-genabio-01',allocations:[{bin_id:'bin1',lot_number:'LOT-A',expiration_date:'2027-11-01',cases:11,eaches:0,units_per_case:144}]},session,inventory:inv,lots:[],product:products[0],bins:bin});
 assert.equal(opening.ok,true,opening.reason);assert.equal(opening.record.units,1584);
 const posted=countPostingWrites({...opening.record,id:'cnt',status:'pending'},inv,[],session,products[0]);assert.equal(posted.ok,true,posted.reason);
 assert.equal(posted.writes.find(w=>w.table==='inventory').data.on_hand,1584);
 assert.equal(posted.writes.find(w=>w.table==='stock_movements').data.qty_delta,1584);
});
test('count snapshot survives the atomic write nonce on submission',()=>{
 const stored={...inventory,operation_nonce:'n1'},lot={id:'l1',product_sku:'SKU',warehouse_id:'w',qty_remaining:5,operation_nonce:'n2'};
 const submitted=inventorySnapshot({...stored,count_revision:1},[lot]);
 assert.equal(inventorySnapshot({...stored,count_revision:1,operation_nonce:'n3'},[{...lot,operation_nonce:'n4'}]),submitted);
 assert.notEqual(inventorySnapshot({...stored,on_hand:101,operation_nonce:'n3'},[lot]),submitted);
});

test('a catalog-only SKU can start at zero and be reconciled by a verified opening count', async () => {
  const warehouses = [{ id: 'w', active: true }];
  const products = await loadWarehouseProducts(async () => [{
    tbl: 'commerce_products',
    data: { id: 'variant', sku: 'SKU', status: 'active' },
  }]);
  const start = planStockRecord({
    body: { sku: 'SKU', warehouse_id: 'w' }, session, products, warehouses,
  });
  assert.equal(start.ok, true);
  assert.equal(start.record.on_hand, 0);
  assert.equal(start.record.reserved, 0);

  const opening = planOpeningCount({
    body: { ...body(), snapshot: inventorySnapshot(start.record, []) },
    session, inventory: start.record, product: products[0], bins,
  });
  assert.equal(opening.ok, true, opening.reason);
  assert.equal(start.record.on_hand, 0);
  const posted = countPostingWrites(opening.record, start.record, [], session, products[0]);
  assert.equal(posted.ok, true, posted.reason);
  assert.equal(posted.writes.find((write) => write.table === 'inventory').data.on_hand, 95);
});
