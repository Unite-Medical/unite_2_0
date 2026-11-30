import { CLIENT_SYNC_TABLES } from '../../src/lib/syncTables.js';

export const NON_SERVICE_HIDDEN_TABLES=[
 'business_reports',
 'welllink_requests',
 'organization_merge_audits',
 'auth_login_limits',
 'telemetry_limits',
 'staging_before_images',
 'activation_tokens',
 'commerce_agent_sessions',
 'commerce_agent_requests',
];
export const NON_SERVICE_HIDDEN_PREFIXES=['commerce_','bi_'];

export function projectSyncPage(rows,{since=null,serviceAccess=false,cutoff,pageSize=500,maxBytes=Infinity}={}){
  let size=0,count=0;
  while(count<Math.min(rows.length,pageSize)){size+=JSON.stringify(rows[count].data??null).length;if(count>0&&size>maxBytes)break;count++;}
  const page=rows.slice(0,count),more=rows.length>count,tables={};
  let latest=since?since.toISOString():null;
  for(const r of page){
    if(!serviceAccess&&(!CLIENT_SYNC_TABLES.includes(r.tbl)||NON_SERVICE_HIDDEN_TABLES.includes(r.tbl)||NON_SERVICE_HIDDEN_PREFIXES.some(prefix=>r.tbl.startsWith(prefix))))continue;
    const projected={...r.data};
    if(!serviceAccess&&r.tbl==='profiles')for(const key of ['password','password_hash','password_salt','password_algorithm','mfa_secret'])delete projected[key];
    (tables[r.tbl]||=[]).push(since?{...projected,__deleted:r.deleted}:projected);
    const at=new Date(r.updated_at).toISOString();if(!latest||at>latest)latest=at;
  }
  const last=page.at(-1);
  const next_cursor=more?Buffer.from(JSON.stringify({cutoff,at:last.cursor_at,table:last.tbl,id:last.id})).toString('base64url'):null;
  return {tables,latest:more?latest:cutoff,row_count:page.length,next_cursor};
}
