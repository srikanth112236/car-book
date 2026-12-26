export type HandoverMode = 'owner_delivers' | 'customer_pickup';

export const RENTAL_REQUEST_TTL_MS = 3 * 60 * 1000;

export type RentalRequestDraft = {
  rideId?: string;
  pickupLat: string;
  pickupLng: string;
  pickupLabel: string;
  dropLat?: string;
  dropLng?: string;
  dropLabel?: string;
  vehicleClass: string;
  rentalPackageCode: string;
  handoverMode: HandoverMode;
  pkgLabel?: string;
  totalPaise?: number;
  createdAtMs: number;
};

const draftByRideId = new Map<string, RentalRequestDraft>();
let dismissedNotFoundRideId: string | null = null;

export function saveRentalRequestDraft(rideId: string, draft: RentalRequestDraft) {
  if (!rideId) return;
  draftByRideId.set(rideId, { ...draft, rideId });
}

export function getRentalRequestDraft(rideId?: string): RentalRequestDraft | undefined {
  if (!rideId) return undefined;
  return draftByRideId.get(rideId);
}

export function dismissNotFoundRental(rideId: string) {
  dismissedNotFoundRideId = rideId;
}

export function isNotFoundRentalDismissed(rideId?: string): boolean {
  return Boolean(rideId && dismissedNotFoundRideId === rideId);
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

export type RentalSnapshot = {
  packageCode?: string;
  packageId?: string;
  label?: string;
  includedHours?: number;
  includedMinutes?: number;
  includedKm?: number;
  basePackagePaise?: number;
  baseFarePaise?: number;
  extraKmPaise?: number;
  extraKmRatePaise?: number;
  extraMinPaise?: number;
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

export function handoverModeLabel(mode?: string): string {
  if (mode === 'customer_pickup') return 'Customer Pickup';
  return 'Owner Delivers';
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
