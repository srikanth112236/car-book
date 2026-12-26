/**
 * Pure Local Rides rider-mode view helpers (Phase 7.2).
 *
 * Everything here is deterministic and side-effect free. Money stays integer
 * paise, coordinates are only used when supplied by the server, and no
 * driver/payment/earnings state is ever invented on the client.
 */

export interface RideDynamicQrView {
  qrId?: string;
  rideId?: string;
  provider?: string;
  upiUri?: string;
  qrPayload?: string;
  amountPaise?: number;
  currency?: string;
  expiresAt?: string;
  status?: string;
  createdAt?: string;
  expiredAt?: string;
  paidAt?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
}

export interface RideWaitingView {
  status?: string;
  running?: boolean;
  arrivalVerified?: boolean;
  arrivedAt?: string | null;
  endedAt?: string | null;
  computedAt?: string;
  graceEndsAt?: string | null;
  timerStartedAt?: string;
  stoppedAt?: string;
  waitedSeconds?: number;
  waitedMinutes?: number;
  freeMinutes?: number;
  billableMinutes?: number;
  perMinutePaise?: number;
  billablePaise?: number;
  source?: string;
  reason?: string;
  evidence?: Record<string, any>;
}

export interface RideFareLineItemView {
  code?: string;
  label?: string;
  kind?: string;
  amountPaise?: number;
  quantity?: number;
  unitPaise?: number;
  verified?: boolean;
  basis?: string;
  reason?: string;
  note?: string;
  waived?: boolean;
  listPaise?: number;
}

export interface RideView {
  rideId: string;
  companyId?: string;
  status: string;
  vehicleClass: string;
  zoneId?: string;
  quoteId?: string;
  pickup?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  drop?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  fare?: Record<string, any>;
  lineItems?: RideFareLineItemView[];
  waiting?: RideWaitingView;
  pickupCompensation?: Record<string, any>;
  fareFinalization?: Record<string, any>;
  lockedFarePaise?: number;
  personalQrWarning?: string;
  paymentMode?: string;
  paymentStatus?: string;
  paymentStage?: string;
  qrStatus?: string;
  qr?: RideDynamicQrView;
  driver?: Record<string, any>;
  distanceKm?: number;
  durationMin?: number;
  etaMin?: number;
  approximate?: boolean;
  pickupOtp?: string;
  createdAt?: string;
  assignedAt?: string;
  arrivedPickupAt?: string;
  startedAt?: string;
  arrivedDropAt?: string;
  completedAt?: string;
  cancelledAt?: string;
}

export interface RideOfferView {
  offerId: string;
  rideId: string;
  vehicleClass: string;
  expiresAt: string;
  pickupAreaLabel?: string;
  dropAreaLabel?: string;
  pickupDistanceKm?: number;
  roadKm?: number;
  estimatedDurationMin?: number;
  paymentMode: string;
  fareSubtotalPaise?: number;
  pickupCompensationPaise?: number;
  netEarningsPaise: number;
  slabPreview?: Record<string, any>;
  approximate?: boolean;
}

export interface RideAssignmentView {
  assignmentId: string;
  rideId: string;
  leaseToken: string;
  leaseExpiresAt: string;
  ride?: RideView;
}

export interface RidePaymentStatusView {
  rideId?: string;
  mode?: string;
  status: string;
  amountDuePaise?: number;
  amountPaidPaise?: number;
  paymentReference?: string;
  paymentStage?: string;
  intentId?: string;
  qr?: RideDynamicQrView;
  paidAt?: string;
  payoutSpeed?: string;
  qrStatus?: string;
  lockedFarePaise?: number;
  personalQrWarning?: string;
  pollIntervalMs?: number;
  pollAfterMs?: number;
  guardrails?: Record<string, any>;
  paymentModeAvailability?: Array<{
    mode?: string;
    available?: boolean;
    reasonCode?: string;
    label?: string;
  }>;
  failureGuidance?: Record<string, any>;
  chimePending?: boolean;
}

export interface RiderCommissionSlabView {
  slab?: number;
  fromRide?: number;
  toRide?: number | null;
  rateBps?: number;
  ratePercent?: number;
  label?: string;
  current?: boolean;
}

export interface RiderFinanceSummaryView {
  currency?: string;
  payablePaise?: number;
  duesPaise?: number;
  todayEarningsPaise?: number;
  todayRideCount?: number;
  todayCommissionPaise?: number;
  slabNumber?: number;
  rateBps?: number;
  nextSlabRidesRemaining?: number;
  onlineSharePct?: number;
  rollingWindowRides?: number;
  paymentPolicy?: string;
  paymentPolicyLabel?: string;
  duesCaps?: Record<string, any>;
  instantPayout?: Record<string, any>;
  commissionSlabs?: RiderCommissionSlabView[];
  onlinePolicy?: Record<string, any>;
}

export interface RideLedgerEntryView {
  entryId?: string;
  riderId?: string;
  type?: string;
  amountPaise?: number;
  balanceAfterPaise?: number;
  rideId?: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  occurredAt?: string;
}

export const RIDE_STATUS_LABELS: Record<string, string> = {
  searching_driver: 'Finding driver',
  driver_assigned: 'Driver assigned',
  en_route_pickup: 'Driver en route to pickup',
  arrived_pickup: 'Driver at pickup',
  in_progress: 'Ride in progress',
  arrived_drop: 'Arrived at drop',
  payment_pending: 'Payment pending',
  completed: 'Completed',
  closed: 'Closed',
  cancelled_by_customer: 'Cancelled by customer',
  cancelled_by_driver: 'Cancelled by driver',
  no_driver_found: 'No driver found',
  no_show_customer: 'Customer no-show',
  expired: 'Expired',
  disputed: 'Disputed',
  refunded: 'Refunded',
};

export function rideStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  return RIDE_STATUS_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Unknown status');
}

export function rideStatusTone(status: unknown): 'ok' | 'warn' | 'danger' | 'info' | 'muted' {
  const key = String(status ?? '').trim().toLowerCase();
  if (['in_progress', 'arrived_drop', 'completed', 'closed'].includes(key)) return 'ok';
  if (['searching_driver', 'driver_assigned', 'en_route_pickup', 'arrived_pickup', 'payment_pending'].includes(key)) return 'info';
  if (['disputed', 'no_show_customer'].includes(key)) return 'warn';
  if (key.startsWith('cancelled') || ['no_driver_found', 'expired', 'refunded'].includes(key)) return 'danger';
  return 'muted';
}

export function canArrivePickup(ride: RideView | null | undefined): boolean {
  return ride?.status === 'driver_assigned' || ride?.status === 'en_route_pickup';
}

export function canVerifyPickup(ride: RideView | null | undefined): boolean {
  return ride?.status === 'arrived_pickup';
}

export function canArriveDrop(ride: RideView | null | undefined): boolean {
  return ride?.status === 'in_progress';
}

export function canVerifyDrop(ride: RideView | null | undefined): boolean {
  return ride?.status === 'arrived_drop';
}

export function canCancelRide(ride: RideView | null | undefined): boolean {
  return ['searching_driver', 'driver_assigned', 'en_route_pickup', 'arrived_pickup'].includes(
    String(ride?.status ?? ''),
  );
}

export function formatPaise(paise: unknown): string {
  const value = Number(paise);
  if (!Number.isFinite(value)) return '₹0.00';
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function validateRideOtp(otp: unknown): boolean {
  return /^[0-9]{4,6}$/.test(String(otp ?? '').trim());
}

export function validateRideCancelReason(reason: unknown): boolean {
  const text = String(reason ?? '').trim();
  return text.length >= 2 && text.length <= 64;
}

export interface RideDevGeo {
  lat: number;
  lng: number;
  accuracyM?: number;
}

/**
 * Resolve a dev/mocked GPS coordinate from Vite env for staging skeletons.
 * Returns null when the dev provider is not configured (caller must then use
 * the browser geolocation API; no coordinates are invented).
 */
export function resolveRideDevGeo(env: Record<string, any> | undefined): RideDevGeo | null {
  const source = env ?? {};
  if (String(source.VITE_RIDES_DEV_PROVIDER ?? '').trim().toLowerCase() !== 'true') return null;
  const lat = Number(source.VITE_RIDES_DEV_LAT);
  const lng = Number(source.VITE_RIDES_DEV_LNG);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const accuracyRaw = Number(source.VITE_RIDES_DEV_ACCURACY_M);
  const accuracyM = Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? accuracyRaw : 10;
  return { lat, lng, accuracyM };
}

export interface RideDevMapPreview {
  provider: 'dev-coordinates';
  approximate: boolean;
  label: string;
  pickup: { lat: number; lng: number; label?: string } | null;
  drop: { lat: number; lng: number; label?: string } | null;
}

function coord(point: RideView['pickup']): { lat: number; lng: number } | null {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/**
 * Mocked/dev map preview: coordinates only, explicitly labelled when no map
 * provider is configured. Never fabricates coordinates.
 */
export function buildRideDevMapPreview(ride: RideView | null | undefined): RideDevMapPreview {
  const pickupCoord = coord(ride?.pickup);
  const dropCoord = coord(ride?.drop);
  return {
    provider: 'dev-coordinates',
    approximate: true,
    label:
      pickupCoord || dropCoord
        ? 'Dev map preview — coordinates only (no map provider configured)'
        : 'Dev map preview — pickup/drop coordinates unavailable',
    pickup: pickupCoord
      ? { ...pickupCoord, ...(ride?.pickup?.addressLabel ? { label: String(ride.pickup.addressLabel) } : {}) }
      : null,
    drop: dropCoord
      ? { ...dropCoord, ...(ride?.drop?.addressLabel ? { label: String(ride.drop.addressLabel) } : {}) }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Payment mode labels + offer countdown helpers
// ---------------------------------------------------------------------------

export type RidePaymentModeValue = 'online' | 'company_qr' | 'cash';

export const RIDE_PAYMENT_MODE_ORDER: RidePaymentModeValue[] = ['online', 'company_qr', 'cash'];

export const RIDE_PAYMENT_MODE_LABELS: Record<RidePaymentModeValue, string> = {
  online: 'Online payment',
  company_qr: 'Company UPI QR',
  cash: 'Cash',
};

export const RIDE_PAYMENT_MODE_HINTS: Record<RidePaymentModeValue, string> = {
  online: 'Customer pays in the app. Wait for the verified gateway webhook before it counts as paid.',
  company_qr: 'Create the trip-bound company QR. It is marked paid only by a verified gateway confirmation.',
  cash: 'Collect the exact locked fare in cash. Record it only after you actually receive it.',
};

export function normalizeRidePaymentMode(value: unknown): RidePaymentModeValue | null {
  const key = String(value ?? '').trim().toLowerCase();
  return (RIDE_PAYMENT_MODE_ORDER as string[]).includes(key) ? (key as RidePaymentModeValue) : null;
}

export function ridePaymentModeLabel(value: unknown): string {
  const mode = normalizeRidePaymentMode(value);
  if (mode) return RIDE_PAYMENT_MODE_LABELS[mode];
  const raw = String(value ?? '').trim();
  return raw || 'Unknown mode';
}

export function paymentStatusLabel(value: unknown): string {
  const key = String(value ?? '').trim().toLowerCase();
  switch (key) {
    case 'paid':
      return 'Paid (verified)';
    case 'pending':
      return 'Payment pending';
    case 'failed':
      return 'Payment failed';
    case 'refunded':
      return 'Refunded';
    case 'partially_refunded':
      return 'Partially refunded';
    default:
      return key ? key.replace(/_/g, ' ') : 'Payment status unavailable';
  }
}

export function qrStatusLabel(value: unknown): string {
  const key = String(value ?? '').trim().toLowerCase();
  switch (key) {
    case 'active':
      return 'Company QR active';
    case 'paid':
      return 'Company QR paid';
    case 'expired':
      return 'Company QR expired';
    case 'replaced':
      return 'Company QR replaced';
    default:
      return key ? key.replace(/_/g, ' ') : 'Company QR status unavailable';
  }
}

function expiryMs(expiresAt: unknown): number | null {
  const raw = String(expiresAt ?? '').trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Remaining whole seconds until a server offer expiry; invalid/missing expiry -> 0 (fail closed). */
export function offerRemainingSeconds(expiresAt: unknown, nowMs: number = Date.now()): number {
  const expiry = expiryMs(expiresAt);
  if (expiry === null) return 0;
  return Math.max(0, Math.ceil((expiry - nowMs) / 1000));
}

export function isRideOfferExpired(expiresAt: unknown, nowMs: number = Date.now()): boolean {
  const expiry = expiryMs(expiresAt);
  if (expiry === null) return true;
  return expiry <= nowMs;
}

export function formatRideCountdown(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function offerCountdownLabel(expiresAt: unknown, nowMs: number = Date.now()): string {
  if (isRideOfferExpired(expiresAt, nowMs)) return 'Expired';
  return `${formatRideCountdown(offerRemainingSeconds(expiresAt, nowMs))} left`;
}

/** Non-expired server offers only; order is preserved from the server response. */
export function activeRideOffers(
  offers: RideOfferView[] | null | undefined,
  nowMs: number = Date.now(),
): RideOfferView[] {
  if (!Array.isArray(offers)) return [];
  return offers.filter((offer) => Boolean(offer?.offerId) && !isRideOfferExpired(offer.expiresAt, nowMs));
}

// ---------------------------------------------------------------------------
// Navigation handoff (server coordinates or server address label only)
// ---------------------------------------------------------------------------

export interface RideNavigationHandoff {
  stage: 'pickup' | 'drop';
  url: string | null;
  destinationLabel: string;
  source: 'server_coordinates' | 'server_address' | 'unavailable';
  note: string;
}

export function rideNavigationStageForStatus(status: unknown): 'pickup' | 'drop' | null {
  const key = String(status ?? '').trim().toLowerCase();
  if (['driver_assigned', 'en_route_pickup', 'arrived_pickup'].includes(key)) return 'pickup';
  if (['in_progress', 'arrived_drop'].includes(key)) return 'drop';
  return null;
}

export function buildRideNavigationHandoff(
  ride: RideView | null | undefined,
  stage: 'pickup' | 'drop',
): RideNavigationHandoff {
  const point = stage === 'pickup' ? ride?.pickup : ride?.drop;
  const fallbackLabel = stage === 'pickup' ? 'pickup' : 'drop';
  const label = String(point?.addressLabel ?? '').trim();
  const destination = coord(point);
  if (destination) {
    const coords = `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`;
    return {
      stage,
      url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords)}&travelmode=driving`,
      destinationLabel: label || `${coords} (${fallbackLabel})`,
      source: 'server_coordinates',
      note: `Opens external navigation to the server-provided ${stage} coordinates.`,
    };
  }
  if (label) {
    return {
      stage,
      url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`,
      destinationLabel: label,
      source: 'server_address',
      note: `No server coordinates were provided; opens a map search for the server-provided ${stage} address label.`,
    };
  }
  return {
    stage,
    url: null,
    destinationLabel: fallbackLabel,
    source: 'unavailable',
    note: `Navigation unavailable: the server did not provide ${stage} coordinates or an address label.`,
  };
}

// ---------------------------------------------------------------------------
// Waiting timer
// ---------------------------------------------------------------------------

export interface RideWaitingDisplay {
  status: string;
  running: boolean;
  arrivalVerified: boolean;
  startedAt: string | null;
  elapsedSeconds: number;
  elapsedLabel: string;
  waitedMinutes: number;
  freeMinutes: number;
  billableMinutes: number;
  perMinutePaise: number;
  billablePaise: number;
  graceEndsAt: string | null;
  graceRemainingSeconds: number;
  graceLabel: string;
  sourceLabel: string;
}

function formatClockDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  if (safe >= 3600) {
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return formatRideCountdown(safe);
}

/**
 * Waiting timer derived only from server waiting facts (`timerStartedAt` /
 * `arrivedAt`, `freeMinutes`, per-minute rate, server snapshot). While running
 * the clock ticks from the server arrival timestamp; the billed amount shown is
 * the server snapshot (finalized at pickup OTP).
 */
export function buildRideWaitingDisplay(
  ride: RideView | null | undefined,
  nowMs: number = Date.now(),
): RideWaitingDisplay | null {
  if (!ride) return null;
  const waiting = ride.waiting;
  if (!waiting && ride.status !== 'arrived_pickup') return null;
  if (!waiting && ride.status === 'arrived_pickup' && !ride.arrivedPickupAt) return null;

  const status = String(waiting?.status ?? (ride.status === 'arrived_pickup' ? 'running' : 'unverified'));
  const arrivalVerified = waiting?.arrivalVerified === true;
  const running = ride.status === 'arrived_pickup' && status === 'running' && arrivalVerified;
  const startedAtRaw = String(
    waiting?.timerStartedAt ?? waiting?.arrivedAt ?? ride.arrivedPickupAt ?? '',
  ).trim();
  const startedMs = startedAtRaw ? Date.parse(startedAtRaw) : NaN;
  const hasValidStart = Number.isFinite(startedMs);
  const startedAt = hasValidStart ? new Date(startedMs).toISOString() : startedAtRaw || null;
  const elapsedSeconds = running && hasValidStart
    ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
    : Math.max(0, Math.trunc(Number(waiting?.waitedSeconds ?? 0) || 0));

  const graceRaw = waiting?.graceEndsAt ? Date.parse(String(waiting.graceEndsAt)) : NaN;
  const graceEndsAt = Number.isFinite(graceRaw) ? new Date(graceRaw).toISOString() : null;
  const graceRemainingSeconds =
    running && Number.isFinite(graceRaw) ? Math.max(0, Math.ceil((graceRaw - nowMs) / 1000)) : 0;

  const freeMinutes = Math.max(0, Math.trunc(Number(waiting?.freeMinutes ?? 0) || 0));
  const graceLabel = !running
    ? ''
    : graceRemainingSeconds > 0
      ? `Free grace: ${formatClockDuration(graceRemainingSeconds)} left`
      : 'Free grace ended; waiting is billed per the locked rate';

  const sourceLabel = running
    ? `Live timer started at geofence-verified pickup arrival (${new Date(startedMs).toLocaleTimeString('en-IN')})`
    : arrivalVerified
      ? 'Server-recorded waiting snapshot'
      : 'Waiting timer unverified until geofence-verified pickup arrival';

  return {
    status,
    running,
    arrivalVerified,
    startedAt,
    elapsedSeconds,
    elapsedLabel: formatClockDuration(elapsedSeconds),
    waitedMinutes: Math.max(0, Math.trunc(Number(waiting?.waitedMinutes ?? 0) || 0)),
    freeMinutes,
    billableMinutes: Math.max(0, Math.trunc(Number(waiting?.billableMinutes ?? 0) || 0)),
    perMinutePaise: Math.max(0, Math.trunc(Number(waiting?.perMinutePaise ?? 0) || 0)),
    billablePaise: Math.max(0, Math.trunc(Number(waiting?.billablePaise ?? 0) || 0)),
    graceEndsAt,
    graceRemainingSeconds,
    graceLabel,
    sourceLabel,
  };
}

// ---------------------------------------------------------------------------
// Payment selection warnings (dues / cap / online ratio), slabs & online share
// ---------------------------------------------------------------------------

export interface RiderPaymentWarning {
  code: string;
  tone: 'danger' | 'warn' | 'info';
  message: string;
}

export interface RiderDuesCapsResolved {
  softPaise?: number;
  hardPaise?: number;
  source: 'server_class' | 'server_override' | 'unavailable';
}

function clampPercent(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, Math.round(num * 100) / 100));
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

function validCapsEntry(entry: any): { softPaise?: number; hardPaise?: number } | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const soft = Number(entry.softPaise);
  const hard = Number(entry.hardPaise);
  const validSoft = Number.isSafeInteger(soft) && soft >= 0;
  const validHard = Number.isSafeInteger(hard) && hard >= 0;
  if (!validSoft && !validHard) return null;
  if (validSoft && validHard && soft > hard) return null;
  return {
    ...(validSoft ? { softPaise: soft } : {}),
    ...(validHard ? { hardPaise: hard } : {}),
  };
}

export function resolveRiderDuesCaps(
  summary: RiderFinanceSummaryView | null | undefined,
  vehicleClass?: string | null,
): RiderDuesCapsResolved {
  const raw = summary?.duesCaps;
  if (!raw || typeof raw !== 'object') return { source: 'unavailable' };
  const klass = String(vehicleClass ?? '').trim().toUpperCase();
  const base = klass ? validCapsEntry((raw as any)[klass]) : null;
  const overrideRaw = (raw as any).override;
  let override: { softPaise?: number; hardPaise?: number } | null = null;
  if (overrideRaw && typeof overrideRaw === 'object' && !Array.isArray(overrideRaw)) {
    const classOverride = klass ? validCapsEntry((overrideRaw as any)[klass]) : null;
    override = classOverride ?? validCapsEntry(overrideRaw);
  }
  if (!base && !override) return { source: 'unavailable' };
  const merged: RiderDuesCapsResolved = {
    ...(base?.softPaise !== undefined ? { softPaise: base.softPaise } : {}),
    ...(base?.hardPaise !== undefined ? { hardPaise: base.hardPaise } : {}),
    ...(override?.softPaise !== undefined ? { softPaise: override.softPaise } : {}),
    ...(override?.hardPaise !== undefined ? { hardPaise: override.hardPaise } : {}),
    source: override ? 'server_override' : 'server_class',
  };
  if (
    merged.softPaise !== undefined &&
    merged.hardPaise !== undefined &&
    merged.softPaise > merged.hardPaise
  ) {
    return { source: 'unavailable' };
  }
  return merged;
}

export interface RiderPaymentSelectionState {
  summaryAvailable: boolean;
  policy: 'standard' | 'online_only' | 'unknown';
  policyLabel: string;
  cashPolicyBlocked: boolean;
  duesPaise: number;
  payablePaise: number;
  softCapPaise?: number;
  hardCapPaise?: number;
  duesAtOrAboveSoftCap: boolean;
  duesAtOrAboveHardCap: boolean;
  cashCapBlocked: boolean;
  cashBlocked: boolean;
  cashBlockedReason?: string;
  onlineSharePct: number;
  minOnlineSharePct: number;
  recoveryHysteresisPct: number;
  rollingWindowRides: number;
  minSampleRides: number;
  windowRides: number;
  onlinePolicyEnforced: boolean;
  onlineShareBelowMinimum: boolean;
  warnings: RiderPaymentWarning[];
}

/**
 * Payment-mode warnings derived strictly from the server finance summary:
 * ONLINE_ONLY effective policy, current dues vs class caps, and the rolling
 * online-payment share vs the configured 40% rule. These are warnings; the
 * server remains the authority and returns the exact error on selection.
 */
export function buildRiderPaymentWarnings(
  summary: RiderFinanceSummaryView | null | undefined,
  vehicleClass?: string | null,
): RiderPaymentSelectionState {
  const warnings: RiderPaymentWarning[] = [];
  if (!summary) {
    return {
      summaryAvailable: false,
      policy: 'unknown',
      policyLabel: 'Unavailable',
      cashPolicyBlocked: false,
      duesPaise: 0,
      payablePaise: 0,
      duesAtOrAboveSoftCap: false,
      duesAtOrAboveHardCap: false,
      cashCapBlocked: false,
      cashBlocked: false,
      onlineSharePct: 0,
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
      rollingWindowRides: 0,
      minSampleRides: 10,
      windowRides: 10,
      onlinePolicyEnforced: false,
      onlineShareBelowMinimum: false,
      warnings: [
        {
          code: 'FINANCE_SUMMARY_UNAVAILABLE',
          tone: 'info',
          message: 'Finance summary unavailable; the server will still enforce payment policy and dues caps.',
        },
      ],
    };
  }

  const policyRaw = String(
    summary.paymentPolicy ?? summary.onlinePolicy?.policy ?? '',
  ).trim().toLowerCase();
  const labelRaw = String(
    summary.paymentPolicyLabel ?? summary.onlinePolicy?.label ?? '',
  ).trim().toUpperCase();
  const policy: 'standard' | 'online_only' | 'unknown' =
    policyRaw
      ? policyRaw === 'online_only'
        ? 'online_only'
        : policyRaw === 'standard'
          ? 'standard'
          : 'unknown'
      : labelRaw === 'ONLINE_ONLY'
        ? 'online_only'
        : labelRaw === 'FULL'
          ? 'standard'
          : 'unknown';
  const policyLabel = policy === 'online_only' ? 'ONLINE_ONLY' : policy === 'standard' ? 'FULL' : 'Unavailable';
  const cashPolicyBlocked = policy === 'online_only';

  const duesPaise = nonNegInt(summary.duesPaise);
  const payablePaise = nonNegInt(summary.payablePaise);
  const caps = resolveRiderDuesCaps(summary, vehicleClass);
  const softCapPaise = caps.softPaise;
  const hardCapPaise = caps.hardPaise;
  const duesAtOrAboveSoftCap = softCapPaise !== undefined && duesPaise >= softCapPaise;
  const duesAtOrAboveHardCap = hardCapPaise !== undefined && duesPaise >= hardCapPaise;
  const cashCapBlocked = duesAtOrAboveHardCap;

  const onlineSharePct = clampPercent(summary.onlineSharePct ?? summary.onlinePolicy?.onlineSharePct ?? 0);
  const minOnlineSharePct = clampPercent(summary.onlinePolicy?.minOnlineSharePct ?? 40);
  const recoveryHysteresisPct = clampPercent(summary.onlinePolicy?.recoveryHysteresisPct ?? 45);
  const rollingWindowRides = nonNegInt(
    summary.rollingWindowRides ?? summary.onlinePolicy?.rollingWindowRides ?? 0,
  );
  const minSampleRides = nonNegInt(summary.onlinePolicy?.minSampleRides ?? 10);
  const windowRides = Math.max(1, nonNegInt(summary.onlinePolicy?.windowRides ?? 10));
  const enforcedFlag = summary.onlinePolicy?.enforced;
  const onlinePolicyEnforced =
    typeof enforcedFlag === 'boolean' ? enforcedFlag : minSampleRides > 0 && rollingWindowRides >= minSampleRides;
  const onlineShareBelowMinimum = onlineSharePct < minOnlineSharePct;

  if (cashPolicyBlocked) {
    warnings.push({
      code: 'ONLINE_ONLY_POLICY',
      tone: 'danger',
      message:
        'Cash is blocked by your effective ONLINE_ONLY payment policy (including any compliance/slab lock). Choose Online payment or Company UPI QR.',
    });
  }
  if (cashCapBlocked && hardCapPaise !== undefined) {
    warnings.push({
      code: 'DUES_HARD_CAP',
      tone: 'danger',
      message: `Your dues (${formatPaise(duesPaise)}) are at or above the hard cap (${formatPaise(hardCapPaise)}). The server blocks cash collection; clear dues as future online/QR payouts or ledger credits arrive, or contact support for repayment.`,
    });
  } else if (duesAtOrAboveSoftCap && softCapPaise !== undefined) {
    warnings.push({
      code: 'DUES_SOFT_CAP',
      tone: 'warn',
      message: `Your dues (${formatPaise(duesPaise)}) are at or above the soft cap (${formatPaise(softCapPaise)}). Cash stays available until the hard cap, and this ride's projected dues are checked by the server.`,
    });
  }
  if (onlineShareBelowMinimum) {
    if (onlinePolicyEnforced) {
      warnings.push({
        code: 'ONLINE_SHARE_BELOW_MINIMUM',
        tone: 'warn',
        message: `Online payment share is ${onlineSharePct}% across your last ${rollingWindowRides} rides, below the ${minOnlineSharePct}% minimum. The rolling rule may restrict cash; prefer Online or Company UPI QR.`,
      });
    } else {
      warnings.push({
        code: 'ONLINE_SHARE_SAMPLE_INCOMPLETE',
        tone: 'info',
        message: `Online payment share is ${onlineSharePct}% across ${rollingWindowRides} of ${windowRides} rides in the rolling window. The ${minOnlineSharePct}% minimum applies once ${minSampleRides} rides are recorded.`,
      });
    }
  }
  if (rollingWindowRides < windowRides && minSampleRides > 0 && !onlinePolicyEnforced) {
    const hasSampleWarning = warnings.some((entry) => entry.code === 'ONLINE_SHARE_SAMPLE_INCOMPLETE');
    if (!hasSampleWarning) {
      warnings.push({
        code: 'ONLINE_SHARE_SAMPLE_COUNT',
        tone: 'info',
        message: `${rollingWindowRides} of ${windowRides} rides are in the rolling online-share window; policy is not enforced until ${minSampleRides} rides.`,
      });
    }
  }

  const cashBlockedReason = cashPolicyBlocked
    ? 'Cash is blocked by your effective ONLINE_ONLY policy.'
    : cashCapBlocked
      ? 'Cash is blocked while your dues are at or above the hard cap.'
      : undefined;

  return {
    summaryAvailable: true,
    policy,
    policyLabel,
    cashPolicyBlocked,
    duesPaise,
    payablePaise,
    ...(softCapPaise !== undefined ? { softCapPaise } : {}),
    ...(hardCapPaise !== undefined ? { hardCapPaise } : {}),
    duesAtOrAboveSoftCap,
    duesAtOrAboveHardCap,
    cashCapBlocked,
    cashBlocked: cashPolicyBlocked || cashCapBlocked,
    ...(cashBlockedReason ? { cashBlockedReason } : {}),
    onlineSharePct,
    minOnlineSharePct,
    recoveryHysteresisPct,
    rollingWindowRides,
    minSampleRides,
    windowRides,
    onlinePolicyEnforced,
    onlineShareBelowMinimum,
    warnings,
  };
}

export interface RiderOnlineShareView {
  hasSummary: boolean;
  pct: number;
  minPct: number;
  recoveryPct: number;
  windowRides: number;
  rollingWindowRides: number;
  minSampleRides: number;
  enforced: boolean;
  sampleComplete: boolean;
  belowMinimum: boolean;
  policy: 'standard' | 'online_only' | 'unknown';
  policyLabel: string;
  statusCopy: string;
}

export function buildRiderOnlineShareView(
  summary: RiderFinanceSummaryView | null | undefined,
): RiderOnlineShareView {
  const state = buildRiderPaymentWarnings(summary, null);
  const sampleComplete = state.rollingWindowRides >= state.minSampleRides;
  if (!summary) {
    return {
      hasSummary: false,
      pct: 0,
      minPct: 40,
      recoveryPct: 45,
      windowRides: 10,
      rollingWindowRides: 0,
      minSampleRides: 10,
      enforced: false,
      sampleComplete: false,
      belowMinimum: false,
      policy: 'unknown',
      policyLabel: 'Unavailable',
      statusCopy: 'Online share data unavailable from the finance summary.',
    };
  }
  const statusCopy =
    state.policy === 'online_only'
      ? `${state.onlineSharePct}% online across ${state.rollingWindowRides} rides in the ${state.windowRides}-ride window. Effective policy: ONLINE_ONLY (${state.minOnlineSharePct}% minimum, ${state.recoveryHysteresisPct}% recovery).`
      : !sampleComplete
        ? `${state.onlineSharePct}% online across ${state.rollingWindowRides} of ${state.windowRides} rides in the rolling window. Policy is not enforced until ${state.minSampleRides} rides; minimum ${state.minOnlineSharePct}%, recovery ${state.recoveryHysteresisPct}%.`
        : state.onlineShareBelowMinimum
          ? `${state.onlineSharePct}% online across the last ${state.rollingWindowRides} rides, below the ${state.minOnlineSharePct}% minimum. Effective policy: ${state.policyLabel}.`
          : `${state.onlineSharePct}% online across the last ${state.rollingWindowRides} rides. Minimum ${state.minOnlineSharePct}%, recovery ${state.recoveryHysteresisPct}%. Effective policy: ${state.policyLabel}.`;
  return {
    hasSummary: true,
    pct: state.onlineSharePct,
    minPct: state.minOnlineSharePct,
    recoveryPct: state.recoveryHysteresisPct,
    windowRides: state.windowRides,
    rollingWindowRides: state.rollingWindowRides,
    minSampleRides: state.minSampleRides,
    enforced: state.onlinePolicyEnforced,
    sampleComplete,
    belowMinimum: state.onlineShareBelowMinimum,
    policy: state.policy,
    policyLabel: state.policyLabel,
    statusCopy,
  };
}

export interface RiderSlabItemView {
  slab: number;
  fromRide: number;
  toRide: number | null;
  rateBps: number;
  ratePercent: number;
  label: string;
  current: boolean;
}

export interface RiderSlabProgressView {
  hasSummary: boolean;
  todayRideCount: number;
  todayEarningsPaise: number;
  todayCommissionPaise: number;
  slabNumber: number;
  rateBps: number;
  ratePercent: number;
  nextSlabRidesRemaining: number;
  currentSlab: RiderSlabItemView | null;
  nextSlab: RiderSlabItemView | null;
  slabs: RiderSlabItemView[];
  slabRangeLabel: string;
  progressLabel: string;
  nextSlabLabel: string;
}

function formatPercentValue(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function buildRiderSlabProgress(
  summary: RiderFinanceSummaryView | null | undefined,
): RiderSlabProgressView {
  if (!summary) {
    return {
      hasSummary: false,
      todayRideCount: 0,
      todayEarningsPaise: 0,
      todayCommissionPaise: 0,
      slabNumber: 1,
      rateBps: 0,
      ratePercent: 0,
      nextSlabRidesRemaining: 0,
      currentSlab: null,
      nextSlab: null,
      slabs: [],
      slabRangeLabel: 'Slab data unavailable',
      progressLabel: 'Slab progress is unavailable until the finance summary loads.',
      nextSlabLabel: 'Slab data unavailable',
    };
  }
  const rawSlabs = Array.isArray(summary.commissionSlabs) ? summary.commissionSlabs : [];
  const slabs: RiderSlabItemView[] = rawSlabs.map((entry, index) => {
    const slabNum = Number(entry?.slab);
    const from = Number(entry?.fromRide);
    const toRaw = entry?.toRide;
    const to = toRaw === null || toRaw === undefined ? null : Number(toRaw);
    const rateBpsRaw = Number(entry?.rateBps);
    const ratePercentRaw = Number(entry?.ratePercent);
    const rateBps = Number.isFinite(rateBpsRaw) ? rateBpsRaw : Number.isFinite(ratePercentRaw) ? ratePercentRaw * 100 : 0;
    const ratePercent = Number.isFinite(ratePercentRaw) ? ratePercentRaw : rateBps / 100;
    return {
      slab: Number.isFinite(slabNum) ? slabNum : index + 1,
      fromRide: Number.isFinite(from) ? from : 0,
      toRide: to !== null && Number.isFinite(to) ? to : null,
      rateBps,
      ratePercent,
      label: String(entry?.label ?? ''),
      current: entry?.current === true,
    };
  });
  const slabNumberRaw = Number(summary.slabNumber);
  const slabNumber = Number.isFinite(slabNumberRaw) && slabNumberRaw > 0 ? Math.trunc(slabNumberRaw) : 1;
  const currentSlab =
    slabs.find((entry) => entry.current) ?? slabs.find((entry) => entry.slab === slabNumber) ?? null;
  const nextSlab = currentSlab
    ? slabs.find((entry) => entry.slab > currentSlab.slab) ?? null
    : slabs.find((entry) => entry.slab > slabNumber) ?? null;
  const rateBpsRaw = Number(summary.rateBps);
  const rateBps = Number.isFinite(rateBpsRaw) && rateBpsRaw >= 0
    ? rateBpsRaw
    : currentSlab?.rateBps ?? 0;
  const ratePercent = rateBps / 100;
  const nextSlabRidesRemaining = nonNegInt(summary.nextSlabRidesRemaining);
  const todayRideCount = nonNegInt(summary.todayRideCount);
  const todayEarningsPaise = nonNegInt(summary.todayEarningsPaise);
  const todayCommissionPaise = nonNegInt(summary.todayCommissionPaise);

  const slabRangeLabel = currentSlab
    ? `Rides ${currentSlab.fromRide}-${currentSlab.toRide ?? 'plus'} @ ${formatPercentValue(ratePercent)}%`
    : `Slab ${slabNumber} @ ${formatPercentValue(ratePercent)}%`;
  const progressLabel =
    slabs.length === 0
      ? 'Slab schedule unavailable from the server.'
      : nextSlabRidesRemaining > 0
        ? `${nextSlabRidesRemaining} more completed ride${nextSlabRidesRemaining === 1 ? '' : 's'} at ${formatPercentValue(ratePercent)}% before the next slab.`
        : `Final slab (${formatPercentValue(ratePercent)}%). Completed today: ${todayRideCount} ride${todayRideCount === 1 ? '' : 's'}.`;
  const nextSlabLabel = nextSlab
    ? `Next: rides ${nextSlab.fromRide}-${nextSlab.toRide ?? 'plus'} @ ${formatPercentValue(nextSlab.ratePercent)}%`
    : currentSlab
      ? 'No further slab today'
      : 'Slab schedule unavailable';

  return {
    hasSummary: true,
    todayRideCount,
    todayEarningsPaise,
    todayCommissionPaise,
    slabNumber,
    rateBps,
    ratePercent,
    nextSlabRidesRemaining,
    currentSlab,
    nextSlab,
    slabs,
    slabRangeLabel,
    progressLabel,
    nextSlabLabel,
  };
}

export function ledgerEntryTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  switch (key) {
    case 'ride_fare':
      return 'Ride fare credit';
    case 'commission':
      return 'Commission debit';
    case 'cash_collected':
      return 'Cash collected';
    case 'settlement_payout':
      return 'Settlement payout';
    case 'payout':
      return 'Payout';
    case 'payout_fee':
      return 'Payout fee';
    case 'incentive':
      return 'Incentive';
    case 'penalty':
      return 'Penalty';
    case 'reversal':
      return 'Reversal';
    case 'adjustment':
      return 'Adjustment';
    default:
      return key ? key.replace(/_/g, ' ') : 'Ledger entry';
  }
}

// ---------------------------------------------------------------------------
// Instant payout + earnings statement (P1.1)
// ---------------------------------------------------------------------------

export interface RiderPayoutItemView {
  payoutId: string;
  amountPaise?: number;
  feePaise?: number;
  netPayoutPaise?: number;
  status: string;
  payoutSpeed?: string;
  freeInstantApplied?: boolean;
  providerReference?: string;
  failureReason?: string;
  requestedAt?: string;
  settledAt?: string;
}

export interface RiderPayoutScheduleView {
  schedule: string;
  enabled: boolean;
  weeklyDay?: number;
  minAmountPaise: number;
  nextRunAt?: string;
  lastRunAt?: string;
  lastPayoutId?: string;
}

export interface RiderPayoutsView {
  items?: RiderPayoutItemView[];
  schedule?: RiderPayoutScheduleView;
  availablePaise?: number;
  pendingPaise?: number;
  payablePaise?: number;
  minAmountPaise?: number;
  maxAmountPaise?: number;
  maxPerDay?: number;
  payoutsToday?: number;
  estimatedFeePaise?: number;
  estNetPayoutPaise?: number;
  freeInstantApplied?: boolean;
  instantPayoutEnabled?: boolean;
  blockers?: string[];
}

export interface RiderStatementTotalsView {
  grossFarePaise?: number;
  commissionPaise?: number;
  netRideEarningsPaise?: number;
  bonusesPaise?: number;
  freeDayCommissionSavedPaise?: number;
  slabSavingsVs15Paise?: number;
  penaltiesPaise?: number;
  adjustmentsPaise?: number;
  payoutFeesPaise?: number;
  payoutsPaise?: number;
  rideCount?: number;
}

export interface RiderStatementEntryView {
  entryId: string;
  type: string;
  label?: string;
  amountPaise?: number;
  balanceAfterPaise?: number;
  rideId?: string;
  description?: string;
  occurredAt?: string;
}

export interface RiderStatementView {
  riderId?: string;
  currency?: string;
  from?: string;
  to?: string;
  openingBalancePaise?: number;
  closingBalancePaise?: number;
  ledgerNetChangePaise?: number;
  totals?: RiderStatementTotalsView;
  entries?: RiderStatementEntryView[];
  filename?: string;
  contentType?: string;
  rowCount?: number;
  csv?: string;
}

export interface RiderReferralEventView {
  eventId: string;
  code: string;
  referrerType: string;
  refereeType: string;
  relation: string;
  status: string;
  qualificationRule: string;
  qualificationProgress: number;
  qualificationRequired: number;
  referrerRewardPaise: number;
  refereeRewardPaise: number;
  qualifiedAt?: string;
  rewardedAt?: string;
  rejectionReason?: string;
  createdAt: string;
  replayed?: boolean;
}

export interface RiderReferralShareView {
  code: string;
  deepLink: string;
  message: string;
}

export interface RiderReferralSummaryView {
  code: string;
  deepLink: string;
  shareMessage: string;
  share: RiderReferralShareView;
  invitedCount: number;
  pendingCount: number;
  qualifiedCount: number;
  rewardedCount: number;
  totalRewardedPaise: number;
  joiningBonusPaise: number;
  captainQualifyTrips: number;
  captainQualifyWindowDays: number;
  events: RiderReferralEventView[];
}

export interface RiderShiftSuggestionView {
  dayOfWeek: number;
  hourIst: number;
  windowLabel: string;
  demandCount: number;
  completedCount: number;
  avgNetEarningsPaise: number;
  expectedEarningsPaise: number;
  score: number;
}

export interface RiderShiftSuggestionsView {
  generatedAt: string;
  windowDays: number;
  suggestions: RiderShiftSuggestionView[];
}

export interface RiderShiftWindowView {
  dayOfWeek: number;
  startHour: number;
  endHour: number;
  zoneId?: string;
}

const SHIFT_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function riderShiftSuggestionLabel(suggestion: RiderShiftSuggestionView): string {
  return `${SHIFT_DAY_NAMES[suggestion.dayOfWeek] ?? `Day ${suggestion.dayOfWeek}`} · ${suggestion.windowLabel} IST`;
}

export function riderReferralStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  switch (key) {
    case 'pending':
      return 'In progress';
    case 'qualified':
      return 'Qualified';
    case 'rewarded':
      return 'Reward credited';
    case 'rejected':
      return 'Not eligible';
    default:
      return key ? key.replace(/_/g, ' ') : 'Unknown';
  }
}

export function riderReferralProgressLabel(event: RiderReferralEventView): string {
  if (event.status === 'rewarded') return 'Reward credited';
  if (event.status === 'rejected') {
    return event.rejectionReason === 'QUALIFICATION_WINDOW_EXPIRED'
      ? 'Qualification window expired'
      : 'Not eligible';
  }
  const required = Math.max(1, Number(event.qualificationRequired) || 1);
  const progress = Math.max(0, Number(event.qualificationProgress) || 0);
  if (String(event.refereeType).toLowerCase() === 'customer') {
    return progress >= 1 ? 'First paid ride completed' : 'Waiting for first paid ride';
  }
  return `${Math.min(progress, required)} of ${required} trips`;
}

export type RiderStatementPreset = 'week' | 'month' | 'statement';

const PAYOUT_BLOCKER_LABELS: Record<string, string> = {
  INSTANT_PAYOUT_FLAG_DISABLED: 'Instant payout is not enabled yet.',
  LINKED_ACCOUNT_MISSING: 'Add and verify your payout account first.',
  KYC_NOT_VERIFIED: 'Payout account KYC is not verified yet.',
  PROVIDER_NOT_LIVE: 'Live payout provider is not active yet.',
  BELOW_MINIMUM_AMOUNT: 'Balance is below the minimum payout amount.',
  INSUFFICIENT_AVAILABLE_BALANCE: 'Amount exceeds your available balance.',
  VELOCITY_LIMIT_PER_DAY: 'Daily instant payout limit reached.',
  ZERO_AVAILABLE_BALANCE: 'No settled balance available yet.',
};

export function riderPayoutBlockerLabel(code: unknown): string {
  const key = String(code ?? '').trim().toUpperCase();
  return PAYOUT_BLOCKER_LABELS[key] ?? (key ? key.replace(/_/g, ' ').toLowerCase() : 'Payout blocked');
}

export function riderPayoutStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  switch (key) {
    case 'requested':
      return 'Requested';
    case 'processing':
      return 'Processing';
    case 'paid':
      return 'Paid';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    default:
      return key ? key.replace(/_/g, ' ') : 'Unknown';
  }
}

export function buildRiderStatementBreakdownRows(totals: RiderStatementTotalsView | undefined | null) {
  const t = totals ?? {};
  return [
    { key: 'gross', label: 'Gross fare', amountPaise: Number(t.grossFarePaise) || 0 },
    { key: 'commission', label: 'Commission', amountPaise: -(Number(t.commissionPaise) || 0) },
    { key: 'bonuses', label: 'Bonuses & incentives', amountPaise: Number(t.bonusesPaise) || 0 },
    { key: 'freeDay', label: 'Free-day commission saved', amountPaise: Number(t.freeDayCommissionSavedPaise) || 0 },
    { key: 'slab', label: 'Slab savings vs flat 15%', amountPaise: Number(t.slabSavingsVs15Paise) || 0 },
    { key: 'penalties', label: 'Penalties', amountPaise: -(Number(t.penaltiesPaise) || 0) },
    { key: 'adjustments', label: 'Adjustments', amountPaise: Number(t.adjustmentsPaise) || 0 },
    { key: 'fees', label: 'Payout fees', amountPaise: -(Number(t.payoutFeesPaise) || 0) },
    { key: 'payouts', label: 'Payouts received', amountPaise: -(Number(t.payoutsPaise) || 0) },
  ];
}

/** IST [from,to) statement range for a preset (week starts Monday). */
export function riderStatementRangeForPreset(
  preset: RiderStatementPreset,
  now: Date = new Date(),
): { from: string; to: string } {
  const offsetMs = 330 * 60_000;
  const nowMs = Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  const shifted = new Date(nowMs + offsetMs);
  const todayStart =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offsetMs;
  let from = todayStart;
  if (preset === 'week') {
    const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
    from = todayStart - daysSinceMonday * 86_400_000;
  } else {
    from = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - offsetMs;
  }
  return {
    from: new Date(from).toISOString(),
    to: new Date(todayStart + 86_400_000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Payment completion + QR voice chime gating
// ---------------------------------------------------------------------------

export function isRidePaymentPaid(
  paymentStatus: RidePaymentStatusView | null | undefined,
): boolean {
  return String(paymentStatus?.status ?? '').toLowerCase() === 'paid';
}

export function canSelectRiderPaymentMode(
  ride: RideView | null | undefined,
  paymentStatus?: RidePaymentStatusView | null,
): boolean {
  if (!ride) return false;
  if (isRidePaymentPaid(paymentStatus)) return false;
  if (String(ride.paymentStatus ?? '').toLowerCase() === 'paid') return false;
  return ride.status === 'payment_pending';
}

export function canEndRide(ride: RideView | null | undefined): boolean {
  return Boolean(ride && ['in_progress', 'arrived_drop'].includes(String(ride.status ?? '')));
}

export function rideLockedFarePaise(ride: RideView | null | undefined): number | undefined {
  if (!ride) return undefined;
  const candidates = [ride.lockedFarePaise, ride.fare?.totalChargePaise];
  for (const candidate of candidates) {
    const value = Number(candidate);
    if (Number.isSafeInteger(value) && value >= 0) return value;
  }
  return undefined;
}

/**
 * The QR voice chime is triggered only once, when the server reports a paid
 * company_qr payment (never on selection/pending and never from local state).
 */
export function shouldPlayRiderPaymentChime(
  previous: RidePaymentStatusView | null | undefined,
  next: RidePaymentStatusView | null | undefined,
  alreadyPlayed: boolean,
): boolean {
  if (alreadyPlayed || !next) return false;
  if (String(next.status ?? '').toLowerCase() !== 'paid') return false;
  if (String(previous?.status ?? '').toLowerCase() === 'paid') return false;
  const mode = String(next.mode ?? previous?.mode ?? '').trim().toLowerCase();
  const qrStatus = String(next.qrStatus ?? next.qr?.status ?? previous?.qrStatus ?? previous?.qr?.status ?? '')
    .trim()
    .toLowerCase();
  return mode === 'company_qr' || qrStatus === 'paid';
}

export function paymentModeAvailabilityLabel(entry: {
  mode?: string;
  available?: boolean;
  reasonCode?: string;
  label?: string;
}): string {
  if (entry.available) return entry.label || `Available: ${ridePaymentModeLabel(entry.mode)}`;
  return entry.label || `Unavailable: ${String(entry.reasonCode ?? 'not configured').replace(/_/g, ' ')}`;
}
