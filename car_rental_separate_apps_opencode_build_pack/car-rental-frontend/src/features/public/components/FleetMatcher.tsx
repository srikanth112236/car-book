import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { VEHICLES } from '../data';
import { PubIcon, SectionHeading, TiltCard } from './primitives';

const OCCASIONS = [
  {
    id: 'city',
    label: 'City & airport',
    icon: 'plane',
    vehicleId: 'honda-city',
    note: 'Easy to park, efficient and comfortable for two to three people.',
  },
  {
    id: 'family',
    label: 'Family & outstation',
    icon: 'users',
    vehicleId: 'toyota-fortuner',
    note: 'Seven seats, luggage room and the confidence for hill roads.',
  },
  {
    id: 'executive',
    label: 'Executive & events',
    icon: 'briefcase',
    vehicleId: 'mercedes-s-class',
    note: 'A flagship arrival with the option of a verified chauffeur.',
  },
  {
    id: 'electric',
    label: 'Electric city',
    icon: 'refresh',
    vehicleId: 'hyundai-ioniq',
    note: 'Quiet, quick and zero-emission for city days and airport runs.',
  },
] as const;

export function FleetMatcher() {
  const [active, setActive] = useState<(typeof OCCASIONS)[number]['id']>('city');
  const occasion = OCCASIONS.find((item) => item.id === active) ?? OCCASIONS[0];
  const vehicle = useMemo(
    () => VEHICLES.find((item) => item.id === occasion.vehicleId) ?? VEHICLES[0],
    [occasion.vehicleId],
  );

  return (
    <section className="pub-section pub-section-tight">
      <div className="pub-container">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="Find your match"
            title={
              <>
                Tell us the trip.
                <br />
                <span className="pub-teal">We will pick the car.</span>
              </>
            }
            body="Choose the occasion. We will show the car most customers pick — and you can request it directly."
          />
          <Link to="/fleet" className="pub-btn pub-btn-ghost">
            Browse all cars
            <PubIcon name="arrow" size={16} />
          </Link>
        </div>

        <div className="pub-match mt-10">
          <div className="pub-match-tabs">
            {OCCASIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={active === item.id ? 'active' : ''}
                onClick={() => setActive(item.id)}
              >
                <PubIcon name={item.icon} size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={vehicle.id}
              className="pub-match-result"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            >
              <TiltCard className="h-full" intensity={4}>
                <div className="pub-match-image">
                  <img src={vehicle.image} alt={vehicle.name} loading="lazy" />
                  {vehicle.badge && <span className="pub-fleet-badge">{vehicle.badge}</span>}
                </div>
              </TiltCard>
              <div className="pub-match-copy">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--pub-ink-mute)]">
                  Best for {occasion.label.toLowerCase()}
                </p>
                <h3 className="pub-h3 mt-2 text-2xl">{vehicle.name}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{occasion.note}</p>

                <div className="mt-4 flex flex-wrap gap-3">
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

                <div className="pub-match-price">
                  <strong>₹{vehicle.pricePerDay.toLocaleString('en-IN')}</strong>
                  <span>/ day onwards</span>
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  <Link to={`/fleet/${vehicle.id}`} className="pub-btn pub-btn-primary pub-btn-sm">
                    View & request
                    <PubIcon name="arrow" size={15} />
                  </Link>
                  <Link
                    to={`/contact?vehicle=${encodeURIComponent(vehicle.id)}&service=Self-Drive%20Rentals`}
                    className="pub-btn pub-btn-ghost pub-btn-sm"
                  >
                    Get a quote
                  </Link>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
