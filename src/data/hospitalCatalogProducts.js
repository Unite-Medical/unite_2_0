const softTouchAsset = '/images/products/medava-softtouch-100-count';
const softTouchSizes = [
  ['M', 'Medium'],
  ['S', 'Small'],
  ['L', 'Large'],
  ['XL', 'Extra Large'],
];
const softTouchVariants = softTouchSizes.flatMap(([size, title]) => [
  { sku: `AMCC1000-${size}`, pack: 'Case of 1,000', image: `${softTouchAsset}/case-${size.toLowerCase()}.png` },
  { sku: `AMC100-${size}`, pack: 'Box of 100', image: `${softTouchAsset}/box-${size.toLowerCase()}.png` },
].map(({ sku, pack, image }) => ({
  sku, title: `${title} / ${pack}`, image, options: { Size: title, 'Pack Size': pack }, available: true,
})));

const cornerProducts = [
  {
    sku: 'UM-CP-FOAM-C320',
    handle: 'single-use-foam-tray-corner-protectors',
    name: 'Unite Medical Single-Use Foam Tray Corner Protectors',
    description: 'Blue high-density foam cushions the corners or feet of instrument trays to help protect the wrap. Single-use. One case contains 80 sets of four protectors.',
    hero_image: '/images/products/unite-tray-corner-protectors/blue-foam.jpg',
    pack_size: 'Case of 320 (80 sets of four)',
  },
  {
    sku: 'UM-CP-REUSE-ORG-C320',
    handle: 'reusable-tray-corner-protectors',
    name: 'Unite Medical Reusable Tray Corner Protectors',
    description: 'Orange flexible plastic protectors cushion instrument tray corners or feet. Each protector measures 2.8 × 4 in. One case contains four bags of 80. Ask for current instructions for use when requesting a quote.',
    hero_image: '/images/products/unite-tray-corner-protectors/orange-reusable.jpg',
    pack_size: 'Case of 320 (four bags of 80)',
  },
].map(product => ({
  ...product, summary: product.description, images: [product.hero_image], category: 'Surgical',
  m6_category: 'Surgical & Sterile Processing', tags: ['Tray protection', 'Sterile processing'],
  image_caption: 'Illustration. Product appearance may vary.', quote_only: true,
}));

export const HOSPITAL_CATALOG_PRODUCTS = [
  {
    sku: 'AMCC1000-M',
    handle: 'medava-softtouch-nitrile-exam-gloves-100-count',
    name: 'medava® SoftTouch Nitrile Exam Gloves | 100 per Box',
    category: 'PPE',
    m6_category: 'PPE',
    pack_size: '100 gloves per box · 10 boxes per case',
    summary: 'Powder-free nitrile examination gloves in Small, Medium, Large and Extra Large. Ask about incoming availability.',
    description: 'Light-blue, powder-free nitrile examination gloves with textured fingertips and a beaded cuff. Single-use, nonsterile and not made with natural rubber latex. Choose Small, Medium, Large or Extra Large, in boxes of 100 or cases of 10 boxes (1,000 gloves). Made in Vietnam. Ask about incoming availability.',
    tags: ['Exam gloves', 'Nitrile', 'medava', 'SoftTouch'],
    country_of_origin: 'VN',
    images: softTouchVariants.map(({ image }) => image),
    hero_image: softTouchVariants[0].image,
    variants: softTouchVariants,
    image_caption: 'Approved packaging artwork.',
    quote_only: true,
  },
  ...cornerProducts,
];

const cfrPhoto = '/images/products/ihealth-4-in-1-flu-covid-rsv-test/cfr-1-single-box.jpg';

export function withHospitalCatalogUpdates(product) {
  if (product.sku !== 'CFR-1') return product;
  return {
    ...product,
    pack_size: '1 test per box · 48 boxes per case',
    hero_image: cfrPhoto,
    images: [cfrPhoto],
    variants: product.variants.map(variant => {
      const title = variant.sku === 'CFR-1' ? 'Box (1 Test)' : 'Case (48 Single-Test Boxes)';
      return { ...variant, title, image: cfrPhoto, options: { ...variant.options, 'Pack Size': title } };
    }),
  };
}
