import { Link, useParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { Nav } from '../../components/layout/Nav.jsx';
import { HomepageFooter } from '../../components/layout/HomepageFooter.jsx';
import { PARTNER_LOGOS } from '../../data/partnerLogos.js';
import { fmt } from '../../lib/format.js';
import { useCategories, useFeatured, useDesignProduct, CREATIVE, inUseImage, PHONE, PHONE_HREF } from './designData.js';
import { SearchBox, ProductCard, Arrow, Check, QtyStepper, Cutoff, TierTable } from './shared.jsx';
import { QuickOrder, WaysToBuy, ProductB2B } from './b2b.jsx';
import { useMotion, zoomHandlers } from './motion.js';
import './design-lab.css';

const O = 'c';
const FAQ = [
  ['Who can buy from Unite?', 'Hospitals, practices, ASCs, DME suppliers, distributors, pharmacies, retailers and government buyers. Open a free business account to see your price.'],
  ['How fast do orders ship?', 'Orders placed by 2pm ET ship the same day from our Lithia Springs, Georgia warehouse to all 50 states.'],
  ['Do you offer payment terms?', 'Yes. Approved accounts can pay by invoice on Net-30 terms, or by card at checkout.'],
  ['Can you find products you don’t list?', 'Yes. Send us the product, quantity and requirements and we’ll source it and quote, usually within one business day.'],
];

export function HomeC() {
  const categories = useCategories();
  const featured = useFeatured(8);
  const [faq, setFaq] = useState(0);
  const root = useRef(null);
  useMotion(root);
  return (
    <div className="dl dl-c" ref={root}><Nav /><main id="main">
      <section className="dl-wrap c-bento" data-reveal-group>
        <div className="c-tile c-main">
          <Cutoff className="c-pill" />
          <h1 data-hero-line><span><span>Medical supply,</span></span><span><span className="c-accent">without the runaround.</span></span></h1>
          <p>Stock, sourcing and private label from one veteran-owned partner.</p>
          <SearchBox option={O} className="c-search" placeholder="What are you looking for?" />
          <div className="c-main-actions"><Link className="dl-btn dl-btn-primary" to="/register">Open an account</Link><Link className="dl-btn" to="/catalog">Browse catalog</Link></div>
        </div>
        <Link to="/catalog?cat=Bracing%20%26%20Orthotics" className="c-tile c-photo" style={{ backgroundImage: `url(${CREATIVE('cat-bracing')})` }}><span className="c-tag">Bracing & orthotics</span><b>PDAC-coded bracing for DME <Arrow /></b></Link>
        <Link to="/government" className="c-tile c-dark c-gov" style={{ backgroundImage: `linear-gradient(180deg,rgba(11,33,27,.55),rgba(11,33,27,.92)),url(${CREATIVE('gov')})` }}><span className="c-tag">Government & VA</span><b>VA MSPV BPA<br />36C24123A0077</b><small>GSA and TAA-ready product <Arrow /></small></Link>
        <Link to="/services/private-label" className="c-tile c-photo" style={{ backgroundImage: `url(${CREATIVE('private-label')})` }}><span className="c-tag">Private label</span><b>Your brand, our supply chain <Arrow /></b></Link>
        <Link to="/account/reorder" className="c-tile c-mint c-photo-soft" style={{ backgroundImage: `url(${CREATIVE('reorder')})` }}><span className="c-tag">Customers</span><b>Reorder in one click</b><small>Past orders, saved lists and tracking <Arrow /></small></Link>
      </section>
      <section className="dl-wrap c-logos" aria-label="Trusted by"><div className="c-marquee">{[...PARTNER_LOGOS, ...PARTNER_LOGOS].map((l, i) => <img key={i} src={l.src} alt={i < PARTNER_LOGOS.length ? l.name : ''} loading="lazy" />)}</div></section>
      <section className="dl-wrap c-section">
        <div className="c-head"><h2>Shop the catalog</h2><p>{categories.reduce((n, c) => n + c.count, 0)} products across {categories.length} categories.</p></div>
        <div className="c-cats" data-reveal-group>{categories.map((c) => <Link key={c.name} to={c.to} className="c-cat"><img src={c.image} alt="" loading="lazy" /><span><b>{c.short}</b><small>{c.count} products</small></span></Link>)}</div>
      </section>
      <section className="dl-wrap c-section">
        <div className="c-head c-head-row"><h2>Popular right now</h2><Link to="/catalog" className="c-link">View all <Arrow /></Link></div>
        <div className="c-rail" data-reveal-group>{featured.map((p) => <ProductCard key={p.sku} product={p} option={O} className="dl-card c-card" />)}</div>
      </section>
      <section className="dl-wrap c-section c-ship" data-reveal><div className="c-ship-media"><img data-parallax="0.12" src={CREATIVE('warehouse')} alt="Orders being packed at the Unite warehouse" loading="lazy" /></div><div><span className="c-tag c-tag-soft">Fulfillment</span><h2>Order by 2pm ET.<br />It ships today.</h2><p>From our Lithia Springs, Georgia warehouse to all 50 states, with tracking in your account.</p><Link className="dl-btn dl-btn-primary" to="/catalog">Start an order</Link></div></section>
      <section className="dl-wrap c-section c-how" data-reveal-group>
        {[['1', 'Open an account', 'Free for businesses. Approval usually same day.'], ['2', 'See your price', 'Contract and volume pricing, right on the product page.'], ['3', 'Order and track', 'Card or Net-30. Same-day shipping and live tracking.']].map(([n, t, s]) => <div key={n}><span>{n}</span><b>{t}</b><p>{s}</p></div>)}
      </section>
      <section className="dl-wrap c-section" id="quick-order"><QuickOrder option="c" className="is-c" /></section>
      <section className="dl-wrap c-section"><WaysToBuy className="is-c" /></section>
      <section className="dl-wrap c-section c-faq">
        <h2>Questions, answered</h2>
        <div>{FAQ.map(([q, a], i) => <div key={q} className="c-faq-item"><button aria-expanded={faq === i} onClick={() => setFaq(faq === i ? -1 : i)}>{q}<span>{faq === i ? '−' : '+'}</span></button>{faq === i && <p>{a}</p>}</div>)}</div>
      </section>
      <section className="dl-wrap c-final" data-reveal><h2>Ready when you are.</h2><p>Open an account in two minutes, or talk to a person at {PHONE}.</p><div><Link className="dl-btn dl-btn-light" to="/register">Open an account</Link><a className="dl-btn dl-btn-ghost" href={PHONE_HREF}>Call us</a></div></section>
    </main><HomepageFooter /></div>
  );
}

export function ProductC() {
  const { sku } = useParams();
  const d = useDesignProduct(sku);
  const [img, setImg] = useState(0);
  const [open, setOpen] = useState('details');
  const [added, setAdded] = useState(false);
  const [sticky, setSticky] = useState(false);
  const buyRef = useRef(null);
  const root = useRef(null);
  useMotion(root, [sku]);
  useEffect(() => {
    const el = buyRef.current; if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setSticky(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el); return () => io.disconnect();
  }, [d.product]);
  if (!d.product) return <div className="dl dl-c"><Nav /><main className="dl-wrap c-section"><h1>Product not found</h1></main></div>;
  const p = d.product;
  const cta = d.canCart ? <button className="dl-btn dl-btn-primary" onClick={() => { d.addToCart(); setAdded(true); }}>{added ? 'Added to cart ✓' : 'Add to cart'}</button> : <Link className="dl-btn dl-btn-primary" to={d.quotePath}>Request pricing</Link>;
  const sections = [
    ['details', 'Details', <div key="d">{d.description.map((t, i) => <p key={i}>{t}</p>)}</div>],
    ['specs', 'Specifications', <dl key="s" className="c-specs"><div><dt>SKU</dt><dd>{d.priceSku}</dd></div><div><dt>Pack size</dt><dd>{p.pack_size && p.pack_size !== '1 ea' ? p.pack_size : 'Confirmed with your quote'}</dd></div><div><dt>Category</dt><dd>{d.category}</dd></div>{p.hcpcs && p.hcpcs !== '—' && <div><dt>HCPCS</dt><dd>{p.hcpcs}</dd></div>}</dl>],
    ['docs', 'Documents', <ul key="o" className="c-docs">{d.documents.map((doc) => <li key={doc.label}><span>{doc.label}</span><Link to={doc.href}>Request</Link></li>)}</ul>],
    ['ship', 'Shipping and payment', <p key="p">Orders placed by 2pm ET ship the same day from Lithia Springs, GA. Pay by card or on Net-30 terms for approved accounts.</p>],
  ];
  return (
    <div className="dl dl-c" ref={root}><Nav /><main id="main" className="dl-wrap">
      <nav className="c-crumbs"><Link to="/design/c">Home</Link><span>›</span><Link to={`/catalog?cat=${encodeURIComponent(d.category)}`}>{d.category}</Link></nav>
      <section className="cp-grid">
        <div className="cp-gallery">
          <div className="cp-stage dl-zoom" {...zoomHandlers()}>{d.gallery[img] ? <img src={d.gallery[img]} alt={p.name} /> : <span>Image coming soon</span>}</div>
          {d.gallery.length > 1 && <div className="cp-thumbs">{d.gallery.map((src, i) => <button key={src} aria-pressed={img === i} onClick={() => setImg(i)}><img src={src} alt="" /></button>)}</div>}
        </div>
        <div className="cp-info">
          <span className="c-tag c-tag-soft">{d.category}</span>
          <h1>{p.name}</h1>
          <p className="cp-sku">SKU {d.priceSku}</p>
          <div className="cp-price">{d.hasPrice ? <><b>{fmt.money(d.price)}</b><small>per unit · your account price</small></> : <><b>Business pricing</b><small>{d.session ? 'Request a quote for this product' : 'Sign in or request a quote to see your price'}</small></>}</div>
          {d.variants.length > 1 && <div className="cp-variants"><p>Choose an option</p><div>{d.variants.map((v, i) => <button key={v.sku || i} aria-pressed={d.variantIdx === i} disabled={v.available === false} onClick={() => d.setVariantIdx(i)}>{v.title}</button>)}</div></div>}
          <TierTable d={d} /><div className="cp-buy" ref={buyRef}><QtyStepper qty={d.qty} setQty={d.setQty} />{cta}</div>
          {!d.session && <Link className="c-link" to={d.signInPath}>Sign in to see your price <Arrow /></Link>}
          <ul className="cp-perks"><li><Check /><span><Cutoff className="cp-cutoff" /></span></li><li><Check /><span><b>Net-30 terms</b> for approved accounts</span></li><li><Check /><span><b>Volume pricing</b> on cases and pallets</span></li></ul>
          <div className="cp-acc">{sections.map(([id, label, body]) => <div key={id}><button aria-expanded={open === id} onClick={() => setOpen(open === id ? '' : id)}>{label}<span>{open === id ? '−' : '+'}</span></button>{open === id && <div className="cp-acc-body">{body}</div>}</div>)}</div>
        </div>
      </section>
      <ProductB2B d={d} className="is-c" />
      <section className="c-section c-ship c-ship-slim" data-reveal><div className="c-ship-media"><img data-parallax="0.1" src={inUseImage(p.sku) || CREATIVE('warehouse')} alt="" loading="lazy" /></div><div><span className="c-tag c-tag-soft">Ships today</span><h2>Order by 2pm ET, it leaves Georgia today.</h2><p>Need a pallet or a standing order? <Link className="c-link" to={d.quotePath}>Get volume pricing <Arrow /></Link></p></div></section>
      {d.related.length > 0 && <section className="c-section"><div className="c-head c-head-row"><h2>Often ordered together</h2></div><div className="c-rail">{d.related.map((r) => <ProductCard key={r.sku} product={r} option={O} className="dl-card c-card" />)}</div></section>}
      <div className={`cp-sticky ${sticky ? 'is-on' : ''}`} aria-hidden={!sticky}><div className="dl-wrap"><span className="cp-sticky-name">{d.gallery[0] && <img src={d.gallery[0]} alt="" />}<b>{p.name}</b></span><span className="cp-sticky-price">{d.hasPrice ? fmt.money(d.price) : 'Business pricing'}</span>{cta}</div></div>
    </main><HomepageFooter /></div>
  );
}
