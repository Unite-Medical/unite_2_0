import {neon} from '@neondatabase/serverless';
import {syncAccountingJob} from '../_lib/orderAccounting.js';
import {queueShipmentInvoices} from '../_lib/shipmentInvoicing.js';
import {sendJson} from '../_lib/http.js';
export default async function handler(req,res){
 if(req.method!=='GET')return sendJson(res,405,{error:'Method not allowed'});
 if(!process.env.CRON_SECRET||req.headers.authorization!=='Bearer '+process.env.CRON_SECRET)return sendJson(res,403,{error:'Unauthorized'});
 if(!process.env.DATABASE_URL)return sendJson(res,503,{error:'Not configured'});
 const sql=neon(process.env.DATABASE_URL);
 const shipped=await queueShipmentInvoices(sql);
 const rows=await sql`SELECT data FROM um_rows WHERE tbl='accounting_jobs' AND deleted=false AND (data->>'status' IN ('queued','retry_required','connection_required','numbering_setup_required','syncing') OR (data->>'status'='synced' AND data->'invoice_email'->>'status' IN ('pending','failed','sending') AND COALESCE((data->'invoice_email'->>'attempts')::int,0)<3)) AND updated_at<now()-interval '5 minutes' ORDER BY updated_at ASC LIMIT 2`;
 const ids=[...new Set([...shipped,...rows.map(r=>r.data.id)])].slice(0,3);
 const results=[];for(const id of ids)results.push(await syncAccountingJob(sql,id));
 return sendJson(res,200,{processed:results.length,shipments_queued:shipped.length,statuses:results.map(r=>r.status)});
}
