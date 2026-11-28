import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { auth } from '../../lib/auth.js';
import { createMessenger, messengerAllowed } from '../../lib/intercomMessenger.js';

let messenger;

export function IntercomMessenger() {
  const { pathname, search, hash } = useLocation();
  const session = auth.use();
  const [requested, setRequested] = useState(false);
  const [messengerBooted, setMessengerBooted] = useState(false);
  const messengerBootedRef = useRef(false);
  const openPending = useRef(false);
  const allowed = messengerAllowed(window.location);
  const customer = ['customer', 'distributor'].includes(session?.role);
  const principal = session ? `${session.user_id}:${session.org_id}:${session.role}:${session.session_revision || 0}` : 'anonymous';
  const previousPrincipal = useRef(principal);
  useEffect(() => {
    const onStorage = (event) => {
      if (['um.session.v1', 'um.logout.pending.v1'].includes(event.key)) {
        messenger?.reset();
        messengerBootedRef.current = false;
        setMessengerBooted(false);
        setRequested(false);
        auth.bootstrap();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!requested || !allowed) {
      messenger?.reset();
      messengerBootedRef.current = false;
      setMessengerBooted(false);
      return;
    }
    messenger ||= createMessenger(window, document, 'w9bdofob', { onError: () => {
      messengerBootedRef.current = false;
      setMessengerBooted(false);
      setRequested(false);
    } });
    if (previousPrincipal.current !== principal) {
      messenger.reset();
      messengerBootedRef.current = false;
      setMessengerBooted(false);
    }
    previousPrincipal.current = principal;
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
      setMessengerBooted(messengerBootedRef.current);
      if (openPending.current) { window.Intercom?.('show'); openPending.current = false; }
      if (customer) identityTimer = setInterval(refreshIdentity, 50 * 60 * 1000);
    };
    boot();
    return () => {
      controller.abort();
      clearInterval(identityTimer);
    };
  }, [principal, customer, requested, allowed]);
  useEffect(() => {
    if (requested && allowed && messenger?.isActive()) messenger.sync(window.location);
  }, [pathname, search, hash, requested, allowed]);
  useEffect(() => {
    if (!requested || !allowed || !customer || !messengerBootedRef.current) return;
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
  }, [pathname, search, hash, principal, customer, requested, allowed, messengerBooted]);
  return allowed ? (
    <button className={`um-chat-launcher${pathname === '/' ? ' is-home' : ''}`} onClick={() => {
      if (requested) window.Intercom?.('show');
      else { openPending.current = true; setRequested(true); }
    }} aria-label="Chat with Unite">
      <img src="/brand/unite-intercom-launcher.png" width="36" height="36" alt="" aria-hidden="true" />
      <span className="um-chat-label">Chat with Unite</span>
    </button>
  ) : null;
}
