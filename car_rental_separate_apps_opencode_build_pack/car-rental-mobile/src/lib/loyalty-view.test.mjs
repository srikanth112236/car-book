import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatLoyaltyTimeLeft,
  loyaltyBadgeSubtitle,
  loyaltyPerkTexts,
  loyaltyProgressHeadline,
  loyaltyProgressMeta,
  loyaltyStreakRows,
  loyaltyTierLabel,
} from './loyalty-view.ts';

const SNAPSHOT = {
  audience: 'customer',
  companyId: 'comp_a',
  subjectId: 'cust_1',
  asOf: '2026-12-23T07:00:00.000Z',
  timezone: 'Asia/Kolkata',
  tier: { code: 'gold', name: 'Gold', rank: 3, minCompletedTrips: 30 },
  tierProgress: {
    completedTrips: 32,
    currentTierMinTrips: 30,
    nextTierCode: 'platinum',
    nextTierName: 'Platinum',
    nextTierMinTrips: 60,
    tripsToNextTier: 28,
    progressPct: 6,
  },
  perks: [
    { code: 'priority_support', label: 'Priority support', description: 'Faster support' },
    { code: 'pass_discount', label: '10% off Kwiqdo Pass', description: 'Pass discount', value: 1000, valueLabel: '10% off' },
  ],
  streaks: {
    weekly: {
      current: 3,
      best: 5,
      weekKey: '2026-12-21',
      currentWeekQualified: false,
      resetsAt: '2026-12-27T18:30:00.000Z',
    },
    monthly: {
      current: 2,
      best: 2,
      monthKey: '2026-12',
      currentMonthQualified: true,
      resetsAt: '2026-12-31T18:30:00.000Z',
    },
  },
  badges: [{ code: 'loyalty_customer_gold', title: 'Gold Loyalty Badge', kind: 'tier', grantedAt: '2026-12-23T07:00:00.000Z' }],
  grants: [],
  disclosure: 'IST based.',
};

test('loyalty tier labels, progress and perks', () => {
  assert.equal(loyaltyTierLabel(SNAPSHOT.tier), 'Gold tier');
  assert.equal(loyaltyTierLabel(null), 'Loyalty tier');
  assert.equal(loyaltyProgressHeadline(SNAPSHOT.tierProgress), '28 more completed trips to Platinum');
  assert.equal(loyaltyProgressMeta(SNAPSHOT.tierProgress), '32 / 60 for Platinum');
  assert.equal(
    loyaltyProgressHeadline({ ...SNAPSHOT.tierProgress, nextTierCode: undefined, tripsToNextTier: 0 }),
    'Top loyalty tier unlocked',
  );
  assert.deepEqual(loyaltyPerkTexts(SNAPSHOT), ['Priority support', '10% off']);
  assert.equal(loyaltyBadgeSubtitle({ kind: 'tier' }), 'Tier badge');
  assert.equal(loyaltyBadgeSubtitle({ kind: 'week_streak' }), 'Weekly streak badge');
});

test('loyalty streak rows preserve server current-period grace and countdown', () => {
  const rows = loyaltyStreakRows(SNAPSHOT);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    key: 'weekly',
    label: 'Weekly ride streak',
    currentLabel: '3-week streak',
    bestLabel: 'Best 5 weeks',
    graceNote: 'Complete a ride this week to keep your streak',
    resetsAt: '2026-12-27T18:30:00.000Z',
  });
  assert.equal(rows[1].graceNote, undefined);
  assert.equal(
    formatLoyaltyTimeLeft('2026-12-27T18:30:00.000Z', new Date('2026-12-23T07:00:00.000Z').getTime()),
    'Resets in 4d 11h',
  );
  const daily = loyaltyStreakRows({
    ...SNAPSHOT,
    audience: 'captain',
    streaks: {
      daily: {
        current: 0,
        best: 2,
        dayKey: '2026-12-23',
        currentDayQualified: false,
        minTripsPerDay: 12,
        resetsAt: '2026-12-23T18:30:00.000Z',
      },
    },
  });
  assert.equal(daily[0].graceNote, 'Complete 12 trips in a day to start a streak');
});
