import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { BlogPost, PricingPlan } from '@/features/content/types';
import type { LegalDoc } from '../legal';
import type { PublicVehicle } from '../data';
import { FAQS, SERVICES } from '../data';
import { PubIcon, TiltCard } from './primitives';

/* ------------------------------------------------------------------ */
/* Shared hero chrome                                                   */
/* ------------------------------------------------------------------ */

function Crumbs({ items }: { items: Array<{ label: string; to?: string }> }) {
  return (
    <nav className="pub-crumbs" aria-label="Breadcrumb">
      {items.map((item, index) => (
        <span key={`${item.label}-${index}`} className="contents">
          {index > 0 && <span aria-hidden="true">/</span>}
          {item.to ? <Link to={item.to}>{item.label}</Link> : <span className="text-[var(--pub-ink)]">{item.label}</span>}
        </span>
      ))}
    </nav>
  );
}

function HeroMarquee({ items }: { items: string[] }) {
  return (
    <div className="pub-premium-marquee" aria-hidden="true">
      <div className="pub-premium-marquee-track">
        {[...items, ...items].map((item, index) => (
          <span key={`${item}-${index}`} className="pub-premium-marquee-item">
            <PubIcon name="spark" size={12} />
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

function HeroActions({
  primary,
  secondary,
}: {
  primary: { label: string; to: string };
  secondary: { label: string; to: string };
}) {
  return (
    <div className="pub-hero-actions">
      <Link to={primary.to} className="pub-btn pub-btn-primary">
        {primary.label}
        <PubIcon name="arrow" size={16} />
      </Link>
      <Link to={secondary.to} className="pub-btn pub-btn-ghost">
        {secondary.label}
      </Link>
    </div>
  );
}

const SERVICE_IMAGES = [
  'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=85',
  'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1000&q=85',
  'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=85',
  'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1000&q=85',
  'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=1000&q=85',
  'https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=1000&q=85',
];

/* ------------------------------------------------------------------ */
/* 1. Services — constellation                                         */
/* ------------------------------------------------------------------ */

export function ServiceOrbitHero() {
  const [active, setActive] = useState(0);
  const service = SERVICES[active];

  return (
    <section className="pub-orbit-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-orbit-orb-a" aria-hidden="true" />
      <div className="pub-orb pub-orb-gold pub-orbit-orb-b" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Services' }]} />
        <div className="pub-orbit-head" data-gsap="reveal">
          <div className="pub-premium-hero-badge">
            <span>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              Services
            </span>
            <span className="pub-premium-hero-meta">Six ways to move</span>
          </div>
          <h1 className="pub-h1 pub-orbit-title">
            One partner.
            <br />
            <span className="pub-gradient-text">Every kind of journey.</span>
          </h1>
          <p className="pub-body mt-5 max-w-2xl">
            Self-drive, chauffeur, corporate mobility, subscriptions, airport transfers and events. Choose a service
            orbit and see how we shape it.
          </p>
        </div>

        <div className="pub-orbit-stage">
          <div className="pub-orbit-ring" aria-hidden="true" />
          <div className="pub-orbit-ring pub-orbit-ring-inner" aria-hidden="true" />
          <div className="pub-orbit-nodes">
            {SERVICES.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={`pub-orbit-node ${index === active ? 'active' : ''}`}
                style={{ ['--angle' as any]: `${index * 60}deg`, ['--accent' as any]: item.accent }}
                onClick={() => setActive(index)}
              >
                <span>
                  <PubIcon name={item.icon} size={15} />
                  {item.title.split(' ')[0]}
                </span>
              </button>
            ))}
          </div>

          <div className="pub-orbit-core">
            <TiltCard intensity={4}>
              <div className="pub-orbit-image" data-gsap="parallax">
                <img src={SERVICE_IMAGES[active]} alt={service.title} />
                <span className="pub-orbit-image-glow" style={{ background: `${service.accent}33` }} />
              </div>
            </TiltCard>
            <div className="pub-orbit-detail">
              <p className="pub-eyebrow">{service.tagline}</p>
              <h2 className="pub-h3 text-2xl">{service.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{service.description}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {service.points.slice(0, 3).map((point) => (
                  <span key={point} className="pub-tag">
                    {point}
                  </span>
                ))}
              </div>
              <Link
                to={`/contact?service=${encodeURIComponent(service.title)}`}
                className="pub-btn pub-btn-ghost pub-btn-sm mt-5"
              >
                Enquire about {service.title.split(' ')[0]}
                <PubIcon name="arrow" size={15} />
              </Link>
            </div>
          </div>
        </div>

        <div className="pub-orbit-actions">
          <HeroActions
            primary={{ label: 'Get a recommendation', to: '/contact?service=Self-Drive%20Rentals' }}
            secondary={{ label: 'Explore the fleet', to: '/fleet' }}
          />
        </div>
      </div>
      <HeroMarquee items={['Self-drive', 'Chauffeur', 'Corporate', 'Subscriptions', 'Airport', 'Weddings']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Fleet — showroom                                                 */
/* ------------------------------------------------------------------ */

export function ShowroomHero({ vehicles }: { vehicles: PublicVehicle[] }) {
  const featured = vehicles.slice(0, 4);
  const [active, setActive] = useState(0);
  const vehicle = featured[active] ?? vehicles[0];

  return (
    <section className="pub-showroom-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-gold pub-showroom-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Fleet' }]} />
        <div className="pub-showroom-head" data-gsap="reveal">
          <div>
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                The showroom
              </span>
              <span className="pub-premium-hero-meta">20 cars · 8 model lines</span>
            </div>
            <h1 className="pub-h1 pub-showroom-title">
              Pick your
              <br />
              <span className="pub-gradient-text">machine.</span>
            </h1>
          </div>
          <p className="pub-body max-w-sm">
            Walk around the current fleet. Select a car to see its price, space and character before you request a
            quote.
          </p>
        </div>

        <div className="pub-showroom-stage">
          <div className="pub-showroom-list" role="tablist" aria-label="Featured fleet">
            {featured.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active === index}
                className={active === index ? 'active' : ''}
                onClick={() => setActive(index)}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <strong>{item.name}</strong>
                  <small>{item.category}</small>
                </div>
                <PubIcon name="arrow" size={15} />
              </button>
            ))}
          </div>

          <div className="pub-showroom-visual">
            <div className="pub-showroom-ring" aria-hidden="true" />
            <div className="pub-showroom-ring pub-showroom-ring-inner" aria-hidden="true" />
            <TiltCard intensity={5}>
              <div className="pub-showroom-car" data-gsap="parallax-strong">
                <img src={vehicle.image} alt={vehicle.name} />
                {vehicle.badge && <span className="pub-fleet-badge">{vehicle.badge}</span>}
              </div>
            </TiltCard>
            <div className="pub-showroom-price">
              <span>From</span>
              <strong>₹{vehicle.pricePerDay.toLocaleString('en-IN')}</strong>
              <small>/ day</small>
            </div>
          </div>

          <div className="pub-showroom-spec">
            <p className="pub-plan-eyebrow">{vehicle.category}</p>
            <h2 className="pub-h3 text-2xl">{vehicle.name}</h2>
            <div className="mt-3 space-y-2">
              <span className="pub-spec">
                <PubIcon name="users" size={14} /> {vehicle.seats} seats
              </span>
              <span className="pub-spec">
                <PubIcon name="gear" size={14} /> {vehicle.transmission}
              </span>
              <span className="pub-spec">
                <PubIcon name="fuel" size={14} /> {vehicle.fuel}
              </span>
            </div>
            <ul className="mt-4 space-y-1.5">
              {vehicle.highlights.slice(0, 3).map((item) => (
                <li key={item} className="pub-check text-xs">
                  <PubIcon name="check" size={13} />
                  {item}
                </li>
              ))}
            </ul>
            <Link to={`/fleet/${vehicle.id}`} className="pub-btn pub-btn-primary pub-btn-sm mt-5 w-full">
              View & request
              <PubIcon name="arrow" size={15} />
            </Link>
          </div>
        </div>
      </div>
      <HeroMarquee items={['Mercedes-Benz', 'BMW', 'Audi', 'Range Rover', 'Toyota', 'Hyundai', 'Honda', 'Kia']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Pricing — rate builder                                           */
/* ------------------------------------------------------------------ */

const ADD_ONS = [
  { id: 'driver', label: 'Additional driver', price: 499 },
  { id: 'insurance', label: 'Zero-excess cover', price: 799 },
  { id: 'child', label: 'Child seat', price: 299 },
];

export function RateBuilderHero({ plans }: { plans: PricingPlan[] }) {
  const dayPlans = plans.filter((plan) => !/month/i.test(plan.period));
  const available = dayPlans.length > 0 ? dayPlans : plans;
  const [planId, setPlanId] = useState(available[0]?._id ?? '');
  const [days, setDays] = useState(3);
  const [selectedAddOns, setSelectedAddOns] = useState<string[]>(['insurance']);

  const plan = available.find((item) => item._id === planId) ?? available[0];
  const base = plan ? plan.price * days : 0;
  const addOnTotal = selectedAddOns.reduce(
    (sum, id) => sum + (ADD_ONS.find((item) => item.id === id)?.price ?? 0) * days,
    0,
  );
  const total = base + addOnTotal;

  return (
    <section className="pub-rate-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-rate-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Pricing' }]} />
        <div className="pub-rate-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                Pricing
              </span>
              <span className="pub-premium-hero-meta">Live rate builder</span>
            </div>
            <h1 className="pub-h1 pub-rate-title">
              Clear rates.
              <br />
              <span className="pub-gradient-text">No fine print.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              Build a starting estimate in the hero. Choose the car, the days and the add-ons. The final quote is
              itemised and fixed before you pay.
            </p>
            <div className="pub-rate-proof">
              {[
                ['0', 'Hidden fees'],
                ['48h', 'Quote validity'],
                ['24/7', 'Support'],
              ].map(([value, label]) => (
                <div key={label}>
                  <strong>{value}</strong>
                  <span>{label}</span>
                </div>
              ))}
            </div>
            <HeroActions
              primary={{ label: 'See all plans', to: '#plans' }}
              secondary={{ label: 'Talk to sales', to: '/contact' }}
            />
          </div>

          <div className="pub-rate-card" data-gsap="scale">
            <div className="pub-rate-card-head">
              <div>
                <p className="pub-plan-eyebrow">Your estimate</p>
                <p className="pub-rate-total">₹{total.toLocaleString('en-IN')}</p>
                <p className="text-xs text-[var(--pub-ink-mute)]">{days} day{days === 1 ? '' : 's'} · indicative</p>
              </div>
              <span className="pub-chip-icon">
                <PubIcon name="gauge" size={17} />
              </span>
            </div>

            <div className="pub-rate-section">
              <p className="pub-label">Car class</p>
              <div className="pub-rate-tabs">
                {available.slice(0, 3).map((item) => (
                  <button
                    key={item._id}
                    type="button"
                    className={plan?._id === item._id ? 'active' : ''}
                    onClick={() => setPlanId(item._id)}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="pub-rate-section">
              <div className="flex items-center justify-between">
                <p className="pub-label">Days</p>
                <strong className="text-sm">{days}</strong>
              </div>
              <input
                type="range"
                min={1}
                max={14}
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
                aria-label="Rental days"
                // h-8 keeps the native thumb's touch target safely above the
                // WCAG 2.5.8 floor (h-6 measured 22.85px after sub-pixel scaling).
                className="h-8 w-full"
              />
            </div>

            <div className="pub-rate-section">
              <p className="pub-label">Add-ons</p>
              <div className="pub-rate-addons">
                {ADD_ONS.map((item) => (
                  <label key={item.id}>
                    <input
                      type="checkbox"
                      checked={selectedAddOns.includes(item.id)}
                      onChange={(event) =>
                        setSelectedAddOns((prev) =>
                          event.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                        )
                      }
                    />
                    <span>{item.label}</span>
                    <small>₹{item.price}/day</small>
                  </label>
                ))}
              </div>
            </div>

            <Link
              to={`/contact?service=${encodeURIComponent(plan?.name ?? 'Self-Drive Rentals')}`}
              className="pub-btn pub-btn-primary mt-5 w-full"
            >
              Request this estimate
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>
        </div>
      </div>
      <HeroMarquee items={['Fixed quotes', 'GST invoice', 'Refundable deposit', 'No hidden charges', 'Free cancellation', 'Corporate billing']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 4. About — timeline                                                 */
/* ------------------------------------------------------------------ */

const MILESTONES = [
  {
    year: '2019',
    title: 'Six cars, one city',
    body: 'Started in Hyderabad with six sedans and a promise: handover in under ten minutes.',
    image: 'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=85',
  },
  {
    year: '2021',
    title: 'Chauffeur division',
    body: 'Added verified chauffeurs and corporate accounts after demand from existing customers.',
    image: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1000&q=85',
  },
  {
    year: '2023',
    title: 'Bengaluru & Mumbai',
    body: 'Expanded to two more cities with the same operating standard and central support desk.',
    image: 'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=85',
  },
  {
    year: '2025',
    title: 'Subscriptions launch',
    body: 'All-inclusive monthly plans with free model swaps and doorstep servicing.',
    image: 'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1000&q=85',
  },
];

export function TimelineHero() {
  const [active, setActive] = useState(MILESTONES.length - 1);
  const milestone = MILESTONES[active];

  return (
    <section className="pub-timeline-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-timeline-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'About' }]} />
        <div className="pub-timeline-hero-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                About us
              </span>
              <span className="pub-premium-hero-meta">Since 2019</span>
            </div>
            <h1 className="pub-h1 pub-timeline-title">
              Built by people who
              <br />
              <span className="pub-gradient-text">hate rental friction.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              A short history of the decisions that shaped how we operate: one city, six cars and a refusal to accept
              the usual rental experience.
            </p>
            <HeroActions
              primary={{ label: 'Meet the fleet', to: '/fleet' }}
              secondary={{ label: 'Talk to the team', to: '/contact' }}
            />
          </div>

          <div className="pub-timeline-story">
            <div className="pub-timeline-years" role="tablist" aria-label="Company milestones">
              {MILESTONES.map((item, index) => (
                <button
                  key={item.year}
                  type="button"
                  role="tab"
                  aria-selected={active === index}
                  className={active === index ? 'active' : ''}
                  onClick={() => setActive(index)}
                >
                  <span>{item.year}</span>
                  <i />
                </button>
              ))}
            </div>
            <div className="pub-timeline-frame" data-gsap="parallax">
              <img src={milestone.image} alt={milestone.title} />
              <div className="pub-timeline-frame-copy">
                <p className="pub-plan-eyebrow">{milestone.year}</p>
                <h2 className="pub-h3 text-xl">{milestone.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">{milestone.body}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <HeroMarquee items={['Fixed written quotes', '42-point inspection', 'Verified chauffeurs', '24/7 support', 'Digital handover', 'Three cities']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 5. Contact — concierge                                              */
/* ------------------------------------------------------------------ */

const CONCIERGE = [
  { id: 'call', label: 'Call', icon: 'phone', value: '+91 90000 12345', note: 'Immediate during desk hours' },
  { id: 'email', label: 'Email', icon: 'mail', value: 'hello@wheelhouse.example', note: 'Within one business hour' },
  { id: 'form', label: 'Enquiry form', icon: 'spark', value: 'Tell us the journey', note: 'About 15 minutes in business hours' },
];

export function ConciergeHero() {
  const [active, setActive] = useState('call');
  const channel = CONCIERGE.find((item) => item.id === active) ?? CONCIERGE[0];

  return (
    <section className="pub-concierge-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-gold pub-concierge-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Contact' }]} />
        <div className="pub-concierge-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                Contact
              </span>
              <span className="pub-premium-hero-meta">A real human replies</span>
            </div>
            <h1 className="pub-h1 pub-concierge-title">
              Let’s plan the
              <br />
              <span className="pub-gradient-text">next journey.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              Tell us the dates and the route. A mobility advisor will call you with a fixed quote, usually within 15
              minutes during business hours.
            </p>
            <HeroActions
              primary={{ label: 'Start an enquiry', to: '#contact-form' }}
              secondary={{ label: 'Read the FAQ', to: '/faq' }}
            />
            <div className="pub-concierge-proof">
              <span>
                <PubIcon name="clock" size={14} /> 15-minute response
              </span>
              <span>
                <PubIcon name="phone" size={14} /> 24/7 desk
              </span>
              <span>
                <PubIcon name="pin" size={14} /> 3 cities
              </span>
            </div>
          </div>

          <div className="pub-concierge-card" data-gsap="scale">
            <div className="pub-concierge-head">
              <div className="flex items-center gap-2">
                <span className="pub-concierge-online" />
                <div>
                  <strong>Booking desk</strong>
                  <small>Online now</small>
                </div>
              </div>
              <span className="pub-tag">24/7</span>
            </div>

            <div className="pub-concierge-tabs">
              {CONCIERGE.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={active === item.id ? 'active' : ''}
                  onClick={() => setActive(item.id)}
                >
                  <PubIcon name={item.icon} size={14} />
                  {item.label}
                </button>
              ))}
            </div>

            <div className="pub-concierge-channel">
              <span className="pub-icon-tile" style={{ width: 42, height: 42, borderRadius: 12 }}>
                <PubIcon name={channel.icon} size={19} />
              </span>
              <div>
                <p className="pub-plan-eyebrow">{channel.label}</p>
                <p className="text-base font-extrabold">{channel.value}</p>
                <p className="mt-1 text-xs text-[var(--pub-ink-soft)]">{channel.note}</p>
              </div>
            </div>

            <div className="pub-concierge-message">
              <span>“I need an SUV for a family trip next weekend.”</span>
              <small>Typical enquiry · reply in minutes</small>
            </div>

            <Link to="/contact" className="pub-btn pub-btn-primary mt-4 w-full">
              Start the conversation
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>
        </div>
      </div>
      <HeroMarquee items={['A real human replies', '15-minute response', '24/7 support', 'Fixed quote', 'No obligation', 'Three cities']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 6. FAQ — answer atlas                                               */
/* ------------------------------------------------------------------ */

export function AnswerAtlasHero() {
  const [active, setActive] = useState(0);
  const faq = FAQS[active % FAQS.length];

  return (
    <section className="pub-atlas-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-atlas-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'FAQ' }]} />
        <div className="pub-atlas-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                Questions
              </span>
              <span className="pub-premium-hero-meta">Plain answers</span>
            </div>
            <h1 className="pub-h1 pub-atlas-title">
              The things people
              <br />
              <span className="pub-gradient-text">actually ask.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              Documents, deposits, fuel, permits and cancellations — answered plainly. Pick a question from the atlas
              or ask the desk directly.
            </p>
            <HeroActions
              primary={{ label: 'Read all FAQs', to: '#faq-list' }}
              secondary={{ label: 'Ask the desk', to: '/contact' }}
            />
          </div>

          <div className="pub-atlas-stage" data-gsap="parallax">
            <div className="pub-atlas-cloud" aria-hidden="true">
              {FAQS.slice(0, 6).map((item, index) => (
                <button
                  key={item.q}
                  type="button"
                  className={`pub-atlas-node n${index} ${active === index ? 'active' : ''}`}
                  onClick={() => setActive(index)}
                >
                  {item.q.split(' ').slice(0, 3).join(' ')}…
                </button>
              ))}
            </div>
            <div className="pub-atlas-card">
              <span className="pub-chip-icon">
                <PubIcon name="quote" size={17} />
              </span>
              <p className="pub-plan-eyebrow mt-4">Answer</p>
              <h2 className="pub-h3 text-xl">{faq.q}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{faq.a}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {FAQS.map((item, index) => (
                  <button
                    key={item.q}
                    type="button"
                    className={`pub-dot ${active === index ? 'pub-dot-active' : ''}`}
                    aria-label={`Show question ${index + 1}`}
                    onClick={() => setActive(index)}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <HeroMarquee items={['Documents', 'Deposits', 'Fuel policy', 'Outstation permits', 'Subscriptions', 'Cancellations']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 7. SaaS — operating system                                         */
/* ------------------------------------------------------------------ */

const OS_PANELS = [
  { id: 'fleet', label: 'Fleet', icon: 'car', rows: [['On rent', '4'], ['Available', '13'], ['Service', '2'], ['Utilisation', '20%']] },
  { id: 'bookings', label: 'Bookings', icon: 'booking', rows: [['Today', '6'], ['Upcoming', '8'], ['Completed', '51'], ['No-shows', '1']] },
  { id: 'finance', label: 'Finance', icon: 'finance', rows: [['MRR', '₹3.44L'], ['Collected', '₹3.30L'], ['Expenses', '₹0'], ['Net', '₹3.30L']] },
];

export function OperatingSystemHero() {
  const [active, setActive] = useState('fleet');
  const panel = OS_PANELS.find((item) => item.id === active) ?? OS_PANELS[0];

  return (
    <section className="pub-os-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-os-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Platform' }]} />
        <div className="pub-os-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                The WheelHouse platform
              </span>
              <span className="pub-premium-hero-meta">Built on our own fleet</span>
            </div>
            <h1 className="pub-h1 pub-os-title">
              Run the fleet.
              <br />
              <span className="pub-gradient-text">Not the spreadsheets.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              The operating system behind our rental business. Fleet, bookings, CRM, finance and subscriptions in one
              calm console.
            </p>
            <HeroActions
              primary={{ label: 'Book a walkthrough', to: '/contact?service=SaaS%20platform%20demo' }}
              secondary={{ label: 'Open the console', to: '/login' }}
            />
            <div className="pub-os-proof">
              <span>9 modules</span>
              <span>1 system of record</span>
              <span>Server-enforced roles</span>
            </div>
          </div>

          <div className="pub-os-stage" data-gsap="scale">
            <div className="pub-os-panel-stack">
              {OS_PANELS.map((item, index) => (
                <div
                  key={item.id}
                  className={`pub-os-panel ${active === item.id ? 'active' : ''} layer-${index}`}
                  onClick={() => setActive(item.id)}
                >
                  <div className="pub-os-panel-head">
                    <span>
                      <PubIcon name={item.icon} size={14} />
                      {item.label}
                    </span>
                    <small>Live</small>
                  </div>
                  <div className="pub-os-rows">
                    {item.rows.map(([label, value]) => (
                      <div key={label}>
                        <span>{label}</span>
                        <strong>{value}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <HeroMarquee items={['Fleet', 'Bookings', 'CRM', 'Dispatch', 'Handover', 'Finance', 'Expenses', 'Subscriptions', 'Reports', 'Roles']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 8. Blog — journal shelf                                            */
/* ------------------------------------------------------------------ */

export function JournalShelfHero({ posts }: { posts: BlogPost[] }) {
  const shelf = posts.slice(0, 3);
  const [active, setActive] = useState(0);
  const post = shelf[active];

  return (
    <section className="pub-shelf-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-gold pub-shelf-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Blog' }]} />
        <div className="pub-shelf-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                The WheelHouse journal
              </span>
              <span className="pub-premium-hero-meta">From the operating floor</span>
            </div>
            <h1 className="pub-h1 pub-shelf-title">
              Ideas for the road.
              <br />
              <span className="pub-gradient-text">Notes from the fleet.</span>
            </h1>
            <p className="pub-body mt-5 max-w-xl">
              Practical guides, operating notes and honest advice on renting, driving and managing a fleet. Written by
              the people who hand over the keys.
            </p>
            <HeroActions
              primary={{ label: 'Read the journal', to: '#latest' }}
              secondary={{ label: 'Suggest a topic', to: '/contact' }}
            />
          </div>

          <div className="pub-shelf-stage" data-gsap="parallax">
            <div className="pub-shelf-covers">
              {shelf.map((item, index) => (
                <button
                  key={item._id}
                  type="button"
                  className={`pub-shelf-cover cover-${index} ${active === index ? 'active' : ''}`}
                  onClick={() => setActive(index)}
                  aria-label={item.title}
                >
                  {item.coverImage ? <img src={item.coverImage} alt="" /> : <span>{item.category}</span>}
                </button>
              ))}
            </div>
            {post && (
              <div className="pub-shelf-caption">
                <p className="pub-plan-eyebrow">{post.category ?? 'Journal'} · {post.readMinutes ?? 4} min</p>
                <h2 className="pub-h3 text-xl">{post.title}</h2>
                <Link to={`/blog/${post.slug}`} className="pub-blog-link">
                  Read the article
                  <PubIcon name="arrow" size={15} />
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
      <HeroMarquee items={['Guides', 'Fleet notes', 'Platform', 'Road trips', 'Maintenance', 'Customer stories']} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* 9. Legal — trust centre                                             */
/* ------------------------------------------------------------------ */

export function TrustCentreHero({ doc, docs }: { doc: LegalDoc; docs: LegalDoc[] }) {
  return (
    <section className="pub-trust-hero">
      <div className="pub-hero-grid" aria-hidden="true" />
      <div className="pub-orb pub-orb-teal pub-trust-orb" aria-hidden="true" />
      <div className="pub-container relative z-10">
        <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Legal' }, { label: doc.title }]} />
        <div className="pub-trust-grid">
          <div data-gsap="reveal">
            <div className="pub-premium-hero-badge">
              <span>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                Legal
              </span>
              <span className="pub-premium-hero-meta">Last updated · {doc.updated}</span>
            </div>
            <h1 className="pub-h1 pub-trust-title">{doc.title}</h1>
            <p className="pub-body mt-5 max-w-xl">{doc.description}</p>
            <HeroActions
              primary={{ label: 'Ask a question', to: '/contact' }}
              secondary={{ label: 'Back to home', to: '/' }}
            />
          </div>

          <div className="pub-trust-stack" data-gsap="parallax">
            <div className="pub-trust-seal">
              <PubIcon name="shield" size={26} />
              <span>WheelHouse<br />Trust Centre</span>
            </div>
            {docs.map((item, index) => (
              <Link
                key={item.slug}
                to={`/${item.slug}`}
                className={`pub-trust-card ${item.slug === doc.slug ? 'active' : ''}`}
                style={{ ['--i' as any]: index }}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <strong>{item.title}</strong>
                  <small>Updated {item.updated}</small>
                </div>
                <PubIcon name="arrow" size={15} />
              </Link>
            ))}
          </div>
        </div>
      </div>
      <HeroMarquee items={['Privacy', 'Terms', 'Refunds', 'Data protection', 'Cookies', 'Customer rights']} />
    </section>
  );
}

