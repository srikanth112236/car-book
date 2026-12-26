import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { RewardProgramAdminService } from './reward-program-admin.service';

type Row = Record<string, any>;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(value as Record<string, any>)) out[key] = clone(val);
    return out as T;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = path.split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function equalValue(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (actual instanceof Date || expected instanceof Date) {
    return new Date(actual).getTime() === new Date(expected).getTime();
  }
  return actual === expected;
}

function matches(doc: Row, filter: Record<string, any> = {}): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or' && Array.isArray(expected)) return expected.some((entry) => matches(doc, entry));
    const actual = getPath(doc, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      const cmp = (value: any) => (value instanceof Date ? value.getTime() : value);
      if (Array.isArray(expected.$in)) {
        if (!expected.$in.some((entry: any) => equalValue(actual, entry))) return false;
      }
      if ('$ne' in expected && equalValue(actual, expected.$ne)) return false;
      if ('$exists' in expected && Boolean(expected.$exists) !== (actual !== undefined)) return false;
      if ('$gte' in expected && !(actual !== undefined && actual !== null && cmp(actual) >= cmp(expected.$gte))) return false;
      if ('$gt' in expected && !(actual !== undefined && actual !== null && cmp(actual) > cmp(expected.$gt))) return false;
      if ('$lte' in expected && !(actual !== undefined && actual !== null && cmp(actual) <= cmp(expected.$lte))) return false;
      if ('$lt' in expected && !(actual !== undefined && actual !== null && cmp(actual) < cmp(expected.$lt))) return false;
      return true;
    }
    return equalValue(actual, expected);
  });
}

class FakeModel {
  rows: Row[] = [];
  private seq = 0;

  constructor(seed: Row[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id ?? `id_${++this.seq}`, ...clone(row) }));
  }

  private query(items: Row[]) {
    let list = [...items];
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          list.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = getPath(a, key);
              const bv = getPath(b, key);
              if (av === bv) continue;
              const cmp = av > bv ? 1 : -1;
              return dir === 1 ? cmp : -cmp;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        list = list.slice(n);
        return q;
      },
      limit(n: number) {
        list = list.slice(0, n);
        return q;
      },
      lean: async () => list.map(clone),
      then(resolve: any, reject: any) {
        return Promise.resolve(list.map(clone)).then(resolve, reject);
      },
    };
    return q;
  }

  find(filter: Record<string, any> = {}) {
    return this.query(this.rows.filter((row) => matches(row, filter)));
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matches(entry, filter)) ?? null;
    const q: any = {
      sort() {
        return q;
      },
      lean: async () => (row ? clone(row) : null),
      then(resolve: any, reject: any) {
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async countDocuments(filter: Record<string, any> = {}) {
    return this.rows.filter((row) => matches(row, filter)).length;
  }

  async create(input: Row) {
    const stored = { _id: `id_${++this.seq}`, createdAt: new Date(), updatedAt: new Date(), ...clone(input) };
    const uniqueKeys: Array<[string, string[]]> = [];
    for (const [a, b] of uniqueKeys) void a;
    this.rows.push(stored);
    return clone(stored);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.rows.find((entry) => matches(entry, filter));
    if (!row) return null;
    for (const [key, value] of Object.entries(update.$set ?? {})) setPath(row, key, clone(value));
    for (const [key, delta] of Object.entries(update.$inc ?? {})) {
      setPath(row, key, Number(getPath(row, key) ?? 0) + Number(delta));
    }
    for (const key of Object.keys(update.$unset ?? {})) delete row[key];
    row.updatedAt = new Date();
    return clone(row);
  }

  async updateMany(filter: Record<string, any>, update: Record<string, any>) {
    let count = 0;
    for (const row of this.rows) {
      if (!matches(row, filter)) continue;
      for (const [key, value] of Object.entries(update.$set ?? {})) setPath(row, key, clone(value));
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }
}

function buildHarness() {
  const programs = new FakeModel();
  const rules = new FakeModel();
  const slabs = new FakeModel();
  const grants = new FakeModel();
  const freeDayActivations = new FakeModel();
  const rideFinancials = new FakeModel();
  const riderLedgerEntries = new FakeModel();
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RewardProgramAdminService(
    programs as any,
    rules as any,
    slabs as any,
    grants as any,
    audit as any,
    freeDayActivations as any,
    rideFinancials as any,
    riderLedgerEntries as any,
  );
  return {
    programs,
    rules,
    slabs,
    grants,
    freeDayActivations,
    rideFinancials,
    riderLedgerEntries,
    audit,
    service,
  };
}

const USER = { sub: 'user_admin_1', companyId: 'comp_a', email: 'admin@a.com' } as any;
const SUPER = { sub: 'super_1', companyId: 'platform', role: 'SUPER_ADMIN', isPlatformSuperAdmin: true } as any;

describe('RewardProgramAdminService (Phase 1 config)', () => {
  it('creates, lists, updates programs and rejects duplicate codes', async () => {
    const h = buildHarness();
    const created = await h.service.createProgram(USER, {
      code: 'wheelhouse_rewards_v1',
      name: 'Kwiqdo Rewards',
      status: 'active',
      monthlyBudgetCapPaise: 500000,
      monthlyCashbackBudgetCapPaise: 100000,
      settleRemainderAtMonthEnd: false,
      creditExpiryDays: 90,
    });
    expect(created).toMatchObject({
      companyId: 'comp_a',
      code: 'WHEELHOUSE_REWARDS_V1',
      name: 'Kwiqdo Rewards',
      status: 'active',
      monthlyBudgetCapPaise: 500000,
      monthlyCashbackBudgetCapPaise: 100000,
      parcelMinValuePaise: 10000,
      settleRemainderAtMonthEnd: false,
      creditExpiryDays: 90,
      customerDiscountNoPassBps: 500,
      customerDiscountPassBps: 1000,
      customerDiscountNoPassRideOrdinals: [1, 3, 5],
      customerDiscountPassAllRides: true,
      customerDiscountNoPassPerRideCapPaise: 3000,
      customerDiscountNoPassMonthlyCapPaise: 14900,
      customerDiscountPassPerRideCapPaise: 5000,
      customerDiscountPassMonthlyCapPaise: 34900,
      customerDiscountFunding: 'platform',
      customerDiscountBase: 'fare_before_tax',
      active: true,
      version: 1,
    });
    const customDiscount = await h.service.createProgram(USER, {
      code: 'CUSTOM_DISCOUNT',
      name: 'Custom Discount',
      customerDiscountNoPassBps: 400,
      customerDiscountPassBps: 1200,
      customerDiscountNoPassRideOrdinals: [1, 2, 5],
      customerDiscountNoPassPerRideCapPaise: 2500,
      customerDiscountNoPassMonthlyCapPaise: 15000,
      customerDiscountPassPerRideCapPaise: 6000,
      customerDiscountPassMonthlyCapPaise: 45000,
    });
    expect(customDiscount).toMatchObject({
      customerDiscountNoPassBps: 400,
      customerDiscountPassBps: 1200,
      customerDiscountNoPassRideOrdinals: [1, 2, 5],
      customerDiscountNoPassPerRideCapPaise: 2500,
      customerDiscountNoPassMonthlyCapPaise: 15000,
      customerDiscountPassPerRideCapPaise: 6000,
      customerDiscountPassMonthlyCapPaise: 45000,
    });
    await expect(
      h.service.createProgram(USER, {
        code: 'BAD_DISCOUNT',
        name: 'Bad Discount',
        customerDiscountNoPassRideOrdinals: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.createProgram(USER, {
        code: 'BAD_FUNDING',
        name: 'Bad Funding',
        customerDiscountFunding: 'captain' as any,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.rewardProgram.create', entityId: created.programId }),
    );
    await expect(
      h.service.createProgram(USER, { code: 'WHEELHOUSE_REWARDS_V1', name: 'Duplicate' }),
    ).rejects.toBeInstanceOf(ConflictException);
    const updated = await h.service.updateProgram(USER, created.programId, {
      name: 'Renamed Rewards',
      status: 'paused',
      monthlyBudgetCapPaise: 750000,
      settleRemainderAtMonthEnd: false,
    });
    expect(updated).toMatchObject({
      name: 'Renamed Rewards',
      status: 'paused',
      monthlyBudgetCapPaise: 750000,
      monthlyCashbackBudgetCapPaise: 100000,
      settleRemainderAtMonthEnd: false,
      customerDiscountNoPassBps: 500,
      customerDiscountPassMonthlyCapPaise: 34900,
      version: 2,
    });
    const listed = await h.service.listPrograms(USER);
    expect(listed).toHaveLength(2);
    expect(listed.find((row) => row.programId === created.programId)).toMatchObject({
      programId: created.programId,
      ruleCount: 0,
    });
  });

  it('creates/updates rules with validation, dedupe and version bump', async () => {
    const h = buildHarness();
    const program = await h.service.createProgram(USER, { code: 'PROG_1', name: 'Program 1' });
    const rule = await h.service.createRule(USER, program.programId, {
      code: 'weekly_100_trips',
      title: '100 trips in a week',
      audience: 'captain',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 100,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20000,
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
    });
    expect(rule).toMatchObject({
      companyId: 'comp_a',
      programId: program.programId,
      code: 'WEEKLY_100_TRIPS',
      audience: 'captain',
      serviceScope: 'all',
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
      maxPerPeriod: 1,
      version: 1,
    });
    await expect(
      h.service.createRule(USER, program.programId, {
        code: 'WEEKLY_100_TRIPS',
        title: 'Duplicate',
        audience: 'captain',
        metric: 'completed_trips',
        periodType: 'week',
        threshold: 100,
        rewardType: 'bonus_paise',
        rewardValuePaise: 20000,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      h.service.createRule(USER, program.programId, {
        code: 'BAD_RATING',
        title: 'Bad rating rule',
        audience: 'captain',
        metric: 'rating_avg',
        periodType: 'week',
        threshold: 4.8,
        rewardType: 'bonus_paise',
        rewardValuePaise: 10000,
      }),
    ).resolves.toMatchObject({ minSample: 10 });
    await expect(
      h.service.createRule(USER, program.programId, {
        code: 'BAD_CASH',
        title: 'Missing cashback value',
        audience: 'customer',
        metric: 'completed_rides',
        periodType: 'month',
        threshold: 5,
        rewardType: 'cashback_paise',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const updated = await h.service.updateRule(USER, program.programId, rule.ruleId, {
      threshold: 120,
      rewardValuePaise: 25000,
      active: false,
    });
    expect(updated).toMatchObject({ threshold: 120, rewardValuePaise: 25000, active: false, version: 2 });
    const list = await h.service.listRules(USER, program.programId);
    expect(list).toHaveLength(2);
    expect(list.map((item) => item.code)).toContain('WEEKLY_100_TRIPS');
  });

  it('publishes versioned commission slabs and deactivates previous versions', async () => {
    const h = buildHarness();
    const v1 = await h.service.createSlabConfig(USER, {
      mode: 'marginal_per_ride',
      slabs: [
        { fromRide: 1, toRide: 10, rateBps: 1500 },
        { fromRide: 11, toRide: 15, rateBps: 1200 },
        { fromRide: 16, toRide: null, rateBps: 1000 },
      ],
      effectiveFrom: '2026-12-01T00:00:00.000Z',
    });
    expect(v1).toMatchObject({ companyId: 'comp_a', version: 1, active: true });
    const v2 = await h.service.createSlabConfig(USER, {
      mode: 'marginal_per_ride',
      slabs: [
        { fromRide: 1, toRide: 10, rateBps: 1400 },
        { fromRide: 11, toRide: null, rateBps: 900 },
      ],
      effectiveFrom: '2027-01-01T00:00:00.000Z',
      notes: 'January update',
    });
    expect(v2).toMatchObject({ companyId: 'comp_a', version: 2, active: true });
    const all = await h.service.listSlabConfigs(USER);
    expect(all.map((row) => row.version)).toEqual([2, 1]);
    expect(all.find((row) => row.version === 1)).toMatchObject({
      active: false,
      effectiveTo: '2027-01-01T00:00:00.000Z',
    });
    await expect(
      h.service.createSlabConfig(USER, {
        mode: 'marginal_per_ride',
        slabs: [{ fromRide: 2, toRide: null, rateBps: 1000 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const patched = await h.service.patchSlabConfig(USER, v2.configId, { active: false, notes: 'paused' });
    expect(patched).toMatchObject({ active: false, notes: 'paused' });
  });

  it('simulates captain rewards, slabs, free-day override and customer discount', async () => {
    const h = buildHarness();
    const seeded = await h.service.seedDefaultProgram('comp_demo_seed01');
    expect(seeded.rulesCreated).toBe(19);
    expect(seeded.slabConfigCreated).toBe(true);
    expect(seeded.program).toMatchObject({
      customerDiscountNoPassBps: 500,
      customerDiscountPassBps: 1000,
      customerDiscountNoPassRideOrdinals: [1, 3, 5],
      customerDiscountPassMonthlyCapPaise: 34900,
    });
    expect(
      h.rules.rows.find((rule) => rule.code === 'KWIQDO_BIKE_WEEKLY_VOLUME'),
    ).toMatchObject({ threshold: 85, rewardValuePaise: 12000, minRideFarePaise: 6000, vehicleCategory: 'bike', active: true, version: 1 });
    expect(
      h.rules.rows.find((rule) => rule.code === 'KWIQDO_CAB_MONTHLY_CONSISTENCY'),
    ).toMatchObject({ threshold: 24, rewardValuePaise: 20000, vehicleCategory: 'cab', active: true, version: 1 });
    expect(
      h.rules.rows
        .filter((rule) => rule.audience === 'customer')
        .every((rule) => rule.active === false),
    ).toBe(true);
    const again = await h.service.seedDefaultProgram('comp_demo_seed01');
    expect(again.rulesCreated).toBe(0);
    expect(again.slabConfigCreated).toBe(false);

    const seededUser = { ...USER, companyId: 'comp_demo_seed01' };
    const captain = await h.service.simulate(seededUser, {
      audience: 'captain',
      completedRides: 100,
      ratedTrips: 30,
      ratingAvg: 4.85,
      activeDays: 20,
      streakDays: 5,
      tripNumber: 11,
      commissionBasePaise: 10000,
    });
    expect(captain.rules.length).toBe(15);
    expect(captain.rules.find((rule) => rule.code === 'KWIQDO_CAB_WEEKLY_VOLUME')).toMatchObject({
      achieved: true,
      estimatedPayoutPaise: 20000,
    });
    expect(captain.rules.find((rule) => rule.code === 'KWIQDO_CAB_WEEKLY_QUALITY')).toMatchObject({ achieved: true });
    expect(captain.slab).toMatchObject({ rateBps: 1200, mode: 'marginal_per_ride', estimatedCommissionPaise: 1200 });
    expect(captain.summary.estimatedBonusPaise).toBeGreaterThanOrEqual(30000);
    expect(captain.budget).toMatchObject({ monthKey: expect.any(String), withinCap: true });

    const freeDay = await h.service.simulate(seededUser, {
      audience: 'captain',
      tripNumber: 5,
      commissionBasePaise: 10000,
      freeDayActive: true,
    });
    expect(freeDay.slab).toMatchObject({
      rateBps: 0,
      freeDayActive: true,
      overrideReason: 'commission_free_day',
      estimatedCommissionPaise: 0,
    });

    const customer = await h.service.simulate(seededUser, {
      audience: 'customer',
      completedRides: 10,
      valueRides: 10,
      passActive: true,
      rideOrdinal: 1,
      rideFarePaise: 15000,
      monthlyDiscountUsedPaise: 0,
      grossMonthlyCommissionPaise: 100000,
    });
    expect(customer.discount).toMatchObject({
      passActive: true,
      rideOrdinal: 1,
      farePaise: 15000,
      eligible: true,
      rateBps: 1000,
      perRideCapPaise: 5000,
      monthlyCapPaise: 34900,
      monthlyUsedPaise: 0,
      monthlyReservedPaise: 0,
      monthlyRemainingPaise: 34900,
      appliedPaise: 1500,
      monthlyRemainingAfterPaise: 33400,
      ruleLabel: '10% off every ride (up to ₹50/ride, ₹349/month)',
      funding: 'platform',
      base: 'fare_before_tax',
    });
    expect(customer.cashback).toBeUndefined();
    expect(customer.rules).toHaveLength(0);

    const noPassCustomer = await h.service.simulate(seededUser, {
      audience: 'customer',
      passActive: false,
      rideOrdinal: 3,
      rideFarePaise: 15000,
      monthlyDiscountUsedPaise: 750,
    });
    expect(noPassCustomer.discount).toMatchObject({
      passActive: false,
      rideOrdinal: 3,
      eligible: true,
      rateBps: 500,
      appliedPaise: 750,
      monthlyCapPaise: 14900,
      monthlyRemainingPaise: 14150,
      monthlyRemainingAfterPaise: 13400,
      ruleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹149/month)',
    });
    const noPassNonEligible = await h.service.simulate(seededUser, {
      audience: 'customer',
      passActive: false,
      rideOrdinal: 2,
      rideFarePaise: 15000,
    });
    expect(noPassNonEligible.discount).toMatchObject({ eligible: false, appliedPaise: 0 });
    const lowAcceptance = await h.service.simulate(seededUser, {
      audience: 'captain',
      completedRides: 100,
      streakDays: 5,
      acceptanceRateBps: 6500,
      cancelRateBps: 0,
    });
    expect(lowAcceptance.rules.find((rule) => rule.code === 'KWIQDO_CAB_WEEKLY_VOLUME')).toMatchObject({
      achieved: false,
      gateMet: false,
      gateFailureReason: 'acceptance_rate_below_min',
    });

    const defaults = await h.service.simulate(USER, { audience: 'captain', completedRides: 100 });
    expect(defaults.rules.length).toBe(15);
    expect(defaults.programId).toBeUndefined();
  });

  it('computes captain rewards % of gross commission with yellow/red alert thresholds', async () => {
    const h = buildHarness();
    await h.service.createProgram(USER, {
      code: 'PROG_ALERT',
      name: 'Alert Program',
      monthlyBudgetCapPaise: 500000,
    });
    await h.grants.create({
      grantId: 'grant_bonus_1',
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      ruleId: 'rule_1',
      ruleCode: 'WEEKLY_100_TRIPS',
      periodKey: '2026-W50',
      monthKey: '2026-12',
      rewardType: 'bonus_paise',
      rewardValuePaise: 18000,
      status: 'credited',
      version: 1,
    });
    await h.rideFinancials.create({
      companyId: 'comp_a',
      rideId: 'ride_1',
      completedAt: new Date('2026-12-10T06:00:00.000Z'),
      commissionPaise: 100000,
    });

    const yellow = await h.service.getBudget(USER, { monthKey: '2026-12' });
    expect(yellow).toMatchObject({
      grossCommissionPaise: 100000,
      captainRewardsPaise: 18000,
      captainRewardsPct: 18,
      captainRewardsAlert: 'yellow',
    });

    await h.freeDayActivations.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-11',
      activatedAt: new Date('2026-12-11T06:00:00.000Z'),
      commissionSavedPaise: 4000,
    });
    await h.riderLedgerEntries.create({
      companyId: 'comp_a',
      type: 'job_earning',
      occurredAt: new Date('2026-12-12T06:00:00.000Z'),
      snapshot: { commissionAmount: 0 },
    });
    const red = await h.service.getBudget(USER, { monthKey: '2026-12' });
    expect(red).toMatchObject({
      grossCommissionPaise: 100000,
      captainRewardsPaise: 22000,
      captainRewardsPct: 22,
      captainRewardsAlert: 'red',
    });

    const overview = await h.service.getBudgetOverview(SUPER, { monthKey: '2026-12' });
    expect(overview.companies[0]).toMatchObject({
      companyId: 'comp_a',
      captainRewardsAlert: 'red',
      captainRewardsPct: 22,
    });
  });

  it('reports monthly budget, lists grants and revokes grants idempotently', async () => {
    const h = buildHarness();
    const program = await h.service.createProgram(USER, {
      code: 'PROG_BUDGET',
      name: 'Budget Program',
      monthlyBudgetCapPaise: 100000,
    });
    await h.grants.create({
      grantId: 'grant_1',
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      ruleId: 'rule_1',
      ruleCode: 'WEEKLY_100_TRIPS',
      programId: program.programId,
      periodKey: '2026-W52',
      monthKey: '2026-12',
      rewardType: 'bonus_paise',
      rewardValuePaise: 20000,
      status: 'credited',
      version: 1,
      createdAt: new Date('2026-12-22T01:00:00.000Z'),
    });
    await h.grants.create({
      grantId: 'grant_2',
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'cust_1',
      ruleId: 'rule_2',
      ruleCode: 'CASHBACK_NOPASS_ANY',
      periodKey: '2026-12',
      monthKey: '2026-12',
      rewardType: 'cashback_paise',
      rewardValuePaise: 25000,
      status: 'used',
      version: 1,
    });
    const budget = await h.service.getBudget(USER, { monthKey: '2026-12' });
    expect(budget).toMatchObject({
      companyId: 'comp_a',
      monthKey: '2026-12',
      capPaise: 100000,
      grantedPaise: 45000,
      remainingPaise: 55000,
      usedPct: 45,
      withinCap: true,
      grantsCount: 2,
    });
    const listed = await h.service.listGrants(USER, { monthKey: '2026-12', limit: 1, page: 1 });
    expect(listed).toMatchObject({ total: 2, page: 1, limit: 1 });
    expect(listed.items).toHaveLength(1);
    const filtered = await h.service.listGrants(USER, { audience: 'captain' });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].grantId).toBe('grant_1');

    const revoked = await h.service.revokeGrant(USER, 'grant_1', 'Duplicate grant');
    expect(revoked).toMatchObject({
      grantId: 'grant_1',
      status: 'revoked',
      revokeReason: 'Duplicate grant',
      revokedBy: 'user_admin_1',
      version: 2,
    });
    expect(revoked.revokedAt).toBeTruthy();
    await expect(h.service.revokeGrant(USER, 'grant_1', 'Again')).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.revokeGrant(USER, 'grant_2', 'Used grant')).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.revokeGrant(USER, 'missing', 'No grant')).rejects.toBeInstanceOf(NotFoundException);
    const after = await h.service.getBudget(USER, { monthKey: '2026-12' });
    expect(after.grantedPaise).toBe(25000);
    expect(after.grantsCount).toBe(1);
  });

  it('supports superadmin cross-tenant program management and budget overview', async () => {
    const h = buildHarness();
    await h.service.createProgram(SUPER, {
      companyId: 'platform',
      code: 'PLATFORM_DEFAULT',
      name: 'Platform Defaults',
      monthlyBudgetCapPaise: 1000000,
    } as any, { all: true });
    await h.service.createProgram(SUPER, {
      companyId: 'comp_b',
      code: 'TENANT_PROGRAM',
      name: 'Tenant B Program',
      monthlyBudgetCapPaise: 200000,
    } as any, { all: true });
    const all = await h.service.listPrograms(SUPER, { all: true });
    expect(all).toHaveLength(2);
    expect(all.map((row) => row.companyId).sort()).toEqual(['comp_b', 'platform']);
    const filtered = await h.service.listPrograms(SUPER, { all: true, companyId: 'comp_b' });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].companyId).toBe('comp_b');
    const overview = await h.service.getBudgetOverview(SUPER, {});
    expect(overview.companies.map((row) => row.companyId).sort()).toEqual(['comp_b', 'platform']);
    expect(overview.companies.every((row) => row.capPaise > 0)).toBe(true);
  });
});
