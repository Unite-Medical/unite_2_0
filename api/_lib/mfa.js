import crypto from 'node:crypto';
import {ensurePasskeySchema,listPasskeys,passkeyRegistrationOptions,passkeySignInOptions} from './passkeys.js';
// RFC 4226 / RFC 6238. All stored secrets are AES-256-GCM sealed.
// STAFF_SECOND_FACTOR=off turns the 6-digit code / passkey step off for everyone (password only).
export function secondFactorEnabled(env=process.env){return String(env.STAFF_SECOND_FACTOR||'').toLowerCase()!=='off';}
export function requiresMfa(role,env=process.env){return secondFactorEnabled(env)&&(Array.isArray(role)?role:[role]).some(r=>['admin','finance','warehouse_manager','sales_manager','sourcing_manager'].includes(r));}
export function secondFactorSatisfied(session,env=process.env){return !secondFactorEnabled(env)||session?.mfa_verified===true;}
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes){let bits=0,value=0,out='';for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out;}
export function decode32(value){let bits=0,n=0;const out=[];for(const c of value.toUpperCase().replace(/=+$/,'')){const v=alphabet.indexOf(c);if(v<0)throw new Error('invalid_key');n=(n<<5)|v;bits+=5;if(bits>=8){out.push((n>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
export function totp(secret,counter,digits=6){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));const mac=crypto.createHmac('sha1',decode32(secret)).update(b).digest();const offset=mac[19]&15;return String((mac.readUInt32BE(offset)&0x7fffffff)%10**digits).padStart(digits,'0');}
export function verifyTotp(secret,code,{now=Date.now(),lastCounter=-1}={}){if(!/^\d{6}$/.test(String(code)))return null;const current=Math.floor(now/30000);for(const counter of [current,current-1,current+1]){if(counter<=lastCounter||counter<0)continue;if(crypto.timingSafeEqual(Buffer.from(totp(secret,counter)),Buffer.from(String(code))))return counter;}return null;}
function key(){const value=process.env.MFA_ENCRYPTION_KEY;if(!/^[a-f0-9]{64}$/i.test(value||''))throw new Error('mfa_encryption_not_configured');return Buffer.from(value,'hex');}
export function sealMfa(value){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);const encrypted=Buffer.concat([c.update(value,'utf8'),c.final()]);return [iv,c.getAuthTag(),encrypted].map(b=>b.toString('base64url')).join('.');}
export function openMfa(value){const [iv,tag,data]=value.split('.').map(s=>Buffer.from(s,'base64url'));const c=crypto.createDecipheriv('aes-256-gcm',key(),iv);c.setAuthTag(tag);return Buffer.concat([c.update(data),c.final()]).toString('utf8');}
export function digestToken(value){return crypto.createHash('sha256').update(String(value)).digest('hex');}
export function otpauthUri(secret,email){return `otpauth://totp/${encodeURIComponent(`Unite Medical:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Unite Medical')}&algorithm=SHA1&digits=6&period=30`;}
let mfaSchemaReady=null;
export function ensureMfaSchema(sql){return mfaSchemaReady||=createMfaSchema(sql).catch(e=>{mfaSchemaReady=null;throw e;});}
async function createMfaSchema(sql){
 await sql`CREATE TABLE IF NOT EXISTS um_mfa_credentials(user_id text PRIMARY KEY,secret text,last_counter bigint NOT NULL DEFAULT -1,recovery_hashes jsonb NOT NULL DEFAULT '[]',created_at timestamptz NOT NULL DEFAULT now())`;
 await sql`ALTER TABLE um_mfa_credentials ALTER COLUMN secret DROP NOT NULL`;
 await sql`ALTER TABLE um_mfa_credentials ADD COLUMN IF NOT EXISTS pending_totp text`;
 await sql`CREATE TABLE IF NOT EXISTS um_mfa_challenges(user_id text PRIMARY KEY,token_hash text NOT NULL,secret text,revision integer NOT NULL,attempts integer NOT NULL DEFAULT 0,expires_at timestamptz NOT NULL)`;
}
export async function beginMfa(sql,profile,{rp=null}={}){
 await ensureMfaSchema(sql);
 await ensurePasskeySchema(sql);
 const existing=await sql`SELECT user_id,secret IS NOT NULL AS has_totp FROM um_mfa_credentials WHERE user_id=${profile.id}`;
 const passkeys=rp?await listPasskeys(sql,profile.id,rp.rpID):[];
 const enrollment=!existing.length&&!passkeys.length;
 const secret=enrollment?base32(crypto.randomBytes(20)):null;
 // Validate encryption config even for existing accounts; do not issue unusable challenges.
 key();
 const token=crypto.randomBytes(32).toString('base64url');
 const passkeyOptions=passkeys.length?await passkeySignInOptions(rp,passkeys):null;
 const registrationOptions=enrollment&&rp?await passkeyRegistrationOptions(rp,profile,[]):null;
 const webauthnChallenge=registrationOptions?.challenge||passkeyOptions?.challenge||null;
 await sql`INSERT INTO um_mfa_challenges(user_id,token_hash,secret,revision,attempts,expires_at,webauthn_challenge) VALUES(${profile.id},${digestToken(token)},${secret?sealMfa(secret):null},${Number(profile.session_revision||0)},0,now()+interval '5 minutes',${webauthnChallenge}) ON CONFLICT(user_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,secret=EXCLUDED.secret,webauthn_challenge=EXCLUDED.webauthn_challenge,revision=EXCLUDED.revision,attempts=CASE WHEN um_mfa_challenges.expires_at>now() THEN um_mfa_challenges.attempts ELSE 0 END,expires_at=CASE WHEN um_mfa_challenges.expires_at>now() THEN um_mfa_challenges.expires_at ELSE EXCLUDED.expires_at END`;
 return {mfa_required:true,challenge:token,enrollment,...(passkeyOptions?{passkey_options:passkeyOptions}:{}),...(registrationOptions?{passkey_registration_options:registrationOptions}:{}),totp:Boolean(existing[0]?.has_totp),...(secret?{setup_key:secret,issuer:'Unite Medical',account:profile.email,otpauth_uri:otpauthUri(secret,profile.email)}:{})};
}
