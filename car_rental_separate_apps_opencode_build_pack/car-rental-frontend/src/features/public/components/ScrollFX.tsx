import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

/**
 * Adds reusable GSAP scroll-triggered animation to any public element with a
 * `data-gsap` attribute. Runs again per route so lazy pages are covered.
 *
 * Supported values:
 *   reveal, reveal-left, reveal-right, stagger, parallax, parallax-strong,
 *   scale, clip, line, rotate
 */
export function ScrollFX() {
  const { pathname } = useLocation();

  useEffect(() => {
    const root = document.querySelector('.pub-root');
    if (!root) return;

    let ctx: gsap.Context | undefined;

    const run = () => {
      ctx = gsap.context(() => {
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        const reveal = (selector: string) => {
          gsap.utils.toArray<HTMLElement>(selector).forEach((el) => {
            const type = el.dataset.gsap;
            const from: gsap.TweenVars = { opacity: 0, y: 44, duration: 0.95, ease: 'power3.out' };
            if (type === 'reveal-left') {
              from.x = -48;
              from.y = 0;
            }
            if (type === 'reveal-right') {
              from.x = 48;
              from.y = 0;
            }
            if (reduce) {
              gsap.set(el, { opacity: 1, x: 0, y: 0 });
              return;
            }
            gsap.from(el, {
              ...from,
              scrollTrigger: { trigger: el, start: 'top 88%', once: true },
            });
          });
        };

        reveal('[data-gsap="reveal"], [data-gsap="reveal-left"], [data-gsap="reveal-right"]');

        if (!reduce) {
          gsap.utils.toArray<HTMLElement>('[data-gsap="stagger"]').forEach((el) => {
            gsap.from(el.children, {
              opacity: 0,
              y: 34,
              duration: 0.8,
              stagger: 0.08,
              ease: 'power3.out',
              scrollTrigger: { trigger: el, start: 'top 85%', once: true },
            });
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="parallax"]').forEach((el) => {
            gsap.fromTo(
              el,
              { yPercent: -7 },
              {
                yPercent: 7,
                ease: 'none',
                scrollTrigger: {
                  trigger: el,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: 0.9,
                  invalidateOnRefresh: true,
                },
              },
            );
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="parallax-strong"]').forEach((el) => {
            gsap.fromTo(
              el,
              { yPercent: -14 },
              {
                yPercent: 14,
                ease: 'none',
                scrollTrigger: {
                  trigger: el,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: 0.9,
                  invalidateOnRefresh: true,
                },
              },
            );
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="scale"]').forEach((el) => {
            gsap.fromTo(
              el,
              { scale: 0.93 },
              {
                scale: 1.04,
                ease: 'none',
                scrollTrigger: {
                  trigger: el,
                  start: 'top 90%',
                  end: 'bottom 20%',
                  scrub: 1,
                  invalidateOnRefresh: true,
                },
              },
            );
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="clip"]').forEach((el) => {
            gsap.fromTo(
              el,
              { clipPath: 'inset(0 100% 0 0)' },
              {
                clipPath: 'inset(0 0% 0 0)',
                duration: 1.1,
                ease: 'power3.inOut',
                scrollTrigger: { trigger: el, start: 'top 85%', once: true },
              },
            );
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="line"]').forEach((el) => {
            gsap.fromTo(
              el,
              { scaleY: 0 },
              {
                scaleY: 1,
                transformOrigin: 'top center',
                ease: 'none',
                scrollTrigger: {
                  trigger: el.parentElement ?? el,
                  start: 'top 75%',
                  end: 'bottom 55%',
                  scrub: 1,
                },
              },
            );
          });

          gsap.utils.toArray<HTMLElement>('[data-gsap="rotate"]').forEach((el) => {
            gsap.fromTo(
              el,
              { rotate: -5 },
              {
                rotate: 5,
                ease: 'none',
                scrollTrigger: {
                  trigger: el,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: 1.2,
                },
              },
            );
          });
        }
      }, root as HTMLElement);
    };

    const timer = window.setTimeout(run, 140);
    const onLoad = () => ScrollTrigger.refresh();
    window.addEventListener('load', onLoad);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('load', onLoad);
      ctx?.revert();
    };
  }, [pathname]);

  return null;
}
