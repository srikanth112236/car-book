import {
  RIDE_ACTIVE_ASSIGNMENT_STATUSES,
  RIDE_ASSIGNMENT_RELEASING_STATUSES,
  RIDE_STATUSES,
  type RideStatus,
} from '../contracts/ride-domain';

/**
 * Local Rides assignment statuses + pure helpers (Phase 2.2).
 *
 * Mirrors the locked ride state machine: an assignment is active ONLY while
 * its status is one of RIDE_ACTIVE_ASSIGNMENT_STATUSES. The schema pre-validate
 * hook keeps `isActive` in sync so the three unique partial indexes (active
 * ride / rider / vehicle) enforce zero double-booking at the database level.
 */
export const RIDE_ASSIGNMENT_ACTIVE_STATUSES = [...RIDE_ACTIVE_ASSIGNMENT_STATUSES] as const;
export type RideAssignmentActiveStatus = (typeof RIDE_ASSIGNMENT_ACTIVE_STATUSES)[number];

export const RIDE_ASSIGNMENT_ENDED_STATUSES = [
  'completed',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'no_show_customer',
  'expired',
  'closed',
  'reassigned',
] as const;
export type RideAssignmentEndedStatus = (typeof RIDE_ASSIGNMENT_ENDED_STATUSES)[number];

export const RIDE_ASSIGNMENT_STATUSES = [...RIDE_STATUSES, 'reassigned'] as const;
export type RideAssignmentStatus = (typeof RIDE_ASSIGNMENT_STATUSES)[number];

export function isRideAssignmentStatus(value: unknown): value is RideAssignmentStatus {
  return typeof value === 'string' && (RIDE_ASSIGNMENT_STATUSES as readonly string[]).includes(value);
}

export function isActiveRideAssignmentStatus(value: unknown): value is RideAssignmentActiveStatus {
  return typeof value === 'string' && (RIDE_ASSIGNMENT_ACTIVE_STATUSES as readonly string[]).includes(value);
}

export function isEndedRideAssignmentStatus(value: unknown): value is RideAssignmentEndedStatus {
  return typeof value === 'string' && (RIDE_ASSIGNMENT_ENDED_STATUSES as readonly string[]).includes(value);
}

/** Releasing lifecycle statuses (terminal ride outcomes that free driver + vehicle). */
export const RIDE_ASSIGNMENT_RELEASED_RIDE_STATUSES = RIDE_ASSIGNMENT_RELEASING_STATUSES;

/** True when a ride status keeps the assignment active (holds driver + vehicle). */
export function isAssignmentHoldingRideStatus(status: RideStatus): boolean {
  return (RIDE_ASSIGNMENT_ACTIVE_STATUSES as readonly string[]).includes(status);
}

/**
 * Assignment status follows the ride status for active and normal releasing
 * ride outcomes; an explicit ops reassign uses the extra `reassigned` status.
 */
export function deriveRideAssignmentStatus(
  rideStatus: RideStatus | string,
  options: { reassigned?: boolean } = {},
): RideAssignmentStatus {
  if (options.reassigned === true) return 'reassigned';
  if (isRideAssignmentStatus(rideStatus)) return rideStatus;
  throw new Error(`Unknown ride status '${String(rideStatus)}' for assignment`);
}
