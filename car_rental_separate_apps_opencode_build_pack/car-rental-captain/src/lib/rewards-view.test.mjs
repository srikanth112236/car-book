import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRewardPct,
  commissionNextTripLabel,
  commissionSlabProgress,
  formatCommissionRate,
  formatOfferCommissionPreview,
  formatResetCountdown,
  formatResetCountdownUntil,
  formatRewardAmount,
  formatRewardRupees,
  formatRuleProgressLabel,
  freeDayExpiryLabel,
  grantStatusLabel,
  partitionRulesByCategory,
  resolveCaptainNotificationRoute,
  rewardCategoryForPeriod,
  ruleGateStatus,
  slabRangeLabel,
  summarizeFreeDayWallet,
} from './rewards-view.ts';

const SLABS = [
  { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, current: false },
  { slab: 2, fromRide: 11, toRide: 15, rateBps: 1200, ratePercent: 12, current: true },
  { slab: 3, fromRide: 16, toRide: null, rateBps: 1000, ratePercent: 10, current: false },
];

test('rate, rupee and reward labels format server values only', () => {
  assert.equal(formatCommissionRate(1500), '15%');
  assert.equal(formatCommissionRate(1250), '12.5%');
  assert.equal(formatCommissionRate(0), '0%');
  assert.equal(formatCommissionRate(undefined), '0%');
  assert.equal(formatRewardRupees(20_000), '₹200');
  assert.equal(formatRewardRupees(150_000), '₹1,500');
  assert.equal(formatRewardAmount({ rewardType: 'bonus_paise', rewardValuePaise: 10_000 }), '₹100');
  assert.equal(
    formatRewardAmount({ rewardType: 'commission_free_day', rewardDays: 1 }),
    '1 free-day credit',
  );
  assert.equal(
    formatRewardAmount({ rewardType: 'commission_free_day', rewardDays: 14 }),
    '14 free-day credits',
  );
  assert.equal(clampRewardPct(-4), 0);
  assert.equal(clampRewardPct(140), 100);
  assert.equal(slabRangeLabel(SLABS[0]), '1–10');
  assert.equal(slabRangeLabel(SLABS[2]), '16+');
});

test('rule progress labels and period grouping map to tabs', () => {
  assert.equal(
    formatRuleProgressLabel({
      ruleId: 'r1',
      code: 'WEEKLY_100_TRIPS',
      title: '100 trips in a week',
      metric: 'completed_trips',
      periodType: 'week',
      current: 72,
      target: 100,
      progressPct: 72,
      achieved: false,
      rewardType: 'bonus_paise',
    }),
    '72 / 100 trips',
  );
  assert.equal(
    formatRuleProgressLabel({
      ruleId: 'r2',
      code: 'WEEKLY_RATING_4_8',
      title: '4.8 with 30 rated trips',
      metric: 'rating_avg',
      periodType: 'week',
      current: 4.86,
      target: 4.8,
      minSample: 30,
      sampleMet: false,
      progressPct: 70,
      achieved: false,
      rewardType: 'bonus_paise',
    }),
    '4.86★ · needs 30 rated trips',
  );
  assert.equal(
    formatRuleProgressLabel({
      ruleId: 'r3',
      code: 'MONTHLY_ACTIVE_25',
      title: '25 active days',
      metric: 'active_days',
      periodType: 'month',
      current: 18,
      target: 25,
      progressPct: 72,
      achieved: false,
      rewardType: 'bonus_paise',
    }),
    '18 / 25 active days',
  );

  assert.equal(rewardCategoryForPeriod('day'), 'daily');
  assert.equal(rewardCategoryForPeriod('week'), 'weekly');
  assert.equal(rewardCategoryForPeriod('month'), 'monthly');
  assert.equal(rewardCategoryForPeriod('quarter'), 'long_term');
  assert.equal(rewardCategoryForPeriod('half_year'), 'long_term');
  assert.equal(rewardCategoryForPeriod('year'), 'long_term');

  const groups = partitionRulesByCategory([
    { ruleId: 'a', code: 'A', title: 'A', metric: 'completed_trips', periodType: 'week', current: 0, target: 1, progressPct: 0, achieved: false, rewardType: 'bonus_paise' },
    { ruleId: 'b', code: 'B', title: 'B', metric: 'completed_trips', periodType: 'month', current: 0, target: 1, progressPct: 0, achieved: false, rewardType: 'bonus_paise' },
    { ruleId: 'c', code: 'C', title: 'C', metric: 'completed_trips', periodType: 'year', current: 0, target: 1, progressPct: 0, achieved: false, rewardType: 'commission_free_day' },
  ]);
  assert.deepEqual(groups.weekly.map((r) => r.ruleId), ['a']);
  assert.deepEqual(groups.monthly.map((r) => r.ruleId), ['b']);
  assert.deepEqual(groups.longTerm.map((r) => r.ruleId), ['c']);
});

test('reset countdown formatting is compact and honest', () => {
  assert.equal(formatResetCountdown(0), 'Resets now');
  assert.equal(formatResetCountdown(45), 'Resets in <1m');
  assert.equal(formatResetCountdown(12 * 60), 'Resets in 12m');
  assert.equal(formatResetCountdown(2 * 3600 + 5 * 60), 'Resets in 2h 5m');
  assert.equal(formatResetCountdown(3 * 86400 + 4 * 3600), 'Resets in 3d 4h');
  assert.equal(
    formatResetCountdownUntil('2026-12-22T18:30:00.000Z', new Date('2026-12-22T10:00:00.000Z').getTime()),
    'Resets in 8h 30m',
  );
  assert.equal(formatResetCountdownUntil('bad', 0), '');
});

test('commission slab progress and next-trip labels use server slabs', () => {
  const at11 = commissionSlabProgress({
    todayCount: 10,
    nextTripNumber: 11,
    rateBps: 1200,
    slabNumber: 2,
    slabs: SLABS,
    ridesToNextSlab: 5,
    freeDayActive: false,
  });
  assert.equal(at11.pct, 0);
  assert.equal(at11.nextSlabRateBps, 1000);
  assert.equal(at11.nextSlabHint, '5 more trips to 10% slab');

  const at15 = commissionSlabProgress({
    todayCount: 14,
    nextTripNumber: 15,
    rateBps: 1200,
    slabNumber: 2,
    slabs: SLABS,
    ridesToNextSlab: 1,
    freeDayActive: false,
  });
  assert.equal(at15.pct, 80);
  assert.equal(at15.nextSlabHint, '1 more trip to 10% slab');

  const lowest = commissionSlabProgress({
    todayCount: 16,
    nextTripNumber: 17,
    rateBps: 1000,
    slabNumber: 3,
    slabs: [SLABS[0], { ...SLABS[1], current: false }, { ...SLABS[2], current: true }],
    freeDayActive: false,
  });
  assert.equal(lowest.pct, 100);
  assert.equal(lowest.nextSlabHint, 'Lowest marginal slab active today');

  const freeDay = commissionSlabProgress({
    todayCount: 4,
    nextTripNumber: 5,
    rateBps: 0,
    baseRateBps: 1500,
    slabNumber: 1,
    slabs: [{ ...SLABS[0], current: true }, { ...SLABS[1], current: false }, SLABS[2]],
    freeDayActive: true,
  });
  assert.equal(freeDay.pct, 40);
  assert.equal(freeDay.nextSlabHint, 'Free day active — 0% commission today');

  assert.equal(
    commissionNextTripLabel({ nextTripNumber: 11, rateBps: 1200, freeDayActive: false }),
    'Trip #11 → 12% commission',
  );
  assert.equal(
    commissionNextTripLabel({ nextTripNumber: 11, rateBps: 0, freeDayActive: true }),
    'Free day active → 0% commission',
  );
});

test('offer commission preview uses server slabPreview and handles free day', () => {
  assert.equal(formatOfferCommissionPreview(null), null);
  assert.equal(formatOfferCommissionPreview({}), null);

  assert.deepEqual(
    formatOfferCommissionPreview({
      rideNumberToday: 11,
      rateBps: 1200,
      commissionPaise: 1200,
      freeDayActive: false,
      slabLabel: 'slab_2_11-15',
    }),
    {
      label: 'Trip #11 → 12% commission',
      commissionPaise: 1200,
      freeDayActive: false,
      savedPaise: 0,
    },
  );
  assert.deepEqual(
    formatOfferCommissionPreview({
      rideNumberToday: 12,
      rateBps: 0,
      commissionPaise: 1200,
      baseRateBps: 1200,
      freeDayActive: true,
      overrideReason: 'commission_free_day',
      slabLabel: 'free_day_0bps',
    }),
    {
      label: 'Free day active → 0% commission',
      commissionPaise: 0,
      freeDayActive: true,
      savedPaise: 1200,
    },
  );
});

test('free-day wallet summary and inbox deep links', () => {
  const nowMs = new Date('2026-12-22T00:00:00.000Z').getTime();
  const summary = summarizeFreeDayWallet(
    {
      availableCount: 2,
      availableCredits: [
        { creditId: 'c1', status: 'available', expiresAt: '2027-03-20T00:00:00.000Z' },
        { creditId: 'c2', status: 'available', expiresAt: '2026-12-30T00:00:00.000Z' },
      ],
      activeToday: { activationId: 'a1', istDate: '2026-12-22', status: 'active', commissionSavedPaise: 4500 },
      activations: [
        { activationId: 'a0', istDate: '2026-12-14', status: 'closed', commissionSavedPaise: 31_200 },
      ],
      history: [
        { creditId: 'c0', status: 'used', usedIstDate: '2026-12-14', commissionSavedPaise: 30_000 },
      ],
      totalCommissionSavedPaise: 35_700,
    },
    nowMs,
  );
  assert.equal(summary.availableCount, 2);
  assert.equal(summary.activeToday, true);
  assert.equal(summary.savedTodayPaise, 4500);
  assert.equal(summary.totalSavedPaise, 35_700);
  assert.equal(summary.nextExpiresAt, '2026-12-30T00:00:00.000Z');
  assert.equal(summary.expiringSoonCount, 1);
  assert.deepEqual(summary.usedDays, [
    { key: '2026-12-14', istDate: '2026-12-14', savedPaise: 31_200 },
  ]);

  assert.equal(freeDayExpiryLabel('2027-03-20T00:00:00.000Z', nowMs), 'Expires in 88 days');
  assert.equal(freeDayExpiryLabel('2026-12-23T00:00:00.000Z', nowMs), 'Expires in 1 day');
  assert.equal(freeDayExpiryLabel('2026-12-22T06:00:00.000Z', nowMs), 'Expires in 6h');
  assert.equal(freeDayExpiryLabel('2026-12-21T00:00:00.000Z', nowMs), 'Expired');
  assert.equal(freeDayExpiryLabel(undefined, nowMs), 'No expiry');

  assert.equal(resolveCaptainNotificationRoute({ type: 'milestone.unlocked' }), '/rewards');
  assert.equal(resolveCaptainNotificationRoute({ type: 'milestone.progress' }), '/rewards');
  assert.equal(resolveCaptainNotificationRoute({ type: 'commission.slab_changed' }), '/rewards');
  assert.equal(resolveCaptainNotificationRoute({ type: 'commission.free_day_activated' }), '/rewards/free-day');
  assert.equal(resolveCaptainNotificationRoute({ type: 'free_day.expiry_reminder' }), '/rewards/free-day');
  assert.equal(resolveCaptainNotificationRoute({ type: 'payout.credited' }), '/(tabs)/earnings');
  assert.equal(resolveCaptainNotificationRoute({ type: 'job.offer' }), null);
  assert.equal(grantStatusLabel('credited'), 'Credited');
  assert.equal(grantStatusLabel('issued'), 'Issued');
  assert.equal(grantStatusLabel('revoked'), 'Revoked');
});

test('anti-gaming gate status labels acceptance and cancel eligibility', () => {
  assert.equal(ruleGateStatus({ ruleId: 'r', code: 'R', title: 'R', metric: 'completed_trips', periodType: 'week', current: 0, target: 100, progressPct: 0, achieved: false, rewardType: 'bonus_paise' }), null);
  const failed = ruleGateStatus({
    ruleId: 'r1',
    code: 'WEEKLY_100_TRIPS',
    title: '100 trips in a week',
    metric: 'completed_trips',
    periodType: 'week',
    current: 100,
    target: 100,
    progressPct: 99,
    achieved: false,
    rewardType: 'bonus_paise',
    minAcceptanceRateBps: 7000,
    maxCancelRateBps: 1000,
    acceptanceRateBps: 6500,
    cancelRateBps: 200,
    gateMet: false,
    gateFailureReason: 'acceptance_rate_below_min',
  });
  assert.deepEqual(failed, {
    met: false,
    acceptanceLabel: 'Acceptance 65% (min 70%)',
    cancelLabel: 'Cancels 2% (max 10%)',
    failureLabel: 'Acceptance below minimum',
  });
  const met = ruleGateStatus({
    ruleId: 'r2',
    code: 'WEEKLY_STREAK_5',
    title: '5+ active days with 12+ trips',
    metric: 'streak_days',
    periodType: 'week',
    current: 5,
    target: 5,
    progressPct: 100,
    achieved: true,
    rewardType: 'bonus_paise',
    minAcceptanceRateBps: 7000,
    maxCancelRateBps: 1000,
    acceptanceRateBps: 8000,
    cancelRateBps: 1000,
    gateMet: true,
  });
  assert.equal(met?.met, true);
  assert.equal(met?.failureLabel, undefined);
});

test('tuned vehicle-specific slabs drive ranges and next-slab hints', () => {
  const bike = [
    { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, current: false },
    { slab: 2, fromRide: 11, toRide: 16, rateBps: 1200, ratePercent: 12, current: true },
    { slab: 3, fromRide: 17, toRide: null, rateBps: 1000, ratePercent: 10, current: false },
  ];
  const auto = [
    { slab: 1, fromRide: 1, toRide: 7, rateBps: 1500, ratePercent: 15, current: true },
    { slab: 2, fromRide: 8, toRide: 11, rateBps: 1200, ratePercent: 12, current: false },
    { slab: 3, fromRide: 12, toRide: null, rateBps: 1000, ratePercent: 10, current: false },
  ];
  const cab = [
    { slab: 1, fromRide: 1, toRide: 4, rateBps: 1500, ratePercent: 15, current: true },
    { slab: 2, fromRide: 5, toRide: 8, rateBps: 1200, ratePercent: 12, current: false },
    { slab: 3, fromRide: 9, toRide: null, rateBps: 1000, ratePercent: 10, current: false },
  ];
  assert.equal(slabRangeLabel(bike[1]), '11–16');
  assert.equal(slabRangeLabel(bike[2]), '17+');
  assert.equal(slabRangeLabel(auto[1]), '8–11');
  assert.equal(slabRangeLabel(cab[1]), '5–8');

  const autoProgress = commissionSlabProgress({
    todayCount: 7,
    slabNumber: 1,
    rateBps: 1500,
    nextSlabFromRide: 8,
    ridesToNextSlab: 1,
    slabs: auto,
  });
  assert.equal(autoProgress.currentSlab?.fromRide, 1);
  assert.equal(autoProgress.nextSlab?.fromRide, 8);
  assert.equal(autoProgress.nextSlabHint, '1 more trip to 12% slab');
  assert.equal(autoProgress.pct, 86);

  const cabProgress = commissionSlabProgress({
    todayCount: 8,
    slabNumber: 2,
    rateBps: 1200,
    ridesToNextSlab: 1,
    slabs: cab.map((tier) => ({ ...tier, current: tier.slab === 2 })),
  });
  assert.equal(cabProgress.nextSlabHint, '1 more trip to 10% slab');
});
