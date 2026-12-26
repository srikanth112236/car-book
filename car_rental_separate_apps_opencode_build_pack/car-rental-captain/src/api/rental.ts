import { api, newIdempotencyKey } from './client';

export type HandoverMode = 'owner_delivers' | 'customer_pickup';

export type RentalSnapshot = {
  packageId?: string;
  label?: string;
  includedHours?: number;
  includedMinutes?: number;
  includedKm?: number;
  baseFarePaise?: number;
  extraKmRatePaise?: number;
  extraMinRatePaise?: number;
};

export type RentalOdometer = {
  startKm?: number;
  startCapturedAt?: string;
  endKm?: number;
  endCapturedAt?: string;
  drivenKm?: number;
  extraKm?: number;
  extraMinutes?: number;
  overagePaise?: number;
};

export type RentalTimer = {
  startedAt?: string;
  endsAt?: string;
  pausedAt?: string;
  includedMinutes?: number;
};

export type RentalPreference = {
  acceptsHourlyRentals: boolean;
};

export function getRentalPreference(): Promise<RentalPreference> {
  return api<RentalPreference>('/rider/rides/rental-preference');
}

export function setRentalPreference(acceptsHourlyRentals: boolean): Promise<RentalPreference> {
  return api<RentalPreference>('/rider/rides/rental-preference', {
    method: 'PATCH',
    idempotencyKey: newIdempotencyKey(),
    body: { acceptsHourlyRentals },
  });
}

export function setRentalHandover(rideId: string, handoverMode: HandoverMode): Promise<unknown> {
  return api(`/rider/rides/${rideId}/rental/handover`, {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: { handoverMode },
  });
}

export function recordRentalStartOdometer(rideId: string, startKm: number): Promise<unknown> {
  return api(`/rider/rides/${rideId}/rental/start-odometer`, {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: { startKm },
  });
}

export function recordRentalEndOdometer(rideId: string, endKm: number): Promise<unknown> {
  return api(`/rider/rides/${rideId}/rental/end-odometer`, {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: { endKm },
  });
}

export function formatMinutesLabel(totalMin: number): string {
  const m = Math.max(0, Math.floor(totalMin));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

export function computeRentalClock(params: {
  timer?: RentalTimer;
  startedAt?: string;
  includedMinutes?: number;
  nowMs: number;
}): {
  started: boolean;
  elapsedMin: number;
  remainingMin: number;
  overMin: number;
  isOver: boolean;
  elapsedLabel: string;
  remainingLabel: string;
} {
  const anchorStart = params.timer?.startedAt || params.startedAt;
  const fallbackIncluded = Math.max(60, Math.round(params.includedMinutes ?? params.timer?.includedMinutes ?? 60));
  if (!anchorStart) {
    return {
      started: false,
      elapsedMin: 0,
      remainingMin: fallbackIncluded,
      overMin: 0,
      isOver: false,
      elapsedLabel: 'Not started',
      remainingLabel: formatMinutesLabel(fallbackIncluded),
    };
  }
  const startMs = new Date(anchorStart).getTime();
  const endsMs = params.timer?.endsAt
    ? new Date(params.timer.endsAt).getTime()
    : startMs + fallbackIncluded * 60000;
  const elapsedMin = Math.max(0, Math.floor((params.nowMs - startMs) / 60000));
  const diffMin = Math.floor((endsMs - params.nowMs) / 60000);
  const remainingMin = Math.max(0, diffMin);
  const overMin = diffMin < 0 ? Math.abs(diffMin) : 0;
  return {
    started: true,
    elapsedMin,
    remainingMin,
    overMin,
    isOver: overMin > 0,
    elapsedLabel: formatMinutesLabel(elapsedMin),
    remainingLabel: overMin > 0 ? `+${formatMinutesLabel(overMin)} over` : `${formatMinutesLabel(remainingMin)} left`,
  };
}
