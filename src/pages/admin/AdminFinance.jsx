import {useDetailFocus} from '../../lib/useDetailFocus.js';
import {useCallback,useEffect,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {AdminShell} from '../../components/layout/AdminShell.jsx';
import {AccountsPayable} from '../../components/finance/AccountsPayable.jsx';
import {AutoSentReport} from '../../components/finance/AutoSentReport.jsx';
import {InvoiceReviewQueue} from '../../components/finance/InvoiceReviewQueue.jsx';
import {WorkspaceIcon} from '../../components/workspace/WorkspaceIcon.jsx';
import {workspaceRequest,postWorkspace} from '../../lib/workspaceRequest.js';
import {useSEO} from '../../lib/seo.js';
import {invoiceCurrency,invoiceBalance as balance,formatInvoiceMoney,invoiceBalanceTotals} from '../../lib/invoiceCurrency.js';
import '../../styles/workspace.css';
import '../../styles/finance-currency.css';
function BalanceTotals({invoices}) {
 const totals=invoiceBalanceTotals(invoices);
 return totals.length?totals.map(([currency,total])=><span key={currency} className="uw-currency-total">{formatInvoiceMoney(total,currency)}</span>):'—';
}
const dateValue=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?new Date(`${value}T23:59:59`):new Date(value);
const late=r=>balance(r)>0&&dateValue(r.due_date).getTime()<Date.now();
const qboReviewMessages = {
 duplicate_invoice_mapping: 'More than one Unite invoice links to this QuickBooks invoice.',
 existing_payment_requires_reconciliation: 'A payment already recorded in Unite could not be matched to QuickBooks.',
 invoice_identity_changed: 'The QuickBooks invoice or customer could not be verified.',
 order_approval_pending: 'The order still needs approval.',
 payment_allocation_ambiguous: 'QuickBooks did not show how much of the payment was applied to this invoice.',
 payment_date_missing: 'The QuickBooks payment is missing its date.',
 payment_details_unavailable: 'QuickBooks payment details are unavailable.',
 payment_identity_changed: 'The payment customer or currency differs from the QuickBooks invoice.',
 quickbooks_balance_does_not_match_payments: 'The QuickBooks balance differs from its linked payments.',
 quickbooks_invoice_totals_changed: 'Check that the invoice total and currency match in Unite and QuickBooks.',
 quickbooks_invoice_unavailable: 'The linked QuickBooks invoice is unavailable.',
 stripe_payment_requires_reconciliation: 'This order also has a Stripe payment request. Check both systems for duplicate payment.',
};
function InvoiceReview({invoice,onRecorded,onStart,onDirtyChange}){
 const detailHeading=useDetailFocus(invoice.id);
 const currency=invoiceCurrency(invoice),money=value=>formatInvoiceMoney(value,currency);
 const [reference,setReference]=useState(''),[amount,setAmount]=useState(String(balance(invoice))),[method,setMethod]=useState('ach'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const quickbooks = invoice.quickbooks_payment_sync;
 const dirty=!!reference||amount!==String(balance(invoice))||method!=='ach';
 useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
 async function submit(e){e.preventDefault();onStart();setBusy(true);setError('');try{const result=await postWorkspace('/api/finance/record-payment',{invoice_id:invoice.id,provider:'off_platform',payment_reference:reference,amount:Number(amount),method});await onRecorded(result);setReference('');}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="uw-detail"><span className="uw-eyebrow">Invoice review</span><h2 ref={detailHeading} tabIndex={-1} style={{scrollMarginTop:80}}>{invoice.id}</h2><p>{invoice.customer_name}</p><dl className="uw-facts">{[['Order',invoice.order_id],['Currency',currency],['Invoice total',money(invoice.amount??invoice.total)],['Recorded payments',money(invoice.paid_amount)],['Write-offs recorded',money(invoice.written_off_amount)],['Remaining balance',money(balance(invoice))],['Terms',invoice.terms],['Due',invoice.due_date?dateValue(invoice.due_date).toLocaleDateString():'Not recorded']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v||'Not recorded'}</dd></div>)}</dl>
 {quickbooks&&<p role="status" className="uw-notice">{quickbooks.status==='review'?'QuickBooks payment needs review. '+(qboReviewMessages[quickbooks.reason]||'Check the linked invoice in QuickBooks.'):'Record payments in QuickBooks. Applied payments sync here automatically.'}{quickbooks.checked_at&&' Last checked '+new Date(quickbooks.checked_at).toLocaleString()+'.'}</p>}
 {!quickbooks&&invoice.status!=='paid'&&balance(invoice)>0&&currency!=='USD'&&<p role="status" className="uw-notice">{currency} invoices require accounting reconciliation. Payment evidence can only be recorded here for USD invoices.</p>}
 {invoice.status==='awaiting_approval'&&<p role="status" className="uw-notice">This order is waiting for Damon or Ashley to approve it. Payments can be recorded once it’s approved.</p>}
 {!quickbooks&&invoice.status!=='paid'&&invoice.status!=='awaiting_approval'&&balance(invoice)>0&&currency==='USD'&&<form className="uw-followup" onSubmit={submit}><h3>Record confirmed payment</h3><p>Use the bank or accounting reference for money already received. This records evidence; it does not charge the customer or send a reminder.</p><label>Payment method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="ach">ACH / bank transfer</option><option value="wire">Wire</option><option value="check">Deposited check</option></select></label><label>Bank or accounting reference<input required value={reference} onChange={e=>setReference(e.target.value)} maxLength={200}/></label><label>Confirmed amount<input required type="number" min="0.01" max={balance(invoice)} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>{error&&<p role="alert" className="uw-error">{error}</p>}<button className="uw-button primary" disabled={busy||!reference.trim()}>{busy?'Recording…':'Record payment evidence'}</button>{dirty&&<button type="button" className="uw-button quiet" onClick={()=>{setReference('');setAmount(String(balance(invoice)));setMethod('ach');setError('');}}>Discard payment draft</button>}</form>}
 <p className="uw-notice">Damon deposits checks. Ashley verifies payments and reconciles QuickBooks. Other release and approval requirements still apply.</p><Link className="uw-button" to={`/invoices/${encodeURIComponent(invoice.id)}/print`}>Open invoice document ↗</Link></section>;
}
export function AdminFinance(){
 const [params,setParams]=useSearchParams();
 const [editing,setEditing]=useState(false);
 const [rows,setRows]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[section,setSection]=useState(['ap','sent'].includes(params.get('section'))?params.get('section'):'ar'),[filter,setFilter]=useState('open'),[search,setSearch]=useState(''),[selectedId,setSelectedId]=useState(params.get('invoice')||'');
 useSEO({title:'Finance · Team workspace',noindex:true});
 const load=useCallback(async signal=>{try{const b=await workspaceRequest('/api/finance/record-payment',{signal});setRows(b.invoices);setError('');}catch(e){if(!signal?.aborted)setError(e.message);}finally{if(!signal?.aborted)setLoading(false);}},[]);
 useEffect(()=>{const c=new AbortController();Promise.resolve().then(()=>{if(!c.signal.aborted)load(c.signal);});return()=>c.abort();},[load]);
 const open=rows.filter(r=>balance(r)>0&&!['paid','void','cancelled','refunded','written_off','settled','awaiting_approval'].includes(r.status)),overdue=open.filter(late),selected=rows.find(r=>r.id===selectedId);
 const needsQboReview=r=>r.quickbooks_payment_sync?.status==='review';
 const visible=rows.filter(r=>(filter==='all'||filter==='quickbooks'&&needsQboReview(r)||filter==='open'&&open.includes(r)||filter==='overdue'&&overdue.includes(r)||filter==='paid'&&['paid','settled','written_off'].includes(r.status))&&`${r.id} ${r.customer_name} ${r.order_id}`.toLowerCase().includes(search.toLowerCase()));
 return <AdminShell active="finance" unsavedChanges={editing}><main id="main" className="uw-workday"><header className="uw-day-heading"><div><span className="uw-eyebrow">Finance</span><h1>Payments & billing.</h1><p>Review the balance, match the evidence, and keep the next step clear.</p></div><Link className="uw-button" to="/admin/refund-reviews">Refund reviews<WorkspaceIcon name="arrow" size={16}/></Link></header><nav className="uw-view-tabs" aria-label="Finance views">{[['ar','Customer invoices'],['ap','Supplier bills'],['sent','Send invoices']].map(([id,label])=><button key={id} onClick={()=>{if(editing){setNotice('Save or discard your draft before changing finance views.');return;}setSection(id);setNotice('');}} aria-pressed={section===id}>{label}</button>)}</nav>{error&&<p role="alert" className="uw-error">Invoice data is unavailable. {error}<button onClick={()=>load()}>Retry</button></p>}{notice&&<p role="status" className="uw-notice">{notice}</p>}
 {section==='sent'?<><InvoiceReviewQueue/><AutoSentReport/></>:section==='ap'?<AccountsPayable onDirtyChange={setEditing}/>:<><div className="uw-finance-metrics uw-currency-metrics">{[['Open balance',<BalanceTotals invoices={open}/>],['Overdue balance',<BalanceTotals invoices={overdue}/>],['Invoices to review',open.length]].map(([label,value])=><div key={label}><span>{label}</span><strong>{loading||error?'—':value}</strong></div>)}</div><div className={`uw-work-grid ${selected?'has-detail':''}`}><section className="uw-work-list"><div className="uw-queue-heading"><h2>Customer invoices</h2><label className="uw-search"><WorkspaceIcon name="search" size={16}/><input type="search" placeholder="Find customer or invoice" aria-label="Find an invoice" value={search} onChange={e=>setSearch(e.target.value)}/></label></div><div className="uw-queue-filters"><div>{[['open','Open'],['overdue','Overdue'],['paid','Settled'],['all','All'],...(rows.some(needsQboReview)||filter==='quickbooks'?[['quickbooks','QuickBooks review']]:[])].map(([key,label])=><button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div><button className="uw-button quiet" disabled={editing} onClick={()=>load()}>Refresh</button></div>{loading?<p className="uw-empty" role="status">Loading invoices…</p>:!visible.length?<p className="uw-empty">{error?'Could not load invoices.':'No invoices match this view.'}</p>:<ul className="uw-queue">{visible.map(r=><li key={r.id}><button className={`uw-work-row ${selectedId===r.id?'is-selected':''}`} aria-pressed={selectedId===r.id} onClick={()=>{if(editing&&r.id!==selectedId){setNotice('Save or discard your payment draft before opening another invoice.');return;}setSelectedId(r.id);setParams({invoice:r.id},{replace:true});}}><span className="uw-type-icon"><WorkspaceIcon name="money" size={18}/></span><span className="uw-row-copy"><strong>{r.customer_name}</strong><span className="uw-row-next">{r.id} · {r.order_id||'Order not recorded'}{needsQboReview(r)&&' · QuickBooks review'}</span></span><span className="uw-row-state"><strong>{formatInvoiceMoney(balance(r),invoiceCurrency(r))}</strong><span className={`uw-badge ${late(r)?'is-overdue':''}`}>{r.status==='written_off'?'Written off':r.status==='settled'?'Settled with write-off':r.status==='paid'?'Paid':late(r)?'Overdue':'Open'}</span></span><WorkspaceIcon name="arrow" size={16}/></button></li>)}</ul>}</section>{selected&&<InvoiceReview onDirtyChange={setEditing} key={`${selected.id}:${selected.paid_amount||0}`} invoice={selected} onStart={()=>setNotice('')} onRecorded={async result=>{setNotice(result.duplicate?'This payment reference was already recorded. No additional payment was added.':'Payment evidence saved. Review any remaining order holds before release.');await load();}}/>}</div></>}
 </main></AdminShell>;
}
