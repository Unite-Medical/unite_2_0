import { normalizeShopifyId, shopifyCatchupHash } from './shopifyCatchup.js';

const MIRRORED_KEYS = Object.freeze([
  'id', 'variant_id', 'product_id', 'sku', 'name', 'variant', 'retail', 'compare_at',
  'image', 'barcode', 'status', 'inventory', 'inventory_source_date', 'cost', 'review_note', 'revision',
]);

function amount(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result) || result < 0) throw new Error(`invalid_${label}`);
  return result;
}

export function mapShopifyProduct(source, { runId, retrievedAt, template, variantIds } = {}) {
  const productId = normalizeShopifyId(source?.id, 'Product');
  if (typeof runId !== 'string' || !runId.trim()) throw new Error('run_id_required');
  if (typeof retrievedAt !== 'string' || !Number.isFinite(Date.parse(retrievedAt))) throw new Error('invalid_retrieved_at');
  if (!template || typeof template !== 'object' || MIRRORED_KEYS.some(key => !Object.hasOwn(template, key))) {
    throw new Error('commerce_product_template_shape_required');
  }
  if (!Array.isArray(source.variants)) throw new Error('shopify_product_variants_required');
  const selectedIds = variantIds == null ? null : new Set(variantIds.map(id => normalizeShopifyId(id, 'ProductVariant')));
  const rows = [];
  const seen = new Set();
  for (const variant of source.variants) {
    const id = normalizeShopifyId(variant.id, 'ProductVariant');
    if (seen.has(id)) throw new Error('duplicate_shopify_variant_id');
    seen.add(id);
    if (selectedIds && !selectedIds.has(id)) continue;
    const productGid = source.admin_graphql_api_id || `gid://shopify/Product/${productId}`;
    const variantGid = variant.admin_graphql_api_id || `gid://shopify/ProductVariant/${id}`;
    const image = source.image?.src
      || source.images?.find(candidate => candidate.id === variant.image_id)?.src
      || source.images?.[0]?.src
      || '';
    const data = {
      id,
      variant_id: variantGid,
      product_id: productGid,
      sku: variant.sku || '',
      name: source.title || '',
      variant: variant.title || '',
      retail: amount(variant.price, 'product_price'),
      compare_at: variant.compare_at_price == null || variant.compare_at_price === '' ? 0 : amount(variant.compare_at_price, 'compare_at_price'),
      image,
      barcode: variant.barcode || '',
      status: String(source.status || template.status).toLowerCase(),
      inventory: [],
      inventory_source_date: null,
      cost: template.cost ?? null,
      review_note: '',
      revision: 0,
      catchup_import: {
        kind: 'shopify_product_recent_catchup_v1',
        run_id: runId,
        source_payload_sha256: shopifyCatchupHash({ product: source, variant }),
        retrieved_at: retrievedAt,
      },
    };
    rows.push({ table: 'commerce_products', id, data });
  }
  if (selectedIds && [...selectedIds].some(id => !seen.has(id))) throw new Error('shopify_product_variant_not_found');
  return rows;
}
