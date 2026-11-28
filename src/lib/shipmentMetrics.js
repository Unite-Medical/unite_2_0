function hasMetric(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

export function shipmentMetricsLabel(shipment) {
  const metrics = [];
  if (hasMetric(shipment?.cartons)) metrics.push(`${shipment.cartons} cartons`);
  if (hasMetric(shipment?.weight_lbs)) metrics.push(`${shipment.weight_lbs} lbs`);
  return metrics.join(' · ');
}
