/** The migrated commerce catalog is the same source used by staff order drafts.
 * Once populated, it replaces the retired products table for self-serve pricing.
 * Only active, publicly listed SKUs with a positive retail price can be quoted.
 * Customer contract pricing continues through resolveAuthoritativePrice.
 */
import { PUBLIC_CATALOG } from '../../src/data/publicCatalog.generated.js';
import { withQaProducts } from '../../src/data/qaCatalog.js';

export function buildQuickQuoteCatalog(legacyProducts = [], commerceProducts = [], publicProducts = withQaProducts(PUBLIC_CATALOG.products, process.env.UNITE_ENVIRONMENT)) {
  if (!commerceProducts.length) return legacyProducts;
  const publicSkus = new Map();
  for (const product of publicProducts) {
    publicSkus.set(product.sku, product);
    for (const variant of product.variants || []) publicSkus.set(variant.sku, product);
  }
  const activeCounts = new Map();
  for (const { sku: raw, status } of commerceProducts) {
    const sku = String(raw || '').trim();
    if (status === 'active') activeCounts.set(sku, (activeCounts.get(sku) || 0) + 1);
  }
  const legacy = new Map(legacyProducts.map(p => [p.sku, p]));
  return commerceProducts.flatMap(product => {
    const sku = String(product.sku || '').trim();
    const published = publicSkus.get(sku);
    if (!published || (activeCounts.has(sku) && product.status !== 'active')) return [];
    const previous = legacy.get(sku);
    const variant = published.variants?.find(v => v.sku === sku);
    const price = Number(product.retail);
    const quoteOnly = activeCounts.get(sku) !== 1 || published.quote_only || product.status !== 'active' || !Number.isFinite(price) || price <= 0;
    return [{
      id: product.id, sku,
      name: [product.name || published.name, variant?.title].filter(Boolean).join(' · '),
      variant_id: product.variant_id,
      shipping_packages: product.shipping_packages ?? previous?.shipping_packages,
      stripe_tax_code: product.stripe_tax_code ?? previous?.stripe_tax_code,
      price: quoteOnly ? null : price,
      quote_only: Boolean(quoteOnly),
      catalog_source: 'commerce_products',
    }];
  });
}

export async function loadQuickQuoteCatalog(sql) {
  const rows = await sql`SELECT tbl,data FROM um_rows WHERE tbl IN ('products','commerce_products') AND deleted=false`;
  return buildQuickQuoteCatalog(
    rows.filter(row => row.tbl === 'products').map(row => row.data),
    rows.filter(row => row.tbl === 'commerce_products').map(row => row.data),
  );
}
