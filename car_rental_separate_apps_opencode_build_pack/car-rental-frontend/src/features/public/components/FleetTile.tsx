import { Link } from 'react-router-dom';
import type { PublicVehicle } from '../data';
import { PubIcon } from './primitives';

export function FleetTile({ vehicle }: { vehicle: PublicVehicle }) {
  return (
    <Link to={`/fleet/${vehicle.id}`} className="block h-full">
      <article className="pub-fleet-card h-full">
        <div className="pub-fleet-media">
          {vehicle.badge && <span className="pub-fleet-badge">{vehicle.badge}</span>}
          <img src={vehicle.image} alt={vehicle.name} loading="lazy" />
          <span className="pub-fleet-open">
            View details
            <PubIcon name="arrow" size={14} />
          </span>
        </div>
        <div className="pub-fleet-body">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold tracking-tight">{vehicle.name}</h3>
              <p className="mt-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--pub-ink-mute)]">
                {vehicle.category}
              </p>
            </div>
            <span className="pub-price-pill">
              ₹{vehicle.pricePerDay.toLocaleString('en-IN')}
              <span className="text-[10px] font-semibold text-[var(--pub-ink-mute)]"> /day</span>
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--pub-line)] pt-4">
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
        </div>
      </article>
    </Link>
  );
}
