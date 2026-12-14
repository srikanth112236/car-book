import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { PubIcon } from './primitives';

gsap.registerPlugin(ScrollTrigger);

const PANELS = [
  {
    kicker: 'Airport runs',
    title: 'Landed. Already moving.',
    body: 'Flight tracking, meet & greet and a fixed airport price. Your chauffeur adjusts to the delay, so a late landing never becomes a late arrival.',
    image:
      'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=1400&q=85',
    to: '/services#airport',
    cta: 'Airport transfers',
  },
  {
    kicker: 'City days',
    title: 'A day that flows around you.',
    body: 'A clean sedan, a professional chauffeur and a booking desk that answers. Meetings, errands and a dinner across town without a parking thought.',
    image:
      'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1400&q=85',
    to: '/services#chauffeur',
    cta: 'Chauffeur service',
  },
  {
    kicker: 'Outstation',
    title: '1,000 km. No follow-up calls.',
    body: 'A prepared SUV, an outstation permit and roadside cover for the long way round. One partner for the whole family and the whole route.',
    image:
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1400&q=85',
    to: '/fleet?category=SUV',
    cta: 'Explore outstation cars',
  },
];

export function JourneyPanels() {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const mm = gsap.matchMedia();

    mm.add('(min-width: 700px) and (prefers-reduced-motion: no-preference)', () => {
      const panels = gsap.utils.toArray<HTMLElement>('.pub-journey-panel', section);
      const slides = gsap.utils.toArray<HTMLElement>('.pub-journey-slide', section);
      const dots = gsap.utils.toArray<HTMLElement>('.pub-journey-dot', section);

      gsap.set(panels, { autoAlpha: 0, y: 44 });
      gsap.set(slides, { autoAlpha: 0, scale: 1.08 });
      gsap.set(dots, { backgroundColor: 'rgba(16,24,38,0.18)', width: 8 });

      if (panels[0]) gsap.set(panels[0], { autoAlpha: 1, y: 0 });
      if (slides[0]) gsap.set(slides[0], { autoAlpha: 1, scale: 1 });
      if (dots[0]) gsap.set(dots[0], { backgroundColor: '#0f766e', width: 26 });

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top top',
          end: '+=260%',
          scrub: 1.1,
          pin: '.pub-journey-inner',
          pinSpacing: true,
          anticipatePin: 1,
          invalidateOnRefresh: true,
        },
        defaults: { ease: 'none' },
      });

      panels.forEach((panel, index) => {
        if (index === 0) return;
        const previousPanel = panels[index - 1];
        const previousSlide = slides[index - 1];
        const slide = slides[index];
        const dot = dots[index];
        const previousDot = dots[index - 1];

        tl.to(previousPanel, { autoAlpha: 0, y: -36, duration: 0.4 }, index - 0.28)
          .to(previousSlide, { autoAlpha: 0, scale: 1.08, duration: 0.55 }, index - 0.28)
          .to(previousDot, { backgroundColor: 'rgba(16,24,38,0.18)', width: 8, duration: 0.2 }, index - 0.28)
          .fromTo(
            panel,
            { autoAlpha: 0, y: 44 },
            { autoAlpha: 1, y: 0, duration: 0.5 },
            index - 0.02,
          )
          .fromTo(
            slide,
            { autoAlpha: 0, scale: 1.1 },
            { autoAlpha: 1, scale: 1, duration: 0.65 },
            index - 0.02,
          )
          .to(dot, { backgroundColor: '#0f766e', width: 26, duration: 0.2 }, index - 0.02);

        tl.fromTo(
          slide.querySelector('img'),
          { yPercent: -4 },
          { yPercent: 4, duration: 1.4 },
          index - 0.28,
        );
      });

      gsap.fromTo(
        '.pub-journey-progress',
        { scaleY: 0 },
        {
          scaleY: 1,
          transformOrigin: 'top center',
          ease: 'none',
          scrollTrigger: {
            trigger: section,
            start: 'top top',
            end: '+=260%',
            scrub: 1,
          },
        },
      );
    });

    return () => mm.revert();
  }, []);

  return (
    <section ref={sectionRef} className="pub-journey">
      <div className="pub-journey-inner">
        <div className="pub-journey-grid-bg" />
        <div className="pub-container pub-journey-grid">
          <div className="pub-journey-media">
            {PANELS.map((panel, index) => (
              <div key={panel.kicker} className={`pub-journey-slide pub-journey-slide-${index}`}>
                <img src={panel.image} alt={panel.title} loading="lazy" />
              </div>
            ))}
            <div className="pub-journey-media-card">
              <span className="pub-chip-icon">
                <PubIcon name="steering" size={16} />
              </span>
              <div>
                <strong>One partner</strong>
                <small>Airport · city · outstation</small>
              </div>
            </div>
          </div>

          <div className="pub-journey-copy">
            <p className="pub-eyebrow">The whole journey</p>
            <div className="pub-journey-panels">
              {PANELS.map((panel, index) => (
                <article key={panel.kicker} className="pub-journey-panel">
                  <p className="pub-journey-kicker">
                    0{index + 1} · {panel.kicker}
                  </p>
                  <h2 className="pub-h2">{panel.title}</h2>
                  <p className="pub-body mt-5">{panel.body}</p>
                  <Link to={panel.to} className="pub-btn pub-btn-ghost pub-btn-sm mt-6">
                    {panel.cta}
                    <PubIcon name="arrow" size={15} />
                  </Link>
                </article>
              ))}
            </div>

            <div className="pub-journey-dots" aria-hidden="true">
              {PANELS.map((panel, index) => (
                <span key={panel.kicker} className="pub-journey-dot" data-index={index} />
              ))}
            </div>
            <span className="pub-journey-progress" />
          </div>
        </div>
      </div>

      <div className="pub-journey-mobile">
        <div className="pub-container">
          <p className="pub-eyebrow">The whole journey</p>
          <h2 className="pub-h2">
            One partner.
            <br />
            <span className="pub-teal">Every kind of trip.</span>
          </h2>
          {PANELS.map((panel, index) => (
            <article key={panel.kicker} className="pub-journey-mobile-card">
              <img src={panel.image} alt={panel.title} loading="lazy" />
              <div>
                <p className="pub-journey-kicker">
                  0{index + 1} · {panel.kicker}
                </p>
                <h3 className="pub-h3 mt-2 text-xl">{panel.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{panel.body}</p>
                <Link to={panel.to} className="pub-blog-link">
                  {panel.cta}
                  <PubIcon name="arrow" size={15} />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
