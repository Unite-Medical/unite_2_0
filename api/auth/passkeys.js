import crypto from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {authorizeLiveRequest} from '../_lib/auth.js';
import {readRawBody,sendJson} from '../_lib/http.js';
import {base32,openMfa,otpauthUri,requiresMfa,sealMfa,verifyTotp} from '../_lib/mfa.js';
import {defaultPasskeyName,ensurePasskeySchema,listPasskeys,passkeyRegistrationOptions,publicPasskey,relyingParty,verifyPasskeyRegistration} from '../_lib/passkeys.js';
const ENROLL_WINDOW_S=15*60;
async function audit(sql,kind,actor){const row={id:crypto.randomUUID(),kind,actor_id:actor,created_at:new Date().toISOString()};await sql`INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES('audit_log',${row.id},${JSON.stringify(row)}::jsonb,false,now())`;}
export function createPasskeysHandler({
 env=process.env,
 sqlFactory=databaseUrl=>neon(databaseUrl),
 authorize=authorizeLiveRequest,
 readBody=async req=>JSON.parse((await readRawBody(req)).toString('utf8')||'{}'),
 ensureSchema=ensurePasskeySchema,
 requiresSecondFactor=requiresMfa,
 list=listPasskeys,
 toPublic=publicPasskey,
 getRelyingParty=relyingParty,
 registrationOptions=passkeyRegistrationOptions,
 verifyRegistration=verifyPasskeyRegistration,
 getPasskeyName=defaultPasskeyName,
 makeSecret=base32,
 sealSecret=sealMfa,
 openSecret=openMfa,
 verifyCode=verifyTotp,
 makeOtpauthUri=otpauthUri,
 now=()=>Date.now(),
}={}){
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private');
  if(!['GET','POST','DELETE'].includes(req.method))return sendJson(res,405,{error:'method_not_allowed'});
  if(!env.DATABASE_URL)return sendJson(res,503,{error:'not_configured'});
  const sql=sqlFactory(env.DATABASE_URL);
  try{
   const live=await authorize(req,sql);
   if(!live.ok)return sendJson(res,401,{error:live.reason});
   const profile=live.profile;
   // Only roles that use a second factor manage passkeys, and only from a fully verified session.
   if(!requiresSecondFactor([profile.role,...(profile.roles||[])]))return sendJson(res,403,{error:'passkeys_not_available_for_role'});
   if(live.session.mfa_verified!==true)return sendJson(res,403,{error:'mfa_required_sign_in_again'});
   await ensureSchema(sql);
   await sql`ALTER TABLE um_mfa_credentials ADD COLUMN IF NOT EXISTS pending_totp text`;
   const userId=String(profile.id);
   if(req.method==='GET'){
    const [passkeys,credentials]=await Promise.all([
     list(sql,userId),
     sql`SELECT secret IS NOT NULL AS has_totp FROM um_mfa_credentials WHERE user_id=${userId}`,
    ]);
    return sendJson(res,200,{passkeys:passkeys.map(toPublic),totp:Boolean(credentials[0]?.has_totp)});
   }
   const body=await readBody(req);
   if(req.method==='DELETE'){
    const removed=await sql`DELETE FROM um_passkeys WHERE id=${String(body.id||'')} AND user_id=${userId}
     AND (EXISTS(SELECT 1 FROM um_mfa_credentials WHERE user_id=${userId} AND secret IS NOT NULL)
      OR (SELECT count(*) FROM um_passkeys WHERE user_id=${userId})>1)
     RETURNING id`;
    if(!removed.length){
     const existing=await sql`SELECT id FROM um_passkeys WHERE id=${String(body.id||'')} AND user_id=${userId}`;
     return sendJson(res,existing.length?409:404,{error:existing.length?'add_authenticator_before_removing_last_passkey':'passkey_not_found'});
    }
    await audit(sql,'auth.passkey_removed',userId);
    return sendJson(res,200,{ok:true});
   }
   // Adding passkeys or an authenticator backup needs a recent second-factor check.
   if(!(Number(live.session.mfa_at)>now()/1000-ENROLL_WINDOW_S))return sendJson(res,403,{error:'sign_in_again_to_add_passkey'});
   if(body.action==='totp_options'){
    const credentials=await sql`SELECT secret FROM um_mfa_credentials WHERE user_id=${userId}`;
    if(!credentials.length)return sendJson(res,409,{error:'mfa_not_configured'});
    if(credentials[0].secret)return sendJson(res,409,{error:'totp_already_configured'});
    const secret=makeSecret(crypto.randomBytes(20));
    const pending=sealSecret(secret);
    const saved=await sql`UPDATE um_mfa_credentials SET pending_totp=${pending} WHERE user_id=${userId} AND secret IS NULL RETURNING user_id`;
    if(!saved.length)return sendJson(res,409,{error:'totp_already_configured'});
    return sendJson(res,200,{setup_key:secret,issuer:'Unite Medical',account:profile.email,otpauth_uri:makeOtpauthUri(secret,profile.email)});
   }
   if(body.action==='totp_verify'){
    const credentials=await sql`SELECT secret,pending_totp,last_counter FROM um_mfa_credentials WHERE user_id=${userId}`;
    const credential=credentials[0];
    if(credential?.secret)return sendJson(res,409,{error:'totp_already_configured'});
    if(!credential?.pending_totp)return sendJson(res,400,{error:'totp_setup_expired_try_again'});
    const secret=openSecret(credential.pending_totp);
    const counter=verifyCode(secret,body.code,{lastCounter:Number(credential.last_counter??-1)});
    if(counter===null)return sendJson(res,400,{error:'invalid_or_used_code'});
    const row={id:crypto.randomUUID(),kind:'auth.mfa_totp_added',actor_id:userId,created_at:new Date(now()).toISOString()};
    const saved=await sql`WITH added AS (
     UPDATE um_mfa_credentials SET secret=pending_totp,last_counter=${counter},pending_totp=NULL
     WHERE user_id=${userId} AND secret IS NULL AND pending_totp=${credential.pending_totp} AND last_counter=${Number(credential.last_counter??-1)}
     RETURNING user_id
    )
    INSERT INTO um_rows(tbl,id,data,deleted,updated_at)
    SELECT 'audit_log',${row.id},${JSON.stringify(row)}::jsonb,false,now() FROM added RETURNING id`;
    if(!saved.length)return sendJson(res,409,{error:'sign_in_again'});
    return sendJson(res,200,{ok:true,totp:true});
   }
   const rp=getRelyingParty(req);
   if(body.action==='options'){
    const options=await registrationOptions(rp,profile,await list(sql,userId));
    await sql`INSERT INTO um_passkey_challenges(user_id,challenge,expires_at) VALUES(${userId},${options.challenge},now()+interval '5 minutes') ON CONFLICT(user_id) DO UPDATE SET challenge=EXCLUDED.challenge,expires_at=EXCLUDED.expires_at`;
    return sendJson(res,200,{options});
   }
   if(body.action==='register'){
    const challenges=await sql`DELETE FROM um_passkey_challenges WHERE user_id=${userId} AND expires_at>now() RETURNING challenge`;
    if(!challenges.length)return sendJson(res,400,{error:'passkey_setup_expired_try_again'});
    let credential=null;
    try{credential=await verifyRegistration({rp,response:body.response,expectedChallenge:challenges[0].challenge});}catch{credential=null;}
    if(!credential)return sendJson(res,400,{error:'passkey_not_verified'});
    const name=String(body.name||'').trim().slice(0,60)||getPasskeyName(req.headers['user-agent']);
    const saved=await sql`INSERT INTO um_passkeys(id,user_id,rp_id,public_key,counter,transports,device_type,backed_up,name) VALUES(${credential.id},${userId},${rp.rpID},${credential.public_key},${credential.counter},${JSON.stringify(credential.transports)}::jsonb,${credential.device_type},${credential.backed_up},${name}) ON CONFLICT(id) DO NOTHING RETURNING id,name,created_at,last_used_at`;
    if(!saved.length)return sendJson(res,409,{error:'passkey_already_registered'});
    await audit(sql,'auth.passkey_added',userId);
    return sendJson(res,200,{ok:true,passkey:toPublic(saved[0])});
   }
   return sendJson(res,400,{error:'unknown_action'});
  }catch{return sendJson(res,503,{error:'passkeys_unavailable'});}
 };
}

export default createPasskeysHandler();
