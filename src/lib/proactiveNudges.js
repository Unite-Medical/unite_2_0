const STORE_KEY = 'um.chat.nudges.v1';
const SESSION_KEY = 'um.chat.nudge.session.v1';
const DAY = 24 * 60 * 60 * 1000;
export const DISMISS_COOLDOWN_MS = 7 * DAY;
export const REPEAT_COOLDOWN_MS = 3 * DAY;

export function shouldSuppressNudgeForMessengerActivity({ unreadCount = 0, messengerShown = false } = {}) {
  return Boolean(messengerShown) || Number(unreadCount) > 0;
}

function orderIdFrom(pathname) {
  const match = pathname.match(/^\/(?:account\/orders\/([^/]+)|orders\/([^/]+)\/track)$/);
  return match ? decodeURIComponent(match[1] || match[2]) : '';
}

function productNameFrom(title = '') {
  const name = String(title).split(/\s[|·]\s/)[0].trim();
  return name && !/^unite medical$/i.test(name) ? name : 'this product';
}

export function nudgeFor({ pathname = '/', role = '', name = '', documentTitle = '' } = {}) {
  const customer = ['customer', 'distributor'].includes(role);
  if (role && !customer) return null;
  const firstName = String(name || '').trim().split(/\s+/)[0];
  const orderId = orderIdFrom(pathname);

  if (orderId) return {
    id: 'order-help', delay: 12000,
    title: 'Questions about this order?',
    body: 'I can check its status and tracking, or help with a missing or damaged item.',
    chips: [
      { label: 'Where is my order?', message: `Where is my order ${orderId}?` },
      { label: 'Report a problem', message: `I have a problem with order ${orderId}.` },
    ],
  };
  if (pathname === '/dashboard') return {
    id: 'dashboard-welcome', delay: 8000,
    title: firstName ? `Welcome back, ${firstName}` : 'Welcome back',
    body: 'I can track an order, start a reorder or find an invoice for you.',
    chips: [
      { label: 'Track an order', message: 'Can you track my latest order?' },
      { label: 'Reorder', message: 'I want to reorder my last order.' },
      { label: 'Find an invoice', message: 'Can you find an invoice for me?' },
    ],
  };
  if (pathname === '/cart') return {
    id: 'cart-help', delay: 25000,
    title: 'Ready to check out?',
    body: 'Ask me about shipping times, sales tax, card fees or payment terms before you order.',
    chips: [
      { label: 'Shipping times', message: 'How long does shipping take?' },
      { label: 'Payment options', message: 'What payment options do I have?' },
    ],
  };
  if (/^\/products?\/[^/]+$/.test(pathname)) {
    const product = productNameFrom(documentTitle);
    return {
      id: 'product-help', delay: 15000,
      title: 'Questions about this product?',
      body: 'I can help with sizes, case packs, HCPCS codes and PDAC letters, or get you volume pricing.',
      chips: [
        { label: 'Volume pricing', message: `I'd like volume pricing for ${product}.` },
        { label: 'Sizing help', message: `Can you help me pick the right size of ${product}?` },
        { label: 'PDAC and HCPCS', message: `What are the HCPCS code and PDAC status for ${product}?` },
      ],
    };
  }
  if (pathname === '/catalog') return {
    id: 'catalog-help', delay: 25000,
    title: "Can't find what you need?",
    body: "Tell me the product or SKU. If we don't stock it, our sourcing team can usually find it.",
    chips: [
      { label: 'Find a product', message: "I'm looking for a product." },
      { label: 'Source an item', message: "I need an item that isn't in the catalog." },
    ],
  };
  if (pathname === '/register' && !customer) return {
    id: 'register-help', delay: 35000,
    title: 'Questions about opening an account?',
    body: 'Approval usually takes one business day. I can explain pricing, payment options and Net-30 terms.',
    chips: [
      { label: 'What do I need?', message: 'What do I need to open an account?' },
      { label: 'Net-30 terms', message: 'How do Net-30 terms work?' },
    ],
  };
  if (pathname === '/government') return {
    id: 'government-help', delay: 20000,
    title: 'Buying for the VA or a federal agency?',
    body: 'Unite holds MSPV BPA 36C24123A0077. I can answer contract questions or connect you with our government team.',
    chips: [
      { label: 'Ordering through MSPV', message: 'How do I order through the MSPV BPA?' },
      { label: 'Talk to the team', message: "I'd like to talk to your government team." },
    ],
  };
  if (pathname === '/' && !customer) return {
    id: 'home-welcome', delay: 30000,
    title: "Hi, I'm Unite's assistant",
    body: 'Ask me about products, pricing, sourcing or an existing order. I reply in seconds, day or night.',
    chips: [
      { label: 'Get a quote', message: "I'd like a quote." },
      { label: 'Open an account', message: 'How do I open an account?' },
      { label: 'Check an order', message: 'I want to check on an order.' },
    ],
  };
  return null;
}

function readJson(storage, key) {
  try { return JSON.parse(storage?.getItem(key) || '{}') || {}; } catch { return {}; }
}

function writeJson(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
}

export function nudgeAllowed(id, { local, session, now = Date.now() } = {}) {
  if (!id) return false;
  const sessionState = readJson(session, SESSION_KEY);
  if (sessionState.shown || sessionState.chatOpened) return false;
  const state = readJson(local, STORE_KEY);
  if (Number.isFinite(state.dismissedAt) && now - state.dismissedAt < DISMISS_COOLDOWN_MS) return false;
  const seenAt = state.seen?.[id];
  return !(Number.isFinite(seenAt) && now - seenAt < REPEAT_COOLDOWN_MS);
}

export function recordNudge(event, id, { local, session, now = Date.now() } = {}) {
  const sessionState = readJson(session, SESSION_KEY);
  const state = readJson(local, STORE_KEY);
  if (event === 'shown') {
    writeJson(session, SESSION_KEY, { ...sessionState, shown: true });
    writeJson(local, STORE_KEY, { ...state, seen: { ...(state.seen || {}), [id]: now } });
  } else if (event === 'dismissed') {
    writeJson(local, STORE_KEY, { ...state, dismissedAt: now });
  } else if (event === 'chat') {
    writeJson(session, SESSION_KEY, { ...sessionState, chatOpened: true });
  }
}
