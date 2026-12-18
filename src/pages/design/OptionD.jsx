import { Link, Navigate, useParams } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { QuickOrder, WaysToBuy, ProductB2B } from './b2b.jsx';
import { useMotion, zoomHandlers, prefersReducedMotion } from './motion.js';
import { ShipGlobe } from './ShipGlobe.jsx';
import { Nav } from '../../components/layout/Nav.jsx';
import { HomepageFooter } from '../../components/layout/HomepageFooter.jsx';
import { PARTNER_LOGOS } from '../../data/partnerLogos.js';
import { fmt } from '../../lib/format.js';
import { useCategories, useFeatured, useDesignProduct, productSkuForRoute, productHref, CREATIVE, CATEGORY_META, inUseImage, QUICK_PATHS, SEGMENTS, PHONE, PHONE_HREF } from './designData.js';
import { SearchBox, Arrow, Check, QtyStepper, Cutoff, TierTable } from './shared.jsx';
import { Media, DCard, RailNav, Faq, Intro } from './polish.jsx';
import { useRail, useIntro } from './polishHooks.js';
import './design-lab.css';

const O = 'd';
const FAQ = [
  ['Who can buy from Unite?', 'Hospitals, practices, ASCs, DME suppliers, distributors, pharmacies, retailers and government buyers. Open a free business account to see your price.'],
  ['How fast do orders ship?', 'Orders placed by 2pm ET ship the same day from our Lithia Springs, Georgia warehouse to all 50 states.'],
  ['Do you offer payment terms?', 'Yes. Approved accounts can pay by invoice on Net-30 terms, or by card or ACH at checkout.'],
  ['Can you find products you don’t list?', 'Yes. Send us the product, quantity and requirements and we’ll source it and quote, usually within one business day.'],
];

const PATH_TILES = [
  { to: '/catalog?cat=Bracing%20%26%20Orthotics', img: 'cat-bracing', tag: 'Bracing & orthotics', title: 'PDAC-coded bracing for DME', sub: 'Ankle, knee, back and walking boots' },
  { to: '/government', img: 'gov', tag: 'Government & VA', title: 'VA MSPV BPA holder', sub: 'Contract 36C24123A0077, TAA-ready' },
  { to: '/services/private-label', img: 'private-label', tag: 'Private label', title: 'Your brand, our supply chain', sub: 'Packaging, labeling and UDI' },
  { to: '/account/reorder', img: 'reorder', tag: 'Customers', title: 'Reorder in one click', sub: 'Past orders, saved lists, tracking' },
];

export function HomeD() {
  const categories = useCategories();
  const featured = useFeatured(8);
  const [seg, setSeg] = useState(SEGMENTS[0].id);
  const active = SEGMENTS.find((s) => s.id === seg);
  const root = useRef(null);
  const idle = useRef(null);
  const intro = useIntro();
  const [playing, setPlaying] = useState(false);
  const [narrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 560);
  const { ref: catsRef, onScroll: catsScroll, edge: catsEdge, go: catsGo } = useRail();
  const { ref: popRef, onScroll: popScroll, edge: popEdge, go: popGo } = useRail();
  useMotion(intro.lifted ? root : idle, [intro.lifted]);
  return (
    <div className="dl dl-d" ref={root}>{intro.show && <Intro onLift={intro.lift} />}<Nav overlay heroSelector=".b-hero" /><main id="main">
      <section className="b-hero d-hero">
        <img className="b-hero-img" src={CREATIVE('b-hero')} alt="" />
        {!prefersReducedMotion() && <video className={`b-hero-img d-hero-video ${playing ? 'is-on' : ''}`} src="/media/homepage-film/unite-hero-1080.mp4" autoPlay muted loop playsInline preload="auto" aria-hidden="true" onPlaying={() => setPlaying(true)} />}
        <div className="b-hero-shade" />
        <div className="dl-wrap b-hero-inner d-hero-inner">
          <div className="d-hero-copy">
            <p className="b-eyebrow" data-hero-fade>Veteran-owned · Ships same day from Lithia Springs, GA</p>
            <h1 data-hero-line><span><span>Medical supplies,</span></span><span><span><em>ordered in minutes.</em></span></span></h1>
            <div data-hero-fade><SearchBox option={O} className="d-search" placeholder={narrow ? 'Search products or SKUs…' : 'Search gloves, braces, rapid tests, SKUs…'} /></div>
            <div className="d-popular" data-hero-fade><span>Popular:</span>{['Nitrile gloves', 'Ankle brace', 'Flu test', 'Syringes'].map((t) => <Link key={t} to={`/catalog?q=${encodeURIComponent(t)}`}>{t}</Link>)}</div>
          </div>
          <aside className="d-hero-card" data-hero-fade aria-label="Quick actions">
            <Cutoff className="a-card-cutoff" />
            <p className="d-card-title">I’m buying for a…</p>
            <div className="d-chips">{SEGMENTS.map((s) => <button key={s.id} aria-pressed={seg === s.id} onClick={() => setSeg(s.id)}>{s.label}</button>)}</div>
            <Link key={seg} className="d-go" to={active.to}><span>{active.note}</span><Arrow /></Link>
            <div className="d-quick">{QUICK_PATHS.map((q) => <Link key={q.label} to={q.to}><b>{q.label}</b><small>{q.sub}</small></Link>)}</div>
          </aside>
        </div>
      </section>
      <section className="a-trust"><div className="dl-wrap a-trust-row">
        {[['Same-day shipping', 'on orders placed by 2pm ET'], ['Net-30 terms', 'for approved accounts'], ['VA MSPV BPA', '36C24123A0077'], ['PDAC consulting', 'for DME bracing']].map(([t, s]) => <div key={t}><Check /><span><b>{t}</b><small>{s}</small></span></div>)}
      </div></section>
      <section className="c-logos d-logos" aria-label="Trusted by"><div className="c-marquee">{[...PARTNER_LOGOS, ...PARTNER_LOGOS].map((l, i) => { const dup = i >= PARTNER_LOGOS.length; return <a key={i} className="d-logo" href={l.url} target="_blank" rel="noopener noreferrer" aria-hidden={dup || undefined} tabIndex={dup ? -1 : undefined} title={l.name}><img src={l.src} alt={dup ? '' : l.name} loading="lazy" /></a>; })}</div></section>
      <section className="dl-wrap d-section">
        <div className="d-head" data-reveal><h2>Shop by category</h2><div className="d-head-end"><Link className="c-link" to="/catalog">All {categories.reduce((n, c) => n + c.count, 0)} products <Arrow /></Link><RailNav edge={catsEdge} go={catsGo} label="categories" /></div></div>
      </section>
      <section className="b-cats d-cats" ref={catsRef} onScroll={catsScroll}><div className="b-cats-track" data-reveal-group>{categories.map((c, i) => (
        <Link key={c.name} to={c.to} className="b-cat"><Media className="d-cat-media" src={c.image} imgProps={{ loading: 'lazy' }} /><div><small>{String(i + 1).padStart(2, '0')} · {c.count} products</small><h3>{c.short}</h3><p>{c.blurb}</p></div></Link>
      ))}</div></section>
      <section className="dl-wrap d-section">
        <div className="d-head" data-reveal><h2>Popular right now</h2><div className="d-head-end"><Link to="/catalog" className="c-link">View all <Arrow /></Link><RailNav edge={popEdge} go={popGo} label="products" /></div></div>
      </section>
      <div className="d-rail-wrap"><div className="c-rail" ref={popRef} onScroll={popScroll} data-reveal-group>{featured.map((p) => <DCard key={p.sku} product={p} />)}</div></div>
      <section className="dl-wrap d-section" id="quick-order" data-reveal><QuickOrder option="d" className="is-a" /></section>
      <section className="dl-wrap d-paths" data-reveal-group>
        {PATH_TILES.map((t) => (
          <Link key={t.to} to={t.to} className="d-tile">
            <Media className="d-tile-media" src={CREATIVE(t.img)} imgProps={{ loading: 'lazy' }} />
            <span className="d-tile-tag">{t.tag}</span>
            <span className="d-tile-copy"><b>{t.title}</b><small>{t.sub}</small></span>
            <span className="d-tile-go" aria-hidden="true"><Arrow /></span>
          </Link>
        ))}
      </section>
      <section className="dl-wrap d-section" data-reveal><WaysToBuy className="is-a" /></section>
      <section className="dl-wrap a-ship d-ship" data-reveal>
        <ShipGlobe className="a-globe d-globe" distance={4.3} />
        <div className="a-ship-copy">
          <p className="a-kicker">Fulfillment</p>
          <h2>Packed and shipped from Georgia, the same day.</h2>
          <p>Orders placed by 2pm ET leave our Lithia Springs warehouse that afternoon, with tracking in your account.</p>
          <dl className="a-stats" data-reveal-group><div><dt>2pm ET</dt><dd>same-day cutoff</dd></div><div><dt><span data-count="50">50</span> states</dt><dd>shipped to</dd></div><div><dt>Net-30</dt><dd>for approved accounts</dd></div></dl>
        </div>
      </section>
      <section className="dl-wrap b-split d-split">
        <div className="b-split-media" data-clip><img data-parallax="0.12" src={CREATIVE('b-sourcing')} alt="A Unite sourcing specialist comparing product samples" loading="lazy" /></div>
        <div>
          <p className="a-kicker">Sourcing</p>
          <h2>Can’t find it? <span>We’ll source it.</span></h2>
          <p>Tell us the product, quantity and requirements. Our team finds a compliant supplier and sends a quote, usually within one business day.</p>
          <ol className="b-steps" data-reveal-group><li><b>Tell us what you need</b><span>Product, quantity, timeline.</span></li><li><b>We source and quote</b><span>Vetted suppliers, clear pricing.</span></li><li><b>We ship it</b><span>From Lithia Springs, GA to all 50 states.</span></li></ol>
          <Link className="dl-btn dl-btn-primary" to="/quote?path=source">Source a product</Link>
        </div>
      </section>
      <section className="dl-wrap d-section c-faq">
        <h2 data-reveal>Questions, answered</h2>
        <Faq items={FAQ} />
      </section>
      <section className="dl-wrap c-final d-final" data-reveal><h2>Let’s get your team supplied.</h2><p>Open an account in two minutes, or talk to a person at {PHONE}.</p><div><Link className="dl-btn dl-btn-light" to="/register">Open an account</Link><a className="dl-btn dl-btn-ghost" href={PHONE_HREF}>Call us</a></div></section>
    </main><HomepageFooter /></div>
  );
}

export function ProductD() {
  const { sku, id } = useParams();
  const productSku = sku || id;
  const canonicalSku = productSkuForRoute(productSku);
  if (canonicalSku !== productSku) {
    return <Navigate replace to={productHref('d', canonicalSku)} />;
  }
  return <ProductPage key={productSku} sku={productSku} />;
}

function ProductPage({ sku }) {
  const d = useDesignProduct(sku);
  const [img, setImg] = useState(null);
  const [tab, setTab] = useState('overview');
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sticky, setSticky] = useState(false);
  const buyRef = useRef(null);
  const tabsRef = useRef(null);
  const root = useRef(null);
  useMotion(root, [sku]);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  useLayoutEffect(() => {
    const list = tabsRef.current; const btn = list?.querySelector('[aria-selected="true"]'); if (!btn) return;
    list.style.setProperty('--x', `${btn.offsetLeft}px`); list.style.setProperty('--w', `${btn.offsetWidth}px`);
  }, [tab, sku, d.product]);
  const add = () => {
    if (adding) return; setAdding(true); d.addToCart();
    setTimeout(() => { setAdding(false); setAdded(true); setTimeout(() => setAdded(false), 2400); }, 450);
  };
  const addLabel = adding ? <><span className="d-spin" aria-hidden="true" />Adding…</> : added ? <><Check />Added to cart</> : 'Add to cart';
  useEffect(() => {
    const el = buyRef.current; if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setSticky(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el); return () => io.disconnect();
  }, [d.product]);
  if (!d.product) return (
    <div className="dl dl-d"><Nav /><main id="main" className="dl-wrap d-missing">
      <p className="a-kicker">Product not found</p><h1>We couldn’t find that product.</h1>
      <p>It may have moved or been renamed. Search the catalog, or tell us what you need and we’ll source it.</p>
      <SearchBox option={O} className="d-search" /><div className="d-missing-links"><Link className="dl-btn dl-btn-primary" to="/">Back to home</Link><Link className="dl-btn" to="/quote?path=source">Source a product</Link></div>
    </main><HomepageFooter /></div>
  );
  const p = d.product;
  const photoIndex = img ?? Math.max(0, d.gallery.indexOf(d.selectedVariant?.image));
  const cta = d.canCart ? <button className={`dl-btn dl-btn-primary dl-btn-block d-add ${added ? 'is-added' : ''}`} aria-live="polite" onClick={add}>{addLabel}</button> : <Link className="dl-btn dl-btn-primary dl-btn-block" to={d.quotePath}>Request pricing</Link>;
  const tabs = [['overview', 'Overview'], ['specs', 'Specifications'], ['docs', 'Documents'], ['shipping', 'Shipping & terms']];
  return (
    <div className="dl dl-d" ref={root}><Nav /><main id="main" className="dl-wrap">
      <nav className="a-crumbs" aria-label="Breadcrumb" data-hero-fade><Link to="/">Home</Link><span>/</span><Link to={`/catalog?cat=${encodeURIComponent(d.category)}`}>{d.category}</Link><span>/</span><b>{p.name}</b></nav>
      <section className="ap-grid d-pgrid">
        <div className="ap-gallery" data-hero-fade>
          <div className="ap-thumbs">{d.gallery.map((src, i) => <button key={src} aria-label={`Photo ${i + 1}`} aria-pressed={photoIndex === i} onClick={() => setImg(i)}><Media className="d-thumb" src={src} /></button>)}</div>
          <Media key={d.gallery[photoIndex] || 'none'} className="ap-stage dl-zoom d-stage" src={d.gallery[photoIndex]} alt={p.name} {...zoomHandlers()}><span>Image coming soon</span></Media>
          {p.image_caption && <small>{p.image_caption}</small>}
        </div>
        <aside className="ap-buy d-buy" data-hero-fade>
          <small className="a-kicker">{d.category}</small>
          <h1>{p.name}</h1>
          <p className="ap-sku">SKU {d.priceSku}{p.hcpcs && p.hcpcs !== '—' ? ` · HCPCS ${p.hcpcs}` : ''}</p>
          {d.credentials.length > 0 && <ul className="ap-badges">{d.credentials.map((c) => <li key={c}><Check />{c}</li>)}</ul>}
          {d.hasPrice ? <><small>Your account price</small><p className="ap-price">{fmt.money(d.price)}<span> / unit</span></p></> : <><small>Business pricing</small><p className="ap-price ap-price-quote">Get your price</p><p className="ap-note">Pricing depends on volume and your account. Most quotes come back within one business day.</p></>}
          {d.variants.length > 1 && <div className="cp-variants"><p>Option · <b>{d.selectedVariant?.title}</b></p><div>{d.variants.map((v, i) => <button key={v.sku || i} aria-pressed={d.variantIdx === i} disabled={v.available === false} onClick={() => { d.setVariantIdx(i); setImg(null); }}>{v.title}</button>)}</div></div>}
          <TierTable d={d} />
          <div className="d-buyrow" ref={buyRef}><QtyStepper qty={d.qty} setQty={d.setQty} />{cta}</div>
          {!d.session && <Link className="dl-btn dl-btn-block" to={d.signInPath}>Sign in for your price</Link>}
          {!p.quote_only && <Cutoff />}<ul className="ap-assure"><li><Check />Card, ACH or Net-30 with a PO</li><li><Check />Volume and contract pricing</li></ul>
          <div className="bp-specialist"><img src={CREATIVE('b-sourcing')} alt="" /><div><b>Talk to a supply specialist</b><span>Sizing, case packs, HCPCS and PDAC questions.</span><a href={PHONE_HREF}>{PHONE}</a></div></div>
        </aside>
      </section>
      <ProductB2B d={d} className="is-a" />
      <section className="bp-tabs d-tabs" data-reveal>
        <div role="tablist" aria-label="Product information" className="bp-tablist" ref={tabsRef} onKeyDown={(e) => {
          const i = tabs.findIndex(([id]) => id === tab); const n = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!n) return;
          e.preventDefault(); const next = tabs[(i + n + tabs.length) % tabs.length][0]; setTab(next); tabsRef.current.querySelector(`#dt-${next}`)?.focus();
        }}>{tabs.map(([id, label]) => <button key={id} id={`dt-${id}`} role="tab" aria-selected={tab === id} aria-controls="dt-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{label}</button>)}</div>
        <div role="tabpanel" id="dt-panel" aria-labelledby={`dt-${tab}`} key={tab} className="bp-panel-body d-fade">
          {tab === 'overview' && <div className="bp-overview"><div>{d.description.map((t, i) => <p key={i}>{t}</p>)}</div>{d.features.length > 0 && <ul>{d.features.map((f) => <li key={f}><Check />{f}</li>)}</ul>}</div>}
          {tab === 'specs' && <table className="ap-specs"><tbody>
            <tr><th>SKU</th><td>{d.priceSku}</td></tr>
            <tr><th>Pack size</th><td>{p.pack_size && p.pack_size !== '1 ea' ? p.pack_size : 'Confirmed with your quote'}</td></tr>
            {p.moq > 1 && <tr><th>Minimum order</th><td>{p.moq}</td></tr>}
            {p.hcpcs && p.hcpcs !== '—' && <tr><th>HCPCS</th><td>{p.hcpcs}</td></tr>}
            <tr><th>Category</th><td>{d.category}</td></tr>
            {d.variants.length > 1 && <tr><th>Options</th><td>{d.variants.length}</td></tr>}
            <tr><th>{p.quote_only ? 'Lead time' : 'Ships from'}</th><td>{p.quote_only ? 'Confirmed with your quote' : 'Lithia Springs, GA'}</td></tr>
          </tbody></table>}
          {tab === 'docs' && <ul className="bp-docs">{d.documents.map((doc) => <li key={doc.label}><span>{doc.label}</span><Link to={doc.href}>Request a copy <Arrow /></Link></li>)}</ul>}
          {tab === 'shipping' && <ul className="bp-docs"><li>{p.quote_only ? <><span>Shipping and lead time</span><span>Confirmed with your quote</span></> : <><span>Ships from Lithia Springs, GA</span><span>Same day by 2pm ET</span></>}</li><li><span>Payment</span><span>Card, ACH or Net-30 for approved accounts</span></li><li><span>Volume pricing</span><Link to={d.quotePath}>Request a quote <Arrow /></Link></li></ul>}
        </div>
      </section>
      <section className="ap-why" data-reveal>
        <div className="ap-why-media"><img data-parallax="0.1" src={inUseImage(p.sku) || CATEGORY_META[d.category]?.image || CREATIVE('warehouse')} alt="" loading="lazy" /></div>
        <div><p className="a-kicker">Why buy from Unite</p><h2>Clinical-grade supply, with a team behind it.</h2>
          <ul><li><Check /><span><b>Veteran-owned</b> medical supplier</span></li>{!p.quote_only && <li><Check /><span><b>Ships same day</b> from Lithia Springs, GA</span></li>}<li><Check /><span><b>Account pricing</b> and Net-30 terms</span></li><li><Check /><span><b>Real people</b> at {PHONE}</span></li></ul>
        </div>
      </section>
      {d.related.length > 0 && <section className="d-section"><div className="d-head" data-reveal><h2>Often ordered together</h2></div><div className="c-rail" data-reveal-group>{d.related.map((r) => <DCard key={r.sku} product={r} />)}</div></section>}
      <div className={`cp-sticky ${sticky ? 'is-on' : ''}`} aria-hidden={!sticky}><div className="dl-wrap"><span className="cp-sticky-name">{d.gallery[0] && <img src={d.gallery[0]} alt="" />}<b>{p.name}</b></span><span className="cp-sticky-price">{d.hasPrice ? fmt.money(d.price) : 'Business pricing'}</span>{d.canCart ? <button className={`dl-btn dl-btn-primary d-add ${added ? 'is-added' : ''}`} tabIndex={sticky ? 0 : -1} onClick={add}>{addLabel}</button> : <Link className="dl-btn dl-btn-primary" tabIndex={sticky ? 0 : -1} to={d.quotePath}>Request pricing</Link>}</div></div>
    </main><HomepageFooter /></div>
  );
}
