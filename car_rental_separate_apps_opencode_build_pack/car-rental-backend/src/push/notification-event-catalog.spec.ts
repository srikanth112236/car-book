import {
  NOTIFICATION_DEEP_LINK_SCHEMES,
  NOTIFICATION_EVENT_CATALOG,
  extractNotificationPlaceholders,
  findNotificationEventDefinition,
  listNotificationEventPrefixes,
  listNotificationEventsForAudience,
  notificationEventKey,
  validateNotificationEventCatalog,
} from './notification-event-catalog';
import {
  notificationCategoryForEvent,
  notificationTopicForEvent,
} from './notification-preferences.rules';

describe('notification event catalog (Phase 0 contract freeze)', () => {
  it('is valid, uniquely keyed by audience:event and covers both audiences', () => {
    expect(validateNotificationEventCatalog()).toEqual([]);
    expect(NOTIFICATION_EVENT_CATALOG.length).toBe(86);
    const keys = NOTIFICATION_EVENT_CATALOG.map((def) =>
      notificationEventKey(def.audience, def.event),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(listNotificationEventsForAudience('customer').length).toBe(51);
    expect(listNotificationEventsForAudience('captain').length).toBe(35);
    expect(listNotificationEventPrefixes()).toEqual(
      expect.arrayContaining([
        'ride.',
        'payment.',
        'offer.',
        'payout.',
        'rewards.',
        'commute.',
        'captain.',
        'delivery.',
        'chat.',
        'safety.',
        'system.',
      ]),
    );
  });

  it('freezes the audience:event list (update apps + docs when this changes)', () => {
    const snapshot = NOTIFICATION_EVENT_CATALOG.map(
      (def) => `${def.audience}:${def.event}`,
    ).sort();
    expect(snapshot).toMatchSnapshot();
  });

  it('maps every catalog event to the exact preference category and topic', () => {
    const mismatches: string[] = [];
    for (const def of NOTIFICATION_EVENT_CATALOG) {
      const category = notificationCategoryForEvent(def.event);
      if (category !== def.category) {
        mismatches.push(
          `${def.audience}:${def.event} category expected=${String(def.category)} actual=${String(category)}`,
        );
      }
      const topic = notificationTopicForEvent(def.event);
      if (topic !== def.topic) {
        mismatches.push(
          `${def.audience}:${def.event} topic expected=${String(def.topic)} actual=${String(topic)}`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('enforces policy invariants per event', () => {
    for (const def of NOTIFICATION_EVENT_CATALOG) {
      const label = `${def.audience}:${def.event}`;
      // Deep-link scheme per audience; placeholders are camelCase identifiers.
      expect({ label, startsWithScheme: def.deepLink.startsWith(NOTIFICATION_DEEP_LINK_SCHEMES[def.audience]) })
        .toEqual({ label, startsWithScheme: true });
      for (const field of extractNotificationPlaceholders(def.deepLink)) {
        expect({ label, field, camel: /^[a-z][A-Za-z0-9]*$/.test(field) }).toEqual({
          label,
          field,
          camel: true,
        });
      }
      // SMS fallback only for critical safety/offer events.
      if (def.channels.smsFallback) {
        expect({ label, critical: def.critical }).toEqual({ label, critical: true });
      }
      // Silent updates never create inbox noise.
      if (def.priority === 'silent') {
        expect({ label, inbox: def.channels.inbox }).toEqual({ label, inbox: false });
      }
      // Critical events only live in critical categories (rides/offers) or SMS-capable safety/offer events.
      if (def.critical) {
        expect({ label, category: ['rides', 'offers'] }).toEqual({
          label,
          category: expect.arrayContaining([def.category]),
        });
      }
      // Engagement nudges are topic-gated so users can opt out.
      if (
        def.event.startsWith('commute.') ||
        def.event.startsWith('favorite_captain.') ||
        def.event.startsWith('captain.morning_kickoff') ||
        def.event.startsWith('captain.afternoon_parcels') ||
        def.event.startsWith('captain.zone_busy')
      ) {
        expect({ label, topic: def.topic }).toEqual({ label, topic: 'commuteReminders' });
      }
    }
  });

  it('contains the frozen ride, money, rewards, daily/playful and safety events', () => {
    const has = (audience: 'customer' | 'captain', event: string) =>
      Boolean(findNotificationEventDefinition(audience, event));
    for (const event of [
      'ride.booked',
      'ride.driver_assigned',
      'ride.driver_arrived',
      'ride.payment_pending',
      'ride.payment_failed',
      'ride.completed',
      'ride.cancelled_by_driver',
      'ride.scheduled_reminder',
      'ride.split_paid',
      'payment.receipt_ready',
      'savings.unlocked',
      'pass.purchased',
      'referral.rewarded',
      'commute.morning',
      'favorite_captain.nearby',
      'rewards.weekly_recap',
      'streak.at_risk',
      'safety.sos_acknowledged',
      'dispute.resolved',
      'chat.message',
      'delivery.rider_assigned',
    ]) {
      expect({ audience: 'customer', event, present: has('customer', event) }).toEqual({
        audience: 'customer',
        event,
        present: true,
      });
    }
    for (const event of [
      'offer.ride_offer',
      'offer.ride_offer_cancelled',
      'ride.cancelled_by_customer',
      'ride.payment_failed',
      'payment.collected',
      'payout.credited',
      'payout.failed',
      'payout.scheduled',
      'earnings.adjustment',
      'advance.offer',
      'milestone.unlocked',
      'commission.free_day_activated',
      'free_day.expiry_reminder',
      'captain.morning_kickoff',
      'captain.slab_nudge',
      'captain.zone_busy',
      'captain.weekly_recap',
      'shift.window_starting',
      'safety.sos_triggered',
      'system.kyc_verified',
      'delivery.offer_received',
    ]) {
      expect({ audience: 'captain', event, present: has('captain', event) }).toEqual({
        audience: 'captain',
        event,
        present: true,
      });
    }
    // offer.ride_offer is the only full-screen critical captain push with SMS fallback.
    expect(findNotificationEventDefinition('captain', 'offer.ride_offer')).toMatchObject({
      category: 'offers',
      critical: true,
      priority: 'critical',
      channels: { inbox: true, push: true, smsFallback: true },
      deepLink: 'wheelhouse-captain://offer/{offerId}',
    });
    // Chat events are not preference-category/quiet-hours mapped but never SMS.
    expect(findNotificationEventDefinition('customer', 'chat.message')).toMatchObject({
      category: null,
      critical: false,
      channels: { smsFallback: false },
    });
    expect(findNotificationEventDefinition('captain', 'chat.message')).toMatchObject({
      category: null,
      critical: false,
      channels: { smsFallback: false },
    });
    // Marked events without channel-preference mapping are still explicit.
    expect(findNotificationEventDefinition('customer', 'ride.en_route_pickup')).toMatchObject({
      priority: 'silent',
      silentUpdate: true,
      channels: { inbox: false, push: true, smsFallback: false },
    });
  });
});
