export function getAccountQuoteState(quote, now) {
  const isExpired = quote.valid_until && new Date(quote.valid_until).getTime() <= now;
  const status = isExpired && quote.status !== 'accepted' ? 'expired' : (quote.status || 'draft');
  if ((status === 'sent' || status === 'draft') && quote.acceptance_token) return { status, signingPath: 'accept' };
  if (status === 'sent' && quote.issued_at) return { status, signingPath: 'email' };
  return { status, signingPath: null };
}

export function getNextQuoteExpiryDelay(quotes, now) {
  let next = Infinity;
  for (const quote of quotes) {
    if (quote.status === 'accepted' || !quote.valid_until) continue;
    const expiresAt = new Date(quote.valid_until).getTime();
    if (expiresAt > now && expiresAt < next) next = expiresAt;
  }
  return next === Infinity ? null : Math.min(next - now, 2_147_483_647);
}

export function getQuoteSupportUrl(quoteId) {
  return `/contact?reason=Support&quote=${encodeURIComponent(quoteId)}`;
}
