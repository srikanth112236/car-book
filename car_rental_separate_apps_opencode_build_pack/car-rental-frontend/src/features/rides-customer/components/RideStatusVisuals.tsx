import { Bike, Car, CarFront, CarTaxiFront, CheckCircle2, Circle } from 'lucide-react';
import { buildRideProgress } from '../lib/rides-customer-view';
import type { RideView } from '../types';

export function RideVehicleGlyph({
  vehicleClass,
  className = 'h-5 w-5',
}: {
  vehicleClass?: string | null;
  className?: string;
}) {
  if (vehicleClass === 'BIKE') return <Bike className={className} aria-hidden />;
  if (vehicleClass === 'AUTO') return <CarTaxiFront className={className} aria-hidden />;
  if (vehicleClass === 'CAB_SUV') return <CarFront className={className} aria-hidden />;
  return <Car className={className} aria-hidden />;
}

/**
 * Searching/waves state. The animation is purely presentational; no wave
 * number or driver data is invented because the customer ride read model does
 * not expose internal dispatch waves.
 */
export function RideSearchingWaves({ vehicleClass }: { vehicleClass?: string | null }) {
  return (
    <div
      data-testid="ride-searching-waves"
      role="status"
      aria-live="polite"
      className="flex flex-col items-center rounded-2xl border border-brand-500/25 bg-gradient-to-b from-brand-50/80 to-surface px-4 py-6 text-center"
    >
      <div className="relative flex h-36 w-36 items-center justify-center" aria-hidden>
        <span className="absolute inset-0 animate-ping rounded-full border-2 border-brand-500/35 motion-reduce:animate-none [animation-duration:2.2s]" />
        <span className="absolute inset-4 animate-ping rounded-full border-2 border-brand-500/45 motion-reduce:animate-none [animation-delay:0.45s] [animation-duration:2.2s]" />
        <span className="absolute inset-8 animate-ping rounded-full border-2 border-brand-500/60 motion-reduce:animate-none [animation-delay:0.9s] [animation-duration:2.2s]" />
        <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-pop">
          <RideVehicleGlyph vehicleClass={vehicleClass} className="h-6 w-6" />
        </span>
      </div>
      <p className="mt-2 text-base font-bold text-ink">Searching for a nearby driver…</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-soft">
        Waves show that driver search is active. Driver name, vehicle and rating appear only after a driver accepts
        your ride; no placeholder driver data is shown.
      </p>
    </div>
  );
}

const STEP_CLASSES: Record<string, string> = {
  done: 'border-brand-500/40 bg-brand-50 text-brand-800',
  current: 'border-brand-600 bg-brand-600 text-white shadow-card',
  upcoming: 'border-line bg-surface text-ink-mute',
};

export function RideProgressStepper({ ride }: { ride: RideView | null | undefined }) {
  const view = buildRideProgress(ride);
  return (
    <div
      data-testid="ride-progress"
      data-exception={view.exception ? 'true' : 'false'}
      className="rounded-2xl border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-mute">Ride progress</div>
        {view.exception ? (
          <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-amber-800">
            Interrupted — see status and fare snapshot
          </span>
        ) : null}
      </div>
      <ol aria-label="Ride progress" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {view.steps.map((step) => (
          <li
            key={step.key}
            data-testid={`ride-progress-${step.key}`}
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className={`flex min-h-11 items-start gap-2 rounded-xl border px-2.5 py-2 text-[11px] font-bold leading-tight ${STEP_CLASSES[step.state]}`}
          >
            <span className="mt-0.5 shrink-0" aria-hidden>
              {step.state === 'done' ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            </span>
            <span className="min-w-0">{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
