import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { gsap } from 'gsap';
import { prefersReducedMotion } from './motion.js';
import { imageFor } from './designData.js';
import { categorize } from '../../lib/taxonomy.js';
import { Arrow } from './shared.jsx';

export function Media({ src, alt = '', className = '', imgProps = {}, children, ...rest }) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => { const i = ref.current; setLoaded(Boolean(i && i.complete && i.naturalWidth)); }, [src]);
  return (
    <div className={`${className} d-skel ${loaded || !src ? 'is-loaded' : ''}`} {...rest}>
      {src ? <img ref={ref} src={src} alt={alt} className={`d-img ${loaded ? 'is-loaded' : ''}`} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} {...imgProps} /> : children}
    </div>
  );
}

export function DCard({ product }) {
  return (
    <Link className="dl-card c-card d-card" to={`/design/d/products/${encodeURIComponent(product.sku)}`}>
      <Media className="dl-card-media" src={imageFor(product)} imgProps={{ loading: 'lazy' }}><span>Image coming soon</span></Media>
      <div className="dl-card-body"><small>{categorize(product)}</small><h3>{product.name}</h3><span className="dl-card-cta">View details <Arrow /></span></div>
    </Link>
  );
}

export function useRail() {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => { const el = ref.current; if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 }); };
  useEffect(() => { const el = ref.current; if (!el) return undefined; update(); const ro = new ResizeObserver(update); ro.observe(el); return () => ro.disconnect(); }, []);
  const go = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  return { ref, onScroll: update, edge, go };
}

export function RailNav({ edge, go, label }) {
  return (
    <div className="d-rail-nav" role="group" aria-label={`Scroll ${label}`}>
      <button type="button" aria-label={`Previous ${label}`} disabled={edge.start} onClick={() => go(-1)}><span className="d-flip"><Arrow /></span></button>
      <button type="button" aria-label={`Next ${label}`} disabled={edge.end} onClick={() => go(1)}><Arrow /></button>
    </div>
  );
}

export function Faq({ items }) {
  const [open, setOpen] = useState(0);
  return (
    <div>{items.map(([q, a], i) => {
      const on = open === i;
      return (
        <div key={q} className={`c-faq-item d-faq ${on ? 'is-open' : ''}`}>
          <button id={`dfq-${i}`} aria-expanded={on} aria-controls={`dfa-${i}`} onClick={() => setOpen(on ? -1 : i)}>{q}<span className="d-faq-icon" aria-hidden="true" /></button>
          <div id={`dfa-${i}`} role="region" aria-labelledby={`dfq-${i}`} className="d-faq-a" aria-hidden={!on}><div><p>{a}</p></div></div>
        </div>
      );
    })}</div>
  );
}

const INTRO_KEY = 'unite-design-d-intro';
export function useIntro() {
  const [show] = useState(() => { try { return !prefersReducedMotion() && !sessionStorage.getItem(INTRO_KEY); } catch { return false; } });
  const [lifted, setLifted] = useState(!show);
  return { show, lifted, lift: () => { try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* private mode */ } setLifted(true); } };
}

export function Intro({ onLift }) {
  const ref = useRef(null);
  const bar = useRef(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const html = document.documentElement; const prev = html.style.overflow; html.style.overflow = 'hidden';
    const el = ref.current; const t0 = performance.now(); let lifted = false; const timers = [];
    gsap.fromTo(el.querySelector('.d-intro-mark'), { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.7, ease: 'power3.out' });
    gsap.fromTo(bar.current, { scaleX: 0 }, { scaleX: 0.72, duration: 1.2, ease: 'power2.out', delay: 0.15 });
    const lift = () => {
      if (lifted) return; lifted = true;
      timers.push(setTimeout(() => {
        onLift();
        gsap.timeline({ onComplete: () => { html.style.overflow = prev; setGone(true); } })
          .to(bar.current, { scaleX: 1, duration: 0.25, ease: 'power1.out' })
          .to(el.querySelector('.d-intro-mark'), { y: -18, autoAlpha: 0, duration: 0.35, ease: 'power2.in' }, '<0.1')
          .to(el, { yPercent: -100, duration: 0.95, ease: 'power4.inOut' }, '<0.05');
      }, Math.max(0, 900 - (performance.now() - t0))));
    };
    const video = document.querySelector('.d-hero-video');
    if (!video || video.readyState >= 3) lift(); else video.addEventListener('canplay', lift, { once: true });
    timers.push(setTimeout(lift, 1800));
    return () => { timers.forEach(clearTimeout); video?.removeEventListener('canplay', lift); html.style.overflow = prev; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (gone) return null;
  return (
    <div ref={ref} className="d-intro" role="status" aria-live="polite">
      <div className="d-intro-mark"><img src="/images/mobile-v1/logo.webp" alt="" /><span className="d-intro-track"><span ref={bar} /></span><span className="d-sr">Loading Unite Medical</span></div>
    </div>
  );
}
