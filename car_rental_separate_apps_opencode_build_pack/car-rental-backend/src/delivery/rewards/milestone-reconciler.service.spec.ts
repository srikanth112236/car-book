import { FreeDayCreditService } from './free-day-credit.service';
import { MilestoneEngineService } from './milestone-engine.service';
import { MilestoneReconcilerService } from './milestone-reconciler.service';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST, 2026-W52
const IN_WEEK = new Date('2026-12-21T06:00:00.000Z');

function buildHarness() {
  const programs = new RewardFakeModel();
  const rules = new RewardFakeModel();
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
  const credits = new RewardFakeModel([], {
    uniqueIndexes: [{ name: 'ux_free_day_credits_credit_id', fields: ['creditId'] }],
  });
  const activations = new RewardFakeModel();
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
  const freeDayReconcile = {
    runReconciliation: jest.fn(async () => ({
      closedActivations: 1,
      expiredCredits: 2,
      closedAt: NOW.toISOString(),
    })),
  };
  const metrics = { inc: jest.fn(() => 0) };
  const reconciler = new MilestoneReconcilerService(
    rides as any,
    deliveryJobs as any,
    progress as any,
    engine,
    freeDayReconcile as any,
    metrics as any,
  );
  return {
    engine,
    reconciler,
    programs,
    rules,
    progress,
    grants,
    rides,
    deliveryJobs,
    riderLedger,
    freeDayReconcile,
    metrics,
  };
}

describe('MilestoneReconcilerService (Phase 3)', () => {
  it('recomputes canonical progress and grants missed rewards idempotently', async () => {
    const h = buildHarness();
    await h.programs.create({
      programId: 'rprog_1',
      companyId: 'comp_a',
      code: 'WHEELHOUSE_REWARDS_V1',
      name: 'Kwiqdo Rewards',
      audience: 'both',
      status: 'active',
      active: true,
      version: 1,
      monthlyBudgetCapPaise: 50_000_000,
      parcelMinValuePaise: 10_000,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await h.rules.create({
      ruleId: 'rprog_1_weekly_2',
      companyId: 'comp_a',
      programId: 'rprog_1',
      code: 'WEEKLY_2_TRIPS',
      title: '2 trips in a week',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'week',
      threshold: 2,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      active: true,
      version: 1,
      displayOrder: 1,
    });
    for (let i = 0; i < 2; i += 1) {
      await h.rides.create({
        rideId: `ride_${i}`,
        companyId: 'comp_a',
        status: 'completed',
        completedAt: IN_WEEK,
        assignment: { riderId: 'rider_1' },
        fareSnapshot: { totalChargePaise: 20_000 },
      });
    }
    // A second rider with one trip stays below threshold.
    await h.rides.create({
      rideId: 'ride_other',
      companyId: 'comp_a',
      status: 'completed',
      completedAt: IN_WEEK,
      assignment: { riderId: 'rider_2' },
      fareSnapshot: { totalChargePaise: 20_000 },
    });

    const first = await h.reconciler.runReconciliation(NOW);
    expect(first).toMatchObject({
      companies: 1,
      subjectsEvaluated: 2,
      grantsCreated: 1,
      grantsFulfilled: 1,
      grantsCapped: 0,
      closedActivations: 1,
      expiredCredits: 2,
      reconciledAt: NOW.toISOString(),
    });
    expect(first.periodsReconciled).toContain('week:2026-W52');
    expect(h.grants.rows).toHaveLength(1);
    expect(h.grants.rows[0]).toMatchObject({
      subjectId: 'rider_1',
      ruleCode: 'WEEKLY_2_TRIPS',
      status: 'credited',
    });
    expect(h.progress.rows).toHaveLength(2);
    expect(h.freeDayReconcile.runReconciliation).toHaveBeenCalledWith(NOW);

    // Second pass issues nothing new.
    const second = await h.reconciler.runReconciliation(NOW);
    expect(second).toMatchObject({ grantsCreated: 0, grantsFulfilled: 0 });
    expect(h.grants.rows).toHaveLength(1);
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledTimes(1);
  });

  it('discovers riders from delivered jobs and existing progress', async () => {
    const h = buildHarness();
    await h.programs.create({
      programId: 'rprog_1',
      companyId: 'comp_a',
      code: 'WHEELHOUSE_REWARDS_V1',
      name: 'Kwiqdo Rewards',
      audience: 'both',
      status: 'active',
      active: true,
      version: 1,
      monthlyBudgetCapPaise: 50_000_000,
      parcelMinValuePaise: 10_000,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await h.rules.create({
      ruleId: 'rprog_1_weekly_1',
      companyId: 'comp_a',
      programId: 'rprog_1',
      code: 'WEEKLY_1_TRIP',
      title: '1 trip in a week',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'week',
      threshold: 1,
      rewardType: 'bonus_paise',
      rewardValuePaise: 10_000,
      active: true,
      version: 1,
      displayOrder: 1,
    });
    await h.deliveryJobs.create({
      jobId: 'job_1',
      companyId: 'comp_a',
      status: 'delivered',
      deliveredAt: IN_WEEK,
      updatedAt: IN_WEEK,
      assignment: { riderId: 'rider_job' },
      pricingSnapshot: { subtotal: 100, total: 120 },
    });
    const result = await h.reconciler.runReconciliation(NOW);
    expect(result.subjectsEvaluated).toBe(1);
    expect(result.grantsCreated).toBe(1);
    expect(h.grants.rows[0].subjectId).toBe('rider_job');
  });

  it('closes just-elapsed periods during the IST day-close window and grants missed rewards', async () => {
    const h = buildHarness();
    const CLOSE_NOW = new Date('2026-12-27T18:35:00.000Z'); // Mon 00:05 IST, new week 2026-W53
    await h.programs.create({
      programId: 'rprog_1',
      companyId: 'comp_a',
      code: 'WHEELHOUSE_REWARDS_V1',
      name: 'Kwiqdo Rewards',
      audience: 'both',
      status: 'active',
      active: true,
      version: 1,
      monthlyBudgetCapPaise: 50_000_000,
      parcelMinValuePaise: 10_000,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await h.rules.create({
      ruleId: 'rprog_1_weekly_1',
      companyId: 'comp_a',
      programId: 'rprog_1',
      code: 'WEEKLY_1_TRIP',
      title: '1 trip in a week',
      audience: 'captain',
      metric: 'completed_trips',
      serviceScope: 'all',
      periodType: 'week',
      threshold: 1,
      rewardType: 'bonus_paise',
      rewardValuePaise: 10_000,
      active: true,
      version: 1,
      displayOrder: 1,
    });
    // Trip was completed in the previous week (2026-W52).
    await h.rides.create({
      rideId: 'ride_last_week',
      companyId: 'comp_a',
      status: 'completed',
      completedAt: new Date('2026-12-22T06:00:00.000Z'),
      assignment: { riderId: 'rider_1' },
      fareSnapshot: { totalChargePaise: 20_000 },
    });
    const result = await h.reconciler.runReconciliation(CLOSE_NOW);
    expect(result.grantsCreated).toBe(1);
    expect(result.periodsReconciled).toContain('week:2026-W52');
    expect(h.grants.rows[0]).toMatchObject({
      subjectId: 'rider_1',
      periodKey: '2026-W52',
      ruleCode: 'WEEKLY_1_TRIP',
      status: 'credited',
    });
    expect(h.progress.rows[0]).toMatchObject({
      periodKey: '2026-W52',
      currentValue: 1,
      achieved: true,
    });
  });
});
