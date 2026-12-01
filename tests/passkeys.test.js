import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {base32,openMfa,sealMfa,totp,verifyTotp} from '../api/_lib/mfa.js';
import {defaultPasskeyName,passkeyRegistrationOptions,passkeySignInOptions,publicPasskey,relyingParty} from '../api/_lib/passkeys.js';
import {createPasskeysHandler} from '../api/auth/passkeys.js';

async function withMfaKey(callback){
 const previous=process.env.MFA_ENCRYPTION_KEY;
 process.env.MFA_ENCRYPTION_KEY='cd'.repeat(32);
 try{return await callback();}finally{if(previous===undefined)delete process.env.MFA_ENCRYPTION_KEY;else process.env.MFA_ENCRYPTION_KEY=previous;}
}

function passkeysFixture({method='POST',body={},credentials=[{secret:null,last_counter:-1}],results=[{id:'audit'}],passkeys=[],deleteResults=[],now=Date.now()}={}){
 const calls=[];
 const profile={id:'staff-qa',email:'ava@example.test',role:'admin',roles:['admin'],status:'active'};
 const sql=async(strings,...values)=>{
  const query=strings.join(' ');
  calls.push({query,values});
  if(query.startsWith('ALTER TABLE'))return [];
  if(query.startsWith('SELECT id,public_key'))return [];
  if(query.startsWith('DELETE FROM um_passkeys'))return deleteResults;
  if(query.startsWith('SELECT id FROM um_passkeys'))return passkeys.filter(passkey=>passkey.id===values[0]);
  if(query.startsWith('SELECT secret IS NOT NULL'))return credentials;
  if(query.startsWith('SELECT secret,pending_totp,last_counter'))return credentials;
  if(query.startsWith('SELECT secret FROM um_mfa_credentials'))return credentials;
  if(query.startsWith('UPDATE um_mfa_credentials SET pending_totp'))return [{user_id:profile.id}];
  if(query.startsWith('WITH added AS'))return results;
  if(query.startsWith('INSERT INTO um_rows(tbl,id,data,deleted,updated_at) VALUES'))return [];
  throw new Error(`Unexpected passkey query: ${query}`);
 };
 const handler=createPasskeysHandler({
  env:{DATABASE_URL:'test'},
  sqlFactory:()=>sql,
  authorize:async()=>({ok:true,profile,session:{user_id:profile.id,role:'admin',mfa_verified:true,mfa_at:Math.floor(now/1000)}}),
  ensureSchema:async()=>{},
  requiresSecondFactor:()=>true,
  verifyCode:(secret,code,options)=>verifyTotp(secret,code,{...options,now}),
  getRelyingParty:()=>({rpID:'unitemedical.net',origin:'https://www.unitemedical.net'}),
  now:()=>now,
 });
 return {calls,async call(requestMethod=method,requestBody=body){
  const res={headers:{},setHeader(name,value){this.headers[name]=value;},end(value){this.body=JSON.parse(value);}};
  await handler({method:requestMethod,headers:{host:'www.unitemedical.net',origin:'https://www.unitemedical.net'},body:requestBody},res);
  return {status:res.statusCode,body:res.body};
 }};
}

test('passkeys are bound to the host the browser is on',()=>{
 assert.deepEqual(relyingParty({headers:{host:'staging.unitemedical.net'}}),{rpID:'staging.unitemedical.net',origin:'https://staging.unitemedical.net'});
 assert.deepEqual(relyingParty({headers:{'x-forwarded-host':'unitemedical.net, proxy',host:'internal'}}),{rpID:'unitemedical.net',origin:'https://unitemedical.net'});
 assert.deepEqual(relyingParty({headers:{host:'localhost:5173'}}),{rpID:'localhost',origin:'http://localhost:5173'});
});

test('www hosts share the root rpID while preserving request origin and honoring overrides',()=>{
 const original={rp:process.env.WEBAUTHN_RP_ID,origin:process.env.WEBAUTHN_ORIGIN};
 try{
  delete process.env.WEBAUTHN_RP_ID;
  delete process.env.WEBAUTHN_ORIGIN;
  assert.deepEqual(relyingParty({headers:{host:'www.unitemedical.net'}}),{rpID:'unitemedical.net',origin:'https://www.unitemedical.net'});
  process.env.WEBAUTHN_RP_ID='custom.example';
  process.env.WEBAUTHN_ORIGIN='https://login.custom.example';
  assert.deepEqual(relyingParty({headers:{host:'www.unitemedical.net'}}),{rpID:'custom.example',origin:'https://login.custom.example'});
 }finally{
  if(original.rp===undefined)delete process.env.WEBAUTHN_RP_ID;else process.env.WEBAUTHN_RP_ID=original.rp;
  if(original.origin===undefined)delete process.env.WEBAUTHN_ORIGIN;else process.env.WEBAUTHN_ORIGIN=original.origin;
 }
});

test('sign-in options only allow the user’s own passkeys',async()=>{
 const options=await passkeySignInOptions({rpID:'staging.unitemedical.net'},[{id:'cred-a',transports:['internal']},{id:'cred-b',transports:null}]);
 assert.equal(options.rpId,'staging.unitemedical.net');
 assert.deepEqual(options.allowCredentials.map(c=>c.id),['cred-a','cred-b']);
 assert.ok(options.challenge.length>=32);
});

test('registration options exclude existing passkeys and never request attestation',async()=>{
 const options=await passkeyRegistrationOptions({rpID:'staging.unitemedical.net'},{id:'user-1',email:'damon@example.test',name:'Damon'},[{id:'cred-a',transports:[]}]);
 assert.equal(options.rp.id,'staging.unitemedical.net');
 assert.equal(options.attestation,'none');
 assert.equal(options.user.name,'damon@example.test');
 assert.deepEqual(options.excludeCredentials.map(c=>c.id),['cred-a']);
});

test('passkey list never exposes key material',()=>{
 const row={id:'cred-a',name:null,public_key:'secret-ish',counter:4,created_at:'2026-11-23',last_used_at:null};
 assert.deepEqual(publicPasskey(row),{id:'cred-a',name:'Passkey',created_at:'2026-11-23',last_used_at:null});
});

test('default passkey names describe the device',()=>{
 assert.equal(defaultPasskeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'),'Mac · Safari');
 assert.equal(defaultPasskeyName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'),'iPhone · Safari');
 assert.equal(defaultPasskeyName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0'),'Windows PC · Edge');
 assert.equal(defaultPasskeyName(''),'This device');
});

test('session tokens keep the time of the last second-factor check across re-issue',async()=>{
 const {createSessionToken,verifySessionToken}=await import('../api/_lib/auth.js');
 const secret='x'.repeat(48);
 const token=createSessionToken({user_id:'u1',role:'admin',mfa_verified:true,mfa_at:1700000000},{secret,now:1700000000000});
 const payload=verifySessionToken(token,{secret,now:1700000001000});
 assert.equal(payload.mfa_at,1700000000);
 const reissued=verifySessionToken(createSessionToken({...payload,role:'sales'},{secret,now:1700000500000}),{secret,now:1700000501000});
 assert.equal(reissued.mfa_at,1700000000);
 assert.equal('mfa_at' in verifySessionToken(createSessionToken({user_id:'u2',role:'sales'},{secret}),{secret}),false);
});

test('trusted-device cookie skips the code only for the same user and session revision',async()=>{
 const {setTrustedDeviceCookie,trustedDevice,verifySessionToken}=await import('../api/_lib/auth.js');
 const secret='y'.repeat(48);const headers={};
 const res={getHeader:k=>headers[k],setHeader:(k,v)=>{headers[k]=v;}};
 headers['Set-Cookie']='um_session=abc; Path=/';
 setTrustedDeviceCookie(res,{id:'u1',session_revision:2},{secret,now:1700000000000});
 assert.equal(headers['Set-Cookie'].length,2);
 const cookie=headers['Set-Cookie'][1];assert.match(cookie,/HttpOnly/);assert.match(cookie,/Path=\/api\/auth/);
 const value=cookie.split(';')[0];const req={headers:{cookie:value}};
 assert.equal(trustedDevice(req,{id:'u1',session_revision:2},{secret,now:1700000001000}),true);
 assert.equal(trustedDevice(req,{id:'u2',session_revision:2},{secret,now:1700000001000}),false);
 assert.equal(trustedDevice(req,{id:'u1',session_revision:3},{secret,now:1700000001000}),false);
 assert.equal(trustedDevice(req,{id:'u1',session_revision:2},{secret,now:1700000000000+31*24*3600*1000}),false);
 assert.equal(trustedDevice(req,{id:'u1',session_revision:2},{secret:'z'.repeat(48),now:1700000001000}),false);
 assert.equal(verifySessionToken(value.split('=')[1],{secret,now:1700000001000}),null);
});

test('passkey status reports authenticator enrollment',async()=>{
 const fixture=passkeysFixture({method:'GET',credentials:[{has_totp:true}]});
 const result=await fixture.call();
 assert.equal(result.status,200);
 assert.equal(result.body.totp,true);
 assert.deepEqual(result.body.passkeys,[]);
});

test('a passkey-only account can add an authenticator backup by QR and verify it',async()=>withMfaKey(async()=>{
 const optionsFixture=passkeysFixture({body:{action:'totp_options'}});
 const options=await optionsFixture.call();
 assert.equal(options.status,200);
 assert.match(options.body.setup_key,/^[A-Z2-7]{32}$/);
 assert.equal(options.body.issuer,'Unite Medical');
 assert.equal(options.body.account,'ava@example.test');
 assert.ok(options.body.otpauth_uri.includes(encodeURIComponent(`Unite Medical:${options.body.account}`)));
 assert.ok(options.body.otpauth_uri.includes(`secret=${options.body.setup_key}`));
 const pending=optionsFixture.calls.find(call=>call.query.startsWith('UPDATE um_mfa_credentials SET pending_totp'));
 assert.equal(openMfa(pending.values[0]),options.body.setup_key);
 assert.notEqual(pending.values[0],options.body.setup_key);

 const now=1_800_000_000_000;
 const secret=base32(Buffer.from('12345678901234567890'));
 const pendingSecret=sealMfa(secret);
 const verifyFixture=passkeysFixture({body:{action:'totp_verify',code:totp(secret,Math.floor(now/30000))},credentials:[{secret:null,pending_totp:pendingSecret,last_counter:-1}],now});
 const verified=await verifyFixture.call();
 assert.equal(verified.status,200);
 assert.deepEqual(verified.body,{ok:true,totp:true});
 const cte=verifyFixture.calls.find(call=>call.query.startsWith('WITH added AS'));
 assert.match(cte.query,/SET secret=pending_totp,last_counter=.*pending_totp=NULL/);
 assert.ok(cte.values.includes(pendingSecret));
 assert.ok(cte.values.some(value=>String(value).includes('auth.mfa_totp_added')));
}));

test('TOTP backup verification rejects a wrong code and enrollment refuses an existing authenticator',async()=>withMfaKey(async()=>{
 const now=1_800_000_000_000;
 const secret=base32(Buffer.from('abcdefghijklmnopqrst'.split('').map(char=>char.charCodeAt(0))));
 const validCodes=[Math.floor(now/30000),Math.floor(now/30000)-1,Math.floor(now/30000)+1].map(counter=>totp(secret,counter));
 let wrongCode='000000';
 while(validCodes.includes(wrongCode))wrongCode=String(Number(wrongCode)+1).padStart(6,'0');
 assert.equal(verifyTotp(secret,wrongCode,{now,lastCounter:-1}),null);
 const wrong=passkeysFixture({body:{action:'totp_verify',code:wrongCode},credentials:[{secret:null,pending_totp:sealMfa(secret),last_counter:-1}],now});
 const wrongResult=await wrong.call();
 assert.equal(wrongResult.status,400);
 assert.equal(wrongResult.body.error,'invalid_or_used_code');
 assert.equal(wrong.calls.some(call=>call.query.startsWith('WITH added AS')),false);

 const enrolled=passkeysFixture({body:{action:'totp_options'},credentials:[{secret:sealMfa(secret)}]});
 const refusal=await enrolled.call();
 assert.equal(refusal.status,409);
 assert.equal(refusal.body.error,'totp_already_configured');
 assert.equal(enrolled.calls.some(call=>call.query.startsWith('UPDATE um_mfa_credentials SET pending_totp')),false);
 const verifyExisting=passkeysFixture({body:{action:'totp_verify',code:'123456'},credentials:[{secret:sealMfa(secret),pending_totp:sealMfa(secret),last_counter:-1}]});
 const verifyRefusal=await verifyExisting.call();
 assert.equal(verifyRefusal.status,409);
 assert.equal(verifyRefusal.body.error,'totp_already_configured');
}));

test('deleting the only passkey is blocked without an authenticator and distinguishes missing passkeys',async()=>{
 for(const credentials of [[],[{secret:null}]]){
  const fixture=passkeysFixture({method:'DELETE',body:{id:'only'},credentials,passkeys:[{id:'only'}]});
  const result=await fixture.call();
  assert.equal(result.status,409);
  assert.equal(result.body.error,'add_authenticator_before_removing_last_passkey');
  const deletion=fixture.calls.find(call=>call.query.startsWith('DELETE FROM um_passkeys'));
  assert.match(deletion.query,/EXISTS\(SELECT 1 FROM um_mfa_credentials WHERE user_id=\s+AND secret IS NOT NULL\)/);
  assert.match(deletion.query,/\(SELECT count\(\*\) FROM um_passkeys WHERE user_id=\s+\)>1/);
 }

 const missing=passkeysFixture({method:'DELETE',body:{id:'missing'},credentials:[],passkeys:[]});
 const result=await missing.call();
 assert.equal(result.status,404);
 assert.equal(result.body.error,'passkey_not_found');
});

test('deleting a passkey is allowed with an authenticator or another passkey',async()=>{
 const authenticator=passkeysFixture({method:'DELETE',body:{id:'only'},credentials:[{secret:'sealed'}],passkeys:[{id:'only'}],deleteResults:[{id:'only'}]});
 assert.deepEqual(await authenticator.call(),{status:200,body:{ok:true}});

 const secondPasskey=passkeysFixture({method:'DELETE',body:{id:'first'},credentials:[],passkeys:[{id:'first'},{id:'second'}],deleteResults:[{id:'first'}]});
 assert.deepEqual(await secondPasskey.call(),{status:200,body:{ok:true}});
});
