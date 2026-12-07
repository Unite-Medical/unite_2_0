export function getContactPrefill({ quote, document, session, organization } = {}) {
  const quoteId = quote?.trim();
  const buyer = quoteId ? session : null;
  const [first = '', ...last] = buyer?.name?.trim().split(/\s+/) || [];
  return {
    first,
    last: last.join(' '),
    org: buyer ? organization?.name || '' : '',
    email: buyer?.email || '',
    message: quoteId
      ? `Didn't receive the signing link for quote ${quoteId}.`
      : document ? `Please send ${document.slice(0, 300)}.` : '',
  };
}
