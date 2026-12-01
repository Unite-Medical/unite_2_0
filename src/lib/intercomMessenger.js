const PUBLIC_PATH = /^\/(?:$|catalog(?:\/|$)|products?(?:\/|$)|about(?:\/|$)|contact(?:\/|$)|support(?:\/|$)|services(?:\/|$)|segments(?:\/|$)|blog(?:\/|$)|resources(?:\/|$)|regenicool(?:\/|$)|compliance(?:\/|$)|locations(?:\/|$)|careers(?:\/|$)|portfolio(?:\/|$)|procurement(?:\/|$)|government(?:\/|$)|privacy$|terms$|returns$|shipping$|register$|cart$|dashboard$|account\/(?:orders\/[^/]+|invoices|quotes|order|reorder|settings)$|orders\/[^/]+\/track$)/;

export function messengerAllowed(location) {
  return ['staging.unitemedical.net', 'unitemedical.net', 'www.unitemedical.net'].includes(location.hostname)
    && PUBLIC_PATH.test(location.pathname)
    && !location.search && !location.hash;
}

export function messengerOpenCommand(message) {
  return message ? ['showNewMessage', message] : ['show'];
}

export function scheduleMessengerBootOnIdle(win, callback) {
  if (typeof win.requestIdleCallback === 'function') {
    const idleId = win.requestIdleCallback(callback, { timeout: 4000 });
    return () => win.cancelIdleCallback?.(idleId);
  }
  const timerId = win.setTimeout(callback, 4000);
  return () => win.clearTimeout(timerId);
}

export function registerMessengerActivityListeners(intercom, onActivity) {
  if (typeof intercom !== 'function') return false;
  intercom('onShow', () => onActivity({ messengerShown: true }));
  intercom('onUnreadCountChange', (unreadCount) => {
    if (Number(unreadCount) > 0) onActivity({ unreadCount });
  });
  return true;
}

export function createMessenger(win, doc, appId, {onError} = {}) {
  let active = false;
  let lastPath = '';
  return {
    reset() {
      if (active) win.Intercom?.('shutdown');
      active = false;
      lastPath = '';
    },
    isActive() {
      return active;
    },
    sync(location, { userJwt } = {}) {
      if (!messengerAllowed(location)) {
        if (active) win.Intercom?.('shutdown');
        active = false;
        lastPath = '';
        return;
      }
      if (typeof win.Intercom !== 'function') {
        const queue = (...args) => queue.q.push(args);
        queue.q = [];
        win.Intercom = queue;
      }
      if (!active) {
        const payload = { app_id: appId, api_base: 'https://api-iam.intercom.io', hide_default_launcher: true };
        if (typeof userJwt === 'string' && userJwt.trim()) payload.intercom_user_jwt = userJwt;
        win.Intercom('boot', payload);
        active = true;
      } else if (lastPath !== location.pathname) {
        win.Intercom('update');
      }
      lastPath = location.pathname;
      if (!doc.getElementById('unite-intercom-widget')) {
        const script = doc.createElement('script');
        script.id = 'unite-intercom-widget';
        script.async = true;
        script.src = `https://widget.intercom.io/widget/${appId}`;
        script.onerror = () => {
          active = false;
          script.remove();
          onError?.();
        };
        doc.head.appendChild(script);
      }
    },
  };
}
