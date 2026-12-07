export function reviewedPricesChanged(lines, cartItems) {
  const cartPrices = new Map(cartItems.map(({ sku, unit_price }) => [sku, Number(unit_price)]));
  return lines.some(({ sku, unit_price }) => cartPrices.get(sku) !== unit_price);
}

export function reviewTimeRemaining(expiresAt, now = Date.now()) {
  const expires = Date.parse(expiresAt);
  return Number.isFinite(expires) ? Math.max(0, expires - now) : 0;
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
