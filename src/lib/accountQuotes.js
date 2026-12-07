export function getAccountQuoteState(quote, now) {
  const isExpired = quote.valid_until && new Date(quote.valid_until).getTime() <= now;
  const status = isExpired && quote.status !== 'accepted' ? 'expired' : (quote.status || 'draft');
  if ((status === 'sent' || status === 'draft') && quote.acceptance_token) return { status, signingPath: 'accept' };
  if (status === 'sent' && quote.issued_at) return { status, signingPath: 'email' };
  return { status, signingPath: null };
}
