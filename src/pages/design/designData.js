import { useMemo, useState } from 'react';
import { STOREFRONT_PRODUCTS, storefrontProduct } from '../../lib/storefrontCatalog.js';
import { PRODUCT_IMG } from '../../lib/imageMap.js';
import { categorize, M6_CATEGORIES } from '../../lib/taxonomy.js';
import { productDescription, productDocuments } from '../../lib/productCopy.js';
import { auth } from '../../lib/auth.js';
import { db } from '../../lib/db.js';
import { commerceAccessFor } from '../../lib/accessPolicy.js';
import { cartStore } from '../../store/cart.js';

export const PHONE = '833.868.6483';
export const PHONE_HREF = 'tel:+18338686483';
export const productHref = (option, sku) => (
  option === 'd'
    ? `/products/${encodeURIComponent(sku)}`
    : `/design/${option}/products/${encodeURIComponent(sku)}`
);
export const productSkuForRoute = (value) => (
  STOREFRONT_PRODUCTS.find((product) => product.handle === value)?.sku || value
);

const STUDIO = new Set(['APN 3001', 'VA1S50S', 'WFLUAB-POC-25', 'PWB6061-XS-T', 'AM150', '21IN-1003000008-B', 'RA2-E02401', '6935299', 'PWB6061-XS-S', 'BC3349-1', 'LO2742']);
export const studioImage = (sku) => (STUDIO.has(sku) ? `/images/design-lab/products/${sku.replace(/ /g, '_')}.webp` : null);
const IN_USE = new Set(['VA1S50S', 'APN 3001', 'PWB6061-XS-T']);
export const inUseImage = (sku) => (IN_USE.has(sku) ? `/images/design-lab/products/inuse-${sku.replace(/ /g, '_')}.webp` : null);
export const imageFor = (p) => studioImage(p?.sku) || p?.hero_image || p?.images?.[0] || PRODUCT_IMG[p?.sku] || null;

export const CATEGORY_META = {
  'Bracing & Orthotics': { short: 'Bracing', blurb: 'Ankle, knee, back and walking boots.', image: '/images/design-lab/cat-bracing.webp' },
  'Diagnostic Tests': { short: 'Diagnostics', blurb: 'Rapid COVID, flu and drug screening tests.', image: '/images/design-lab/cat-diagnostics.webp' },
  'medava® · American-Made PPE': { short: 'American-made medava®', blurb: 'Verified U.S.-made medava® gloves, masks, respirators and shoe covers.', image: '/images/design-lab/cat-ppe.webp' },
  'General PPE': { short: 'General PPE', blurb: 'Exam gloves, masks and protective apparel.', image: '/images/design-lab/cat-ppe.webp' },
  'RegeniCool™ Pro': { short: 'RegeniCool™ Pro', blurb: 'The cold therapy unit and compatible knee, hip and shoulder wraps.', image: '/images/regenicool/red-device.png' },
  Syringes: { short: 'Syringes', blurb: 'Luer lock syringes from 1 to 60 mL.', image: '/images/design-lab/cat-syringes.webp' },
  'Surgical & Sterile Processing': { short: 'Surgical supplies', blurb: 'Surgical supplies, warming products and instrument tray protection.', image: '/images/design-lab/cat-essentials.webp' },
  Supplements: { short: 'Supplements', blurb: 'Probiotics, prebiotics and enzymes.', image: '/images/design-lab/cat-supplements.webp' },
  'Clinical Essentials': { short: 'Clinical essentials', blurb: 'Additional medical supplies.', image: '/images/design-lab/cat-essentials.webp' },
};

export const SEGMENTS = [
  { id: 'hospital', label: 'Hospital or health system', to: '/services/distribution', note: 'Contract pricing, EDI and standing orders.' },
  { id: 'practice', label: 'Physician practice or ASC', to: '/segments/asc', note: 'Order online with Net-30 terms.' },
  { id: 'dme', label: 'DME or distributor', to: '/segments/distributors', note: 'PDAC-coded bracing and private label.' },
  { id: 'gov', label: 'Government or VA', to: '/government', note: 'MSPV BPA 36C24123A0077 and GSA.' },
  { id: 'retail', label: 'Pharmacy or retail', to: '/segments/pharmacy', note: 'Shelf-ready product under your brand.' },
];

export const QUICK_PATHS = [
  { label: 'Reorder', sub: 'Buy again from past orders', to: '/account/reorder' },
  { label: 'Request a quote', sub: 'Pricing in one business day', to: '/quote' },
  { label: 'Source a product', sub: 'Find something we don’t list', to: '/quote?path=source' },
  { label: 'Track an order', sub: 'See shipments and tracking', to: '/dashboard' },
];

export function useCategories() {
  return useMemo(() => M6_CATEGORIES.map((name) => {
    const items = STOREFRONT_PRODUCTS.filter((p) => categorize(p) === name);
    const withImage = items.find((p) => imageFor(p));
    return { name, count: items.length, ...CATEGORY_META[name], image: CATEGORY_META[name]?.image || imageFor(withImage), to: `/catalog?cat=${encodeURIComponent(name)}` };
  }).filter((c) => c.count > 0), []);
}

const FEATURED_SKUS = ['APN 3001', 'VA1S50S', 'WFLUAB-POC-25', 'PWB6061-XS-T', 'AM150', '21IN-1003000008-B', 'RA2-E02401', '6935299'];
export function useFeatured(limit = 8) {
  return useMemo(() => {
    const picked = FEATURED_SKUS.map((sku) => STOREFRONT_PRODUCTS.find((p) => p.sku === sku)).filter(Boolean);
    const rest = STOREFRONT_PRODUCTS.filter((p) => imageFor(p) && !picked.includes(p));
    return [...picked, ...rest].slice(0, limit);
  }, [limit]);
}

export function searchProducts(query, limit = 6) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  return STOREFRONT_PRODUCTS
    .filter((p) => words.every((w) => `${p.name} ${p.sku} ${(p.tags || []).join(' ')} ${categorize(p)}`.toLowerCase().includes(w)))
    .slice(0, limit);
}

export function bullets(product) {
  const text = String(product?.description || '');
  const match = text.split(/Features\s*&\s*Benefits/i)[1];
  if (!match) return [];
  return match.split(/\s(?=\d+\s?mil|[A-Z][a-z]+(?:-[a-z]+)?\s(?:—|-)\s)/).map((s) => s.trim()).filter((s) => s.length > 8 && s.length < 160).slice(0, 5);
}

export const CREATIVE = (name) => `/images/design-lab/${name}.webp`;

export function paragraphs(list) {
  return (list || []).flatMap((text) => {
    const t = String(text).trim();
    if (t.length < 420) return t ? [t] : [];
    const sentences = t.match(/[^.!?]+[.!?]+(\s|$)/g) || [t];
    const out = [];
    for (let i = 0; i < sentences.length; i += 3) out.push(sentences.slice(i, i + 3).join('').trim());
    return out;
  }).slice(0, 6);
}

export function useDesignProduct(sku) {
  const product = useMemo(() => storefrontProduct(sku), [sku]);
  const session = auth.use();
  const organization = db.useRow('organizations', session?.org_id || '__anonymous__');
  const commerce = commerceAccessFor(session, organization);
  const accountPrices = db.useTable('account_prices');
  const [variantIdx, setVariantIdx] = useState(0);
  const [qty, setQty] = useState(1);
  const variants = (product?.variants || []).filter((v) => v.title !== 'Default Title');
  const selectedVariant = variants.length > 1 ? variants[Math.min(variantIdx, variants.length - 1)] : null;
  const priceSku = selectedVariant?.sku || product?.sku || sku;
  const tiers = accountPrices.filter((row) => row.ok !== false && row.sku === priceSku && (!row.org_id || row.org_id === session?.org_id))
    .sort((a, b) => Number(a.quantity || 1) - Number(b.quantity || 1));
  const price = tiers.filter((row) => Number(row.quantity || 1) <= qty).at(-1)?.unit_price ?? null;
  const hasPrice = commerce.can_view_prices && price > 0 && !product?.quote_only;
  const internal = session && !['customer', 'distributor'].includes(session.role);
  const sourcing = product?.quote_only || selectedVariant?.available === false || internal;
  const quotePath = sourcing ? `/quote?sku=${encodeURIComponent(priceSku)}&path=source` : `/portal/quote?sku=${encodeURIComponent(priceSku)}&qty=${qty}`;
  const gallery = product ? [...new Set([studioImage(product.sku), ...(product.images?.length ? product.images : [PRODUCT_IMG[product.sku]])].filter(Boolean))] : [];
  const category = product ? categorize(product) : '';
  const related = product ? STOREFRONT_PRODUCTS.filter((p) => p.sku !== product.sku && categorize(p) === category && imageFor(p)).slice(0, 4) : [];
  const credentials = product ? [[product.pdac_approved, 'PDAC approved'], [product.fda_registered, 'FDA registered'], [product.taa_compliant, 'TAA compliant'], [product.latex_free, 'Latex-free'], [product.country_of_origin === 'US', 'Made in USA']].filter(([v]) => v).map(([, l]) => l) : [];
  const addToCart = () => cartStore.add(product.sku, qty, selectedVariant ? { sku: selectedVariant.sku, title: selectedVariant.title } : undefined);
  return {
    product, session, variants, variantIdx, setVariantIdx, selectedVariant, qty, setQty, priceSku, price, hasPrice, tiers,
    canCart: hasPrice && commerce.can_use_cart, sourcing, quotePath, gallery, category, related, credentials, addToCart,
    description: product ? paragraphs(productDescription(product)) : [], documents: product ? productDocuments(product) : [], features: bullets(product),
    signInPath: `/login?next=${encodeURIComponent(`/products/${sku}`)}`,
  };
}
