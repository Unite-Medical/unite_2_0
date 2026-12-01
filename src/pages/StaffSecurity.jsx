import {useEffect,useState} from 'react';
import {AdminShell} from '../components/layout/AdminShell.jsx';
import {WorkspaceIcon} from '../components/workspace/WorkspaceIcon.jsx';
import {TotpSetup} from '../components/shared/TotpSetup.jsx';
import {addPasskey,beginAuthenticatorSetup,friendlyPasskeyError,getPasskeyStatus,passkeysSupported,removePasskey,verifyAuthenticatorSetup} from '../lib/passkeys.js';

const when=value=>value?new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(new Date(value)):'Never';

export function StaffSecurity(){
 const [passkeys,setPasskeys]=useState(null),[totp,setTotp]=useState(null),[totpSetup,setTotpSetup]=useState(null),[code,setCode]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const supported=passkeysSupported();
 async function load(){setError('');try{const status=await getPasskeyStatus();setPasskeys(status.passkeys||[]);setTotp(Boolean(status.totp));}catch(err){setPasskeys([]);setTotp(null);setError(err.message);}}
 useEffect(()=>{let cancelled=false;getPasskeyStatus().then(status=>{if(!cancelled){setPasskeys(status.passkeys||[]);setTotp(Boolean(status.totp));}}).catch(err=>{if(!cancelled){setPasskeys([]);setTotp(null);setError(err.message);}});return()=>{cancelled=true;};},[]);
 async function add(){setBusy('add');setError('');setNotice('');try{await addPasskey();setNotice('Passkey added. Use it next time you sign in.');await load();}catch(err){setError(friendlyPasskeyError(err));}finally{setBusy('');}}
 async function remove(p){if(!window.confirm(`Remove “${p.name}”? You can still sign in with your ${totp?'6-digit code':'recovery code'}.`))return;setBusy(p.id);setError('');setNotice('');try{await removePasskey(p.id);setNotice('Passkey removed.');await load();}catch(err){setError(err.message);}finally{setBusy('');}}
 async function addAuthenticator(){setBusy('totp-options');setError('');setNotice('');try{setTotpSetup(await beginAuthenticatorSetup());setCode('');}catch(err){setError(err.message);}finally{setBusy('');}}
 async function verifyAuthenticator(e){e.preventDefault();setBusy('totp-verify');setError('');setNotice('');try{await verifyAuthenticatorSetup(code);setTotpSetup(null);setCode('');setNotice('Authenticator app added as a backup.');await load();}catch(err){setError(err.message);}finally{setBusy('');}}
 return <AdminShell active="security"><main id="main" className="uw-workday">
  <header className="uw-day-heading"><div><h1>Sign-in security</h1><p>Use a passkey (Face ID, Touch ID, Windows Hello or a security key) to sign in. Add an authenticator app as a backup, and keep your recovery codes for emergencies.</p></div>
   <button className="uw-button primary" onClick={add} disabled={!supported||busy==='add'}><WorkspaceIcon name="shield" size={16}/>{busy==='add'?'Waiting for your device…':'Add a passkey'}</button></header>
  {!supported&&<p className="ws-error" role="alert">This browser doesn’t support passkeys. Try Safari, Chrome or Edge.</p>}
  {error&&<p className="ws-error" role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  <section className="uw-panel" aria-label="Your passkeys">
   <h2>Your passkeys</h2>
   {passkeys===null?<p>Loading…</p>:!passkeys.length?<p>No passkeys yet. Add one to skip the 6-digit code at sign-in.</p>:
   <ul className="uw-passkey-list">{passkeys.map(p=><li key={p.id}><span><strong>{p.name}</strong><small>Added {when(p.created_at)} · Last used {when(p.last_used_at)}</small></span><button className="uw-button" onClick={()=>remove(p)} disabled={busy===p.id}>{busy===p.id?'Removing…':'Remove'}</button></li>)}</ul>}
  </section>
  {totp===false&&<section className="uw-panel" aria-label="Authenticator app backup">
   <h2>Authenticator app (backup)</h2>
   {!totpSetup?<><p>Add an authenticator app in case you lose access to your passkey.</p><button className="uw-button primary" onClick={addAuthenticator} disabled={busy==='totp-options'}>{busy==='totp-options'?'Preparing setup…':'Add an authenticator app (backup)'}</button></>:<><p>Scan this code with your authenticator app, then enter the six-digit code.</p><TotpSetup otpauthUri={totpSetup.otpauth_uri} setupKey={totpSetup.setup_key} account={totpSetup.account}/><form className="uw-totp-form" onSubmit={verifyAuthenticator}><label>Six-digit code<input className="um-code-input" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value)} required placeholder="000000"/></label><button className="uw-button primary" disabled={busy==='totp-verify'}>{busy==='totp-verify'?'Verifying…':'Verify and add backup'}</button></form></>}
  </section>}
 </main></AdminShell>;
}
