import { CustomerCashbackService } from './customer-cashback.service';
import { buildDefaultCustomerRules } from './reward-defaults';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST
const NEXT_MONTH = new Date('2027-01-02T06:00:00.000Z');
const COMPANY = 'comp_a';
const CUSTOMER = 'cust_1';
const CUSTOMER_PRINCIPAL = { companyId: COMPANY, customerId: CUSTOMER } as any;

function buildHarness() {
  const wallets = new RewardFakeModel([], {
    uniqueIndexes: [
      { name: 'ux_customer_cashback_wallets_month', fields: ['companyId', 'customerId', 'monthKey'] },
      { name: 'ux_customer_cashback_wallets_id', fields: ['walletId'] },
    ],
  });
  const programs = new RewardFakeModel();
  const rules = new RewardFakeModel([], {
    uniqueIndexes: [
      { name: 'ux_reward_rules_program_code', fields: ['companyId', 'programId', 'code'] },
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
  const rides = new RewardFakeModel();
  const passes = new RewardFakeModel();
  const rideFinancials = new RewardFakeModel();
  const riderLedgerEntries = new RewardFakeModel();
  const audit = { write: jest.fn(async () => undefined) };
  const metrics = { inc: jest.fn(() => 0) };
  const rewardsRealtime = {
    publishCaptain: jest.fn(async () => ({ published: true })),
    publishCustomer: jest.fn(async () => ({ published: true })),
  };
  const rewardsPush = {
    sendToCaptain: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
    sendToCustomer: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
  };
  const service = new CustomerCashbackService(
    wallets as any,
    programs as any,
    rules as any,
    grants as any,
    rides as any,
    passes as any,
    audit as any,
    metrics as any,
    rewardsRealtime as any,
    rewardsPush as any,
    rideFinancials as any,
    riderLedgerEntries as any,
  );
  return {
    service,
    wallets,
    programs,
    rules,
    grants,
    rides,
    passes,
    rideFinancials,
    riderLedgerEntries,
    audit,
    metrics,
    rewardsRealtime,
    rewardsPush,
  };
}

async function seedProgram(
  h: ReturnType<typeof buildHarness>,
  overrides: Record<string, any> = {},
) {
  const programId = overrides.programId ?? 'rprog_1';
  await h.programs.create({
    programId,
    companyId: COMPANY,
    code: 'WHEELHOUSE_REWARDS_V1',
    name: 'Kwiqdo Rewards',
    audience: 'both',
    status: 'active',
    currency: 'INR',
    monthlyBudgetCapPaise: 50_000_000,
    monthlyCashbackBudgetCapPaise: 50_000_000,
    parcelMinValuePaise: 10_000,
    settleRemainderAtMonthEnd: false,
    creditExpiryDays: 90,
    active: true,
    version: 2,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  });
  const definitions = buildDefaultCustomerRules(programId);
  for (const rule of definitions) {
    await h.rules.create({
      ruleId: rule.ruleId,
      companyId: COMPANY,
      programId,
      code: rule.code,
      title: rule.title,
      description: rule.description,
      audience: 'customer',
      metric: rule.metric,
      serviceScope: 'rides',
      periodType: 'month',
      threshold: rule.threshold,
      ...(rule.minRideFarePaise !== undefined ? { minRideFarePaise: rule.minRideFarePaise } : {}),
      rewardType: 'cashback_paise',
      rewardValuePaise: rule.rewardValuePaise,
      maxRides: rule.maxRides,
      requiresPass: rule.requiresPass,
      active: true,
      version: 2,
      displayOrder: rule.displayOrder,
    });
  }
}

async function seedRides(
  h: ReturnType<typeof buildHarness>,
  count: number,
  options: {
    farePaise?: number;
    passActive?: boolean;
    completedAt?: Date;
    customerId?: string;
    startIndex?: number;
    paymentStatus?: string;
    isTest?: boolean;
  } = {},
) {
  const farePaise = options.farePaise ?? 13_000;
  const passActive = options.passActive === true;
  const completedAt = options.completedAt ?? NOW;
  const customerId = options.customerId ?? CUSTOMER;
  const startIndex = options.startIndex ?? 0;
  const paymentStatus = options.paymentStatus ?? 'paid';
  for (let i = 0; i < count; i += 1) {
    await h.rides.create({
      rideId: `ride_${customerId}_${startIndex + i}`,
      companyId: COMPANY,
      customerId,
      status: 'completed',
      paymentStatus,
      isTest: options.isTest === true,
      completedAt,
      passActive,
      fareSnapshot: { totalChargePaise: farePaise },
    });
  }
}

async function seedActivePass(
  h: ReturnType<typeof buildHarness>,
  options: { customerId?: string; status?: string; isActive?: boolean } = {},
) {
  await h.passes.create({
    passId: 'ps_1',
    companyId: COMPANY,
    customerId: options.customerId ?? CUSTOMER,
    status: options.status ?? 'active',
    isActive: options.isActive !== false,
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
    periodEnd: new Date('2027-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  });
}

describe('CustomerCashbackService (v2 monthly cashback engine)', () => {
  it('unlocks the no-pass value tier after 10 completed value rides and exposes a snapshot', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });

    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot).toMatchObject({
      companyId: COMPANY,
      customerId: CUSTOMER,
      asOf: NOW.toISOString(),
      timezone: 'Asia/Kolkata',
      monthKey: '2026-12',
      passActive: false,
      ridesCount: 10,
      valueRideCount: 10,
      passRideCount: 0,
      totalPotentialCashbackPaise: 15_000,
      nextRideCashbackPaise: 3_000,
      earnedTotalPaise: 15_000,
      usedTotalPaise: 0,
      settledTotalPaise: 0,
      savedTotalPaise: 0,
    });
    expect(snapshot.currentTier).toMatchObject({
      code: 'CASHBACK_NOPASS_VALUE',
      rewardValuePaise: 15_000,
      eligible: true,
      current: true,
    });
    expect(snapshot.wallet).toMatchObject({
      monthKey: '2026-12',
      tierCode: 'CASHBACK_NOPASS_VALUE',
      passActive: false,
      totalCashbackPaise: 15_000,
      installmentsPaise: [3_000, 3_000, 3_000, 3_000, 3_000],
      ridesRemaining: 5,
      usedPaise: 0,
      status: 'active',
      installmentsUsed: 0,
      nextInstallmentPaise: 3_000,
    });
    expect(h.wallets.rows).toHaveLength(1);
    expect(h.grants.rows).toHaveLength(1);
    expect(h.grants.rows[0]).toMatchObject({
      audience: 'customer',
      subjectId: CUSTOMER,
      ruleCode: 'CASHBACK_NOPASS_VALUE',
      periodKey: '2026-12',
      rewardType: 'cashback_paise',
      rewardValuePaise: 15_000,
      maxRides: 5,
      status: 'issued',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.customerCashback.unlocked' }),
    );
    expect(h.rewardsRealtime.publishCustomer).toHaveBeenCalledWith(
      COMPANY,
      CUSTOMER,
      'savings.unlocked',
      expect.objectContaining({
        tierCode: 'CASHBACK_NOPASS_VALUE',
        totalCashbackPaise: 15_000,
        deepLink: 'wheelhouse://rewards',
      }),
      NOW,
    );
    expect(h.rewardsPush.sendToCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        customerId: CUSTOMER,
        event: 'savings.unlocked',
        deepLink: 'wheelhouse://rewards',
      }),
    );
  });

  it('uses per-ride pass-active snapshots for the pass tier and fallback', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedActivePass(h);
    await seedRides(h, 10, { farePaise: 13_000, passActive: true });
    const passSnapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(passSnapshot.currentTier).toMatchObject({
      code: 'CASHBACK_PASS_VALUE',
      rewardValuePaise: 25_000,
    });
    expect(passSnapshot.wallet).toMatchObject({
      passActive: true,
      totalCashbackPaise: 25_000,
      installmentsPaise: [5_000, 5_000, 5_000, 5_000, 5_000],
    });

    const h2 = buildHarness();
    await seedProgram(h2);
    await seedActivePass(h2);
    await seedRides(h2, 10, { farePaise: 13_000, passActive: false });
    const noPassSnapshot = await h2.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(noPassSnapshot.passActive).toBe(true);
    expect(noPassSnapshot.currentTier).toMatchObject({
      code: 'CASHBACK_NOPASS_VALUE',
      rewardValuePaise: 15_000,
    });

    const h3 = buildHarness();
    await seedProgram(h3);
    await seedActivePass(h3);
    await seedRides(h3, 10, { farePaise: 5_000, passActive: true });
    const passAny = await h3.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(passAny.currentTier).toMatchObject({
      code: 'CASHBACK_PASS_ANY',
      rewardValuePaise: 15_000,
    });
    expect(passAny.wallet?.installmentsPaise).toEqual([3_000, 3_000, 3_000, 3_000, 3_000]);
  });

  it('reports next tier progress before unlock without fabricating a wallet', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedActivePass(h);
    await seedRides(h, 9, { farePaise: 13_000, passActive: true });
    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot.currentTier).toBeUndefined();
    expect(snapshot.nextTier).toMatchObject({
      code: 'CASHBACK_PASS_VALUE',
      eligible: false,
      current: false,
      qualifyingRides: 9,
      ridesNeeded: 1,
    });
    expect(snapshot.wallet).toBeUndefined();
    expect(snapshot.nextRideCashbackPaise).toBe(0);
    expect(snapshot.totalPotentialCashbackPaise).toBe(0);
    expect(h.wallets.rows).toHaveLength(0);
    expect(h.grants.rows).toHaveLength(0);
  });

  it('gives rides 1-10 zero cashback and applies installments strictly on rides 11-15', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 9, { farePaise: 13_000, passActive: false });

    // Before ride 10 completes: no cashback preview or reservation.
    expect(
      (
        await h.service.previewForRide({
          companyId: COMPANY,
          customerId: CUSTOMER,
          farePaise: 20_000,
          now: NOW,
        })
      ).cashbackAppliedPaise,
    ).toBe(0);
    expect(
      (
        await h.service.reserveForRide({
          companyId: COMPANY,
          customerId: CUSTOMER,
          rideId: 'ride_10',
          farePaise: 20_000,
          now: NOW,
        })
      ).cashbackAppliedPaise,
    ).toBe(0);
    expect(h.wallets.rows).toHaveLength(0);

    // Ride 10 completes -> wallet unlocks for rides 11-15 only.
    await seedRides(h, 1, { farePaise: 13_000, passActive: false, startIndex: 9 });
    const applied = [];
    for (let i = 0; i < 6; i += 1) {
      applied.push(
        await h.service.reserveForRide({
          companyId: COMPANY,
          customerId: CUSTOMER,
          rideId: `cashback_ride_${i + 11}`,
          farePaise: 20_000,
          now: NOW,
        }),
      );
    }
    expect(applied.slice(0, 5).map((entry) => entry.cashbackAppliedPaise)).toEqual([
      3_000, 3_000, 3_000, 3_000, 3_000,
    ]);
    expect(applied[5]).toMatchObject({ cashbackAppliedPaise: 0, savingsLines: [] });
    expect(applied[0].savingsLines[0]).toMatchObject({
      code: 'MONTHLY_CASHBACK',
      amountPaise: 3_000,
      walletId: expect.stringMatching(/^ccw_/),
      monthKey: '2026-12',
      installmentIndex: 0,
    });
    expect(h.rewardsRealtime.publishCustomer).toHaveBeenCalledWith(
      COMPANY,
      CUSTOMER,
      'savings.cashback_applied',
      expect.objectContaining({
        rideId: 'cashback_ride_11',
        amountPaise: 3_000,
        installmentIndex: 0,
      }),
      NOW,
    );

    const walletAfterReserve = h.wallets.rows[0];
    expect(walletAfterReserve).toMatchObject({
      ridesRemaining: 0,
      usedPaise: 0,
      status: 'exhausted',
    });
    expect(walletAfterReserve.redemptions).toHaveLength(5);

    const redeemed = await h.service.redeemForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'cashback_ride_11',
      now: NOW,
    });
    expect(redeemed).toMatchObject({
      reversed: false,
      amountPaise: 3_000,
      walletId: walletAfterReserve.walletId,
    });
    const replay = await h.service.redeemForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'cashback_ride_11',
      now: NOW,
    });
    expect(replay).toMatchObject({ replayed: true, amountPaise: 3_000 });
    expect(h.wallets.rows[0]).toMatchObject({
      usedPaise: 3_000,
      ridesRemaining: 0,
      status: 'exhausted',
    });
    expect(h.grants.rows[0].status).toBe('used');

    const preview = await h.service.previewForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      farePaise: 15_000,
      now: NOW,
    });
    expect(preview.cashbackAppliedPaise).toBe(0);
    expect(preview.savingsLines).toEqual([]);
  });

  it('excludes non-settled, zero-fare and test rides from qualification', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 9, { farePaise: 13_000, passActive: false });
    await seedRides(h, 1, { farePaise: 13_000, passActive: false, paymentStatus: 'pending', startIndex: 9 });
    await seedRides(h, 1, { farePaise: 13_000, passActive: false, isTest: true, startIndex: 10 });
    await seedRides(h, 1, { farePaise: 0, passActive: false, startIndex: 11 });

    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot.ridesCount).toBe(9);
    expect(snapshot.wallet).toBeUndefined();
    expect(h.wallets.rows).toHaveLength(0);
  });

  it('releases reservations on cancellation and reverses redeemed cashback on refund', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });

    const reserved = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_cancel_1',
      farePaise: 20_000,
      now: NOW,
    });
    expect(reserved.cashbackAppliedPaise).toBe(3_000);
    expect(h.wallets.rows[0]).toMatchObject({ ridesRemaining: 4, status: 'active' });

    const released = await h.service.reverseRideCashback({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_cancel_1',
      reason: 'cancel:changed_plan',
      now: NOW,
    });
    expect(released).toMatchObject({ reversed: true, amountPaise: 3_000 });
    expect(h.wallets.rows[0]).toMatchObject({
      usedPaise: 0,
      ridesRemaining: 5,
      status: 'active',
    });
    expect(h.wallets.rows[0].redemptions[0].status).toBe('reversed');

    await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_refund_1',
      farePaise: 20_000,
      now: NOW,
    });
    await h.service.redeemForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_refund_1',
      now: NOW,
    });
    expect(h.wallets.rows[0].usedPaise).toBe(3_000);

    await seedRides(h, 1, {
      farePaise: 13_000,
      passActive: false,
      customerId: CUSTOMER,
      startIndex: 99,
    });
    const reversed = await h.service.reverseRideCashback({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_refund_1',
      reason: 'dispute_refund',
      now: NOW,
    });
    expect(reversed).toMatchObject({ reversed: true, amountPaise: 3_000 });
    expect(h.wallets.rows[0]).toMatchObject({ usedPaise: 0, status: 'active' });
    expect(h.wallets.rows[0].ridesRemaining).toBeGreaterThanOrEqual(4);
  });

  it('settles unused cashback at month end only when settlement is explicitly enabled', async () => {
    const h = buildHarness();
    await seedProgram(h, { settleRemainderAtMonthEnd: true });
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });
    await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_settle_1',
      farePaise: 20_000,
      now: NOW,
    });
    await h.service.redeemForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_settle_1',
      now: NOW,
    });

    const reconciled = await h.service.runReconciliation(NEXT_MONTH);
    expect(reconciled).toMatchObject({ settledWallets: 1, expiredWallets: 0 });
    expect(h.wallets.rows[0]).toMatchObject({
      monthKey: '2026-12',
      status: 'settled',
      usedPaise: 3_000,
      settledPaise: 12_000,
      ridesRemaining: 0,
    });
    expect(h.grants.rows[0].status).toBe('used');

    const history = await h.service.getCashbackHistory(CUSTOMER_PRINCIPAL, { page: 1, limit: 10 }, NEXT_MONTH);
    expect(history).toMatchObject({
      total: 1,
      usedTotalPaise: 3_000,
      settledTotalPaise: 12_000,
      savedTotalPaise: 15_000,
    });
    expect(history.items[0]).toMatchObject({
      monthKey: '2026-12',
      status: 'settled',
      settledPaise: 12_000,
      settledAt: NEXT_MONTH.toISOString(),
    });
  });

  it('expires unused cashback at month end by default with no cash payout', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });
    await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);

    const reconciled = await h.service.runReconciliation(NEXT_MONTH);
    expect(reconciled).toMatchObject({ settledWallets: 0, expiredWallets: 1 });
    expect(h.wallets.rows[0]).toMatchObject({
      status: 'expired',
      usedPaise: 0,
      settledPaise: 0,
      ridesRemaining: 0,
    });
    expect(h.grants.rows[0].status).toBe('expired');
  });

  it('stops new cashback grants cleanly when the monthly cashback budget cap is hit', async () => {
    const h = buildHarness();
    await seedProgram(h, { monthlyCashbackBudgetCapPaise: 10_000 });
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });

    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot.currentTier).toMatchObject({ code: 'CASHBACK_NOPASS_VALUE' });
    expect(snapshot.wallet).toBeUndefined();
    expect(snapshot.nextRideCashbackPaise).toBe(0);
    expect(h.wallets.rows).toHaveLength(0);
    expect(h.grants.rows).toHaveLength(0);
    expect(h.metrics.inc).toHaveBeenCalledWith('rewards_grants_capped_total', {
      type: 'cashback_paise',
      rule: 'CASHBACK_NOPASS_VALUE',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.customerCashback.capped' }),
    );
  });

  it('auto-computes the cashback cap as 35% of gross monthly commission when no override is set', async () => {
    const h = buildHarness();
    await seedProgram(h, { monthlyCashbackBudgetCapPaise: 0 });
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });
    // Gross commission ₹400 (40,000 paise) -> 35% cap = 14,000 < 15,000 required.
    await h.rideFinancials.create({
      companyId: COMPANY,
      rideId: 'fin_1',
      completedAt: NOW,
      commissionPaise: 40_000,
    });
    expect((await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW)).wallet).toBeUndefined();
    expect(h.wallets.rows).toHaveLength(0);

    // Gross commission rises to ₹500 (50,000 paise) -> 35% cap = 17,500 >= 15,000.
    await h.rideFinancials.create({
      companyId: COMPANY,
      rideId: 'fin_2',
      completedAt: NOW,
      commissionPaise: 10_000,
    });
    const unlocked = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(unlocked.wallet).toMatchObject({
      tierCode: 'CASHBACK_NOPASS_VALUE',
      totalCashbackPaise: 15_000,
    });
    expect(h.wallets.rows).toHaveLength(1);
  });

  it('reconciler grants missed unlocks idempotently', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRides(h, 10, { farePaise: 13_000, passActive: false });
    await seedRides(h, 9, { farePaise: 13_000, passActive: false, customerId: 'cust_2' });

    const first = await h.service.runReconciliation(NOW);
    expect(first).toMatchObject({ settledWallets: 0, expiredWallets: 0, evaluatedCustomers: 1 });
    expect(h.wallets.rows).toHaveLength(1);
    expect(h.wallets.rows[0]).toMatchObject({ customerId: CUSTOMER, totalCashbackPaise: 15_000 });
    expect(h.grants.rows).toHaveLength(1);

    const second = await h.service.runReconciliation(NOW);
    expect(second.evaluatedCustomers).toBe(1);
    expect(h.wallets.rows).toHaveLength(1);
    expect(h.grants.rows).toHaveLength(1);
  });

  it('paginates wallet history newest month first and sums saved totals', async () => {
    const h = buildHarness();
    await h.wallets.create({
      walletId: 'ccw_nov',
      companyId: COMPANY,
      customerId: CUSTOMER,
      monthKey: '2026-11',
      passActive: false,
      maxRides: 5,
      totalCashbackPaise: 10_000,
      installmentsPaise: [2_000, 2_000, 2_000, 2_000, 2_000],
      ridesRemaining: 0,
      usedPaise: 4_000,
      settledPaise: 6_000,
      status: 'settled',
      redemptions: [],
      version: 2,
    });
    await h.wallets.create({
      walletId: 'ccw_dec',
      companyId: COMPANY,
      customerId: CUSTOMER,
      monthKey: '2026-12',
      passActive: false,
      maxRides: 5,
      totalCashbackPaise: 15_000,
      installmentsPaise: [3_000, 3_000, 3_000, 3_000, 3_000],
      ridesRemaining: 4,
      usedPaise: 3_000,
      settledPaise: 0,
      status: 'active',
      redemptions: [{ rideId: 'rd_1', amountPaise: 3_000, status: 'redeemed' }],
      version: 2,
    });
    await h.wallets.create({
      walletId: 'ccw_other',
      companyId: COMPANY,
      customerId: 'cust_2',
      monthKey: '2026-12',
      passActive: false,
      maxRides: 5,
      totalCashbackPaise: 10_000,
      installmentsPaise: [2_000, 2_000, 2_000, 2_000, 2_000],
      ridesRemaining: 5,
      usedPaise: 0,
      settledPaise: 0,
      status: 'active',
      redemptions: [],
      version: 0,
    });

    const page1 = await h.service.getCashbackHistory(CUSTOMER_PRINCIPAL, { page: 1, limit: 1 }, NOW);
    expect(page1).toMatchObject({
      total: 2,
      page: 1,
      limit: 1,
      usedTotalPaise: 7_000,
      settledTotalPaise: 6_000,
      savedTotalPaise: 13_000,
    });
    expect(page1.items.map((item) => item.walletId)).toEqual(['ccw_dec']);

    const page2 = await h.service.getCashbackHistory(CUSTOMER_PRINCIPAL, { page: 2, limit: 1 }, NOW);
    expect(page2.items.map((item) => item.walletId)).toEqual(['ccw_nov']);
  });

  it('stops new legacy cashback grants/reservations when v3 discount cutover flags are enabled', async () => {
    const previousDiscount = process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED;
    const previousReadOnly = process.env.REWARDS_LEGACY_CASHBACK_READONLY;
    process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED = 'true';
    process.env.REWARDS_LEGACY_CASHBACK_READONLY = 'true';
    try {
      const h = buildHarness();
      await seedProgram(h);
      await seedRides(h, 10, { farePaise: 13_000, passActive: false });
      const preview = await h.service.previewForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        farePaise: 20_000,
        now: NOW,
      });
      expect(preview).toMatchObject({ cashbackAppliedPaise: 0, savingsLines: [] });
      const reserve = await h.service.reserveForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        rideId: 'ride_legacy_blocked',
        farePaise: 20_000,
        now: NOW,
      });
      expect(reserve).toMatchObject({ cashbackAppliedPaise: 0, savingsLines: [] });
      const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
      expect(snapshot.wallet).toBeUndefined();
      expect(h.wallets.rows).toHaveLength(0);
    } finally {
      if (previousDiscount === undefined) delete process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED;
      else process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED = previousDiscount;
      if (previousReadOnly === undefined) delete process.env.REWARDS_LEGACY_CASHBACK_READONLY;
      else process.env.REWARDS_LEGACY_CASHBACK_READONLY = previousReadOnly;
    }
  });
});
