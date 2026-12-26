import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coerceNotificationPreferences,
  isInQuietHours,
  notificationCategoryForEvent,
  notificationTopicForEvent,
  shouldDisplayPushForEvent,
} from './notification-prefs-rules.ts';

test('category mapping covers rides/offers/payouts/rewards/marketing', () => {
  assert.equal(notificationCategoryForEvent('ride.state_changed'), 'rides');
  assert.equal(notificationCategoryForEvent('payment.captured'), 'rides');
  assert.equal(notificationCategoryForEvent('offer.received'), 'offers');
  assert.equal(notificationCategoryForEvent('payout.credited'), 'payouts');
  assert.equal(notificationCategoryForEvent('savings.discount_applied'), 'rewards');
  assert.equal(notificationCategoryForEvent('commission.free_day_expiry'), 'rewards');
  assert.equal(notificationCategoryForEvent('marketing.promo'), 'marketing');
  assert.equal(notificationCategoryForEvent('unknown.thing'), null);
});

test('quiet hours wrap overnight in IST and display gating respects critical categories', () => {
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  assert.equal(isInQuietHours(quiet, new Date('2026-12-23T17:30:00.000Z')), true); // 23:00 IST
  assert.equal(isInQuietHours(quiet, new Date('2026-12-23T04:15:00.000Z')), false); // 09:45 IST
  const prefs = coerceNotificationPreferences({ quietHours: quiet });
  const quietNow = new Date('2026-12-23T17:30:00.000Z');
  assert.equal(shouldDisplayPushForEvent(prefs, 'payout.credited', quietNow), false);
  assert.equal(shouldDisplayPushForEvent(prefs, 'ride.state_changed', quietNow), true);
  assert.equal(shouldDisplayPushForEvent(prefs, 'offer.received', quietNow), true);
  const muted = coerceNotificationPreferences({ categories: { rewards: { push: false } } });
  assert.equal(shouldDisplayPushForEvent(muted, 'savings.unlocked', quietNow), false);
  assert.equal(shouldDisplayPushForEvent(muted, 'savings.unlocked', new Date('2026-12-23T04:15:00.000Z')), false);
});

test('pilot engagement topic opt-ins default on and gate matching push events', () => {
  const defaults = coerceNotificationPreferences({});
  assert.equal(defaults.commuteReminders, true);
  assert.equal(defaults.offersAndSavings, true);
  assert.equal(defaults.milestoneAlerts, true);
  assert.equal(notificationTopicForEvent('captain.morning_kickoff'), 'commuteReminders');
  assert.equal(notificationTopicForEvent('captain.afternoon_parcels'), 'commuteReminders');
  assert.equal(notificationTopicForEvent('captain.slab_nudge'), 'milestoneAlerts');
  assert.equal(notificationTopicForEvent('captain.milestone_nudge'), 'milestoneAlerts');
  assert.equal(notificationTopicForEvent('captain.free_day_expiry'), 'milestoneAlerts');
  assert.equal(notificationTopicForEvent('commission.slab_changed'), 'milestoneAlerts');
  assert.equal(notificationTopicForEvent('unknown'), null);

  const remote = coerceNotificationPreferences({
    commuteReminders: false,
    topics: { offersAndSavings: false, milestoneAlerts: false },
  });
  assert.equal(remote.commuteReminders, false);
  assert.equal(remote.offersAndSavings, false);
  assert.equal(remote.milestoneAlerts, false);
  const daytime = new Date('2026-12-23T04:15:00.000Z');
  assert.equal(shouldDisplayPushForEvent(remote, 'captain.morning_kickoff', daytime), false);
  assert.equal(shouldDisplayPushForEvent(remote, 'captain.slab_nudge', daytime), false);
  assert.equal(shouldDisplayPushForEvent(remote, 'captain.free_day_expiry', daytime), false);
  assert.equal(shouldDisplayPushForEvent(remote, 'ride.offer', daytime), true);
});
