/**
 * Pure repeat-booking / route helpers (Phase 1).
 *
 * - reverse route endpoint swap (`pickup <-> drop`)
 * - customer confirm-screen prefill params for 1-tap Rebook / Return Trip
 * - 5-dot discount stamp card state for rides 1..5 (eligible 1st/3rd/5th)
 *
 * No I/O; safe to share with API tests and mobile view helpers later.
 */

export interface RebookGeoPoint {
  lat: number;
  lng: number;
  label?: string;
  addressLabel?: string;
  pincode?: string;
}

export interface RebookRoute {
  pickup: RebookGeoPoint;
  drop: RebookGeoPoint;
  vehicleType?: string;
  vehicleClass?: string;
  estimatedFarePaise?: number;
}

export type RebookMode = 'last' | 'reverse';

export const DEFAULT_DISCOUNT_STAMP_ORDINALS = [1, 3, 5] as const;
export const DISCOUNT_STAMP_DOT_COUNT = 5;

export function isValidGeoPoint(point: unknown): point is RebookGeoPoint {
  if (!point || typeof point !== 'object') return false;
  const lat = Number((point as RebookGeoPoint).lat);
  const lng = Number((point as RebookGeoPoint).lng);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function clonePoint(point: RebookGeoPoint): RebookGeoPoint {
  return {
    lat: Number(point.lat),
    lng: Number(point.lng),
    ...(point.label !== undefined ? { label: String(point.label) } : {}),
    ...(point.addressLabel !== undefined ? { addressLabel: String(point.addressLabel) } : {}),
    ...(point.pincode !== undefined ? { pincode: String(point.pincode) } : {}),
  };
}

/** Swap pickup and drop while preserving all other route attributes. */
export function swapRouteEndpoints<T extends { pickup: RebookGeoPoint; drop: RebookGeoPoint }>(
  route: T,
): T {
  return {
    ...route,
    pickup: clonePoint(route.drop),
    drop: clonePoint(route.pickup),
  };
}

/** Return the route for `last` (same direction) or `reverse` (drop -> pickup). */
export function routeForRebookMode<T extends { pickup: RebookGeoPoint; drop: RebookGeoPoint }>(
  route: T,
  mode: RebookMode = 'last',
): T {
  const normalized: T = {
    ...route,
    pickup: clonePoint(route.pickup),
    drop: clonePoint(route.drop),
  };
  return mode === 'reverse' ? swapRouteEndpoints(normalized) : normalized;
}

export interface RebookConfirmParams {
  pickupLat: string;
  pickupLng: string;
  pickupLabel: string;
  dropLat: string;
  dropLng: string;
  dropLabel: string;
  vehicleClass?: string;
  vehicleType?: string;
  scheduledAt?: string;
}

function pointLabel(point: RebookGeoPoint, fallback: string): string {
  const label = String(point?.label ?? '').trim();
  if (label) return label;
  const addressLabel = String(point?.addressLabel ?? '').trim();
  return addressLabel || fallback;
}

/** Params compatible with customer `ride/confirm.tsx` query params. */
export function buildRebookConfirmParams(
  route: RebookRoute,
  mode: RebookMode = 'last',
  extra: { scheduledAt?: string } = {},
): RebookConfirmParams {
  const selected = routeForRebookMode(route, mode);
  const vehicleClass = String(selected.vehicleClass ?? selected.vehicleType ?? '').trim();
  return {
    pickupLat: String(selected.pickup.lat),
    pickupLng: String(selected.pickup.lng),
    pickupLabel: pointLabel(selected.pickup, 'Pickup'),
    dropLat: String(selected.drop.lat),
    dropLng: String(selected.drop.lng),
    dropLabel: pointLabel(selected.drop, 'Drop'),
    ...(vehicleClass ? { vehicleClass } : {}),
    ...(selected.vehicleType ? { vehicleType: String(selected.vehicleType) } : {}),
    ...(extra.scheduledAt ? { scheduledAt: extra.scheduledAt } : {}),
  };
}

export interface LastRouteResponse {
  pickup: RebookGeoPoint;
  drop: RebookGeoPoint;
  vehicleType?: string;
  vehicleClass?: string;
  estimatedFarePaise?: number;
  reverseRoute: {
    pickup: RebookGeoPoint;
    drop: RebookGeoPoint;
  };
}

/** Build the `GET /portal/rides/last-route` payload from a completed ride. */
export function buildLastRouteResponse(route: RebookRoute): LastRouteResponse | null {
  if (!isValidGeoPoint(route?.pickup) || !isValidGeoPoint(route?.drop)) return null;
  const pickup = clonePoint(route.pickup);
  const drop = clonePoint(route.drop);
  const vehicleType = String(route.vehicleType ?? route.vehicleClass ?? '').trim();
  const estimatedFare = Number(route.estimatedFarePaise);
  return {
    pickup,
    drop,
    ...(vehicleType ? { vehicleType } : {}),
    ...(route.vehicleClass ? { vehicleClass: String(route.vehicleClass) } : {}),
    ...(Number.isFinite(estimatedFare) && estimatedFare >= 0
      ? { estimatedFarePaise: Math.round(estimatedFare) }
      : {}),
    reverseRoute: {
      pickup: clonePoint(drop),
      drop: clonePoint(pickup),
    },
  };
}

export type DiscountStampState = 'discounted' | 'completed' | 'next' | 'upcoming';

export interface DiscountStampDot {
  ordinal: 1 | 2 | 3 | 4 | 5;
  eligible: boolean;
  completed: boolean;
  next: boolean;
  state: DiscountStampState;
}

export interface DiscountStampCard {
  completedRides: number;
  eligibleOrdinals: number[];
  nextEligibleOrdinal: number | null;
  dots: DiscountStampDot[];
}

/**
 * Build the 5-dot home stamp card. Eligible ordinals default to rides
 * 1, 3 and 5 of the IST month; completed ordinals become discounted ticks.
 */
export function buildDiscountStampCard(input: {
  completedRides?: number;
  eligibleOrdinals?: readonly number[];
  dotCount?: number;
} = {}): DiscountStampCard {
  const total = Math.max(
    1,
    Math.min(DISCOUNT_STAMP_DOT_COUNT, Math.floor(Number(input.dotCount) || DISCOUNT_STAMP_DOT_COUNT)),
  );
  const rawCompleted = Math.max(0, Math.floor(Number(input.completedRides) || 0));
  const completedRides = Math.min(total, rawCompleted);
  const eligibleSource = Array.isArray(input.eligibleOrdinals)
    ? input.eligibleOrdinals
    : [...DEFAULT_DISCOUNT_STAMP_ORDINALS];
  const eligibleOrdinals = [
    ...new Set(
      eligibleSource
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value >= 1 && value <= total),
    ),
  ].sort((a, b) => a - b);
  const eligibleSet = new Set(eligibleOrdinals);
  const dots: DiscountStampDot[] = [];
  for (let ordinal = 1; ordinal <= total; ordinal += 1) {
    const eligible = eligibleSet.has(ordinal);
    const completed = ordinal <= completedRides;
    const next = ordinal === completedRides + 1;
    const state: DiscountStampState = completed
      ? eligible
        ? 'discounted'
        : 'completed'
      : next
        ? 'next'
        : 'upcoming';
    dots.push({
      ordinal: ordinal as DiscountStampDot['ordinal'],
      eligible,
      completed,
      next,
      state,
    });
  }
  const nextEligible = [...eligibleOrdinals].find((ordinal) => ordinal > completedRides);
  return {
    completedRides,
    eligibleOrdinals,
    nextEligibleOrdinal: nextEligible ?? null,
    dots,
  };
}
