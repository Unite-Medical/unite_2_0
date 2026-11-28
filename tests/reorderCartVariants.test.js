import test from 'node:test';
import assert from 'node:assert/strict';
import { addReorderLinesToCart } from '../src/lib/reorder.js';

test('reorder adds a variant by parent product id and skips unknown SKUs', () => {
  const calls = [];
  const products = [{
    id: 'PARENT-1',
    sku: 'PARENT-1',
    name: 'Widget',
    variants: [{ sku: 'VARIANT-1', title: 'Large pack' }],
  }];

  const skipped = addReorderLinesToCart([
    { sku: 'VARIANT-1', qty: 3 },
    { sku: 'UNKNOWN-REORDER-SKU', qty: 1 },
  ], {
    products,
    addLine: (...args) => {
      calls.push(args);
      return { ok: true };
    },
  });

  assert.deepEqual(calls, [['PARENT-1', 3, { sku: 'VARIANT-1', title: 'Large pack' }]]);
  assert.deepEqual(skipped, ['UNKNOWN-REORDER-SKU']);
});
