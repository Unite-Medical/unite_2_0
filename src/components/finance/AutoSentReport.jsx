import {useCallback,useEffect,useState} from 'react';
import {workspaceRequest} from '../../lib/workspaceRequest.js';
import {periodRange} from '../../lib/autoSentPeriod.js';

const money=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'});
const when=v=>v?new Date(v).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'—';
const PO_CHECK={matched:'PO matches',no_customer_po:'No customer PO',mismatch:'PO mismatch'};
const STATUS={sent:'Sent',held:'Held — send manually',failed:'Email failed — retrying',sending:'Sending',not_sent:'Not sent — auto-email off'};
export function AutoSentReport(){
 const [period,setPeriod]=useState('day'),[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const load=useCallback(async(signal)=>{setLoading(true);try{const {from,to}=periodRange(period);setData(await workspaceRequest(`/api/finance/auto-sent?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,{signal}));setError('');}catch(e){if(!signal?.aborted)setError(e.message);}finally{if(!signal?.aborted)setLoading(false);}},[period]);
 useEffect(()=>{const c=new AbortController();Promise.resolve().then(()=>{if(!c.signal.aborted)load(c.signal);});return()=>c.abort();},[load]);
 const t=data?.totals;
 return <section className="uw-work-list" aria-label="Sent automatically">
  <div className="uw-queue-heading"><h2>Sent automatically</h2><div className="uw-queue-filters"><div>{[['day','Today'],['week','This week'],['month','This month']].map(([key,label])=><button key={key} aria-pressed={period===key} onClick={()=>setPeriod(key)}>{label}</button>)}</div><button className="uw-button quiet" onClick={()=>load()}>Refresh</button></div></div>
  {error&&<p role="alert" className="uw-error">Report unavailable. {error}</p>}
  <div className="uw-finance-metrics">{[['Invoices emailed',t?`${t.invoices_sent} · ${money(t.invoices_sent_amount)}`:'—'],['Invoices held',t?t.invoices_held:'—'],['Supplier POs sent',t?`${t.supplier_pos_sent} · ${money(t.supplier_pos_amount)}`:'—']].map(([label,value])=><div key={label}><span>{label}</span><strong>{loading?'—':value}</strong></div>)}</div>
  <h3>Customer invoices</h3>
  {!loading&&!data?.invoices?.length?<p className="uw-empty">No invoices were emailed or held in this period.</p>:<div className="uw-table-wrap"><table className="uw-table"><thead><tr><th>When</th><th>Customer</th><th>Invoice</th><th>Order / customer PO</th><th>Amount</th><th>Sent to</th><th>Entered by</th><th>Approved by</th><th>Status</th></tr></thead><tbody>{(data?.invoices||[]).map(i=><tr key={`${i.invoice_id}-${i.at}`}><td>{when(i.at)}</td><td>{i.customer_name}</td><td>{i.invoice_id?<a href={`https://app.qbo.intuit.com/app/invoice?txnId=${encodeURIComponent(i.invoice_id)}`} target="_blank" rel="noreferrer">{i.invoice_number||i.invoice_id}</a>:'—'}</td><td>{i.order_number}{i.shipment_label&&<> · {i.shipment_label}</>}<br/><small>{i.customer_po_number||'—'} · {PO_CHECK[i.po_check]||i.po_check}{i.customer_po_attached?' · PO file attached':''}</small></td><td>{money(i.total)}</td><td>{i.to||'—'}</td><td>{i.entered_by||'—'}</td><td>{i.approved_by||'—'}</td><td>{STATUS[i.status]||i.status}{i.reason&&<><br/><small>{i.reason}</small></>}</td></tr>)}</tbody></table></div>}
  <h3>Supplier purchase orders</h3>
  {!loading&&!data?.supplier_pos?.length?<p className="uw-empty">No supplier POs were sent in this period.</p>:<div className="uw-table-wrap"><table className="uw-table"><thead><tr><th>When</th><th>Supplier</th><th>PO</th><th>For order / customer</th><th>Amount</th><th>Approved by</th><th>Sent via</th></tr></thead><tbody>{(data?.supplier_pos||[]).map(p=><tr key={p.id}><td>{when(p.at)}</td><td>{p.vendor_name}<br/><small>{p.vendor_email}</small></td><td>{p.doc_number}</td><td>{p.order_number}<br/><small>{p.customer_name}{p.customer_po_number?' · PO '+p.customer_po_number:''}</small></td><td>{money(p.total)}</td><td>{p.approved_by||'—'}</td><td>{p.delivery==='quickbooks'?'QuickBooks email':p.delivery==='external_quickbooks'?'Already sent from QuickBooks':'Unite email'}</td></tr>)}</tbody></table></div>}
 </section>;
}
