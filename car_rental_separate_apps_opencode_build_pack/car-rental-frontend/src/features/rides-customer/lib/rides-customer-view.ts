/**
 * Pure customer ride-flow helpers (Phase 7.1).
 *
 * Everything here is deterministic and side-effect free (except the explicitly
 * named sessionStorage OTP helpers, which fail closed when storage is absent).
 * No driver, fare, ETA or coordinate is ever invented in the UI.
 */

import type {
  RideFareBreakdown,
  RideGeoPoint,
  RideLocation,
  RidePaymentMode,
  RidePaymentStatus,
  RidePincodeResolved,
  RidePincodeSuggestion,
  RideQuoteResponse,
  RideReceipt,
  RideSavingsLine,
  RideStatus,
  RideVehicleClass,
  RideView,
} from '../types';

export const RIDE_VEHICLE_CLASS_ORDER: RideVehicleClass[] = [
  'BIKE',
  'AUTO',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
];

export const RIDE_VEHICLE_CLASS_META: Record<
  RideVehicleClass,
  { label: string; blurb: string }
> = {
  BIKE: { label: 'Bike', blurb: 'Quick solo ride for one rider' },
  AUTO: { label: 'Auto', blurb: 'Compact three-wheeler for short trips' },
  CAB_MINI: { label: 'Cab Mini', blurb: 'Compact cab for everyday trips' },
  CAB_PRIME: { label: 'Cab Prime', blurb: 'Comfortable sedan for longer trips' },
  CAB_SUV: { label: 'Cab SUV', blurb: 'Extra space for groups and luggage' },
};

export const RIDE_PAYMENT_MODE_ORDER: RidePaymentMode[] = ['online', 'company_qr', 'cash'];

export const RIDE_PAYMENT_MODE_META: Record<
  RidePaymentMode,
  { label: string; blurb: string; payLabel?: string }
> = {
  online: {
    label: 'Pay online',
    blurb: 'UPI / card in the app. Payment is confirmed only after the verified gateway webhook.',
    payLabel: 'Pay online now',
  },
  company_qr: {
    label: 'Company UPI QR',
    blurb: 'Scan the trip-bound company QR shown by your driver at drop.',
  },
  cash: {
    label: 'Cash to driver',
    blurb: 'Pay the driver directly. The driver records collection after drop OTP.',
  },
};

export const RIDE_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  searching_driver: 'Finding a driver',
  driver_assigned: 'Driver assigned',
  en_route_pickup: 'Driver on the way',
  arrived_pickup: 'Driver at pickup',
  in_progress: 'On trip',
  arrived_drop: 'Arrived at drop',
  payment_pending: 'Payment pending',
  completed: 'Completed',
  closed: 'Closed',
  cancelled_by_customer: 'Cancelled by you',
  cancelled_by_driver: 'Cancelled by driver',
  no_driver_found: 'No driver found',
  no_show_customer: 'Customer no-show',
  expired: 'Request expired',
  disputed: 'Under dispute review',
  refunded: 'Refunded',
};

export const RIDE_STATUS_DESCRIPTIONS: Record<string, string> = {
  scheduled:
    'Your ride is scheduled. A driver is assigned shortly before your pickup time; free cancellation applies until 15 minutes before pickup.',
  searching_driver:
    'Searching for a nearby driver. Offers are sent in waves; driver details appear only after a driver accepts.',
  driver_assigned: 'A driver accepted your ride and will start toward your pickup.',
  en_route_pickup: 'Your driver is on the way to pickup. Share your OTP only after they arrive and you verify the vehicle.',
  arrived_pickup: 'Your driver has arrived at pickup. Verify the vehicle and share your OTP.',
  in_progress: 'You are on the way to your drop. The fare stays the exact server-locked fare.',
  arrived_drop: 'You have arrived at your drop. Payment and completion come next.',
  payment_pending: 'Trip ended. Complete payment; the ride completes only after payment is recorded.',
  completed: 'Ride completed. Rate your driver and open your receipt any time.',
  closed: 'This ride is closed. Your receipt stays available below.',
  cancelled_by_customer: 'You cancelled this ride. Any fee or refund is shown exactly as recorded by the server.',
  cancelled_by_driver: 'The driver cancelled this ride. Any refund snapshot is shown below.',
  no_driver_found: 'We could not find a driver for this request. You can search again with current fares.',
  no_show_customer: 'This ride was marked as a customer no-show. Check the fare snapshot and support if needed.',
  expired: 'This ride request expired before a driver accepted it.',
  disputed: 'This ride is under dispute review. The original fare snapshot remains unchanged.',
  refunded: 'A refund has been recorded for this ride. Check the receipt for the server-verified facts.',
};

const STATUS_TONES: Record<string, 'ok' | 'info' | 'warn' | 'danger' | 'neutral'> = {
  scheduled: 'info',
  searching_driver: 'info',
  driver_assigned: 'info',
  en_route_pickup: 'info',
  arrived_pickup: 'info',
  in_progress: 'ok',
  arrived_drop: 'ok',
  payment_pending: 'warn',
  completed: 'ok',
  closed: 'ok',
  cancelled_by_customer: 'danger',
  cancelled_by_driver: 'danger',
  no_driver_found: 'danger',
  no_show_customer: 'warn',
  expired: 'danger',
  disputed: 'warn',
  refunded: 'ok',
};

export const RIDE_ACTIVE_STATUSES = [
  'scheduled',
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

export const RIDE_CANCELLABLE_STATUSES = [
  'scheduled',
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export const RIDE_PENDING_PICKUP_OTP_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export const RIDE_RATING_ELIGIBLE_STATUSES = ['completed', 'closed'] as const;

export const RIDE_COMPLETED_STATUSES = ['completed', 'closed', 'disputed', 'refunded'] as const;

export const RIDE_CANCEL_REASONS = [
  { code: 'changed_plan', label: 'Changed my plan' },
  { code: 'driver_too_far', label: 'Driver is too far away' },
  { code: 'waiting_too_long', label: 'Waiting too long' },
  { code: 'wrong_pickup', label: 'Wrong pickup location' },
  { code: 'booked_by_mistake', label: 'Booked by mistake' },
  { code: 'other', label: 'Other reason' },
] as const;

export const RIDE_RATING_TAGS = [
  { value: 'safe_driving', label: 'Safe driving' },
  { value: 'on_time', label: 'On time' },
  { value: 'clean_vehicle', label: 'Clean vehicle' },
  { value: 'polite_driver', label: 'Polite driver' },
  { value: 'smooth_ride', label: 'Smooth ride' },
  { value: 'good_music', label: 'Good music' },
] as const;

export const RIDE_PICKUP_OTP_SESSION_PREFIX = 'wh-rides-pickup-otp:';

export function rideStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim();
  if (!key) return 'Status unavailable';
  return RIDE_STATUS_LABELS[key] ?? key.replace(/_/g, ' ');
}

export function rideStatusTone(status: unknown): 'ok' | 'info' | 'warn' | 'danger' | 'neutral' {
  return STATUS_TONES[String(status ?? '').trim()] ?? 'neutral';
}

export function rideStatusDescription(status: unknown): string {
  const key = String(status ?? '').trim();
  return RIDE_STATUS_DESCRIPTIONS[key] ?? 'Current ride status as reported by the server.';
}

export function isRideActiveStatus(status: unknown): boolean {
  return (RIDE_ACTIVE_STATUSES as readonly string[]).includes(String(status ?? '').trim());
}

export function canCustomerCancelRide(ride: Pick<RideView, 'status'> | null | undefined): boolean {
  return (RIDE_CANCELLABLE_STATUSES as readonly string[]).includes(String(ride?.status ?? '').trim());
}

export function canRateRide(ride: RideView | null | undefined): boolean {
  if (!ride) return false;
  if (!(RIDE_RATING_ELIGIBLE_STATUSES as readonly string[]).includes(String(ride.status ?? ''))) return false;
  return ride.rating === undefined || ride.rating === null;
}

export function isPaymentPendingRide(ride: Pick<RideView, 'status'> | null | undefined): boolean {
  return String(ride?.status ?? '') === 'payment_pending';
}

export function shouldShowPaymentSection(
  ride: RideView | null | undefined,
  payment: RidePaymentStatus | null | undefined,
): boolean {
  if (!ride) return false;
  const status = String(ride.status ?? '');
  if (status === 'payment_pending') return true;
  if (['completed', 'closed', 'disputed', 'refunded'].includes(status)) return true;
  if (payment?.status === 'paid' || ride.paymentStatus === 'paid') return true;
  return false;
}

export function formatPaise(paise: unknown): string {
  const value = Number(paise);
  const safe = Number.isFinite(value) ? value / 100 : 0;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `\u20B9${safe.toFixed(2)}`;
  }
}

function formatIstDateTime(iso: unknown): string {
  if (!iso) return '';
  const date = new Date(String(iso));
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRideDateTime(iso: unknown): string {
  return formatIstDateTime(iso);
}

export function formatRideClockTime(iso: unknown): string {
  if (!iso) return '';
  const date = new Date(String(iso));
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRideExpiry(iso: unknown): string {
  return formatIstDateTime(iso);
}

export function formatSecondsAge(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  if (safe < 60) return `${safe}s ago`;
  if (safe < 3600) return `${Math.floor(safe / 60)}m ago`;
  return `${Math.floor(safe / 3600)}h ago`;
}

export function formatVehicleClass(vehicleClass: unknown): string {
  const key = String(vehicleClass ?? '').trim() as RideVehicleClass;
  return RIDE_VEHICLE_CLASS_META[key]?.label ?? (key ? key.replace(/_/g, ' ') : 'Ride');
}

export function vehicleBlurb(vehicleClass: unknown): string {
  const key = String(vehicleClass ?? '').trim() as RideVehicleClass;
  return RIDE_VEHICLE_CLASS_META[key]?.blurb ?? 'Local ride category';
}

export function orderedVehicleClasses(classes: unknown): RideVehicleClass[] {
  if (!Array.isArray(classes)) return [];
  const set = new Set(classes.map((item) => String(item)));
  return RIDE_VEHICLE_CLASS_ORDER.filter((klass) => set.has(klass));
}

export function quotePaymentModeOptions(quote: RideQuoteResponse | null | undefined): RidePaymentMode[] {
  const allowed = new Set((quote?.allowedPaymentModes ?? []).map((mode) => String(mode).trim()));
  return RIDE_PAYMENT_MODE_ORDER.filter((mode) => allowed.has(mode));
}

export function paymentModeLabel(mode: unknown): string {
  const key = String(mode ?? '').trim() as RidePaymentMode;
  return RIDE_PAYMENT_MODE_META[key]?.label ?? (key ? key.replace(/_/g, ' ') : 'Payment mode pending');
}

export function paymentModeBlurb(mode: unknown): string {
  const key = String(mode ?? '').trim() as RidePaymentMode;
  return RIDE_PAYMENT_MODE_META[key]?.blurb ?? 'Payment availability is confirmed by the server.';
}

export function paymentStatusLabel(status: unknown): string {
  const key = String(status ?? 'pending').trim().toLowerCase();
  const labels: Record<string, string> = {
    pending: 'Payment pending',
    paid: 'Paid',
    failed: 'Payment failed',
    refunded: 'Refunded',
    partially_refunded: 'Partially refunded',
  };
  return labels[key] ?? key.replace(/_/g, ' ');
}

export function paymentModeReasonLabel(reasonCode: unknown): string {
  const key = String(reasonCode ?? '').trim();
  const labels: Record<string, string> = {
    NOT_CONFIGURED_IN_ZONE: 'Not enabled in this ride zone',
    PROVIDER_NOT_CONFIGURED: 'Payment gateway is not configured',
    UPI_QR_PROVIDER_NOT_CONFIGURED: 'Company UPI QR provider is not configured',
    CASH_MODE_DISABLED: 'Cash mode is disabled for this environment',
    SETTLEMENT_MODE_DISABLED: 'Settlement mode is disabled in production',
    CASH_MODE_GATE_BLOCKED: 'Cash pilot approval or Route eligibility is missing',
    ZONE_LAUNCH_CONFIG_MISSING: 'Zone launch configuration is missing',
    ZONE_LAUNCH_DISABLED: 'This launch mode is disabled for the zone',
    ZONE_FINANCE_SIGNOFF_REF_REQUIRED: 'Finance sign-off reference is missing for this zone',
    ZONE_ROUTE_PA_APPROVAL_REF_REQUIRED: 'Route/PA approval reference is missing for this zone',
    ZONE_CASH_PERSONAL_QR_DISABLED: 'Cash/personal QR is disabled for this zone',
    ZONE_COMPANY_QR_DISABLED: 'Company UPI QR is disabled for this zone',
    ZONE_SPLIT_SETTLEMENT_DISABLED: 'Split settlement is disabled for this zone',
    ZONE_INSTANT_PAYOUT_DISABLED: 'Instant payout is disabled for this zone',
  };
  return labels[key] ?? 'Unavailable right now';
}

export function formatRideEtaLabel(input: {
  etaMin?: number;
  approximate?: boolean;
  status?: string;
} | null | undefined): string {
  if (!input) return 'ETA unavailable';
  const eta = Number(input.etaMin);
  if (input.etaMin !== undefined && input.etaMin !== null && Number.isFinite(eta) && eta >= 0) {
    const mins = Math.max(0, Math.round(eta));
    return input.approximate
      ? `Approx. ETA ~${mins} min (approximate estimate)`
      : `Estimated ETA ~${mins} min`;
  }
  if (String(input.status ?? '') === 'searching_driver') return 'ETA pending \u2014 no driver assigned yet';
  if (String(input.status ?? '') === 'no_driver_found') return 'ETA unavailable';
  return 'ETA pending';
}

export function formatQuoteEtaLabel(
  quote: { durationMin?: number; approximate?: boolean } | null | undefined,
): string {
  if (!quote) return 'ETA unavailable';
  const mins = Math.max(0, Math.round(Number(quote.durationMin) || 0));
  return quote.approximate
    ? `Approx. ETA ~${mins} min (approximate route estimate)`
    : `Estimated travel ~${mins} min`;
}

export function describeRouteApproximation(input: {
  approximate?: boolean;
  distanceSource?: string;
} | null | undefined): { label: string; detail: string } {
  if (!input) return { label: 'Route not checked', detail: '' };
  if (input.approximate) {
    return {
      label: 'Approximate road distance & ETA',
      detail: `Distance source: ${input.distanceSource || 'approximate provider'}. This is an estimate, not a live-traffic guarantee.`,
    };
  }
  return {
    label: 'Road distance verified; ETA is still an estimate',
    detail: `Distance source: ${input.distanceSource || 'routing provider'}. Travel time can vary with traffic.`,
  };
}

export interface FareDisplayLine {
  key: string;
  label: string;
  amountPaise: number;
  hint?: string;
}

export interface FareSavingsInput {
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  savingsLines?: RideSavingsLine[];
  payableTotalPaise?: number;
}

/** Prefer v3 instant discount; fall back to legacy cashback snapshots. */
export function effectiveDiscountPaise(input: FareSavingsInput | null | undefined): number {
  const discount = Number(input?.discountAppliedPaise);
  if (Number.isFinite(discount) && discount > 0) return Math.trunc(discount);
  const cashback = Number(input?.cashbackAppliedPaise);
  return Number.isFinite(cashback) && cashback > 0 ? Math.trunc(cashback) : 0;
}

/** Net payable for a quote from server fields (never recomputes tax/discount). */
export function quotePayableTotalPaise(
  quote: RideQuoteResponse | null | undefined,
): number {
  if (!quote) return 0;
  const payable = Number(quote.payableTotalPaise);
  if (Number.isFinite(payable) && payable >= 0) return Math.trunc(payable);
  const total = Math.trunc(Number(quote.fare?.totalChargePaise) || 0);
  return Math.max(0, total - effectiveDiscountPaise(quote));
}

/**
 * Server-priced fare breakdown in display order. Never computes or mutates a
 * fare; it only formats the integer paise fields returned by the backend.
 */
export function buildFareLines(
  fare: Partial<RideFareBreakdown> | null | undefined,
  savings?: FareSavingsInput | null,
): FareDisplayLine[] {
  const src = fare ?? {};
  const num = (value: unknown) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
  };
  const base = num(src.baseFarePaise);
  const distance = num(src.distanceFarePaise);
  const time = num(src.timeFarePaise);
  const night = num(src.nightFarePaise);
  const waiting = num(src.waitingFarePaise);
  const pickupComp = num(src.pickupCompensationPaise);
  const extraStop = num(src.extraStopFarePaise);
  const subtotal = num(src.fareSubtotalPaise);
  const platformFee = num(src.platformFeePaise);
  const platformCharge = num(src.platformFeeChargePaise);
  const tax = num(src.taxPaise);
  const passThrough = num(src.passThroughPaise);
  const total = num(src.totalChargePaise);
  const discount = effectiveDiscountPaise(savings);

  const lines: FareDisplayLine[] = [
    { key: 'base', label: 'Base fare', amountPaise: base },
    { key: 'distance', label: 'Distance fare', amountPaise: distance },
    { key: 'time', label: 'Time fare', amountPaise: time },
  ];
  if (night > 0) lines.push({ key: 'night', label: 'Night surcharge', amountPaise: night });
  if (waiting > 0) lines.push({ key: 'waiting', label: 'Waiting charge (verified)', amountPaise: waiting });
  if (pickupComp > 0) {
    lines.push({ key: 'pickup_compensation', label: 'Pickup compensation (verified)', amountPaise: pickupComp });
  }
  if (extraStop > 0) lines.push({ key: 'extra_stop', label: 'Extra stops', amountPaise: extraStop });
  lines.push({ key: 'subtotal', label: 'Fare subtotal', amountPaise: subtotal });
  if (platformFee > 0 && platformCharge === 0) {
    lines.push({
      key: 'platform_fee',
      label: 'Platform fee (waived)',
      amountPaise: 0,
      hint: `Listed fee ${formatPaise(platformFee)} waived by your Kwiqdo Pass.`,
    });
  } else {
    lines.push({
      key: 'platform_fee',
      label: 'Platform fee',
      amountPaise: platformCharge || platformFee,
    });
  }
  lines.push({ key: 'tax', label: 'Taxes (GST)', amountPaise: tax });
  if (passThrough > 0) lines.push({ key: 'pass_through', label: 'Tolls / pass-through', amountPaise: passThrough });
  if (discount > 0) {
    const explicitLabel = savings?.savingsLines?.[0]?.label;
    lines.push({
      key: 'ride_discount',
      label: explicitLabel || savings?.discountRuleLabel || 'Ride discount (platform-funded)',
      amountPaise: -discount,
      hint: 'Platform-funded instant discount applied to fare before tax/fees.',
    });
  }
  const payableTotal =
    discount > 0
      ? Math.max(
          0,
          Number.isFinite(Number(savings?.payableTotalPaise))
            ? Math.trunc(Number(savings?.payableTotalPaise))
            : total - discount,
        )
      : total;
  lines.push({
    key: 'total',
    label: discount > 0 ? 'Total payable after discount' : 'Total payable',
    amountPaise: payableTotal,
  });
  return lines;
}

export function receiptFareLines(receipt: RideReceipt | null | undefined): FareDisplayLine[] {
  const breakdown = receipt?.fareBreakdown;
  if (!breakdown || typeof breakdown !== 'object') return [];
  return buildFareLines(breakdown as Partial<RideFareBreakdown>, receipt);
}

export function describeCancellationPolicy(policy: Record<string, any> | null | undefined): string[] {
  const src = policy && typeof policy === 'object' ? policy : {};
  const money = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? formatPaise(n) : '';
  };
  const out: string[] = [];
  const freeWindow = Number(src.freeWindowMinutes);
  if (Number.isFinite(freeWindow) && freeWindow >= 0) {
    out.push(`Free cancellation window: ${freeWindow} minute${freeWindow === 1 ? '' : 's'} after assignment.`);
  }
  const matrix = src.customerFeeMatrix && typeof src.customerFeeMatrix === 'object' ? src.customerFeeMatrix : {};
  const afterAssign = money(matrix.afterAssignBeforeArrivalPaise ?? src.customerFeePaise);
  out.push(
    afterAssign
      ? `After driver assignment (before pickup arrival): ${afterAssign} fee may apply, unless waived by GPS/policy evidence.`
      : 'After driver assignment (before pickup arrival): no fee in the zone default shown; server evidence rules still apply.',
  );
  const noShow = money(matrix.arrivedPickupNoShowPaise ?? src.noShowFeePaise ?? src.customerFeePaise);
  out.push(
    noShow
      ? `After verified pickup arrival / no-show: up to ${noShow} may apply.`
      : 'After verified pickup arrival / no-show: no fee in the zone default shown; the server computes any waiting evidence separately.',
  );
  out.push('The server records the final fee/refund snapshot with GPS evidence; the app never charges an unverified amount.');
  return out;
}

export interface RideProgressStep {
  key: 'requested' | 'assigned' | 'pickup' | 'trip' | 'complete';
  label: string;
  state: 'done' | 'current' | 'upcoming';
}

export function buildRideProgress(ride: RideView | null | undefined): {
  steps: RideProgressStep[];
  exception: boolean;
} {
  if (!ride) {
    return {
      exception: false,
      steps: [
        { key: 'requested', label: 'Requested', state: 'upcoming' },
        { key: 'assigned', label: 'Driver assigned', state: 'upcoming' },
        { key: 'pickup', label: 'Pickup OTP', state: 'upcoming' },
        { key: 'trip', label: 'On trip', state: 'upcoming' },
        { key: 'complete', label: 'Payment & complete', state: 'upcoming' },
      ],
    };
  }
  const status = String(ride.status ?? '');
  const exceptionStatuses = [
    'cancelled_by_customer',
    'cancelled_by_driver',
    'no_driver_found',
    'no_show_customer',
    'expired',
    'disputed',
    'refunded',
  ];
  const exception = exceptionStatuses.includes(status);
  const afterAssigned = [
    'en_route_pickup',
    'arrived_pickup',
    'in_progress',
    'arrived_drop',
    'payment_pending',
    'completed',
    'closed',
  ];
  const afterPickup = ['in_progress', 'arrived_drop', 'payment_pending', 'completed', 'closed'];
  const afterTrip = ['arrived_drop', 'payment_pending', 'completed', 'closed'];
  const completed = ['completed', 'closed'].includes(status);

  const requestedDone =
    Boolean(ride.assignedAt || ride.arrivedPickupAt || ride.startedAt || ride.arrivedDropAt || ride.completedAt) ||
    afterAssigned.includes(status);
  const assignedDone =
    Boolean(ride.arrivedPickupAt || ride.startedAt || ride.arrivedDropAt || ride.completedAt) ||
    afterPickup.includes(status);
  const pickupDone =
    Boolean(ride.startedAt || ride.arrivedDropAt || ride.completedAt) || afterPickup.includes(status);
  const tripDone =
    Boolean(ride.arrivedDropAt || ride.completedAt) || afterTrip.includes(status);
  const completeDone = Boolean(ride.completedAt) || completed;

  const stepState = (
    done: boolean,
    currentStatuses: string[],
  ): RideProgressStep['state'] => {
    if (done) return 'done';
    if (currentStatuses.includes(status)) return 'current';
    return 'upcoming';
  };

  const steps: RideProgressStep[] = [
    { key: 'requested', label: 'Requested', state: stepState(requestedDone, ['searching_driver']) },
    {
      key: 'assigned',
      label: 'Driver assigned',
      state: stepState(assignedDone, ['driver_assigned', 'en_route_pickup']),
    },
    { key: 'pickup', label: 'Pickup OTP', state: stepState(pickupDone, ['arrived_pickup']) },
    { key: 'trip', label: 'On trip', state: stepState(tripDone, ['in_progress']) },
    {
      key: 'complete',
      label: 'Payment & complete',
      state: stepState(completeDone, ['arrived_drop', 'payment_pending']),
    },
  ];
  return { steps, exception };
}

export function buildRidePoint(location: RideLocation | null | undefined): RideGeoPoint {
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) {
    throw new Error('A pickup and drop location with valid coordinates is required.');
  }
  const label = String(location.addressLabel ?? '').trim().slice(0, 200);
  return {
    lat: location.lat,
    lng: location.lng,
    ...(location.pincode && /^[1-9][0-9]{5}$/.test(location.pincode) ? { pincode: location.pincode } : {}),
    ...(label ? { addressLabel: label } : {}),
  };
}

export function validCoordinatePair(lat: unknown, lng: unknown): boolean {
  const latN = Number(lat);
  const lngN = Number(lng);
  return Number.isFinite(latN) && Number.isFinite(lngN) && latN >= -90 && latN <= 90 && lngN >= -180 && lngN <= 180;
}

export function shortenAddressLabel(value: string | undefined | null, fallback = 'Location'): string {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  return text.length > 70 ? `${text.slice(0, 67)}...` : text;
}

export function pincodeSuggestionLabel(row: RidePincodeSuggestion): string {
  const parts = [row.city || row.district, row.state].filter(Boolean).join(', ');
  return parts ? `${row.pincode} \u00B7 ${parts}` : row.pincode;
}

export function pincodeSuggestionHint(row: RidePincodeSuggestion): string {
  const base =
    row.hint ||
    [
      row.pincode,
      row.city || row.district,
      row.state,
      row.areaType,
    ]
      .filter(Boolean)
      .join(' \u00B7 ');
  const places = Array.isArray(row.places) && row.places.length ? row.places.slice(0, 2).join(', ') : '';
  return [base, places ? `Areas: ${places}` : '', row.matchNote].filter(Boolean).join(' \u00B7 ');
}

export function buildPincodeLocation(
  row: Pick<RidePincodeSuggestion, 'pincode' | 'city' | 'state' | 'district'>,
  resolved: RidePincodeResolved,
): RideLocation | null {
  if (!validCoordinatePair(resolved?.lat, resolved?.lng)) return null;
  const pincode = String(resolved.pincode || row?.pincode || '').trim();
  if (!/^[1-9][0-9]{5}$/.test(pincode)) return null;
  const city = row?.city || row?.district || '';
  const state = row?.state || '';
  const place = [city, state].filter(Boolean).join(', ');
  const addressLabel = place
    ? `${pincode} \u00B7 ${place} (pincode centroid)`
    : `${pincode} (pincode centroid)`;
  const accuracyKm = Number(resolved.accuracyKm);
  return {
    lat: Number(resolved.lat),
    lng: Number(resolved.lng),
    pincode,
    addressLabel: addressLabel.slice(0, 200),
    source: 'pincode_centroid',
    approximate: true,
    ...(Number.isFinite(accuracyKm) && accuracyKm >= 0 ? { accuracyKm } : {}),
    ...(resolved.precision ? { precision: resolved.precision } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
  };
}

export function buildDeviceLocation(input: {
  lat: number;
  lng: number;
  accuracyM?: number;
  nearest?: { pincode?: string; distanceKm?: number } | null;
}): RideLocation | null {
  if (!validCoordinatePair(input?.lat, input?.lng)) return null;
  const pincode = String(input?.nearest?.pincode ?? '').trim();
  const validPin = /^[1-9][0-9]{5}$/.test(pincode) ? pincode : undefined;
  const accuracy = Number(input.accuracyM);
  return {
    lat: Number(input.lat),
    lng: Number(input.lng),
    ...(validPin ? { pincode: validPin } : {}),
    addressLabel: validPin ? `Current location \u00B7 near PIN ${validPin}` : 'Current location (device GPS)',
    source: 'device_geolocation',
    approximate: false,
    ...(Number.isFinite(accuracy) && accuracy >= 0 ? { accuracyM: Math.round(accuracy) } : {}),
  };
}

export function locationAccuracyLabel(location: RideLocation | null | undefined): string {
  if (!location) return '';
  if (location.source === 'device_geolocation') {
    const acc = Number(location.accuracyM);
    return Number.isFinite(acc) && acc > 0
      ? `Device GPS \u00B1${Math.round(acc)} m (honest device accuracy, not a guaranteed pin)`
      : 'Device GPS location (accuracy not reported)';
  }
  const km = Number(location.accuracyKm);
  const precision = location.precision ? ` ${location.precision}` : '';
  return Number.isFinite(km) && km > 0
    ? `Pincode centroid${precision} \u00B1${km} km \u2014 approximate area, not an exact address`
    : `Pincode centroid${precision} \u2014 approximate area, not an exact address`;
}

export function swapLocations(
  pickup: RideLocation | null,
  drop: RideLocation | null,
): { pickup: RideLocation | null; drop: RideLocation | null } {
  return { pickup: drop, drop: pickup };
}

export function isQuoteExpired(quote: Pick<RideQuoteResponse, 'expiresAt'> | null | undefined, nowMs = Date.now()): boolean {
  if (!quote?.expiresAt) return true;
  const expiry = new Date(quote.expiresAt).getTime();
  return !Number.isFinite(expiry) || expiry <= nowMs;
}

export function quoteSecondsRemaining(quote: Pick<RideQuoteResponse, 'expiresAt'> | null | undefined, nowMs = Date.now()): number {
  if (!quote?.expiresAt) return 0;
  const expiry = new Date(quote.expiresAt).getTime();
  if (!Number.isFinite(expiry)) return 0;
  return Math.max(0, Math.ceil((expiry - nowMs) / 1000));
}

export function validateQuoteNotes(pickupNote: string, dropNote: string): {
  ok: boolean;
  errors: { pickupNote?: string; dropNote?: string };
} {
  const errors: { pickupNote?: string; dropNote?: string } = {};
  if (String(pickupNote ?? '').trim().length > 200) {
    errors.pickupNote = 'Pickup note must be 200 characters or fewer.';
  }
  if (String(dropNote ?? '').trim().length > 200) {
    errors.dropNote = 'Drop note must be 200 characters or fewer.';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateCancelInput(input: {
  reasonCode: string;
  note?: string;
}): { ok: boolean; errors: { reasonCode?: string; note?: string } } {
  const errors: { reasonCode?: string; note?: string } = {};
  const reasonCode = String(input?.reasonCode ?? '').trim();
  if (!reasonCode) errors.reasonCode = 'Choose a cancellation reason.';
  else if (reasonCode.length > 64) errors.reasonCode = 'Cancellation reason must be 64 characters or fewer.';
  if (String(input?.note ?? '').trim().length > 500) {
    errors.note = 'Cancellation note must be 500 characters or fewer.';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateRatingInput(input: {
  rating: number | null;
  comment?: string;
  tags?: string[];
}): { ok: boolean; errors: { rating?: string; comment?: string; tags?: string } } {
  const errors: { rating?: string; comment?: string; tags?: string } = {};
  const rating = Number(input?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    errors.rating = 'Choose a rating from 1 to 5 stars.';
  }
  if (String(input?.comment ?? '').trim().length > 500) {
    errors.comment = 'Review comment must be 500 characters or fewer.';
  }
  const tags = Array.isArray(input?.tags) ? input.tags : [];
  if (tags.length > 10) errors.tags = 'Choose up to 10 tags.';
  else if (tags.some((tag) => !String(tag ?? '').trim() || String(tag).trim().length > 40)) {
    errors.tags = 'Each tag must be 1-40 characters.';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function buildRatingPayload(input: {
  rating: number;
  comment?: string;
  tags?: string[];
}): { rating: number; comment?: string; tags?: string[] } {
  const comment = String(input.comment ?? '').trim();
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((tag) => String(tag ?? '').trim().toLowerCase()).filter(Boolean))]
    : [];
  return {
    rating: Number(input.rating),
    ...(comment ? { comment } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

export function buildCreateRidePayload(input: {
  quoteToken: string;
  paymentMode?: string;
  pickupNote?: string;
  dropNote?: string;
  scheduledAt?: string;
}): {
  quoteToken: string;
  paymentMode?: RidePaymentMode;
  pickupNote?: string;
  dropNote?: string;
  scheduledAt?: string;
} {
  const pickupNote = String(input.pickupNote ?? '').trim();
  const dropNote = String(input.dropNote ?? '').trim();
  const paymentMode = String(input.paymentMode ?? '').trim() as RidePaymentMode;
  const scheduledAt = String(input.scheduledAt ?? '').trim();
  return {
    quoteToken: input.quoteToken,
    ...(RIDE_PAYMENT_MODE_ORDER.includes(paymentMode) ? { paymentMode } : {}),
    ...(pickupNote ? { pickupNote } : {}),
    ...(dropNote ? { dropNote } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
  };
}

export function canPayOnline(
  ride: Pick<RideView, 'status'> | null | undefined,
  payment: RidePaymentStatus | null | undefined,
): boolean {
  if (!ride || !payment) return false;
  if (String(ride.status ?? '') !== 'payment_pending') return false;
  const status = String(payment.status ?? 'pending').toLowerCase();
  if (['paid', 'refunded', 'partially_refunded'].includes(status)) return false;
  const availability = payment.paymentModeAvailability;
  if (Array.isArray(availability) && availability.length) {
    const online = availability.find((entry) => String(entry.mode) === 'online');
    return Boolean(online?.available);
  }
  return !payment.mode || String(payment.mode) === 'online';
}

export function availablePaymentModes(payment: RidePaymentStatus | null | undefined) {
  return Array.isArray(payment?.paymentModeAvailability) ? payment!.paymentModeAvailability : [];
}

export function canShowCompanyQr(ride: RideView | null | undefined, payment: RidePaymentStatus | null | undefined): boolean {
  const qr = payment?.qr ?? ride?.qr;
  return Boolean(qr && String(qr.upiUri ?? '').trim());
}

export function paymentQrStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  if (key === 'active') return 'Company UPI QR active';
  if (key === 'paid') return 'Company UPI QR paid';
  if (key === 'expired') return 'Company UPI QR expired';
  if (key === 'replaced') return 'Company UPI QR replaced';
  return key ? `QR ${key}` : 'Company UPI QR';
}

export function pickupOtpVisible(ride: Pick<RideView, 'status'> | null | undefined): boolean {
  return (RIDE_PENDING_PICKUP_OTP_STATUSES as readonly string[]).includes(String(ride?.status ?? ''));
}

export function shouldClearStoredPickupOtp(ride: Pick<RideView, 'status'> | null | undefined): boolean {
  if (!ride) return false;
  return !pickupOtpVisible(ride);
}

export function pickupOtpStorageKey(rideId: string): string {
  return `${RIDE_PICKUP_OTP_SESSION_PREFIX}${String(rideId ?? '').trim()}`;
}

export function storePickupOtp(rideId: string, otp: string | undefined | null): void {
  const id = String(rideId ?? '').trim();
  const value = String(otp ?? '').trim();
  if (!id || !/^[0-9]{4,6}$/.test(value)) return;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(pickupOtpStorageKey(id), value);
  } catch {
    /* session storage unavailable; OTP remains in component state only */
  }
}

export function readStoredPickupOtp(rideId: string): string {
  const id = String(rideId ?? '').trim();
  if (!id) return '';
  try {
    if (typeof sessionStorage === 'undefined') return '';
    const value = String(sessionStorage.getItem(pickupOtpStorageKey(id)) ?? '').trim();
    return /^[0-9]{4,6}$/.test(value) ? value : '';
  } catch {
    return '';
  }
}

export function clearStoredPickupOtp(rideId: string): void {
  const id = String(rideId ?? '').trim();
  if (!id) return;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(pickupOtpStorageKey(id));
  } catch {
    /* ignore */
  }
}

export function buildRideSharePath(token: string): string {
  return `/rides/track/${encodeURIComponent(String(token ?? '').trim())}`;
}

export function newRideIdempotencyKey(prefix = 'rides-customer'): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  const random =
    cryptoObj && typeof cryptoObj.randomUUID === 'function'
      ? cryptoObj.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const safePrefix = String(prefix || 'rides-customer').replace(/[^A-Za-z0-9._:-]/g, '-');
  return `${safePrefix}-${random}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 128);
}

export function buildTimelineForRide(ride: RideView | null | undefined): Array<{ label: string; at?: string }> {
  if (!ride) return [];
  const out: Array<{ label: string; at?: string }> = [];
  if (ride.createdAt) out.push({ label: 'Requested', at: ride.createdAt });
  if (ride.assignedAt) out.push({ label: 'Driver assigned', at: ride.assignedAt });
  if (ride.arrivedPickupAt) out.push({ label: 'Arrived at pickup', at: ride.arrivedPickupAt });
  if (ride.startedAt) out.push({ label: 'Ride started (OTP verified)', at: ride.startedAt });
  if (ride.arrivedDropAt) out.push({ label: 'Arrived at drop', at: ride.arrivedDropAt });
  if (ride.completedAt) out.push({ label: 'Completed', at: ride.completedAt });
  if (ride.cancelledAt) out.push({ label: 'Cancelled', at: ride.cancelledAt });
  if (ride.ratedAt) out.push({ label: 'Rated', at: ride.ratedAt });
  return out;
}

const RIDE_ERROR_MESSAGES: Record<string, string> = {
  RIDES_DISABLED: 'Local rides are currently disabled for this workspace or zone.',
  RIDE_ZONE_NOT_SERVICEABLE:
    'Pickup or drop is outside the active ride zones, or the two points are in different ride zones.',
  RIDE_VEHICLE_CLASS_NOT_ENABLED: 'That ride category is not enabled in this zone. Refresh fares and pick another category.',
  RIDE_PAYMENT_MODE_NOT_ALLOWED: 'That payment preference is not allowed in this zone. Pick another available mode.',
  RIDE_QUOTE_EXPIRED: 'This fare quote expired. Refresh fares to get a new locked estimate before confirming.',
  RIDE_QUOTE_ALREADY_USED: 'This fare quote was already used. Refresh fares to book a new ride.',
  RIDE_QUOTE_INVALID: 'The fare quote is invalid. Refresh fares and try again.',
  RIDE_PASS_NOT_ACTIVE: 'Your Kwiqdo Pass entitlement changed. Refresh fares to see the current estimate.',
  RIDE_PASS_NOT_ACTIVE_PASS_LIMIT_REACHED: 'Your Kwiqdo Pass fee-waiver limit is used up. Refresh fares to see the current estimate.',
  RIDE_PROVIDER_NOT_CONFIGURED: 'This provider is not configured in this environment, so no action was completed.',
  RIDE_PAYMENT_PROVIDER_UNAVAILABLE:
    'The payment gateway is unavailable or not configured. No payment state was changed; retry or choose another available mode.',
  RIDE_PAYMENT_ALREADY_PAID: 'This ride payment is already recorded as paid.',
  RIDE_ALREADY_RATED: 'This ride has already been rated.',
  RIDE_RATING_REQUIRES_COMPLETED_RIDE: 'Rating is available only after the ride is completed.',
  RIDE_WAITING_NOT_VERIFIED: 'Waiting charges require verified GPS arrival at pickup.',
  RIDE_NOT_FOUND: 'Ride not found for your account.',
  RIDE_FORBIDDEN: 'You do not have access to this ride.',
  RIDE_ROUTING_UNAVAILABLE: 'Routing is temporarily unavailable, so no fare quote was issued. Retry shortly.',
  RIDE_RATE_CARD_NOT_CONFIGURED: 'No active rate card covers this ride category right now.',
  RIDE_ZONE_MAX_ROAD_KM_EXCEEDED: 'This trip is longer than the zone allows. Try a nearer drop.',
  RIDE_TRACKING_TOKEN_EXPIRED: 'This shared tracking link has expired. Ask the person who shared it for a fresh link.',
  RIDE_TRACKING_TOKEN_INVALID: 'This tracking link is invalid. Open the latest shared link again.',
  RIDE_TRACKING_TOKEN_REVOKED: 'This shared tracking link was revoked. Ask the person who shared it for a fresh link.',
  IDEMPOTENCY_IN_PROGRESS: 'Your previous request is still processing. It is safe to retry with the same details in a moment.',
  IDEMPOTENCY_KEY_REUSED: 'This request key was already used with different details. Refresh the quote or form and try again.',
  PAYMENT_NOT_PENDING: 'Payment is not pending for this ride.',
  ONLINE_MODE_REQUIRED: 'Online payment orders require the online payment mode.',
  RIDE_CHANGED: 'The ride changed while saving. Refresh and try again.',
  RIDE_SIGNAL_NOT_ACCEPTED: 'This ride state no longer accepts that action.',
  RIDE_CHAT_CLOSED: 'Chat is closed for this ride state.',
  RIDE_CALL_CLOSED: 'Masked calling is closed for this ride state.',
  SOS_REQUIRES_ACTIVE_RIDE: 'SOS is available only while the ride is active.',
  MAX_ROAD_KM_EXCEEDED: 'This trip is longer than the zone allows. Try a nearer drop.',
};

export function serviceabilityReasonMessage(reasonCode: unknown): string {
  const code = String(reasonCode ?? '').trim();
  const messages: Record<string, string> = {
    PICKUP_OUTSIDE_ZONE: 'Pickup is outside the active local-ride zones. Try a pickup inside a configured ride zone.',
    DROP_OUTSIDE_ZONE: 'Drop is outside the active local-ride zones. Try a drop inside a configured ride zone.',
    DIFFERENT_ZONES: 'Pickup and drop are in different ride zones. Local rides must start and end in the same zone.',
    MAX_ROAD_KM_EXCEEDED: 'This trip is longer than the active zone allows. Try a nearer drop.',
    ROUTING_UNAVAILABLE:
      'Road routing is temporarily unavailable, so we could not verify serviceability or issue a fare. Please retry shortly.',
    VEHICLE_CLASS_NOT_ENABLED: 'That ride category is not enabled in this zone.',
  };
  return messages[code] ?? (code ? `This route is not serviceable right now (${code}).` : 'This route is not serviceable right now.');
}

export function quoteClassErrorMessage(err: unknown, vehicleClass: unknown): string {
  const source = (err ?? {}) as any;
  const payload = source.payload && typeof source.payload === 'object' ? source.payload : {};
  const code = String(source.code ?? payload.code ?? '').trim();
  const reasonCode = String(source.reasonCode ?? payload.reasonCode ?? '').trim();
  const label = formatVehicleClass(vehicleClass);
  if (code === 'RIDE_RATE_CARD_NOT_CONFIGURED') return `${label} has no active rate card right now.`;
  if (code === 'RIDE_VEHICLE_CLASS_NOT_ENABLED' || reasonCode === 'VEHICLE_CLASS_NOT_ENABLED') {
    return `${label} is not enabled in this zone.`;
  }
  if (code === 'RIDE_ROUTING_UNAVAILABLE') return `${label} fare could not be quoted because routing is unavailable.`;
  return rideErrorMessage(err);
}

export function rideErrorMessage(err: unknown): string {
  const source = (err ?? {}) as any;
  const payload = source.payload && typeof source.payload === 'object' ? source.payload : {};
  const reasonCode = String(source.reasonCode ?? payload.reasonCode ?? '').trim();
  const code = String(source.code ?? payload.code ?? '').trim();
  const detailCode = String(payload.detailCode ?? payload.detail ?? '').trim();

  const candidates = [
    `${code}_${reasonCode}`,
    reasonCode,
    code,
    detailCode,
  ].filter(Boolean);
  for (const key of candidates) {
    if (RIDE_ERROR_MESSAGES[key]) return RIDE_ERROR_MESSAGES[key];
  }

  const status = Number(source.status ?? 0);
  const raw = String(source.message ?? '').trim();
  if (/expired/i.test(raw) && /quote/i.test(raw)) return RIDE_ERROR_MESSAGES.RIDE_QUOTE_EXPIRED;
  if (/already been used/i.test(raw) && /quote/i.test(raw)) return RIDE_ERROR_MESSAGES.RIDE_QUOTE_ALREADY_USED;
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 401) return 'Your customer session expired. Sign in again to continue.';
  if (status === 403 && !raw) return RIDE_ERROR_MESSAGES.RIDE_FORBIDDEN;
  if (raw) return raw;
  if (status >= 500) return 'The rides service is temporarily unavailable. No action was completed; please retry.';
  if (status === 0) return 'Cannot reach the rides service. Check your connection and retry.';
  return 'Something went wrong while contacting the rides service. Please retry.';
}

export function rideStatusForHeader(status: unknown): RideStatus | string {
  return String(status ?? '').trim() || 'searching_driver';
}

export function isRideTerminalStatus(status: unknown): boolean {
  return !isRideActiveStatus(status);
}
