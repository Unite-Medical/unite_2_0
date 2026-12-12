import {operationalCustomerScope,customerInScope,draftInScope} from '../_lib/operationalScope.js';
import crypto from 'node:crypto';
import {ORDER_ENTRY_ROLES,canUseOrderAction} from '../../src/lib/operationalAccess.js';
import {readLatestOrderShipping,readPriorBillingAddresses} from '../_lib/orderShippingDefault.js';
import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../_lib/auth.js';
import {readRawBody,sendJson} from '../_lib/http.js';
import {readCommerce} from '../_lib/commerceWorkspace.js';
import {normalizeAdminDraft,draftSubmissionIssues,planAdminOrderSubmission} from '../_lib/adminOrderDraft.js';
import {accountingChoices,saveAccountingMappings} from '../_lib/orderAccountingMappings.js';
import {syncOrderAccounting} from '../_lib/orderAccounting.js';
import {loadOrderStock,planSubmissionFulfillment} from '../_lib/orderStock.js';
import {IN_STOCK_APPROVAL_POLICY,SPLIT_APPROVAL_POLICY,SUPPLIER_PO_APPROVAL_POLICY,isDamonApprovedJacobeNet30} from '../_lib/orderApproval.js';
import {normalizeDropShipDraft,shortageItems,shortagePoId,shortageShipment} from '../_lib/dropShip.js';
import {releasePaidOrder} from '../_lib/orderLifecycle.js';
import {isJacobe} from '../_lib/launchPolicy.js';
import {duplicateOf} from '../_lib/poIntake.js';
export function createOrderDraftHandler({getSql=()=>process.env.DATABASE_URL?neon(process.env.DATABASE_URL):null,authorize=authorizeLiveRequest,syncAccounting=syncOrderAccounting,scopeFor=operationalCustomerScope,loadStock=loadOrderStock,releaseOrder=releasePaidOrder}={}){
return async function handler(req,res){
 res.setHeader('Cache-Control','no-store, private');
 if(!['GET','POST'].includes(req.method))return sendJson(res,405,{error:'Method not allowed.'});
 try{
  const sql=getSql();if(!sql)return sendJson(res,503,{error:'Workspace unavailable.'});const live=await authorize(req,sql,{roles:ORDER_ENTRY_ROLES});if(!live.ok)return sendJson(res,live.reason==='authentication_required'?401:403,{error:'Sign in with an order-entry role.'});
  const scope=await scopeFor(sql,live.session,req);
  if(req.method==='GET'){
   if(req.query.customer_id){const customerId=String(req.query.customer_id);if(!customerInScope(scope,customerId))return sendJson(res,404,{error:'Customer not found in your scope.'});if(customerId.length>200)return sendJson(res,400,{error:'Choose a valid customer.'});return sendJson(res,200,{data:req.query.billing==='1'?await readPriorBillingAddresses(sql,customerId):await readLatestOrderShipping(sql,customerId)});}
   const id=String(req.query.id||''),source=await readCommerce(sql,{kind:'orders',id});if(!source||!draftInScope(scope,source,live.session))return sendJson(res,404,{error:'Order not found.'});
   const orderId=source.operational_order_id;
   const operational=orderId?(await sql`SELECT data FROM um_rows WHERE tbl='orders' AND id=${orderId} AND deleted=false`)[0]?.data:null;
   const accounting=orderId?(await sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND id=${'qbo-invoice-'+orderId} AND deleted=false`)[0]?.data:null;
   const admin=live.session.role==='admin';
   const shipmentInvoices=orderId?(await sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND deleted=false AND data->>'parent_job_id'=${'qbo-invoice-'+orderId} ORDER BY data->>'shipped_at',id`).map(({data:j})=>({label:j.shipment_label,shipped_at:j.shipped_at,total:j.total,status:j.status,invoice_number:j.invoice?.doc_number||null,invoice_url:admin?j.invoice?.url||null:null,email_status:j.invoice_email?.status||null,email_reason:admin?j.invoice_email?.reason||j.last_error||null:null,lines:j.lines})):[];
   return sendJson(res,200,{data:source,operational,accounting:admin?accounting:accounting?{status:accounting.status}:null,shipment_invoices:shipmentInvoices});
  }
  const origin=req.headers.origin;if(!origin||new URL(origin).host!==(req.headers['x-forwarded-host']||req.headers.host))return sendJson(res,403,{error:'Use the workspace to save orders.'});
  const raw=await readRawBody(req);if(raw.length>500000)throw new Error('This order is too large.');const body=JSON.parse(raw.toString('utf8'));
  if(!canUseOrderAction(live.session,body.action))return sendJson(res,403,{error:'This accounting action requires an administrator.'});
  const id=String(body.id||body.draft?.id||'');if(!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Reload the order form.');
  const existing=await readCommerce(sql,{kind:'orders',id});
  if((existing&&!draftInScope(scope,existing,live.session))||(body.draft?.customer_id&&!customerInScope(scope,body.draft.customer_id)))return sendJson(res,404,{error:'Customer or draft not found in your scope.'});
  if(body.action==='accounting_choices')return sendJson(res,200,{ok:true,choices:await accountingChoices(sql)});
  if(body.action==='save_accounting_mappings'){if(!existing)throw new Error('Order not found.');return sendJson(res,200,await saveAccountingMappings(sql,existing,body.draft,live.session));}
  if(body.action==='sync_accounting'){
   if(!existing?.operational_order_id)throw new Error('Create the order before sending it to accounting.');
   return sendJson(res,200,{ok:true,accounting:await syncAccounting(sql,existing.operational_order_id)});
  }
  if(!['preview','save','submit','stock_check'].includes(body.action))throw new Error('Unknown order action.');
  if(body.action==='submit'&&existing?.operational_order_id)return sendJson(res,200,{ok:true,data:existing,duplicate:true});
  if(existing&&Number(body.revision)!==existing.revision)throw new Error('This draft changed. Refresh before saving.');
  const input={...body.draft,id},customer=input.customer_id?await readCommerce(sql,{kind:'customers',id:String(input.customer_id)}):null;
  const products=await Promise.all([...new Set((input.lines||[]).map(l=>l.product_id))].map(id=>readCommerce(sql,{kind:'products',id:String(id)})));
  const schedules=await Promise.all((customer?.price_lists||[]).map(id=>readCommerce(sql,{kind:'pricing',id})));
  const draft=normalizeAdminDraft({input,existing,customer,products:products.filter(Boolean),schedules,actor:live.session,allowPricingReview:body.action!=='submit'});
  const issues=draftSubmissionIssues(draft,customer);
  if(body.action==='preview')return sendJson(res,200,{ok:true,data:draft,issues});
  const stockFor=()=>loadStock(sql,draft.lines.map(l=>({sku:l.sku,name:l.name,qty:Number(l.quantity)||0,unit_price:l.unit_price})));
  if(body.action==='stock_check'){
   if(!isJacobe(live.session)||draft.fulfillment_mode==='vendor_drop_ship')return sendJson(res,200,{ok:true,approval_required:!isJacobe(live.session),stock:null});
   return sendJson(res,200,{ok:true,approval_required:false,stock:await stockFor()});
  }
  if(body.action==='save'){
   const saved=existing?await sql`UPDATE um_rows SET data=${JSON.stringify(draft)}::jsonb,updated_at=now() WHERE tbl='commerce_orders' AND id=${id} AND deleted=false AND COALESCE((data->>'revision')::integer,0)=${existing.revision} AND data->>'draft'='true' RETURNING id`:await sql`INSERT INTO um_rows(tbl,id,data) VALUES('commerce_orders',${id},${JSON.stringify(draft)}::jsonb) ON CONFLICT(tbl,id) DO NOTHING RETURNING id`;
   if(!saved.length)throw new Error('This draft changed. Refresh before saving.');return sendJson(res,200,{ok:true,data:draft,issues});
  }
  if(draft.intake){
   if(body.intake_verified!==true)throw new Error('Check this draft against the customer’s emailed PO and tick “I checked this against the PO” before submitting.');
   const po=String(draft.po_number||'').trim().toLowerCase(),ack=draft.intake.duplicate_acknowledged;
   if(draft.customer_id&&po&&!(ack&&ack.customer_id===draft.customer_id&&ack.po_number===po)){
    const same=(await sql`SELECT data FROM um_rows WHERE tbl='commerce_orders' AND deleted=false AND id<>${id} AND data->>'customer_id'=${draft.customer_id} AND lower(trim(data->>'po_number'))=${po}`).map(r=>r.data).filter(r=>r.draft!==true);
    const dup=duplicateOf(same,{customerId:draft.customer_id,poNumber:draft.po_number,excludeId:id});
    if(dup)throw new Error(`PO ${draft.po_number} is already on order ${dup.number}. Update that order instead, or dismiss this emailed PO.`);
   }
   draft.intake_verified_by=live.session.email||live.session.user_id;draft.intake_verified_at=new Date().toISOString();
  }
  const fulfillment=isJacobe(live.session)?planSubmissionFulfillment({draft,stock:draft.fulfillment_mode==='vendor_drop_ship'?null:await stockFor(),actor:live.session,choice:body.fulfillment}):{mode:'approval'};
  if(fulfillment.mode==='decision_required')return sendJson(res,409,{error:'Some items are short in the warehouse. Choose how to handle the missing stock.',decision_required:true,stock:fulfillment.stock});
  if(fulfillment.mode==='split')fulfillment.shipment_plan.find(s=>s.supply).supply.po_id=shortagePoId('UM-'+id);
  const destinationText=fulfillment.destination==='customer'?'ships straight to the customer':'ships to the warehouse';
  const auto={
   in_stock:[IN_STOCK_APPROVAL_POLICY,'Created. Every item is in warehouse stock, so it went straight to accounting, payment and the warehouse.'],
   split:[SPLIT_APPROVAL_POLICY,fulfillment.all_from_supplier?'Created. Nothing is in stock, so everything is bought from suppliers and shipped to the warehouse. Next, pick the supplier for each item on the supplier PO page. Each supplier gets its own PO, approved by Damon or Ashley.':`Created as a split order. In-stock items ship from the warehouse. A supplier PO for the missing stock ${destinationText} once Damon or Ashley approves it.`],
   drop_ship:[SUPPLIER_PO_APPROVAL_POLICY,'Created as a supplier drop-ship. Damon or Ashley approves the supplier PO.'],
  }[fulfillment.mode];
  const plan=planAdminOrderSubmission(draft,customer,live.session,new Date(),auto?{autoApprove:true,approvalPolicy:auto[0],approvalReason:auto[1],shipmentPlan:fulfillment.shipment_plan||null}:{}),nonce=crypto.randomUUID();plan.source.submission_nonce=nonce;
  const shortagePo=fulfillment.mode==='split'?normalizeDropShipDraft({order:plan.order,items:shortageItems(plan.order,plan.items),actor:live.session,shortage:shortageShipment(plan.order)}):null;
  const audit={id:'created-'+plan.order.id,kind:'order.created_from_admin_draft',order_id:plan.order.id,ref_id:plan.order.id,actor_id:live.session.user_id,created_at:plan.order.created_at,payload:{commerce_order_id:id,total:plan.order.total}};
  if(auto)audit.payload.approval_policy=auto[0];
  const rows=[['orders',plan.order],...plan.items.map(i=>['order_items',i]),['addresses',plan.address],['invoices',plan.invoice],['accounting_jobs',plan.job],['audit_log',audit],...(shortagePo?[['purchase_orders',shortagePo]]:[])];
  const result=await sql.transaction(tx=>[
   existing?tx`UPDATE um_rows SET data=${JSON.stringify(plan.source)}::jsonb,updated_at=now() WHERE tbl='commerce_orders' AND id=${id} AND deleted=false AND data->>'draft'='true' AND COALESCE((data->>'revision')::integer,0)=${existing.revision} RETURNING id`:tx`INSERT INTO um_rows(tbl,id,data) VALUES('commerce_orders',${id},${JSON.stringify(plan.source)}::jsonb) ON CONFLICT(tbl,id) DO NOTHING RETURNING id`,
   ...rows.map(([table,row])=>tx`INSERT INTO um_rows(tbl,id,data) SELECT ${table},${row.id},${JSON.stringify(row)}::jsonb WHERE EXISTS (SELECT 1 FROM um_rows WHERE tbl='commerce_orders' AND id=${id} AND data->>'submission_nonce'=${nonce}) ON CONFLICT(tbl,id) DO NOTHING`),
  ]);
  if(!result[0]?.length)throw new Error('This draft changed. Refresh to see its current status.');
  const accounting=await syncAccounting(sql,plan.order.id);
  let warehouseRelease=null;
  if(auto&&isDamonApprovedJacobeNet30(plan.order)){
   try{const options={actorId:live.session.user_id,approvedStaffNet30:true};let release=await releaseOrder(sql,plan.order.id,options);if(release.reason==='inventory_changed_retry')release=await releaseOrder(sql,plan.order.id,options);
    warehouseRelease=release.ok?{status:release.vendor_drop_ship?'vendor_drop_ship':release.split_shipments?'split_shipments':'released'}:{status:'needs_review',reason:release.reason};}
   catch{warehouseRelease={status:'needs_review',reason:'warehouse_release_unavailable'};}
  }
  return sendJson(res,201,{ok:true,data:plan.source,operational:plan.order,accounting,fulfillment:{mode:fulfillment.mode,destination:fulfillment.destination||null,all_from_supplier:Boolean(fulfillment.all_from_supplier),auto_approved:Boolean(auto),shortage_po_id:shortagePo?.id||null},warehouse_release:warehouseRelease});
 }catch(error){return sendJson(res,400,{error:error.message||'Unable to save the order.'});}
}

}
export default createOrderDraftHandler();
