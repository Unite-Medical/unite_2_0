const TABS = new Set(['quick', 'reorder', 'lists']);

export function defaultAccountOrderTab(pathname) {
  return String(pathname || '').replace(/\/+$/, '') === '/account/reorder' ? 'reorder' : 'quick';
}

export function resolveAccountOrderTab(pathname, search = '') {
  const requested = new URLSearchParams(search).get('tab');
  return TABS.has(requested) ? requested : defaultAccountOrderTab(pathname);
}

export function accountOrderTabSearch(pathname, search, tab) {
  const params = new URLSearchParams(search);
  if (!TABS.has(tab)) return params.toString();
  if (tab === defaultAccountOrderTab(pathname)) params.delete('tab');
  else params.set('tab', tab);
  return params.toString();
}
