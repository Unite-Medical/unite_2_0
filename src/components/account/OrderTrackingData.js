export const SHIPMENT_PROGRESSION = [
  { status: 'label_created', label: 'Label printed', sub: 'our WMS issued tracking' },
  { status: 'in_transit', label: 'In transit', sub: 'Picked up by carrier' },
  { status: 'out_for_delivery', label: 'Out for delivery', sub: 'On the truck' },
  { status: 'delivered', label: 'Delivered', sub: 'Signed for at receiving' },
];

export function nextShipmentStatus(current) {
  const index = SHIPMENT_PROGRESSION.findIndex((step) => step.status === current);
  if (index === -1 || index === SHIPMENT_PROGRESSION.length - 1) return null;
  return SHIPMENT_PROGRESSION[index + 1];
}

export function shipmentProgressIndex(status) {
  return Math.max(0, SHIPMENT_PROGRESSION.findIndex((step) => step.status === status));
}
