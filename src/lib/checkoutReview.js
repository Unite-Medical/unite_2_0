export function reviewedPricesChanged(lines, cartItems) {
  const cartPrices = new Map(cartItems.map(({ sku, unit_price }) => [sku, Number(unit_price)]));
  return lines.some(({ sku, unit_price }) => cartPrices.get(sku) !== unit_price);
}

export function refreshedShippingOption(options, previous) {
  if (!previous) return { option: options[0], changed: false };
  const exact = options.find(({ id }) => id === previous.id);
  const matches = options.filter(({ carrier, service }) => carrier === previous.carrier && service === previous.service);
  const retained = exact || (matches.length === 1 ? matches[0] : null);
  return { option: retained || options[0], changed: !retained };
}

export function reviewDeadline({ expires_at, server_now }, receivedAt = performance.now()) {
  const ttl = Date.parse(expires_at) - Date.parse(server_now);
  return receivedAt + (Number.isFinite(ttl) ? Math.max(0, ttl) : 0);
}

export function reviewTimeRemaining(deadline, now = performance.now()) {
  return Math.max(0, deadline - now);
}

export function checkoutPlacementRequest({ attempt, request, idempotencyKey, estimate, selected, blocked }) {
  if (attempt) return attempt;
  if (blocked || !estimate || !selected) return null;
  return {
    ...request,
    idempotency_key: idempotencyKey,
    estimate_id: estimate.id,
    shipping_option_id: selected.id,
    ship_method: selected.service,
  };
}

export function checkoutPlacementFailure({ code, status, message }) {
  if (status === 409 && code === 'refresh_shipping_and_tax') return { kind: 'refresh' };
  if (code && (status === 400 || (status === 409 && !['idempotency_conflict', 'order_creation_conflict'].includes(code)))) {
    return { kind: 'rejected', message: message.replaceAll('_', ' ') };
  }
  return { kind: 'uncertain', message: 'We couldn’t confirm your order. It may have gone through.' };
}
