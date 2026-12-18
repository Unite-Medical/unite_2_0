import { STOREFRONT_PRODUCTS } from '../lib/storefrontCatalog.js';
import { CommerceHero } from '../components/shared/CommerceHero.jsx';
// Catalog — reworked per PRD-28 §5.1:
//   · Availability controls the order and quote actions. The catalog lists
//     products without an availability badge or filter.
//   · Hero no longer claims "everything in stock".
//   · Category chips run on the M6 taxonomy (§5.6).
//   · Compliance filters wired to real product flags.
//   · Fake "updated 04 min ago" removed — the WMS projection IS live.
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { D } from '../tokens.js';
import { Nav } from '../components/layout/Nav.jsx';
import { HomepageFooter } from '../components/layout/HomepageFooter.jsx';
import './commerce-public.css';
import './commerce-editorial.css';
import { PhotoPlaceholder } from '../components/shared/PhotoPlaceholder.jsx';
import { Icon } from '../components/shared/Icon.jsx';
import { cartStore } from '../store/cart.js';
import { db } from '../lib/db.js';
import { availability } from '../lib/wms/availability.js';
import { categorize, M6_CATEGORIES } from '../lib/taxonomy.js';
import { fmt } from '../lib/format.js';
import { useViewport } from '../lib/viewport.js';
import { useSEO } from '../lib/seo.js';
import { PRODUCT_IMG } from '../lib/imageMap.js';
import { auth } from '../lib/auth.js';
import { commerceAccessFor } from '../lib/accessPolicy.js';

// Compliance filters — wired to the real product flags (PRD-28 §5.1).
const COMPLIANCE_FILTERS = [
  ['PDAC-approved', 'pdac_approved'],
  ['Berry compliant', 'berry_compliant'],
  ['TAA compliant', 'taa_compliant'],
  ['MSPV listed', 'mspv_listed'],
];

// Legacy ?cat= values from old links map onto the M6 taxonomy.
const LEGACY_CAT_MAP = {
  orthotics: 'Bracing & Orthotics',
  diagnostics: 'Diagnostic Tests',
  ppe: 'medava® · American-Made PPE',
  'american-made ppe': 'medava® · American-Made PPE',
  'other / medava': 'Clinical Essentials',
  surgical: 'Surgical & Sterile Processing',
  supplements: 'Supplements',
};

const PAGE_SIZE = 24;
const FILTER_HEADING = { fontSize: 13, fontWeight: 600, color: D.ink2, marginBottom: 10 };

export function Catalog() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isMobile } = useViewport();
  const PRODUCTS = STOREFRONT_PRODUCTS;
  const inventory = db.useTable('inventory');
  const accountPrices = db.useTable('account_prices');
  const session = auth.use();
  const organization = db.useRow('organizations', session?.org_id || '__anonymous__');
  const commerce = commerceAccessFor(session, organization);
  const priceBySku = useMemo(() => new Map(
    accountPrices.filter((row) => row.ok !== false && Number(row.quantity || 1) === 1)
      .map((row) => [row.sku, row]),
  ), [accountPrices]);
  const cats = useMemo(() => ['All', ...M6_CATEGORIES.filter((c) => PRODUCTS.some((p) => categorize(p) === c))], [PRODUCTS]);
  // Storefront gates on available-to-promise (on_hand − reserved), not raw
  // on_hand, so held stock can't be double-sold (PRD-25 Phase 1).
  const stockBySku = useMemo(() => {
    const map = new Map();
    for (const [sku, v] of availability.stockBySku()) map.set(sku, v.available);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventory]);

  const initialCat = (() => {
    const q = searchParams.get('cat');
    if (!q) return 'All';
    const direct = M6_CATEGORIES.find((c) => c.toLowerCase() === q.toLowerCase());
    return direct || LEGACY_CAT_MAP[q.toLowerCase()] || 'All';
  })();

  const [cat, setCat] = useState(initialCat);
  // Deep links like /catalog?filter=pdac (PDAC-page CTA) pre-select the
  // matching compliance filter.
  const [compliance, setCompliance] = useState(() => {
    const f = (searchParams.get('filter') || '').toLowerCase();
    const flag = COMPLIANCE_FILTERS.find(([, id]) => id.startsWith(f) && f)?.[1];
    return new Set(flag ? [flag] : []);
  });

  useEffect(() => {
    const params = new URLSearchParams(searchParams);
    if (cat === 'All') {
      params.delete('cat');
    } else {
      params.set('cat', cat);
    }
    setSearchParams(params, { replace: true });
  }, [cat]); // eslint-disable-line react-hooks/exhaustive-deps

  const [search, setSearch] = useState(() => searchParams.get('q') || '');

  useSEO({
    title: cat === 'All'
      ? 'Medical supply catalog · Unite Medical'
      : `${cat} · Catalog`,
    description: cat === 'All'
      ? 'Browse bracing and orthotics, RegeniCool™ Pro, diagnostic tests, American-made medava® PPE, general PPE, syringes and supplements.'
      : `${cat} from Unite Medical — stocked items ship same-day on orders before 2pm EST; out-of-stock items are sourced through our vetted network. No minimums on stocked items.`,
    canonical: cat === 'All' ? '/catalog' : `/catalog?cat=${encodeURIComponent(cat)}`,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PRODUCTS.filter((p) => {
      return (cat === 'All' || categorize(p) === cat) &&
        (compliance.size === 0 || [...compliance].every((flag) => p[flag])) &&
        (!q || `${p.name} ${p.sku} ${p.hcpcs} ${(p.variants||[]).map(v=>`${v.sku} ${v.title}`).join(' ')}`.toLowerCase().includes(q));
    });
  }, [PRODUCTS, cat, compliance, search]);

  const filterKey = `${cat}|${[...compliance].sort()}|${search.trim().toLowerCase()}`;
  const [visible, setVisible] = useState({ key: filterKey, count: PAGE_SIZE });
  // Any change to search or filters starts the list over at the first page.
  if (visible.key !== filterKey) setVisible({ key: filterKey, count: PAGE_SIZE });
  const shownCount = visible.key === filterKey ? visible.count : PAGE_SIZE;
  const shown = filtered.slice(0, shownCount);

  const toggleCompliance = (flag) => {
    const n = new Set(compliance);
    if (n.has(flag)) n.delete(flag); else n.add(flag);
    setCompliance(n);
  };

  const filterPanel = (
    <>
      <div style={FILTER_HEADING}>Compliance</div>
      {COMPLIANCE_FILTERS.map(([label, flag]) => (
        <label key={flag} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', fontSize: 14, color: D.ink2, cursor: 'pointer' }}>
          <input type="checkbox" checked={compliance.has(flag)} onChange={() => toggleCompliance(flag)} style={{ accentColor: D.plum }} /> {label}
        </label>
      ))}
    </>
  );

  const resetFilters = () => { setCat('All'); setCompliance(new Set()); setSearch(''); };
  return <div className="uc-page">
    <Nav overlay heroSelector=".umc-masthead" />
    <main id="main">
      <CommerceHero eyebrow="THE CATALOG" title="The supplies you need." accent="The care you give." description="Explore the essentials for your care team, with a sourcing partner for everything beyond the shelf." image="/images/homepage-2026/everyday-supplies-1200.webp" imageAlt="Everyday medical supplies arranged on a work surface" action={{to:'/portal/quote',label:'Build a quick quote'}} index="01" />
      <section className="uc-shop uc-wrap" aria-label="Product catalog">
        <div className="uc-searchbar"><label className="uc-search"><Icon.search /><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search products, SKU, or HCPCS" aria-label="Search products" />{search&&<button onClick={()=>setSearch('')} aria-label="Clear search">×</button>}</label><span aria-live="polite">{filtered.length} products</span></div>
        <div className="uc-chips" aria-label="Product categories">{cats.map(c=><button key={c} aria-pressed={cat===c} onClick={()=>setCat(c)}>{c==='All'?'All products':c}</button>)}</div>
        <div className="uc-catalog-layout"><aside className="uc-filters"><details open={!isMobile}><summary>Refine your search</summary><div>{filterPanel}<button className="uc-text-button" onClick={resetFilters}>Reset filters</button></div></details></aside>
          <div className="uc-products">{shown.map(p=>{
            const stock=stockBySku.get(p.sku)||0;
            const accountPrice=priceBySku.get(p.sku);
            return <article key={p.sku} className="uc-product">
              <Link className="uc-product-image" to={`/products/${encodeURIComponent(p.sku)}`} aria-label={`View ${p.name}`}><PhotoPlaceholder src={p.hero_image || p.images?.[0] || PRODUCT_IMG[p.sku]} alt={p.name} caption="Image coming soon" height={240} stripeFrom="#f1f1ea" quiet /></Link>
              <div className="uc-product-body"><div className="uc-product-meta"><span>{categorize(p)}</span></div>
                <h2><Link to={`/products/${encodeURIComponent(p.sku)}`}>{p.name}</Link></h2><p className="uc-sku">{p.sku}{p.hcpcs&&p.hcpcs!=='—'?` · HCPCS ${p.hcpcs}`:''}</p>
                <div className="uc-product-bottom"><p>{p.quote_only?'Quote on request':commerce.can_view_prices?(accountPrice?.unit_price!=null?fmt.money(accountPrice.unit_price):'Request pricing'):'Request business pricing'}<small>{p.variants?.length>1?`${p.variants.length} options available`:p.pack_size&&p.pack_size!=='1 ea'?p.pack_size:'Pack size confirmed with quote'}{p.moq>1?` · MOQ ${p.moq}`:''}</small></p>
                {!p.quote_only&&stock>0&&commerce.can_use_cart&&accountPrice?.unit_price>0?<button className="uc-button uc-button-small" onClick={()=>cartStore.add(p.sku)} aria-label={`Add ${p.name} to cart`}>Add to cart +</button>:<Link className="uc-product-action" to={p.quote_only||stock<=0?`/quote?sku=${encodeURIComponent(p.sku)}&path=source`:`/portal/quote?sku=${encodeURIComponent(p.sku)}`}>{p.quote_only||stock<=0?'Request sourcing':'Add to quote'} <span>↗</span></Link>}
                </div>
              </div>
            </article>;
          })}
          {!filtered.length&&<div className="uc-empty"><p className="uc-eyebrow">LET’S TRY AGAIN</p><h2>No products found.</h2><p>Try another search or clear your filters. Our team can help source items beyond the catalog.</p><button className="uc-button" onClick={resetFilters}>Clear filters</button></div>}
          {filtered.length>shownCount&&<div className="uc-show-more"><p>Showing {shownCount} of {filtered.length} products</p><button className="uc-button" onClick={()=>setVisible({key:filterKey,count:shownCount+PAGE_SIZE})}>Show more products</button></div>}
          </div>
        </div>
        <div className="uc-callout"><div><p className="uc-eyebrow">BEYOND THE CATALOG</p><h2>Need something else?</h2><p>A specific brand. A hard-to-find item. An entire shortage list.<br/>Tell us what you need, and we’ll take it from here.</p></div><Link className="uc-button uc-button-light" to="/quote">Talk to our sourcing team ↗</Link></div>
      </section>
    </main><HomepageFooter />
  </div>;
}
