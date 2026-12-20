import { ConflictException } from '@nestjs/common';
import { isRideStatus, isValidRideTransition, type RideStatus } from '../contracts/ride-domain';

/**
 * Local Rides cancellation rules v1 (Phase 2.3). Pure and deterministic.
 *
 * v1 policy (per zone `cancellationPolicy`, defaults 3 min free window):
 * - Customer cancels before any driver is assigned: free.
 * - Customer cancels within `freeWindowMinutes` of assignment: free.
 * - Customer cancels when GPS evidence shows the driver has not moved toward
 *   pickup for `freeIfDriverNotMovedMinutes`, is moving away, or has been
 *   stationary for that window: free.
 * - Otherwise the zone `customerFeePaise` (capped at the locked total charge)
 *   applies; refund due = amount paid - fee.
 * - Driver cancels: no customer fee, full paid amount refunded.
 * - Ops/system cancels use the customer outcome when the locked transition
 *   allows it, otherwise the driver outcome.
 */

export interface RideCancellationPolicyLike {
  freeWindowMinutes?: number;
  freeIfDriverNotMovedMinutes?: number;
  customerFeePaise?: number;
  driverPenaltyPaise?: number;
  noShowFeePaise?: number;
}

export interface NormalizedRideCancellationPolicy {
  freeWindowMinutes: number;
  freeIfDriverNotMovedMinutes: number;
  customerFeePaise: number;
  driverPenaltyPaise: number;
  noShowFeePaise: number;
}

export const RIDE_DEFAULT_CANCELLATION_POLICY: NormalizedRideCancellationPolicy = {
  freeWindowMinutes: 3,
  freeIfDriverNotMovedMinutes: 3,
  customerFeePaise: 0,
  driverPenaltyPaise: 0,
  noShowFeePaise: 0,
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

export function normalizeRideCancellationPolicy(
  input?: RideCancellationPolicyLike | null,
): NormalizedRideCancellationPolicy {
  const src = input && typeof input === 'object' ? input : {};
  return {
    freeWindowMinutes: nonNegativeNumber(src.freeWindowMinutes, RIDE_DEFAULT_CANCELLATION_POLICY.freeWindowMinutes),
    freeIfDriverNotMovedMinutes: nonNegativeNumber(
      src.freeIfDriverNotMovedMinutes,
      RIDE_DEFAULT_CANCELLATION_POLICY.freeIfDriverNotMovedMinutes,
    ),
    customerFeePaise: nonNegativeInt(src.customerFeePaise, RIDE_DEFAULT_CANCELLATION_POLICY.customerFeePaise),
    driverPenaltyPaise: nonNegativeInt(src.driverPenaltyPaise, RIDE_DEFAULT_CANCELLATION_POLICY.driverPenaltyPaise),
    noShowFeePaise: nonNegativeInt(src.noShowFeePaise, RIDE_DEFAULT_CANCELLATION_POLICY.noShowFeePaise),
  };
}

export type RideCancellationActor = 'customer' | 'driver' | 'ops' | 'system';

export type RideCancellationWaiverReason =
  | 'NO_DRIVER_ASSIGNED'
  | 'FREE_WINDOW'
  | 'DRIVER_NOT_MOVED'
  | 'DRIVER_MOVING_AWAY'
  | 'DRIVER_CANCEL';

export interface RideDriverMovementEvidence {
  tracked?: boolean;
  movedTowardPickup?: boolean;
  movingAway?: boolean;
  stationaryMinutes?: number;
  lastLocationAt?: Date | string | null;
}

export interface RideCancellationRideSnapshot {
  status: string;
  createdAt?: Date | string | null;
  assignedAt?: Date | string | null;
  arrivedPickupAt?: Date | string | null;
  totalChargePaise?: number;
  amountPaidPaise?: number;
  paymentStatus?: string;
  cancellationPolicy?: RideCancellationPolicyLike | null;
  assignment?: Record<string, any> | null;
}

export interface EvaluateRideCancellationInput {
  ride: RideCancellationRideSnapshot;
  cancelledBy: RideCancellationActor;
  now?: Date;
  policy?: RideCancellationPolicyLike | null;
  reasonCode?: string;
  driverMovement?: RideDriverMovementEvidence | null;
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
  computedAt: string;
  reasonCode?: string;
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

/**
 * Evaluate a v1 cancellation for the given actor. Throws 409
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

  let toStatus: 'cancelled_by_customer' | 'cancelled_by_driver' | null = null;
  if (actor === 'driver') {
    if (isValidRideTransition(fromStatus, 'cancelled_by_driver')) toStatus = 'cancelled_by_driver';
  } else if (actor === 'customer') {
    if (isValidRideTransition(fromStatus, 'cancelled_by_customer')) toStatus = 'cancelled_by_customer';
  } else {
    if (isValidRideTransition(fromStatus, 'cancelled_by_customer')) toStatus = 'cancelled_by_customer';
    else if (isValidRideTransition(fromStatus, 'cancelled_by_driver')) toStatus = 'cancelled_by_driver';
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

  let feePaise = 0;
  let waived = true;
  let waiverReason: RideCancellationWaiverReason | undefined;
  let driverCompensationPaise = 0;

  if (toStatus === 'cancelled_by_driver') {
    waiverReason = 'DRIVER_CANCEL';
  } else if (!hasDriverAssignment) {
    waiverReason = 'NO_DRIVER_ASSIGNED';
  } else {
    const elapsedSinceAssignedMin = assignedAt
      ? Math.max(0, (now.getTime() - assignedAt.getTime()) / 60000)
      : 0;
    const movement = input.driverMovement ?? null;
    const stationaryMin = movement
      ? nonNegativeNumber(movement.stationaryMinutes, 0)
      : 0;
    const elapsedSinceAnyMovementMin =
      movement?.tracked === true && stationaryMin > 0 ? stationaryMin : stationaryMin;

    if (assignedAt && elapsedSinceAssignedMin <= policy.freeWindowMinutes) {
      waived = true;
      waiverReason = 'FREE_WINDOW';
    } else if (movement?.movingAway === true) {
      waived = true;
      waiverReason = 'DRIVER_MOVING_AWAY';
    } else if (
      elapsedSinceAnyMovementMin >= policy.freeIfDriverNotMovedMinutes &&
      elapsedSinceAnyMovementMin > 0 &&
      (movement?.tracked === true || movement?.movedTowardPickup === false)
    ) {
      waived = true;
      waiverReason = 'DRIVER_NOT_MOVED';
    } else {
      waived = false;
      feePaise = totalChargePaise > 0 ? Math.min(policy.customerFeePaise, totalChargePaise) : policy.customerFeePaise;
      driverCompensationPaise = waived ? 0 : policy.driverPenaltyPaise;
    }
  }

  if (waived) feePaise = 0;
  const refundDuePaise = Math.max(0, amountPaidPaise - feePaise);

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
    computedAt: nowIso,
    ...(input.reasonCode ? { reasonCode: String(input.reasonCode) } : {}),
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
    policySnapshot: evaluation.policySnapshot,
    cancelledAt: at.toISOString(),
  };
}
