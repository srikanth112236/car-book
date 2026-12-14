import { Link } from 'react-router-dom';
import { FAQS, SERVICES } from '../data';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem, TiltCard } from '../components/primitives';
import { ServiceOrbitHero } from '../components/UniqueHeroes';
import {
  ComparisonTable,
  CoverageSection,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  PhotoGallery,
} from '../components/PublicSections';

const SERVICE_COMPARISON = [
  ['You want the keys', 'Self-drive', 'Digital check-in, doorstep delivery and unlimited city kilometres'],
  ['You want to work in the back', 'Chauffeur', 'Verified chauffeur, flight tracking and corporate billing'],
  ['You need a car every month', 'Subscription', 'Insurance, servicing and a monthly model swap included'],
  ['You manage guest travel', 'Corporate mobility', 'One dashboard, consolidated invoices and cost-centre reports'],
  ['You land at midnight', 'Airport transfer', 'Flight tracking, meet & greet and fixed all-in pricing'],
  ['You are planning a wedding', 'Weddings & events', 'Curated luxury convoy, décor and uniformed chauffeurs'],
];

const SERVICE_STEPS = [
  {
    step: '01',
    icon: 'phone',
    title: 'Tell us the journey',
    body: 'Dates, route, passengers and preference. Two minutes on the form or one call.',
  },
  {
    step: '02',
    icon: 'gauge',
    title: 'Get a fixed quote',
    body: 'An itemised quote with the car, inclusions and deposit — valid for 48 hours.',
  },
  {
    step: '03',
    icon: 'shield',
    title: 'Verify and confirm',
    body: 'Licence, identity and payment. Everything digital, nothing photocopied at a counter.',
  },
  {
    step: '04',
    icon: 'key',
    title: 'Handover and support',
    body: 'Doorstep delivery, a 60-second walkthrough and a human on call for the whole trip.',
  },
];

export function ServicesPage() {
  return (
    <>
      <ServiceOrbitHero />


      <OutcomeGrid
        eyebrow="How we help"
        title={
          <>
            The right service
            <br />
            <span className="pub-teal">for the way you move.</span>
          </>
        }
        body="Individuals, families and corporate travel desks use the same fleet differently. We shape the service around the job, not the other way round."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=80',
            alt: 'A city sedan ready for a self-drive rental',
            title: 'For individuals',
            body: 'A clean car, a fixed quote and keys in minutes. No counter queue, no fuel-policy argument on return.',
            to: '/contact?service=Self-Drive%20Rentals',
            cta: 'Reserve a car',
          },
          {
            image:
              'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80',
            alt: 'An SUV prepared for a family road trip',
            title: 'For families',
            body: 'Space for people, luggage and the unpredictable. Child seats, outstation permits and a larger boot.',
            to: '/fleet?category=SUV',
            cta: 'Explore SUVs',
          },
          {
            image:
              'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate office reception with travel coordination',
            title: 'For corporate travel',
            body: 'Guest pickups, employee commutes and executive cars under one account with consolidated billing.',
            to: '/contact?service=Corporate%20Mobility',
            cta: 'Talk to sales',
          },
        ]}
      />

      <ImageTextSection
        eyebrow="A reliable partner"
        title={
          <>
            One team from
            <br />
            <span className="pub-gold">first call to final key.</span>
          </>
        }
        body="A marketplace disappears after the payment. We stay accountable for the handover, the support line and the invoice. That continuity is the difference between a rental and a travel partner."
        points={[
          'A named advisor for your enquiry',
          'The same operating standard in every city',
          'Support that can solve, not just log a ticket',
          'One invoice for corporate accounts',
        ]}
        image="https://images.unsplash.com/photo-1521737604893-d14cc237f11d?auto=format&fit=crop&w=1000&q=80"
        imageAlt="The WheelHouse operations team coordinating a booking"
        badge="One accountable team"
        ctaTo="/about"
        ctaLabel="How we operate"
      />

      <section className="pub-section">
        <div className="pub-container">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading
              eyebrow="What we do"
              title={
                <>
                  Six ways to <span className="pub-teal">move.</span>
                </>
              }
              body="Every service uses the same maintained fleet, the same transparent pricing and the same support desk."
            />
            <Reveal>
              <Link to="/fleet" className="pub-btn pub-btn-ghost">
                See the fleet
                <PubIcon name="arrow" size={17} />
              </Link>
            </Reveal>
          </div>

          <Stagger className="mt-12 grid gap-5 md:grid-cols-2">
            {SERVICES.map((service) => (
              <StaggerItem key={service.id}>
                <TiltCard className="h-full" intensity={4}>
                  <article id={service.id} className="pub-card pub-card-glow h-full scroll-mt-28">
                    <div className="flex items-start justify-between gap-4">
                      <span
                        className="pub-icon-tile"
                        style={{
                          color: service.accent,
                          borderColor: `${service.accent}55`,
                          background: `${service.accent}18`,
                        }}
                      >
                        <PubIcon name={service.icon} size={24} />
                      </span>
                      <span className="pub-tag">{service.tagline}</span>
                    </div>

                    <h2 className="pub-h3 mt-6 text-2xl">{service.title}</h2>
                    <p className="mt-3 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{service.description}</p>

                    <ul className="mt-5 grid gap-2 sm:grid-cols-2">
                      {service.points.map((point) => (
                        <li key={point} className="pub-check text-xs">
                          <PubIcon name="check" size={14} />
                          {point}
                        </li>
                      ))}
                    </ul>

                    <Link
                      to={`/contact?service=${encodeURIComponent(service.title)}`}
                      className="pub-btn pub-btn-ghost pub-btn-sm mt-6"
                    >
                      Enquire about {service.title.split(' ')[0]}
                      <PubIcon name="arrow" size={15} />
                    </Link>
                  </article>
                </TiltCard>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </section>

      <section className="pub-section-tight">
        <div className="pub-container grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <SectionHeading
              eyebrow="Included as standard"
              title={
                <>
                  The things you should
                  <br />
                  <span className="pub-teal">never have to ask for.</span>
                </>
              }
              body="Every booking, from a one-day city run to a twelve-month subscription, carries the same baseline of care."
            />
          </div>

          <Reveal>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { icon: 'shield', title: 'Comprehensive insurance', body: 'Every vehicle is insured with a zero-excess cover option at checkout.' },
                { icon: 'clock', title: '24/7 roadside assistance', body: 'Flat tyre, dead battery or a tow — one call, and we dispatch.' },
                { icon: 'spark', title: 'Detailed before handover', body: 'Interior and exterior detailing between every single trip.' },
                { icon: 'gauge', title: 'Fixed, written quotes', body: 'No dynamic surprises. The approved quote is the final amount.' },
                { icon: 'users', title: 'Verified chauffeurs', body: 'Background-checked, uniformed and trained in executive etiquette.' },
                { icon: 'refresh', title: 'Flexible changes', body: 'Extend, shorten or swap a vehicle subject to availability.' },
              ].map((item) => (
                <div key={item.title} className="pub-mini-card">
                  <span className="pub-icon-tile" style={{ width: 38, height: 38, borderRadius: 11 }}>
                    <PubIcon name={item.icon} size={18} />
                  </span>
                  <h3 className="mt-4 text-sm font-bold">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--pub-ink-soft)]">{item.body}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      <JourneySteps
        eyebrow="How it works"
        title={
          <>
            Four steps.
            <br />
            <span className="pub-teal">No showroom.</span>
          </>
        }
        body="The same process for a city sedan, a chauffeur booking or a monthly subscription."
        steps={SERVICE_STEPS}
      />

      <ComparisonTable
        eyebrow="Find your fit"
        title={
          <>
            Which service
            <br />
            <span className="pub-gold">is right for you?</span>
          </>
        }
        body="A quick guide to the service that usually fits the job. If you are still unsure, the booking desk will recommend one."
        columns={['What you need', 'Best service', 'Why it fits']}
        rows={SERVICE_COMPARISON}
      />

      <CoverageSection
        eyebrow="Where we operate"
        title={
          <>
            Three cities.
            <br />
            <span className="pub-teal">One standard.</span>
          </>
        }
        body="Doorstep delivery within city limits, plus outstation and multi-city journeys arranged on request."
      />

      <PhotoGallery
        eyebrow="The experience"
        title={
          <>
            The details you
            <br />
            <span className="pub-gold">notice.</span>
          </>
        }
        body="A clean cabin, a prepared handover and a team that arrives when it says it will."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1200&q=85',
            alt: 'A chauffeur opening the door of a premium car',
            caption: 'Chauffeur handover',
          },
          {
            src: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=900&q=80',
            alt: 'An airport terminal at dusk',
            caption: 'Airport transfers',
          },
          {
            src: 'https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=900&q=80',
            alt: 'A wedding car decorated for the occasion',
            caption: 'Weddings & events',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A car being inspected in a workshop',
            caption: 'Pre-handover inspection',
          },
        ]}
      />

      <FaqSection
        eyebrow="Service questions"
        title={
          <>
            Good to know
            <br />
            <span className="pub-teal">before you book.</span>
          </>
        }
        body="Documents, fuel, deposits and changes — answered plainly."
        faqs={FAQS.slice(0, 4)}
      />

      <LeadCtaSection
        eyebrow="Not sure which fits?"
        title={
          <>
            Tell us the trip.
            <br />
            <span className="pub-gradient-text">We will recommend the rest.</span>
          </>
        }
        body="Share the dates and route. We will suggest the right car, service and price — no obligation."
        points={[
          'A real advisor, not a chatbot loop',
          'Fixed quote valid for 48 hours',
          'Free cancellation up to 24 hours before pickup',
        ]}
        source="services-final-cta"
        formTitle="Request a recommendation"
        formSubtitle="One short form. A real advisor replies."
        secondaryTo="/fleet"
        secondaryLabel="Browse the fleet"
      />
    </>
  );
}
