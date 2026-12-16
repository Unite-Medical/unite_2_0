import crypto from 'node:crypto';
import { JACOBE_AUTHORITY_EMAILS as JACOBE_ROLE_EMAILS } from './launchPolicy.js';
export const DAMON_APPROVER_EMAIL = 'damon@unitemedical.net';
export const ORDER_APPROVAL_THRESHOLD = 10000;
const emailOf=(actor)=>String(actor?.email||'').trim().toLowerCase();
// Staff-entered orders wait for one of these people. ORDER_APPROVER_EMAILS adds more (comma-separated).
export function orderApproverEmails(env=process.env){return new Set([DAMON_APPROVER_EMAIL,...String(env.ORDER_APPROVER_EMAILS||'').split(',')].map(e=>e.trim().toLowerCase()).filter(Boolean));}
export function isOrderApprover(actor,env=process.env){return ['admin','finance'].includes(actor?.role)&&orderApproverEmails(env).has(emailOf(actor));}
// Postgres jsonb stores object keys shortest-first, then bytewise, so nested objects (tax_basis,
// ship_from, shipping_package) come back reordered. Hash them in that order so a stored order still matches.
const jsonbKeyOrder=(a,b)=>Buffer.byteLength(a)-Buffer.byteLength(b)||Buffer.compare(Buffer.from(a),Buffer.from(b));
const jsonbOrdered=(value)=>Array.isArray(value)?value.map(jsonbOrdered):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort(jsonbKeyOrder).map((k)=>[k,jsonbOrdered(value[k])])):value;
const nestedJsonbOrdered=(fields)=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,jsonbOrdered(v)]));
export function orderApprovalFingerprint(order) {
  return crypto.createHash('sha256').update(JSON.stringify(nestedJsonbOrdered({id:order.id,customer_id:order.customer_id,total:Number(order.total),subtotal:Number(order.subtotal||0),freight:Number(order.freight||order.shipping_cost||0),tax:Number(order.tax||0),po_number:order.po_number,ship_to_address_id:order.ship_to_address_id,request_hash:order.request_hash||null,payment_method:order.payment_method,ship_from:order.ship_from,shipping_package:order.shipping_package,tax_basis:order.tax_basis,commercial_revision:Number(order.commercial_revision||0)}))).digest('hex');
}
export function orderApprovalGate(order) {
  if (!order) return {ok:false,reason:'order_not_found'};
  if (order.approval?.status === 'rejected') return {ok:false,reason:'order_rejected'};
  if (order.approval?.status === 'pending') return {ok:false,reason:'order_approval_pending'};
  if (!(Number(order.total)>ORDER_APPROVAL_THRESHOLD)) return {ok:true};
  const approval=order.approval;
  if (isInStockAutoApproval(order)) return {ok:true};
  if (approval?.status!=='approved'||approval.approver_email!==DAMON_APPROVER_EMAIL||!approval.actor_id||!approval.reason||approval.fingerprint!==orderApprovalFingerprint(order)) return {ok:false,reason:'damon_approval_required'};
  return {ok:true};
}

export function publicOrderApproval(order) {
  const gate = orderApprovalGate(order);
  return {
    approval_required: !gate.ok,
    approval_status: order.approval?.status || null,
    approval_approver_name: ['damon_approval_required', 'order_approval_pending'].includes(gate.reason)
      && Number(order.total) > ORDER_APPROVAL_THRESHOLD ? 'Damon Reed' : null,
  };
}

// Jacobe's orders skip Damon/Ashley when every line is in warehouse stock at submission, when he
// splits off the missing stock into a supplier PO, or when the whole order is a supplier drop-ship.
// The supplier PO itself still needs Damon or Ashley.
export const IN_STOCK_APPROVAL_POLICY='jacobe_in_stock';
export const SPLIT_APPROVAL_POLICY='jacobe_split_shortage';
export const SUPPLIER_PO_APPROVAL_POLICY='jacobe_supplier_po';
const AUTO_APPROVAL_POLICIES=[IN_STOCK_APPROVAL_POLICY,SPLIT_APPROVAL_POLICY,SUPPLIER_PO_APPROVAL_POLICY];
export function isInStockAutoApproval(order) {
  const approval=order?.approval;
  return order?.order_source==='admin'&&approval?.status==='approved'&&AUTO_APPROVAL_POLICIES.includes(approval.policy)
    &&JACOBE_ROLE_EMAILS.includes(approval.approver_email)&&String(approval.requested_by||'').trim().toLowerCase()===approval.approver_email
    &&Boolean(approval.actor_id)&&approval.fingerprint===orderApprovalFingerprint(order);
}
export function planInStockAutoApproval(order,actor,{reason,policy=IN_STOCK_APPROVAL_POLICY,now=new Date()}={}) {
  if(!AUTO_APPROVAL_POLICIES.includes(policy))throw new Error('Unknown approval policy.');
  const at=now.toISOString();
  return {requested_by:emailOf(actor)||null,requested_by_name:actor?.name||null,requested_at:at,status:'approved',policy,actor_id:actor?.user_id||null,
    approver_email:emailOf(actor),approver_name:actor?.name||null,reason:reason||'Every item is in warehouse stock.',fingerprint:orderApprovalFingerprint(order),decided_at:at};
}

export function isDamonApprovedJacobeNet30(order) {
  return order?.order_source === 'admin'
    && order.payment_method === 'net30'
    && JACOBE_ROLE_EMAILS.includes(String(order.approval?.requested_by || '').trim().toLowerCase())
    && order.approval.status === 'approved'
    && (order.approval.approver_email === DAMON_APPROVER_EMAIL || isInStockAutoApproval(order));
}

export function planOrderApproval({order,actor,action,reason,now=new Date(),env=process.env}) {
  const highValue=Number(order?.total)>ORDER_APPROVAL_THRESHOLD;
  if(highValue?!(actor?.role==='admin'&&emailOf(actor)===DAMON_APPROVER_EMAIL):!isOrderApprover(actor,env))return {ok:false,reason:highValue?'damon_approval_authority_required':'order_approval_authority_required'};
  if(!order?.id||!['approve','reject'].includes(action))return {ok:false,reason:'invalid_approval_request'};
  const wasPending=order.approval?.status==='pending',isDamon=actor.role==='admin'&&emailOf(actor)===DAMON_APPROVER_EMAIL;
  if(order.approval?.requested_at&&!wasPending)return {ok:false,reason:'approval_already_decided'};
  if(!wasPending&&!isDamon)return {ok:false,reason:'order_not_waiting_for_approval'};
  if(!String(reason||'').trim())return {ok:false,reason:'approval_reason_required'};
  if(['shipped','delivered','cancelled','refunded'].includes(order.status))return {ok:false,reason:'order_already_closed'};
  const approval={...(wasPending?{requested_by:order.approval.requested_by,requested_at:order.approval.requested_at}:{}),status:action==='approve'?'approved':'rejected',actor_id:actor.user_id,approver_email:emailOf(actor),approver_name:actor.name||null,reason:String(reason).trim().slice(0,2000),fingerprint:orderApprovalFingerprint(order),decided_at:now.toISOString()};
  const status=wasPending?(action==='approve'?'payment_pending':'cancelled'):order.status;
  return {ok:true,wasPending,order:{...order,status,...(wasPending?{accounting_status:action==='approve'?'queued':'cancelled'}:{}),approval,fulfillment_revision:Number(order.fulfillment_revision||0)+1},approval};
}
