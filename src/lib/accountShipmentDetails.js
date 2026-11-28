export function accountShipmentDetails(order, shipments = [], items = []) {
  const plans = Array.isArray(order?.shipment_plan) ? order.shipment_plan : [];
  const singleShipmentOrder = Math.max(plans.length, shipments.length) <= 1;
  const usedShipments = new Set();
  const details = [];

  function itemsForPlan(plan) {
    if (Array.isArray(plan?.items) && plan.items.length) {
      return plan.items.map((allocation, index) => {
        const item = items.find((row) => row.sku === allocation.sku);
        return {
          ...item,
          id: item?.id || `${plan.id || 'shipment'}:${index}`,
          sku: allocation.sku,
          name: item?.name || allocation.sku,
          qty: allocation.qty,
        };
      }).filter((item) => Number(item.qty) > 0);
    }
    return singleShipmentOrder ? items : [];
  }

  plans.forEach((plan, index) => {
    let shipmentIndex = shipments.findIndex((shipment, candidate) => (
      !usedShipments.has(candidate)
      && (shipment.shipment_plan_id
        ? shipment.shipment_plan_id === plan.id
        : Boolean(plan.id) && shipment.id === plan.id)
    ));
    const positionalShipment = shipments[index];
    const hasPlanIdMatch = positionalShipment && plans.some(({ id }) => id && id === positionalShipment.id);
    if (
      shipmentIndex < 0
      && plans.length === shipments.length
      && positionalShipment
      && !usedShipments.has(index)
      && !positionalShipment.shipment_plan_id
      && !hasPlanIdMatch
    ) shipmentIndex = index;
    const shipment = shipmentIndex >= 0 ? shipments[shipmentIndex] : null;
    if (shipmentIndex >= 0) usedShipments.add(shipmentIndex);
    details.push({
      plan,
      shipment,
      items: itemsForPlan(plan),
      cancelled: plan?.status === 'cancelled',
    });
  });

  shipments.forEach((shipment, index) => {
    if (usedShipments.has(index)) return;
      details.push({ plan: null, shipment, items: singleShipmentOrder ? items : [], cancelled: false });
  });

  return details;
}
