import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

import {
  REWARD_PROGRAM_STATUS_OPTIONS,
  currentIstMonthKey,
  formatPaiseToRupees,
  newRewardAdminKey,
  rewardProgramAdminApi,
  superadminRewardProgramApi,
  validateCommissionSlabInput,
  validateRewardProgramInput,
  validateRewardRuleInput,
} from '@/features/reward-programs/api/reward-programs.api';
import { ROUTE_PERMISSIONS } from '@/app/route-permissions';
import { ADMIN_NAV, SUPERADMIN_NAV } from '@/app/nav';

describe('reward programs admin API + helpers (Phase 1)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('lists/creates/updates programs with Idempotency-Key headers', async () => {
    await rewardProgramAdminApi.listPrograms();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs');

    const input = { code: 'WHEELHOUSE_REWARDS_V1', name: 'Kwiqdo Rewards', status: 'active' as const };
    await rewardProgramAdminApi.createProgram(input, 'reward-program-key-0001');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'reward-program-key-0001' },
      body: input,
    });
    await rewardProgramAdminApi.updateProgram('prog/1', { name: 'Renamed' }, 'reward-program-key-0002');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs/prog%2F1', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'reward-program-key-0002' },
      body: { name: 'Renamed' },
    });
  });

  it('manages rules, slab versions, simulator, budget, grants and revoke routes', async () => {
    await rewardProgramAdminApi.listRules('prog_1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs/prog_1/rules');
    await rewardProgramAdminApi.createRule('prog_1', { code: 'WEEKLY_100_TRIPS' }, 'rule-key-0001');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs/prog_1/rules', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rule-key-0001' },
      body: { code: 'WEEKLY_100_TRIPS' },
    });
    await rewardProgramAdminApi.updateRule('prog_1', 'rule/1', { threshold: 120 }, 'rule-key-0002');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/programs/prog_1/rules/rule%2F1', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'rule-key-0002' },
      body: { threshold: 120 },
    });

    await rewardProgramAdminApi.listSlabConfigs();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/commission-slabs');
    await rewardProgramAdminApi.createSlabConfig(
      { mode: 'marginal_per_ride', slabs: [{ fromRide: 1, toRide: null, rateBps: 1500 }] },
      'slab-key-0001',
    );
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/commission-slabs', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'slab-key-0001' },
      body: { mode: 'marginal_per_ride', slabs: [{ fromRide: 1, toRide: null, rateBps: 1500 }] },
    });
    await rewardProgramAdminApi.updateSlabConfig('slab_1', { active: false }, 'slab-key-0002');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/commission-slabs/slab_1', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'slab-key-0002' },
      body: { active: false },
    });

    await rewardProgramAdminApi.simulate({ audience: 'captain', completedRides: 100 });
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/simulate', {
      method: 'POST',
      body: { audience: 'captain', completedRides: 100 },
    });
    await rewardProgramAdminApi.getBudget('2026-12');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/budget?monthKey=2026-12');
    await rewardProgramAdminApi.listGrants({ monthKey: '2026-12', audience: 'captain', status: 'credited' });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rewards/grants?audience=captain&status=credited&monthKey=2026-12',
    );
    await rewardProgramAdminApi.revokeGrant('grant/1', 'Duplicate grant', 'revoke-key-0001');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rewards/grants/grant%2F1/revoke', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'revoke-key-0001' },
      body: { reason: 'Duplicate grant' },
    });
  });

  it('supports superadmin program, rules, slabs, simulate and budget overview routes', async () => {
    await superadminRewardProgramApi.listPrograms('comp_a');
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/programs?companyId=comp_a');
    await superadminRewardProgramApi.createProgram(
      { companyId: 'platform', code: 'PLATFORM_DEFAULT', name: 'Platform Defaults' },
      'super-key-0001',
    );
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/programs', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'super-key-0001' },
      body: { companyId: 'platform', code: 'PLATFORM_DEFAULT', name: 'Platform Defaults' },
    });
    await superadminRewardProgramApi.listRules('prog_1');
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/programs/prog_1/rules');
    await superadminRewardProgramApi.listSlabConfigs('comp_a');
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/commission-slabs?companyId=comp_a');
    await superadminRewardProgramApi.getBudgetOverview('2026-12');
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/budget?monthKey=2026-12');
    await superadminRewardProgramApi.simulate({ audience: 'customer', companyId: 'comp_a' });
    expect(apiMock).toHaveBeenLastCalledWith('/superadmin/rewards/simulate', {
      method: 'POST',
      body: { audience: 'customer', companyId: 'comp_a' },
    });
  });

  it('validates program, rule and slab inputs', () => {
    expect(validateRewardProgramInput({ code: 'wheelhouse_rewards_v1', name: 'Kwiqdo Rewards' })).toMatchObject({
      ok: true,
      value: { code: 'WHEELHOUSE_REWARDS_V1', name: 'Kwiqdo Rewards' },
    });
    expect(
      validateRewardProgramInput({
        code: 'wheelhouse_rewards_v2',
        name: 'Kwiqdo Rewards v2',
        monthlyCashbackBudgetCapPaise: 0,
        creditExpiryDays: 90,
        settleRemainderAtMonthEnd: false,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        monthlyCashbackBudgetCapPaise: 0,
        creditExpiryDays: 90,
        settleRemainderAtMonthEnd: false,
      },
    });
    expect(
      validateRewardProgramInput({
        code: 'wheelhouse_rewards_v3',
        name: 'Kwiqdo Rewards v3',
        customerDiscountNoPassBps: 500,
        customerDiscountPassBps: 1000,
        customerDiscountNoPassRideOrdinals: [5, 1, 3, 3],
        customerDiscountPassAllRides: true,
        customerDiscountNoPassPerRideCapPaise: 3000,
        customerDiscountNoPassMonthlyCapPaise: 19900,
        customerDiscountPassPerRideCapPaise: 5000,
        customerDiscountPassMonthlyCapPaise: 39900,
        customerDiscountFunding: 'platform',
        customerDiscountBase: 'fare_before_tax',
      }),
    ).toMatchObject({
      ok: true,
      value: {
        customerDiscountNoPassBps: 500,
        customerDiscountPassBps: 1000,
        customerDiscountNoPassRideOrdinals: [1, 3, 5],
        customerDiscountPassAllRides: true,
        customerDiscountNoPassPerRideCapPaise: 3000,
        customerDiscountNoPassMonthlyCapPaise: 19900,
        customerDiscountPassPerRideCapPaise: 5000,
        customerDiscountPassMonthlyCapPaise: 39900,
        customerDiscountFunding: 'platform',
        customerDiscountBase: 'fare_before_tax',
      },
    });
    expect(
      validateRewardProgramInput({
        customerDiscountNoPassBps: 12000,
        customerDiscountPassBps: -1,
        customerDiscountNoPassRideOrdinals: [],
        customerDiscountNoPassPerRideCapPaise: -1,
        customerDiscountFunding: 'captain' as never,
        customerDiscountBase: 'total' as never,
      }).errors,
    ).toMatchObject({
      customerDiscountNoPassBps: expect.any(String),
      customerDiscountPassBps: expect.any(String),
      customerDiscountNoPassRideOrdinals: expect.any(String),
      customerDiscountNoPassPerRideCapPaise: expect.any(String),
      customerDiscountFunding: expect.any(String),
      customerDiscountBase: expect.any(String),
    });
    expect(
      validateRewardProgramInput({ monthlyCashbackBudgetCapPaise: -1, creditExpiryDays: 5000 }).errors,
    ).toMatchObject({
      monthlyCashbackBudgetCapPaise: expect.any(String),
      creditExpiryDays: expect.any(String),
    });
    expect(validateRewardProgramInput({ code: 'bad code', name: 'X' }).ok).toBe(false);
    expect(
      validateRewardProgramInput({ effectiveFrom: '2026-12-31T00:00:00.000Z', effectiveTo: '2026-12-01T00:00:00.000Z' })
        .errors.effectiveTo,
    ).toBeTruthy();

    expect(
      validateRewardRuleInput({
        code: 'weekly_100_trips',
        title: '100 trips',
        audience: 'captain',
        metric: 'completed_trips',
        periodType: 'week',
        threshold: 100,
        rewardType: 'bonus_paise',
        rewardValuePaise: 20000,
        minAcceptanceRateBps: 7000,
        maxCancelRateBps: 1000,
      }),
    ).toMatchObject({
      ok: true,
      value: { code: 'WEEKLY_100_TRIPS', minAcceptanceRateBps: 7000, maxCancelRateBps: 1000 },
    });
    expect(
      validateRewardRuleInput({
        code: 'FREE_DAY',
        title: 'Free day',
        audience: 'captain',
        metric: 'completed_trips',
        periodType: 'month',
        threshold: 700,
        rewardType: 'commission_free_day',
        rewardDays: 1,
        creditExpiryDays: 90,
      }),
    ).toMatchObject({ ok: true, value: { creditExpiryDays: 90 } });
    expect(
      validateRewardRuleInput({
        code: 'BAD_GATE',
        title: 'Bad gate',
        audience: 'captain',
        metric: 'completed_trips',
        periodType: 'week',
        threshold: 100,
        rewardType: 'bonus_paise',
        rewardValuePaise: 20000,
        minAcceptanceRateBps: 12000,
        maxCancelRateBps: -1,
      }).errors,
    ).toMatchObject({
      minAcceptanceRateBps: expect.any(String),
      maxCancelRateBps: expect.any(String),
    });
    expect(
      validateRewardRuleInput({
        code: 'CASHBACK',
        title: 'Cashback',
        audience: 'customer',
        metric: 'completed_rides',
        periodType: 'month',
        threshold: 10,
        rewardType: 'cashback_paise',
      }).errors.rewardValuePaise,
    ).toBeTruthy();
    expect(
      validateRewardRuleInput({
        code: 'RATING',
        title: 'Rating',
        audience: 'captain',
        metric: 'rating_avg',
        periodType: 'week',
        threshold: 4.8,
        rewardType: 'bonus_paise',
        rewardValuePaise: 10000,
      }).errors.minSample,
    ).toBeTruthy();

    const validSlabs = validateCommissionSlabInput({
      slabs: [
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 11, toRide: 15, rateBps: 1200 },
        { fromRide: 16, toRide: null, rateBps: 1000 },
      ],
    });
    expect(validSlabs.ok).toBe(true);
    expect(validSlabs.value?.slabs).toHaveLength(3);
    expect(
      validateCommissionSlabInput({
        slabs: [
          { fromRide: 1, toRide: 10, rateBps: 1500 },
          { fromRide: 12, toRide: null, rateBps: 1000 },
        ],
      }).ok,
    ).toBe(false);
    expect(
      validateCommissionSlabInput({
        slabs: [{ fromRide: 1, toRide: 10, rateBps: 1500 }],
      }).ok,
    ).toBe(false);
  });

  it('formats paise/IST month keys and exposes permissions + nav entries', () => {
    expect(formatPaiseToRupees(25000)).toBe('₹250');
    expect(formatPaiseToRupees(12345)).toBe('₹123.45');
    expect(currentIstMonthKey(new Date('2026-12-31T18:35:00.000Z'))).toBe('2027-01');
    expect(newRewardAdminKey('reward-admin')).toMatch(/^reward-admin-/);
    expect(REWARD_PROGRAM_STATUS_OPTIONS.map((option) => option.value)).toEqual([
      'draft',
      'active',
      'paused',
      'archived',
    ]);
    expect(ROUTE_PERMISSIONS.rewardPrograms).toBe('rewards.view');
    expect(ROUTE_PERMISSIONS.rewardProgramGrants).toBe('rewards.view');
    const adminFlat = ADMIN_NAV.flatMap((item) => [item, ...(item.children ?? [])]);
    expect(adminFlat.some((item) => item.to === '/admin/reward-programs')).toBe(true);
    expect(adminFlat.some((item) => item.to === '/admin/reward-programs/grants')).toBe(true);
    expect(SUPERADMIN_NAV.some((item) => item.to === '/superadmin/reward-programs')).toBe(true);
  });
});
