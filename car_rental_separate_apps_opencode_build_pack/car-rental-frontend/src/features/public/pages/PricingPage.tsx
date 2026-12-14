import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FAQS } from '../data';
import { publicApi } from '../api/publicApi';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem } from '../components/primitives';
import { RateBuilderHero } from '../components/UniqueHeroes';
import { PricingCard } from '../components/PricingCard';
import {
  ComparisonTable,
  CoverageSection,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  ValueGrid,
} from '../components/PublicSections';

const ADD_ONS = [
  { name: 'Additional driver', price: '₹499 / day', note: 'Verified and added to the agreement.' },
  { name: 'Zero-excess insurance', price: '₹799 / day', note: 'Removes the standard damage excess.' },
  { name: 'Child seat', price: '₹299 / day', note: 'ISOFIX-compatible, sanitised.' },
  { name: 'Outstation permit', price: 'At cost', note: 'Inter-state permits arranged by us.' },
  { name: 'Doorstep delivery', price: 'Free within 10 km', note: 'Beyond 10 km, ₹30 / km.' },
  { name: 'Extra km pack', price: '₹8 / km', note: 'Pre-purchase at a discount for long trips.' },
];

export function PricingPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['public-pricing'],
    queryFn: () => publicApi.listPricing(),
  });

  const plans = data?.data ?? [];

  return (
    <>
      <RateBuilderHero plans={plans} />


      <section className="pub-section-tight" id="plans">
        <div className="pub-container">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading
              eyebrow="Live rate card"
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
              <Link to="/contact" className="pub-btn pub-btn-ghost">
                Need a custom quote?
                <PubIcon name="arrow" size={17} />
              </Link>
            </Reveal>
          </div>

          {isLoading && (
            <div className="mt-12 grid gap-5 lg:grid-cols-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="pub-plan-skeleton" />
              ))}
            </div>
          )}

          {isError && (
            <div className="pub-empty mt-10">
              <p className="text-lg font-extrabold">Pricing is taking a moment.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                We could not load the live plans. Send an enquiry and we will quote you directly.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-primary mt-6">
                Get a quote
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          )}

          {!isLoading && !isError && plans.length === 0 && (
            <div className="pub-empty mt-10">
              <p className="text-lg font-extrabold">Plans are being updated.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                Our team is refreshing the rate card. Tell us what you need and we will quote you personally.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-primary mt-6">
                Request a quote
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          )}

          {!isLoading && !isError && plans.length > 0 && (
            <Stagger className="mt-12 grid gap-5 lg:grid-cols-3">
              {plans.map((plan) => (
                <StaggerItem key={plan._id}>
                  <PricingCard plan={plan} />
                </StaggerItem>
              ))}
            </Stagger>
          )}

          <p className="mt-6 text-center text-xs text-[var(--pub-ink-mute)]">
            All rates exclusive of GST. Refundable security deposit applies. Fuel, tolls and challans are billed to the
            customer.
          </p>
        </div>
      </section>

      <ValueGrid
        eyebrow="What's included"
        title={
          <>
            The baseline
            <br />
            <span className="pub-teal">behind every rate.</span>
          </>
        }
        body="Some things should never be an upsell. These are part of the standard service."
        values={[
          { icon: 'shield', title: 'Insurance', body: 'Comprehensive cover on every vehicle, with an optional zero-excess upgrade.' },
          { icon: 'clock', title: '24/7 support', body: 'A human on call for breakdowns, changes and late-night questions.' },
          { icon: 'spark', title: 'Prepared car', body: 'Detailed, fuelled and inspected before it reaches you.' },
          { icon: 'gauge', title: 'Written quote', body: 'The approved quote is the amount you pay. No counter surprises.' },
          { icon: 'refresh', title: 'Flexible changes', body: 'Adjust dates or extend a trip subject to availability.' },
          { icon: 'key', title: 'Digital handover', body: 'Checklist, photos and odometer captured at pickup and return.' },
        ]}
      />

      <ImageTextSection
        eyebrow="No surprises"
        title={
          <>
            A price you can
            <br />
            <span className="pub-gold">plan around.</span>
          </>
        }
        body="The biggest rental complaint is not the rate. It is the extra charge that appears after the car comes back. Our quote states the inclusions, the deposit and the fuel policy before you confirm."
        points={[
          'Fuel policy stated before booking',
          'Deposit and refund timeline in writing',
          'Extra-km and late-return rates upfront',
          'Tolls, parking and challans clearly assigned',
        ]}
        image="https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A transparent invoice and payment review"
        badge="Fixed, itemised quotes"
        ctaTo="/contact"
        ctaLabel="Ask for a sample quote"
      />

      <section className="pub-section">
        <div className="pub-container grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
          <div className="lg:sticky lg:top-28">
            <SectionHeading
              eyebrow="Add-ons"
              title={
                <>
                  Only pay for
                  <br />
                  <span className="pub-teal">what you need.</span>
                </>
              }
              body="Every add-on is optional, priced individually and shown on your quote before you confirm."
            />
            <Reveal delay={0.15}>
              <div className="pub-card mt-8">
                <p className="text-sm font-bold">Corporate or long-term?</p>
                <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">
                  Volume pricing, consolidated billing and a dedicated account manager are available from five
                  vehicles or twenty bookings a month.
                </p>
                <Link to="/contact" className="pub-btn pub-btn-ghost pub-btn-sm mt-4">
                  Talk to sales
                  <PubIcon name="arrow" size={15} />
                </Link>
              </div>
            </Reveal>
          </div>

          <Reveal>
            <div className="pub-table-wrap">
              <table className="pub-table">
                <thead>
                  <tr>
                    <th>Add-on</th>
                    <th>Price</th>
                    <th className="hidden sm:table-cell">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {ADD_ONS.map((item) => (
                    <tr key={item.name}>
                      <td className="font-semibold">{item.name}</td>
                      <td className="whitespace-nowrap font-bold text-[var(--pub-gold)]">{item.price}</td>
                      <td className="hidden text-xs text-[var(--pub-ink-soft)] sm:table-cell">{item.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Reveal>
        </div>
      </section>

      <JourneySteps
        eyebrow="From quote to keys"
        title={
          <>
            Four steps.
            <br />
            <span className="pub-teal">No deposit to get a quote.</span>
          </>
        }
        body="A fixed quote first. You only pay when the car and dates are confirmed."
        steps={[
          { step: '01', icon: 'phone', title: 'Share the journey', body: 'Dates, route, passengers and car preference.' },
          { step: '02', icon: 'gauge', title: 'Receive a quote', body: 'A fixed, itemised quote valid for 48 hours.' },
          { step: '03', icon: 'shield', title: 'Verify and pay', body: 'Documents, deposit and payment completed online.' },
          { step: '04', icon: 'key', title: 'Handover', body: 'Doorstep delivery with a digital checklist and walkthrough.' },
        ]}
      />

      <ComparisonTable
        eyebrow="Plan comparison"
        title={
          <>
            Pick the plan
            <br />
            <span className="pub-gold">that fits the month.</span>
          </>
        }
        body="Indicative starting points. The live plan cards above carry the current rates."
        columns={['Plan', 'Best for', 'What is included', 'Starting at']}
        rows={[
          ['City', 'Everyday self-drive', 'Insurance, city km, roadside cover', '₹3,499 / day'],
          ['Executive', 'Chauffeur-driven travel', 'Verified chauffeur, city fuel, flight tracking', '₹14,999 / day'],
          ['Subscribe', 'A car without ownership', 'Insurance, servicing, monthly swap', '₹34,999 / month'],
        ]}
      />

      <OutcomeGrid
        eyebrow="Who it is for"
        title={
          <>
            Different months,
            <br />
            <span className="pub-teal">different needs.</span>
          </>
        }
        body="The same fleet can be a weekend car, an executive desk or a second family vehicle."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=80',
            alt: 'A compact car for city use',
            title: 'The occasional driver',
            body: 'A day rate when you need a car for a meeting, an airport run or a weekend out of town.',
            to: '/contact?service=Self-Drive%20Rentals',
            cta: 'Book a day car',
          },
          {
            image:
              'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1000&q=80',
            alt: 'A luxury car with a chauffeur',
            title: 'The executive traveller',
            body: 'A chauffeur-driven car for leadership travel, guest pickups and days when driving is not the job.',
            to: '/contact?service=Chauffeur%20%26%20Executive',
            cta: 'Book a chauffeur',
          },
          {
            image:
              'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1000&q=80',
            alt: 'An electric car on subscription',
            title: 'The subscription household',
            body: 'One monthly payment, insurance and servicing included, and a model swap when life changes.',
            to: '/contact?service=Car%20Subscriptions',
            cta: 'Explore subscriptions',
          },
        ]}
      />

      <CoverageSection
        eyebrow="Where the rate applies"
        title={
          <>
            City limits,
            <br />
            <span className="pub-teal">and beyond.</span>
          </>
        }
        body="Doorstep delivery within city limits. Outstation permits, inter-city drops and multi-day trips quoted separately."
      />

      <FaqSection
        eyebrow="Pricing questions"
        title={
          <>
            The money
            <br />
            <span className="pub-teal">questions.</span>
          </>
        }
        body="Deposits, fuel, GST, cancellations and extra kilometres — answered."
        faqs={FAQS.slice(0, 5)}
      />

      <LeadCtaSection
        eyebrow="Get an exact number"
        title={
          <>
            Your quote in
            <br />
            <span className="pub-gradient-text">15 minutes.</span>
          </>
        }
        body="Dates, route, car preference — that is all we need. You will receive a fixed, itemised quote valid for 48 hours."
        points={[
          'No deposit required to get a quote',
          'Fixed quote valid for 48 hours',
          'Free cancellation up to 24 hours before pickup',
        ]}
        source="pricing-final-cta"
        formTitle="Request a fixed quote"
        formSubtitle="No deposit required to get a quote."
        secondaryTo="/fleet"
        secondaryLabel="Browse the fleet"
      />
    </>
  );
}
