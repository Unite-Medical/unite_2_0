// Shortage requests are orderable. Use actual storefront variants, not a
// parent SKU picked by catalog order or a keyword-based substitute.
import { STOREFRONT_PRODUCTS } from './storefrontCatalog.js';

const codeKey = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normal = value => String(value).toLowerCase()
  .replace(/\b(?:xx|2x)[ -]?(?:large|l)\b/g, 'xxl')
  .replace(/\b(?:extra|x)[ -]?(large|small)\b/g, (_, size) => 'x' + size[0])
  .replace(/\bexamination\b/g, 'exam')
  .replace(/\b(glove|test|gown|mask|brace|kit)s\b/g, '$1')
  .replace(/\bflu\b/g, 'influenza')
  .replace(/\b(?:sars[- ]?cov[- ]?2|covid[- ]?19)\b/g, 'covid')
  .replace(/\b(\d+)\s*(?:ct|count|test)\b/g, '$1 test')
  .replace(/\bboxes\b/g, 'box').replace(/\bcases\b/g, 'case');
const sizeCodes = { small: 's', medium: 'm', large: 'l' };
function sizes(text) {
  const matches = text.match(/\b(?:xxl|xl|xs|small|medium|large|s|m|l)\b/g) || [];
  return new Set(matches.map(size => sizeCodes[size] || size));
}
const targetWords = /\b(?:strep|streptococcus|influenza|covid|rsv)\b/g;
const targets = text => [...new Set(text.match(targetWords))].sort().join('|');
const words = text => text.match(/[a-z0-9]+/g) || [];
const filler = new Set(['a','an','the','of','for','qty','and','need','needed','backorder','backordered','ea','each','sku']);

function indexProduct(product) {
  const variants = product.variants?.length ? product.variants : [{sku: product.sku}];
  return variants.filter(v => v.sku).map(v => {
    // Single-option pages and account prices use the public parent SKU.
    const sku = variants.length === 1 ? product.sku : v.sku;
    const title = v.title && v.title !== 'Default Title' ? v.title : '';
    const label = normal(product.name + ' ' + title);
    return {
      product: { ...product, sku, parentSku: product.sku, variantTitle: title, pack_size: title || product.pack_size },
      key: codeKey(sku), hcpcs: codeKey(product.hcpcs),
      terms: new Set(words(label)), sizes: sizes(label), targets: targets(label),
    };
  });
}
const catalog = STOREFRONT_PRODUCTS.flatMap(indexProduct);
const skuKeys = new Set(catalog.map(row => row.key));
export const isStorefrontSku = text => skuKeys.has(codeKey(text));

// An approved cross-reference may supply an identifier. It may not override
// conflicting details on the current line or guess a customer's variant.
export function shortageCandidate(line, approvedSku = '') {
  if (isStorefrontSku(line.desc)) {
    const full = codeKey(line.desc);
    const exact = catalog.filter(row => row.key === full);
    return exact.length === 1 ? exact[0].product : null;
  }
  const code = codeKey(line.code);
  const isSku = code && skuKeys.has(code);
  const reference = isSku ? code : codeKey(approvedSku);
  const text = normal(line.code ? line.desc.replace(line.code, ' ') : line.desc);
  const requestedSizes = sizes(text);
  if (requestedSizes.size > 1) return null;
  const [size] = requestedSizes;
  const target = targets(text);
  const terms = words(text).filter(t => !filler.has(t) && !requestedSizes.has(t) && !Object.hasOwn(sizeCodes, t));
  if (!reference && !code && terms.length < 2) return null;
  const hits = catalog.filter(row => {
    if (reference ? row.key !== reference : code && row.hcpcs !== code) return false;
    if (size && (row.sizes.size !== 1 || !row.sizes.has(size))) return false;
    if (!reference && !size && row.sizes.size) return false;
    if (target && row.targets !== target) return false;
    if (!reference && !code && row.product.category === 'Diagnostics' && !target) return false;
    return terms.every(t => row.terms.has(t));
  });
  return hits.length === 1 ? hits[0].product : null;
}
