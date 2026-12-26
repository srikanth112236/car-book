import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REWARD_POLL_INTERVAL_MS,
  formatRewardsAsOf,
  isRewardRealtimeEvent,
  isStaleRewardSnapshot,
  resolveRewardsSocketOrigin,
  rewardQueryKeysForAudience,
  rewardQueryKeysForEvent,
} from './rewardsSync.ts';

test('rewards realtime events and query-key invalidation maps', () => {
  assert.equal(isRewardRealtimeEvent('milestone.unlocked'), true);
  assert.equal(isRewardRealtimeEvent('commission.slab_changed'), true);
  assert.equal(isRewardRealtimeEvent('savings.cashback_applied'), true);
  assert.equal(isRewardRealtimeEvent('savings.discount_applied'), true);
  assert.equal(isRewardRealtimeEvent('inbox.updated'), true);
  assert.equal(isRewardRealtimeEvent('ride.state_changed'), false);

  const captainKeys = rewardQueryKeysForEvent('milestone.progress').map((key) => key.join(':'));
  assert.deepEqual(captainKeys, rewardQueryKeysForAudience('captain').map((key) => key.join(':')));
  assert.ok(captainKeys.includes('captain-rewards'));
  assert.ok(captainKeys.includes('captain-commission'));

  const customerKeys = rewardQueryKeysForEvent('savings.unlocked').map((key) => key.join(':'));
  assert.deepEqual(customerKeys, rewardQueryKeysForAudience('customer').map((key) => key.join(':')));
  assert.ok(customerKeys.includes('customer-rewards'));
  assert.ok(customerKeys.includes('customer-rewards:discounts'));
  assert.ok(customerKeys.includes('portal-rewards:discounts'));

  const customerDiscount = rewardQueryKeysForEvent('savings.discount_applied', 'customer').map((key) =>
    key.join(':'),
  );
  assert.ok(customerDiscount.includes('customer-rewards:discounts'));

  const captainRide = rewardQueryKeysForEvent('ride.state_changed', 'captain').map((key) =>
    key.join(':'),
  );
  assert.ok(captainRide.includes('captain-active-ride'));
  assert.ok(captainRide.includes('captain-finance-summary'));
  const captainInbox = rewardQueryKeysForEvent('inbox.updated', 'captain').map((key) =>
    key.join(':'),
  );
  assert.ok(captainInbox.includes('captain-inbox'));
  assert.ok(captainInbox.includes('captain-inbox-unread'));

  const customerRide = rewardQueryKeysForEvent('ride.payment_pending', 'customer').map((key) =>
    key.join(':'),
  );
  assert.ok(customerRide.includes('ride-snapshot'));
  assert.ok(customerRide.includes('ride-payment'));
  assert.ok(customerRide.includes('portal-rewards:discounts'));

  const offerKeys = rewardQueryKeysForEvent('offer.received', 'captain').map((key) => key.join(':'));
  assert.ok(offerKeys.includes('captain-offers'));
  const payoutKeys = rewardQueryKeysForEvent('payout.paid', 'captain').map((key) => key.join(':'));
  assert.ok(payoutKeys.includes('captain-payouts'));
  assert.ok(payoutKeys.includes('captain-statement'));
  assert.ok(payoutKeys.includes('captain-finance-summary'));
  assert.deepEqual(rewardQueryKeysForEvent('payout.paid', 'customer'), []);
  const jobKeys = rewardQueryKeysForEvent('job.state_changed', 'captain').map((key) => key.join(':'));
  assert.ok(jobKeys.includes('captain-active-delivery'));
  assert.deepEqual(rewardQueryKeysForEvent('unknown.event'), []);
  assert.equal(REWARD_POLL_INTERVAL_MS, 60_000);
});

test('socket origin, stale snapshot guard and IST asOf label', () => {
  assert.equal(resolveRewardsSocketOrigin('http://localhost:4100/api/v1'), 'http://localhost:4100');
  assert.equal(resolveRewardsSocketOrigin('https://api.example.com/api/v1/'), 'https://api.example.com');

  assert.equal(isStaleRewardSnapshot('2026-12-22T06:00:00.000Z', null), false);
  assert.equal(
    isStaleRewardSnapshot('2026-12-22T06:00:00.000Z', '2026-12-22T06:00:05.000Z'),
    true,
  );
  assert.equal(
    isStaleRewardSnapshot('2026-12-22T06:00:10.000Z', '2026-12-22T06:00:05.000Z'),
    false,
  );
  assert.equal(isStaleRewardSnapshot('not-a-date', '2026-12-22T06:00:05.000Z'), true);

  assert.match(formatRewardsAsOf('2026-12-22T06:00:00.000Z'), /^As of \d{2}:\d{2}:\d{2} IST$/);
  assert.equal(formatRewardsAsOf('bad'), 'As of —');
});
