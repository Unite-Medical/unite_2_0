import crypto from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {readRawBody,sendJson} from '../_lib/http.js';
import {issueSession,setTrustedDeviceCookie,withPolicyIdentity} from '../_lib/auth.js';
import {defaultPasskeyName,relyingParty,verifyPasskeyRegistration,verifyPasskeySignIn} from '../_lib/passkeys.js';
import {digestToken,openMfa,verifyTotp,requiresMfa} from '../_lib/mfa.js';

export function createMfaHandler({
 env=process.env,
 sqlFactory=databaseUrl=>neon(databaseUrl),
 readBody=async req=>JSON.parse((await readRawBody(req)).toString('utf8')),
 issue=issueSession,
 trustDevice=setTrustedDeviceCookie,
 policyIdentity=withPolicyIdentity,
 hashToken=digestToken,
 openSecret=openMfa,
 verifyCode=verifyTotp,
 requiresSecondFactor=requiresMfa,
 getRelyingParty=relyingParty,
 verifyAuthentication=verifyPasskeySignIn,
 verifyRegistration=verifyPasskeyRegistration,
 getPasskeyName=defaultPasskeyName,
 now=()=>Date.now(),
}={}){
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private');
  if(req.method!=='POST')return sendJson(res,405,{error:'method_not_allowed'});
  if(!env.DATABASE_URL)return sendJson(res,503,{error:'not_configured'});
  const sql=sqlFactory(env.DATABASE_URL);
  try{
   const body=await readBody(req);
   if(!/^[A-Za-z0-9_-]{43}$/.test(body.challenge||''))return sendJson(res,401,{error:'challenge_expired_sign_in_again'});
   // Each attempt consumes one slot atomically, before checking the secret.
   const challenges=await sql`UPDATE um_mfa_challenges SET attempts=attempts+1 WHERE token_hash=${hashToken(body.challenge)} AND expires_at>now() AND attempts<5 RETURNING *`;
   const challenge=challenges[0];
   if(!challenge)return sendJson(res,401,{error:'challenge_expired_sign_in_again'});
   const profiles=await sql`SELECT data FROM um_rows WHERE tbl='profiles' AND id=${challenge.user_id} AND deleted=false`;
   const p=profiles[0]?.data;
   if(!p||p.status!=='active'||!requiresSecondFactor([p.role,...(p.roles||[])])||Number(p.session_revision||0)!==challenge.revision)return sendJson(res,401,{error:'sign_in_again'});

   if(body.passkey_registration){
    if(!challenge.webauthn_challenge)return sendJson(res,400,{error:'passkey_not_verified'});
    const [credentials,passkeys]=await Promise.all([
     sql`SELECT user_id FROM um_mfa_credentials WHERE user_id=${p.id}`,
     sql`SELECT id FROM um_passkeys WHERE user_id=${p.id} LIMIT 1`,
    ]);
    if(credentials.length||passkeys.length)return sendJson(res,409,{error:'sign_in_again'});
    let info=null;
    try{info=await verifyRegistration({rp:getRelyingParty(req),response:body.passkey_registration,expectedChallenge:challenge.webauthn_challenge});}catch{info=null;}
    if(!info)return sendJson(res,400,{error:'passkey_not_verified'});
    const recoveryCodes=Array.from({length:8},()=>crypto.randomBytes(10).toString('hex'));
    const recoveryHashes=recoveryCodes.map(hashToken);
    const rp=getRelyingParty(req);
    const audit={id:crypto.randomUUID(),kind:'auth.passkey_enrolled',actor_id:p.id,created_at:new Date(now()).toISOString()};
    const results=await sql`WITH consumed AS (
     DELETE FROM um_mfa_challenges WHERE user_id=${p.id} AND token_hash=${challenge.token_hash} AND expires_at>now() AND revision=${challenge.revision}
      AND EXISTS(SELECT 1 FROM um_rows WHERE tbl='profiles' AND id=${p.id} AND deleted=false AND data->>'status'='active' AND data->>'role'=${p.role} AND COALESCE((data->>'session_revision')::integer,0)=${challenge.revision})
      AND NOT EXISTS(SELECT 1 FROM um_mfa_credentials WHERE user_id=${p.id})
      AND NOT EXISTS(SELECT 1 FROM um_passkeys WHERE user_id=${p.id})
     RETURNING user_id
    ), registered AS (
     INSERT INTO um_passkeys(id,user_id,rp_id,public_key,counter,transports,device_type,backed_up,name)
     SELECT ${info.id},user_id,${rp.rpID},${info.public_key},${Number(info.counter||0)},${JSON.stringify(info.transports||[])}::jsonb,${info.device_type||null},${info.backed_up===true},${getPasskeyName(req.headers?.['user-agent'])}
     FROM consumed
     RETURNING user_id
    ), credentials_added AS (
     INSERT INTO um_mfa_credentials(user_id,secret,last_counter,recovery_hashes)
     SELECT user_id,NULL,-1,${JSON.stringify(recoveryHashes)}::jsonb FROM registered
     ON CONFLICT(user_id) DO NOTHING
     RETURNING user_id
    ), audited AS (
     INSERT INTO um_rows(tbl,id,data,deleted,updated_at)
     SELECT 'audit_log',${audit.id},${JSON.stringify(audit)}::jsonb,false,now() FROM credentials_added
     RETURNING id
    )
    SELECT id FROM audited`;
    if(!results.length)return sendJson(res,409,{error:'sign_in_again'});
    const session={user_id:p.id,email:p.email,name:p.name,role:p.role,roles:[...new Set([p.role,...(p.roles||[])])],org_id:p.org_id,session_revision:Number(p.session_revision||0),mfa_verified:true,mfa_at:Math.floor(now()/1000)};
    issue(res,session,{remember:body.remember===true});
    if(body.trust_device===true)trustDevice(res,p);
    return sendJson(res,200,{ok:true,session:policyIdentity(session),method:'passkey',recovery_codes:recoveryCodes});
   }

   if(body.passkey){
    const passkeys=challenge.webauthn_challenge?await sql`SELECT * FROM um_passkeys WHERE id=${String(body.passkey.id||'')} AND user_id=${p.id}`:[];
    const passkey=passkeys[0];
    let info=null;
    if(passkey){try{info=await verifyAuthentication({rp:getRelyingParty(req),response:body.passkey,expectedChallenge:challenge.webauthn_challenge,passkey});}catch{info=null;}}
    if(!info)return sendJson(res,400,{error:'passkey_not_recognized'});
    const audit={id:crypto.randomUUID(),kind:'auth.passkey_verified',actor_id:p.id,created_at:new Date(now()).toISOString()};
    const results=await sql`WITH consumed AS (
     DELETE FROM um_mfa_challenges WHERE user_id=${p.id} AND token_hash=${challenge.token_hash} AND expires_at>now() AND revision=${challenge.revision} AND EXISTS(SELECT 1 FROM um_rows WHERE tbl='profiles' AND id=${p.id} AND deleted=false AND data->>'status'='active' AND data->>'role'=${p.role} AND COALESCE((data->>'session_revision')::integer,0)=${challenge.revision}) RETURNING user_id
    ), used AS (UPDATE um_passkeys SET counter=${Number(info.newCounter||0)},last_used_at=now() WHERE id=${passkey.id} AND user_id IN (SELECT user_id FROM consumed) AND counter=${Number(passkey.counter||0)} RETURNING user_id)
    INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'audit_log',${audit.id},${JSON.stringify(audit)}::jsonb,false,now() FROM used RETURNING id`;
    if(!results.length)return sendJson(res,409,{error:'sign_in_again'});
    const session={user_id:p.id,email:p.email,name:p.name,role:p.role,roles:[...new Set([p.role,...(p.roles||[])])],org_id:p.org_id,session_revision:Number(p.session_revision||0),mfa_verified:true,mfa_at:Math.floor(now()/1000)};
    issue(res,session,{remember:body.remember===true});
    if(body.trust_device===true)trustDevice(res,p);
    return sendJson(res,200,{ok:true,session:policyIdentity(session),method:'passkey'});
   }

   const credentials=await sql`SELECT * FROM um_mfa_credentials WHERE user_id=${p.id}`;
   const cred=credentials[0];
   const recoveryHash=body.recovery_code?hashToken(String(body.recovery_code).trim()):null;
   const recovery=Boolean(cred&&recoveryHash&&(cred.recovery_hashes||[]).includes(recoveryHash));
   const secret=cred?cred.secret:challenge.secret;
   const counter=secret?verifyCode(openSecret(secret),body.code,{lastCounter:Number(cred?.last_counter??-1)}):null;
   if(counter===null&&!recovery)return sendJson(res,400,{error:'invalid_or_used_code'});
   const recoveryCodes=cred?[]:Array.from({length:8},()=>crypto.randomBytes(10).toString('hex'));
   const recoveryHashes=cred?(cred.recovery_hashes||[]).filter(h=>h!==recoveryHash):recoveryCodes.map(hashToken);
   const acceptedCounter=counter??Number(cred?.last_counter??-1);
   const audit={id:crypto.randomUUID(),kind:cred?'auth.mfa_verified':'auth.mfa_enrolled',actor_id:p.id,created_at:new Date(now()).toISOString()};
   const results=await sql`WITH consumed AS (
    DELETE FROM um_mfa_challenges WHERE user_id=${p.id} AND token_hash=${challenge.token_hash} AND expires_at>now() AND revision=${challenge.revision} AND EXISTS(SELECT 1 FROM um_rows WHERE tbl='profiles' AND id=${p.id} AND deleted=false AND data->>'status'='active' AND data->>'role'=${p.role} AND COALESCE((data->>'session_revision')::integer,0)=${challenge.revision}) RETURNING user_id
   ), verified AS (INSERT INTO um_mfa_credentials(user_id,secret,last_counter,recovery_hashes) SELECT user_id,${secret},${acceptedCounter},${JSON.stringify(recoveryHashes)}::jsonb FROM consumed
   ON CONFLICT(user_id) DO UPDATE SET last_counter=EXCLUDED.last_counter,recovery_hashes=EXCLUDED.recovery_hashes
   WHERE um_mfa_credentials.last_counter=${Number(cred?.last_counter??-1)} AND um_mfa_credentials.recovery_hashes=${JSON.stringify(cred?.recovery_hashes||[])}::jsonb RETURNING user_id) INSERT INTO um_rows(tbl,id,data,deleted,updated_at) SELECT 'audit_log',${audit.id},${JSON.stringify(audit)}::jsonb,false,now() FROM verified RETURNING id`;
   if(!results.length)return sendJson(res,409,{error:'sign_in_again'});
   const session={user_id:p.id,email:p.email,name:p.name,role:p.role,roles:[...new Set([p.role,...(p.roles||[])])],org_id:p.org_id,session_revision:Number(p.session_revision||0),mfa_verified:true,mfa_at:Math.floor(now()/1000)};
   issue(res,session,{remember:body.remember===true});
   if(body.trust_device===true)trustDevice(res,p);
   return sendJson(res,200,{ok:true,session:policyIdentity(session),...(recoveryCodes.length?{recovery_codes:recoveryCodes}:{})});
  }catch{return sendJson(res,503,{error:'mfa_unavailable'});}
 };
}

export default createMfaHandler();
