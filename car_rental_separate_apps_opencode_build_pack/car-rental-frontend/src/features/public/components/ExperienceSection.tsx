import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { PubIcon } from './primitives';

gsap.registerPlugin(ScrollTrigger);

const STATS = [
  ['24/7', 'Support desk'],
  ['3', 'Cities'],
  ['60 sec', 'Digital handover'],
];

export function ExperienceSection() {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const mm = gsap.matchMedia();

    mm.add('(min-width: 900px) and (prefers-reduced-motion: no-preference)', () => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 1.1,
          invalidateOnRefresh: true,
        },
      });

      tl.fromTo(
        '.pub-experience-bg',
        { scale: 1.16, yPercent: -4 },
        { scale: 1.02, yPercent: 4, ease: 'none' },
        0,
      )
        .fromTo(
          '.pub-experience-copy > *',
          { y: 70, opacity: 0 },
          { y: 0, opacity: 1, stagger: 0.1, ease: 'power2.out' },
          0.04,
        )
        .fromTo(
          '.pub-experience-stat',
          { y: 34, opacity: 0 },
          { y: 0, opacity: 1, stagger: 0.07, ease: 'power2.out' },
          0.24,
        )
        .fromTo(
          '.pub-ring',
          { rotate: -12, scale: 0.84, opacity: 0.35 },
          { rotate: 150, scale: 1.06, opacity: 1, ease: 'none' },
          0,
        )
        .to('.pub-experience-copy', { y: -70, opacity: 0.4, ease: 'none' }, 0.68);
    });

    mm.add('(max-width: 899px) and (prefers-reduced-motion: no-preference)', () => {
      gsap.from('.pub-experience-copy > *', {
        y: 28,
        opacity: 0,
        duration: 0.7,
        stagger: 0.08,
        ease: 'power3.out',
        scrollTrigger: { trigger: section, start: 'top 78%', once: true },
      });
      gsap.from('.pub-experience-bg', {
        scale: 1.12,
        duration: 1.4,
        ease: 'power2.out',
        scrollTrigger: { trigger: section, start: 'top 85%', once: true },
      });
    });

    return () => mm.revert();
  }, []);

  return (
    <section ref={sectionRef} className="pub-experience">
      <div className="pub-experience-sticky">
        <div className="pub-experience-bg" />
        <div className="pub-experience-glow" />
        <div className="pub-ring" />
        <div className="pub-container relative z-10 w-full">
          <div className="pub-experience-copy max-w-2xl">
            <p className="pub-eyebrow">The feeling</p>
            <h2 className="pub-h1 text-[clamp(2.4rem,6vw,4.6rem)]">
              From airport runs
              <br />
              to <span className="pub-gold">1,000 km</span> road trips.
            </h2>
            <p className="pub-body mt-6">
              A late-night landing. A board meeting across town. A long weekend with the family. One mobility partner
              that handles all of it without a single follow-up call.
            </p>

            <div className="mt-10 grid max-w-lg grid-cols-3 gap-4">
              {STATS.map(([value, label]) => (
                <div key={label} className="pub-experience-stat">
                  <p>{value}</p>
                  <span>{label}</span>
                </div>
              ))}
            </div>

            <div className="pub-experience-float">
              <PubIcon name="steering" size={16} />
              <span>One team. Every journey.</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
