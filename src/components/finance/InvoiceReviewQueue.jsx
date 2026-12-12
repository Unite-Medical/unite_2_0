import {useCallback,useEffect,useState} from 'react';
import {postWorkspace,workspaceRequest} from '../../lib/workspaceRequest.js';
import {fmt} from '../../lib/format.js';

const money=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'});
const PO_CHECK={matched:'PO matches',no_customer_po:'No customer PO',mismatch:'PO mismatch'};
const RESULT={sent:'sent',held:'held',failed:'failed, will retry',not_waiting:'already handled',pending:'queued'};
const billTo=a=>a?[a.company||a.recipient,a.address1,[a.city,a.state,a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '):'—';
// Customer invoices QuickBooks has created but not emailed. Nothing goes to the customer until Damon or Ashley press Send.
export function InvoiceReviewQueue(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[picked,setPicked]=useState(()=>new Set());
 const load=useCallback(async()=>{try{setData(await workspaceRequest('/api/finance/invoice-review'));setError('');}catch(e){setError(e.message);}},[]);
 useEffect(()=>{Promise.resolve().then(load);},[load]);
 const rows=data?.invoices||[];
 const send=async ids=>{
  if(!ids.length||busy)return;
  setBusy(true);setNotice('');setError('');
  const results=[],unconfirmed=[];
  try{
   for(const id of ids){
    try{
     const {results:[result]}=await postWorkspace('/api/finance/invoice-review',{job_ids:[id]});
     results.push(result);
    }catch{
     unconfirmed.push(rows.find(row=>row.job_id===id)?.invoice_number||id);
    }
   }
   const count={};for(const r of results)count[r.status]=(count[r.status]||0)+1;
   const reason=results.find(r=>r.reason)?.reason;
   setNotice(Object.entries(count).map(([k,n])=>`${n} ${RESULT[k]||k}`).join(' · ')+(reason?` — ${reason}`:''));
   setPicked(new Set());
   await load();
   if(unconfirmed.length)setError(`Could not confirm the send result for: ${unconfirmed.join(', ')}. Check the queue and sent report before retrying.`);
  }finally{setBusy(false);}
 };
 const toggle=id=>setPicked(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});
 return <section className="uw-work-list" aria-label="Invoices ready to send">
  <div className="uw-queue-heading"><h2>Ready to send{data?` (${rows.length})`:''}</h2><div className="uw-queue-filters">{data?.can_send&&rows.length>0&&<button className="uw-button" disabled={busy||!picked.size} onClick={()=>send([...picked])}>Send selected ({picked.size})</button>}<button className="uw-button quiet" onClick={load}>Refresh</button></div></div>
  <p className="uw-empty">Invoices wait here after QuickBooks creates them. The customer is emailed only when Damon or Ashley press Send.</p>
  {error&&<p role="alert" className="uw-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {data&&!rows.length?<p className="uw-empty">No invoices are waiting.</p>:<div className="uw-table-wrap"><table className="uw-table"><thead><tr>{data?.can_send&&<th><span className="sr-only">Select</span></th>}<th>Customer</th><th>Invoice</th><th>Order / customer PO</th><th>Amount</th><th>Due</th><th>Bill to</th><th>Send to</th><th>Entered / approved by</th><th></th></tr></thead><tbody>{rows.map(i=><tr key={i.job_id}>
   {data.can_send&&<td><input type="checkbox" aria-label={`Select invoice ${i.invoice_number||i.invoice_id}`} checked={picked.has(i.job_id)} onChange={()=>toggle(i.job_id)}/></td>}
   <td>{i.customer_name||'—'}</td>
   <td>{i.invoice_id?<a href={`https://app.qbo.intuit.com/app/invoice?txnId=${encodeURIComponent(i.invoice_id)}`} target="_blank" rel="noreferrer">{i.invoice_number||i.invoice_id}</a>:'—'}{i.local_invoice_id&&<><br/><small><a href={`/invoices/${encodeURIComponent(i.local_invoice_id)}/print`} target="_blank" rel="noreferrer">View invoice</a></small></>}</td>
   <td>{i.order_number}{i.shipment_label?' · '+i.shipment_label:''}<br/><small>{i.customer_po_number?'PO '+i.customer_po_number+' · ':''}{PO_CHECK[i.po_check]||''}</small></td>
   <td>{money(i.total)}</td><td>{fmt.date(i.due_date,{year:true})}</td><td>{billTo(i.bill_to)}</td><td>{i.to||'—'}</td>
   <td>{i.entered_by||'—'}<br/><small>{i.approved_by||'—'}</small></td>
   <td>{i.will_hold&&<small className="uw-error">Will be held: {i.will_hold}</small>}{data.can_send&&<button className="uw-button" disabled={busy} onClick={()=>send([i.job_id])}>Send</button>}</td>
  </tr>)}</tbody></table></div>}
 </section>;
}
