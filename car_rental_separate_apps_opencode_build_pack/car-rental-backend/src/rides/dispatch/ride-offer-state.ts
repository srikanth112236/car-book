import { ConflictException } from '@nestjs/common';

/**
 * Local Rides offer lifecycle statuses + pure transition table (Phase 2.2).
 * Schema/storage lives in `schemas/ride-offer.schema.ts`; timers/decline flows
 * arrive in Phase 2.4.
 */
export const RIDE_OFFER_STATUSES = ['sent', 'accepted', 'declined', 'expired', 'cancelled'] as const;
export type RideOfferStatus = (typeof RIDE_OFFER_STATUSES)[number];

export const RIDE_OFFER_TRANSITIONS: Record<RideOfferStatus, readonly RideOfferStatus[]> = {
  sent: ['accepted', 'declined', 'expired', 'cancelled'],
  accepted: [],
  declined: [],
  expired: [],
  cancelled: [],
};

export const RIDE_OFFER_EVENT_TYPES = {
  sent: 'ride.offer.sent',
  accepted: 'ride.offer.accepted',
  declined: 'ride.offer.declined',
  expired: 'ride.offer.expired',
  cancelled: 'ride.offer.cancelled',
} as const;

export const RIDE_OFFER_AUDIT_ACTIONS = {
  send: 'rides.offer.send',
  accept: 'rides.offer.accept',
  decline: 'rides.offer.decline',
  expire: 'rides.offer.expire',
  cancel: 'rides.offer.cancel',
} as const;

/** Canonical decline reasons; the API accepts a bounded reasonCode string. */
export const RIDE_OFFER_DECLINE_REASONS = [
  'too_far',
  'vehicle_issue',
  'personal',
  'fare_too_low',
  'route_unsafe',
  'other',
] as const;
export type RideOfferDeclineReason = (typeof RIDE_OFFER_DECLINE_REASONS)[number];

export function isRideOfferStatus(value: unknown): value is RideOfferStatus {
  return typeof value === 'string' && (RIDE_OFFER_STATUSES as readonly string[]).includes(value);
}

export function isOpenRideOfferStatus(value: unknown): boolean {
  return value === 'sent';
}

export function isTerminalRideOfferStatus(value: unknown): boolean {
  return isRideOfferStatus(value) && RIDE_OFFER_TRANSITIONS[value].length === 0;
}

export function isValidRideOfferTransition(from: RideOfferStatus, to: RideOfferStatus): boolean {
  return (RIDE_OFFER_TRANSITIONS[from] ?? []).includes(to);
}

export function allowedRideOfferTransitions(from: RideOfferStatus): RideOfferStatus[] {
  return [...(RIDE_OFFER_TRANSITIONS[from] ?? [])];
}

/** Locked API conflict code for an illegal/competing offer transition. */
export function rideOfferConflictCode(from: string, to: string): string {
  if (from === 'accepted' && to === 'accepted') return 'RIDE_OFFER_ALREADY_TAKEN';
  if (from === 'expired') return 'RIDE_OFFER_EXPIRED';
  if (from === 'declined' && to === 'accepted') return 'RIDE_OFFER_ALREADY_TAKEN';
  if (from === 'cancelled' && to === 'accepted') return 'RIDE_OFFER_ALREADY_TAKEN';
  return 'RIDE_INVALID_TRANSITION';
}

export function assertValidRideOfferTransition(from: RideOfferStatus | string, to: RideOfferStatus | string): void {
  if (!isRideOfferStatus(from) || !isRideOfferStatus(to) || !isValidRideOfferTransition(from, to)) {
    const code = rideOfferConflictCode(String(from), String(to));
    throw new ConflictException({
      code,
      message:
        code === 'RIDE_OFFER_EXPIRED'
          ? 'Ride offer has expired'
          : code === 'RIDE_OFFER_ALREADY_TAKEN'
            ? 'Ride offer was already accepted by another driver'
            : `Invalid ride offer transition from ${String(from)} to ${String(to)}`,
      from: from ?? null,
      to: to ?? null,
    });
  }
}
