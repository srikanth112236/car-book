import { useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useScroll, useSpring, useTransform } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FAQS, PROCESS, SERVICES, VEHICLES } from '../data';
import { publicApi } from '../api/publicApi';
import {
  Counter,
  Parallax,
  PubIcon,
  Reveal,
  SectionHeading,
  Stagger,
  StaggerItem,
  TiltCard,
} from '../components/primitives';
import { LeadForm } from '../components/LeadForm';
import { FleetTile } from '../components/FleetTile';
import { PricingCard } from '../components/PricingCard';
import { BlogCard } from '../components/BlogCard';
import { QuickBookingBar } from '../components/QuickBookingBar';
import { FleetMatcher } from '../components/FleetMatcher';
import { ExperienceSection } from '../components/ExperienceSection';
import { JourneyPanels } from '../components/JourneyPanels';
import { TrustStrip } from '../components/PublicSections';

const HERO_IMAGE =
  'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1400&q=85';
const PARTNER_IMAGE =
  'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1100&q=85';

const WHY = [
  {
    icon: 'shield',
    title: 'Genuinely maintained',
    body: 'Every car is serviced on a fixed schedule, deep-cleaned between trips and inspected against a 42-point checklist before handover.',
  },
  {
    icon: 'clock',
    title: 'Handover in minutes',
    body: 'Digital paperwork, doorstep delivery and a 60-second walkthrough. No counters, no queues, no surprise line items.',
  },
  {
    icon: 'gauge',
    title: 'Transparent pricing',
    body: 'The quote you approve is the amount you pay. Fuel policy, deposits and extra-km rates are stated upfront — in writing.',
  },
  {
    icon: 'phone',
    title: 'A human, 24/7',
    body: 'Real people on call, every hour of every day. Flat tyre at midnight or a changed meeting across town — we pick up.',
  },
];

const PARTNER_POINTS = [
  'A named advisor from enquiry to return',
  'Live vehicle status before we confirm availability',
  'Digital handover with photos and odometer readings',
  'One consolidated invoice for corporate accounts',
];

export function HomePage() {
  return (
    <>
      <Hero />
      <section className="pub-section-tight" style={{ paddingTop: 0 }}>
        <div className="pub-container">
          <QuickBookingBar />
        </div>
      </section>
      <TrustStrip items={['Self-drive', 'Chauffeur', 'Airport transfers', 'Subscriptions', 'Corporate mobility', 'Weddings & events']} />
      <WhySection />
      <PartnerSection />
      <ServicesPreview />
      <FleetMatcher />
      <FleetPreview />
      <PlatformSection />
      <ExperienceSection />
      <JourneyPanels />
      <ProcessSection />
      <PricingPreview />
      <BlogPreview />
      <StatsSection />
      <FaqPreview />
      <FinalCta />
    </>
  );
}

/* ------------------------------------------------------------------ */

function Hero() {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rotateY = useSpring(useTransform(mx, [-0.5, 0.5], [-5, 5]), { stiffness: 120, damping: 20 });
  const rotateX = useSpring(useTransform(my, [-0.5, 0.5], [4, -4]), { stiffness: 120, damping: 20 });
  const { scrollY } = useScroll();
  const copyY = useTransform(scrollY, [0, 600], [0, 90]);
  const copyOpacity = useTransform(scrollY, [0, 480], [1, 0.2]);

  return (
    <section
      className="pub-hero"
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        mx.set((event.clientX - rect.left) / rect.width - 0.5);
        my.set((event.clientY - rect.top) / rect.height - 0.5);
      }}
      onMouseLeave={() => {
        mx.set(0);
        my.set(0);
      }}
    >
      <div className="pub-hero-grid" />
      <div className="pub-orb pub-orb-teal" style={{ top: '-12%', right: '-6%' }} />
      <div className="pub-orb pub-orb-gold" style={{ bottom: '8%', left: '-8%' }} />
      <div className="pub-noise" />

      <div className="pub-container pub-hero-inner">
        <motion.div className="pub-hero-copy" style={{ y: copyY, opacity: copyOpacity }}>
          <motion.div
            className="pub-hero-badge"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          >
            <span>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              A reliable travel partner
            </span>
            Hyderabad · Bengaluru · Mumbai
          </motion.div>

          <motion.h1
            className="pub-h1 mt-6"
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.85, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
          >
            Drive the
            <br />
            <span className="pub-gradient-text">extraordinary.</span>
          </motion.h1>

          <motion.p
            className="pub-body mt-6"
            initial={{ opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            Premium self-drive cars, verified chauffeurs and all-inclusive subscriptions — delivered to your door
            with transparent pricing and support that actually answers.
          </motion.p>

          <motion.div
            className="pub-hero-actions"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.28 }}
          >
            <Link to="/fleet" className="pub-btn pub-btn-primary">
              Explore the fleet
              <PubIcon name="arrow" size={18} />
            </Link>
            <Link to="/contact" className="pub-btn pub-btn-ghost">
              Get a fixed quote
            </Link>
          </motion.div>

          <motion.div
            className="pub-hero-proof"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 1, delay: 0.42 }}
          >
            {[
              ['20', 'Cars in fleet'],
              ['24/7', 'Human support'],
              ['6', 'Service lines'],
              ['15 min', 'Quote response'],
            ].map(([value, label]) => (
              <div key={label} className="pub-proof-item">
                <span className="pub-proof-value">{value}</span>
                <span className="pub-proof-label">{label}</span>
              </div>
            ))}
          </motion.div>
        </motion.div>

        <motion.div
          className="pub-hero-visual"
          style={{ rotateX, rotateY, transformPerspective: 1200 }}
          initial={{ opacity: 0, scale: 0.94, y: 30 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 1, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="pub-hero-photo" data-gsap="parallax">
            <img src={HERO_IMAGE} alt="Mercedes-Benz S-Class available for chauffeur-driven rental" />
            <div className="pub-hero-card">
              <div>
                <p className="pub-hero-card-name">Mercedes-Benz S-Class</p>
                <div className="pub-hero-card-meta">
                  <span>5 seats</span>
                  <span>·</span>
                  <span>Automatic</span>
                  <span>·</span>
                  <span>Chauffeur ready</span>
                </div>
              </div>
              <span className="pub-price-pill">₹24,999 / day</span>
            </div>
          </div>

          <motion.div
            className="pub-float-chip"
            style={{ top: -18, left: -18 }}
            animate={{ y: [0, -10, 0] }}
            transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
          >
            <span className="pub-chip-icon">
              <PubIcon name="shield" size={17} />
            </span>
            <span>
              Fully insured
              <small>Zero-excess cover</small>
            </span>
          </motion.div>

          <motion.div
            className="pub-float-chip"
            style={{ bottom: 86, right: -22 }}
            animate={{ y: [0, 10, 0] }}
            transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut', delay: 0.6 }}
          >
            <span className="pub-chip-icon pub-chip-icon-gold">
              <PubIcon name="key" size={17} />
            </span>
            <span>
              Doorstep handover
              <small>In under 10 minutes</small>
            </span>
          </motion.div>
        </motion.div>
      </div>

      <div className="pub-scroll-cue">
        <span>Scroll</span>
        <span className="pub-scroll-cue-line" />
      </div>
    </section>
  );
}

function WhySection() {
  return (
    <section className="pub-section" id="why">
      <div className="pub-container grid gap-14 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
        <div className="lg:sticky lg:top-28">
          <SectionHeading
            eyebrow="What we are best at"
            title={
              <>
                Rental, without
                <br />
                the <span className="pub-gold">fine print.</span>
              </>
            }
            body="Most rental friction is self-inflicted: unclear pricing, tired cars, unanswered calls. We rebuilt the experience around the four things that actually matter."
          />
          <Reveal delay={0.2}>
            <Link to="/about" className="pub-btn pub-btn-ghost mt-8">
              How we operate
              <PubIcon name="arrow" size={17} />
            </Link>
          </Reveal>
        </div>

        <Stagger className="grid gap-4 sm:grid-cols-2">
          {WHY.map((item) => (
            <StaggerItem key={item.title}>
              <TiltCard className="h-full">
                <div className="pub-card pub-card-glow h-full">
                  <span className="pub-icon-tile">
                    <PubIcon name={item.icon} size={22} />
                  </span>
                  <h3 className="pub-h3 mt-5">{item.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{item.body}</p>
                </div>
              </TiltCard>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

function PartnerSection() {
  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container grid gap-12 lg:grid-cols-[1fr_1fr] lg:items-center">
        <Reveal>
          <div className="pub-partner-visual">
            <Parallax speed={0.14}>
              <div className="pub-partner-photo">
                <img src={PARTNER_IMAGE} alt="A WheelHouse car on a city road" loading="lazy" />
              </div>
            </Parallax>
            <div className="pub-partner-card">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--pub-ink-mute)]">
                A partner, not a counter
              </p>
              <p className="mt-2 text-lg font-extrabold leading-tight">
                One team from first call to final key.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {[
                  ['20', 'Cars'],
                  ['3', 'Cities'],
                  ['24/7', 'Support'],
                  ['6', 'Services'],
                ].map(([value, label]) => (
                  <div key={label}>
                    <p className="text-xl font-black text-[var(--pub-ink)]">{value}</p>
                    <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--pub-ink-mute)]">
                      {label}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Reveal>

        <div>
          <SectionHeading
            eyebrow="Why teams stay"
            title={
              <>
                A reliable travel
                <br />
                <span className="pub-teal">partner for the long run.</span>
              </>
            }
            body="Anyone can rent a car once. The real job is being the team a family, a founder or a corporate travel desk can call again — with the same standard, the same people and the same honesty."
          />
          <div className="mt-7 space-y-3">
            {PARTNER_POINTS.map((point) => (
              <p key={point} className="pub-check">
                <PubIcon name="check" size={16} />
                {point}
              </p>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/about" className="pub-btn pub-btn-primary">
              Meet WheelHouse
              <PubIcon name="arrow" size={16} />
            </Link>
            <Link to="/services" className="pub-btn pub-btn-ghost">
              Explore services
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function ServicesPreview() {
  const featured = [SERVICES[0], SERVICES[1], SERVICES[3]];
  return (
    <section className="pub-section pub-section-tight relative">
      <div className="pub-container">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="What we do"
            title={
              <>
                Six ways to <span className="pub-teal">move.</span>
              </>
            }
            body="Whether you want the keys, a driver, or a car that simply appears every month — there is a service for it."
          />
          <Reveal>
            <Link to="/services" className="pub-btn pub-btn-ghost">
              All services
              <PubIcon name="arrow" size={17} />
            </Link>
          </Reveal>
        </div>

        <Stagger className="mt-12 grid gap-4 md:grid-cols-3">
          {featured.map((service) => (
            <StaggerItem key={service.id}>
              <Link to={`/services#${service.id}`} className="block h-full">
                <TiltCard className="h-full" intensity={5}>
                  <div className="pub-card h-full">
                    <div className="flex items-center justify-between">
                      <span
                        className="pub-icon-tile"
                        style={{
                          color: service.accent,
                          borderColor: `${service.accent}55`,
                          background: `${service.accent}18`,
                        }}
                      >
                        <PubIcon name={service.icon} size={22} />
                      </span>
                      <PubIcon name="arrow" size={18} className="text-[var(--pub-ink-mute)]" />
                    </div>
                    <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--pub-ink-mute)]">
                      {service.tagline}
                    </p>
                    <h3 className="pub-h3 mt-2 text-xl">{service.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{service.description}</p>
                    <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2">
                      {service.points.slice(0, 2).map((point) => (
                        <span key={point} className="pub-check text-xs">
                          <PubIcon name="check" size={13} />
                          {point}
                        </span>
                      ))}
                    </div>
                  </div>
                </TiltCard>
              </Link>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

function FleetPreview() {
  const featured = [VEHICLES[0], VEHICLES[3], VEHICLES[4]];
  return (
    <section className="pub-section">
      <div className="pub-container">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="The fleet"
            title={
              <>
                Cars worth
                <br />
                <span className="pub-gradient-text">arriving in.</span>
              </>
            }
            body="From a sharp city sedan to a full-size luxury flagship — every car is current, insured and detailed before it reaches you."
          />
          <Reveal>
            <Link to="/fleet" className="pub-btn pub-btn-ghost">
              Browse all cars
              <PubIcon name="arrow" size={17} />
            </Link>
          </Reveal>
        </div>

        <Stagger className="mt-12 grid gap-5 md:grid-cols-3">
          {featured.map((vehicle) => (
            <StaggerItem key={vehicle.id}>
              <FleetTile vehicle={vehicle} />
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}

function PlatformSection() {
  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container grid gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:items-center">
        <div>
          <SectionHeading
            eyebrow="The WheelHouse platform"
            title={
              <>
                We run our fleet
                <br />
                on <span className="pub-gold">this system.</span>
              </>
            }
            body="The same console that keeps our cars rented, serviced and profitable is available to rental businesses. Fleet, bookings, CRM, finance and subscriptions in one place."
          />
          <div className="mt-7 grid gap-2 sm:grid-cols-2">
            {[
              'Live vehicle status & utilisation',
              'Digital handover checklists',
              'Per-vehicle revenue and expenses',
              'Role-based branch access',
            ].map((point) => (
              <p key={point} className="pub-check text-sm">
                <PubIcon name="check" size={15} />
                {point}
              </p>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/saas" className="pub-btn pub-btn-primary">
              Explore the platform
              <PubIcon name="arrow" size={16} />
            </Link>
            <Link to="/contact?service=SaaS%20platform%20demo" className="pub-btn pub-btn-ghost">
              Book a walkthrough
            </Link>
          </div>
        </div>

        <Reveal delay={0.1}>
          <div className="pub-platform-preview" data-gsap="scale">
            <div className="pub-platform-preview-top">
              <span className="pub-dash-dot" />
              <span className="pub-dash-dot" />
              <span className="pub-dash-dot" />
              <span>console.wheelhouse / fleet</span>
            </div>
            <div className="pub-platform-preview-body">
              <div className="pub-platform-preview-head">
                <div>
                  <small>Fleet command centre</small>
                  <strong>20 vehicles · 3 branches</strong>
                </div>
                <span className="pub-dash-live">● Live</span>
              </div>
              <div className="pub-platform-kpis">
                {[
                  ['On rent', '4'],
                  ['Available', '13'],
                  ['Service', '2'],
                  ['Utilisation', '20%'],
                ].map(([label, value]) => (
                  <div key={label}>
                    <small>{label}</small>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <div className="pub-platform-rows">
                {[
                  ['KA-01-EQ-1001', 'Toyota Innova', 'On trip', '82%'],
                  ['KA-01-EQ-1005', 'Honda City', 'Reserved', '64%'],
                  ['KA-01-EQ-1009', 'MG ZS EV', 'Service', '41%'],
                ].map(([plate, model, status, width]) => (
                  <div key={plate} className="pub-platform-row">
                    <span className="pub-dash-plate">{plate}</span>
                    <span className="pub-dash-model">{model}</span>
                    <span className={`pub-dash-status ${status.toLowerCase().replace(/\s/g, '-')}`}>{status}</span>
                    <span className="pub-dash-bar-track">
                      <i style={{ width }} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="pub-platform-float">
              <PubIcon name="gauge" size={16} />
              <span>
                <strong>₹3.44L</strong> MRR
              </span>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function ProcessSection() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 70%', 'end 60%'] });
  const lineScale = useSpring(scrollYProgress, { stiffness: 100, damping: 30 });

  return (
    <section className="pub-section">
      <div className="pub-container grid gap-14 lg:grid-cols-[0.85fr_1.15fr]">
        <div>
          <SectionHeading
            eyebrow="How it works"
            title={
              <>
                Four steps.
                <br />
                <span className="pub-teal">No showroom.</span>
              </>
            }
            body="Booked in minutes, delivered to your door and supported for the entire journey. The way rental should have always worked."
          />
          <Reveal delay={0.15}>
            <div className="pub-card mt-8">
              <div className="flex items-center gap-3">
                <span className="pub-icon-tile">
                  <PubIcon name="clock" size={20} />
                </span>
                <div>
                  <p className="text-sm font-bold">Need it in the next hour?</p>
                  <p className="text-xs text-[var(--pub-ink-soft)]">Call the priority desk on +91 90000 12345.</p>
                </div>
              </div>
            </div>
          </Reveal>
        </div>

        <div ref={ref} className="pub-timeline">
          <span className="pub-timeline-line" />
          <motion.span className="pub-timeline-progress" style={{ scaleY: lineScale }} />
          {PROCESS.map((step, index) => (
            <Reveal key={step.step} delay={index * 0.08}>
              <div className="pub-timeline-item">
                <span className="pub-timeline-dot">{step.step}</span>
                <div className="pb-6">
                  <h3 className="pub-h3">{step.title}</h3>
                  <p className="mt-2 max-w-xl text-sm leading-relaxed text-[var(--pub-ink-soft)]">{step.body}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function PricingPreview() {
  const { data, isLoading } = useQuery({
    queryKey: ['public-pricing'],
    queryFn: () => publicApi.listPricing(),
  });
  const plans = (data?.data ?? []).slice(0, 3);

  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="Simple pricing"
            title={
              <>
                Start with a day.
                <br />
                <span className="pub-teal">Stay for the year.</span>
              </>
            }
            body="Day rates, chauffeur packages and all-inclusive monthly plans. The rate card is kept current by our team."
          />
          <Reveal>
            <Link to="/pricing" className="pub-btn pub-btn-ghost">
              See all pricing
              <PubIcon name="arrow" size={17} />
            </Link>
          </Reveal>
        </div>

        {isLoading ? (
          <div className="mt-12 grid gap-5 lg:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="pub-plan-skeleton" />
            ))}
          </div>
        ) : plans.length > 0 ? (
          <Stagger className="mt-12 grid gap-5 lg:grid-cols-3">
            {plans.map((plan) => (
              <StaggerItem key={plan._id}>
                <PricingCard plan={plan} />
              </StaggerItem>
            ))}
          </Stagger>
        ) : (
          <div className="pub-empty mt-10">
            <p className="text-lg font-extrabold">Plans are being refreshed.</p>
            <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
              Tell us what you need and we will send a fixed quote.
            </p>
            <Link to="/contact" className="pub-btn pub-btn-primary mt-5">
              Request a quote
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}

function BlogPreview() {
  const { data, isLoading } = useQuery({
    queryKey: ['public-blogs', 'home'],
    queryFn: () => publicApi.listBlogs({ limit: 3 }),
  });
  const posts = data?.data ?? [];

  if (!isLoading && posts.length === 0) return null;

  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="The journal"
            title={
              <>
                Notes from
                <br />
                <span className="pub-gold">the road.</span>
              </>
            }
            body="Practical guides, fleet notes and the small decisions that make a rental feel effortless."
          />
          <Reveal>
            <Link to="/blog" className="pub-btn pub-btn-ghost">
              Read the journal
              <PubIcon name="arrow" size={17} />
            </Link>
          </Reveal>
        </div>

        <Stagger className="mt-10 grid gap-5 md:grid-cols-3">
          {isLoading
            ? [0, 1, 2].map((item) => <div key={item} className="pub-blog-skeleton" />)
            : posts.map((post) => (
                <StaggerItem key={post._id}>
                  <BlogCard post={post} />
                </StaggerItem>
              ))}
        </Stagger>
      </div>
    </section>
  );
}

function StatsSection() {
  return (
    <section className="pub-section-tight">
      <div className="pub-container">
        <Reveal>
          <div className="pub-stats">
            {[
              { value: 20, suffix: '', label: 'Cars in the fleet' },
              { value: 6, suffix: '', label: 'Service lines' },
              { value: 3, suffix: '', label: 'Cities served' },
              { value: 24, suffix: '/7', label: 'Human support' },
            ].map((stat) => (
              <div key={stat.label} className="pub-stat">
                <p className="pub-stat-value">
                  <Counter to={stat.value} suffix={stat.suffix} />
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

function FaqPreview() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container grid gap-12 lg:grid-cols-[0.75fr_1.25fr] lg:items-start">
        <div className="lg:sticky lg:top-28">
          <SectionHeading
            eyebrow="Before you book"
            title={
              <>
                The questions
                <br />
                <span className="pub-teal">worth asking.</span>
              </>
            }
            body="Documents, deposits, fuel, permits and cancellations — answered plainly."
          />
          <Link to="/faq" className="pub-btn pub-btn-ghost mt-7">
            Read all FAQs
            <PubIcon name="arrow" size={16} />
          </Link>
        </div>

        <div className="pub-faq-list">
          {FAQS.slice(0, 4).map((faq, index) => {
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

function FinalCta() {
  return (
    <section className="pub-section" id="enquire">
      <div className="pub-container">
        <div className="pub-cta">
          <div className="pub-cta-grid" />
          <div className="relative z-10 grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div className="pub-cta-copy">
              <p className="pub-eyebrow pub-eyebrow-light">Ready when you are</p>
              <h2 className="pub-h2">
                Tell us the journey.
                <br />
                <span className="pub-gradient-text">We will handle the car.</span>
              </h2>
              <p className="pub-body mt-5">
                Share your dates and route. You will get a fixed, all-inclusive quote — usually within 15 minutes.
                No obligation, no pushy follow-ups.
              </p>

              <div className="mt-8 space-y-3">
                {[
                  'Fixed quote, valid for 48 hours',
                  'Free cancellation up to 24 hours before pickup',
                  'Doorstep delivery across Hyderabad, Bengaluru and Mumbai',
                ].map((point) => (
                  <p key={point} className="pub-check">
                    <PubIcon name="check" size={16} />
                    {point}
                  </p>
                ))}
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-5 text-sm text-[var(--pub-ink-soft)]">
                <a href="tel:+919000012345" className="flex items-center gap-2 font-bold text-[var(--pub-ink)]">
                  <PubIcon name="phone" size={17} className="text-[var(--pub-teal)]" />
                  +91 90000 12345
                </a>
                <a href="mailto:hello@wheelhouse.example" className="flex items-center gap-2">
                  <PubIcon name="mail" size={17} className="text-[var(--pub-teal)]" />
                  hello@wheelhouse.example
                </a>
              </div>
            </div>

            <LeadForm
              title="Get a fixed quote"
              subtitle="Prefer to talk? Call the booking desk - open 24/7. Or fill this in and we will call you."
              source="home-final-cta"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
