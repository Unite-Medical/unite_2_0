import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { auth } from '../../lib/auth.js';
import { createMessenger, messengerAllowed, messengerOpenCommand, registerMessengerActivityListeners, scheduleMessengerBootOnIdle } from '../../lib/intercomMessenger.js';
import { nudgeAllowed, nudgeFor, recordNudge, shouldSuppressNudgeForMessengerActivity } from '../../lib/proactiveNudges.js';

const storage = (name) => { try { return window[name]; } catch { return null; } };
const nudgeStores = () => ({ local: storage('localStorage'), session: storage('sessionStorage') });

let messenger;

export function IntercomMessenger() {
  const { pathname, search, hash } = useLocation();
  const session = auth.use();
  const [requested, setRequested] = useState(false);
  const [bootRequestedPrincipal, setBootRequestedPrincipal] = useState('');
  const [idleBootReset, setIdleBootReset] = useState(0);
  const [messengerBootRevision, setMessengerBootRevision] = useState(0);
  const messengerBootedRef = useRef(false);
  const openPending = useRef(null);
  const [nudgeState, setNudgeState] = useState({ path: '', value: null });
  const [suppressedNudgePaths, setSuppressedNudgePaths] = useState(() => new Set());
  const suppressedNudgePathsRef = useRef(suppressedNudgePaths);
  const activityListenersRegistered = useRef(false);
  const nudge = nudgeState.path === pathname && !suppressedNudgePaths.has(pathname) ? nudgeState.value : null;
  const allowed = messengerAllowed(window.location);
  const customer = ['customer', 'distributor'].includes(session?.role);
  const principal = session ? `${session.user_id}:${session.org_id}:${session.role}:${session.session_revision || 0}` : 'anonymous';
  const bootRequested = bootRequestedPrincipal === principal;
  const previousPrincipal = useRef(principal);
  const suppressPageNudge = useCallback(() => {
    const path = window.location.pathname;
    if (suppressedNudgePathsRef.current.has(path)) return;
    const next = new Set(suppressedNudgePathsRef.current);
    next.add(path);
    suppressedNudgePathsRef.current = next;
    setSuppressedNudgePaths(next);
    setNudgeState((current) => current.path === path ? { path, value: null } : current);
  }, []);
  useEffect(() => {
    const onStorage = (event) => {
      if (['um.session.v1', 'um.logout.pending.v1'].includes(event.key)) {
        messenger?.reset();
        messengerBootedRef.current = false;
        activityListenersRegistered.current = false;
        setRequested(false);
        setBootRequestedPrincipal('');
        setIdleBootReset((value) => value + 1);
        auth.bootstrap();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!allowed || bootRequested) return undefined;
    return scheduleMessengerBootOnIdle(window, () => setBootRequestedPrincipal(principal));
  }, [allowed, bootRequested, idleBootReset, principal]);
  useEffect(() => {
    if (!allowed) {
      messenger?.reset();
      messengerBootedRef.current = false;
      activityListenersRegistered.current = false;
      return;
    }
    if (previousPrincipal.current !== principal) {
      messenger?.reset();
      previousPrincipal.current = principal;
      messengerBootedRef.current = false;
      activityListenersRegistered.current = false;
    }
    if (!bootRequested) return undefined;
    messenger ||= createMessenger(window, document, 'w9bdofob', { onError: () => {
      messengerBootedRef.current = false;
      activityListenersRegistered.current = false;
      setRequested(false);
      setBootRequestedPrincipal('');
      setIdleBootReset((value) => value + 1);
    } });
    const controller = new AbortController();
    let identityTimer;
    const fetchIdentityToken = async () => {
      const response = await fetch('/api/intercom/messenger-token', { method: 'POST', credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error('intercom_identity_unavailable');
      const data = await response.json();
      if (typeof data.token !== 'string' || !data.token.trim()) throw new Error('intercom_identity_unavailable');
      return data.token;
    };
    const refreshIdentity = async () => {
      try {
        const token = await fetchIdentityToken();
        if (!controller.signal.aborted) window.Intercom?.('update', { intercom_user_jwt: token });
      } catch { /* Keep chat available when identity refresh is unavailable. */ }
    };
    const boot = async () => {
      let userJwt;
      if (customer) {
        try { userJwt = await fetchIdentityToken(); } catch { /* Anonymous chat remains available. */ }
      }
      if (controller.signal.aborted) return;
      if (messenger.isActive()) {
        if (userJwt) window.Intercom?.('update', { intercom_user_jwt: userJwt });
        else messenger.sync(window.location);
      } else {
        messenger.sync(window.location, { userJwt });
      }
      messengerBootedRef.current = messenger.isActive();
      if (messengerBootedRef.current) setMessengerBootRevision((revision) => revision + 1);
      if (!activityListenersRegistered.current) {
        activityListenersRegistered.current = registerMessengerActivityListeners(window.Intercom, (activity) => {
          if (shouldSuppressNudgeForMessengerActivity(activity)) suppressPageNudge();
        });
      }
      if (openPending.current) {
        const [command, ...args] = messengerOpenCommand(openPending.current.message);
        window.Intercom?.(command, ...args);
        openPending.current = null;
      }
      if (customer) identityTimer = setInterval(refreshIdentity, 50 * 60 * 1000);
    };
    boot();
    return () => {
      controller.abort();
      clearInterval(identityTimer);
    };
  }, [principal, customer, bootRequested, allowed, suppressPageNudge]);
  useEffect(() => {
    if (bootRequested && allowed && messenger?.isActive()) messenger.sync(window.location);
  }, [pathname, search, hash, bootRequested, allowed]);
  useEffect(() => {
    if (!bootRequested || !allowed || !customer || !messengerBootedRef.current) return;
    const controller = new AbortController();
    // Token issuance is disabled server-side until the private connector is approved.
    // These short-lived tokens only authorize the Fin read-only staging API.
    const refresh = async () => {
      try {
        window.Intercom?.('setAuthTokens', { unite_customer_token: '' });
        const response = await fetch('/api/fin/customer-token', { method: 'POST', credentials: 'same-origin', signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted && typeof data.token === 'string') {
          window.Intercom?.('setAuthTokens', { unite_customer_token: data.token });
        }
      } catch { /* Anonymous chat remains available when verification is unavailable. */ }
    };
    refresh();
    const timer = setInterval(refresh, 10 * 60 * 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [pathname, search, hash, principal, customer, bootRequested, allowed, messengerBootRevision]);
  useEffect(() => {
    if (!allowed || requested || suppressedNudgePaths.has(pathname)) return undefined;
    const candidate = nudgeFor({ pathname, role: session?.role, name: session?.name, documentTitle: document.title });
    if (!candidate || !nudgeAllowed(candidate.id, nudgeStores())) return undefined;
    const timer = setTimeout(() => {
      if (document.visibilityState === 'hidden' || suppressedNudgePathsRef.current.has(pathname) || !nudgeAllowed(candidate.id, nudgeStores())) return;
      const current = nudgeFor({ pathname, role: session?.role, name: session?.name, documentTitle: document.title }) || candidate;
      recordNudge('shown', current.id, nudgeStores());
      setNudgeState({ path: pathname, value: current });
    }, candidate.delay);
    return () => clearTimeout(timer);
  }, [pathname, allowed, requested, session?.role, session?.name, suppressedNudgePaths]);
  const openChat = (message) => {
    recordNudge('chat', nudge?.id, nudgeStores());
    setNudgeState({ path: pathname, value: null });
    setRequested(true);
    setBootRequestedPrincipal(principal);
    if (messenger?.isActive()) {
      const [command, ...args] = messengerOpenCommand(message);
      window.Intercom?.(command, ...args);
    } else {
      openPending.current = { message };
    }
  };
  const dismissNudge = () => {
    recordNudge('dismissed', nudge?.id, nudgeStores());
    setNudgeState({ path: pathname, value: null });
  };
  if (!allowed) return null;
  return (
    <div className={`um-chat-dock${pathname === '/' ? ' is-home' : ''}`}>
      {nudge && (
        <section className="um-chat-nudge" role="dialog" aria-labelledby="um-chat-nudge-title" aria-describedby="um-chat-nudge-body">
          <header className="um-chat-nudge-head">
            <span className="um-chat-avatar" aria-hidden="true"><img src="/brand/unite-intercom-launcher.png" width="22" height="22" alt="" /></span>
            <span className="um-chat-nudge-from"><strong>Unite assistant</strong><span><i aria-hidden="true" /> Online now</span></span>
            <button type="button" className="um-chat-nudge-close" onClick={dismissNudge} aria-label="Dismiss message">
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </button>
          </header>
          <button type="button" className="um-chat-nudge-copy" onClick={() => openChat()}>
            <strong id="um-chat-nudge-title">{nudge.title}</strong>
            <span id="um-chat-nudge-body">{nudge.body}</span>
          </button>
          <div className="um-chat-nudge-chips">
            {nudge.chips.map((chip) => (
              <button type="button" key={chip.label} onClick={() => openChat(chip.message)}>{chip.label}</button>
            ))}
          </div>
        </section>
      )}
      <button type="button" className="um-chat-launcher" onClick={() => openChat()} aria-label="Chat with Unite">
        <span className="um-chat-launcher-mark" aria-hidden="true">
          <img src="/brand/unite-intercom-launcher.png" width="28" height="28" alt="" />
          <i />
        </span>
        <span className="um-chat-label"><strong>Chat with Unite</strong><span>Replies in seconds</span></span>
      </button>
    </div>
  );
}
