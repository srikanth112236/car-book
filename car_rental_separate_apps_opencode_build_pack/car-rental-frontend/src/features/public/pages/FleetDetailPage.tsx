import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { VEHICLES } from '../data';
import { getFleetDetail } from '../fleetDetails';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem } from '../components/primitives';
import { FleetTile } from '../components/FleetTile';
import {
  ComparisonTable,
  CoverageSection,
  FaqSection,
  JourneySteps,
  LeadCtaSection,
  PhotoGallery,
  TrustStrip,
  ValueGrid,
} from '../components/PublicSections';

const MODES = [
  { id: 'self-drive', label: 'Self-drive', icon: 'key' },
  { id: 'chauffeur', label: 'With chauffeur', icon: 'steering' },
] as const;

type Mode = (typeof MODES)[number]['id'];

export function FleetDetailPage() {
  const { id = '' } = useParams();
  const vehicle = useMemo(() => VEHICLES.find((item) => item.id === id), [id]);
  const detail = useMemo(() => getFleetDetail(id), [id]);
  const [mode, setMode] = useState<Mode>('self-drive');
  const [activeImage, setActiveImage] = useState(0);

  useEffect(() => {
    if (!vehicle) return;
    const timer = window.setTimeout(() => {
      document.title = `${vehicle.name} — self-drive or chauffeur | WheelHouse Mobility`;
      const description = document.querySelector('meta[name="description"]');
      if (description) {
        description.setAttribute(
          'content',
          `${vehicle.name} rental in Hyderabad, Bengaluru and Mumbai. ${detail?.tagline ?? ''} Request a fixed quote with self-drive or chauffeur options.`,
        );
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [vehicle, detail]);

  if (!vehicle || !detail) {
    return (
      <section className="pub-page-hero">
        <div className="pub-container relative z-10 max-w-3xl">
          <p className="pub-eyebrow">Fleet</p>
          <h1 className="pub-h1 text-[clamp(2.4rem,6vw,4.2rem)]">Car not found.</h1>
          <p className="pub-body mt-5">
            This vehicle may have moved out of the fleet. Browse the current cars or send us the model you need.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/fleet" className="pub-btn pub-btn-primary">
              Back to the fleet
              <PubIcon name="arrow" size={16} />
            </Link>
            <Link to="/contact" className="pub-btn pub-btn-ghost">
              Request a car
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const gallery = detail.gallery.length > 0 ? detail.gallery : [vehicle.image];
  const price = mode === 'chauffeur' ? detail.chauffeurPricePerDay : vehicle.pricePerDay;
  const similar = VEHICLES.filter((item) => item.id !== vehicle.id).slice(0, 3);

  return (
    <>
      <section className="pub-page-hero">
        <div className="pub-hero-grid" />
        <div className="pub-orb pub-orb-teal" style={{ top: '-18%', right: '-4%' }} />
        <div className="pub-container relative z-10">
          <div className="pub-crumbs">
            <Link to="/">Home</Link>
            <span>/</span>
            <Link to="/fleet">Fleet</Link>
            <span>/</span>
            <span className="text-[var(--pub-ink)]">{vehicle.name}</span>
          </div>

          <div className="pub-vehicle-hero">
            <div>
              <div className="pub-vehicle-gallery">
                <div className="pub-vehicle-main" data-gsap="clip">
                  <img src={gallery[activeImage]} alt={`${vehicle.name} — view ${activeImage + 1}`} />
                  {vehicle.badge && <span className="pub-fleet-badge">{vehicle.badge}</span>}
                </div>
                {gallery.length > 1 && (
                  <div className="pub-vehicle-thumbs">
                    {gallery.map((image, index) => (
                      <button
                        key={image}
                        type="button"
                        className={index === activeImage ? 'active' : ''}
                        onClick={() => setActiveImage(index)}
                        aria-label={`View image ${index + 1}`}
                      >
                        <img src={image} alt="" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-8">
                <p className="pub-eyebrow">{vehicle.category}</p>
                <h1 className="pub-h1 text-[clamp(2.3rem,4.4vw,3.8rem)]">{vehicle.name}</h1>
                <p className="pub-body mt-4">{detail.tagline}</p>
              </div>

              <div className="pub-vehicle-specs">
                {[
                  ['users', `${vehicle.seats} seats`],
                  ['gear', vehicle.transmission],
                  ['fuel', vehicle.fuel],
                  ['briefcase', detail.luggage],
                  ['gauge', detail.mileage],
                ].map(([icon, label]) => (
                  <span key={label} className="pub-spec">
                    <PubIcon name={icon} size={15} />
                    {label}
                  </span>
                ))}
              </div>
            </div>

            <aside className="pub-vehicle-book">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--pub-ink-mute)]">
                    From
                  </p>
                  <p className="pub-vehicle-price">
                    ₹{price.toLocaleString('en-IN')}
                    <span>/ day</span>
                  </p>
                </div>
                <span className="pub-tag">{mode === 'chauffeur' ? 'Chauffeur' : 'Self-drive'}</span>
              </div>

              <div className="pub-mode-switch mt-4">
                {MODES.map((item) => {
                  const available = item.id === 'chauffeur' ? detail.chauffeur : detail.selfDrive;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!available}
                      className={mode === item.id ? 'active' : ''}
                      onClick={() => setMode(item.id)}
                    >
                      <PubIcon name={item.icon} size={15} />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 space-y-2 text-xs text-[var(--pub-ink-soft)]">
                <p className="pub-check">
                  <PubIcon name="check" size={14} />
                  {mode === 'chauffeur'
                    ? 'Verified chauffeur, fuel within city limits, flight tracking'
                    : 'Digital check-in, unlimited city kilometres, doorstep delivery'}
                </p>
                <p className="pub-check">
                  <PubIcon name="check" size={14} />
                  Comprehensive insurance and 24/7 roadside cover
                </p>
                <p className="pub-check">
                  <PubIcon name="check" size={14} />
                  Fixed, itemised quote before payment
                </p>
              </div>

              <a href="#book" className="pub-btn pub-btn-primary mt-5 w-full">
                Request this car
                <PubIcon name="arrow" size={16} />
              </a>
              <a href="tel:+919000012345" className="pub-btn pub-btn-ghost mt-2 w-full">
                <PubIcon name="phone" size={15} />
                Call the booking desk
              </a>
              <p className="mt-3 text-center text-[10px] text-[var(--pub-ink-mute)]">
                Availability confirmed before payment. Deposit applies.
              </p>
            </aside>
          </div>
        </div>
      </section>

      <TrustStrip
        items={['Self-drive or chauffeur', '42-point inspection', 'Comprehensive insurance', 'Doorstep delivery', '24/7 support', 'Fixed quote']}
      />

      <section className="pub-section-tight">
        <div className="pub-container">
          <div className="pub-vehicle-spec-grid">
            {[
              ['Engine', detail.engine],
              ['Mileage / range', detail.mileage],
              ['Fuel tank / charging', detail.fuelTank ?? '—'],
              ['Luggage', detail.luggage],
              ['Seats', `${vehicle.seats}`],
              ['Transmission', vehicle.transmission],
            ].map(([label, value]) => (
              <div key={label} className="pub-mini-card">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--pub-ink-mute)]">
                  {label}
                </p>
                <p className="mt-1 text-sm font-extrabold text-[var(--pub-ink)]">{value}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="pub-section-tight">
        <div className="pub-container grid gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          <div>
            <SectionHeading
              eyebrow="About this car"
              title={
                <>
                  What it is
                  <br />
                  <span className="pub-teal">good at.</span>
                </>
              }
              body={detail.description}
            />
            <div className="mt-7 grid gap-2 sm:grid-cols-2">
              {detail.features.map((feature) => (
                <p key={feature} className="pub-check text-sm">
                  <PubIcon name="check" size={15} />
                  {feature}
                </p>
              ))}
            </div>
          </div>
          <Reveal>
            <div className="pub-card p-6">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--pub-ink-mute)]">
                Ideal for
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {detail.idealFor.map((item) => (
                  <span key={item} className="pub-tag">
                    {item}
                  </span>
                ))}
              </div>
              <div className="mt-6 border-t border-[var(--pub-line)] pt-5">
                <p className="text-sm font-extrabold">Not sure if this is the right car?</p>
                <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">
                  Tell us the route, passengers and luggage. The booking desk will recommend the right category — even
                  if it is a different car.
                </p>
                <Link to="/contact?service=Self-Drive%20Rentals" className="pub-btn pub-btn-ghost pub-btn-sm mt-4">
                  Ask an advisor
                  <PubIcon name="arrow" size={15} />
                </Link>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <ComparisonTable
        eyebrow="Self-drive or chauffeur?"
        title={
          <>
            Two ways to
            <br />
            <span className="pub-teal">use this car.</span>
          </>
        }
        body="Switch the mode above to see the indicative day rate. The final quote depends on dates and duration."
        columns={['Question', 'Self-drive', 'With chauffeur']}
        rows={[
          ['Who drives', 'You', 'A verified professional chauffeur'],
          ['Best for', 'Freedom, privacy, city errands', 'Airport runs, executive travel, events'],
          ['Price shown', `₹${vehicle.pricePerDay.toLocaleString('en-IN')} / day`, `₹${detail.chauffeurPricePerDay.toLocaleString('en-IN')} / day`],
          ['Fuel', 'Customer pays', 'Included within city limits'],
          ['Ideal group', '1–5 passengers', '1–4 passengers'],
        ]}
      />

      <section className="pub-section-tight">
        <div className="pub-container grid gap-5 md:grid-cols-2">
          <div className="pub-card p-6">
            <span className="pub-icon-tile">
              <PubIcon name="shield" size={20} />
            </span>
            <h2 className="pub-h3 mt-4 text-xl">Included as standard</h2>
            <ul className="mt-4 space-y-2">
              {detail.inclusions.map((item) => (
                <li key={item} className="pub-check text-sm">
                  <PubIcon name="check" size={14} />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="pub-card p-6">
            <span className="pub-icon-tile">
              <PubIcon name="plus" size={20} />
            </span>
            <h2 className="pub-h3 mt-4 text-xl">Optional add-ons</h2>
            <ul className="mt-4 space-y-2">
              {detail.addOns.map((item) => (
                <li key={item} className="pub-check text-sm">
                  <PubIcon name="plus" size={14} />
                  {item}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-[var(--pub-ink-mute)]">
              Add-ons are shown on your quote before you confirm.
            </p>
          </div>
        </div>
      </section>

      <ValueGrid
        eyebrow="Why book this car"
        title={
          <>
            The standard
            <br />
            <span className="pub-gold">behind the keys.</span>
          </>
        }
        body="Every vehicle goes through the same preparation, paperwork and support."
        values={[
          { icon: 'shield', title: 'Inspected', body: 'A 42-point check before every handover.' },
          { icon: 'spark', title: 'Detailed', body: 'Cleaned and prepared between every trip.' },
          { icon: 'key', title: 'Digital handover', body: 'Checklist, photos and odometer captured at pickup.' },
          { icon: 'phone', title: 'Human support', body: 'A 24/7 desk that can dispatch help.' },
          { icon: 'gauge', title: 'Clear quote', body: 'Inclusions, deposit and fuel policy stated upfront.' },
          { icon: 'refresh', title: 'Flexible', body: 'Change or extend subject to availability.' },
        ]}
      />

      <JourneySteps
        eyebrow="From enquiry to keys"
        title={
          <>
            Four steps.
            <br />
            <span className="pub-teal">No showroom visit.</span>
          </>
        }
        body="We confirm live availability and send a fixed quote before you pay."
        steps={[
          { step: '01', icon: 'phone', title: 'Send the request', body: 'Dates, pickup point and whether you want a chauffeur.' },
          { step: '02', icon: 'gauge', title: 'Get a quote', body: 'A fixed, itemised quote with the car, inclusions and deposit.' },
          { step: '03', icon: 'shield', title: 'Verify online', body: 'Licence, identity and payment completed before pickup.' },
          { step: '04', icon: 'key', title: 'Handover', body: 'Doorstep delivery with a digital checklist and walkthrough.' },
        ]}
      />

      <PhotoGallery
        eyebrow="Gallery"
        title={
          <>
            A closer
            <br />
            <span className="pub-gold">look.</span>
          </>
        }
        body={`${vehicle.name} — interior and exterior views. Images are representative of the category.`}
        images={gallery.map((src, index) => ({
          src,
          alt: `${vehicle.name} view ${index + 1}`,
          caption: index === 0 ? vehicle.name : `Interior / detail`,
        }))}
      />

      <section className="pub-section">
        <div className="pub-container">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeading
              eyebrow="Similar cars"
              title={
                <>
                  Other cars
                  <br />
                  <span className="pub-teal">worth considering.</span>
                </>
              }
              body="Compare categories or ask the booking desk for a recommendation."
            />
            <Link to="/fleet" className="pub-btn pub-btn-ghost">
              View all cars
              <PubIcon name="arrow" size={16} />
            </Link>
          </div>
          <Stagger className="mt-10 grid gap-5 md:grid-cols-3">
            {similar.map((item) => (
              <StaggerItem key={item.id}>
                <FleetTile vehicle={item} />
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </section>

      <CoverageSection
        eyebrow="Delivery coverage"
        title={
          <>
            Delivered to
            <br />
            <span className="pub-teal">your door.</span>
          </>
        }
        body="Doorstep delivery within city limits. Airport meets, hotel handovers and outstation departures arranged on request."
      />

      <FaqSection
        eyebrow="Good to know"
        title={
          <>
            Before you
            <br />
            <span className="pub-teal">book this car.</span>
          </>
        }
        body="A few answers specific to this category."
        faqs={[
          {
            q: `Can I choose self-drive or a chauffeur for the ${vehicle.name}?`,
            a: detail.selfDrive && detail.chauffeur
              ? 'Yes. Both modes are available subject to driver availability. The price shown updates when you switch the mode.'
              : detail.chauffeur
                ? 'This car is offered with a chauffeur only.'
                : 'This car is offered for self-drive only.',
          },
          {
            q: 'Is the price shown the final price?',
            a: 'It is the indicative starting day rate. Your final quote depends on dates, duration, delivery location and any add-ons. The quote is fixed in writing before you pay.',
          },
          {
            q: 'What documents do I need?',
            a: 'A valid driving licence, a government-issued ID and a payment method for the refundable security deposit. For chauffeur bookings, the driver handles the vehicle.',
          },
          {
            q: 'Can I take this car outstation?',
            a: 'Yes, subject to availability and an outstation permit. Tell us the route so we can plan permits, tolls and roadside cover.',
          },
        ]}
      />

      <div id="book" className="scroll-mt-28" />

      <LeadCtaSection
        key={mode}
        eyebrow="Request this car"
        title={
          <>
            {vehicle.name}
            <br />
            <span className="pub-gradient-text">{mode === 'chauffeur' ? 'with a chauffeur.' : 'for self-drive.'}</span>
          </>
        }
        body="The car is pre-selected on this form. Send your dates and pickup point and we will confirm availability with a fixed quote."
        points={[
          'Live availability confirmed before payment',
          'Fixed, itemised quote with inclusions',
          'Doorstep delivery across Hyderabad, Bengaluru and Mumbai',
        ]}
        source={`fleet-detail:${vehicle.id}:${mode}`}
        defaultTripType={mode === 'chauffeur' ? 'With chauffeur' : 'Self-drive'}
        defaultVehicle={vehicle.name}
        defaultVehicleCategory={vehicle.category}
        formTitle={`Book the ${vehicle.name}`}
        formSubtitle={mode === 'chauffeur' ? 'Chauffeur selected. Add your dates and pickup point.' : 'Self-drive selected. Add your dates and pickup point.'}
        secondaryTo="/contact?service=Chauffeur%20%26%20Executive"
        secondaryLabel="Need a different car?"
      />
    </>
  );
}

