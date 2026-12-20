import { ConflictException } from '@nestjs/common';
import { DELIVERY_JOB_STATUSES, type DeliveryJobStatus } from '../contracts/common.dto';

/**
 * Delivery job state machine (Chunk 2.5, plan Section 9.1 + D1).
 * Pure transition table so tests/other services can assert legality without
 * touching the database.
 */
export const DELIVERY_JOB_TRANSITIONS: Record<DeliveryJobStatus, DeliveryJobStatus[]> = {
  quoted: ['booked', 'cancelled_by_customer', 'failed'],
  booked: ['searching_rider', 'cancelled_by_customer', 'failed'],
  searching_rider: ['rider_assigned', 'no_rider_found', 'cancelled_by_customer', 'failed'],
  rider_assigned: ['en_route_pickup', 'cancelled_by_customer', 'cancelled_by_rider', 'failed'],
  en_route_pickup: ['arrived_pickup', 'cancelled_by_customer', 'cancelled_by_rider', 'failed'],
  arrived_pickup: ['picked_up', 'cancelled_by_customer', 'cancelled_by_rider', 'failed'],
  picked_up: ['in_transit', 'rto_in_progress', 'disputed', 'failed'],
  in_transit: ['arrived_drop', 'rto_in_progress', 'disputed', 'failed'],
  arrived_drop: ['delivered', 'rto_in_progress', 'disputed', 'failed'],
  delivered: ['closed', 'disputed'],
  closed: [],
  no_rider_found: ['searching_rider', 'cancelled_by_customer', 'failed', 'refunded'],
  cancelled_by_customer: ['refunded', 'closed'],
  cancelled_by_rider: ['searching_rider', 'cancelled_by_customer', 'failed', 'refunded'],
  rto_in_progress: ['rto_completed', 'disputed', 'failed'],
  rto_completed: ['closed', 'disputed', 'refunded'],
  disputed: ['closed', 'refunded', 'rto_completed'],
  failed: ['refunded', 'closed'],
  refunded: ['closed'],
};

export const DELIVERY_TERMINAL_STATUSES: DeliveryJobStatus[] = ['closed'];

export const DELIVERY_JOB_EVENTS = {
  created: 'job.created',
  stateChanged: 'job.state_changed',
} as const;

export type DeliveryJobEventType = (typeof DELIVERY_JOB_EVENTS)[keyof typeof DELIVERY_JOB_EVENTS];

export function isDeliveryJobStatus(value: unknown): value is DeliveryJobStatus {
  return typeof value === 'string' && (DELIVERY_JOB_STATUSES as readonly string[]).includes(value);
}

export function allowedDeliveryTransitions(status: DeliveryJobStatus): DeliveryJobStatus[] {
  return [...(DELIVERY_JOB_TRANSITIONS[status] ?? [])];
}

export function isValidDeliveryTransition(from: DeliveryJobStatus, to: DeliveryJobStatus): boolean {
  return (DELIVERY_JOB_TRANSITIONS[from] ?? []).includes(to);
}

export function isTerminalDeliveryStatus(status: DeliveryJobStatus): boolean {
  return (DELIVERY_JOB_TRANSITIONS[status] ?? []).length === 0;
}

/** Throws ConflictException (409) for an invalid state transition. */
export function assertValidDeliveryTransition(from: DeliveryJobStatus, to: DeliveryJobStatus): void {
  if (!isDeliveryJobStatus(from) || !isDeliveryJobStatus(to) || !isValidDeliveryTransition(from, to)) {
    throw new ConflictException(`Invalid delivery job transition from ${String(from)} to ${String(to)}`);
  }
}
