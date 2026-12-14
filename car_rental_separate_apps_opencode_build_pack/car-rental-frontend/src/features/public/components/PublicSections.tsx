import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Counter,
  PubIcon,
  Reveal,
  SectionHeading,
  Stagger,
  StaggerItem,
  TiltCard,
} from './primitives';
import { LeadForm } from './LeadForm';

/* ------------------------------------------------------------------ */
/* Shared marketing sections                                           */
/* ------------------------------------------------------------------ */

export function StatsBand({
  stats,
}: {
  stats: Array<{ value: number; suffix?: string; decimals?: number; label: string }>;
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container">
        <Reveal>
          <div className="pub-stats">
            {stats.map((stat) => (
              <div key={stat.label} className="pub-stat">
                <p className="pub-stat-value">
                  <Counter to={stat.value} suffix={stat.suffix ?? ''} decimals={stat.decimals ?? 0} />
                </p>
                <p className="pub-stat-label">{stat.label}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function TrustStrip({ items }: { items: string[] }) {
  return (
    <div className="pub-marquee" aria-hidden="true">
      <div className="pub-marquee-track">
        {[...items, ...items].map((item, index) => (
          <span key={`${item}-${index}`} className="pub-marquee-item">
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ImageTextSection({
  eyebrow,
  title,
  body,
  points,
  image,
  imageAlt,
  reverse = false,
  ctaTo,
  ctaLabel,
  badge,
}: {
  eyebrow: string;
  title: ReactNode;
  body: string;
  points?: string[];
  image: string;
  imageAlt: string;
  reverse?: boolean;
  ctaTo?: string;
  ctaLabel?: string;
  badge?: string;
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container grid gap-12 lg:grid-cols-2 lg:items-center">
        <Reveal className={reverse ? 'lg:order-2' : ''}>
          <div className="pub-image-card" data-gsap="clip">
            <img src={image} alt={imageAlt} loading="lazy" />
            {badge && <span className="pub-image-badge">{badge}</span>}
          </div>
        </Reveal>
        <div className={reverse ? 'lg:order-1' : ''} data-gsap="reveal">
          <SectionHeading eyebrow={eyebrow} title={title} body={body} />
          {points && points.length > 0 && (
            <div className="mt-7 grid gap-2 sm:grid-cols-2">
              {points.map((point) => (
                <p key={point} className="pub-check text-sm">
                  <PubIcon name="check" size={15} />
                  {point}
                </p>
              ))}
            </div>
          )}
          {ctaTo && ctaLabel && (
            <Link to={ctaTo} className="pub-btn pub-btn-ghost mt-7">
              {ctaLabel}
              <PubIcon name="arrow" size={16} />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

export function OutcomeGrid({
  eyebrow,
  title,
  body,
  items,
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  items: Array<{ image: string; alt: string; title: string; body: string; to: string; cta: string }>;
}) {
  return (
    <section className="pub-section">
      <div className="pub-container">
        <SectionHeading eyebrow={eyebrow} title={title} body={body} />
        <Stagger className="mt-12 grid gap-5 md:grid-cols-3">
          {items.map((item) => (
            <StaggerItem key={item.title}>
              <article className="pub-outcome-card">
                <div className="pub-outcome-media">
                  <img src={item.image} alt={item.alt} loading="lazy" data-gsap="parallax" />
                </div>
                <div className="pub-outcome-body">
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                  {item.to.startsWith('http') || item.to.startsWith('tel:') || item.to.startsWith('mailto:') ? (
                    <a href={item.to} className="pub-blog-link">
                      {item.cta}
                      <PubIcon name="arrow" size={15} />
                    </a>
                  ) : (
                    <Link to={item.to} className="pub-blog-link">
                      {item.cta}
                      <PubIcon name="arrow" size={15} />
                    </Link>
                  )}
                </div>
              </article>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

export function JourneySteps({
  eyebrow,
  title,
  body,
  steps,
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  steps: Array<{ step: string; title: string; body: string; icon?: string }>;
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container">
        <SectionHeading eyebrow={eyebrow} title={title} body={body} />
        <Stagger className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {steps.map((step) => (
            <StaggerItem key={step.step}>
              <div className="pub-card h-full">
                <div className="flex items-center justify-between">
                  <p className="font-mono text-xs font-bold tracking-[0.16em] text-[var(--pub-teal)]">
                    {step.step}
                  </p>
                  {step.icon && (
                    <span className="pub-icon-tile" style={{ width: 36, height: 36, borderRadius: 10 }}>
                      <PubIcon name={step.icon} size={17} />
                    </span>
                  )}
                </div>
                <h3 className="pub-h3 mt-4">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{step.body}</p>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

export function ValueGrid({
  eyebrow,
  title,
  body,
  values,
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  values: Array<{ icon: string; title: string; body: string }>;
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container">
        <SectionHeading eyebrow={eyebrow} title={title} body={body} />
        <Stagger className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {values.map((value) => (
            <StaggerItem key={value.title}>
              <TiltCard className="h-full" intensity={4}>
                <div className="pub-card pub-card-glow h-full">
                  <span className="pub-icon-tile">
                    <PubIcon name={value.icon} size={21} />
                  </span>
                  <h3 className="pub-h3 mt-5 text-lg">{value.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{value.body}</p>
                </div>
              </TiltCard>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

export function ComparisonTable({
  eyebrow,
  title,
  body,
  columns,
  rows,
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  columns: string[];
  rows: string[][];
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:items-start">
        <div className="lg:sticky lg:top-28">
          <SectionHeading eyebrow={eyebrow} title={title} body={body} />
        </div>
        <Reveal>
          <div className="pub-table-wrap">
            <table className="pub-table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row[0]}-${index}`}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className={cellIndex === 0 ? 'font-semibold' : 'text-[var(--pub-ink-soft)]'}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function CoverageSection({
  eyebrow = 'Where we operate',
  title,
  body,
}: {
  eyebrow?: string;
  title: ReactNode;
  body?: string;
}) {
  const cities = [
    {
      name: 'Hyderabad',
      note: 'Hitec City, Gachibowli, Banjara Hills, Jubilee Hills and the airport corridor.',
      image:
        'https://images.unsplash.com/photo-1570168007204-dfb528c6958f?auto=format&fit=crop&w=900&q=80',
    },
    {
      name: 'Bengaluru',
      note: 'Airport transfers, Whitefield, Koramangala, Indiranagar and outstation departures.',
      image:
        'https://images.unsplash.com/photo-1596176530529-78163a4f7af2?auto=format&fit=crop&w=900&q=80',
    },
    {
      name: 'Mumbai',
      note: 'BKC, Lower Parel, Andheri, Powai and Mumbai airport pickups.',
      image:
        'https://images.unsplash.com/photo-1570168007204-dfb528c6958f?auto=format&fit=crop&w=900&q=80',
    },
  ];

  return (
    <section className="pub-section">
      <div className="pub-container">
        <SectionHeading
          eyebrow={eyebrow}
          title={title}
          body={body ?? 'Doorstep delivery within city limits. Outstation and multi-city trips arranged on request.'}
        />
        <Stagger className="mt-12 grid gap-5 md:grid-cols-3">
          {cities.map((city) => (
            <StaggerItem key={city.name}>
              <div className="pub-city-card">
                <img src={city.image} alt={`${city.name} city`} loading="lazy" data-gsap="parallax" />
                <div>
                  <h3>{city.name}</h3>
                  <p>{city.note}</p>
                </div>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

export function PhotoGallery({
  eyebrow,
  title,
  body,
  images,
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  images: Array<{ src: string; alt: string; caption?: string }>;
}) {
  return (
    <section className="pub-section-tight">
      <div className="pub-container">
        <SectionHeading eyebrow={eyebrow} title={title} body={body} />
        <div className="pub-gallery mt-10">
          {images.map((image, index) => (
            <Reveal key={image.src} delay={index * 0.06} className={index === 0 ? 'pub-gallery-wide' : ''}>
              <figure>
                <img src={image.src} alt={image.alt} loading="lazy" data-gsap="parallax" />
                {image.caption && <figcaption>{image.caption}</figcaption>}
              </figure>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FaqSection({
  eyebrow,
  title,
  body,
  faqs,
  ctaTo = '/faq',
  ctaLabel = 'Read all FAQs',
}: {
  eyebrow: string;
  title: ReactNode;
  body?: string;
  faqs: Array<{ q: string; a: string }>;
  ctaTo?: string;
  ctaLabel?: string;
}) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="pub-section-tight">
      <div className="pub-container grid gap-12 lg:grid-cols-[0.75fr_1.25fr] lg:items-start">
        <div className="lg:sticky lg:top-28">
          <SectionHeading eyebrow={eyebrow} title={title} body={body} />
          <Link to={ctaTo} className="pub-btn pub-btn-ghost mt-7">
            {ctaLabel}
            <PubIcon name="arrow" size={16} />
          </Link>
        </div>
        <div className="pub-faq-list">
          {faqs.map((faq, index) => {
            const isOpen = open === index;
            return (
              <div key={faq.q} className="pub-faq-item">
                <button
                  type="button"
                  className={`pub-faq-trigger ${isOpen ? 'pub-faq-open' : ''}`}
                  onClick={() => setOpen(isOpen ? null : index)}
                  aria-expanded={isOpen}
                >
                  {faq.q}
                  <PubIcon name="plus" size={18} />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      className="pub-faq-answer"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                    >
                      <p className="pb-6 pr-8">{faq.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function LeadCtaSection({
  eyebrow = 'Ready when you are',
  title,
  body,
  points,
  source,
  defaultTripType,
  defaultVehicle,
  defaultVehicleCategory,
  defaultPickup,
  formTitle = 'Get a fixed quote',
  formSubtitle = 'One short form. A real advisor replies.',
  secondaryTo,
  secondaryLabel,
  form,
}: {
  eyebrow?: string;
  title: ReactNode;
  body: string;
  points?: string[];
  source: string;
  defaultTripType?: string;
  defaultVehicle?: string;
  defaultVehicleCategory?: string;
  defaultPickup?: string;
  formTitle?: string;
  formSubtitle?: string;
  secondaryTo?: string;
  secondaryLabel?: string;
  form?: boolean;
}) {
  return (
    <section className="pub-section-tight" id="enquire">
      <div className="pub-container">
        <div className="pub-cta">
          <div className="pub-cta-grid" />
          <div className="relative z-10 grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div className="pub-cta-copy">
              <p className="pub-eyebrow pub-eyebrow-light">{eyebrow}</p>
              <h2 className="pub-h2">{title}</h2>
              <p className="pub-body mt-5">{body}</p>
              {points && points.length > 0 && (
                <div className="mt-7 space-y-3">
                  {points.map((point) => (
                    <p key={point} className="pub-check">
                      <PubIcon name="check" size={16} />
                      {point}
                    </p>
                  ))}
                </div>
              )}
              <div className="mt-7 flex flex-wrap items-center gap-5 text-sm text-[var(--pub-ink-soft)]">
                <a href="tel:+919000012345" className="flex items-center gap-2 font-bold text-[var(--pub-ink)]">
                  <PubIcon name="phone" size={17} className="text-[var(--pub-teal)]" />
                  +91 90000 12345
                </a>
                <a href="mailto:hello@wheelhouse.example" className="flex items-center gap-2">
                  <PubIcon name="mail" size={17} className="text-[var(--pub-teal)]" />
                  hello@wheelhouse.example
                </a>
              </div>
              {secondaryTo && secondaryLabel && (
                <Link to={secondaryTo} className="pub-btn pub-btn-ghost mt-6">
                  {secondaryLabel}
                  <PubIcon name="arrow" size={16} />
                </Link>
              )}
            </div>
            {form !== false && (
              <LeadForm
                title={formTitle}
                subtitle={formSubtitle}
                source={source}
                defaultTripType={defaultTripType}
                defaultVehicle={defaultVehicle}
                defaultVehicleCategory={defaultVehicleCategory}
                defaultPickup={defaultPickup}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
