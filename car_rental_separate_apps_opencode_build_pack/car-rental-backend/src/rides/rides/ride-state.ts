import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  RIDE_STATUSES,
  RIDE_TRANSITIONS,
  isActiveRideStatus,
  isRideStatus,
  isValidRideTransition,
  type RideStatus,
} from '../contracts/ride-domain';

/**
 * Local Rides pure state machine + audit/realtime event builders - Phase 2.2.
 *
 * The transition graph itself stays locked in `contracts/ride-domain.ts`
 * (RIDE_TRANSITIONS / RIDE_ACTIVE_ASSIGNMENT_STATUSES / RIDE_TERMINAL_STATUSES).
 * This module derives a per-edge rule table (timestamp field, OTP guards,
 * assignment/or offer side effects) and `planRideTransition`, a pure function
 * that validates + applies one transition without any I/O:
 *  - throws 409 RIDE_INVALID_TRANSITION on illegal edges, OTP guard failures
 *    or optimistic version conflicts;
 *  - emits a monotonic realtime event (rides.events + eventSequence) and an
 *    audit event (rides.ride.transition) with before/after state.
 */

export const RIDE_INITIAL_STATUS: RideStatus = 'searching_driver';

export const RIDE_STATE_EVENT_TYPES = {
  created: 'ride.created',
  stateChanged: 'ride.state_changed',
} as const;
export type RideStateEventType = (typeof RIDE_STATE_EVENT_TYPES)[keyof typeof RIDE_STATE_EVENT_TYPES];

export const RIDE_AUDIT_ACTIONS = {
  create: 'rides.ride.create',
  transition: 'rides.ride.transition',
} as const;
export type RideAuditAction = (typeof RIDE_AUDIT_ACTIONS)[keyof typeof RIDE_AUDIT_ACTIONS];

export type RideTransitionCategory =
  | 'dispatch'
  | 'trip'
  | 'payment'
  | 'complete'
  | 'terminal'
  | 'cancel'
  | 'no_show'
  | 'expiry'
  | 'dispute'
  | 'refund';

export interface RideTransitionRule {
  from: RideStatus;
  to: RideStatus;
  category: RideTransitionCategory;
  /** Ride document timestamp field written on entry to `to` (null for dispatch retries). */
  timestampField: string | null;
  /** Guard: arrived_pickup -> in_progress requires verified pickup OTP evidence. */
  requiresPickupOtp: boolean;
  /** Guard: arrived_drop -> payment_pending requires verified drop OTP evidence. */
  requiresDropOtp: boolean;
  /** Cancellation/no-show/dispute/refund edges require reasonCode or reason. */
  requiresReason: boolean;
  /** searching_driver -> driver_assigned starts holding the driver + vehicle. */
  activatesAssignment: boolean;
  /** Leaving an active-assignment status to a non-active status frees driver + vehicle. */
  releasesAssignment: boolean;
  /** Assignment snapshot status to keep in sync with the ride status, if an assignment exists. */
  assignmentStatus: RideStatus | null;
  /** Sibling/opening offers for the ride should be cancelled (accepted, cancelled, exhausted). */
  cancelsOpenOffers: boolean;
  isTerminal: boolean;
}

const CATEGORY_BY_TARGET: Record<RideStatus, RideTransitionCategory> = {
  scheduled: 'dispatch',
  searching_driver: 'dispatch',
  driver_assigned: 'dispatch',
  en_route_pickup: 'dispatch',
  arrived_pickup: 'trip',
  in_progress: 'trip',
  arrived_drop: 'trip',
  payment_pending: 'payment',
  completed: 'complete',
  closed: 'terminal',
  cancelled_by_customer: 'cancel',
  cancelled_by_driver: 'cancel',
  no_driver_found: 'dispatch',
  no_show_customer: 'no_show',
  expired: 'expiry',
  disputed: 'dispute',
  refunded: 'refund',
};

const TIMESTAMP_FIELD_BY_TARGET: Partial<Record<RideStatus, string>> = {
  driver_assigned: 'assignedAt',
  arrived_pickup: 'arrivedPickupAt',
  in_progress: 'startedAt',
  arrived_drop: 'arrivedDropAt',
  payment_pending: 'paymentPendingAt',
  completed: 'completedAt',
  closed: 'closedAt',
  cancelled_by_customer: 'cancelledAt',
  cancelled_by_driver: 'cancelledAt',
  no_show_customer: 'cancelledAt',
  expired: 'expiredAt',
  disputed: 'disputedAt',
  refunded: 'refundedAt',
};

const REASON_REQUIRED_TARGETS = new Set<RideStatus>([
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_show_customer',
  'disputed',
  'refunded',
]);

const OFFER_CANCEL_TARGETS = new Set<RideStatus>([
  'driver_assigned',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'no_show_customer',
  'expired',
]);

function buildRule(from: RideStatus, to: RideStatus): RideTransitionRule {
  const activeFrom = isActiveRideStatus(from);
  const activeTo = isActiveRideStatus(to);
  const assignmentStatus = activeTo || activeFrom ? to : null;
  return {
    from,
    to,
    category: CATEGORY_BY_TARGET[to],
    timestampField: TIMESTAMP_FIELD_BY_TARGET[to] ?? null,
    requiresPickupOtp: from === 'arrived_pickup' && to === 'in_progress',
    requiresDropOtp: from === 'arrived_drop' && to === 'payment_pending',
    requiresReason: REASON_REQUIRED_TARGETS.has(to),
    activatesAssignment: !activeFrom && to === 'driver_assigned',
    releasesAssignment: activeFrom && !activeTo,
    assignmentStatus,
    cancelsOpenOffers: OFFER_CANCEL_TARGETS.has(to),
    isTerminal: (RIDE_TRANSITIONS[to] ?? []).length === 0,
  };
}

export const RIDE_TRANSITION_RULES: readonly RideTransitionRule[] = RIDE_STATUSES.flatMap((from) =>
  (RIDE_TRANSITIONS[from] ?? []).map((to) => buildRule(from, to)),
);

const RULE_BY_EDGE = new Map<string, RideTransitionRule>(
  RIDE_TRANSITION_RULES.map((rule) => [`${rule.from}->${rule.to}`, rule]),
);

function edgeKey(from: string, to: string): string {
  return `${String(from)}->${String(to)}`;
}

export function getRideTransitionRule(from: RideStatus, to: RideStatus): RideTransitionRule | null {
  return RULE_BY_EDGE.get(edgeKey(from, to)) ?? null;
}

export function isTerminalRideStatus(status: RideStatus): boolean {
  return (RIDE_TRANSITIONS[status] ?? []).length === 0;
}

function invalidRideTransition(from: unknown, to: unknown, message?: string): ConflictException {
  return new ConflictException({
    code: 'RIDE_INVALID_TRANSITION',
    message: message ?? `Invalid ride state transition from ${String(from)} to ${String(to)}`,
    from: from ?? null,
    to: to ?? null,
  });
}

/** Throws 409 RIDE_INVALID_TRANSITION unless the edge exists in the locked table. */
export function assertValidRideTransition(from: RideStatus | string, to: RideStatus | string): void {
  if (!isRideStatus(from) || !isRideStatus(to) || !isValidRideTransition(from, to)) {
    throw invalidRideTransition(from, to);
  }
}

export interface RideActor {
  type: string;
  id?: string;
  role?: string;
  [key: string]: any;
}

export type RideActorInput = string | RideActor | null | undefined;

export function normalizeRideActor(
  actor: RideActorInput,
  options: { required?: boolean; fallback?: RideActor } = {},
): RideActor {
  if (actor === undefined || actor === null || actor === '') {
    if (options.fallback) return { ...options.fallback };
    if (options.required) throw new BadRequestException('actor is required');
    return { type: 'system' };
  }
  if (typeof actor === 'string') {
    const type = actor.trim();
    if (!type) {
      if (options.required) throw new BadRequestException('actor.type is required');
      return options.fallback ? { ...options.fallback } : { type: 'system' };
    }
    return { type };
  }
  if (typeof actor !== 'object' || Array.isArray(actor)) {
    if (options.required) throw new BadRequestException('actor must be a string or { type, id? }');
    return options.fallback ? { ...options.fallback } : { type: 'system' };
  }
  const raw = actor as Record<string, any>;
  const type = String(raw.type || raw.role || '').trim();
  if (!type) {
    if (options.required) throw new BadRequestException('actor.type is required');
    return options.fallback ? { ...options.fallback } : { type: 'system' };
  }
  return { ...raw, type };
}

export interface RideTimelineEntry {
  status: RideStatus;
  at: string;
  actor: RideActor;
  reasonCode?: string;
  reason?: string;
  note?: string;
}

export interface RideRealtimeEvent {
  seq: number;
  rideId: string;
  type: string;
  data?: Record<string, any>;
  sentAt: string;
}

export interface RideAuditEvent {
  companyId: string;
  actorId?: string;
  action: RideAuditAction | string;
  entity: 'rides.ride';
  entityId: string;
  before?: Record<string, any>;
  after?: Record<string, any>;
  metadata?: Record<string, any>;
}

export interface RideStateLike {
  rideId: string;
  companyId: string;
  status: RideStatus | string;
  version?: number;
  eventSequence?: number;
  events?: RideRealtimeEvent[];
  timeline?: RideTimelineEntry[];
  assignment?: Record<string, any> | null;
  [key: string]: any;
}

export interface RideTransitionEvidence {
  pickupOtpVerified?: boolean;
  dropOtpVerified?: boolean;
  pickupOtpVerifiedAt?: Date | string | null;
  dropOtpVerifiedAt?: Date | string | null;
}

export interface RideTransitionInput {
  ride: RideStateLike;
  to: RideStatus;
  actor: RideActorInput;
  expectedVersion?: number;
  reason?: string;
  reasonCode?: string;
  note?: string;
  /** Extra non-state fields (payment, arrival, tracking, etc.). Forbidden state keys are rejected. */
  patch?: Record<string, any>;
  evidence?: RideTransitionEvidence;
  now?: Date;
  correlationId?: string;
}

export interface RideTransitionEffects {
  assignmentActivated: boolean;
  assignmentReleased: boolean;
  assignmentStatus: RideStatus | null;
  cancelsOpenOffers: boolean;
  isTerminal: boolean;
}

export interface RideTransitionResult {
  ride: RideStateLike;
  transition: { from: RideStatus; to: RideStatus; rule: RideTransitionRule };
  event: RideRealtimeEvent;
  audit: RideAuditEvent;
  effects: RideTransitionEffects;
}

const STATE_MACHINE_OWNED_FIELDS = new Set([
  'status',
  'rideId',
  'companyId',
  'version',
  'eventSequence',
  'events',
  'timeline',
]);

const FORBIDDEN_PATCH_FIELDS = STATE_MACHINE_OWNED_FIELDS;

function cleanString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
}

function parseValidDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isEvidenceVerified(flag: boolean | undefined, at: Date | string | null | undefined): boolean {
  if (flag === true) return true;
  return parseValidDate(at) !== null;
}

/**
 * Pure transition planner: validates the edge + guards, applies patch and
 * derived timestamps to a copy, appends timeline + realtime + audit events.
 * Never mutates the input ride object.
 */
export function planRideTransition(input: RideTransitionInput): RideTransitionResult {
  if (!input || typeof input !== 'object' || !input.ride || typeof input.ride !== 'object') {
    throw new BadRequestException('ride is required');
  }
  const ride = input.ride;
  const rideId = cleanString(ride.rideId);
  const companyId = cleanString(ride.companyId);
  if (!rideId) throw new BadRequestException('ride.rideId is required');
  if (!companyId) throw new BadRequestException('ride.companyId is required');

  const fromRaw = ride.status;
  if (!isRideStatus(fromRaw)) {
    throw invalidRideTransition(fromRaw, input.to, `Unknown ride status '${String(fromRaw)}'`);
  }
  const from: RideStatus = fromRaw;
  const toRaw = input.to;
  if (!isRideStatus(toRaw)) {
    throw invalidRideTransition(from, toRaw, `Unknown ride target status '${String(toRaw)}'`);
  }
  const to: RideStatus = toRaw;
  if (!isValidRideTransition(from, to)) {
    throw invalidRideTransition(from, to);
  }
  const rule = getRideTransitionRule(from, to)!;
  const actor = normalizeRideActor(input.actor, { required: true });

  const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== null &&
    Number(input.expectedVersion) !== currentVersion
  ) {
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'VERSION_CONFLICT',
      message: `Ride version conflict: expected ${input.expectedVersion}, current ${currentVersion}`,
      expectedVersion: input.expectedVersion,
      currentVersion,
    });
  }

  const reason = cleanString(input.reason) ?? undefined;
  const reasonCode = cleanString(input.reasonCode) ?? undefined;
  const note = cleanString(input.note) ?? undefined;
  if (rule.requiresReason && !reasonCode && !reason) {
    throw new BadRequestException(`reasonCode or reason is required for ride transition ${from} -> ${to}`);
  }
  if (
    rule.requiresPickupOtp &&
    !isEvidenceVerified(input.evidence?.pickupOtpVerified, input.evidence?.pickupOtpVerifiedAt)
  ) {
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'PICKUP_OTP_NOT_VERIFIED',
      message: 'Pickup OTP must be verified before starting the ride',
      from,
      to,
    });
  }
  if (
    rule.requiresDropOtp &&
    !isEvidenceVerified(input.evidence?.dropOtpVerified, input.evidence?.dropOtpVerifiedAt)
  ) {
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
      message: 'Drop OTP must be verified before moving to payment_pending',
      from,
      to,
    });
  }

  const patch = input.patch ? { ...input.patch } : {};
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_PATCH_FIELDS.has(key)) {
      throw new BadRequestException(`patch cannot override state-machine field '${key}'`);
    }
  }

  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const nowIso = now.toISOString();

  const events = Array.isArray(ride.events) ? [...ride.events] : [];
  const timeline = Array.isArray(ride.timeline) ? [...ride.timeline] : [];
  const lastEventSeq = events.length ? Number(events[events.length - 1]?.seq ?? 0) || 0 : 0;
  const seq = Math.max(Number(ride.eventSequence ?? 0) || 0, lastEventSeq) + 1;

  const timelineEntry: RideTimelineEntry = {
    status: to,
    at: nowIso,
    actor,
    ...(reasonCode ? { reasonCode } : {}),
    ...(reason ? { reason } : {}),
    ...(note ? { note } : {}),
  };
  timeline.push(timelineEntry);

  const event: RideRealtimeEvent = {
    seq,
    rideId,
    type: RIDE_STATE_EVENT_TYPES.stateChanged,
    data: {
      from,
      to,
      status: to,
      category: rule.category,
      ...(reasonCode ? { reasonCode } : {}),
      ...(reason ? { reason } : {}),
      ...(note ? { note } : {}),
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    },
    sentAt: nowIso,
  };
  events.push(event);

  const patchAssignment = patch.assignment !== undefined ? patch.assignment : undefined;
  const sourceAssignment = patchAssignment !== undefined ? patchAssignment : ride.assignment;
  let nextAssignment: Record<string, any> | null | undefined;
  if (sourceAssignment === undefined) {
    nextAssignment = undefined;
  } else if (sourceAssignment === null) {
    nextAssignment = null;
  } else {
    nextAssignment = { ...(sourceAssignment as Record<string, any>) };
    if (rule.assignmentStatus) {
      nextAssignment.status = rule.assignmentStatus;
      nextAssignment.isActive = isActiveRideStatus(rule.assignmentStatus);
      if (rule.activatesAssignment && !nextAssignment.acceptedAt) {
        nextAssignment.acceptedAt = nowIso;
      }
      if (rule.releasesAssignment) {
        nextAssignment.endedAt = nowIso;
      }
    }
  }

  const nextVersion = currentVersion + 1;
  const derived: Record<string, any> = {
    status: to,
    timeline,
    events,
    version: nextVersion,
    eventSequence: seq,
  };
  if (nextAssignment !== undefined) derived.assignment = nextAssignment;
  if (rule.timestampField) derived[rule.timestampField] = now;

  const nextRide: RideStateLike = {
    ...ride,
    ...patch,
    ...derived,
  };

  const audit: RideAuditEvent = {
    companyId,
    actorId: actor.id !== undefined ? String(actor.id) : actor.type,
    action: RIDE_AUDIT_ACTIONS.transition,
    entity: 'rides.ride',
    entityId: rideId,
    before: { status: from, version: currentVersion },
    after: {
      status: to,
      version: nextVersion,
      ...(rule.timestampField ? { [rule.timestampField]: nowIso } : {}),
    },
    metadata: {
      from,
      to,
      category: rule.category,
      actor,
      eventSeq: seq,
      ...(reasonCode ? { reasonCode } : {}),
      ...(reason ? { reason } : {}),
      ...(note ? { note } : {}),
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    },
  };

  const effects: RideTransitionEffects = {
    assignmentActivated: rule.activatesAssignment,
    assignmentReleased: rule.releasesAssignment,
    assignmentStatus: rule.assignmentStatus,
    cancelsOpenOffers: rule.cancelsOpenOffers,
    isTerminal: rule.isTerminal,
  };

  return {
    ride: nextRide,
    transition: { from, to, rule },
    event,
    audit,
    effects,
  };
}

export const RIDE_TIMESTAMP_FIELDS = [
  'assignedAt',
  'arrivedPickupAt',
  'startedAt',
  'arrivedDropAt',
  'paymentPendingAt',
  'completedAt',
  'closedAt',
  'cancelledAt',
  'expiredAt',
  'disputedAt',
  'refundedAt',
] as const;

/**
 * Build the `$set` payload for a planned ride transition (used by services
 * persisting `planRideTransition` results with optimistic version filters).
 */
export function buildRideTransitionSet(
  result: { ride: RideStateLike },
  extra: Record<string, any> = {},
): Record<string, any> {
  const planned = result.ride;
  const set: Record<string, any> = {
    status: planned.status,
    timeline: planned.timeline,
    events: planned.events,
    version: planned.version,
    eventSequence: planned.eventSequence,
    ...extra,
  };
  if (planned.assignment !== undefined) set.assignment = planned.assignment;
  if (planned.dispatch !== undefined) set.dispatch = planned.dispatch;
  if (planned.cancellation !== undefined) set.cancellation = planned.cancellation;
  if (planned.arrival !== undefined) set.arrival = planned.arrival;
  if (planned.waiting !== undefined) set.waiting = planned.waiting;
  if (planned.pickupCompensation !== undefined) set.pickupCompensation = planned.pickupCompensation;
  if (planned.fareFinalization !== undefined) set.fareFinalization = planned.fareFinalization;
  if (planned.fareSnapshot !== undefined) set.fareSnapshot = planned.fareSnapshot;
  if (planned.appliedSnapshot !== undefined) set.appliedSnapshot = planned.appliedSnapshot;
  if (planned.commissionBasePaise !== undefined) set.commissionBasePaise = planned.commissionBasePaise;
  if (planned.trip !== undefined) set.trip = planned.trip;
  if (planned.paymentMode !== undefined) set.paymentMode = planned.paymentMode;
  if (planned.paymentStatus !== undefined) set.paymentStatus = planned.paymentStatus;
  if (planned.payment !== undefined) set.payment = planned.payment;
  if (planned.refund !== undefined) set.refund = planned.refund;
  if (planned.dispute !== undefined) set.dispute = planned.dispute;
  if (planned.amountDuePaise !== undefined) set.amountDuePaise = planned.amountDuePaise;
  if (planned.amountPaidPaise !== undefined) set.amountPaidPaise = planned.amountPaidPaise;
  if (planned.paidAt !== undefined) set.paidAt = planned.paidAt;
  if (planned.pickupOtpVerifiedAt !== undefined) set.pickupOtpVerifiedAt = planned.pickupOtpVerifiedAt;
  if (planned.dropOtpVerifiedAt !== undefined) set.dropOtpVerifiedAt = planned.dropOtpVerifiedAt;
  for (const field of RIDE_TIMESTAMP_FIELDS) {
    if (planned[field] !== undefined) set[field] = planned[field];
  }
  return set;
}

export interface RideCreationInput {
  rideId: string;
  companyId: string;
  actor: RideActorInput;
  status?: RideStatus;
  now?: Date;
  correlationId?: string;
  data?: Record<string, any>;
}

export interface RideCreationArtifacts {
  status: RideStatus;
  timelineEntry: RideTimelineEntry;
  event: RideRealtimeEvent;
  audit: RideAuditEvent;
  version: number;
  eventSequence: number;
}

/**
 * Pure creation artifacts for a new ride: rides are created in
 * `searching_driver` (quote/confirmation live on the quote + create call), with
 * realtime `ride.created` seq 1, a timeline entry and an audit event.
 */
export function buildRideCreationArtifacts(input: RideCreationInput): RideCreationArtifacts {
  if (!input || typeof input !== 'object') throw new BadRequestException('ride creation input is required');
  const rideId = cleanString(input.rideId);
  const companyId = cleanString(input.companyId);
  if (!rideId) throw new BadRequestException('rideId is required');
  if (!companyId) throw new BadRequestException('companyId is required');
  const status = input.status ?? RIDE_INITIAL_STATUS;
  if (status !== RIDE_INITIAL_STATUS && status !== 'scheduled') {
    throw new BadRequestException(`Ride must be created in ${RIDE_INITIAL_STATUS} status`);
  }
  const actor = normalizeRideActor(input.actor, { required: true });
  const now =
    input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const nowIso = now.toISOString();
  const timelineEntry: RideTimelineEntry = { status, at: nowIso, actor };
  const event: RideRealtimeEvent = {
    seq: 1,
    rideId,
    type: RIDE_STATE_EVENT_TYPES.created,
    data: {
      status,
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
      ...(input.data ? { ...input.data } : {}),
    },
    sentAt: nowIso,
  };
  const audit: RideAuditEvent = {
    companyId,
    actorId: actor.id !== undefined ? String(actor.id) : actor.type,
    action: RIDE_AUDIT_ACTIONS.create,
    entity: 'rides.ride',
    entityId: rideId,
    after: { status, version: 0, eventSequence: 1 },
    metadata: {
      status,
      actor,
      eventSeq: 1,
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    },
  };
  return {
    status,
    timelineEntry,
    event,
    audit,
    version: 0,
    eventSequence: 1,
  };
}
