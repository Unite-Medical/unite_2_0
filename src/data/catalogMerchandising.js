// These medava families have an explicit U.S.-made claim in their existing
// packaging or product specifications. New families need their own evidence.
const verifiedUsMedava = new Set([
  'USAM100C-XS', 'USAM200C-XS', 'USAM100SC', 'USAM150', 'USAM250', 'USAM350',
  'USAM350T', 'USAMN95F50',
]);

export function isSpeedySwab(product) {
  return /speedy[\s-]*swab/i.test(`${product.name ?? ''} ${product.handle ?? ''}`) ||
    /^(LFA0462-25N(?:40)?|LFA0462-1V10(?:C48)?-BIO|LFA0462-2V6(?:C45)?-BIO)$/i.test(product.sku ?? '');
}

export function withCatalogMerchandising(product) {
  if (verifiedUsMedava.has(product.sku) && (!product.country_of_origin || product.country_of_origin === 'US')) {
    return { ...product, country_of_origin: 'US', m6_category: 'medava® · American-Made PPE' };
  }
  if (product.sku === 'REGENICOOL-PRO') return { ...product, m6_category: 'RegeniCool™ Pro' };
  return product;
}

export const REGENICOOL_WRAPS = [
  {
    sku: 'RC-KNEE-360', handle: 'regenicool-pro-360-knee-wrap',
    name: 'RegeniCool™ Pro 360° Knee Wrap',
    description: 'A 360° knee wrap with adjustable straps for the RegeniCool™ Pro circulation unit. The wrap is supplied separately from the unit.',
    hero_image: '/images/products/regenicool-wraps/knee-360.webp',
  },
  {
    sku: 'RC-HIP-U', handle: 'regenicool-pro-hip-wrap',
    name: 'RegeniCool™ Pro Hip Wrap',
    description: 'A universal-fit hip wrap for the RegeniCool™ Pro circulation unit. The wrap is supplied separately from the unit.',
    hero_image: '/images/products/regenicool-wraps/hip.webp',
  },
  {
    sku: 'RC-SHLD-U', handle: 'regenicool-pro-universal-shoulder-wrap',
    name: 'RegeniCool™ Pro Universal Shoulder Wrap',
    description: 'A red-and-black wrap for the RegeniCool™ Pro circulation unit. The same wrap fits either the left or right shoulder and measures 965 × 465 mm. The wrap is supplied separately from the unit. Request pricing and lead time.',
    hero_image: '/images/products/regenicool-wraps/universal-shoulder.jpg',
  },
].map(product => ({
  ...product, summary: product.description, images: [product.hero_image], category: 'DME',
  m6_category: 'RegeniCool™ Pro', tags: ['RegeniCool', 'Cold Therapy'], pack_size: '1 wrap', quote_only: true,
}));
