import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedPushEvent,
  pushEventName,
  resolveNotificationRoute,
  shouldDisplayPush,
} from './pushPolicy.ts';

test('allow-list accepts known ride/milestone/savings events and local notifications', () => {
  assert.equal(isAllowedPushEvent({ event: 'ride.state_changed' }), true);
  assert.equal(isAllowedPushEvent({ type: 'milestone.unlocked' }), true);
  assert.equal(isAllowedPushEvent({ event: 'savings.cashback_applied' }), true);
  assert.equal(isAllowedPushEvent({ event: 'commission.free_day_activated' }), true);
  assert.equal(isAllowedPushEvent({}), true);
  assert.equal(isAllowedPushEvent({ event: 'marketing.spam' }), false);
  assert.equal(shouldDisplayPush({ event: 'unknown.thing' }), false);
  assert.equal(pushEventName({ notificationType: 'Job.Offer' }), 'job.offer');
});

test('pilot notification routes map to real pilot screens', () => {
  assert.equal(resolveNotificationRoute('captain', { event: 'milestone.unlocked' }), '/milestones');
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'milestone.unlocked',
      deepLink: 'wheelhouse-captain://rewards',
    }),
    '/milestones',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'commission.free_day_activated',
      deepLink: 'wheelhouse-captain://rewards/free-day',
    }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'commission.free_day_activated' }),
    '/rewards/free-day',
  );
  assert.equal(resolveNotificationRoute('captain', { event: 'ride.offer' }), '/offer');
  assert.equal(resolveNotificationRoute('captain', { event: 'job.offer' }), '/(tabs)/home');
  assert.equal(
    resolveNotificationRoute('captain', { event: 'ride.state_changed', rideId: 'ride_1' }),
    '/active-ride?rideId=ride_1',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'chat.message', rideId: 'ride_1' }),
    '/chat/ride_1',
  );
  assert.equal(resolveNotificationRoute('captain', { event: 'job.state_changed' }), '/delivery-job');
  assert.equal(resolveNotificationRoute('captain', { event: 'ride.state_changed', rideId: '../evil' }), '/(tabs)/home');
});

test('customer notification routes map to real customer screens', () => {
  assert.equal(
    resolveNotificationRoute('customer', { event: 'ride.state_changed', rideId: 'ride_9' }),
    '/ride/active?rideId=ride_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', { event: 'ride.payment_pending', rideId: 'ride_9' }),
    '/ride/payment/ride_9',
  );
  assert.equal(
    resolveNotificationRoute('customer', { event: 'chat.message', rideId: 'ride_9' }),
    '/ride/chat/ride_9',
  );
  assert.equal(resolveNotificationRoute('customer', { event: 'savings.unlocked' }), '/rewards');
  assert.equal(
    resolveNotificationRoute('customer', { event: 'savings.discount_applied' }),
    '/rewards',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'savings.discount_applied',
      deepLink: 'wheelhouse://savings',
    }),
    '/rewards',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'savings.unlocked',
      deepLink: 'wheelhouse://rewards',
    }),
    '/rewards',
  );
  assert.equal(resolveNotificationRoute('customer', { event: 'unknown' }), null);
});

test('engagement notification routes map deep links and template events', () => {
  assert.equal(isAllowedPushEvent({ event: 'commute.morning' }), true);
  assert.equal(isAllowedPushEvent({ event: 'discount.reminder' }), true);
  assert.equal(isAllowedPushEvent({ event: 'favorite_captain.nearby' }), true);
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'commute.morning',
      deepLink: 'wheelhouse://book?repeat=last',
    }),
    '/book?repeat=last',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'commute.evening',
      deepLink: 'wheelhouse://book?repeat=reverse',
    }),
    '/book?repeat=reverse',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'commute.morning',
      deepLink: 'wheelhouse://book?repeat=last&schedule=15m',
    }),
    '/book?repeat=last&schedule=15m',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'favorite_captain.nearby',
      deepLink: 'wheelhouse://book?captainId=cap_7',
    }),
    '/book?repeat=last&captainId=cap_7',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'ride.scheduled_reminder',
      deepLink: 'wheelhouse://ride/scheduled',
    }),
    '/ride/scheduled',
  );
  assert.equal(
    resolveNotificationRoute('customer', { event: 'discount.reminder' }),
    '/rewards',
  );
  assert.equal(resolveNotificationRoute('customer', { event: 'pass.upsell' }), '/pass');
  assert.equal(
    resolveNotificationRoute('customer', { event: 'inbox.updated' }),
    '/inbox',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'invite.applied',
      deepLink: 'wheelhouse://invite?code=abcd2345',
    }),
    '/invite?code=ABCD2345',
  );
  assert.equal(
    resolveNotificationRoute('customer', {
      event: 'settings',
      deepLink: 'wheelhouse://settings/notifications',
    }),
    '/settings/notifications',
  );
});
