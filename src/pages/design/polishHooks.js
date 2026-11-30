import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './motion.js';

export function useRail() {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => { const el = ref.current; if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 }); };
  useEffect(() => { const el = ref.current; if (!el) return undefined; update(); const ro = new ResizeObserver(update); ro.observe(el); return () => ro.disconnect(); }, []);
  const go = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  return { ref, onScroll: update, edge, go };
}

const INTRO_KEY = 'unite-design-d-intro';
export function useIntro() {
  const [show] = useState(() => { try { return !prefersReducedMotion() && !sessionStorage.getItem(INTRO_KEY); } catch { return false; } });
  const [lifted, setLifted] = useState(!show);
  return { show, lifted, lift: () => { try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* private mode */ } setLifted(true); } };
}
