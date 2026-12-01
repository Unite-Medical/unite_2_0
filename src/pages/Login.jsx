import { PasswordRecovery } from '../components/PasswordRecovery.jsx';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { WorkspaceIcon } from '../components/workspace/WorkspaceIcon.jsx';
import { TotpSetup } from '../components/shared/TotpSetup.jsx';
import { auth } from '../lib/auth.js';
import { addPasskey, dismissPasskeyPrompt, friendlyPasskeyError, passkeyPromptDismissed, passkeysSupported, registerPasskey, signInWithPasskey } from '../lib/passkeys.js';
import { staffHome } from '../lib/staffWorkspace.js';
import '../styles/workspace.css';
import '../styles/login.css';
import { useSEO } from '../lib/seo.js';

function SignInLayout({children,step}) {
  return <main id="main" className="um-signin">
    <aside className="um-signin-story" aria-label="Unite Medical">
      <Link to="/" className="um-signin-brand" aria-label="Unite Medical home"><img src="/brand/unite-medical-logo.png" alt="Unite Medical"/></Link>
      <div className="um-signin-intro"><span className="um-signin-eyebrow">CONNECTED CARE STARTS HERE</span><p className="um-signin-headline">Good work.<br/>All in one place.</p><p>Your people, your orders, your next step.<br/>A clearer way to work with Unite Medical.</p>
      <div className="um-signin-features">{[['box','Orders & delivery','Stay close to every detail.'],['people','Your team, connected','Keep the next handoff clear.'],['shield','Access that fits your role','The right tools for your work.']].map(([icon,title,detail])=><div key={title}><span><WorkspaceIcon name={icon} size={19}/></span><div><strong>{title}</strong><p>{detail}</p></div></div>)}</div></div>
      <div className="um-signin-story-footer"><span>UNITE MEDICAL</span><span>Built around people.</span></div>
    </aside>
    <div className="um-signin-main"><header><Link to="/">← Back to website</Link><span>{step||'YOUR UNITE ACCOUNT'}</span></header><section className="um-signin-form um-workspace">{children}</section><footer><WorkspaceIcon name="shield" size={14}/><span>Your workspace. Your access.</span><Link to="/privacy">Privacy</Link></footer></div>
  </main>;
}

export function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next');
  useSEO({ title: 'Sign in', description: 'Sign in to your Unite Medical B2B account.', canonical: '/login', noindex: true });
  const [email, setEmail] = useState(() => import.meta.env.DEV ? 'sarah@atlanta-surgical.com' : '');
  const [password, setPassword] = useState(() => import.meta.env.DEV ? 'demo' : '');
  const [remember,setRemember]=useState(false);
  const [passwordRecovery,setPasswordRecovery]=useState(()=>searchParams.has('reset')||searchParams.has('forgot'));
  const [showPassword,setShowPassword]=useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [mfa,setMfa]=useState(null);const [code,setCode]=useState('');const [recovery,setRecovery]=useState(false);const [recoveryCodes,setRecoveryCodes]=useState(null);const [verifiedSession,setVerifiedSession]=useState(null);const [useCode,setUseCode]=useState(false);const [enrollmentView,setEnrollmentView]=useState('passkey');const [offerPasskey,setOfferPasskey]=useState(null);const [passkeyAdded,setPasskeyAdded]=useState(false);const [trustDevice,setTrustDevice]=useState(true);

  function destinationFor(session) {
    if (next && /^\/(?!\/)/.test(next) && !next.includes('\\')) return next;
    return staffHome(session.role);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null); setSubmitting(true);
    try {
      const session = await auth.login(email, password,remember);
      if(session.mfa_required){setUseCode(false);setRecovery(false);setCode('');setEnrollmentView(passkeysSupported()&&session.passkey_registration_options?'passkey':'authenticator');setMfa(session);return;}
      navigate(destinationFor(session));
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoAdmin() {
    setError(null); setSubmitting(true);
    setEmail('damon@unitemedical.net');
    setPassword('admin');
    try {
      const session = await auth.login('damon@unitemedical.net', 'admin');
      navigate(next && /^\/(?!\/)/.test(next) && !next.includes('\\') ? next : '/admin');
      void session;
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  function finishSignIn(session,canOfferPasskey){
    if(canOfferPasskey&&passkeysSupported()&&!passkeyPromptDismissed(session.user_id)){setOfferPasskey(session);return;}
    navigate(destinationFor(session));
  }
  async function verifyMfa(e){e.preventDefault();setSubmitting(true);setError(null);const usingRecovery=recovery||(!mfa.enrollment&&mfa.totp===false);const canOffer=!mfa.passkey_options;try{const result=await auth.completeMfa(mfa.challenge,usingRecovery?'':code,usingRecovery?code:undefined,remember,undefined,trustDevice);setCode('');setMfa(null);if(result.recovery_codes){setRecoveryCodes(result.recovery_codes);setVerifiedSession({session:result.session,canOffer});}else finishSignIn(result.session,canOffer);}catch(err){setError(err.message);}finally{setSubmitting(false);}}
  async function verifyPasskey(){setSubmitting(true);setError(null);try{const assertion=await signInWithPasskey(mfa.passkey_options);const result=await auth.completeMfa(mfa.challenge,undefined,undefined,remember,assertion,trustDevice);navigate(destinationFor(result.session));}catch(err){setError(friendlyPasskeyError(err));}finally{setSubmitting(false);}}
  async function enrollPasskey(){setSubmitting(true);setError(null);try{const registration=await registerPasskey(mfa.passkey_registration_options);const result=await auth.completeMfa(mfa.challenge,undefined,undefined,remember,undefined,trustDevice,registration);setMfa(null);setRecoveryCodes(result.recovery_codes);setVerifiedSession({session:result.session,canOffer:false});}catch(err){setError(friendlyPasskeyError(err));}finally{setSubmitting(false);}}
  async function createPasskey(){setSubmitting(true);setError(null);try{await addPasskey();setPasskeyAdded(true);}catch(err){setError(friendlyPasskeyError(err));}finally{setSubmitting(false);}}
  if(passwordRecovery)return <SignInLayout step="ACCOUNT RECOVERY"><PasswordRecovery onBack={()=>{setPasswordRecovery(false);window.history.replaceState(null,'','/login');}}/></SignInLayout>;
  if(offerPasskey)return <SignInLayout step="ACCOUNT SECURITY"><div className="um-signin-kicker"><WorkspaceIcon name="shield" size={18}/> Faster sign-in</div>{passkeyAdded?<><h1>Passkey added.</h1><p className="um-signin-subtitle">Next time, use your passkey instead of typing a code. Your 6-digit code still works as a backup.</p><button className="ws-button primary um-signin-submit" onClick={()=>navigate(destinationFor(offerPasskey))}>Continue <WorkspaceIcon name="arrow" size={16}/></button></>:<><h1>Skip the 6-digit code next time.</h1><p className="um-signin-subtitle">Add a passkey and confirm it’s you with Face ID, Touch ID, Windows Hello or a security key. Your 6-digit code stays as a backup.</p>{error&&<p className="ws-error" role="alert">{error}</p>}<button className="ws-button primary um-signin-submit" onClick={createPasskey} disabled={submitting}>{submitting?'Waiting for your device…':'Add a passkey'}<WorkspaceIcon name="shield" size={16}/></button><div className="um-signin-secondary"><button onClick={()=>{dismissPasskeyPrompt(offerPasskey.user_id);navigate(destinationFor(offerPasskey));}}>Not now</button></div></>}</SignInLayout>;
  if(recoveryCodes)return <SignInLayout step="ACCOUNT SECURITY"><div className="um-signin-kicker"><WorkspaceIcon name="shield" size={18}/> Recovery access</div><h1>Keep a way back in.</h1><p className="um-signin-subtitle">Save these recovery codes in your password manager. Each works once if you lose your passkey or authenticator, and they will not be shown again.</p><pre className="um-recovery-codes">{recoveryCodes.join('\n')}</pre><button className="ws-button primary um-signin-submit" onClick={()=>{setRecoveryCodes(null);finishSignIn(verifiedSession.session,verifiedSession.canOffer);}}>I saved my codes. Continue <WorkspaceIcon name="arrow" size={16}/></button></SignInLayout>;
  if(mfa?.enrollment&&mfa.passkey_registration_options&&passkeysSupported()&&enrollmentView==='passkey')return <SignInLayout step="ACCOUNT SECURITY"><div className="um-signin-kicker"><WorkspaceIcon name="shield" size={18}/> Protect your account</div><h1>Secure your account.</h1><p className="um-signin-subtitle">Use Face ID, Touch ID, Windows Hello or a security key. No app needed.</p>{error&&<p className="ws-error" role="alert">{error}</p>}<label className="um-trust-device um-passkey-enrollment-trust"><input type="checkbox" checked={trustDevice} onChange={e=>setTrustDevice(e.target.checked)}/><span>Don’t ask again on this device for 30 days</span></label><button className="ws-button primary um-signin-submit" onClick={enrollPasskey} disabled={submitting}>{submitting?'Waiting for your device…':'Set up a passkey'}<WorkspaceIcon name="shield" size={16}/></button><div className="um-signin-secondary"><button onClick={()=>{setEnrollmentView('authenticator');setError(null);}}>Use an authenticator app instead</button></div></SignInLayout>;
  if(mfa&&!mfa.enrollment&&mfa.passkey_options&&!useCode&&passkeysSupported())return <SignInLayout step="TWO-STEP SIGN-IN"><div className="um-signin-kicker"><WorkspaceIcon name="shield" size={18}/> One more step</div><h1>Verify it’s you.</h1><p className="um-signin-subtitle">Use your passkey: Face ID, Touch ID, Windows Hello or your security key.</p>{error&&<p className="ws-error" role="alert">{error}</p>}<label className="um-trust-device"><input type="checkbox" checked={trustDevice} onChange={e=>setTrustDevice(e.target.checked)}/><span>Don’t ask again on this device for 30 days</span></label><button className="ws-button primary um-signin-submit" onClick={verifyPasskey} disabled={submitting} autoFocus>{submitting?'Waiting for your device…':'Use passkey'}<WorkspaceIcon name="shield" size={16}/></button><div className="um-signin-secondary"><button onClick={()=>{setUseCode(true);setRecovery(mfa.totp===false);setCode('');setError(null);}}>{mfa.totp===false?'Use a recovery code':'Use 6-digit code instead'}</button><button onClick={()=>{setMfa(null);setError(null);}}>Back to sign in</button></div></SignInLayout>;
  if(mfa)return <SignInLayout step="TWO-STEP SIGN-IN"><div className="um-signin-kicker"><WorkspaceIcon name="shield" size={18}/> One more step</div><h1>{mfa.enrollment?(enrollmentView==='authenticator'?'Scan with your authenticator app':'Secure your account.'):'Verify it’s you.'}</h1>{mfa.enrollment?<><p className="um-signin-subtitle">Scan this code with your authenticator app, then enter the six-digit code.</p><TotpSetup otpauthUri={mfa.otpauth_uri} setupKey={mfa.setup_key} account={mfa.account}/></>:<p className="um-signin-subtitle">{(recovery||mfa.totp===false)?'Enter one of the recovery codes you saved.':'Enter the six-digit code from your authenticator.'}</p>}<form onSubmit={verifyMfa}><input type="text" name="username" autoComplete="username" value={email} readOnly hidden/><input type="password" name="password" autoComplete="current-password" value={password} readOnly hidden/><label>{(recovery||(!mfa.enrollment&&mfa.totp===false))?'Recovery code':'Verification code'}<input className="um-code-input" autoComplete="one-time-code" inputMode={(recovery||(!mfa.enrollment&&mfa.totp===false))?'text':'numeric'} value={code} onChange={e=>setCode(e.target.value)} required pattern={(recovery||(!mfa.enrollment&&mfa.totp===false))?undefined:'[0-9]{6}'} placeholder={(recovery||(!mfa.enrollment&&mfa.totp===false))?'Recovery code':'000000'}/></label>{error&&<p className="ws-error" role="alert">{error}</p>}<label className="um-trust-device"><input type="checkbox" checked={trustDevice} onChange={e=>setTrustDevice(e.target.checked)}/><span>Don’t ask again on this device for 30 days</span></label><button type="submit" className="ws-button primary um-signin-submit" disabled={submitting}>{submitting?'Verifying…':mfa.enrollment?'Verify and continue':'Continue'}<WorkspaceIcon name="arrow" size={16}/></button></form><div className="um-signin-secondary">{mfa.enrollment&&mfa.passkey_registration_options&&passkeysSupported()&&<button onClick={()=>{setEnrollmentView('passkey');setError(null);}}>Use a passkey instead</button>}{mfa.passkey_options&&passkeysSupported()&&<button onClick={()=>{setUseCode(false);setRecovery(false);setCode('');setError(null);}}>Use passkey instead</button>}{!mfa.enrollment&&mfa.totp!==false&&<button onClick={()=>{setRecovery(v=>!v);setCode('');setError(null);}}>{recovery?'Use authenticator app instead':'Use a recovery code'}</button>}<button onClick={()=>{setMfa(null);setUseCode(false);setCode('');setError(null);}}>Back to sign in</button></div></SignInLayout>;
  return <SignInLayout>
    <div className="um-signin-kicker"><span/> Welcome to Unite</div><h1>Welcome back.</h1><p className="um-signin-subtitle">Sign in to pick up where you left off.</p>
    <form onSubmit={handleSubmit}>
      <label>Work email<input name="username" type="email" autoComplete="username" placeholder="you@company.com" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label>Password<div className="um-password-field"><input name="password" aria-label="Password" type={showPassword?'text':'password'} autoComplete="current-password" placeholder="Enter your password" required value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" aria-label={showPassword?'Hide password':'Show password'} aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)}>{showPassword?'Hide':'Show'}</button></div></label>
      <label className="um-remember"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/><span>Keep me signed in for 30 days<small>Use only on a personal device. Customer accounts sign in with email and password.</small></span></label><div className="um-signin-help"><button type="button" onClick={()=>setPasswordRecovery(true)}>Forgot password?</button></div>
      {error&&<div className="ws-error" role="alert">{error}</div>}
      <button className="ws-button primary um-signin-submit" type="submit" disabled={submitting}>{submitting?'Signing in…':'Sign in'}<WorkspaceIcon name="arrow" size={17}/></button>
    </form>
    <div className="um-signin-register">New to Unite? <Link to={next?.startsWith('/welllink')?'/welllink#welllink-request':'/register'}>Request an account <span aria-hidden="true">↗</span></Link></div>
    {import.meta.env.DEV&&<details className="ws-details um-demo-access"><summary>Local demo access</summary><p>Sample accounts for development.</p><button type="button" className="ws-button" onClick={handleDemoAdmin} disabled={submitting}>Open admin console</button><p>Customer: sarah@atlanta-surgical.com / demo</p></details>}
  </SignInLayout>;
}
