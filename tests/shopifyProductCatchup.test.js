import test from 'node:test';
import assert from 'node:assert/strict';
import { mapShopifyProduct } from '../api/_lib/shopifyProductCatchup.js';
import { shopifyCatchupHash } from '../api/_lib/shopifyCatchup.js';

const template = {
  id: '1', variant_id: 'gid://shopify/ProductVariant/1', product_id: 'gid://shopify/Product/2',
  sku: 'OLD', name: 'Existing product', variant: 'Default Title', retail: 10, compare_at: 0,
  image: '', barcode: '', status: 'active', inventory: [], inventory_source_date: '2026-09-21',
  cost: null, review_note: '', revision: 0,
};
const source = {
  id: 900,
  admin_graphql_api_id: 'gid://shopify/Product/900',
  title: 'New supply',
  status: 'active',
  image: { src: 'https://cdn.shopify.com/new.png' },
  variants: [
    { id: 901, admin_graphql_api_id: 'gid://shopify/ProductVariant/901', title: 'Small', sku: 'NS', price: '12.50', compare_at_price: null, barcode: '100' },
    { id: 902, title: 'Large', sku: 'NL', price: '13.50', compare_at_price: '15.00', barcode: '101' },
  ],
};

test('maps new Shopify variants into the imported commerce_products row convention', () => {
  const rows = mapShopifyProduct(source, { runId: 'run-1', retrievedAt: '2026-10-22T12:00:00Z', template });
  assert.equal(rows.length, 2);
  const row = rows[0];
  assert.equal(row.table, 'commerce_products');
  assert.equal(row.id, '901');
  assert.equal(row.data.id, '901');
  assert.equal(row.data.variant_id, 'gid://shopify/ProductVariant/901');
  assert.equal(row.data.product_id, 'gid://shopify/Product/900');
  assert.equal(row.data.sku, 'NS');
  assert.equal(row.data.name, 'New supply');
  assert.equal(row.data.variant, 'Small');
  assert.equal(row.data.retail, 12.5);
  assert.equal(row.data.compare_at, 0);
  assert.equal(row.data.image, 'https://cdn.shopify.com/new.png');
  assert.equal(row.data.status, 'active');
  assert.deepEqual(row.data.inventory, []);
  assert.equal(row.data.inventory_source_date, null);
  assert.equal(row.data.cost, null);
  assert.equal(row.data.review_note, '');
  assert.equal(row.data.revision, 0);
  assert.deepEqual(row.data.catchup_import, {
    kind: 'shopify_product_recent_catchup_v1',
    run_id: 'run-1',
    source_payload_sha256: shopifyCatchupHash({ product: source, variant: source.variants[0] }),
    retrieved_at: '2026-10-22T12:00:00Z',
  });
});

test('maps only selected missing variants and keeps the shared product identity', () => {
  const rows = mapShopifyProduct(source, {
    runId: 'run-1', retrievedAt: '2026-10-22T12:00:00Z', template, variantIds: ['902'],
  });
  assert.deepEqual(rows.map(row => row.id), ['902']);
  assert.equal(rows[0].data.product_id, 'gid://shopify/Product/900');
  assert.equal(rows[0].data.compare_at, 15);
});
