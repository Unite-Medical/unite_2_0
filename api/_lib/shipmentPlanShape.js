// Orders shipped in planned parts: a warehouse/supplier split, or an order bought entirely from suppliers for the warehouse.
// These are fulfilled one shipment at a time in the shipment workspace, never by the single-shipment warehouse flow.
export function hasPlannedShipments(order) {
  const plan = order?.shipment_plan;
  return Array.isArray(plan) && (plan.length > 1 || plan.some((s) => s?.supply));
}
