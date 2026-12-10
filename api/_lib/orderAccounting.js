import crypto from 'node:crypto';
import {qboAccessContext} from './qboTokens.js';
import {invoicesPerShipment,shipmentBillingOrder} from './shipmentInvoicing.js';
const round=n=>Math.round(Number(n)*100)/100;
const escapeQuery=s=>String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
const firstNumericInvoice = 40459;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const legacyInvoiceNumber = orderId => 'UM-' + digest(orderId).slice(0, 16).toUpperCase();
const orderNote = orderId => 'Unite order ' + orderId;
const connectionMessage = 'Connect QuickBooks Online in Integrations to send this invoice.';

class InvoiceReview extends Error {
 constructor(status, message, invoice) {
  super(message);
  this.status = status;
  this.invoice = invoice;
 }
}

export function buildOrderInvoice(order,items,mapping){
 if(!mapping.customer_id)throw new Error('Match this customer in QuickBooks.');
 if(items.some(i=>!mapping.items?.[i.sku]))throw new Error('Match every product to its QuickBooks item.');
 if(order.freight>0&&!mapping.shipping_item_id)throw new Error('Choose the QuickBooks shipping item.');
 if(order.tax>0&&!mapping.tax_code_id)throw new Error('Choose the QuickBooks tax code.');
 const lines=items.map(i=>({Amount:round(i.ext_price??i.qty*i.unit_price),Description:i.name+' · '+i.sku,DetailType:'SalesItemLineDetail',SalesItemLineDetail:{ItemRef:{value:String(mapping.items[i.sku])},Qty:i.qty,UnitPrice:i.unit_price,TaxCodeRef:{value:order.tax_exempt||!order.tax?'NON':'TAX'}}}));
 if(order.freight>0)lines.push({Amount:round(order.freight),Description:'Shipping · '+(order.ship_method||''),DetailType:'SalesItemLineDetail',SalesItemLineDetail:{ItemRef:{value:String(mapping.shipping_item_id)},Qty:1,UnitPrice:round(order.freight),TaxCodeRef:{value:'NON'}}});
 if(round(lines.reduce((n,l)=>n+l.Amount,0)+Number(order.tax||0))!==round(order.total))throw new Error('The invoice total does not match the order.');
 const addr=a=>({Line1:a?.address1||'',Line2:a?.address2||'',City:a?.city||'',CountrySubDivisionCode:a?.province||'',PostalCode:a?.zip||'',Country:a?.country||'US'});
 const date=String(order.placed_at).slice(0,10),days=Number(String(order.payment_terms).match(/^net(\d+)$/)?.[1]||0),due=new Date((days>0&&/^\d{4}-\d{2}-\d{2}$/.test(order.terms_start||'')?order.terms_start:date)+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+days);
 return {CustomerRef:{value:String(mapping.customer_id)},TxnDate:date,DueDate:due.toISOString().slice(0,10),CurrencyRef:{value:'USD'},EmailStatus:'NotSet',Line:lines,ShipAddr:addr(order.shipping_address),BillAddr:addr(order.billing_address),...(order.contact_email?{BillEmail:{Address:order.contact_email}}:{}),PrivateNote:(order.invoice_note||orderNote(order.id))+(order.po_number?' · PO '+order.po_number:''),...(order.tax>0?{TxnTaxDetail:{TxnTaxCodeRef:{value:String(mapping.tax_code_id)},TotalTax:round(order.tax)}}:{})};
}
export async function postOrderInvoice({
 order, items, mapping, context, knownInvoiceId, legacyOutcomeUnknown = false, invoiceKey = null,
 prepareCreate = async () => {}, fetchImpl = fetch,
}) {
 const root = context.environment === 'production'
  ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com';
 async function request(path, body) {
  const response = await fetchImpl(root + '/v3/company/' + encodeURIComponent(context.realmId) + '/' + path, {
   method: body ? 'POST' : 'GET',
   headers: {Authorization: 'Bearer ' + context.accessToken, Accept: 'application/json', 'Content-Type': 'application/json'},
   ...(body ? {body} : {}),
   signal: AbortSignal.timeout(18000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error('QuickBooks could not complete the request. Review the connection or item mappings.');
  return result;
 }

 const payload = buildOrderInvoice(order, items, mapping);
 const legacyNumber = legacyInvoiceNumber(order.id);
 let invoice;
 if (knownInvoiceId) {
  const result = await request('invoice/' + encodeURIComponent(knownInvoiceId) + '?minorversion=75');
  invoice = result.Invoice;
  if (String(invoice?.Id) !== String(knownInvoiceId)) {
   throw new Error('QuickBooks did not return the previously linked invoice.');
  }
 } else if (!invoiceKey) {
  const query = "select * from Invoice where DocNumber = '" + escapeQuery(legacyNumber) + "'";
  const result = await request('query?minorversion=75&query=' + encodeURIComponent(query));
  const matches = result.QueryResponse?.Invoice || [];
  if (matches.length > 1) {
   throw new InvoiceReview('invoice_review_required', 'Multiple QuickBooks invoices match this order. Accounting review is required.');
  }
  invoice = matches[0];
 }

 if (invoice) {
  const memo = String(invoice.PrivateNote || '');
  const marker = order.invoice_note || orderNote(order.id);
  if ((memo !== marker && !memo.startsWith(marker + ' · PO ')) ||
      String(invoice.CustomerRef?.value) !== String(mapping.customer_id)) {
   throw new InvoiceReview('invoice_review_required', 'The QuickBooks invoice reference belongs to a different record.');
  }
 } else {
  if (legacyOutcomeUnknown) {
   throw new InvoiceReview('invoice_review_required', 'Verify the previous QuickBooks invoice attempt before retrying with automatic numbering.');
  }
  const result = await request('preferences?minorversion=75');
  if (result.Preferences?.SalesFormsPrefs?.CustomTxnNumbers !== false) {
   throw new InvoiceReview('numbering_setup_required', 'Turn off custom transaction numbers in QuickBooks to enable automatic invoice numbering.');
  }

  const body = JSON.stringify(payload);
  const requestId = digest('invoice:' + order.id + (invoiceKey ? ':' + invoiceKey : '')).slice(0, 40);
  await prepareCreate({
   request_id: requestId,
   fingerprint: digest(JSON.stringify([context.environment, context.realmId, body])),
  });
  const created = await request('invoice?minorversion=75&requestid=' + requestId, body);
  invoice = created.Invoice;
 }

 if (!invoice?.Id) throw new Error('QuickBooks did not confirm the invoice. Check again before retrying.');
 const reference = {
  id: String(invoice.Id),
  doc_number: invoice.DocNumber,
  total: invoice.TotalAmt,
  balance: invoice.Balance,
  url: 'https://app.qbo.intuit.com/app/invoice?txnId=' + encodeURIComponent(invoice.Id),
  po_reference: invoicePoReference(invoice),
  bill_email: invoice.BillEmail?.Address || null,
 };
 if (round(invoice.TotalAmt) !== round(order.total)) {
  throw new InvoiceReview('invoice_review_required', 'QuickBooks calculated a different total. Review tax in QuickBooks before collecting payment.', reference);
 }
 if (invoice.DocNumber !== legacyNumber &&
     (!/^[0-9]{5}$/.test(String(invoice.DocNumber)) || Number(invoice.DocNumber) < firstNumericInvoice)) {
  throw new InvoiceReview('numbering_review', 'QuickBooks issued an invoice outside the approved five-digit sequence. Review the invoice in QuickBooks before collecting payment.', reference);
 }
 return reference;
}

// The customer PO QuickBooks holds for an invoice: a "P.O. Number"-style custom field, else the PO in our memo.
export function invoicePoReference(invoice = {}) {
 const field = (invoice.CustomField || []).find(f => /^p\.?\s*o\.?\b|purchase order/i.test(String(f.Name || '')) && f.StringValue);
 if (field) return String(field.StringValue).trim();
 return String(invoice.PrivateNote || '').match(/ · PO (.+)$/)?.[1]?.trim() || null;
}
const normalizedPo = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// Decides whether QuickBooks may email a synced invoice to the customer. Nothing is emailed until Damon or Ashley
// release it in Finance. A missing customer PO doesn't block it, but a PO that differs from QuickBooks does, and
// every send records who entered, approved and released it.
export function planInvoiceEmail({order = {}, job = {}, invoice = {}, customerPoAttached = false, now = new Date()}) {
 const enteredBy = order.approval?.requested_by || order.created_by_email || (order.order_source && order.order_source !== 'admin' ? 'customer (online order)' : order.created_by) || null;
 const orderPo = String(order.po_number || '').trim();
 const qboPo = invoice.po_reference || null;
 const poCheck = !orderPo ? 'no_customer_po' : !qboPo || normalizedPo(qboPo) === normalizedPo(orderPo) ? 'matched' : 'mismatch';
 const record = {
  at: now.toISOString(), invoice_id: invoice.id || null, invoice_number: invoice.doc_number || null, total: Number(invoice.total ?? order.total ?? 0),
  order_id: order.id || job.order_id || null, order_number: order.source_order_number || order.id || null, customer_name: order.customer_name || null,
  customer_po_number: orderPo || null, qbo_po_number: qboPo, po_check: poCheck, customer_po_attached: Boolean(customerPoAttached),
  shipment_label: job.shipment_label || null, entered_by: enteredBy, approved_by: order.approval?.approver_name || order.approval?.approver_email || (order.approval?.policy ? 'automatic (' + order.approval.policy + ')' : null),
  released_by: job.invoice_email?.released_by || null, released_at: job.invoice_email?.released_at || null, realm_id: job.invoice_email?.realm_id || null,
 };
 const to = String(invoice.bill_email || order.contact_email || '').trim().toLowerCase();
 const hold = reason => ({action: 'hold', record: {...record, status: 'held', reason, to: to || null}});
 // Only invoices that synced after auto-email went live are marked pending; older ones are never emailed.
 if (job.status !== 'synced' || !invoice.id || !['pending', 'failed', 'sending'].includes(job.invoice_email?.status)) return {action: 'none'};
 if (!job.invoice_email.released_by) return {action: 'review'};
 if (Number(job.invoice_email?.attempts || 0) >= 3) return hold('QuickBooks could not email the invoice after 3 tries.');
 if (poCheck === 'mismatch') return hold('Customer PO ' + orderPo + ' on the order does not match PO ' + qboPo + ' in QuickBooks.');
 if (!enteredBy) return hold('No rep is recorded as entering this order.');
 if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return hold('The customer has no billing email.');
 return {action: 'send', to, record: {...record, to}};
}

export async function sendQboInvoice({context, invoiceId, to, fetchImpl = fetch}) {
 const root = context.environment === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com';
 const url = root + '/v3/company/' + encodeURIComponent(context.realmId) + '/invoice/' + encodeURIComponent(invoiceId) + '/send?minorversion=75&sendTo=' + encodeURIComponent(to);
 const response = await fetchImpl(url, {method: 'POST', headers: {Authorization: 'Bearer ' + context.accessToken, Accept: 'application/json', 'Content-Type': 'application/octet-stream'}, signal: AbortSignal.timeout(18000)});
 const result = await response.json().catch(() => ({}));
 if (!response.ok || !result.Invoice) throw new Error('QuickBooks could not email the invoice.');
 return {email_status: result.Invoice.EmailStatus || 'EmailSent', delivered_at: result.Invoice.DeliveryInfo?.DeliveryTime || null};
}

export async function qboInvoiceAlreadyEmailed({context, invoiceId, fetchImpl = fetch}) {
 const root = context.environment === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com';
 const response = await fetchImpl(root + '/v3/company/' + encodeURIComponent(context.realmId) + '/invoice/' + encodeURIComponent(invoiceId) + '?minorversion=75', {headers: {Authorization: 'Bearer ' + context.accessToken, Accept: 'application/json'}, signal: AbortSignal.timeout(18000)});
 const result = await response.json().catch(() => ({}));
 if (!response.ok || !result.Invoice) throw new Error('QuickBooks could not confirm whether the invoice was already emailed.');
 return result.Invoice.EmailStatus === 'EmailSent';
}

// Has QuickBooks email a synced invoice to the customer once, and records the outcome for Ashley's report.
export function emailSyncedInvoice(sql, orderId, options) {
 return emailAccountingJob(sql, 'qbo-invoice-' + orderId, options);
}

export async function emailAccountingJob(sql, jobId, {getContext = qboAccessContext, fetchImpl = fetch, now = new Date()} = {}) {
 const get = async (table, id) => (await sql`SELECT data FROM um_rows WHERE tbl=${table} AND id=${id} AND deleted=false`)[0]?.data;
 const job = await get('accounting_jobs', jobId);
 if (!job?.invoice) return {action: 'none'};
 const orderId = job.order_id;
 const perShipment = job.kind === 'qbo_shipment_invoice';
 const order = await get('orders', orderId) || {};
 const attached = await sql`SELECT 1 FROM um_rows WHERE tbl='purchase_orders' AND deleted=false AND data->>'order_id'=${orderId} AND data->'customer_po_file' IS NOT NULL LIMIT 1`.catch(() => []);
 const plan = planInvoiceEmail({order, job, invoice: job.invoice, customerPoAttached: attached.length > 0, now});
 if (plan.action === 'none') return plan;
 if (plan.action === 'review') {
  // Queued before review was required: park it for Finance instead of emailing.
  await sql`UPDATE um_rows SET data=jsonb_set(data,'{invoice_email,status}','"awaiting_review"'),updated_at=now() WHERE tbl='accounting_jobs' AND id=${job.id} AND deleted=false
   AND data->'invoice_email'->>'status' IN ('pending','failed','sending') AND data->'invoice_email'->>'released_by' IS NULL`;
  return plan;
 }
 let record = plan.record;
 if (plan.action === 'send') {
  const attempts = Number(job.invoice_email?.attempts || 0) + 1;
  // Claim the send so two cron runs can't email the customer twice.
  const claim = JSON.stringify({invoice_email: {...(job.invoice_email || {}), status: 'sending', attempts, at: record.at}});
  const claimed = await sql`UPDATE um_rows SET data=data||${claim}::jsonb,updated_at=now() WHERE tbl='accounting_jobs' AND id=${job.id} AND deleted=false
   AND (data->'invoice_email'->>'status' IN ('pending','failed') OR (data->'invoice_email'->>'status'='sending' AND updated_at<now()-interval '5 minutes')) RETURNING id`;
  if (!claimed.length) return {action: 'none'};
  try {
   const context = await getContext(sql);
   const realm = job.invoice_email?.realm_id || order.qbo_realm_id;
   if (!realm || realm !== context.realmId) {
    record = {...record, status: 'held', attempts, reason: 'QuickBooks is connected to a different company than the one this invoice was created in.'};
   } else if (attempts > 1 && await qboInvoiceAlreadyEmailed({context, invoiceId: job.invoice.id, fetchImpl})) {
    // An earlier attempt may have reached QuickBooks before timing out.
    record = {...record, status: 'sent', attempts, qbo_email_status: 'EmailSent'};
   } else {
    const sent = await sendQboInvoice({context, invoiceId: job.invoice.id, to: plan.to, fetchImpl});
    record = {...record, status: 'sent', attempts, qbo_email_status: sent.email_status};
   }
  } catch (error) {
   record = {...record, status: attempts >= 3 ? 'held' : 'failed', attempts, reason: String(error.message || 'send_failed').slice(0, 300)};
  }
 }
 const patch = JSON.stringify({invoice_email: record});
 if (perShipment) {
  await sql`UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now() WHERE deleted=false AND (
   (tbl='accounting_jobs' AND id=${job.id}) OR (tbl='invoices' AND id=${job.invoice_id || ''}))`;
 } else {
  await sql`UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now() WHERE deleted=false AND (
   (tbl='accounting_jobs' AND id=${job.id}) OR (tbl='orders' AND id=${orderId}) OR (tbl='commerce_orders' AND id=${job.commerce_order_id || ''}))`;
 }
 return {action: plan.action, record};
}

export function syncOrderAccounting(sql, orderId, options) {
 return syncAccountingJob(sql, 'qbo-invoice-' + orderId, options);
}

export async function syncAccountingJob(sql, jobId, {getContext = qboAccessContext, fetchImpl = fetch} = {}) {
 const get = async (table, id) => (await sql`SELECT data FROM um_rows WHERE tbl=${table} AND id=${id} AND deleted=false`)[0]?.data;
 const job = await get('accounting_jobs', jobId);
 if (!job) return {status: 'not_queued'};
 const orderId = job.order_id;
 const perShipment = job.kind === 'qbo_shipment_invoice';
 if (job.status === 'synced') {
  if (['pending', 'failed', 'sending'].includes(job.invoice_email?.status)) await emailAccountingJob(sql, job.id, {getContext, fetchImpl});
  return job;
 }
 if (['awaiting_approval', 'cancelled', 'per_shipment', 'invoiced_per_shipment'].includes(job.status)) return {status: job.status};
 if (!perShipment && !job.invoice && !job.create_attempt) {
  // The order itself is never invoiced in full: each shipment is invoiced as it ships.
  const order = await get('orders', orderId);
  const settings = await get('accounting_settings', 'qbo') || {};
  if (order && settings.invoice_timing !== 'on_approval' && invoicesPerShipment(order)) {
   const at = new Date().toISOString();
   const patch = JSON.stringify({status: 'per_shipment', invoice_timing: 'per_shipment', last_error: null, updated_at: at});
   const moved = await sql`UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now()
    WHERE tbl='accounting_jobs' AND id=${job.id} AND deleted=false AND data=${JSON.stringify(job)}::jsonb RETURNING id`;
   if (moved.length) {
    const invoicePatch = JSON.stringify({status: 'void', accounting_status: 'per_shipment', void_reason: 'invoiced_per_shipment', balance: 0, updated_at: at});
    await sql`UPDATE um_rows SET data=data||${invoicePatch}::jsonb,updated_at=now()
     WHERE tbl='invoices' AND id=${job.invoice_id || ''} AND deleted=false AND COALESCE((data->>'paid_amount')::numeric,0)=0`;
    const orderPatch = JSON.stringify({accounting_status: 'per_shipment'});
    await sql`UPDATE um_rows SET data=data||${orderPatch}::jsonb,updated_at=now() WHERE deleted=false AND (
     (tbl='orders' AND id=${orderId}) OR (tbl='commerce_orders' AND id=${job.commerce_order_id || ''}))`;
   }
   return {status: moved.length ? 'per_shipment' : 'syncing'};
  }
 }

 // Pre-migration retries may have sent a different request body under the same request ID.
 const legacyOutcomeUnknown = job.legacy_outcome_unknown === true ||
  (!job.create_attempt && !job.automatic_numbering &&
   (['retry_required', 'syncing'].includes(job.status) ||
    (job.status === 'connection_required' && job.last_error !== connectionMessage)));
 const flags = {automatic_numbering: true, legacy_outcome_unknown: legacyOutcomeUnknown};
 const claim = crypto.randomUUID();
 const claimPatch = JSON.stringify({...flags, status: 'syncing', claim, updated_at: new Date().toISOString()});
 const claimed = await sql`UPDATE um_rows SET data=data||${claimPatch}::jsonb,updated_at=now()
  WHERE tbl='accounting_jobs' AND id=${job.id} AND deleted=false AND data=${JSON.stringify(job)}::jsonb
  AND (data->>'status'!='syncing' OR updated_at<now()-interval '3 minutes') RETURNING id`;
 if (!claimed.length) return {status: 'syncing'};

 let createAttempt = job.create_attempt;
 let invoice = job.invoice;
 let status = 'synced';
 let lastError = null;
 let context;
 let mapping;
 try {
  context = await getContext(sql);
  const order = await get('orders', orderId);
  const customer = await get('commerce_customers', job.commerce_customer_id);
  const settings = await get('accounting_settings', 'qbo') || {};
  const itemRows = await sql`SELECT data FROM um_rows WHERE tbl='order_items' AND data->>'order_id'=${orderId}
   AND deleted=false ORDER BY length(id),id`;
  const items = itemRows.map(row => row.data);
  const sameRealm = record => record?.qbo_realm_id === context.realmId;
  mapping = {
   customer_id: sameRealm(customer) ? customer.qbo_customer_id : null,
   shipping_item_id: settings.realm_id === context.realmId ? settings.shipping_item_id : null,
   tax_code_id: settings.realm_id === context.realmId ? settings.tax_code_id : null,
   items: {},
  };
  for (const item of items) {
   const product = await get('commerce_products', item.product_id);
   mapping.items[item.sku] = sameRealm(product) ? product.qbo_item_id : null;
  }

  const billing = perShipment ? shipmentBillingOrder(order, items, job) : {order, items};
  invoice = await postOrderInvoice({
   order: billing.order, items: billing.items, mapping, context, knownInvoiceId: invoice?.id, legacyOutcomeUnknown, fetchImpl,
   invoiceKey: perShipment ? job.shipment_key : null,
   prepareCreate: async attempt => {
    if (createAttempt &&
        (createAttempt.fingerprint !== attempt.fingerprint || createAttempt.request_id !== attempt.request_id)) {
     throw new InvoiceReview('invoice_review_required', 'The QuickBooks invoice payload changed after an earlier attempt. Verify the invoice before retrying.');
    }
    const patch = JSON.stringify({create_attempt: attempt});
    const saved = await sql`UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now()
     WHERE tbl='accounting_jobs' AND id=${job.id} AND data->>'claim'=${claim} RETURNING id`;
    if (!saved.length) throw new Error('This QuickBooks invoice is already being processed.');
    createAttempt = attempt;
   },
  });
 } catch (error) {
  const detail = String(error.message || 'Accounting sync needs attention.');
  status = error instanceof InvoiceReview ? error.status :
   /qbo_|token|configur|connect/i.test(detail) ? 'connection_required' :
   /Match |Choose the QuickBooks/.test(detail) ? 'mapping_required' : 'retry_required';
  lastError = /qbo_/.test(detail) ? connectionMessage : detail;
  invoice = error instanceof InvoiceReview && error.invoice ? error.invoice : invoice;
 }

 const updatedAt = new Date().toISOString();
 const result = {
  ...job, ...flags, ...(createAttempt ? {create_attempt: createAttempt} : {}),
  ...(invoice ? {invoice} : {}), status, attempts: (job.attempts || 0) + 1, last_error: lastError, updated_at: updatedAt,
  ...(status === 'synced' && !job.invoice_email ? {invoice_email: {status: 'awaiting_review', realm_id: context?.realmId || null}} : {}),
 };
 delete result.claim;
 const resultJson = JSON.stringify(result);
 if (invoice) {
  const patch = JSON.stringify({
   accounting_status: status, qbo_invoice_id: invoice.id, qbo_invoice_number: invoice.doc_number,
   qbo_invoice_url: invoice.url, ...(status === 'synced' ? {qbo_synced_at: updatedAt} : {}),
   ...(status === 'synced' && context && mapping?.customer_id ? {
    qbo_realm_id: context.realmId, qbo_environment: context.environment, qbo_customer_id: String(mapping.customer_id),
   } : {}),
  });
  await sql`WITH finished AS (
   UPDATE um_rows SET data=${resultJson}::jsonb,updated_at=now() WHERE tbl='accounting_jobs'
   AND id=${job.id} AND data->>'claim'=${claim} RETURNING id
  )
  UPDATE um_rows SET data=data||${patch}::jsonb,updated_at=now()
  WHERE EXISTS (SELECT 1 FROM finished) AND (
   (tbl='orders' AND id=${perShipment ? '' : orderId}) OR (tbl='commerce_orders' AND id=${perShipment ? '' : job.commerce_order_id}) OR
   (tbl='invoices' AND id=${job.invoice_id})
  )`;
 } else {
  await sql`UPDATE um_rows SET data=${resultJson}::jsonb,updated_at=now()
   WHERE tbl='accounting_jobs' AND id=${job.id} AND data->>'claim'=${claim}`;
 }
 if (status === 'synced') {
  try { await emailAccountingJob(sql, job.id, {getContext, fetchImpl}); } catch { /* retried by the order outbox */ }
 }
 return result;
}

// Finance's "Ready to send" list: synced invoices waiting for Damon or Ashley, with what would happen on Send.
export async function invoicesAwaitingReview(sql, {now = new Date()} = {}) {
 const jobs = (await sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND deleted=false AND data->>'status'='synced' AND data->'invoice_email'->>'status'='awaiting_review' ORDER BY updated_at ASC LIMIT 200`).map(r => r.data);
 if (!jobs.length) return [];
 const orders = new Map((await sql`SELECT id,data FROM um_rows WHERE tbl='orders' AND deleted=false AND id=ANY(${jobs.map(j => String(j.order_id))}::text[])`).map(r => [r.id, r.data]));
 const local = new Map((await sql`SELECT id,data FROM um_rows WHERE tbl='invoices' AND deleted=false AND id=ANY(${jobs.map(j => String(j.invoice_id || ''))}::text[])`).map(r => [r.id, r.data]));
 return jobs.map(job => {
  const order = orders.get(job.order_id) || {};
  const plan = planInvoiceEmail({order, job: {...job, invoice_email: {...job.invoice_email, status: 'pending', released_by: 'preview'}}, invoice: job.invoice, now});
  const r = plan.record || {};
  return {job_id: job.id, invoice_id: r.invoice_id, invoice_number: r.invoice_number, local_invoice_id: job.invoice_id || null, total: r.total, due_date: local.get(job.invoice_id)?.due_date || null,
   customer_name: r.customer_name, order_id: r.order_id, order_number: r.order_number, shipment_label: r.shipment_label, customer_po_number: r.customer_po_number, po_check: r.po_check,
   entered_by: r.entered_by, approved_by: r.approved_by, to: r.to || null, bill_to: order.billing_address || null, will_hold: plan.action === 'hold' ? r.reason : null};
 });
}

// Damon or Ashley pressed Send: release the invoice once, then have QuickBooks email it.
export async function releaseInvoiceEmail(sql, jobId, actor, options = {}) {
 const at = (options.now || new Date()).toISOString();
 const release = JSON.stringify({status: 'pending', released_by: actor.email || actor.user_id, released_at: at});
 const released = await sql`UPDATE um_rows SET data=jsonb_set(data,'{invoice_email}',(data->'invoice_email')||${release}::jsonb),updated_at=now() WHERE tbl='accounting_jobs' AND id=${String(jobId)} AND deleted=false
  AND data->>'status'='synced' AND data->'invoice_email'->>'status'='awaiting_review' RETURNING id`;
 if (!released.length) return {job_id: jobId, status: 'not_waiting'};
 const out = await emailAccountingJob(sql, jobId, options);
 return {job_id: jobId, status: out.record?.status || 'pending', reason: out.record?.reason || null};
}

