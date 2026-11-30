import { Link, useParams } from 'react-router-dom';
import { useRef, useState } from 'react';
import { QuickOrder, WaysToBuy, ProductB2B } from './b2b.jsx';
import { useMotion, zoomHandlers, prefersReducedMotion } from './motion.js';
import { Nav } from '../../components/layout/Nav.jsx';
import { HomepageFooter } from '../../components/layout/HomepageFooter.jsx';
import { fmt } from '../../lib/format.js';
import { useCategories, useFeatured, useDesignProduct, CREATIVE, CATEGORY_META, inUseImage, SEGMENTS, PHONE, PHONE_HREF } from './designData.js';
import { ProductCard, Arrow, Check, QtyStepper, Cutoff, TierTable } from './shared.jsx';
import './design-lab.css';

const O = 'b';

export function HomeB() {
  const categories = useCategories();
  const featured = useFeatured(6);
  const [seg, setSeg] = useState(SEGMENTS[0].id);
  const active = SEGMENTS.find((s) => s.id === seg);
  const root = useRef(null);
  useMotion(root);
  return (
    <div className="dl dl-b" ref={root}><Nav overlay heroSelector=".b-hero" /><main id="main">
      <section className="b-hero">
        {prefersReducedMotion() ? <img className="b-hero-img" src={CREATIVE('b-hero')} alt="" /> : <video className="b-hero-img" src="/media/homepage-film/unite-hero-1080.mp4" poster={CREATIVE('b-hero')} autoPlay muted loop playsInline aria-hidden="true" />}
        <div className="b-hero-shade" />
        <div className="dl-wrap b-hero-inner">
          <p className="b-eyebrow" data-hero-fade>Medical supply · Sourcing · Private label</p>
          <h1 data-hero-line><span><span>The supply partner</span></span><span><span><em>care teams</em> count on.</span></span></h1>
          <div className="b-chooser" data-hero-fade role="group" aria-label="Who are you buying for?">
            <p>I’m buying for a…</p>
            <div className="b-chips">{SEGMENTS.map((s) => <button key={s.id} aria-pressed={seg === s.id} onClick={() => setSeg(s.id)}>{s.label}</button>)}</div>
            <Link className="b-go" to={active.to}><span>{active.note}</span><b>Show me how <Arrow /></b></Link>
          </div>
        </div>
      </section>
      <section className="dl-wrap b-intro">
        <p className="b-num">01</p>
        <h2 data-reveal>Everything your team uses every day, <span>in stock and shipped same day from Georgia.</span></h2>
        <div className="b-intro-links"><Link className="dl-btn dl-btn-light" to="/catalog">Browse the catalog</Link><Link className="b-link" to="/register">Open an account <Arrow /></Link></div>
      </section>
      <section className="b-cats"><div className="b-cats-track" data-reveal-group>{categories.map((c, i) => (
        <Link key={c.name} to={c.to} className="b-cat"><img src={c.image} alt="" /><div><small>{String(i + 1).padStart(2, '0')} · {c.count} products</small><h3>{c.short}</h3><p>{c.blurb}</p></div></Link>
      ))}</div></section>
      <section className="dl-wrap b-split">
        <div className="b-split-media" data-clip><img data-parallax="0.12" src={CREATIVE('b-sourcing')} alt="A Unite sourcing specialist comparing product samples" loading="lazy" /></div>
        <div>
          <p className="b-num">02</p>
          <h2>Can’t find it? <span>We’ll source it.</span></h2>
          <p>Tell us the product, quantity and requirements. Our team finds a compliant supplier and sends a quote, usually within one business day.</p>
          <ol className="b-steps" data-reveal-group><li><b>Tell us what you need</b><span>Product, quantity, timeline.</span></li><li><b>We source and quote</b><span>Vetted suppliers, clear pricing.</span></li><li><b>We ship it</b><span>From Lithia Springs, GA to all 50 states.</span></li></ol>
          <Link className="dl-btn dl-btn-dark" to="/quote?path=source">Source a product</Link>
        </div>
      </section>
      <section className="dl-wrap b-feature">
        <div className="b-feature-head"><p className="b-num">03</p><h2>Most ordered this month</h2><Link className="b-link" to="/catalog">View all <Arrow /></Link></div>
        <div className="b-grid" data-reveal-group>{featured.map((p) => <ProductCard key={p.sku} product={p} option={O} className="dl-card b-card" />)}</div>
      </section>
      <section className="dl-wrap b-b2b"><WaysToBuy className="is-b" /></section>
      <section className="dl-wrap b-b2b" id="quick-order"><QuickOrder option="b" className="is-b" /></section>
      <section className="b-gov"><img data-parallax="0.15" src={CREATIVE('gov')} alt="" /><div className="dl-wrap b-gov-inner" data-reveal>
        <p className="b-num">04</p><h2>Veteran-owned.<br />Built to serve those who served.</h2>
        <p>Unite holds VA MSPV BPA 36C24123A0077 and supports GSA buyers with TAA-ready product.</p>
        <Link className="dl-btn dl-btn-light" to="/government">Government buyers</Link>
      </div></section>
      <section className="dl-wrap b-close" data-reveal><h2>Let’s get your team supplied.</h2><div><Link className="dl-btn dl-btn-dark" to="/register">Open an account</Link><a className="b-link" href={PHONE_HREF}>Call {PHONE} <Arrow /></a></div></section>
    </main><HomepageFooter /></div>
  );
}

export function ProductB() {
  const { sku } = useParams();
  const d = useDesignProduct(sku);
  const [tab, setTab] = useState('overview');
  const [added, setAdded] = useState(false);
  const root = useRef(null);
  useMotion(root, [sku]);
  if (!d.product) return <div className="dl dl-b"><Nav /><main className="dl-wrap b-intro"><h1>Product not found</h1></main></div>;
  const p = d.product;
  const tabs = [['overview', 'Overview'], ['specs', 'Specifications'], ['docs', 'Documents'], ['shipping', 'Shipping & terms']];
  return (
    <div className="dl dl-b dl-b-light" ref={root}><Nav /><main id="main">
      <section className="bp-hero">
        <div className="bp-gallery">{(d.gallery.length ? d.gallery : [null]).slice(0, Math.min(5, 1 + Math.floor((Math.max(d.gallery.length, 1) - 1) / 2) * 2)).map((src, i) => <div key={src || i} className={`bp-shot dl-zoom ${i === 0 ? 'is-main' : ''}`} {...zoomHandlers()}>{src ? <img src={src} alt={i === 0 ? p.name : ''} /> : <span>Image coming soon</span>}</div>)}</div>
        <aside className="bp-panel">
          <nav className="bp-crumbs"><Link to="/design/b">Home</Link> / <Link to={`/catalog?cat=${encodeURIComponent(d.category)}`}>{d.category}</Link></nav>
          <h1>{p.name}</h1>
          <p className="bp-sku">SKU {d.priceSku}</p>
          <div className="bp-price">{d.hasPrice ? <><b>{fmt.money(d.price)}</b><span>your account price per unit</span></> : <><b>Pricing for your business</b><span>Volume and contract pricing, usually within one business day.</span></>}</div>
          {d.variants.length > 1 && <div className="bp-variants"><p>Option · <b>{d.selectedVariant?.title}</b></p><div>{d.variants.map((v, i) => <button key={v.sku || i} aria-pressed={d.variantIdx === i} onClick={() => d.setVariantIdx(i)}>{v.title}</button>)}</div></div>}
          <TierTable d={d} /><div className="bp-buy"><QtyStepper qty={d.qty} setQty={d.setQty} />
            {d.canCart ? <button className="dl-btn dl-btn-dark" onClick={() => { d.addToCart(); setAdded(true); }}>{added ? 'Added ✓' : 'Add to cart'}</button> : <Link className="dl-btn dl-btn-dark" to={d.quotePath}>Request pricing</Link>}
          </div>
          {!d.session && <Link className="b-link" to={d.signInPath}>Already a customer? Sign in for your price <Arrow /></Link>}
          <Cutoff /><div className="bp-specialist"><img src={CREATIVE('b-sourcing')} alt="" /><div><b>Talk to a supply specialist</b><span>Sizing, case packs, HCPCS and PDAC questions.</span><a href={PHONE_HREF}>{PHONE}</a></div></div>
        </aside>
      </section>
      <section className="dl-wrap bp-tabs">
        <div role="tablist" className="bp-tablist">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
        <div role="tabpanel" className="bp-panel-body">
          {tab === 'overview' && <div className="bp-overview"><div>{d.description.map((t, i) => <p key={i}>{t}</p>)}</div>{d.credentials.length > 0 && <ul>{d.credentials.map((c) => <li key={c}><Check />{c}</li>)}</ul>}</div>}
          {tab === 'specs' && <dl className="bp-specs"><div><dt>SKU</dt><dd>{d.priceSku}</dd></div><div><dt>Pack size</dt><dd>{p.pack_size && p.pack_size !== '1 ea' ? p.pack_size : 'Confirmed with your quote'}</dd></div><div><dt>Category</dt><dd>{d.category}</dd></div>{p.hcpcs && p.hcpcs !== '—' && <div><dt>HCPCS</dt><dd>{p.hcpcs}</dd></div>}{d.variants.length > 1 && <div><dt>Options</dt><dd>{d.variants.length}</dd></div>}</dl>}
          {tab === 'docs' && <ul className="bp-docs">{d.documents.map((doc) => <li key={doc.label}><span>{doc.label}</span><Link to={doc.href}>Request a copy <Arrow /></Link></li>)}</ul>}
          {tab === 'shipping' && <ul className="bp-docs"><li><span>Ships from Lithia Springs, GA</span><span>Same day by 2pm ET</span></li><li><span>Payment</span><span>Card or Net-30 for approved accounts</span></li><li><span>Volume pricing</span><Link to={d.quotePath}>Request a quote <Arrow /></Link></li></ul>}
        </div>
      </section>
      <div className="dl-wrap"><ProductB2B d={d} className="is-b" /></div>
      <section className="bp-editorial"><img data-parallax="0.15" src={inUseImage(p.sku) || CATEGORY_META[d.category]?.image || CREATIVE('warehouse')} alt="" loading="lazy" /><div className="dl-wrap" data-reveal><p className="b-num">Unite standard</p><h2>Every order checked, packed<br />and shipped the same day.</h2><Link className="dl-btn dl-btn-light" to="/register">Open an account</Link></div></section>
      {d.related.length > 0 && <section className="dl-wrap b-feature"><div className="b-feature-head"><h2>You may also need</h2></div><div className="b-grid b-grid-4">{d.related.map((r) => <ProductCard key={r.sku} product={r} option={O} className="dl-card b-card" />)}</div></section>}
    </main><HomepageFooter /></div>
  );
}
