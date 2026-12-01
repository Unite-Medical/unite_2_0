import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {base32,beginMfa,digestToken,otpauthUri,totp,verifyTotp,requiresMfa} from '../api/_lib/mfa.js';
import {authorizeLiveProfile,createSessionToken,sessionFromRequest} from '../api/_lib/auth.js';
import {createMfaHandler} from '../api/auth/mfa.js';
const key=base32(Buffer.from('12345678901234567890'));

async function withMfaKey(callback){
 const previous=process.env.MFA_ENCRYPTION_KEY;
 process.env.MFA_ENCRYPTION_KEY='ab'.repeat(32);
 try{return await callback();}finally{if(previous===undefined)delete process.env.MFA_ENCRYPTION_KEY;else process.env.MFA_ENCRYPTION_KEY=previous;}
}

const challengeToken='c'.repeat(43);
const staffProfile={id:'staff-qa',email:'ava@example.test',name:'Ava Chen',role:'admin',roles:['admin'],status:'active',org_id:'qa-org',session_revision:7};

function mfaResponse(){
 return {headers:{},setHeader(name,value){this.headers[name]=value;},end(value){this.body=JSON.parse(value);}};
}

function mfaHandlerFixture({credentials=[],passkeys=[],challengePatch={},results=[{id:'audit'}],verifyRegistration=async()=>({id:'credential-1',public_key:'cHVibGlj',counter:0,transports:['internal'],device_type:'singleDevice',backed_up:false}),verifyCode=()=>null,openSecret=()=>{throw new Error('unexpected secret decryption');}}={}){
 const calls=[],issued=[],trusted=[];
 const challenge={user_id:staffProfile.id,token_hash:digestToken(challengeToken),secret:null,revision:7,attempts:1,expires_at:'2099-01-01T00:00:00Z',webauthn_challenge:'registration-challenge',...challengePatch};
 const sql=async(strings,...values)=>{
  const query=strings.join(' ');
  calls.push({query,values});
  if(query.startsWith('UPDATE um_mfa_challenges SET attempts'))return [challenge];
  if(query.startsWith('SELECT data FROM um_rows'))return [{data:staffProfile}];
  if(query.startsWith('SELECT user_id FROM um_mfa_credentials'))return credentials;
  if(query.startsWith('SELECT id FROM um_passkeys'))return passkeys;
  if(query.startsWith('SELECT * FROM um_mfa_credentials'))return credentials;
  if(query.startsWith('SELECT * FROM um_passkeys'))return passkeys;
  if(query.startsWith('WITH consumed AS'))return results;
  throw new Error(`Unexpected MFA query: ${query}`);
 };
 const handler=createMfaHandler({
  env:{DATABASE_URL:'test'},
  sqlFactory:()=>sql,
  requiresSecondFactor:()=>true,
  verifyRegistration,
  verifyCode,
  openSecret,
  issue:(res,session,options)=>issued.push({session,options}),
  trustDevice:(res,profile)=>trusted.push(profile.id),
  policyIdentity:session=>session,
  getRelyingParty:()=>({rpID:'unitemedical.net',origin:'https://www.unitemedical.net'}),
  getPasskeyName:()=> 'Mac · Safari',
  now:()=>1_800_000_000_000,
 });
 return {calls,issued,trusted,async call(body){const res=mfaResponse();await handler({method:'POST',headers:{'user-agent':'Macintosh'},body:{challenge:challengeToken,...body}},res);return {status:res.statusCode,body:res.body};}};
}

test('TOTP matches independent RFC 6238 SHA-1 vectors',()=>{
 for(const [time,expected] of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']])assert.equal(totp(key,Math.floor(time/30),8),expected);
});
test('customer and distributor sign-ins remain valid without MFA, including after account approval',()=>{
 const secret='customer-regression-session-secret';
 for(const role of ['customer','distributor']){
  const profile={id:`qa-${role}`,email:`${role}@example.test`,role,roles:[role],status:'active',org_id:'qa-org',session_revision:1};
  const session={user_id:profile.id,email:profile.email,role,roles:[role],org_id:profile.org_id,session_revision:1,approval_status:'approved',mfa_verified:false};
  assert.equal(requiresMfa([profile.role,...profile.roles]),false);
  const parsed=sessionFromRequest({headers:{cookie:'um_session='+createSessionToken(session,{secret})}},{secret});
  assert.equal(parsed?.user_id,profile.id);
  assert.equal(authorizeLiveProfile(parsed,profile).ok,true);
  assert.equal(authorizeLiveProfile({...parsed,session_revision:0},profile).reason,'session_revoked');
  assert.equal(authorizeLiveProfile(parsed,profile,{roles:['admin']}).reason,'forbidden');
 }
});
test('a customer label cannot bypass MFA on an account with a privileged staff grant',()=>{
 const profile={id:'mixed',email:'mixed@example.test',role:'customer',roles:['finance'],status:'active',org_id:'qa-org',session_revision:0};
 const session={user_id:profile.id,email:profile.email,role:'customer',org_id:profile.org_id,session_revision:0,mfa_verified:false};
 assert.equal(requiresMfa([profile.role,...profile.roles]),true);
 assert.equal(authorizeLiveProfile(session,profile).reason,'mfa_required');
 for(const role of ['admin','finance','warehouse_manager','sales_manager','sourcing_manager'])assert.equal(requiresMfa(role),true);
});
test('MFA rejects replay, stale and malformed codes',()=>{
 const now=1234567890000,counter=Math.floor(now/30000),code=totp(key,counter);
 assert.equal(verifyTotp(key,code,{now}),counter);
 assert.equal(verifyTotp(key,code,{now,lastCounter:counter}),null);
 assert.equal(verifyTotp(key,code,{now:now+120000}),null);
 assert.equal(verifyTotp(key,'bad',{now}),null);
});
test('privileged sessions without completed MFA cannot access API requests',()=>{
 const secret='test-session-signing-key-long-enough';const session={user_id:'a',role:'admin'};
 const req=mfa=>({headers:{authorization:'Bearer '+createSessionToken({...session,mfa_verified:mfa},{secret})}});
 assert.equal(sessionFromRequest(req(false),{secret}),null);
 assert.equal(sessionFromRequest(req(true),{secret}).user_id,'a');
 assert.equal(requiresMfa('finance'),true);assert.equal(requiresMfa('warehouse_manager'),true);assert.equal(requiresMfa('customer'),false);
});
test('STAFF_SECOND_FACTOR=off turns the second step off for every role',async()=>{
 const {requiresMfa,secondFactorSatisfied}=await import('../api/_lib/mfa.js');
 const off={STAFF_SECOND_FACTOR:'off'};
 for(const role of ['admin','finance','warehouse_manager','sales_manager','sourcing_manager'])assert.equal(requiresMfa(role,off),false);
 assert.equal(secondFactorSatisfied({mfa_verified:false},off),true);
 assert.equal(secondFactorSatisfied({mfa_verified:false},{}),false);
 assert.equal(requiresMfa('admin',{}),true);
});

test('beginMfa offers passkey registration first, returns an authenticator URI, and stores the registration challenge',async()=>withMfaKey(async()=>{
 const calls=[];
 const sql=async(strings,...values)=>{
  const query=strings.join(' ');
  calls.push({query,values});
  if(query.startsWith('SELECT user_id,secret IS NOT NULL'))return [];
  if(query.startsWith('SELECT id,public_key'))return calls.filter(call=>call.query.startsWith('INSERT INTO um_mfa_challenges')).length?[{id:'passkey-1',public_key:'cHVibGlj',counter:0,transports:['internal'],name:'Device'}]:[];
  return [];
 };
 const profile={id:'new-staff',email:'ava@example.test',name:'Ava Chen',role:'admin',session_revision:4};
 const first=await beginMfa(sql,profile,{rp:{rpID:'unitemedical.net',origin:'https://www.unitemedical.net'}});
 assert.equal(first.enrollment,true);
 assert.ok(first.passkey_registration_options.challenge);
 assert.equal(first.passkey_options,undefined);
 assert.equal(first.issuer,'Unite Medical');
 assert.equal(first.account,profile.email);
 assert.match(first.setup_key,/^[A-Z2-7]{32}$/);
 assert.equal(first.otpauth_uri,`otpauth://totp/Unite%20Medical%3Aava%40example.test?secret=${first.setup_key}&issuer=Unite%20Medical&algorithm=SHA1&digits=6&period=30`);
 assert.equal(otpauthUri(first.setup_key,profile.email),first.otpauth_uri);
 const challengeInsert=calls.find(call=>call.query.startsWith('INSERT INTO um_mfa_challenges'));
 assert.equal(challengeInsert.values.at(-1),first.passkey_registration_options.challenge);
 assert.ok(calls.some(call=>call.query==='ALTER TABLE um_mfa_credentials ALTER COLUMN secret DROP NOT NULL'));

 const signInCalls=[];
 const signInSql=async(strings,...values)=>{
  const query=strings.join(' ');
  signInCalls.push({query,values});
  if(query.startsWith('SELECT user_id,secret IS NOT NULL'))return [];
  if(query.startsWith('SELECT id,public_key'))return [{id:'existing-passkey',public_key:'cHVibGlj',counter:0,transports:['internal'],name:'Device'}];
  return [];
 };
 const signIn=await beginMfa(signInSql,profile,{rp:{rpID:'unitemedical.net',origin:'https://www.unitemedical.net'}});
 assert.equal(signIn.enrollment,false);
 assert.equal(signIn.totp,false);
 assert.ok(signIn.passkey_options.challenge);
 assert.equal(signIn.setup_key,undefined);
 const signInChallenge=signInCalls.find(call=>call.query.startsWith('INSERT INTO um_mfa_challenges'));
 assert.equal(signInChallenge.values.at(-1),signIn.passkey_options.challenge);
}));

test('passkey registration creates a passkey-only credential, recovery codes, and a verified session',async()=>{
 let verifiedArgs;
 const fixture=mfaHandlerFixture({verifyRegistration:async args=>{verifiedArgs=args;return {id:'credential-1',public_key:'cHVibGlj',counter:0,transports:['internal'],device_type:'singleDevice',backed_up:false};}});
 const result=await fixture.call({passkey_registration:{response:'registration'},remember:true,trust_device:true});
 assert.equal(result.status,200);
 assert.equal(result.body.method,'passkey');
 assert.equal(result.body.session.mfa_verified,true);
 assert.equal(result.body.recovery_codes.length,8);
 assert.ok(result.body.recovery_codes.every(code=>/^[a-f0-9]{20}$/.test(code)));
 assert.equal(verifiedArgs.expectedChallenge,'registration-challenge');
 assert.deepEqual(verifiedArgs.rp,{rpID:'unitemedical.net',origin:'https://www.unitemedical.net'});
 assert.deepEqual(fixture.issued[0].options,{remember:true});
 assert.deepEqual(fixture.trusted,['staff-qa']);
 const cte=fixture.calls.filter(call=>call.query.startsWith('WITH consumed AS')).at(-1);
 assert.equal(fixture.calls.filter(call=>call.query.startsWith('WITH consumed AS')).length,1);
 assert.match(cte.query,/INSERT INTO um_passkeys\(id,user_id,rp_id,public_key,counter,transports,device_type,backed_up,name\)/);
 assert.match(cte.query,/INSERT INTO um_mfa_credentials\(user_id,secret,last_counter,recovery_hashes\)\s+SELECT user_id,NULL,-1/);
 assert.ok(cte.values.includes('Mac · Safari'));
 assert.ok(cte.values.some(value=>String(value).includes('auth.passkey_enrolled')));
});

test('passkey registration rejects existing credentials, passkeys, missing challenges, and failed verification',async()=>{
 for(const state of [{credentials:[{user_id:staffProfile.id}]},{passkeys:[{id:'existing-passkey'}]}]){
  let verificationCalls=0;
  const fixture=mfaHandlerFixture({...state,verifyRegistration:async()=>{verificationCalls++;return {id:'new-passkey'};}});
  const result=await fixture.call({passkey_registration:{response:'registration'}});
  assert.equal(result.status,409);
  assert.equal(result.body.error,'sign_in_again');
  assert.equal(verificationCalls,0);
  assert.equal(fixture.calls.some(call=>call.query.startsWith('WITH consumed AS')),false);
 }
 const noChallenge=mfaHandlerFixture({challengePatch:{webauthn_challenge:null}});
 const missing=await noChallenge.call({passkey_registration:{response:'registration'}});
 assert.equal(missing.status,400);
 assert.equal(missing.body.error,'passkey_not_verified');
 const failed=mfaHandlerFixture({verifyRegistration:async()=>null});
 const rejected=await failed.call({passkey_registration:{response:'registration'}});
 assert.equal(rejected.status,400);
 assert.equal(rejected.body.error,'passkey_not_verified');
});

test('a passkey-only user cannot submit a TOTP code but can use a recovery code',async()=>{
 const credential={user_id:staffProfile.id,secret:null,last_counter:-1,recovery_hashes:[]};
 const invalid=mfaHandlerFixture({credentials:[credential]});
 const invalidResult=await invalid.call({code:'123456'});
 assert.equal(invalidResult.status,400);
 assert.equal(invalidResult.body.error,'invalid_or_used_code');
 const recoveryCode='one-time-backup-code';
 const accepted=mfaHandlerFixture({credentials:[{...credential,recovery_hashes:[digestToken(recoveryCode)]}]});
 const recoveryResult=await accepted.call({recovery_code:recoveryCode});
 assert.equal(recoveryResult.status,200);
 assert.equal(recoveryResult.body.session.mfa_verified,true);
 const cte=accepted.calls.find(call=>call.query.startsWith('WITH consumed AS'));
 assert.ok(cte.values.includes(null));
});
