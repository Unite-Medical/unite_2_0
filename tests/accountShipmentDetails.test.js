import test from 'node:test';
import assert from 'node:assert/strict';
import { accountShipmentDetails } from '../src/lib/accountShipmentDetails.js';

test('split shipment details use each plan allocation and preserve plan timing and freight', () => {
  const order = {
    shipment_plan: [
      { id: 'plan-1', items: [{ sku: 'SKU-A', qty: 2 }], phase: 'Phase 1', timing: '2025-01-20', freight: 12.5, freight_status: 'approved' },
      { id: 'plan-2', items: [{ sku: 'SKU-B', qty: 1 }], phase: 'Phase 2', timing: '2025-02-01', freight: 8, freight_status: 'pending' },
    ],
  };
  const shipments = [
    { id: 'shipment-1', shipment_plan_id: 'plan-1' },
    { id: 'shipment-2', shipment_plan_id: 'plan-2' },
  ];
  const items = [
    { id: 'item-a', sku: 'SKU-A', name: 'Product A', qty: 3 },
    { id: 'item-b', sku: 'SKU-B', name: 'Product B', qty: 1 },
  ];

  const details = accountShipmentDetails(order, shipments, items);

  assert.deepEqual(details.map((detail) => detail.shipment.id), ['shipment-1', 'shipment-2']);
  assert.deepEqual(details.map((detail) => detail.items.map(({ sku, qty }) => ({ sku, qty }))), [
    [{ sku: 'SKU-A', qty: 2 }],
    [{ sku: 'SKU-B', qty: 1 }],
  ]);
  assert.deepEqual(details.map((detail) => [detail.plan.timing, detail.plan.freight]), [
    ['2025-01-20', 12.5],
    ['2025-02-01', 8],
  ]);
});

test('only a single-shipment order falls back to all order items', () => {
  const items = [{ id: 'item-a', sku: 'SKU-A', qty: 2 }];
  const single = accountShipmentDetails({ shipment_plan: [] }, [{ id: 'shipment-1' }], items);
  const split = accountShipmentDetails({
    shipment_plan: [
      { id: 'plan-1', items: [] },
      { id: 'plan-2', items: [] },
    ],
  }, [{ id: 'shipment-1' }, { id: 'shipment-2' }], items);

  assert.deepEqual(single[0].items, items);
  assert.deepEqual(split.map((detail) => detail.items), [[], []]);
});

test('shipment plan IDs keep later split shipments from being assigned by position', () => {
  const order = {
    shipment_plan: [
      { id: 'plan-1', items: [{ sku: 'SKU-A', qty: 1 }] },
      { id: 'plan-2', items: [{ sku: 'SKU-B', qty: 1 }] },
    ],
  };
  const shipment = { id: 'shipment-2', shipment_plan_id: 'plan-2' };

  const details = accountShipmentDetails(order, [shipment], []);

  assert.equal(details[0].shipment, null);
  assert.equal(details[1].shipment, shipment);
});

test('shipments assigned to unknown plan IDs stay in the unmatched trailing entries', () => {
  const order = { shipment_plan: [{ id: 'plan-1' }, { id: 'plan-2' }] };
  const shipment = { id: 'shipment-unknown', shipment_plan_id: 'plan-unknown' };

  const details = accountShipmentDetails(order, [shipment], []);

  assert.deepEqual(details.map(({ plan, shipment: matched }) => ({
    planId: plan?.id || null,
    shipmentId: matched?.id || null,
  })), [
    { planId: 'plan-1', shipmentId: null },
    { planId: 'plan-2', shipmentId: null },
    { planId: null, shipmentId: 'shipment-unknown' },
  ]);
});

test('unidentified shipments use positional matching only when plan and shipment counts match', () => {
  const order = { shipment_plan: [{ id: 'plan-1' }, { id: 'plan-2' }] };
  const shipments = [{ id: 'shipment-1' }, { id: 'shipment-2' }];

  const details = accountShipmentDetails(order, shipments, []);

  assert.deepEqual(details.map(({ shipment }) => shipment.id), ['shipment-1', 'shipment-2']);
});

test('cancelled shipment plans are marked instead of pending tracking', () => {
  const [detail] = accountShipmentDetails({
    shipment_plan: [{ id: 'plan-cancelled', status: 'cancelled' }],
  });

  assert.equal(detail.cancelled, true);
  assert.equal(detail.plan.status, 'cancelled');
});
