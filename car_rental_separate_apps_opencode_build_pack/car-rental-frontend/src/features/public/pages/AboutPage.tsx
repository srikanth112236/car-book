import { Link } from 'react-router-dom';
import { Parallax, PubIcon, Reveal, SectionHeading, Stagger, StaggerItem } from '../components/primitives';
import { FAQS } from '../data';
import { TimelineHero } from '../components/UniqueHeroes';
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

const VALUES = [
  {
    icon: 'shield',
    title: 'Maintenance is non-negotiable',
    body: 'A car that is not safe does not leave the yard. Every vehicle follows a fixed service calendar and a 42-point pre-handover inspection.',
  },
  {
    icon: 'gauge',
    title: 'Prices should be boring',
    body: 'No surge at the counter, no mystery fees, no fuel penalty invented on return. The quote is the bill.',
  },
  {
    icon: 'phone',
    title: 'Answer the phone',
    body: 'A 24/7 desk staffed by people who can actually solve things — not a chatbot loop with a ticket number.',
  },
  {
    icon: 'users',
    title: 'Treat the driver well',
    body: 'Verified, fairly paid and properly rested chauffeurs deliver better journeys. It is that simple.',
  },
];

const MILESTONES = [
  { year: '2019', title: 'Six cars, one city', body: 'Started in Hyderabad with six sedans and a promise: handover in under ten minutes.' },
  { year: '2021', title: 'Chauffeur division', body: 'Added verified chauffeurs and corporate accounts after demand from existing customers.' },
  { year: '2023', title: 'Bengaluru & Mumbai', body: 'Expanded to two more cities with the same operating standard and central support desk.' },
  { year: '2025', title: 'Subscriptions launch', body: 'All-inclusive monthly plans with free model swaps and doorstep servicing.' },
];

export function AboutPage() {
  return (
    <>
      <TimelineHero />


      <section className="pub-section-tight">
        <div className="pub-container grid gap-12 lg:grid-cols-[1fr_1fr] lg:items-center">
          <Reveal>
            <Parallax speed={0.16}>
              <div className="pub-about-photo">
                <img
                  src="https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1100&q=85"
                  alt="A WheelHouse car ready for a journey"
                  loading="lazy"
                />
              </div>
            </Parallax>
          </Reveal>
          <div>
            <SectionHeading
              eyebrow="The promise"
              title={
                <>
                  A travel partner,
                  <br />
                  <span className="pub-teal">not a marketplace.</span>
                </>
              }
              body="We are not a listing site that disappears after the payment. The same team that answers your first call owns the handover, the support line and the final invoice. That continuity is the product."
            />
            <div className="mt-7 space-y-3">
              {[
                'One accountable team from enquiry to return',
                'Clear pricing with no counter surprises',
                'Cars prepared for the journey, not just cleaned',
                'Support that can actually solve the problem',
              ].map((point) => (
                <p key={point} className="pub-check">
                  <PubIcon name="check" size={16} />
                  {point}
                </p>
              ))}
            </div>
            <Link to="/contact" className="pub-btn pub-btn-primary mt-7">
              Talk to the team
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-container grid gap-14 lg:grid-cols-[1fr_1fr] lg:items-center">
          <div>
            <SectionHeading
              eyebrow="What we believe"
              title={
                <>
                  Reliability is a
                  <br />
                  <span className="pub-teal">design decision.</span>
                </>
              }
              body="Anyone can list a car. The hard part is making sure it is clean, insured, fuelled, delivered on time and supported when something goes wrong. That is the actual product."
            />
            <Reveal delay={0.15}>
              <div className="mt-8 space-y-3">
                {[
                  'Every car inspected against a 42-point checklist',
                  'Verified, background-checked chauffeurs',
                  'Fixed quotes with no post-rental surprises',
                  'A support desk that answers in under 60 seconds',
                ].map((point) => (
                  <p key={point} className="pub-check">
                    <PubIcon name="check" size={16} />
                    {point}
                  </p>
                ))}
              </div>
            </Reveal>
          </div>

          <Stagger className="grid gap-4 sm:grid-cols-2">
            {VALUES.map((value) => (
              <StaggerItem key={value.title}>
                <div className="pub-card h-full">
                  <span className="pub-icon-tile">
                    <PubIcon name={value.icon} size={21} />
                  </span>
                  <h3 className="mt-5 text-sm font-bold">{value.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">{value.body}</p>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </section>

      <OutcomeGrid
        eyebrow="How we help"
        title={
          <>
            Different customers,
            <br />
            <span className="pub-teal">one standard.</span>
          </>
        }
        body="A weekend driver, a family on a long trip and a corporate travel desk all need the same things: a clean car, a clear price and someone who answers."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1000&q=80',
            alt: 'A driver on a city road',
            title: 'Individuals',
            body: 'A car for the meeting, the airport run or the weekend. Booked in minutes, delivered to the door.',
            to: '/services',
            cta: 'Explore services',
          },
          {
            image:
              'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80',
            alt: 'An SUV packed for a family trip',
            title: 'Families',
            body: 'Space, child-seat options and outstation support for the trips where the journey is the point.',
            to: '/fleet?category=SUV',
            cta: 'View family cars',
          },
          {
            image:
              'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate reception desk',
            title: 'Corporate teams',
            body: 'Guest travel, executive cars and employee mobility with consolidated billing and cost-centre reports.',
            to: '/contact?service=Corporate%20Mobility',
            cta: 'Talk to sales',
          },
        ]}
      />

      <ImageTextSection
        eyebrow="Operations"
        title={
          <>
            The unglamorous work
            <br />
            <span className="pub-gold">behind a good rental.</span>
          </>
        }
        body="A car is only as reliable as the checklist behind it. We track service dates, insurance, permits, tyres and cleanliness before a customer ever sees the keys."
        points={[
          'Fixed service calendar per vehicle',
          'Insurance and permit expiry alerts',
          'Odometer, fuel and photo record at every handover',
          'A central team reviewing branch standards',
        ]}
        image="https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A car inspected in a clean workshop"
        badge="Prepared before every trip"
        ctaTo="/fleet"
        ctaLabel="See the fleet"
      />

      <JourneySteps
        eyebrow="How we work"
        title={
          <>
            A simple loop,
            <br />
            <span className="pub-teal">repeated well.</span>
          </>
        }
        body="The same four steps apply to a one-day rental, a corporate account and a monthly subscription."
        steps={[
          { step: '01', icon: 'phone', title: 'Listen', body: 'Understand the journey, the people and the constraints before recommending a car.' },
          { step: '02', icon: 'gauge', title: 'Quote', body: 'Give a fixed, itemised number with the inclusions and deposit stated clearly.' },
          { step: '03', icon: 'shield', title: 'Prepare', body: 'Service, clean, inspect, document and deliver the right car on time.' },
          { step: '04', icon: 'refresh', title: 'Stay', body: 'Support the trip, close the invoice and learn from every handover.' },
        ]}
      />

      <ComparisonTable
        eyebrow="The difference"
        title={
          <>
            What a reliable
            <br />
            <span className="pub-gold">partner changes.</span>
          </>
        }
        body="A comparison of the parts customers actually feel."
        columns={['Moment', 'Typical rental', 'WheelHouse']}
        rows={[
          ['Quote', 'Rate plus extras discovered later', 'Fixed, itemised quote before payment'],
          ['Car condition', 'Clean enough to hand over', 'Serviced, inspected and documented'],
          ['Handover', 'Counter queue and paperwork', 'Doorstep delivery and digital checklist'],
          ['Support', 'Call centre ticket number', 'A team that can dispatch help'],
          ['Invoice', 'Reconciled after the trip', 'Clear deposit and refund timeline'],
        ]}
      />

      <section className="pub-section-tight">
        <div className="pub-container">
          <SectionHeading
            eyebrow="The journey"
            title={
              <>
                Six cars to a
                <br />
                <span className="pub-gold">multi-city fleet.</span>
              </>
            }
            body="A short history of the decisions that shaped how we operate today."
          />
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {MILESTONES.map((milestone, index) => (
              <Reveal key={milestone.year} delay={index * 0.08}>
                <div className="pub-card h-full">
                  <p className="font-mono text-xs font-bold tracking-[0.16em] text-[var(--pub-teal)]">
                    {milestone.year}
                  </p>
                  <h3 className="mt-3 text-base font-bold">{milestone.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">{milestone.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <CoverageSection
        eyebrow="Our cities"
        title={
          <>
            Local teams,
            <br />
            <span className="pub-teal">one operating standard.</span>
          </>
        }
        body="Each city has its own delivery coverage and airport routine, backed by the same central support desk."
      />

      <PhotoGallery
        eyebrow="Behind the scenes"
        title={
          <>
            The work behind
            <br />
            <span className="pub-gold">the keys.</span>
          </>
        }
        body="Handovers, inspections and the small details that decide whether a trip feels effortless."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1521737604893-d14cc237f11d?auto=format&fit=crop&w=1200&q=85',
            alt: 'The WheelHouse team working together',
            caption: 'The operations team',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A car being serviced',
            caption: 'Workshop & inspection',
          },
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=900&q=80',
            alt: 'A handover on a city street',
            caption: 'Doorstep handover',
          },
          {
            src: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=900&q=80',
            alt: 'A support team taking a call',
            caption: '24/7 support desk',
          },
        ]}
      />

      <FaqSection
        eyebrow="About WheelHouse"
        title={
          <>
            The questions
            <br />
            <span className="pub-teal">we hear most.</span>
          </>
        }
        body="How we work, what we cover and what to expect before you book."
        faqs={FAQS.slice(0, 4)}
      />

      <LeadCtaSection
        eyebrow="Work with us"
        title={
          <>
            Experience the standard
            <br />
            <span className="pub-gradient-text">for yourself.</span>
          </>
        }
        body="One booking is usually enough to tell the difference. Start with a city drive or an airport transfer."
        points={[
          'A real advisor from first call to return',
          'Fixed quote and clear deposit timeline',
          'Doorstep delivery in three cities',
        ]}
        source="about-final-cta"
        formTitle="Talk to the team"
        formSubtitle="Tell us what you need. We will reply with a fixed quote."
        secondaryTo="/fleet"
        secondaryLabel="Browse the fleet"
      />
    </>
  );
}
