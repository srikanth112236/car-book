import { CommissionSlabService } from './commission-slab.service';
import { FreeDayCreditService } from './free-day-credit.service';
import { MilestoneEngineService } from './milestone-engine.service';
import { RiderRewardsSnapshotService } from './rider-rewards-snapshot.service';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;

function buildHarness() {
  const slabConfigs = new RewardFakeModel();
  const programs = new RewardFakeModel();
  const rules = new RewardFakeModel();
  const activations = new RewardFakeModel();
  const credits = new RewardFakeModel([], {
    uniqueIndexes: [{ name: 'ux_free_day_credits_credit_id', fields: ['creditId'] }],
  });
  const progress = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_milestone_progress_key',
        fields: ['companyId', 'audience', 'subjectId', 'periodType', 'periodKey', 'ruleId'],
      },
    ],
  });
  const grants = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_reward_grants_period',
        fields: ['companyId', 'audience', 'subjectId', 'ruleId', 'periodKey'],
      },
    ],
  });
  const rideFinancials = new RewardFakeModel();
  const rides = new RewardFakeModel();
  const deliveryJobs = new RewardFakeModel();
  const mobilityLedger = { postEntry: jest.fn(), listEntries: jest.fn(async () => []) };
  const riderLedger = {
    recordIncentive: jest.fn(async (input: any) => ({
      entry: { entryId: `rle_${input.referenceId}`, ...input },
      duplicate: false,
      created: true,
    })),
    appendEntry: jest.fn(async (input: any) => ({
      entry: { entryId: `rle_${input.referenceId}`, ...input },
      duplicate: false,
      created: true,
    })),
    getEntriesRaw: jest.fn(async () => []),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const commission = new CommissionSlabService(
    slabConfigs as any,
    programs as any,
    activations as any,
    credits as any,
    rides as any,
    deliveryJobs as any,
  );
  const freeDays = new FreeDayCreditService(
    credits as any,
    activations as any,
    rideFinancials as any,
    deliveryJobs as any,
    mobilityLedger as any,
    riderLedger as any,
    audit as any,
  );
  const engine = new MilestoneEngineService(
    programs as any,
    rules as any,
    progress as any,
    grants as any,
    credits as any,
    rides as any,
    deliveryJobs as any,
    freeDays,
    riderLedger as any,
    audit as any,
  );
  const snapshot = new RiderRewardsSnapshotService(
    grants as any,
    commission,
    freeDays,
    engine,
  );
  return { snapshot, programs, rules, credits, grants, rides, deliveryJobs };
}

async function seedRides(
  h: ReturnType<typeof buildHarness>,
  count: number,
  completedAt: Date,
) {
  for (let i = 0; i < count; i += 1) {
    await h.rides.create({
      rideId: `ride_${i}`,
      companyId: 'comp_a',
      status: 'completed',
      completedAt,
      assignment: { riderId: 'rider_1' },
      fareSnapshot: { totalChargePaise: 20_000 },
    });
  }
}

describe('RiderRewardsSnapshotService (Phase 3 APIs)', () => {
  it('builds a captain rewards snapshot from canonical counters, slabs, wallet and grants', async () => {
    const h = buildHarness();
    await h.programs.create({
      programId: 'rprog_1',
      companyId: 'comp_a',
      code: 'WHEELHOUSE_REWARDS_V1',
      name: 'Kwiqdo Rewards',
      audience: 'both',
      status: 'active',
      active: true,
      version: 2,
      monthlyBudgetCapPaise: 50_000_000,
      parcelMinValuePaise: 10_000,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await h.rules.create({
      ruleId: 'rprog_1_weekly_100',
      companyId: 'comp_a',
      programId: 'rprog_1',
      code: 'WEEKLY_100_TRIPS',
      title: '100 trips in a week',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'week',
      threshold: 100,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      active: true,
      version: 3,
      displayOrder: 1,
    });
    await h.rules.create({
      ruleId: 'rprog_1_monthly_400',
      companyId: 'comp_a',
      programId: 'rprog_1',
      code: 'MONTHLY_400_TRIPS',
      title: '400 trips in a month',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'month',
      threshold: 400,
      rewardType: 'commission_free_day',
      rewardDays: 1,
      active: true,
      version: 3,
      displayOrder: 4,
    });
    // 12 trips today (also inside the week and month).
    await seedRides(h, 12, NOW);
    await h.credits.create({
      creditId: 'fdc_available_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 3600_000),
      version: 0,
    });
    await h.grants.create({
      grantId: 'rg_weekly_credited',
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      ruleId: 'rprog_1_weekly_100',
      ruleCode: 'WEEKLY_100_TRIPS',
      programId: 'rprog_1',
      periodType: 'week',
      periodKey: '2026-W52',
      monthKey: '2026-12',
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      status: 'credited',
      version: 2,
      createdAt: new Date(NOW.getTime() - 1000),
    });

    const snapshot = await h.snapshot.getSnapshot(RIDER, NOW);
    expect(snapshot).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      asOf: NOW.toISOString(),
      timezone: 'Asia/Kolkata',
      programId: 'rprog_1',
      programCode: 'WHEELHOUSE_REWARDS_V1',
      programVersion: 2,
      ruleVersion: 3,
      bonusEarnedPaise: 20_000,
      commissionSavedPaise: 0,
      totalEarnedPaise: 20_000,
      freeDayActive: false,
      nextResetAt: '2026-12-22T18:30:00.000Z',
    });
    expect(snapshot.commission).toMatchObject({
      todayCount: 12,
      nextTripNumber: 13,
      rateBps: 1200,
      slabNumber: 2,
      freeDayCreditsAvailable: 1,
    });
    expect(snapshot.rules).toHaveLength(2);
    const weekly = snapshot.rules.find((rule) => rule.code === 'WEEKLY_100_TRIPS')!;
    expect(weekly).toMatchObject({
      periodType: 'week',
      periodKey: '2026-W52',
      current: 12,
      target: 100,
      progressPct: 12,
      achieved: false,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      estimatedPayoutPaise: 0,
      grantId: 'rg_weekly_credited',
      grantStatus: 'credited',
    });
    const monthly = snapshot.rules.find((rule) => rule.code === 'MONTHLY_400_TRIPS')!;
    expect(monthly).toMatchObject({
      periodType: 'month',
      periodKey: '2026-12',
      current: 12,
      target: 400,
      rewardType: 'commission_free_day',
      rewardDays: 1,
    });
    expect(monthly.grantId).toBeUndefined();
    expect(snapshot.nextTargets.map((rule) => rule.code)).toEqual([
      'WEEKLY_100_TRIPS',
      'MONTHLY_400_TRIPS',
    ]);
    expect(snapshot.freeDays).toMatchObject({
      availableCount: 1,
      totalCommissionSavedPaise: 0,
    });
    expect(snapshot.freeDays.availableCredits[0].creditId).toBe('fdc_available_1');
    expect(snapshot.recentGrants).toHaveLength(1);
    expect(snapshot.recentGrants[0].grantId).toBe('rg_weekly_credited');
  });

  it('falls back to locked default rules when no active program exists', async () => {
    const h = buildHarness();
    await seedRides(h, 3, NOW);
    const snapshot = await h.snapshot.getSnapshot(RIDER, NOW);
    expect(snapshot.programId).toBeUndefined();
    expect(snapshot.programVersion).toBe(1);
    expect(snapshot.rules.length).toBe(9);
    expect(snapshot.rules.map((rule) => rule.code)).toContain('WEEKLY_100_TRIPS');
    expect(snapshot.commission.todayCount).toBe(3);
  });

  it('paginates captain grant history newest first', async () => {
    const h = buildHarness();
    const rows = [
      { grantId: 'rg_1', ruleId: 'rule_1', periodKey: '2026-W51', createdAt: new Date(NOW.getTime() - 3000) },
      { grantId: 'rg_2', ruleId: 'rule_2', periodKey: '2026-W52', createdAt: new Date(NOW.getTime() - 2000) },
      { grantId: 'rg_3', ruleId: 'rule_3', periodKey: '2026-W52', createdAt: new Date(NOW.getTime() - 1000) },
    ];
    for (const row of rows) {
      await h.grants.create({
        companyId: 'comp_a',
        audience: 'captain',
        subjectId: 'rider_1',
        ruleCode: row.ruleId.toUpperCase(),
        periodType: 'week',
        monthKey: '2026-12',
        rewardType: 'bonus_paise',
        rewardValuePaise: 10_000,
        status: 'credited',
        version: 1,
        ...row,
      });
    }
    // Another rider's grant must not leak into this rider's history.
    await h.grants.create({
      grantId: 'rg_other',
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_2',
      ruleId: 'rule_other',
      ruleCode: 'OTHER',
      periodType: 'week',
      periodKey: '2026-W52',
      monthKey: '2026-12',
      rewardType: 'bonus_paise',
      rewardValuePaise: 10_000,
      status: 'credited',
      version: 1,
      createdAt: NOW,
    });

    const page1 = await h.snapshot.getHistory(RIDER, { page: 1, limit: 2 });
    expect(page1.total).toBe(3);
    expect(page1.page).toBe(1);
    expect(page1.limit).toBe(2);
    expect(page1.items.map((item) => item.grantId)).toEqual(['rg_3', 'rg_2']);

    const page2 = await h.snapshot.getHistory(RIDER, { page: 2, limit: 2 });
    expect(page2.items.map((item) => item.grantId)).toEqual(['rg_1']);
  });
});
