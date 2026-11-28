import test from 'node:test';
import assert from 'node:assert/strict';
import { shipmentMetricsLabel } from '../src/lib/shipmentMetrics.js';

test('shipment metrics stay hidden when cartons and weight are missing', () => {
  assert.equal(shipmentMetricsLabel({ cartons: null, weight_lbs: undefined }), '');
  assert.equal(shipmentMetricsLabel(null), '');
});

test('shipment metrics show only the known carton or weight value', () => {
  assert.equal(shipmentMetricsLabel({ cartons: 2, weight_lbs: null }), '2 cartons');
  assert.equal(shipmentMetricsLabel({ cartons: undefined, weight_lbs: 125 }), '125 lbs');
});

test('shipment metrics show both values when present', () => {
  assert.equal(shipmentMetricsLabel({ cartons: 2, weight_lbs: 125 }), '2 cartons · 125 lbs');
});
