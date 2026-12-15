import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_MAP,
  IGNORED_NOTIFICATION_EVENTS,
  isIgnoredNotificationEvent,
  isNotificationEventKey,
  notificationBodyFor,
  notificationDeepLinkFor,
  notificationEventFor,
} from './notification-events';
import { DOMAIN_EVENTS } from '../events/events.service';

/**
 * Events currently published by services (including realtime-only ones).
 * Kept explicit so adding a publisher without cataloguing it fails this test.
 */
const PUBLISHED_EVENT_KEYS = [
  'lead.created',
  'lead.assigned',
  'lead.status_changed',
  'lead.note_added',
  'lead.followup_completed',
  'followup.due',
  'quote.sent',
  'quote.accepted',
  'booking.created',
  'booking.confirmed',
  'booking.cancelled',
  'booking.status_changed',
  'booking.no_show',
  'booking.rescheduled',
  'booking.waitlist_offered',
  'booking.assets_released',
  'booking.delivery_updated',
  'booking.reminder',
  'booking.handover_updated',
  'booking.message',
  'driver.assigned',
  'driver.accepted',
  'driver.arrived',
  'driver.status_changed',
  'driver.sos',
  'ride.started',
  'ride.completed',
  'inspection.submitted',
  'inspection.approved',
  'inspection.rejected',
  'inspection.supplemented',
  'inspection.damage_disputed',
  'relay.leg_assigned',
  'relay.leg_started',
  'relay.leg_completed',
  'relay.leg_escalated',
  'relay.leg_replaced',
  'relay.journey_completed',
  'relay.journey_cancelled',
  'booking.damage.billed',
  'booking.damage.waived',
  'document.expiring',
  'payment.received',
  'invoice.created',
  'invoice.overdue',
  'maintenance.due',
  'incident.sla_breached',
  'contract.renewal_due',
  'subscription.renewal_due',
  'reward.expiring',
  'booking.deposit.held',
  'refund.requested',
  'refund.approved',
  'payment.refunded',
  'invoice.credit_note',
  'reward.earned',
  'referral.rewarded',
  'contract.signed',
  'subscription.created',
  'subscription.assigned',
  'subscription.swap_requested',
  'subscription.swap_processed',
  'subscription.handover_completed',
  'subscription.return_requested',
  'subscription.return_processed',
  'subscription.payment_approved',
  'billing.trial_expiring_soon',
  'review.requested',
  'auth.sessions_revoked',
];

const DIRECT_NOTIFY_KEYS = [
  'manual',
  'marketing.promotional_offer',
  'superadmin.broadcast_offer',
  'support.new_ticket',
  'support.ticket_reply',
  'support.ticket_status_update',
  'partner.application',
  'partner.payout_requested',
  'partner.payout_approved',
  'partner.payout_rejected',
  'approval.overdue',
  'approval.escalated',
  'approval.digest',
];

describe('notification event catalogue', () => {
  it('has unique keys and complete metadata', () => {
    const keys = NOTIFICATION_EVENTS.map((def) => def.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const def of NOTIFICATION_EVENTS) {
      expect(def.title.trim().length).toBeGreaterThan(0);
      expect(def.audiences.length).toBeGreaterThan(0);
      expect(def.defaultChannels.length).toBeGreaterThan(0);
      expect(NOTIFICATION_EVENT_MAP[def.key]).toBe(def);
    }
    expect(DOMAIN_EVENTS.length).toBeGreaterThan(30);
    expect(new Set(DOMAIN_EVENTS).size).toBe(DOMAIN_EVENTS.length);
  });

  it('resolves every published event to the catalogue or an explicit ignore entry', () => {
    const unresolved = PUBLISHED_EVENT_KEYS.filter(
      (key) => !isNotificationEventKey(key) && !isIgnoredNotificationEvent(key),
    );
    expect(unresolved).toEqual([]);
    for (const key of DIRECT_NOTIFY_KEYS) {
      expect(`${key}:${isNotificationEventKey(key)}`).toBe(`${key}:true`);
    }
    for (const key of Object.keys(IGNORED_NOTIFICATION_EVENTS)) {
      expect(isIgnoredNotificationEvent(key)).toBe(true);
      expect(isNotificationEventKey(key)).toBe(false);
    }
  });

  it('whitelists the previously dropped driver, subscription, quote, refund, inspection and contract events', () => {
    const previouslyDropped = [
      'driver.accepted',
      'driver.arrived',
      'ride.started',
      'subscription.created',
      'subscription.assigned',
      'subscription.handover_completed',
      'subscription.return_requested',
      'subscription.return_processed',
      'review.requested',
      'quote.sent',
      'quote.accepted',
      'booking.status_changed',
      'booking.no_show',
      'booking.rescheduled',
      'refund.requested',
      'refund.approved',
      'payment.refunded',
      'inspection.submitted',
      'inspection.approved',
      'inspection.rejected',
      'contract.signed',
      'support.new_ticket',
    ];
    for (const key of previouslyDropped) {
      expect(`${key}:${isNotificationEventKey(key)}`).toBe(`${key}:true`);
    }
  });

  it('does not double-notify direct-only events from the event subscriber', () => {
    const directOnly = [
      'support.new_ticket',
      'support.ticket_reply',
      'support.ticket_status_update',
      'superadmin.broadcast_offer',
      'marketing.promotional_offer',
      'approval.overdue',
      'approval.escalated',
      'approval.digest',
      'manual',
    ];
    for (const key of directOnly) {
      expect(`${key}:${notificationEventFor(key)?.notifyOnPublish}`).toBe(`${key}:false`);
    }
    // N5: subscription CaaS lifecycle events are now event-driven so template
    // overrides, preferences and multi-channel fan-out apply consistently.
    for (const key of [
      'subscription.created',
      'subscription.assigned',
      'subscription.handover_completed',
      'subscription.return_requested',
      'subscription.return_processed',
    ]) {
      expect(`${key}:${notificationEventFor(key)?.notifyOnPublish}`).toBe(`${key}:true`);
    }
  });

  it('derives deep links and safe fallback bodies from payloads', () => {
    const booking = notificationEventFor('booking.confirmed')!;
    expect(notificationDeepLinkFor(booking, { bookingId: 'b1' })).toBe('/admin/bookings/b1');
    expect(notificationBodyFor(booking, { summary: 'Booking BK-1 confirmed' })).toBe(
      'Booking BK-1 confirmed',
    );
    expect(notificationBodyFor(booking, { bookingNumber: 'BK-1' })).toBe('BK-1');
    expect(notificationBodyFor(booking, {})).toBe('Booking confirmed');

    const lead = notificationEventFor('lead.created')!;
    expect(notificationDeepLinkFor(lead, { leadId: 'l1' })).toBe('/admin/leads/l1');
    expect(notificationDeepLinkFor(lead, {})).toBeUndefined();

    const manual = notificationEventFor('manual')!;
    expect(notificationDeepLinkFor(manual, { deepLink: '/custom' })).toBe('/custom');

    const payment = notificationEventFor('payment.received')!;
    expect(notificationDeepLinkFor(payment, { paymentId: 'p1' })).toBe('/admin/payments/p1');
    expect(notificationDeepLinkFor(payment, {})).toBe('/admin/finance');
  });
});
