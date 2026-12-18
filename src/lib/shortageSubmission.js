// Use the public sourcing service. Local browser storage is not a receipt.
export function shortageRequest({ text, substitutes, email, org, count, accountEmail }) {
  const list = text.trim();
  if (!list || !count) throw new Error('Paste at least one item.');
  if (list.length > 20000 || list.split(/\r?\n/).filter(l => l.trim()).length > 200)
    throw new Error('Split your list into groups of up to 200 lines and 20,000 characters.');
  const details = ['Shortage list', list];
  // The service always uses the signed-in address as the primary contact;
  // for guests with an organization name, include the email so AdminSourcing
  // and the assignment notice show where to send the quote.
  if (accountEmail && accountEmail.toLowerCase() !== email.trim().toLowerCase())
    details.push('Requested follow-up email: ' + email.trim());
  else if (!accountEmail && org.trim() && email.trim())
    details.push('Contact email: ' + email.trim());
  if (substitutes.trim()) details.push('Buyer-approved alternatives:\n' + substitutes.trim());
  return {
    path: 'source',
    organization_name: org.trim(),
    contact_email: email.trim(),
    product_description: details.join('\n\n'),
    quantity_text: count + (count === 1 ? ' item' : ' items') + ' (quantities in list)',
  };
}

// A retry after a lost response must not create a second task.
export async function sendShortageRequest(input, attempt, send = fetch) {
  const body = JSON.stringify(input);
  if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
  const response = await send('/api/sourcing/request', {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, idempotency_key: attempt.current.key }),
  });
  const result = await response.json();
  if (!response.ok || result?.ok !== true || !/^src_[0-9a-f]{24}$/.test(result.request?.id))
    throw new Error('Sourcing receipt unavailable');
  attempt.current = null;
  return result.request.id;
}
