import { CustomerDiscountService } from './customer-discount.service';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST
const COMPANY = 'comp_a';
const CUSTOMER = 'cust_1';
const CUSTOMER_PRINCIPAL = { companyId: COMPANY, customerId: CUSTOMER } as any;

function buildHarness() {
  const usages = new RewardFakeModel([], {
    uniqueIndexes: [
      { name: 'ux_customer_discount_usages_month', fields: ['companyId', 'customerId', 'monthKey'] },
    ],
  });
  const programs = new RewardFakeModel();
  const rides = new RewardFakeModel();
  const passes = new RewardFakeModel();
  const audit = { write: jest.fn(async () => undefined) };
  const rewardsRealtime = {
    publishCustomer: jest.fn(async () => ({ published: true })),
  };
  const service = new CustomerDiscountService(
    usages as any,
    programs as any,
    rides as any,
    passes as any,
    audit as any,
    rewardsRealtime as any,
  );
  return { service, usages, programs, rides, passes, audit, rewardsRealtime };
}

async function seedProgram(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  await h.programs.create({
    programId: 'rprog_1',
    companyId: COMPANY,
    code: 'WHEELHOUSE_REWARDS_V1',
    name: 'Kwiqdo Rewards',
    status: 'active',
    active: true,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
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
    ...overrides,
  });
}

async function seedPass(h: ReturnType<typeof buildHarness>) {
  await h.passes.create({
    passId: 'ps_1',
    companyId: COMPANY,
    customerId: CUSTOMER,
    status: 'active',
    isActive: true,
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
    periodEnd: new Date('2027-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  });
}

async function seedCompletedRide(
  h: ReturnType<typeof buildHarness>,
  input: {
    rideId: string;
    farePaise?: number;
    paymentStatus?: string;
    status?: string;
    isTest?: boolean;
    completedAt?: Date;
  },
) {
  await h.rides.create({
    rideId: input.rideId,
    companyId: COMPANY,
    customerId: CUSTOMER,
    status: input.status ?? 'completed',
    paymentStatus: input.paymentStatus ?? 'paid',
    isTest: input.isTest === true,
    completedAt: input.completedAt ?? NOW,
    passActive: false,
    fareSnapshot: { totalChargePaise: input.farePaise ?? 15_000 },
  });
}

describe('CustomerDiscountService (v3 instant ride discounts)', () => {
  it('previews and reserves no-pass 5% on rides 1, 3, 5 with caps', async () => {
    const h = buildHarness();
    await seedProgram(h);

    const preview1 = await h.service.previewForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      farePaise: 15_000,
      now: NOW,
    });
    expect(preview1).toMatchObject({
      discountAppliedPaise: 750,
      passActive: false,
      rideOrdinal: 1,
      ruleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
      monthlyCapPaise: 19_900,
      monthlyRemainingPaise: 19_150,
      eligible: true,
    });
    expect(preview1.savingsLines[0]).toMatchObject({
      code: 'RIDE_DISCOUNT',
      amountPaise: 750,
      source: 'customer_ride_discount',
      rideOrdinal: 1,
      monthKey: '2026-12',
    });

    const r1 = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      farePaise: 15_000,
      now: NOW,
    });
    expect(r1).toMatchObject({ discountAppliedPaise: 750, rideOrdinal: 1, eligible: true });
    const replay = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      farePaise: 15_000,
      now: NOW,
    });
    expect(replay).toMatchObject({ discountAppliedPaise: 750, replayed: true });

    const r2 = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_2',
      farePaise: 15_000,
      now: NOW,
    });
    expect(r2).toMatchObject({ discountAppliedPaise: 0, rideOrdinal: 2, eligible: false });
    const r3 = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_3',
      farePaise: 15_000,
      now: NOW,
    });
    expect(r3).toMatchObject({ discountAppliedPaise: 750, rideOrdinal: 3, eligible: true });

    // Per-ride cap: 5% of ₹1,000 = ₹50 but capped at ₹30.
    const r4 = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_4',
      farePaise: 100_000,
      now: NOW,
    });
    expect(r4).toMatchObject({ discountAppliedPaise: 0, rideOrdinal: 4, eligible: false });

    // Fresh customer for the capped ride-5 check.
    const h2 = buildHarness();
    await seedProgram(h2);
    for (let i = 0; i < 4; i += 1) {
      await h2.service.reserveForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        rideId: `r_${i + 1}`,
        farePaise: 15_000,
        now: NOW,
      });
    }
    const ride5 = await h2.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'r_5',
      farePaise: 100_000,
      now: NOW,
    });
    expect(ride5).toMatchObject({ discountAppliedPaise: 3000, rideOrdinal: 5, eligible: true });
  });

  it('applies pass 10% every ride with ₹50/ride and ₹399/month caps', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedPass(h);

    const first = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_1',
      farePaise: 15_000,
      now: NOW,
    });
    expect(first).toMatchObject({
      discountAppliedPaise: 1500,
      passActive: true,
      rateBps: 1000,
      monthlyCapPaise: 39_900,
      eligible: true,
    });
    const second = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_2',
      farePaise: 15_000,
      now: NOW,
    });
    expect(second.discountAppliedPaise).toBe(1500);

    // 10% of ₹1,000 = ₹100 but capped at ₹50.
    const capped = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_3',
      farePaise: 100_000,
      now: NOW,
    });
    expect(capped.discountAppliedPaise).toBe(5000);

    // Drive monthly reserved total near ₹500 cap (currently 1500+1500+5000 = 8000).
    let appliedTotal = 1500 + 1500 + 5000;
    for (let i = 4; i <= 7; i += 1) {
      const res = await h.service.reserveForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        rideId: `p_${i}`,
        farePaise: 100_000,
        now: NOW,
      });
      expect(res.discountAppliedPaise).toBe(5000);
      appliedTotal += 5000;
    }
    expect(appliedTotal).toBe(28_000);
    const eighth = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_8',
      farePaise: 100_000,
      now: NOW,
    });
    expect(eighth.discountAppliedPaise).toBe(5000);
    appliedTotal += 5000; // 33,000
    const ninth = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_9',
      farePaise: 100_000,
      now: NOW,
    });
    expect(ninth.discountAppliedPaise).toBe(5000); // 38,000
    const tenth = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_10',
      farePaise: 100_000,
      now: NOW,
    });
    expect(tenth.discountAppliedPaise).toBe(1900); // remaining ₹399 - ₹380 = ₹19
    const eleventh = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'p_11',
      farePaise: 100_000,
      now: NOW,
    });
    expect(eleventh.discountAppliedPaise).toBe(0);
  });

  it('commits reserved discount on completion and reverses on cancel/refund', async () => {
    const h = buildHarness();
    await seedProgram(h);

    await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      farePaise: 15_000,
      now: NOW,
    });
    await seedCompletedRide(h, { rideId: 'ride_1' });
    await h.service.handleRideCompleted({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      completedAt: NOW,
      now: NOW,
    });
    expect(h.usages.rows[0]).toMatchObject({
      usedPaise: 750,
      reservedPaise: 0,
      entries: [expect.objectContaining({ rideId: 'ride_1', status: 'applied', appliedPaise: 750 })],
    });

    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot).toMatchObject({
      completedRides: 1,
      nextRideOrdinal: 2,
      nextRideEligible: false,
      nextEligibleRideOrdinal: 3,
      monthlyCapPaise: 19_900,
      monthlyUsedPaise: 750,
      monthlyReservedPaise: 0,
      monthlyRemainingPaise: 19_150,
    });
    expect(snapshot.recentEntries[0]).toMatchObject({ rideId: 'ride_1', status: 'applied' });

    // Ride 3 is next eligible after completed ride 1 + reserved ride 2 (no discount).
    await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_2',
      farePaise: 15_000,
      now: NOW,
    });
    const ride3 = await h.service.reserveForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_3',
      farePaise: 15_000,
      now: NOW,
    });
    expect(ride3).toMatchObject({ discountAppliedPaise: 750, rideOrdinal: 3 });

    // Cancelling a reserved ride releases its reserved cap.
    const reversedReserved = await h.service.reverseRideDiscount({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_3',
      reason: 'cancel:changed_plan',
      now: NOW,
    });
    expect(reversedReserved).toMatchObject({ reversed: true, amountPaise: 750 });
    expect(h.usages.rows[0]).toMatchObject({ usedPaise: 750, reservedPaise: 0 });

    // Refund of an applied ride reverses used cap.
    const reversedApplied = await h.service.reverseRideDiscount({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      reason: 'dispute_refund',
      now: NOW,
    });
    expect(reversedApplied).toMatchObject({ reversed: true, amountPaise: 750 });
    expect(h.usages.rows[0]).toMatchObject({ usedPaise: 0, reservedPaise: 0 });

    const replay = await h.service.reverseRideDiscount({
      companyId: COMPANY,
      customerId: CUSTOMER,
      rideId: 'ride_1',
      now: NOW,
    });
    expect(replay).toMatchObject({ reversed: false, replayed: true });
  });

  it('counts only completed payment-settled non-test non-zero rides in the sequence', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedCompletedRide(h, { rideId: 'ok_1' });
    await seedCompletedRide(h, { rideId: 'pending_1', paymentStatus: 'pending' });
    await seedCompletedRide(h, { rideId: 'test_1', isTest: true });
    await seedCompletedRide(h, { rideId: 'zero_1', farePaise: 0 });
    await seedCompletedRide(h, { rideId: 'cancelled_1', status: 'cancelled_by_customer' });

    const snapshot = await h.service.getSnapshot(CUSTOMER_PRINCIPAL, NOW);
    expect(snapshot).toMatchObject({
      completedRides: 1,
      nextRideOrdinal: 2,
      nextRideEligible: false,
      nextEligibleRideOrdinal: 3,
    });
    const preview = await h.service.previewForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      farePaise: 15_000,
      now: NOW,
    });
    expect(preview.rideOrdinal).toBe(2);
    expect(preview.discountAppliedPaise).toBe(0);

    // Two completed rides -> next is ride 3 (eligible).
    await seedCompletedRide(h, { rideId: 'ok_2' });
    const ride3 = await h.service.previewForRide({
      companyId: COMPANY,
      customerId: CUSTOMER,
      farePaise: 15_000,
      now: NOW,
    });
    expect(ride3).toMatchObject({ rideOrdinal: 3, discountAppliedPaise: 750, eligible: true });
  });

  it('returns empty discounts when the program is inactive and paginates history', async () => {
    const h = buildHarness();
    await seedProgram(h, { status: 'paused', active: false });
    expect(
      await h.service.previewForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        farePaise: 15_000,
        now: NOW,
      }),
    ).toMatchObject({ discountAppliedPaise: 0, eligible: false });

    const h2 = buildHarness();
    await seedProgram(h2);
    for (let i = 1; i <= 3; i += 1) {
      await h2.service.reserveForRide({
        companyId: COMPANY,
        customerId: CUSTOMER,
        rideId: `h_${i}`,
        farePaise: 15_000,
        now: new Date(NOW.getTime() + i * 1000),
      });
    }
    const page1 = await h2.service.getDiscountHistory(CUSTOMER_PRINCIPAL, { page: 1, limit: 2 }, NOW);
    expect(page1).toMatchObject({ total: 3, page: 1, limit: 2, appliedTotalPaise: 0 });
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0].rideId).toBe('h_3');
    const page2 = await h2.service.getDiscountHistory(CUSTOMER_PRINCIPAL, { page: 2, limit: 2 }, NOW);
    expect(page2.items.map((item) => item.rideId)).toEqual(['h_1']);
  });
});
