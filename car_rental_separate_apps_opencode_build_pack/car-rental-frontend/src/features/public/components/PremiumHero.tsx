import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PubIcon, TiltCard } from './primitives';

export interface PremiumHeroStat {
  value: string;
  label: string;
}

export interface PremiumHeroLink {
  label: string;
  to: string;
}

export function PremiumHero({
  eyebrow,
  title,
  accent,
  description,
  breadcrumbs,
  image,
  imageAlt,
  visual,
  badge,
  stats = [],
  primary,
  secondary,
  marquee = [],
  tone = 'teal',
  meta,
  floatOne,
  floatTwo,
}: {
  eyebrow: string;
  title: string;
  accent?: string;
  description: string;
  breadcrumbs: Array<{ label: string; to?: string }>;
  image?: string;
  imageAlt?: string;
  visual?: ReactNode;
  badge?: string;
  stats?: PremiumHeroStat[];
  primary?: PremiumHeroLink;
  secondary?: PremiumHeroLink;
  marquee?: string[];
  tone?: 'teal' | 'gold' | 'blue';
  meta?: string;
  floatOne?: { title: string; sub: string; icon: string };
  floatTwo?: { title: string; sub: string; icon: string };
}) {
  const sectionRef = useRef<HTMLElement>(null);

  const onMouseMove = (event: React.MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    sectionRef.current?.style.setProperty('--hero-x', `${x}%`);
    sectionRef.current?.style.setProperty('--hero-y', `${y}%`);
  };

  return (
    <section
      ref={sectionRef}
      className={`pub-premium-hero pub-premium-hero-${tone}`}
      onMouseMove={onMouseMove}
    >
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-premium-orb-a" aria-hidden="true" />
      <div className="pub-orb pub-orb-gold pub-premium-orb-b" aria-hidden="true" />
      <div className="pub-noise" aria-hidden="true" />
      <div className="pub-premium-hero-spot" aria-hidden="true" />

      <div className="pub-container relative z-10">
        <nav className="pub-crumbs" aria-label="Breadcrumb">
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="contents">
              {index > 0 && <span aria-hidden="true">/</span>}
              {crumb.to ? <Link to={crumb.to}>{crumb.label}</Link> : <span className="text-[var(--pub-ink)]">{crumb.label}</span>}
            </span>
          ))}
        </nav>

        <div className="pub-premium-hero-grid">
          <div className="pub-premium-hero-copy" data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {eyebrow}
              </span>
              {meta && <span className="pub-premium-hero-meta">{meta}</span>}
            </div>

            <h1 className="pub-h1 pub-premium-hero-title">
              {title}
              {accent && (
                <>
                  <br />
                  <span className="pub-gradient-text">{accent}</span>
                </>
              )}
            </h1>

            <p className="pub-body mt-6 max-w-xl">{description}</p>

            {(primary || secondary) && (
              <div className="pub-hero-actions">
                {primary && <HeroAction action={primary} primary />}
                {secondary && <HeroAction action={secondary} />}
              </div>
            )}

            {stats.length > 0 && (
              <div className="pub-premium-hero-stats" data-gsap="stagger">
                {stats.map((stat) => (
                  <div key={stat.label} className="pub-premium-hero-stat">
                    <strong>{stat.value}</strong>
                    <span>{stat.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pub-premium-hero-visual">
            <div className="pub-premium-hero-visual-glow" aria-hidden="true" />
            {visual ? (
              <div className="pub-premium-hero-custom-visual">{visual}</div>
            ) : image ? (
              <TiltCard className="h-full" intensity={5}>
                <div className="pub-premium-hero-image" data-gsap="parallax-strong">
                  <img src={image} alt={imageAlt ?? ''} loading="eager" />
                  {badge && <span className="pub-premium-hero-image-badge">{badge}</span>}
                  <div className="pub-premium-hero-image-shine" aria-hidden="true" />
                </div>
              </TiltCard>
            ) : null}

            <div className="pub-premium-hero-float pub-premium-hero-float-one" data-gsap="parallax">
              <span className="pub-chip-icon">
                <PubIcon name={floatOne?.icon ?? 'shield'} size={16} />
              </span>
              <div>
                <strong>{floatOne?.title ?? 'Prepared, not just cleaned'}</strong>
                <small>{floatOne?.sub ?? '42-point handover checklist'}</small>
              </div>
            </div>

            <div className="pub-premium-hero-float pub-premium-hero-float-two" data-gsap="parallax">
              <span className="pub-chip-icon pub-chip-icon-gold">
                <PubIcon name={floatTwo?.icon ?? 'clock'} size={16} />
              </span>
              <div>
                <strong>{floatTwo?.title ?? '15-minute quote'}</strong>
                <small>{floatTwo?.sub ?? 'A real advisor, 24/7'}</small>
              </div>
            </div>
          </div>
        </div>
      </div>

      {marquee.length > 0 && (
        <div className="pub-premium-marquee" aria-hidden="true">
          <div className="pub-premium-marquee-track">
            {[...marquee, ...marquee].map((item, index) => (
              <span key={`${item}-${index}`} className="pub-premium-marquee-item">
                <PubIcon name="spark" size={12} />
                {item}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function HeroAction({ action, primary = false }: { action: PremiumHeroLink; primary?: boolean }) {
  const className = `pub-btn ${primary ? 'pub-btn-primary' : 'pub-btn-ghost'}`;
  const content = (
    <>
      {action.label}
      <PubIcon name="arrow" size={16} />
    </>
  );
  if (action.to.startsWith('http') || action.to.startsWith('tel:') || action.to.startsWith('mailto:')) {
    return (
      <a href={action.to} className={className}>
        {content}
      </a>
    );
  }
  return (
    <Link to={action.to} className={className}>
      {content}
    </Link>
  );
}
