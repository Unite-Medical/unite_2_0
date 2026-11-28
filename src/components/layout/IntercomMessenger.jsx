import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { auth } from '../../lib/auth.js';
import { createMessenger, messengerAllowed } from '../../lib/intercomMessenger.js';

let messenger;

export function IntercomMessenger() {
  const { pathname, search, hash } = useLocation();
  const session = auth.use();
  const customer = ['customer', 'distributor'].includes(session?.role);
  const principal = session ? `${session.user_id}:${session.org_id}:${session.role}:${session.session_revision || 0}` : 'anonymous';
  const previousPrincipal = useRef(null);
  const allowed = messengerAllowed({ hostname: window.location.hostname, pathname, search, hash });
  useEffect(() => {
    const onStorage = (event) => {
      if (['um.session.v1', 'um.logout.pending.v1'].includes(event.key)) {
        messenger?.reset();
        auth.bootstrap();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    messenger ||= createMessenger(window, document, 'w9bdofob');
    if (previousPrincipal.current !== principal) messenger.reset();
    previousPrincipal.current = principal;
    if (!allowed) {
      messenger.sync(window.location);
      return;
    }
    if (!customer) {
      messenger.sync(window.location);
      return;
    }
    if (messenger.isActive()) return;
    const controller = new AbortController();
    const fetchIdentityToken = async () => {
      const response = await fetch('/api/intercom/messenger-token', { method: 'POST', credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error('intercom_identity_unavailable');
      const data = await response.json();
      if (typeof data.token !== 'string' || !data.token.trim()) throw new Error('intercom_identity_unavailable');
      return data.token;
    };
    const boot = async () => {
      try {
        const token = await fetchIdentityToken();
        if (!controller.signal.aborted) messenger.sync(window.location, { userJwt: token });
      } catch {
        if (!controller.signal.aborted) messenger.sync(window.location);
      }
    };
    const refreshIdentity = async () => {
      try {
        const token = await fetchIdentityToken();
        if (!controller.signal.aborted) window.Intercom?.('update', { intercom_user_jwt: token });
      } catch { /* Keep chat available when identity refresh is unavailable. */ }
    };
    boot();
    const timer = setInterval(refreshIdentity, 50 * 60 * 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [allowed, principal, customer]);
  useEffect(() => {
    if (messenger?.isActive()) messenger.sync(window.location);
  }, [pathname, search, hash]);
  useEffect(() => {
    if (!messengerAllowed(window.location) || !customer) return;
    const controller = new AbortController();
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
  }, [pathname, search, hash, principal, customer]);
  return null;
}
