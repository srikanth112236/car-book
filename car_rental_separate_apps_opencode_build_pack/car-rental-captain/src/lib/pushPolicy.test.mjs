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
  assert.equal(isAllowedPushEvent({ event: 'free_day.expiry_reminder' }), true);
  assert.equal(isAllowedPushEvent({ event: 'savings.discount_applied' }), true);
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
    resolveNotificationRoute('captain', {
      event: 'commission.free_day_expiry',
      deepLink: 'wheelhouse-captain://wallet',
    }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'commission.free_day_activated' }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'free_day.expiry_reminder' }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'free_day.expiry_reminder',
      deepLink: 'wheelhouse-captain://rewards/free-day',
    }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'commission.slab_changed' }),
    '/milestones',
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

test('pilot engagement template events and deep links route to real screens', () => {
  assert.equal(isAllowedPushEvent({ event: 'captain.morning_kickoff' }), true);
  assert.equal(isAllowedPushEvent({ event: 'captain.slab_nudge' }), true);
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.morning_kickoff',
      deepLink: 'wheelhouse-captain://home',
    }),
    '/(tabs)/home',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.afternoon_parcels',
      deepLink: 'wheelhouse-captain://jobs',
    }),
    '/job-history',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.slab_nudge',
      deepLink: 'wheelhouse-captain://home',
    }),
    '/(tabs)/home',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.milestone_nudge',
      deepLink: 'wheelhouse-captain://rewards',
    }),
    '/milestones',
  );
  assert.equal(
    resolveNotificationRoute('captain', {
      event: 'captain.free_day_expiry',
      deepLink: 'wheelhouse-captain://rewards/free-day',
    }),
    '/rewards/free-day',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'captain.morning_kickoff' }),
    '/(tabs)/home',
  );
  assert.equal(
    resolveNotificationRoute('captain', { event: 'captain.afternoon_parcels' }),
    '/job-history',
  );
  assert.equal(resolveNotificationRoute('captain', { event: 'inbox.updated' }), '/inbox');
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
      event: 'savings.unlocked',
      deepLink: 'wheelhouse://rewards',
    }),
    '/rewards',
  );
  assert.equal(resolveNotificationRoute('customer', { event: 'unknown' }), null);
});
