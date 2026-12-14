import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { FAQS, VEHICLES } from '../data';
import { PubIcon, Reveal, Stagger, StaggerItem } from '../components/primitives';
import { ShowroomHero } from '../components/UniqueHeroes';
import { FleetTile } from '../components/FleetTile';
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

const CATEGORIES = ['All', 'Sedan', 'SUV', 'Luxury', 'Electric', 'Tempo'] as const;

export function FleetPage() {
  const [params, setParams] = useSearchParams();
  const active = params.get('category') ?? 'All';

  const vehicles = useMemo(() => {
    const list = active === 'All' ? VEHICLES : VEHICLES.filter((vehicle) => vehicle.category === active);
    return [...list].sort((a, b) => a.pricePerDay - b.pricePerDay);
  }, [active]);

  const setCategory = (category: string) => {
    const next = new URLSearchParams(params);
    if (category === 'All') next.delete('category');
    else next.set('category', category);
    setParams(next, { replace: true });
  };

  return (
    <>
      <ShowroomHero vehicles={VEHICLES} />


      <ImageTextSection
        eyebrow="Fleet standard"
        title={
          <>
            Every car leaves
            <br />
            <span className="pub-teal">the same way.</span>
          </>
        }
        body="A fixed service calendar, a 42-point pre-handover inspection and a proper clean between trips. The category changes; the standard does not."
        points={[
          '42-point inspection before every handover',
          'Service and insurance dates tracked per car',
          'Interior and exterior detailing between trips',
          'Digital photos and odometer at pickup',
        ]}
        image="https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A WheelHouse car being inspected before handover"
        badge="Inspected, not just cleaned"
        ctaTo="/about"
        ctaLabel="Our operating standard"
      />

      <section className="pub-section" id="fleet-grid">
        <div className="pub-container">
          <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="pub-filters" role="tablist" aria-label="Filter fleet by category">
              {CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={active === category}
                  className={`pub-filter ${active === category ? 'pub-filter-active' : ''}`}
                  onClick={() => setCategory(category)}
                >
                  {category}
                </button>
              ))}
            </div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--pub-ink-mute)]">
              {vehicles.length} car{vehicles.length === 1 ? '' : 's'} available
            </p>
          </div>
          <Stagger className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" delay={0.06}>
            {vehicles.map((vehicle) => (
              <StaggerItem key={vehicle.id}>
                <motion.div layout>
                  <FleetTile vehicle={vehicle} />
                </motion.div>
              </StaggerItem>
            ))}
          </Stagger>

          {vehicles.length === 0 && (
            <div className="pub-empty">
              <p className="text-lg font-extrabold">Nothing in this category right now.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                Tell us what you need and we will source it from our partner network.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-primary mt-6">
                Request a car
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          )}

        </div>
      </section>

      <section className="pub-section-tight">
        <div className="pub-container">
          <Reveal>
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                { icon: 'shield', title: 'Insured & inspected', body: '42-point check before every handover.' },
                { icon: 'fuel', title: 'Fair fuel policy', body: 'Return at the level you received it.' },
                { icon: 'refresh', title: 'Free changes', body: 'Adjust dates up to 24 hours before pickup.' },
              ].map((item) => (
                <div key={item.title} className="pub-mini-card">
                  <span className="pub-icon-tile" style={{ width: 38, height: 38, borderRadius: 11 }}>
                    <PubIcon name={item.icon} size={18} />
                  </span>
                  <h3 className="mt-4 text-sm font-bold">{item.title}</h3>
                  <p className="mt-1.5 text-xs text-[var(--pub-ink-soft)]">{item.body}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      <OutcomeGrid
        eyebrow="Find your fit"
        title={
          <>
            Not sure which
            <br />
            <span className="pub-teal">car to pick?</span>
          </>
        }
        body="Start with the job the car has to do, not the badge. These are the three most common choices."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=80',
            alt: 'A sedan for city driving',
            title: 'City & airport',
            body: 'A sharp sedan or electric hatch for meetings, errands and airport runs. Easy to park, efficient to run.',
            to: '/fleet?category=Sedan',
            cta: 'View sedans',
          },
          {
            image:
              'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80',
            alt: 'An SUV for family travel',
            title: 'Family & outstation',
            body: 'An SUV or tempo traveller with room for luggage, ground clearance and long-distance comfort.',
            to: '/fleet?category=SUV',
            cta: 'View SUVs',
          },
          {
            image:
              'https://images.unsplash.com/photo-1618843479313-40f8afb4b4d8?auto=format&fit=crop&w=1000&q=80',
            alt: 'A luxury sedan for executive travel',
            title: 'Executive & events',
            body: 'A flagship sedan or luxury SUV with a chauffeur for leadership travel, weddings and guest pickups.',
            to: '/fleet?category=Luxury',
            cta: 'View luxury',
          },
        ]}
      />

      <ComparisonTable
        eyebrow="Category guide"
        title={
          <>
            A quick
            <br />
            <span className="pub-gold">comparison.</span>
          </>
        }
        body="Indicative starting rates. Your final quote depends on dates, duration and the specific car."
        columns={['Category', 'Best for', 'Seats', 'From']}
        rows={[
          ['Sedan', 'City, airport, two to three people', '5', '₹3,499 / day'],
          ['SUV', 'Families, luggage, outstation', '5–7', '₹7,999 / day'],
          ['Luxury', 'Executive travel, weddings, guests', '5', '₹18,999 / day'],
          ['Electric', 'City driving, zero-emission trips', '5', '₹6,499 / day'],
          ['Tempo', 'Groups, family holidays, events', '7+', '₹4,999 / day'],
        ]}
      />

      <JourneySteps
        eyebrow="From enquiry to keys"
        title={
          <>
            Four steps to
            <br />
            <span className="pub-teal">the driver's seat.</span>
          </>
        }
        body="We confirm availability before you pay, then deliver the car prepared and documented."
        steps={[
          { step: '01', icon: 'phone', title: 'Tell us the trip', body: 'Dates, route, passengers and the kind of car you want.' },
          { step: '02', icon: 'gauge', title: 'Confirm the car', body: 'We check live availability and send a fixed, itemised quote.' },
          { step: '03', icon: 'shield', title: 'Verify documents', body: 'Licence, identity and deposit completed online before pickup.' },
          { step: '04', icon: 'key', title: 'Doorstep handover', body: 'Digital checklist, photos and a 60-second walkthrough at your address.' },
        ]}
      />

      <CoverageSection
        eyebrow="Delivery coverage"
        title={
          <>
            Your car,
            <br />
            <span className="pub-teal">where you are.</span>
          </>
        }
        body="Doorstep delivery within city limits. Airport meets, hotel deliveries and outstation departures arranged on request."
      />

      <PhotoGallery
        eyebrow="On the road"
        title={
          <>
            Cars in
            <br />
            <span className="pub-gold">their element.</span>
          </>
        }
        body="A few frames from the fleet — city runs, long weekends and the occasional special entrance."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=85',
            alt: 'A performance car on an open road',
            caption: 'Weekend drives',
          },
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=900&q=80',
            alt: 'A car on a city street',
            caption: 'City & airport',
          },
          {
            src: 'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=900&q=80',
            alt: 'An electric car charging',
            caption: 'Electric fleet',
          },
          {
            src: 'https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=900&q=80',
            alt: 'A wedding car decorated with flowers',
            caption: 'Weddings & events',
          },
        ]}
      />

      <FaqSection
        eyebrow="Fleet questions"
        title={
          <>
            Before you
            <br />
            <span className="pub-teal">choose a car.</span>
          </>
        }
        body="Documents, deposits, fuel and outstation rules — the short version."
        faqs={FAQS.slice(1, 5)}
      />

      <LeadCtaSection
        eyebrow="Fleet enquiry"
        title={
          <>
            Looking for something
            <br />
            <span className="pub-gradient-text">specific?</span>
          </>
        }
        body="Tell us the model, dates and city. If it is not in our fleet, our partner network can usually arrange it within a day."
        points={[
          'Live availability confirmed before payment',
          'Fixed quote with inclusions stated upfront',
          'Doorstep delivery across Hyderabad, Bengaluru and Mumbai',
        ]}
        source="fleet-final-cta"
        formTitle="Request a specific car"
        formSubtitle="Send the details and we will confirm availability."
        secondaryTo="/pricing"
        secondaryLabel="See pricing"
      />
    </>
  );
}
