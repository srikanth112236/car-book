import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';

/**
 * Pure Local Rides combined Ride + Parcel rules (P2.2).
 *
 * One captain carries the passenger and the parcel sequentially:
 *   1. ride pickup (passenger OTP)
 *   2. parcel pickup (delivery pickup OTP + photo proof)
 *   3. ride drop (passenger drop OTP -> payment -> completed)
 *   4. parcel drop (delivery drop OTP + proof)
 *
 * Combined completion requires BOTH legs verified (ride completed AND parcel
 * delivered). Partial failure/cancel follows the documented policy below:
 *  - ride cancelled before pickup: parcel leg is cancelled too (no parcel charge);
 *  - ride cancelled after parcel pickup: parcel continues as a standalone
 *    delivery leg at the parcel fare;
 *  - parcel cancelled/failed before pickup: ride continues standalone;
 *  - parcel fails/RTO after pickup: delivery RTO/failure policy applies, ride
 *    leg keeps its locked fare; combined status is partially_completed.
 * Captain payout is the sum of the normal ride payout and parcel payout.
 */

export const RIDE_COMBINED_STATUSES = [
  'searching_captain',
  'assigned',
  'in_progress',
  'ride_completed_waiting_parcel',
  'parcel_only_in_progress',
  'completed',
  'partially_completed',
  'cancelled',
] as const;
export type RideCombinedStatus = (typeof RIDE_COMBINED_STATUSES)[number];

export const RIDE_COMBINED_SEQUENCE = [
  { key: 'ride_pickup', sequence: 1, leg: 'ride', label: 'Pickup passenger', otp: 'ride_pickup', proof: false },
  { key: 'parcel_pickup', sequence: 2, leg: 'parcel', label: 'Pickup parcel (OTP + photo proof)', otp: 'parcel_pickup', proof: true },
  { key: 'ride_drop', sequence: 3, leg: 'ride', label: 'Drop passenger', otp: 'ride_drop', proof: false },
  { key: 'parcel_delivery', sequence: 4, leg: 'parcel', label: 'Deliver parcel (OTP + proof)', otp: 'parcel_drop', proof: true },
] as const;

export const RIDE_COMBINED_PARCEL_CAPACITY_KG: Record<string, number> = {
  CAB_ECONOMY: 10,
  CAB_MINI: 12,
  CAB_PRIME: 20,
  CAB_SUV: 35,
};

export const RIDE_COMBINED_PARCEL_DELIVERY_VEHICLE_CLASS = '3W';

export const RIDE_COMBINED_POLICY = {
  completionRule: 'both_legs_verified',
  rideCancelledBeforePickup: 'parcel_cancelled_no_charge',
  rideCancelledAfterParcelPickup: 'parcel_continues_standalone',
  parcelCancelledBeforePickup: 'ride_continues_standalone',
  parcelFailedAfterPickup: 'delivery_rto_policy_ride_fare_kept',
  implementer: 'ride_combined_legs_independent_captain_payout_sum',
} as const;

export const RIDE_COMBINED_DISCLOSURE =
  'Ride + Parcel: one pilot handles your ride and parcel sequentially - pickup passenger (OTP), pickup parcel (OTP + photo proof), drop passenger (OTP), then deliver parcel (OTP + proof). The combined booking completes only when BOTH legs are verified. Ride and parcel keep their own locked fares and receipts; the combined total is their exact sum. Pilot payout is the sum of normal ride and parcel payouts. Cancellation/failure follows the published partial policy.';

export const RIDE_COMBINED_ENV = {
  maxParcelWeightKg: 'RIDE_COMBINED_MAX_PARCEL_WEIGHT_KG',
} as const;

export const RIDE_COMBINED_MAX_PARCEL_WEIGHT_BOUNDS = { min: 1, max: 50 };

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : 0;
}

export function resolveCombinedMaxParcelWeightKg(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.[RIDE_COMBINED_ENV.maxParcelWeightKg];
  const parsed = Number(raw);
  if (raw === undefined || raw === null || String(raw).trim() === '' || !Number.isFinite(parsed)) {
    return 35;
  }
  return Math.min(
    RIDE_COMBINED_MAX_PARCEL_WEIGHT_BOUNDS.max,
    Math.max(RIDE_COMBINED_MAX_PARCEL_WEIGHT_BOUNDS.min, Math.trunc(parsed)),
  );
}

export function combinedVehicleParcelCapacityKg(vehicleClass: unknown): number | null {
  const key = clean(vehicleClass).toUpperCase();
  const capacity = RIDE_COMBINED_PARCEL_CAPACITY_KG[key];
  return capacity ? capacity : null;
}

export function isCombinedRideVehicleClass(vehicleClass: unknown): boolean {
  return combinedVehicleParcelCapacityKg(vehicleClass) !== null;
}

export interface CombinedParcelInput {
  category?: unknown;
  description?: unknown;
  weightKg?: unknown;
  quantity?: unknown;
  dimensionsCm?: Record<string, unknown>;
  fragile?: unknown;
  declaredValue?: unknown;
  prohibitedAttestation?: unknown;
}

export interface NormalizedCombinedParcel {
  category: string;
  description?: string;
  weightKg: number;
  quantity: number;
  dimensionsCm?: { lengthCm: number; widthCm: number; heightCm: number };
  fragile: boolean;
  declaredValue?: number;
  prohibitedAttestation: true;
}

/** Combined-trip eligibility: cab classes only with boot capacity >= parcel weight. */
export function validateCombinedParcelForVehicle(input: {
  vehicleClass: unknown;
  parcel: CombinedParcelInput | null | undefined;
  env?: NodeJS.ProcessEnv;
}): {
  capacityKg: number;
  maxParcelWeightKg: number;
  deliveryVehicleClass: string;
  parcel: NormalizedCombinedParcel;
} {
  const vehicleClass = clean(input?.vehicleClass).toUpperCase();
  const capacityKg = combinedVehicleParcelCapacityKg(vehicleClass);
  if (!capacityKg) {
    throw new UnprocessableEntityException({
      code: 'RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE',
      reasonCode: 'VEHICLE_CLASS_NOT_ELIGIBLE',
      message:
        'Ride + Parcel requires a car with boot space (CAB_ECONOMY, CAB_MINI, CAB_PRIME or CAB_SUV)',
      vehicleClass: vehicleClass || null,
    });
  }
  const raw = input?.parcel && typeof input.parcel === 'object' ? input.parcel : {};
  const weightKg = Number(raw.weightKg);
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    throw new BadRequestException({
      code: 'RIDE_COMBINED_INVALID',
      reasonCode: 'INVALID_PARCEL_WEIGHT',
      message: 'parcel.weightKg must be a positive number',
    });
  }
  const maxParcelWeightKg = resolveCombinedMaxParcelWeightKg(input.env ?? process.env);
  const effectiveCapacity = Math.min(capacityKg, maxParcelWeightKg);
  if (weightKg > effectiveCapacity) {
    throw new UnprocessableEntityException({
      code: 'RIDE_COMBINED_PARCEL_TOO_HEAVY',
      reasonCode: 'PARCEL_EXCEEDS_VEHICLE_CAPACITY',
      message: `Parcel weight ${weightKg} kg exceeds the ${effectiveCapacity} kg capacity of ${vehicleClass}`,
      vehicleClass,
      capacityKg: effectiveCapacity,
      weightKg,
    });
  }
  if (raw.prohibitedAttestation === false) {
    throw new BadRequestException({
      code: 'RIDE_COMBINED_INVALID',
      reasonCode: 'PROHIBITED_ITEM_ATTESTATION_REQUIRED',
      message: 'parcel.prohibitedAttestation must confirm no prohibited items',
    });
  }
  const dimsRaw =
    raw.dimensionsCm && typeof raw.dimensionsCm === 'object' ? raw.dimensionsCm : undefined;
  const numOr = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  const declaredRaw = Number(raw.declaredValue);
  const category = clean(raw.category).toLowerCase() || 'small_parcel';
  if (category === 'cold_chain') {
    throw new UnprocessableEntityException({
      code: 'RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE',
      reasonCode: 'COLD_CHAIN_NOT_SUPPORTED',
      message: 'Cold-chain parcels need a dedicated cold-chain delivery vehicle, not Ride + Parcel',
    });
  }
  return {
    capacityKg: effectiveCapacity,
    maxParcelWeightKg,
    deliveryVehicleClass: RIDE_COMBINED_PARCEL_DELIVERY_VEHICLE_CLASS,
    parcel: {
      category,
      ...(clean(raw.description) ? { description: clean(raw.description).slice(0, 250) } : {}),
      weightKg,
      quantity: Math.max(1, Math.trunc(Number(raw.quantity) || 1)),
      dimensionsCm: {
        lengthCm: numOr(dimsRaw?.lengthCm, 20),
        widthCm: numOr(dimsRaw?.widthCm, 15),
        heightCm: numOr(dimsRaw?.heightCm, 10),
      },
      fragile: raw.fragile === true,
      ...(Number.isFinite(declaredRaw) && declaredRaw >= 0 ? { declaredValue: declaredRaw } : {}),
      prohibitedAttestation: true,
    },
  };
}

export interface CombinedFareBreakdown {
  currency: 'INR';
  ridePayablePaise: number;
  fareBeforeDiscountPaise: number;
  rideDiscountPaise: number;
  parcelTotalPaise: number;
  combinedTotalPaise: number;
  pricingRule: 'additive_locked_legs';
  disclosure: string;
}

/** Combined pricing rule: no combined surcharge/fee; exact server sum of both locked legs. */
export function buildCombinedFareBreakdown(input: {
  ridePayablePaise: number;
  fareBeforeDiscountPaise?: number;
  rideDiscountPaise?: number;
  parcelTotalPaise: number;
}): CombinedFareBreakdown {
  const ridePayablePaise = nonNegInt(input.ridePayablePaise);
  const parcelTotalPaise = nonNegInt(input.parcelTotalPaise);
  const fareBeforeDiscountPaise = Math.max(
    0,
    Math.trunc(Number(input.fareBeforeDiscountPaise) || ridePayablePaise),
  );
  const rideDiscountPaise = Math.max(0, Math.trunc(Number(input.rideDiscountPaise) || 0));
  return {
    currency: 'INR',
    ridePayablePaise,
    fareBeforeDiscountPaise,
    rideDiscountPaise,
    parcelTotalPaise,
    combinedTotalPaise: ridePayablePaise + parcelTotalPaise,
    pricingRule: 'additive_locked_legs',
    disclosure:
      'Combined total is the exact sum of the locked ride payable (after instant ride discounts, if any) and the locked parcel quote total. No combined surcharge or hidden fee is added.',
  };
}

const RIDE_CANCELLED_STATUSES = new Set([
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'expired',
  'failed',
]);
const PARCEL_TERMINAL_FAILED = new Set([
  'failed',
  'cancelled_by_customer',
  'cancelled_by_rider',
  'no_rider_found',
  'rto_completed',
  'rto_in_progress',
  'refunded',
]);
const PARCEL_PROGRESS = new Set(['picked_up', 'in_transit', 'arrived_drop']);
const RIDE_ASSIGNED = new Set(['driver_assigned', 'en_route_pickup', 'arrived_pickup']);
const PARCEL_ASSIGNED = new Set(['rider_assigned', 'en_route_pickup', 'arrived_pickup']);

/** Derive the combined status from both independent leg status machines. */
export function evaluateCombinedStatus(input: {
  rideStatus?: unknown;
  jobStatus?: unknown;
}): RideCombinedStatus {
  const ride = clean(input?.rideStatus);
  const job = clean(input?.jobStatus);
  const rideDone = ride === 'completed';
  const parcelDone = job === 'delivered' || job === 'closed';
  const rideCancelled = RIDE_CANCELLED_STATUSES.has(ride);
  const parcelFailed = PARCEL_TERMINAL_FAILED.has(job);
  if (rideDone && parcelDone) return 'completed';
  if ((rideDone && parcelFailed) || (rideCancelled && parcelDone)) return 'partially_completed';
  if (rideCancelled && parcelFailed) return 'cancelled';
  if (rideCancelled && PARCEL_PROGRESS.has(job)) return 'parcel_only_in_progress';
  if (rideCancelled) return 'cancelled';
  if (rideDone) return 'ride_completed_waiting_parcel';
  if (parcelDone) return 'in_progress';
  if (
    ride === 'in_progress' ||
    ride === 'arrived_drop' ||
    ride === 'payment_pending' ||
    job === 'picked_up' ||
    job === 'in_transit' ||
    job === 'arrived_drop'
  ) {
    return 'in_progress';
  }
  if (RIDE_ASSIGNED.has(ride) || PARCEL_ASSIGNED.has(job)) return 'assigned';
  return 'searching_captain';
}

export interface CombinedStepView {
  key: string;
  sequence: number;
  leg: 'ride' | 'parcel';
  label: string;
  otp: string;
  proof: boolean;
  status: 'completed' | 'active' | 'pending';
}

/** Sequential stop checklist for customer/captain tracking views. */
export function buildCombinedSteps(input: {
  rideStatus?: unknown;
  jobStatus?: unknown;
  startedAt?: unknown;
  pickupOtpVerifiedAt?: unknown;
  jobPickupVerified?: unknown;
  completedAt?: unknown;
  jobDeliveredAt?: unknown;
}): CombinedStepView[] {
  const rideStatus = clean(input?.rideStatus);
  const jobStatus = clean(input?.jobStatus);
  const ridePickupDone =
    Boolean(input?.pickupOtpVerifiedAt) ||
    Boolean(input?.startedAt) ||
    ['in_progress', 'arrived_drop', 'payment_pending', 'completed'].includes(rideStatus);
  const parcelPickupDone =
    input?.jobPickupVerified === true ||
    ['picked_up', 'in_transit', 'arrived_drop', 'delivered', 'closed'].includes(jobStatus);
  const rideDropDone =
    Boolean(input?.completedAt) ||
    rideStatus === 'completed' ||
    rideStatus === 'closed';
  const parcelDelivered =
    Boolean(input?.jobDeliveredAt) || jobStatus === 'delivered' || jobStatus === 'closed';
  const done = [ridePickupDone, parcelPickupDone, rideDropDone, parcelDelivered];
  const firstPending = done.findIndex((value) => !value);
  return RIDE_COMBINED_SEQUENCE.map((step, index) => ({
    ...step,
    status:
      done[index]
        ? 'completed'
        : index === (firstPending === -1 ? done.length : firstPending)
          ? 'active'
          : 'pending',
  }));
}

/**
 * Combined offer snapshot embedded in the ride offer card so the captain sees
 * both legs, sequential stops and combined payout preview upfront.
 */
export function buildCombinedOfferSnapshot(input: {
  combinedId: string;
  jobId: string;
  rideId: string;
  status?: string;
  parcel?: Record<string, any>;
  pricingSnapshot?: Record<string, any>;
  rideNetEarningsPaise: number;
  dropAreaLabel?: string;
}): Record<string, any> {
  const parcel = input.parcel && typeof input.parcel === 'object' ? input.parcel : {};
  const pricing = input.pricingSnapshot && typeof input.pricingSnapshot === 'object' ? input.pricingSnapshot : {};
  const payoutRaw = Number(
    pricing.payoutPreview ?? pricing.riderPayoutPreview ?? pricing.riderEarnings ?? 0,
  );
  const parcelPayoutPreviewPaise = Number.isFinite(payoutRaw)
    ? Math.max(0, Math.round(payoutRaw * 100))
    : 0;
  const weightKg = Number(parcel.weightKg);
  return {
    combinedId: clean(input.combinedId),
    jobId: clean(input.jobId),
    rideId: clean(input.rideId),
    kind: 'ride_plus_parcel',
    status: clean(input.status) || 'searching_captain',
    sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({
      key: step.key,
      sequence: step.sequence,
      leg: step.leg,
      label: step.label,
    })),
    parcel: {
      category: clean(parcel.category) || 'parcel',
      ...(Number.isFinite(weightKg) && weightKg > 0 ? { weightKg } : {}),
      ...(clean(parcel.description) ? { description: clean(parcel.description) } : {}),
      ...(clean(input.dropAreaLabel) ? { dropAreaLabel: clean(input.dropAreaLabel) } : {}),
    },
    payout: {
      rideNetEarningsPaise: nonNegInt(input.rideNetEarningsPaise),
      parcelPayoutPreviewPaise,
      combinedPayoutPreviewPaise: nonNegInt(input.rideNetEarningsPaise) + parcelPayoutPreviewPaise,
    },
    policy: RIDE_COMBINED_POLICY,
    disclosure: RIDE_COMBINED_DISCLOSURE,
  };
}
