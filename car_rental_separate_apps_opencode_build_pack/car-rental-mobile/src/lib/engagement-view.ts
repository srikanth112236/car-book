/**
 * Pure customer engagement view helpers (Phase 5).
 *
 * Server responses are authoritative: these helpers only shape routes,
 * labels, notification-action plans and stamp/dot views. No money, fare or
 * eligibility is calculated on the client.
 */

export type RebookMode = 'last' | 'reverse';

export interface LastRoutePoint {
  lat: number;
  lng: number;
  label?: string;
  addressLabel?: string;
  pincode?: string;
}

export interface LastRouteResponse {
  pickup: LastRoutePoint;
  drop: LastRoutePoint;
  vehicleType?: string;
  vehicleClass?: string;
  estimatedFarePaise?: number;
  reverseRoute: { pickup: LastRoutePoint; drop: LastRoutePoint };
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
  [key: string]: string | undefined;
}

export interface RebookSummaryView {
  mode: RebookMode;
  pickupLabel: string;
  dropLabel: string;
  vehicleClass?: string;
  vehicleLabel: string;
  estimatedFarePaise?: number;
  routeLabel: string;
}

function pointLabel(point: LastRoutePoint | null | undefined, fallback: string): string {
  const label = String(point?.label ?? '').trim();
  if (label) return label;
  const addressLabel = String(point?.addressLabel ?? '').trim();
  return addressLabel || fallback;
}

function isFinitePoint(point: unknown): point is LastRoutePoint {
  if (!point || typeof point !== 'object') return false;
  const p = point as LastRoutePoint;
  return Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
}

export function vehicleLabelForClass(vehicleClass?: string | null): string {
  const value = String(vehicleClass ?? '').trim().toUpperCase();
  switch (value) {
    case 'SCOOTY':
      return 'Scooty';
    case 'BIKE_LITE':
      return 'Bike Lite';
    case 'BIKE':
      return 'Bike';
    case 'E_AUTO':
      return 'E-Auto';
    case 'AUTO':
      return 'Auto';
    case 'CAB_ECONOMY':
      return 'Cab Economy';
    case 'CAB_MINI':
      return 'Cab Mini';
    case 'CAB_PRIME':
      return 'Cab Prime';
    case 'CAB_SUV':
      return 'Cab SUV';
    default:
      return value ? value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Ride';
  }
}

function selectedRoute(
  route: LastRouteResponse | null | undefined,
  mode: RebookMode,
): { pickup: LastRoutePoint; drop: LastRoutePoint } | null {
  if (!route) return null;
  if (mode === 'reverse') {
    const pickup = isFinitePoint(route.reverseRoute?.pickup)
      ? route.reverseRoute!.pickup
      : route.drop;
    const drop = isFinitePoint(route.reverseRoute?.drop)
      ? route.reverseRoute!.drop
      : route.pickup;
    if (!isFinitePoint(pickup) || !isFinitePoint(drop)) return null;
    return { pickup, drop };
  }
  if (!isFinitePoint(route.pickup) || !isFinitePoint(route.drop)) return null;
  return { pickup: route.pickup, drop: route.drop };
}

/** Params compatible with customer `ride/confirm.tsx` query params. */
export function buildRebookConfirmParams(
  route: LastRouteResponse | null | undefined,
  mode: RebookMode = 'last',
  extra: { scheduledAt?: string } = {},
): RebookConfirmParams | null {
  const selected = selectedRoute(route, mode);
  if (!selected) return null;
  const vehicleClass = String(route?.vehicleClass ?? route?.vehicleType ?? '').trim().toUpperCase();
  return {
    pickupLat: String(selected.pickup.lat),
    pickupLng: String(selected.pickup.lng),
    pickupLabel: pointLabel(selected.pickup, 'Pickup'),
    dropLat: String(selected.drop.lat),
    dropLng: String(selected.drop.lng),
    dropLabel: pointLabel(selected.drop, 'Drop'),
    ...(vehicleClass ? { vehicleClass } : {}),
    ...(route?.vehicleType ? { vehicleType: String(route.vehicleType) } : {}),
    ...(extra.scheduledAt ? { scheduledAt: extra.scheduledAt } : {}),
  };
}

export function buildRebookSummary(
  route: LastRouteResponse | null | undefined,
  mode: RebookMode = 'last',
): RebookSummaryView | null {
  const selected = selectedRoute(route, mode);
  if (!selected) return null;
  const vehicleClass = String(route?.vehicleClass ?? route?.vehicleType ?? '').trim().toUpperCase();
  const pickupLabel = pointLabel(selected.pickup, 'Pickup');
  const dropLabel = pointLabel(selected.drop, 'Drop');
  const fare = Number(route?.estimatedFarePaise);
  return {
    mode,
    pickupLabel,
    dropLabel,
    ...(vehicleClass ? { vehicleClass } : {}),
    vehicleLabel: vehicleLabelForClass(vehicleClass),
    ...(Number.isFinite(fare) && fare >= 0 ? { estimatedFarePaise: Math.round(fare) } : {}),
    routeLabel: `${pickupLabel} -> ${dropLabel}`,
  };
}

/** ISO timestamp for the `In 15 mins` quick-schedule action. */
export function quickScheduleAt(
  now: Date | string | number = new Date(),
  minutes = 15,
): string {
  const base = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(base.getTime())) throw new Error('Invalid now');
  const offset = Math.max(1, Math.min(120, Math.floor(Number(minutes) || 15)));
  return new Date(base.getTime() + offset * 60_000).toISOString();
}

export interface ScheduleRidePayload {
  pickup: { lat: number; lng: number; label?: string };
  drop: { lat: number; lng: number; label?: string };
  vehicleType: string;
  scheduledAt: string;
  repeatDays?: string[];
}

export function buildScheduleRidePayload(input: {
  route: LastRouteResponse | null | undefined;
  mode?: RebookMode;
  vehicleType?: string;
  scheduledAt: string;
  repeatDays?: string[];
}): ScheduleRidePayload | null {
  const mode = input.mode ?? 'last';
  const selected = selectedRoute(input.route, mode);
  if (!selected) return null;
  const vehicleType = String(
    input.vehicleType ?? input.route?.vehicleClass ?? input.route?.vehicleType ?? '',
  )
    .trim()
    .toUpperCase();
  if (!vehicleType) return null;
  const pickupLabel = pointLabel(selected.pickup, '');
  const dropLabel = pointLabel(selected.drop, '');
  return {
    pickup: {
      lat: Number(selected.pickup.lat),
      lng: Number(selected.pickup.lng),
      ...(pickupLabel ? { label: pickupLabel } : {}),
    },
    drop: {
      lat: Number(selected.drop.lat),
      lng: Number(selected.drop.lng),
      ...(dropLabel ? { label: dropLabel } : {}),
    },
    vehicleType,
    scheduledAt: input.scheduledAt,
    ...(Array.isArray(input.repeatDays) && input.repeatDays.length
      ? { repeatDays: [...new Set(input.repeatDays)] }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// 5-dot discount stamp card
// ---------------------------------------------------------------------------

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

export function buildDiscountStampDots(input: {
  completedRides?: number;
  eligibleOrdinals?: readonly number[];
  passActive?: boolean;
  dotCount?: number;
} = {}): DiscountStampCard {
  const total = Math.max(
    1,
    Math.min(5, Math.floor(Number(input.dotCount) || 5)),
  );
  const rawCompleted = Math.max(0, Math.floor(Number(input.completedRides) || 0));
  const completedRides = Math.min(total, rawCompleted);
  const eligibleSource = input.passActive
    ? Array.from({ length: total }, (_, i) => i + 1)
    : Array.isArray(input.eligibleOrdinals) && input.eligibleOrdinals.length
      ? input.eligibleOrdinals
      : [1, 3, 5];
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
  const nextEligible = eligibleOrdinals.find((ordinal) => ordinal > completedRides);
  return {
    completedRides,
    eligibleOrdinals,
    nextEligibleOrdinal: nextEligible ?? null,
    dots,
  };
}

// ---------------------------------------------------------------------------
// Notification / inbox actions
// ---------------------------------------------------------------------------

export type EngagementFeedbackAction = 'opened' | 'booked' | 'snoozed_15m' | 'skipped';

export interface NotificationResponsePlan {
  action: EngagementFeedbackAction;
  navigate: 'default' | 'none' | 'quick15';
}

export interface InboxAction {
  identifier: string;
  title: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

/**
 * Map an Expo notification action identifier (or default tap) to the backend
 * engagement feedback action + navigation intent.
 */
export function planNotificationResponse(actionIdentifier?: string | null): NotificationResponsePlan {
  const id = clean(actionIdentifier).toUpperCase();
  if (!id || id.includes('DEFAULT')) return { action: 'opened', navigate: 'default' };
  if (id === 'BOOK_NOW' || id === 'REQUEST_RIDE') {
    return { action: 'booked', navigate: 'default' };
  }
  if (id === 'IN_15_MINS') return { action: 'snoozed_15m', navigate: 'quick15' };
  if (id === 'SKIP_TODAY') return { action: 'skipped', navigate: 'none' };
  if (id === 'LATER') return { action: 'snoozed_15m', navigate: 'none' };
  if (id === 'GO_ONLINE' || id === 'VIEW_PROGRESS') {
    return { action: 'opened', navigate: 'default' };
  }
  return { action: 'opened', navigate: 'default' };
}

export function inboxActionPlan(identifier?: string | null): NotificationResponsePlan {
  return planNotificationResponse(identifier);
}

/** Extract engagement template/dedupe target from push or inbox data. */
export function pushFeedbackTarget(
  data: unknown,
): { templateId: string; dedupeKey: string } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const templateId = clean(record.templateId ?? record.template_id);
  const dedupeKey = clean(record.dedupeKey ?? record.dedupe_key);
  if (!templateId || templateId.length > 80) return null;
  if (!dedupeKey || dedupeKey.length < 4 || dedupeKey.length > 200) return null;
  return { templateId, dedupeKey };
}

export function inboxItemActions(data: unknown): InboxAction[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const raw = (data as Record<string, unknown>).actions;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const record = entry as Record<string, unknown>;
      const identifier = clean(record.identifier);
      const title = clean(record.title);
      if (!identifier || !title) return null;
      return { identifier, title };
    })
    .filter((entry): entry is InboxAction => Boolean(entry));
}

export function notificationActionCategory(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const value = clean(
    (data as Record<string, unknown>).actionCategory ??
      (data as Record<string, unknown>).notificationCategory,
  );
  return value && /^[A-Z0-9_]{1,60}$/.test(value) ? value : null;
}
