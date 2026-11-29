import { useLayoutEffect } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useMotion(rootRef, deps = []) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return undefined;
    const observers = [];
    const ctx = gsap.context(() => {
      gsap.from(root.querySelectorAll('[data-hero-line] > span > span'), { yPercent: 110, duration: 1.1, ease: 'power4.out', stagger: 0.09, delay: 0.1 });
      gsap.from(root.querySelectorAll('[data-hero-fade]'), { y: 18, autoAlpha: 0, duration: 0.9, ease: 'power3.out', stagger: 0.08, delay: 0.45 });
      const onView = (el, fn) => {
        const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { rootMargin: '0px 0px -8% 0px' });
        io.observe(el); observers.push(io);
      };
      root.querySelectorAll('[data-reveal]').forEach((el) => {
        gsap.set(el, { y: 32, autoAlpha: 0 });
        onView(el, () => gsap.to(el, { y: 0, autoAlpha: 1, duration: 0.9, ease: 'power3.out' }));
      });
      root.querySelectorAll('[data-reveal-group]').forEach((group) => {
        gsap.set(group.children, { y: 28, autoAlpha: 0 });
        onView(group, () => gsap.to(group.children, { y: 0, autoAlpha: 1, duration: 1.1, ease: 'power3.out', stagger: 0.12 }));
      });
      root.querySelectorAll('[data-parallax]').forEach((el) => {
        const amount = Number(el.dataset.parallax) || 0.12;
        gsap.fromTo(el, { yPercent: -amount * 50 }, { yPercent: amount * 50, ease: 'none', scrollTrigger: { trigger: el.parentElement, start: 'top bottom', end: 'bottom top', scrub: true } });
      });
      root.querySelectorAll('[data-clip]').forEach((el) => {
        gsap.set(el, { clipPath: 'inset(10% 10% 10% 10% round 32px)' });
        onView(el, () => gsap.to(el, { clipPath: 'inset(0% 0% 0% 0% round 28px)', duration: 1.3, ease: 'power3.out' }));
      });
      root.querySelectorAll('[data-count]').forEach((el) => {
        const end = Number(el.dataset.count); const obj = { v: 0 };
        onView(el, () => gsap.to(obj, { v: end, duration: 1.6, ease: 'power2.out', onUpdate: () => { el.textContent = Math.round(obj.v).toLocaleString(); } }));
      });
    }, root);
    const refresh = () => ScrollTrigger.refresh();
    window.addEventListener('load', refresh);
    return () => { window.removeEventListener('load', refresh); observers.forEach((o) => o.disconnect()); ctx.revert(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function zoomHandlers() {
  return {
    onMouseMove: (e) => {
      const img = e.currentTarget.querySelector('img'); if (!img || prefersReducedMotion()) return;
      const r = e.currentTarget.getBoundingClientRect();
      img.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
      img.style.transform = 'scale(1.6)';
    },
    onMouseLeave: (e) => { const img = e.currentTarget.querySelector('img'); if (img) img.style.transform = ''; },
  };
}
