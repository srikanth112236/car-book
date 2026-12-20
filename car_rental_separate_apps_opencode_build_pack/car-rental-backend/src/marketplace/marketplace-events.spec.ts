import { NOTIFICATION_EVENT_MAP } from '../notifications/notification-events';
import {
  MARKETPLACE_EVENTS,
  MARKETPLACE_EVENT_KEYS,
  publishMarketplaceEvent,
} from './marketplace-events';

describe('marketplace domain event bus (Phase 0)', () => {
  it('catalogues all marketplace events as domain events', () => {
    expect(MARKETPLACE_EVENT_KEYS).toEqual([
      'marketplace.listing.created',
      'marketplace.listing.updated',
      'marketplace.ride.created',
      'marketplace.booking.created',
      'marketplace.booking.confirmed',
      'marketplace.booking.cancelled',
      'marketplace.booking.rejected',
      'marketplace.message.sent',
      'marketplace.search.matched',
    ]);
    for (const key of MARKETPLACE_EVENT_KEYS) {
      const def = NOTIFICATION_EVENT_MAP[key];
      expect(def).toBeDefined();
      expect(def.domainEvent).toBe(true);
      expect(def.category).toBe('marketplace');
      expect(def.title.length).toBeGreaterThan(0);
      expect(def.audiences.length).toBeGreaterThan(0);
    }
  });

  it('publishes every canonical event with the tenant scope and payload', () => {
    const bus = { publish: jest.fn((type: string, companyId: string, payload: any) => ({ type, companyId, payload })) };
    for (const key of MARKETPLACE_EVENT_KEYS) {
      publishMarketplaceEvent(bus, key, 'comp_1', { test: true });
    }
    expect(bus.publish).toHaveBeenCalledTimes(9);
    for (const key of MARKETPLACE_EVENT_KEYS) {
      expect(bus.publish).toHaveBeenCalledWith(key, 'comp_1', { test: true });
    }
  });

  it('no-ops when the event bus or tenant scope is missing', () => {
    const bus = { publish: jest.fn() };
    expect(publishMarketplaceEvent(undefined, MARKETPLACE_EVENTS.listingCreated, 'comp_1')).toBeUndefined();
    expect(publishMarketplaceEvent(null, MARKETPLACE_EVENTS.listingCreated, 'comp_1')).toBeUndefined();
    expect(publishMarketplaceEvent(bus, MARKETPLACE_EVENTS.listingCreated, '')).toBeUndefined();
    expect(bus.publish).not.toHaveBeenCalled();
  });

  it('keeps booking events aligned with the existing marketplace.booking.* catalogue', () => {
    expect(MARKETPLACE_EVENTS.bookingRequested).toBe('marketplace.booking.created');
    expect(MARKETPLACE_EVENTS.bookingConfirmed).toBe('marketplace.booking.confirmed');
    expect(MARKETPLACE_EVENTS.bookingCancelled).toBe('marketplace.booking.cancelled');
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.bookingRequested].notifyOnPublish).toBe(true);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.bookingConfirmed].notifyOnPublish).toBe(true);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.bookingCancelled].notifyOnPublish).toBe(true);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.bookingRejected].notifyOnPublish).toBe(true);
    expect(MARKETPLACE_EVENTS.messageSent).toBe('marketplace.message.sent');
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.messageSent].notifyOnPublish).toBe(true);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.messageSent].deepLink?.({ bookingId: 'bk1', vendorDeepLink: '/vendor/bookings/bk1' })).toBe(
      '/vendor/bookings/bk1',
    );
    expect(MARKETPLACE_EVENTS.searchMatched).toBe('marketplace.search.matched');
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.searchMatched].notifyOnPublish).toBe(true);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.searchMatched].audiences).toEqual(['customer']);
    expect(NOTIFICATION_EVENT_MAP[MARKETPLACE_EVENTS.searchMatched].deepLink?.({})).toBe(
      '/customer/marketplace/saved-searches',
    );
  });
});
