import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

declare global {
  interface Window {
    __whLenis?: Lenis;
  }
}

/**
 * Public-site smooth scrolling only.
 *
 * Lenis drives the scroll position, GSAP's ticker drives Lenis, and
 * ScrollTrigger receives every Lenis scroll event so scrub animations and
 * pinned sections stay perfectly in sync.
 *
 * The authenticated console is untouched: this component is mounted inside
 * PublicLayout only, and the instance is destroyed on route exit.
 */
export function SmoothScroll() {
  const { pathname } = useLocation();

  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    const lenis = new Lenis({
      duration: 1.15,
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1.15,
      anchors: false,
    });

    window.__whLenis = lenis;

    const update = () => ScrollTrigger.update();
    lenis.on('scroll', update);

    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    const refresh = () => ScrollTrigger.refresh();
    const refreshTimer = window.setTimeout(refresh, 250);
    const fontReady = () => refresh();
    if (document.fonts?.ready) void document.fonts.ready.then(fontReady);
    window.addEventListener('load', refresh);

    const handleAnchor = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest('a[href^="#"]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const id = anchor.getAttribute('href');
      if (!id || id === '#') return;
      const element = document.querySelector(id);
      if (!element) return;
      event.preventDefault();
      lenis.scrollTo(element as HTMLElement, { offset: -88, duration: 1.05 });
    };

    document.addEventListener('click', handleAnchor);
    ScrollTrigger.refresh();

    return () => {
      document.removeEventListener('click', handleAnchor);
      window.removeEventListener('load', refresh);
      window.clearTimeout(refreshTimer);
      lenis.off('scroll', update);
      gsap.ticker.remove(tick);
      lenis.destroy();
      if (window.__whLenis === lenis) delete window.__whLenis;
    };
  }, []);

  useEffect(() => {
    const lenis = window.__whLenis;
    if (lenis) {
      lenis.scrollTo(0, { immediate: true });
    } else {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
    const timer = window.setTimeout(() => ScrollTrigger.refresh(), 180);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  return null;
}
