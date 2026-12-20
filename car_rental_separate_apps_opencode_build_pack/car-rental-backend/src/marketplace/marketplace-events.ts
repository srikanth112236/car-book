/**
 * Canonical marketplace domain events (Phase 0).
 *
 * Keys map 1:1 to entries in the single notification/event catalogue
 * (`notifications/notification-events.ts`) so the outbox, realtime gateway and
 * future subscribers (saved-search alerts, booking chat) all agree on names.
 *
 * - listing.created / listing.updated — published by MarketplaceListingsService
 * - ride.created — reserved for the one-way ride publisher (Phase 4)
 * - booking.requested / confirmed / cancelled — published by MarketplaceBookingService
 *   using the existing `marketplace.booking.*` catalogue keys
 * - message.sent — reserved for the booking chat publisher (Phase 6)
 */
export const MARKETPLACE_EVENTS = {
  listingCreated: 'marketplace.listing.created',
  listingUpdated: 'marketplace.listing.updated',
  rideCreated: 'marketplace.ride.created',
  bookingRequested: 'marketplace.booking.created',
  bookingConfirmed: 'marketplace.booking.confirmed',
  bookingCancelled: 'marketplace.booking.cancelled',
  bookingRejected: 'marketplace.booking.rejected',
  messageSent: 'marketplace.message.sent',
  searchMatched: 'marketplace.search.matched',
} as const;

export type MarketplaceEventKey = (typeof MARKETPLACE_EVENTS)[keyof typeof MARKETPLACE_EVENTS];

export const MARKETPLACE_EVENT_KEYS: MarketplaceEventKey[] = Object.values(MARKETPLACE_EVENTS);

/** Structural subset of EventsService used by publishers (keeps tests light). */
export type MarketplaceEventBus =
  | {
      publish: (type: string, companyId: string, payload?: Record<string, any>, id?: string) => any;
    }
  | undefined
  | null;

/**
 * Publish a marketplace domain event. No-ops when the bus or tenant scope is
 * missing so optional injection never breaks a service instance.
 */
export function publishMarketplaceEvent(
  events: MarketplaceEventBus,
  key: MarketplaceEventKey,
  companyId: string,
  payload: Record<string, any> = {},
) {
  if (!events || !companyId) return undefined;
  return events.publish(key, companyId, payload);
}
