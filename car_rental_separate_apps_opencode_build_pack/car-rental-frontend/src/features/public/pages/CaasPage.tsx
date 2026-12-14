import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { publicApi } from '../api/publicApi';
import type { CaasPlan } from '@/features/content/types';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem, TiltCard } from '../components/primitives';
import {
  ComparisonTable,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  PhotoGallery,
  ValueGrid,
} from '../components/PublicSections';

const PLAN_IMAGES: Record<string, string> = {
  essential:
    'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1200&q=85',
  premium:
    'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=1200&q=85',
  executive:
    'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1200&q=85',
};

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=85';

export function CaasPage() {
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['public-caas-plans'],
    queryFn: () => publicApi.listCaasPlans(),
  });
  const plans = data?.data ?? [];
  const [selectedSlug, setSelectedSlug] = useState('');

  const selected: CaasPlan | undefined = useMemo(() => {
    return plans.find((plan) => plan.slug === selectedSlug) ?? plans.find((plan) => plan.featured) ?? plans[0];
  }, [plans, selectedSlug]);

  const image = selected ? PLAN_IMAGES[selected.slug] ?? FALLBACK_IMAGE : FALLBACK_IMAGE;

  return (
    <>
      <section className="pub-caas-hero">
        <div className="pub-hero-grid" />
        <div className="pub-orb pub-orb-teal pub-caas-orb-a" />
        <div className="pub-orb pub-orb-gold pub-caas-orb-b" />
        <div className="pub-noise" />

        <div className="pub-container relative z-10">
          <div className="pub-crumbs">
            <Link to="/">Home</Link>
            <span>/</span>
            <span className="text-[var(--pub-ink)]">CaaS</span>
          </div>

          <div className="pub-caas-hero-grid">
            <div className="pub-caas-hero-copy" data-gsap="reveal">
              <div className="pub-premium-hero-badge">
                <span>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  Car-as-a-Service
                </span>
                <span className="pub-premium-hero-meta">A car without the ownership</span>
              </div>

              <h1 className="pub-h1 pub-caas-title">
                A car.
                <br />
                <span className="pub-gradient-text">Without the ownership.</span>
              </h1>

              <p className="pub-body mt-6 max-w-xl">
                One monthly plan. Insurance, servicing, maintenance and roadside cover included. Swap the car when
                life changes — no resale, no depreciation, no paperwork.
              </p>

              <div className="pub-caas-plan-tabs" role="tablist" aria-label="Choose a CaaS plan">
                {(isLoading ? [] : plans).map((plan) => (
                  <button
                    key={plan._id}
                    type="button"
                    role="tab"
                    aria-selected={selected?._id === plan._id}
                    className={selected?._id === plan._id ? 'active' : ''}
                    onClick={() => setSelectedSlug(plan.slug)}
                  >
                    {plan.name}
                  </button>
                ))}
              </div>

              {isError && (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
                >
                  <p className="font-extrabold">CaaS plans could not be loaded right now.</p>
                  <p className="mt-1 text-xs font-medium text-amber-900">
                    Our plan catalogue is temporarily unavailable. You can still request a custom plan.
                  </p>
                  <button
                    type="button"
                    onClick={() => void refetch()}
                    disabled={isFetching}
                    className="pub-btn pub-btn-ghost mt-3 disabled:opacity-60"
                  >
                    {isFetching ? 'Retrying…' : 'Retry'}
                  </button>
                </div>
              )}

              <div className="pub-caas-price-panel">
                <div>
                  <span className="pub-caas-label">Monthly</span>
                  <strong className="pub-caas-price">
                    {isError ? 'Unavailable' : selected ? `₹${selected.monthlyPrice.toLocaleString('en-IN')}` : '—'}
                    <small>/ month</small>
                  </strong>
                </div>
                <div className="pub-caas-includes">
                  <span>
                    <PubIcon name="shield" size={14} /> Insurance
                  </span>
                  <span>
                    <PubIcon name="refresh" size={14} /> Model swap
                  </span>
                  <span>
                    <PubIcon name="clock" size={14} /> Servicing
                  </span>
                  <span>
                    <PubIcon name="phone" size={14} /> 24/7 support
                  </span>
                </div>
              </div>

              <div className="pub-hero-actions">
                <Link to="#caas-plans" className="pub-btn pub-btn-primary">
                  Build my plan
                  <PubIcon name="arrow" size={16} />
                </Link>
                <Link
                  to="/contact?service=Car%20Subscriptions"
                  className="pub-btn pub-btn-ghost"
                >
                  Talk to a CaaS advisor
                </Link>
              </div>

              <div className="pub-caas-meta">
                <span>{selected ? `${selected.termMonths}-month term` : 'Flexible terms'}</span>
                <span>{selected ? `${selected.kmPerMonth.toLocaleString('en-IN')} km / month` : 'Monthly kilometres'}</span>
                <span>{selected ? `₹${selected.deposit.toLocaleString('en-IN')} refundable deposit` : 'Refundable deposit'}</span>
              </div>
            </div>

            <div className="pub-caas-visual">
              <div className="pub-caas-ring" aria-hidden="true" />
              <div className="pub-caas-ring pub-caas-ring-inner" aria-hidden="true" />
              <TiltCard className="h-full" intensity={5}>
                <div className="pub-caas-car" data-gsap="parallax-strong">
                  <img src={image} alt={selected ? `${selected.name} CaaS car` : 'Premium car on subscription'} />
                  <div className="pub-caas-car-shine" />
                  {selected?.badge && <span className="pub-premium-hero-image-badge">{selected.badge}</span>}
                </div>
              </TiltCard>

              <div className="pub-premium-hero-float pub-caas-float-one">
                <span className="pub-chip-icon">
                  <PubIcon name="shield" size={16} />
                </span>
                <div>
                  <strong>Everything included</strong>
                  <small>Insurance · service · support</small>
                </div>
              </div>

              <div className="pub-premium-hero-float pub-caas-float-two">
                <span className="pub-chip-icon pub-chip-icon-gold">
                  <PubIcon name="refresh" size={16} />
                </span>
                <div>
                  <strong>Swap when you need</strong>
                  <small>One monthly model change</small>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="pub-premium-marquee" aria-hidden="true">
          <div className="pub-premium-marquee-track">
            {['Insurance included', 'Servicing included', 'Maintenance included', '24/7 support', 'Monthly model swap', 'No resale', 'No depreciation'].map((item, index) => (
              <span key={`${item}-${index}`} className="pub-premium-marquee-item">
                <PubIcon name="spark" size={12} />
                {item}
              </span>
            ))}
          </div>
        </div>
      </section>

      <ImageTextSection
        eyebrow="What is CaaS?"
        title={
          <>
            A car is a service.
            <br />
            <span className="pub-teal">Not a spreadsheet.</span>
          </>
        }
        body="CaaS bundles the car, insurance, servicing, maintenance and support into one predictable monthly payment. You get the car and the freedom; we handle the ownership admin."
        points={[
          'One monthly payment, no surprise bills',
          'Insurance and servicing included',
          'Monthly model swap allowance',
          'Doorstep delivery and pickup',
        ]}
        image="https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A car on a city road"
        badge="Ownership, unbundled"
        ctaTo="/contact?service=Car%20Subscriptions"
        ctaLabel="Talk to a CaaS advisor"
      />

      <ValueGrid
        eyebrow="What's included"
        title={
          <>
            The car and
            <br />
            <span className="pub-gold">the boring parts.</span>
          </>
        }
        body="Every plan carries the same baseline of care. The plan changes; the standard does not."
        values={[
          { icon: 'shield', title: 'Insurance', body: 'Comprehensive cover included for the life of the plan.' },
          { icon: 'clock', title: 'Servicing', body: 'Scheduled servicing and maintenance at our authorised partners.' },
          { icon: 'phone', title: '24/7 support', body: 'Roadside assistance and a human on call, every day.' },
          { icon: 'refresh', title: 'Model swap', body: 'One monthly swap when your needs change.' },
          { icon: 'key', title: 'Doorstep delivery', body: 'The car arrives prepared, documented and ready.' },
          { icon: 'gauge', title: 'No resale risk', body: 'No depreciation, no classifieds, no ownership paperwork.' },
        ]}
      />

      <section className="pub-section" id="caas-plans">
        <div className="pub-container">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading
              eyebrow="Choose your plan"
              title={
                <>
                  Pick the
                  <br />
                  <span className="pub-teal">monthly fit.</span>
                </>
              }
              body="Plans are managed by our team. Select a plan to pre-fill the enquiry form."
            />
            <Link to="/contact?service=Car%20Subscriptions" className="pub-btn pub-btn-ghost">
              Need a custom plan?
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>

          {isLoading && (
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="pub-plan-skeleton" />
              ))}
            </div>
          )}

          {!isLoading && isError && (
            <div className="pub-empty mt-10" role="alert">
              <p className="text-lg font-extrabold">CaaS plans are unavailable right now.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                We could not reach the plan catalogue. Retry in a moment, or tell us what you need and we will build a
                plan around it.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  className="pub-btn pub-btn-primary disabled:opacity-60"
                >
                  {isFetching ? 'Retrying…' : 'Retry'}
                  <PubIcon name="refresh" size={16} />
                </button>
                <Link to="/contact?service=Car%20Subscriptions" className="pub-btn pub-btn-ghost">
                  Request a plan
                  <PubIcon name="arrow" size={16} />
                </Link>
              </div>
            </div>
          )}

          {!isLoading && !isError && plans.length === 0 && (
            <div className="pub-empty mt-10">
              <p className="text-lg font-extrabold">CaaS plans are being updated.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                Tell us what you need and we will build a monthly plan around it.
              </p>
              <Link to="/contact?service=Car%20Subscriptions" className="pub-btn pub-btn-primary mt-6">
                Request a plan
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          )}

          {!isLoading && !isError && plans.length > 0 && (
            <Stagger className="mt-10 grid gap-5 md:grid-cols-3">
              {plans.map((plan) => (
                <StaggerItem key={plan._id}>
                  <article className={`pub-caas-plan ${plan.featured ? 'pub-caas-plan-featured' : ''}`}>
                    {plan.badge && <span className="pub-caas-plan-badge">{plan.badge}</span>}
                    <p className="pub-plan-eyebrow">{plan.name}</p>
                    <p className="pub-caas-plan-price">
                      ₹{plan.monthlyPrice.toLocaleString('en-IN')}
                      <span>/ month</span>
                    </p>
                    <p className="mt-1 text-xs text-[var(--pub-ink-mute)]">
                      {plan.termMonths} months · {plan.kmPerMonth.toLocaleString('en-IN')} km/month
                    </p>
                    <p className="mt-4 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{plan.description}</p>
                    <ul className="mt-5 space-y-2">
                      {plan.features.map((feature) => (
                        <li key={feature} className="pub-check text-sm">
                          <PubIcon name="check" size={14} />
                          {feature}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-4 text-xs text-[var(--pub-ink-mute)]">
                      ₹{plan.deposit.toLocaleString('en-IN')} refundable deposit
                    </p>
                    <Link
                      to={`/contact?service=Car%20Subscriptions&vehicle=${encodeURIComponent(`CaaS ${plan.name}`)}`}
                      className={`pub-btn mt-6 w-full ${plan.featured ? 'pub-btn-primary' : 'pub-btn-ghost'}`}
                    >
                      Choose {plan.name}
                      <PubIcon name="arrow" size={16} />
                    </Link>
                  </article>
                </StaggerItem>
              ))}
            </Stagger>
          )}
        </div>
      </section>

      <ComparisonTable
        eyebrow="Own vs subscribe"
        title={
          <>
            The real cost of
            <br />
            <span className="pub-gold">ownership.</span>
          </>
        }
        body="A car is more than the EMI. Insurance, servicing, tyres, depreciation and resale all add up."
        columns={['Cost', 'Owning a car', 'WheelHouse CaaS']}
        rows={[
          ['Down payment', '10–20% upfront', 'No down payment'],
          ['Monthly outgo', 'EMI + insurance + service', 'One fixed monthly plan'],
          ['Depreciation', 'You carry the resale risk', 'We carry it'],
          ['Servicing', 'Your time and cost', 'Included'],
          ['Model change', 'Sell and buy again', 'Monthly swap allowance'],
          ['Support', 'Your own arrangements', '24/7 included'],
        ]}
      />

      <JourneySteps
        eyebrow="How it works"
        title={
          <>
            Four steps to
            <br />
            <span className="pub-teal">the keys.</span>
          </>
        }
        body="A subscription should feel simpler than buying a car. Ours is built that way."
        steps={[
          { step: '01', icon: 'phone', title: 'Pick a plan', body: 'Choose the monthly plan and the car class that fits.' },
          { step: '02', icon: 'shield', title: 'Verify once', body: 'Licence, identity and deposit completed online.' },
          { step: '03', icon: 'key', title: 'Doorstep delivery', body: 'The car arrives prepared with a digital handover.' },
          { step: '04', icon: 'refresh', title: 'Drive and swap', body: 'Use the car, request a swap when your needs change.' },
        ]}
      />

      <ImageTextSection
        reverse
        eyebrow="For teams"
        title={
          <>
            Corporate CaaS
            <br />
            <span className="pub-teal">without the fleet admin.</span>
          </>
        }
        body="Give leadership, guests and field teams a car without adding vehicles to your balance sheet. One monthly plan, one invoice and a dedicated account manager."
        points={[
          'Monthly plan across multiple cars',
          'Consolidated corporate invoicing',
          'Priority swaps and replacements',
          'Dedicated account manager',
        ]}
        image="https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A corporate team reviewing mobility plans"
        badge="For teams"
        ctaTo="/contact?service=Corporate%20Mobility"
        ctaLabel="Talk to corporate sales"
      />

      <OutcomeGrid
        eyebrow="Who it is for"
        title={
          <>
            A car for
            <br />
            <span className="pub-gold">the season you are in.</span>
          </>
        }
        body="A subscription fits the moments when owning a second car does not."
        items={[
          {
            image: 'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=80',
            alt: 'A city car for everyday use',
            title: 'The second-car household',
            body: 'Replace the second car without the parking, insurance and resale admin.',
            to: '/contact?service=Car%20Subscriptions',
            cta: 'Build a plan',
          },
          {
            image: 'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80',
            alt: 'An SUV for family travel',
            title: 'The growing family',
            body: 'Swap from a sedan to an SUV as school runs, luggage and weekends change.',
            to: '/contact?service=Car%20Subscriptions',
            cta: 'Talk to us',
          },
          {
            image: 'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate office',
            title: 'The corporate team',
            body: 'Guest travel and employee mobility under one predictable monthly line item.',
            to: '/contact?service=Corporate%20Mobility',
            cta: 'Corporate enquiry',
          },
        ]}
      />

      <PhotoGallery
        eyebrow="The CaaS experience"
        title={
          <>
            The car changes.
            <br />
            <span className="pub-teal">The standard does not.</span>
          </>
        }
        body="Delivery, handover and support are the same for every plan."
        images={[
          { src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1200&q=85', alt: 'A car handover on a city street', caption: 'Doorstep handover' },
          { src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80', alt: 'A car being serviced', caption: 'Servicing included' },
          { src: 'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=900&q=80', alt: 'A premium sedan', caption: 'Flagship plan' },
          { src: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=900&q=80', alt: 'A support advisor', caption: '24/7 support' },
        ]}
      />

      <FaqSection
        eyebrow="CaaS questions"
        title={
          <>
            Before you
            <br />
            <span className="pub-teal">subscribe.</span>
          </>
        }
        body="Terms, deposits, swaps and what happens when life changes."
        faqs={[
          { q: 'What is included in the monthly plan?', a: 'Insurance, scheduled servicing, maintenance, roadside assistance and the registration costs are included. Fuel, tolls, parking and traffic fines are billed to the customer.' },
          { q: 'How does the model swap work?', a: 'Most plans include one swap each month, subject to availability. Tell us the new requirement and we arrange the replacement and handover.' },
          { q: 'Is there a security deposit?', a: 'Yes. The deposit is refundable and is shown on the plan card. It is returned after the car is returned and inspected.' },
          { q: 'Can I cancel early?', a: 'Subscriptions follow the notice period stated in the plan. Early termination may attract the remaining committed amount or a fee, depending on the plan terms.' },
          { q: 'Do you offer corporate CaaS?', a: 'Yes. Corporate plans can cover multiple cars, guest travel and employee mobility with consolidated invoicing and a dedicated manager.' },
        ]}
      />

      <LeadCtaSection
        key={selected?._id ?? 'caas'}
        eyebrow="Build your CaaS plan"
        title={
          <>
            A car.
            <br />
            <span className="pub-gradient-text">A simpler month.</span>
          </>
        }
        body="Tell us the plan you like and the car class you need. We will confirm availability and send a fixed monthly quote."
        points={[
          'Insurance, servicing and support included',
          'Monthly model swap allowance',
          'Refundable deposit and clear terms',
        ]}
        source={`caas-${selected?.slug ?? 'plan'}`}
        defaultTripType="Subscription"
        defaultVehicle={selected ? `CaaS ${selected.name}` : 'CaaS plan'}
        formTitle="Request your CaaS plan"
        formSubtitle={selected ? `Selected: ${selected.name} · ₹${selected.monthlyPrice.toLocaleString('en-IN')}/month` : 'Choose a plan above, or ask for a custom quote.'}
        secondaryTo="/contact?service=Car%20Subscriptions"
        secondaryLabel="Talk to an advisor"
      />
    </>
  );
}
