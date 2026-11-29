import { Link, useParams } from 'react-router-dom';
import { useRef, useState } from 'react';
import { QuickOrder, WaysToBuy, ProductB2B } from './b2b.jsx';
import { useMotion, zoomHandlers } from './motion.js';
import { ShipGlobe } from './ShipGlobe.jsx';
import { Nav } from '../../components/layout/Nav.jsx';
import { HomepageFooter } from '../../components/layout/HomepageFooter.jsx';
import { PARTNER_LOGOS } from '../../data/partnerLogos.js';
import { fmt } from '../../lib/format.js';
import { useCategories, useFeatured, useDesignProduct, CREATIVE, CATEGORY_META, inUseImage, QUICK_PATHS, SEGMENTS, PHONE, PHONE_HREF } from './designData.js';
import { SearchBox, ProductCard, Arrow, Check, QtyStepper, Cutoff, TierTable } from './shared.jsx';
import './design-lab.css';

const O = 'a';

export function HomeA() {
  const categories = useCategories();
  const featured = useFeatured(8);
  const root = useRef(null);
  useMotion(root);
  return (
    <div className="dl dl-a" ref={root}><Nav /><main id="main">
      <section className="a-hero">
        <div className="dl-wrap a-hero-grid">
          <div>
            <p className="a-kicker" data-hero-fade>Veteran-owned · Ships from Lithia Springs, GA</p>
            <h1 data-hero-line><span><span>Medical supplies,</span></span><span><span>ordered in minutes.</span></span></h1>
            <p className="a-lede" data-hero-fade>Search the catalog, see your account price and check out with card or Net-30 terms. Can’t find it? We’ll source it.</p>
            <div data-hero-fade><SearchBox option={O} className="a-search" /></div>
            <div className="a-popular" data-hero-fade><span>Popular:</span>{['Nitrile gloves', 'Ankle brace', 'Flu test', 'Syringes'].map((t) => <Link key={t} to={`/catalog?q=${encodeURIComponent(t)}`}>{t}</Link>)}</div>
          </div>
          <div className="a-hero-art" data-hero-fade>
          <img className="a-hero-img" src={CREATIVE('a-hero')} alt="Exam gloves, syringes, an ankle brace and rapid tests from the Unite catalog" />
          <aside className="a-hero-card" aria-label="Quick actions">
            <Cutoff className="a-card-cutoff" /><p className="a-card-title">What do you need today?</p>
            {QUICK_PATHS.map((q) => <Link key={q.label} to={q.to} className="a-quick"><span><b>{q.label}</b><small>{q.sub}</small></span><Arrow /></Link>)}
            <a className="a-call" href={PHONE_HREF}>Talk to a person · {PHONE}</a>
          </aside>
          </div>
        </div>
      </section>
      <section className="a-trust"><div className="dl-wrap a-trust-row">
        {[['Same-day shipping', 'on orders placed by 2pm ET'], ['Net-30 terms', 'for approved accounts'], ['VA MSPV BPA', '36C24123A0077'], ['PDAC consulting', 'for DME bracing']].map(([t, s]) => <div key={t}><Check /><span><b>{t}</b><small>{s}</small></span></div>)}
      </div></section>
      <section className="dl-wrap a-section">
        <div className="a-head"><h2>Shop by category</h2><Link to="/catalog">All products <Arrow /></Link></div>
        <div className="a-cats" data-reveal-group>{categories.map((c) => (
          <Link key={c.name} to={c.to} className="a-cat">
            <div className="a-cat-media">{c.image && <img src={c.image} alt="" loading="lazy" />}</div>
            <div><h3>{c.short}</h3><p>{c.blurb}</p><small>{c.count} products</small></div>
          </Link>))}
        </div>
      </section>
      <section className="dl-wrap a-section">
        <div className="a-head"><h2>Most ordered</h2><Link to="/catalog">See the catalog <Arrow /></Link></div>
        <div className="a-grid" data-reveal-group>{featured.map((p) => <ProductCard key={p.sku} product={p} option={O} className="dl-card a-card" />)}</div>
      </section>
      <section className="dl-wrap a-section" id="quick-order"><QuickOrder option="a" className="is-a" /></section>
      <section className="dl-wrap a-section"><WaysToBuy className="is-a" /></section>
      <section className="dl-wrap a-ship">
        <ShipGlobe className="a-globe" />
        <div className="a-ship-copy">
          <p className="a-kicker">Fulfillment</p>
          <h2>Packed and shipped from Georgia, the same day.</h2>
          <p>Orders placed by 2pm ET leave our Lithia Springs warehouse that afternoon, with tracking in your account.</p>
          <dl className="a-stats" data-reveal-group><div><dt>2pm ET</dt><dd>same-day cutoff</dd></div><div><dt><span data-count="50">50</span> states</dt><dd>shipped to</dd></div><div><dt>Net-30</dt><dd>for approved accounts</dd></div></dl>
        </div>
      </section>
      <section className="a-segments"><div className="dl-wrap">
        <div className="a-head"><h2>Built for how you buy</h2></div>
        <div className="a-seg-grid" data-reveal-group>{SEGMENTS.map((s) => <Link key={s.id} to={s.to} className="a-seg"><b>{s.label}</b><span>{s.note}</span><Arrow /></Link>)}</div>
      </div></section>
      <section className="dl-wrap a-logos" aria-label="Trusted by">
        <p>Trusted by health systems, retailers and government buyers</p>
        <div>{PARTNER_LOGOS.slice(0, 8).map((l) => <img key={l.name} src={l.src} alt={l.name} />)}</div>
      </section>
      <section className="dl-wrap a-cta" data-reveal>
        <div><h2>Open a business account</h2><p>Get your contract price, Net-30 terms, saved addresses and one-click reorders.</p></div>
        <div className="a-cta-actions"><Link className="dl-btn dl-btn-primary" to="/register">Open an account</Link><Link className="dl-btn" to="/quote">Request a quote</Link></div>
      </section>
    </main><HomepageFooter /></div>
  );
}

export function ProductA() {
  const { sku } = useParams();
  const d = useDesignProduct(sku);
  const [img, setImg] = useState(0);
  const [added, setAdded] = useState(false);
  const root = useRef(null);
  useMotion(root, [sku]);
  if (!d.product) return <div className="dl dl-a"><Nav /><main className="dl-wrap a-section"><h1>Product not found</h1><Link to="/design/a">Back</Link></main></div>;
  const p = d.product;
  return (
    <div className="dl dl-a" ref={root}><Nav /><main id="main" className="dl-wrap">
      <nav className="a-crumbs" aria-label="Breadcrumb"><Link to="/design/a">Home</Link><span>/</span><Link to={`/catalog?cat=${encodeURIComponent(d.category)}`}>{d.category}</Link><span>/</span><b>{p.name}</b></nav>
      <section className="ap-grid">
        <div className="ap-gallery">
          <div className="ap-thumbs">{d.gallery.map((src, i) => <button key={src} aria-pressed={img === i} onClick={() => setImg(i)}><img src={src} alt="" /></button>)}</div>
          <div className="ap-stage dl-zoom" {...zoomHandlers()}>{d.gallery[img] ? <img src={d.gallery[img]} alt={p.name} /> : <span>Image coming soon</span>}</div>
        </div>
        <div className="ap-info">
          <small className="a-kicker">{d.category}</small>
          <h1>{p.name}</h1>
          <p className="ap-sku">SKU {d.priceSku}{p.hcpcs && p.hcpcs !== '—' ? ` · HCPCS ${p.hcpcs}` : ''}</p>
          {d.credentials.length > 0 && <ul className="ap-badges">{d.credentials.map((c) => <li key={c}><Check />{c}</li>)}</ul>}
          {d.features.length > 0 && <ul className="ap-features">{d.features.map((f) => <li key={f}>{f}</li>)}</ul>}
          <table className="ap-specs"><tbody>
            <tr><th>Pack size</th><td>{p.pack_size && p.pack_size !== '1 ea' ? p.pack_size : 'Confirmed with your quote'}</td></tr>
            {p.moq > 1 && <tr><th>Minimum order</th><td>{p.moq}</td></tr>}
            <tr><th>Ships from</th><td>Lithia Springs, GA</td></tr>
            <tr><th>Category</th><td>{d.category}</td></tr>
          </tbody></table>
        </div>
        <aside className="ap-buy">
          {d.hasPrice ? <><small>Your account price</small><p className="ap-price">{fmt.money(d.price)}<span> / unit</span></p></> : <><small>Business pricing</small><p className="ap-price ap-price-quote">Get your price</p><p className="ap-note">Pricing depends on volume and your account. Most quotes come back within one business day.</p></>}
          {d.variants.length > 1 && <label className="ap-select">Option<select value={d.variantIdx} onChange={(e) => d.setVariantIdx(Number(e.target.value))}>{d.variants.map((v, i) => <option key={v.sku || i} value={i}>{v.title}{v.available === false ? ' (source on request)' : ''}</option>)}</select></label>}
          <TierTable d={d} /><label className="ap-label">Quantity</label><QtyStepper qty={d.qty} setQty={d.setQty} />
          {d.canCart ? <button className="dl-btn dl-btn-primary dl-btn-block" onClick={() => { d.addToCart(); setAdded(true); }}>{added ? 'Added to cart ✓' : 'Add to cart'}</button>
            : <Link className="dl-btn dl-btn-primary dl-btn-block" to={d.quotePath}>Request pricing</Link>}
          {!d.session && <Link className="dl-btn dl-btn-block" to={d.signInPath}>Sign in for your price</Link>}
          <Cutoff /><ul className="ap-assure"><li><Check />Same-day shipping by 2pm ET</li><li><Check />Card or Net-30 terms</li><li><Check />Volume pricing available</li></ul>
          <a className="ap-help" href={PHONE_HREF}>Questions? Call {PHONE}</a>
        </aside>
      </section>
      <ProductB2B d={d} className="is-a" />
      <section className="ap-why" data-reveal>
        <div className="ap-why-media"><img data-parallax="0.1" src={inUseImage(p.sku) || CATEGORY_META[d.category]?.image || CREATIVE('warehouse')} alt="" loading="lazy" /></div>
        <div><p className="a-kicker">Why buy from Unite</p><h2>Clinical-grade supply, with a team behind it.</h2>
          <ul><li><Check /><span><b>Veteran-owned</b> and VA MSPV BPA holder</span></li><li><Check /><span><b>Ships same day</b> from Lithia Springs, GA</span></li><li><Check /><span><b>Account pricing</b> and Net-30 terms</span></li><li><Check /><span><b>Real people</b> at {PHONE}</span></li></ul>
        </div>
      </section>
      <section className="ap-lower" data-reveal-group>
        <div><h2>Description</h2>{d.description.map((t, i) => <p key={i}>{t}</p>)}</div>
        <div><h2>Documents</h2><ul className="ap-docs">{d.documents.map((doc) => <li key={doc.label}><span>{doc.label}</span><Link to={doc.href}>Request a copy</Link></li>)}</ul></div>
      </section>
      {d.related.length > 0 && <section className="a-section"><div className="a-head"><h2>Related products</h2></div><div className="a-grid">{d.related.map((r) => <ProductCard key={r.sku} product={r} option={O} className="dl-card a-card" />)}</div></section>}
    </main><HomepageFooter /></div>
  );
}
