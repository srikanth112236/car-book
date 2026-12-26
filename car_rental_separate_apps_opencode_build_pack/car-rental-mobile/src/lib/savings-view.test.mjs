import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOMER_CASHBACK_HEADLINE,
  CUSTOMER_DISCOUNT_HEADLINE,
  cashbackExpiryLabel,
  clampSavingsPct,
  daysRemainingLabel,
  discountEntriesFrom,
  discountProgress,
  discountStatusLabel,
  formatSavingsAmount,
  isSavingsPushEvent,
  monthlyProgress,
  monthlySavedTotalPaise,
  savingsLineLabel,
  tierProgressPct,
  tierRequirementLabel,
  tierUnlockCopy,
  walletSummary,
} from './savings-view.ts';

test('money and tier labels use server values only', () => {
  assert.equal(formatSavingsAmount(25_000), '₹250');
  assert.equal(formatSavingsAmount(15_000), '₹150');
  assert.equal(formatSavingsAmount(9_900), '₹99');
  assert.equal(formatSavingsAmount(12_550), '₹125.50');
  assert.equal(formatSavingsAmount(0), '₹0');
  assert.equal(clampSavingsPct(-3), 0);
  assert.equal(clampSavingsPct(140), 100);

  assert.equal(tierRequirementLabel({ code: 'A', title: 'A', minRideFarePaise: 13_000 }), '₹130+ rides');
  assert.equal(tierRequirementLabel({ code: 'BIKE', title: 'Bike', minRideFarePaise: 6_000 }), '₹60+ rides');
  assert.equal(tierRequirementLabel({ code: 'AUTO', title: 'Auto', minRideFarePaise: 8_000 }), '₹80+ rides');
  assert.equal(tierRequirementLabel({ code: 'CAB', title: 'Cab', minRideFarePaise: 20_000 }), '₹200+ rides');
  assert.equal(tierRequirementLabel({ code: 'B', title: 'B', minRideFarePaise: 0 }), 'rides (any fare)');
  assert.equal(tierProgressPct({ code: 'A', title: 'A', minRides: 10, qualifyingRides: 5 }), 50);
  assert.equal(tierProgressPct({ code: 'A', title: 'A', minRides: 10, qualifyingRides: 14 }), 100);

  assert.equal(
    tierUnlockCopy({
      code: 'CASHBACK_PASS_VALUE',
      title: '₹250 with Pass',
      requiresPass: true,
      minRideFarePaise: 13_000,
      minRides: 10,
      rewardValuePaise: 25_000,
      qualifyingRides: 8,
      ridesNeeded: 2,
    }),
    '2 more ₹130+ rides to unlock ₹250 cashback',
  );
  assert.equal(
    tierUnlockCopy({
      code: 'CASHBACK_PASS_VALUE',
      title: '₹250 with Pass',
      requiresPass: true,
      minRideFarePaise: 13_000,
      minRides: 10,
      rewardValuePaise: 25_000,
      qualifyingRides: 10,
      ridesNeeded: 0,
      eligible: true,
    }),
    '₹250 cashback unlocked',
  );
  assert.equal(
    tierUnlockCopy({
      code: 'CASHBACK_NOPASS_ANY',
      title: '₹100 any fare',
      requiresPass: false,
      minRideFarePaise: 0,
      minRides: 10,
      rewardValuePaise: 10_000,
      qualifyingRides: 9,
      ridesNeeded: 1,
    }),
    '1 more rides (any fare) to unlock ₹100 cashback',
  );
  assert.equal(tierUnlockCopy(null), CUSTOMER_CASHBACK_HEADLINE);
});

test('monthly progress and wallet summaries derive from snapshot fields', () => {
  const nextTier = {
    code: 'CASHBACK_PASS_VALUE',
    title: '₹250 with Pass',
    requiresPass: true,
    minRideFarePaise: 13_000,
    minRides: 10,
    rewardValuePaise: 25_000,
    qualifyingRides: 8,
    ridesNeeded: 2,
  };
  const progress = monthlyProgress({
    passActive: true,
    ridesCount: 9,
    passValueRideCount: 8,
    nextTier,
  });
  assert.equal(progress.pct, 80);
  assert.equal(progress.qualifyingRides, 8);
  assert.equal(progress.minRides, 10);
  assert.equal(progress.ridesNeeded, 2);
  assert.equal(progress.headline, '2 more ₹130+ rides to unlock ₹250 cashback');
  assert.equal(progress.subline, '8 / 10 qualifying rides this month');

  const unlocked = monthlyProgress({
    currentTier: {
      code: 'CASHBACK_NOPASS_VALUE',
      title: '₹150 on ₹130+ rides',
      minRides: 10,
      rewardValuePaise: 15_000,
      qualifyingRides: 10,
      eligible: true,
      current: true,
    },
  });
  assert.equal(unlocked.pct, 100);
  assert.equal(unlocked.ridesNeeded, 0);
  assert.match(unlocked.headline, /unlocked/);

  const emptyProgress = monthlyProgress(null);
  assert.equal(emptyProgress.minRides, 10);
  assert.equal(emptyProgress.ridesNeeded, 10);
  assert.equal(emptyProgress.headline, CUSTOMER_CASHBACK_HEADLINE);

  assert.equal(monthlySavedTotalPaise({ usedTotalPaise: 20_000, settledTotalPaise: 10_000 }), 30_000);
  assert.equal(
    monthlySavedTotalPaise({ usedTotalPaise: 20_000, settledTotalPaise: 10_000, savedTotalPaise: 25_000 }),
    25_000,
  );
  assert.equal(
    daysRemainingLabel('2026-12-31T18:30:00.000Z', new Date('2026-12-22T06:00:00.000Z').getTime()),
    'Resets in 10 days',
  );
  assert.equal(
    daysRemainingLabel('2026-12-22T18:30:00.000Z', new Date('2026-12-22T12:00:00.000Z').getTime()),
    'Resets in 1 day',
  );
  assert.equal(daysRemainingLabel('bad', 0), '');

  const nowMs = new Date('2026-12-22T00:00:00.000Z').getTime();
  const wallet = walletSummary(
    {
      status: 'active',
      maxRides: 5,
      totalCashbackPaise: 15_000,
      installmentsPaise: [3_000, 3_000, 3_000, 3_000, 3_000],
      ridesRemaining: 2,
      usedPaise: 6_000,
      settledPaise: 0,
      installmentsUsed: 3,
      nextInstallmentPaise: 3_000,
      expiresAt: '2026-12-31T18:30:00.000Z',
    },
    nowMs,
  );
  assert.equal(wallet.unlockedPaise, 15_000);
  assert.equal(wallet.usedPaise, 6_000);
  assert.equal(wallet.expiringPaise, 9_000);
  assert.equal(wallet.savedPaise, 6_000);
  assert.equal(wallet.expiryLabel, 'Expires in 10 days');
  assert.equal(wallet.remainingLabel, '2 of 5 cashback rides left');
  assert.equal(wallet.nextRideLabel, '₹30 off your next ride');
  assert.equal(wallet.statusLabel, 'Active');

  assert.equal(cashbackExpiryLabel('2026-12-22T06:00:00.000Z', nowMs), 'Expires in 6h');
  assert.equal(cashbackExpiryLabel('2026-12-21T00:00:00.000Z', nowMs), 'Expired');
  assert.equal(cashbackExpiryLabel(undefined, nowMs), '');

  const empty = walletSummary(null, nowMs);
  assert.equal(empty.statusLabel, 'Not unlocked yet');
  assert.equal(empty.remainingLabel, '0 of 5 cashback rides left');
  assert.equal(empty.expiringPaise, 0);
  assert.equal(empty.expiryLabel, '');
});

test('savings lines and push event classification', () => {
  assert.equal(savingsLineLabel({ code: 'MONTHLY_CASHBACK' }), 'Monthly cashback');
  assert.equal(
    savingsLineLabel({ code: 'MONTHLY_CASHBACK', label: 'Monthly cashback installment (2026-12)' }),
    'Monthly cashback installment (2026-12)',
  );
  assert.equal(savingsLineLabel({ code: 'PASS_FEE_WAIVER' }), 'Pass platform fee waiver');
  assert.equal(savingsLineLabel({ code: 'SURGE_CAP' }), 'Surge Cap');

  assert.equal(isSavingsPushEvent({ event: 'savings.unlocked' }), true);
  assert.equal(isSavingsPushEvent({ event: 'savings.progress' }), true);
  assert.equal(isSavingsPushEvent({ event: 'savings.cashback_applied' }), true);
  assert.equal(isSavingsPushEvent({ event: 'savings.discount_applied' }), true);
  assert.equal(savingsLineLabel({ code: 'RIDE_DISCOUNT' }), 'Ride discount');
  assert.equal(isSavingsPushEvent({ type: 'reward.unlocked' }), true);
  assert.equal(isSavingsPushEvent({ event: 'ride.state_changed' }), false);
  assert.equal(isSavingsPushEvent({ event: 'safety.sos_update' }), false);
  assert.equal(isSavingsPushEvent({}), false);
});

test('v3 instant discount progress, labels and entries use server snapshot fields', () => {
  const view = discountProgress({
    passActive: false,
    completedRides: 4,
    nextRideOrdinal: 5,
    nextRideEligible: true,
    nextEligibleRideOrdinal: 5,
    nextRideRuleLabel: '5% off on rides 1, 3, 5',
    monthlyCapPaise: 19_900,
    monthlyUsedPaise: 4_500,
    monthlyReservedPaise: 1_000,
    monthlyRemainingPaise: 14_400,
  });
  assert.equal(view.pct, 23);
  assert.equal(view.appliedThisMonthPaise, 4_500);
  assert.equal(view.monthlyCapPaise, 19_900);
  assert.equal(view.monthlyRemainingPaise, 14_400);
  assert.equal(view.monthlyReservedPaise, 1_000);
  assert.equal(view.completedRides, 4);
  assert.equal(view.nextRideOrdinal, 5);
  assert.equal(view.nextRideEligible, true);
  assert.equal(view.nextEligibleRideOrdinal, 5);
  assert.equal(view.headline, '₹45 saved with instant discounts this month');
  assert.equal(view.nextRideLabel, 'Ride #5 gets 5% off on rides 1, 3, 5');
  assert.equal(
    CUSTOMER_DISCOUNT_HEADLINE,
    'No Pass: 5% off rides 1, 3, 5 (₹149/mo cap) · With Pass: 10% off every ride (₹349/mo cap)',
  );

  const empty = discountProgress(null);
  assert.equal(empty.pct, 0);
  assert.equal(empty.appliedThisMonthPaise, 0);
  assert.equal(empty.nextRideOrdinal, 1);
  assert.equal(empty.nextRideEligible, false);
  assert.equal(empty.nextEligibleRideOrdinal, null);

  assert.equal(discountStatusLabel('applied'), 'Applied');
  assert.equal(discountStatusLabel('reserved'), 'Reserved');
  assert.equal(discountStatusLabel('reversed'), 'Reversed');

  const entries = discountEntriesFrom(
    [{ discountId: 'd1', rideId: 'r1', status: 'applied', passActive: false, rideOrdinal: 1, farePaise: 10_000, rateBps: 500, appliedPaise: 500, ruleLabel: '5%', monthKey: '2026-12', appliedAt: '2026-12-10T00:00:00.000Z' }],
    [
      { discountId: 'd1', rideId: 'r1', status: 'applied', passActive: false, rideOrdinal: 1, farePaise: 10_000, rateBps: 500, appliedPaise: 500, ruleLabel: '5%', monthKey: '2026-12', appliedAt: '2026-12-10T00:00:00.000Z' },
      { discountId: 'd2', rideId: 'r2', status: 'applied', passActive: false, rideOrdinal: 3, farePaise: 20_000, rateBps: 500, appliedPaise: 1_000, ruleLabel: '5%', monthKey: '2026-12', appliedAt: '2026-12-12T00:00:00.000Z' },
    ],
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].discountId, 'd1');
});
