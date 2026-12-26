import { ConflictException } from '@nestjs/common';
import {
  RIDE_VEHICLE_CLASSES,
  isRideStatus,
  isValidRideTransition,
  type RideStatus,
} from '../contracts/ride-domain';
import { evaluateRideWaitingCharge } from '../trip/ride-trip.rules';

/**
 * Local Rides cancellation/pickup/waiting charge rules (Phase 2.3 v1,
 * extended in Phase 3.5 with pickup/waiting charges + evidence snapshots).
 *
 * Rules (per zone `cancellationPolicy`, defaults 3 min free window/not-moved):
 * - Customer cancels before any driver is assigned: free.
 * - Customer cancels within `freeWindowMinutes` of assignment: free.
 * - Pre-arrival (driver_assigned/en_route_pickup) customer cancels when GPS
 *   evidence shows the driver is moving away or has not moved toward pickup for
 *   `freeIfDriverNotMovedMinutes` (3+ min default): free. Missing/stale/spoofed
 *   movement evidence never waives the fee.
 * - Customer cancels after verified pickup arrival: pickup/no-show charge
 *   (`noShowFeePaise` or fallback `customerFeePaise`) plus verified waiting
 *   charge after the rate-card grace (`evaluateRideWaitingCharge`).
 * - Otherwise the zone `customerFeePaise` applies; total customer charge is
 *   capped at the locked total fare. Refund due = amount paid - total fee.
 * - Driver cancels: no customer fee, full paid amount refunded.
 * - Ops/system cancels use the customer outcome when the locked transition
 *   allows it, otherwise the driver outcome.
 */

export interface RideCancellationCustomerFeeMatrixVehicleOverride {
  afterAssignBeforeArrivalPaise: number;
  arrivedPickupNoShowPaise: number;
}

export interface RideCancellationCustomerFeeMatrix {
  afterAssignBeforeArrivalPaise: number;
  arrivedPickupNoShowPaise: number;
  perVehicleClass: Partial<Record<string, RideCancellationCustomerFeeMatrixVehicleOverride>>;
}

export interface RideCancellationDriverPenaltyPolicy {
  postAcceptCancelPenaltyPaise: number;
  postAcceptCancelCooldownMinutes: number;
  noShowPenaltyPaise: number;
  noShowCooldownMinutes: number;
  appealWindowHours: number;
  exemptReasonCodes: string[];
}

export interface RideCancellationPolicyLike {
  freeWindowMinutes?: number;
  freeIfDriverNotMovedMinutes?: number;
  customerFeePaise?: number;
  driverPenaltyPaise?: number;
  noShowFeePaise?: number;
  wrongWayWaiverEnabled?: boolean;
  wrongWayHeadingThresholdDegrees?: number;
  wrongWayMinSpeedKmh?: number;
  customerFeeMatrix?: {
    afterAssignBeforeArrivalPaise?: number;
    arrivedPickupNoShowPaise?: number;
    perVehicleClass?: Record<
      string,
      { afterAssignBeforeArrivalPaise?: number; arrivedPickupNoShowPaise?: number }
    >;
  } | null;
  driverPenaltyPolicy?: {
    postAcceptCancelPenaltyPaise?: number;
    postAcceptCancelCooldownMinutes?: number;
    noShowPenaltyPaise?: number;
    noShowCooldownMinutes?: number;
    appealWindowHours?: number;
    exemptReasonCodes?: string[];
  } | null;
}

export interface NormalizedRideCancellationPolicy {
  freeWindowMinutes: number;
  freeIfDriverNotMovedMinutes: number;
  customerFeePaise: number;
  driverPenaltyPaise: number;
  noShowFeePaise: number;
  wrongWayWaiverEnabled: boolean;
  wrongWayHeadingThresholdDegrees: number;
  wrongWayMinSpeedKmh: number;
  customerFeeMatrix: RideCancellationCustomerFeeMatrix;
  driverPenaltyPolicy: RideCancellationDriverPenaltyPolicy;
}

export const RIDE_DEFAULT_DRIVER_PENALTY_POLICY: RideCancellationDriverPenaltyPolicy = {
  postAcceptCancelPenaltyPaise: 0,
  postAcceptCancelCooldownMinutes: 0,
  noShowPenaltyPaise: 0,
  noShowCooldownMinutes: 0,
  appealWindowHours: 48,
  exemptReasonCodes: [],
};

export const RIDE_DEFAULT_CANCELLATION_POLICY: NormalizedRideCancellationPolicy = {
  freeWindowMinutes: 3,
  freeIfDriverNotMovedMinutes: 3,
  customerFeePaise: 0,
  driverPenaltyPaise: 0,
  noShowFeePaise: 0,
  wrongWayWaiverEnabled: true,
  wrongWayHeadingThresholdDegrees: 120,
  wrongWayMinSpeedKmh: 5,
  customerFeeMatrix: {
    afterAssignBeforeArrivalPaise: 0,
    arrivedPickupNoShowPaise: 0,
    perVehicleClass: {},
  },
  driverPenaltyPolicy: { ...RIDE_DEFAULT_DRIVER_PENALTY_POLICY, exemptReasonCodes: [] },
};

function nonNegativeNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : fallback;
}

function boundedNonNegativeInt(value: unknown, fallback: number, max: number): number {
  const num = nonNegativeInt(value, fallback);
  return Math.min(max, num);
}

function normalizeCustomerFeeMatrix(
  input: RideCancellationPolicyLike['customerFeeMatrix'],
  customerFeePaise: number,
  noShowFeePaise: number,
): RideCancellationCustomerFeeMatrix {
  const baseAfter = customerFeePaise;
  const baseNoShow = noShowFeePaise > 0 ? noShowFeePaise : customerFeePaise;
  const out: RideCancellationCustomerFeeMatrix = {
    afterAssignBeforeArrivalPaise: baseAfter,
    arrivedPickupNoShowPaise: baseNoShow,
    perVehicleClass: {},
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  if (input.afterAssignBeforeArrivalPaise !== undefined) {
    out.afterAssignBeforeArrivalPaise = nonNegativeInt(input.afterAssignBeforeArrivalPaise, baseAfter);
  }
  if (input.arrivedPickupNoShowPaise !== undefined) {
    out.arrivedPickupNoShowPaise = nonNegativeInt(input.arrivedPickupNoShowPaise, baseNoShow);
  }
  const overrides = input.perVehicleClass;
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const [rawClass, rawOverride] of Object.entries(overrides)) {
      const vehicleClass = String(rawClass ?? '').trim().toUpperCase();
      if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)) continue;
      if (!rawOverride || typeof rawOverride !== 'object' || Array.isArray(rawOverride)) continue;
      out.perVehicleClass[vehicleClass] = {
        afterAssignBeforeArrivalPaise:
          rawOverride.afterAssignBeforeArrivalPaise !== undefined
            ? nonNegativeInt(rawOverride.afterAssignBeforeArrivalPaise, out.afterAssignBeforeArrivalPaise)
            : out.afterAssignBeforeArrivalPaise,
        arrivedPickupNoShowPaise:
          rawOverride.arrivedPickupNoShowPaise !== undefined
            ? nonNegativeInt(rawOverride.arrivedPickupNoShowPaise, out.arrivedPickupNoShowPaise)
            : out.arrivedPickupNoShowPaise,
      };
    }
  }
  return out;
}

function normalizeDriverPenaltyPolicy(
  input: RideCancellationPolicyLike['driverPenaltyPolicy'],
): RideCancellationDriverPenaltyPolicy {
  const defaults = RIDE_DEFAULT_DRIVER_PENALTY_POLICY;
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out: RideCancellationDriverPenaltyPolicy = {
    postAcceptCancelPenaltyPaise: boundedNonNegativeInt(
      src.postAcceptCancelPenaltyPaise,
      defaults.postAcceptCancelPenaltyPaise,
      10_000_000,
    ),
    postAcceptCancelCooldownMinutes: boundedNonNegativeInt(
      src.postAcceptCancelCooldownMinutes,
      defaults.postAcceptCancelCooldownMinutes,
      10_080,
    ),
    noShowPenaltyPaise: boundedNonNegativeInt(src.noShowPenaltyPaise, defaults.noShowPenaltyPaise, 10_000_000),
    noShowCooldownMinutes: boundedNonNegativeInt(
      src.noShowCooldownMinutes,
      defaults.noShowCooldownMinutes,
      10_080,
    ),
    appealWindowHours: Math.min(
      168,
      Math.max(1, nonNegativeInt(src.appealWindowHours, defaults.appealWindowHours)),
    ),
    exemptReasonCodes: [],
  };
  if (Array.isArray(src.exemptReasonCodes)) {
    const seen = new Set<string>();
    for (const raw of src.exemptReasonCodes) {
      const code = String(raw ?? '').trim().toLowerCase();
      if (!code || code.length > 64 || seen.has(code)) continue;
      seen.add(code);
      out.exemptReasonCodes.push(code);
      if (out.exemptReasonCodes.length >= 30) break;
    }
  }
  return out;
}

export function normalizeRideCancellationPolicy(
  input?: RideCancellationPolicyLike | null,
): NormalizedRideCancellationPolicy {
  const src = input && typeof input === 'object' ? input : {};
  const customerFeePaise = nonNegativeInt(src.customerFeePaise, RIDE_DEFAULT_CANCELLATION_POLICY.customerFeePaise);
  const noShowFeePaise = nonNegativeInt(src.noShowFeePaise, RIDE_DEFAULT_CANCELLATION_POLICY.noShowFeePaise);
  return {
    freeWindowMinutes: nonNegativeNumber(src.freeWindowMinutes, RIDE_DEFAULT_CANCELLATION_POLICY.freeWindowMinutes),
    freeIfDriverNotMovedMinutes: nonNegativeNumber(
      src.freeIfDriverNotMovedMinutes,
      RIDE_DEFAULT_CANCELLATION_POLICY.freeIfDriverNotMovedMinutes,
    ),
    customerFeePaise,
    driverPenaltyPaise: nonNegativeInt(src.driverPenaltyPaise, RIDE_DEFAULT_CANCELLATION_POLICY.driverPenaltyPaise),
    noShowFeePaise,
    wrongWayWaiverEnabled: src.wrongWayWaiverEnabled === false ? false : true,
    wrongWayHeadingThresholdDegrees: Math.min(
      180,
      Math.max(
        60,
        nonNegativeInt(
          src.wrongWayHeadingThresholdDegrees,
          RIDE_DEFAULT_CANCELLATION_POLICY.wrongWayHeadingThresholdDegrees,
        ),
      ),
    ),
    wrongWayMinSpeedKmh: Math.min(
      200,
      nonNegativeNumber(
        src.wrongWayMinSpeedKmh,
        RIDE_DEFAULT_CANCELLATION_POLICY.wrongWayMinSpeedKmh,
      ),
    ),
    customerFeeMatrix: normalizeCustomerFeeMatrix(src.customerFeeMatrix, customerFeePaise, noShowFeePaise),
    driverPenaltyPolicy: normalizeDriverPenaltyPolicy(src.driverPenaltyPolicy),
  };
}

export interface RideCancellationAppliedCustomerFee {
  stage: 'after_assign_before_arrival' | 'arrived_pickup_no_show' | 'none';
  vehicleClass: string | null;
  feePaise: number;
  source: 'vehicle_class' | 'matrix' | 'none';
}

/** Resolve the zone customer fee matrix for a cancellation stage + vehicle class. */
export function resolveRideCancellationCustomerFee(
  policyInput: RideCancellationPolicyLike | NormalizedRideCancellationPolicy | null | undefined,
  input: {
    stage: 'after_assign_before_arrival' | 'arrived_pickup_no_show';
    vehicleClass?: string | null;
  },
): RideCancellationAppliedCustomerFee {
  const policy = normalizeRideCancellationPolicy(policyInput);
  const vehicleClass = String(input?.vehicleClass ?? '').trim().toUpperCase() || null;
  const override = vehicleClass ? policy.customerFeeMatrix.perVehicleClass[vehicleClass] : undefined;
  const feePaise =
    input.stage === 'arrived_pickup_no_show'
      ? override?.arrivedPickupNoShowPaise ?? policy.customerFeeMatrix.arrivedPickupNoShowPaise
      : override?.afterAssignBeforeArrivalPaise ?? policy.customerFeeMatrix.afterAssignBeforeArrivalPaise;
  return {
    stage: input.stage,
    vehicleClass,
    feePaise: Math.max(0, Math.trunc(feePaise)),
    source: override ? 'vehicle_class' : 'matrix',
  };
}

export type RideCancellationActor = 'customer' | 'driver' | 'ops' | 'system';

export type RideCancellationWaiverReason =
  | 'NO_DRIVER_ASSIGNED'
  | 'FREE_WINDOW'
  | 'DRIVER_NOT_MOVED'
  | 'DRIVER_MOVING_AWAY'
  | 'DRIVER_WRONG_WAY'
  | 'DRIVER_CANCEL'
  | 'DRIVER_NO_SHOW'
  | 'PASS_FREE_CANCELLATION';

export interface RideDriverMovementEvidence {
  tracked?: boolean;
  movedTowardPickup?: boolean;
  movingAway?: boolean;
  wrongWay?: boolean;
  headingDegrees?: number | null;
  bearingToPickupDegrees?: number | null;
  headingDeltaDegrees?: number | null;
  speedKmh?: number | null;
  stationaryMinutes?: number;
  lastLocationAt?: Date | string | null;
  source?: string;
  baselineDistanceM?: number | null;
  currentDistanceM?: number | null;
  distanceDeltaM?: number | null;
  sufficientEvidence?: boolean;
  reason?: string;
  baseline?: Record<string, any>;
  current?: Record<string, any>;
}

export interface RideCancellationRideSnapshot {
  status: string;
  vehicleClass?: string;
  scheduledAt?: Date | string | null;
  createdAt?: Date | string | null;
  assignedAt?: Date | string | null;
  arrivedPickupAt?: Date | string | null;
  totalChargePaise?: number;
  amountPaidPaise?: number;
  paymentStatus?: string;
  paymentMode?: string;
  cancellationPolicy?: RideCancellationPolicyLike | null;
  assignment?: Record<string, any> | null;
  pickup?: Record<string, any> | null;
  arrival?: Record<string, any> | null;
  waiting?: Record<string, any> | null;
  rateCardSnapshot?: Record<string, any> | null;
  rateCard?: Record<string, any> | null;
}

export interface EvaluateRideCancellationInput {
  ride: RideCancellationRideSnapshot;
  cancelledBy: RideCancellationActor;
  now?: Date;
  policy?: RideCancellationPolicyLike | NormalizedRideCancellationPolicy | null;
  reasonCode?: string;
  driverMovement?: RideDriverMovementEvidence | null;
  requestLocation?: { lat?: number; lng?: number } | null;
  /** Ops/system only: force the driver outcome (e.g. ops confirms driver no-show). */
  forceOutcome?: 'customer' | 'driver';
  /** True when ops cancels because the driver was a no-show. */
  driverNoShow?: boolean;
}

export interface RideCancellationChargeBreakdown {
  cancellationFeePaise: number;
  pickupChargePaise: number;
  waitingChargePaise: number;
  payableBeforeCapPaise: number;
  capApplied: boolean;
  totalChargePaise: number;
  chargedPaise: number;
}

export interface RideCancellationEvidenceSnapshot {
  capturedAt: string;
  cancelledBy: RideCancellationActor;
  fromStatus: RideStatus;
  vehicleClass: string | null;
  assignedAt: string | null;
  elapsedSinceAssignedMinutes: number;
  freeWindowMinutes: number;
  freeIfDriverNotMovedMinutes: number;
  wrongWayWaiverEnabled: boolean;
  wrongWayHeadingThresholdDegrees: number;
  wrongWayMinSpeedKmh: number;
  driverMovement: Record<string, any>;
  pickupArrival: Record<string, any>;
  waiting: Record<string, any>;
  appliedCustomerFee?: RideCancellationAppliedCustomerFee;
  scheduledAt?: string;
  minutesToScheduledPickup?: number;
  requestLocation?: { lat: number; lng: number };
}

export interface RideCancellationEvaluation {
  allowed: true;
  fromStatus: RideStatus;
  toStatus: 'cancelled_by_customer' | 'cancelled_by_driver';
  cancelledBy: RideCancellationActor;
  feePaise: number;
  refundDuePaise: number;
  driverCompensationPaise: number;
  waived: boolean;
  waiverReason?: RideCancellationWaiverReason;
  policySnapshot: NormalizedRideCancellationPolicy;
  appliedCustomerFee: RideCancellationAppliedCustomerFee;
  computedAt: string;
  reasonCode?: string;
  chargeBreakdown: RideCancellationChargeBreakdown;
  pickupCharge: {
    applied: boolean;
    feeType: 'pickup_no_show' | 'none';
    arrivalVerified: boolean;
    chargePaise: number;
  };
  waiting: Record<string, any>;
  evidence: RideCancellationEvidenceSnapshot;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function serviceFault(message: string, detail: Record<string, any> = {}): ConflictException {
  return new ConflictException({
    code: 'RIDE_INVALID_TRANSITION',
    message,
    ...detail,
  });
}

function roundedMinutes(minutes: number): number {
  return Math.round(minutes * 100) / 100;
}

function normalizeMovementEvidence(input: RideDriverMovementEvidence | null | undefined): Record<string, any> {
  const src = input && typeof input === 'object' ? input : null;
  if (!src) {
    return {
      tracked: false,
      movedTowardPickup: false,
      movingAway: false,
      wrongWay: false,
      stationaryMinutes: 0,
      sufficientEvidence: false,
      reason: 'NO_MOVEMENT_EVIDENCE',
    };
  }
  const lastLocationAt = asDate(src.lastLocationAt);
  return {
    tracked: src.tracked === true,
    movedTowardPickup: src.movedTowardPickup === true,
    movingAway: src.movingAway === true,
    wrongWay: src.wrongWay === true,
    stationaryMinutes: nonNegativeNumber(src.stationaryMinutes, 0),
    ...(lastLocationAt ? { lastLocationAt: lastLocationAt.toISOString() } : {}),
    ...(src.source ? { source: String(src.source) } : {}),
    ...(src.headingDegrees !== undefined && src.headingDegrees !== null && Number.isFinite(Number(src.headingDegrees))
      ? { headingDegrees: Number(src.headingDegrees) }
      : {}),
    ...(src.bearingToPickupDegrees !== undefined && src.bearingToPickupDegrees !== null && Number.isFinite(Number(src.bearingToPickupDegrees))
      ? { bearingToPickupDegrees: Number(src.bearingToPickupDegrees) }
      : {}),
    ...(src.headingDeltaDegrees !== undefined && src.headingDeltaDegrees !== null && Number.isFinite(Number(src.headingDeltaDegrees))
      ? { headingDeltaDegrees: Number(src.headingDeltaDegrees) }
      : {}),
    ...(src.speedKmh !== undefined && src.speedKmh !== null && Number.isFinite(Number(src.speedKmh))
      ? { speedKmh: Math.max(0, Number(src.speedKmh)) }
      : {}),
    ...(Number.isFinite(Number(src.baselineDistanceM)) ? { baselineDistanceM: Number(src.baselineDistanceM) } : {}),
    ...(Number.isFinite(Number(src.currentDistanceM)) ? { currentDistanceM: Number(src.currentDistanceM) } : {}),
    ...(Number.isFinite(Number(src.distanceDeltaM)) ? { distanceDeltaM: Number(src.distanceDeltaM) } : {}),
    ...(src.sufficientEvidence !== undefined ? { sufficientEvidence: src.sufficientEvidence === true } : {}),
    ...(src.reason ? { reason: String(src.reason) } : {}),
    ...(src.baseline && typeof src.baseline === 'object' ? { baseline: { ...src.baseline } } : {}),
    ...(src.current && typeof src.current === 'object' ? { current: { ...src.current } } : {}),
  };
}

function pickupArrivalSummary(ride: RideCancellationRideSnapshot): Record<string, any> {
  const pickupArrival = ride?.arrival?.pickup;
  if (!pickupArrival || typeof pickupArrival !== 'object') {
    return { present: false, verified: false };
  }
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival.startedAt);
  return {
    present: true,
    verified: pickupArrival.verified === true,
    ...(arrivedAt ? { arrivedAt: arrivedAt.toISOString() } : {}),
    ...(Number.isFinite(Number(pickupArrival.distanceM)) ? { distanceM: Number(pickupArrival.distanceM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.radiusM)) ? { radiusM: Number(pickupArrival.radiusM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.maxAccuracyM))
      ? { maxAccuracyM: Number(pickupArrival.maxAccuracyM) }
      : {}),
  };
}

function waitingEvidenceSnapshot(
  ride: RideCancellationRideSnapshot,
  now: Date,
  pickupVerified: boolean,
): { snapshot: Record<string, any>; billablePaise: number } {
  const pickupArrival = ride?.arrival?.pickup;
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival?.startedAt);
  const waitingStored = ride?.waiting && typeof ride.waiting === 'object' ? ride.waiting : null;
  if (!pickupVerified || !arrivedAt) {
    return {
      billablePaise: 0,
      snapshot: {
        arrivalVerified: false,
        billablePaise: 0,
        billableMinutes: 0,
        waitedSeconds: 0,
        waitedMinutes: 0,
        freeMinutes: Number(waitingStored?.freeMinutes ?? waitingStored?.waitingFreeMinutes ?? 0) || 0,
        perMinutePaise: Number(waitingStored?.perMinutePaise ?? waitingStored?.waitingPerMinPaise ?? 0) || 0,
        reason: 'ARRIVAL_NOT_VERIFIED',
      },
    };
  }
  try {
    const live = evaluateRideWaitingCharge({
      arrivedAt,
      endedAt: now,
      arrivalVerified: true,
      rateCard: ride?.rateCardSnapshot ?? ride?.rateCard ?? null,
      now,
    });
    return {
      billablePaise: live.billablePaise,
      snapshot: {
        arrivalVerified: true,
        arrivedAt: live.arrivedAt,
        endedAt: live.endedAt,
        computedAt: live.computedAt,
        waitedSeconds: live.waitedSeconds,
        waitedMinutes: live.waitedMinutes,
        freeMinutes: live.freeMinutes,
        billableMinutes: live.billableMinutes,
        perMinutePaise: live.perMinutePaise,
        billablePaise: live.billablePaise,
        graceEndsAt: live.graceEndsAt,
        running: false,
      },
    };
  } catch {
    return {
      billablePaise: 0,
      snapshot: {
        arrivalVerified: false,
        billablePaise: 0,
        billableMinutes: 0,
        waitedSeconds: 0,
        waitedMinutes: 0,
        freeMinutes: 0,
        perMinutePaise: 0,
        reason: 'WAITING_EVIDENCE_INVALID',
      },
    };
  }
}

/**
 * Evaluate a cancellation for the given actor. Throws 409
 * RIDE_INVALID_TRANSITION when the locked state machine does not allow the
 * cancellation edge from the current ride status.
 */
export function evaluateRideCancellation(
  input: EvaluateRideCancellationInput,
): RideCancellationEvaluation {
  const ride = input?.ride;
  if (!ride || typeof ride !== 'object') {
    throw serviceFault('Ride snapshot is required for cancellation evaluation');
  }
  const fromStatus = ride.status;
  if (!isRideStatus(fromStatus)) {
    throw serviceFault(`Unknown ride status '${String(fromStatus)}'`);
  }
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const nowIso = now.toISOString();
  const policy = normalizeRideCancellationPolicy(input.policy ?? ride.cancellationPolicy ?? null);
  const actor = input.cancelledBy;
  const vehicleClass = String(ride.vehicleClass ?? '').trim().toUpperCase() || null;

  let toStatus: 'cancelled_by_customer' | 'cancelled_by_driver' | null = null;
  if (actor === 'driver') {
    if (isValidRideTransition(fromStatus, 'cancelled_by_driver')) toStatus = 'cancelled_by_driver';
  } else if (actor === 'customer') {
    if (input.forceOutcome === 'driver' && isValidRideTransition(fromStatus, 'cancelled_by_driver')) {
      toStatus = 'cancelled_by_driver';
    } else if (isValidRideTransition(fromStatus, 'cancelled_by_customer')) {
      toStatus = 'cancelled_by_customer';
    }
  } else {
    if (input.forceOutcome === 'driver' && isValidRideTransition(fromStatus, 'cancelled_by_driver')) {
      toStatus = 'cancelled_by_driver';
    } else if (isValidRideTransition(fromStatus, 'cancelled_by_customer')) {
      toStatus = 'cancelled_by_customer';
    } else if (isValidRideTransition(fromStatus, 'cancelled_by_driver')) {
      toStatus = 'cancelled_by_driver';
    }
  }
  if (!toStatus) {
    throw serviceFault(`Ride cannot be cancelled by ${actor} from status ${fromStatus}`, {
      from: fromStatus,
      cancelledBy: actor,
    });
  }

  const totalChargePaise = Math.max(0, Math.trunc(Number(ride.totalChargePaise) || 0));
  const paidRaw = Number(ride.amountPaidPaise);
  const amountPaidPaise = Number.isFinite(paidRaw) && paidRaw > 0 ? Math.trunc(paidRaw) : 0;
  const assignedAt = asDate(ride.assignedAt);
  const hasDriverAssignment =
    Boolean(assignedAt) ||
    Boolean(ride.assignment && ride.assignment.riderId) ||
    ['driver_assigned', 'en_route_pickup', 'arrived_pickup'].includes(fromStatus);

  const movement = normalizeMovementEvidence(input.driverMovement ?? null);
  const pickupEvidence = pickupArrivalSummary(ride);
  const pickupVerified = pickupEvidence.verified === true;
  const arrivedAtPickup = fromStatus === 'arrived_pickup';
  const waitingEvidence = waitingEvidenceSnapshot(ride, now, pickupVerified);

  let waived = true;
  let waiverReason: RideCancellationWaiverReason | undefined;
  let cancellationFeePaise = 0;
  let pickupChargePaise = 0;
  let waitingChargePaise = 0;
  let appliedCustomerFee: RideCancellationAppliedCustomerFee = {
    stage: 'none',
    vehicleClass,
    feePaise: 0,
    source: 'none',
  };

  if (toStatus === 'cancelled_by_driver') {
    waiverReason =
      input.driverNoShow === true && input.forceOutcome === 'driver' ? 'DRIVER_NO_SHOW' : 'DRIVER_CANCEL';
  } else if (fromStatus === 'scheduled') {
    // P1.3: free until 15 minutes before scheduled pickup; standard fee after.
    const scheduledAt = asDate(ride.scheduledAt);
    const minutesToPickup = scheduledAt
      ? (scheduledAt.getTime() - now.getTime()) / 60000
      : Number.POSITIVE_INFINITY;
    if (minutesToPickup > 15) {
      waiverReason = 'FREE_WINDOW';
    } else {
      waived = false;
      const feeRule = resolveRideCancellationCustomerFee(policy, {
        stage: 'after_assign_before_arrival',
        vehicleClass,
      });
      appliedCustomerFee = feeRule;
      cancellationFeePaise = feeRule.feePaise;
    }
  } else if (!hasDriverAssignment) {
    waiverReason = 'NO_DRIVER_ASSIGNED';
  } else {
    const elapsedSinceAssignedMin = assignedAt
      ? Math.max(0, (now.getTime() - assignedAt.getTime()) / 60000)
      : 0;
    const stationaryMin = Number(movement.stationaryMinutes) || 0;
    if (assignedAt && elapsedSinceAssignedMin <= policy.freeWindowMinutes) {
      waived = true;
      waiverReason = 'FREE_WINDOW';
    } else if (
      !arrivedAtPickup &&
      policy.wrongWayWaiverEnabled &&
      movement.wrongWay === true &&
      movement.sufficientEvidence === true
    ) {
      waived = true;
      waiverReason = 'DRIVER_WRONG_WAY';
    } else if (!arrivedAtPickup && movement.movingAway === true) {
      waived = true;
      waiverReason = 'DRIVER_MOVING_AWAY';
    } else if (
      !arrivedAtPickup &&
      stationaryMin >= policy.freeIfDriverNotMovedMinutes &&
      stationaryMin > 0 &&
      (movement.tracked === true || movement.movedTowardPickup === false)
    ) {
      waived = true;
      waiverReason = 'DRIVER_NOT_MOVED';
    } else {
      waived = false;
      if (arrivedAtPickup) {
        // Pickup/no-show charge after arrival from the customer fee matrix.
        const feeRule = resolveRideCancellationCustomerFee(policy, {
          stage: 'arrived_pickup_no_show',
          vehicleClass,
        });
        appliedCustomerFee = feeRule;
        pickupChargePaise = feeRule.feePaise;
        waitingChargePaise = pickupVerified ? waitingEvidence.billablePaise : 0;
      } else {
        const feeRule = resolveRideCancellationCustomerFee(policy, {
          stage: 'after_assign_before_arrival',
          vehicleClass,
        });
        appliedCustomerFee = feeRule;
        cancellationFeePaise = feeRule.feePaise;
      }
    }
  }

  if (waived) {
    cancellationFeePaise = 0;
    pickupChargePaise = 0;
    waitingChargePaise = 0;
  }
  const payableBeforeCapPaise = cancellationFeePaise + pickupChargePaise + waitingChargePaise;
  const capApplied = totalChargePaise > 0 && payableBeforeCapPaise > totalChargePaise;
  const feePaise = capApplied ? totalChargePaise : payableBeforeCapPaise;
  const driverCompensationPaise = waived ? 0 : policy.driverPenaltyPaise;
  const refundDuePaise = Math.max(0, amountPaidPaise - feePaise);

  const chargeBreakdown: RideCancellationChargeBreakdown = {
    cancellationFeePaise,
    pickupChargePaise,
    waitingChargePaise,
    payableBeforeCapPaise,
    capApplied,
    totalChargePaise,
    chargedPaise: feePaise,
  };
  const chargeComputedAt = nowIso;
  const evidence: RideCancellationEvidenceSnapshot = {
    capturedAt: chargeComputedAt,
    cancelledBy: actor,
    fromStatus,
    vehicleClass,
    assignedAt: assignedAt ? assignedAt.toISOString() : null,
    elapsedSinceAssignedMinutes: assignedAt
      ? roundedMinutes(Math.max(0, (now.getTime() - assignedAt.getTime()) / 60000))
      : 0,
    freeWindowMinutes: policy.freeWindowMinutes,
    freeIfDriverNotMovedMinutes: policy.freeIfDriverNotMovedMinutes,
    wrongWayWaiverEnabled: policy.wrongWayWaiverEnabled,
    wrongWayHeadingThresholdDegrees: policy.wrongWayHeadingThresholdDegrees,
    wrongWayMinSpeedKmh: policy.wrongWayMinSpeedKmh,
    driverMovement: movement,
    pickupArrival: pickupEvidence,
    waiting: waitingEvidence.snapshot,
    appliedCustomerFee,
    ...(asDate(ride.scheduledAt)
      ? {
          scheduledAt: asDate(ride.scheduledAt)!.toISOString(),
          minutesToScheduledPickup: roundedMinutes(
            Math.max(0, (asDate(ride.scheduledAt)!.getTime() - now.getTime()) / 60000),
          ),
        }
      : {}),
    ...(input.requestLocation &&
    Number.isFinite(Number(input.requestLocation.lat)) &&
    Number.isFinite(Number(input.requestLocation.lng))
      ? {
          requestLocation: {
            lat: Number(input.requestLocation.lat),
            lng: Number(input.requestLocation.lng),
          },
        }
      : {}),
  };

  return {
    allowed: true,
    fromStatus,
    toStatus,
    cancelledBy: actor,
    feePaise,
    refundDuePaise,
    driverCompensationPaise,
    waived,
    ...(waiverReason ? { waiverReason } : {}),
    policySnapshot: policy,
    appliedCustomerFee,
    computedAt: nowIso,
    ...(input.reasonCode ? { reasonCode: String(input.reasonCode) } : {}),
    chargeBreakdown,
    pickupCharge: {
      applied: pickupChargePaise > 0,
      feeType: pickupChargePaise > 0 ? 'pickup_no_show' : 'none',
      arrivalVerified: pickupVerified,
      chargePaise: pickupChargePaise,
    },
    waiting: waitingEvidence.snapshot,
    evidence,
  };
}

/**
 * Phase 6.2: apply a Kwiqdo Pass zero-penalty cancellation waiver. The
 * customer pays no cancellation/pickup/waiting fee, the full paid amount is
 * refundable and driver compensation is cleared (same accounting as a policy
 * waiver). Evidence and policy snapshots are preserved unchanged.
 */
export function applyRidePassFreeCancellation(
  evaluation: RideCancellationEvaluation,
  input: { amountPaidPaise: number },
): RideCancellationEvaluation {
  if (evaluation.waived || evaluation.feePaise <= 0) return evaluation;
  const rawPaid = Number(input?.amountPaidPaise);
  const amountPaid = Number.isFinite(rawPaid) && rawPaid > 0 ? Math.trunc(rawPaid) : 0;
  return {
    ...evaluation,
    feePaise: 0,
    refundDuePaise: amountPaid,
    driverCompensationPaise: 0,
    waived: true,
    waiverReason: 'PASS_FREE_CANCELLATION',
    chargeBreakdown: {
      ...evaluation.chargeBreakdown,
      cancellationFeePaise: 0,
      pickupChargePaise: 0,
      waitingChargePaise: 0,
      payableBeforeCapPaise: 0,
      capApplied: false,
      chargedPaise: 0,
    },
    pickupCharge: {
      ...evaluation.pickupCharge,
      applied: false,
      feeType: 'none',
      chargePaise: 0,
    },
  };
}

/** Build the persisted cancellation snapshot attached to the ride. */
export function buildRideCancellationSnapshot(
  evaluation: RideCancellationEvaluation,
  input: { reasonCode: string; note?: string; actorId?: string; now?: Date },
): Record<string, any> {
  const at = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  return {
    cancelledBy: evaluation.cancelledBy,
    toStatus: evaluation.toStatus,
    reasonCode: input.reasonCode,
    ...(input.note ? { note: input.note } : {}),
    ...(input.actorId ? { actorId: input.actorId } : {}),
    feePaise: evaluation.feePaise,
    refundDuePaise: evaluation.refundDuePaise,
    driverCompensationPaise: evaluation.driverCompensationPaise,
    waived: evaluation.waived,
    ...(evaluation.waiverReason ? { waiverReason: evaluation.waiverReason } : {}),
    chargeBreakdown: evaluation.chargeBreakdown,
    pickupCharge: evaluation.pickupCharge,
    waiting: evaluation.waiting,
    evidence: evaluation.evidence,
    policySnapshot: evaluation.policySnapshot,
    cancelledAt: at.toISOString(),
  };
}
