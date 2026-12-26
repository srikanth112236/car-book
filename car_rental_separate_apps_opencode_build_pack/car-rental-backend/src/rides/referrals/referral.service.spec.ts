import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RideReferralService } from './referral.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const T0 = new Date('2026-12-01T05:00:00.000Z'); // Dec 1 10:30 IST
const ENV = {
  RIDES_ENABLED: 'true',
  RIDES_REFERRALS_ENABLED: 'true',
} as NodeJS.ProcessEnv;

function buildHarness() {
  const codes = createInMemoryModel({
    name: 'referral_codes',
    unique: [
      { fields: ['codeId'] },
      { fields: ['companyId', 'code'] },
      { fields: ['companyId', 'ownerType', 'ownerId'] },
    ],
  });
  const events = createInMemoryModel({
    name: 'referral_events',
    unique: [
      { fields: ['eventId'] },
      { fields: ['companyId', 'refereeType', 'refereeId'] },
    ],
  });
  const financials = createInMemoryModel({
    name: 'ride_financials',
    unique: [{ fields: ['rideId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ fields: ['companyId', 'rideId'] }],
  });
  const deliveryJobs = createInMemoryModel({
    name: 'deliveryjobs',
    unique: [{ fields: ['companyId', 'jobId'] }],
  });
  const kyc = createInMemoryModel({
    name: 'captain_kyc_records',
    unique: [{ fields: ['companyId', 'captainId'] }],
  });
  const fraudEvents = createInMemoryModel({
    name: 'deliveryfraudevents',
    unique: [{ fields: ['eventId'] }],
  });
  const riders = createInMemoryModel({
    name: 'riders',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const referrals = new RideReferralService(
    codes.model,
    events.model,
    financials.model,
    ledger,
    audit as any,
    rides.model,
    deliveryJobs.model,
    kyc.model,
    fraudEvents.model,
    riders.model,
  );
  return {
    referrals,
    ledger,
    codes,
    events,
    financials,
    entries,
    audit,
    rides,
    deliveryJobs,
    kyc,
    fraudEvents,
    riders,
  };
}

async function seedCaptainTrips(
  h: ReturnType<typeof buildHarness>,
  riderId: string,
  count: number,
  from: Date,
  startIndex = 0,
  overrides: Record<string, any> = {},
) {
  for (let i = 0; i < count; i += 1) {
    const idx = startIndex + i;
    const completedAt = new Date(from.getTime() + (i + 1) * 3600_000);
    const rideId = `rd_${riderId}_${idx}`;
    const farePaise = overrides.farePaise ?? 20_000;
    await h.financials.model.create({
      rideId,
      companyId: 'comp_a',
      riderId,
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: farePaise,
      completedAt,
    });
    await h.rides.model.create({
      rideId,
      companyId: 'comp_a',
      customerId: `cust_${idx}`,
      status: overrides.status ?? 'completed',
      paymentStatus: overrides.paymentStatus ?? 'paid',
      isTest: overrides.isTest === true,
      completedAt,
      assignment: { riderId },
      fareSnapshot: { totalChargePaise: farePaise },
      distanceKm: 5,
      drop: {
        lat: 17.4 + idx * 0.01,
        lng: 78.4 + idx * 0.01,
        pincode: `5000${String(idx).padStart(2, '0')}`,
      },
    });
  }
}

describe('RideReferralService (P1.2)', () => {
  it('auto-creates a stable code with deep link and share payload', async () => {
    const h = buildHarness();
    const first = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    const second = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    expect(first.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(second.code).toBe(first.code);
    expect(first.deepLink).toBe(`wheelhouse-captain://invite?code=${first.code}`);
    expect(first.share.code).toBe(first.code);
    expect(first.invitedCount).toBe(0);
    expect(h.codes.rows).toHaveLength(1);
  });

  it('rewards referrer and referee exactly once when the captain qualifies', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    const applied = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_new' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    expect(applied).toMatchObject({ status: 'pending', relation: 'referee' });

    await seedCaptainTrips(h, 'cap_new', 1, T0);
    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 4 * 3600_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('pending');
    expect(summary.events[0].qualificationProgress).toBe(1);

    // Only 2 more qualifying trips are needed with the Phase 8 default (3 trips).
    await seedCaptainTrips(h, 'cap_new', 2, new Date(T0.getTime() + 4 * 3600_000), 1);
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 12 * 3600_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('rewarded');
    expect(summary.rewardedCount).toBe(1);
    expect(summary.totalRewardedPaise).toBe(20_000);
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(20_000);
    expect((await h.ledger.getBalance('comp_a', 'cap_new')).payablePaise).toBe(10_000);

    const replay = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 13 * 3600_000), env: ENV },
    );
    expect(replay.events[0].status).toBe('rewarded');
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(20_000);
    expect(h.entries.rows.filter((row: any) => row.referenceType === 'referral')).toHaveLength(2);
  });

  it('blocks self-referral, duplicate device and duplicate referee replays', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_ref' },
        { code: referrer.code },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'SELF_REFERRAL_BLOCKED' }) });

    const first = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_new' },
      { code: referrer.code, deviceFingerprint: 'device-xyz' },
      { now: T0, env: ENV },
    );
    const replay = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_new' },
      { code: referrer.code, deviceFingerprint: 'device-xyz' },
      { now: T0, env: ENV },
    );
    expect(replay.eventId).toBe(first.eventId);
    expect(replay.replayed).toBe(true);
    expect(h.events.rows).toHaveLength(1);
    // Raw fingerprint must never be stored.
    expect(h.events.rows[0].deviceFingerprintHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h.events.rows[0])).not.toContain('device-xyz');

    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_other' },
        { code: referrer.code, deviceFingerprint: 'device-xyz' },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'DUPLICATE_DEVICE_BLOCKED' }) });
  });

  it('enforces the per-referrer monthly cap', async () => {
    const h = buildHarness();
    const env = { ...ENV, RIDE_REFERRAL_MAX_PER_MONTH: '1' } as NodeJS.ProcessEnv;
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_1' },
      { code: referrer.code },
      { now: T0, env },
    );
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_2' },
        { code: referrer.code },
        { now: T0, env },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'REFERRAL_CAP_EXCEEDED' }) });
  });

  it('qualifies a customer referee after the first completed paid ride', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env: ENV },
    );
    const applied = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_new' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    expect(applied.status).toBe('pending');

    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env: ENV },
    );
    expect(summary.events[0].status).toBe('pending');

    await h.financials.model.create({
      rideId: 'rd_cust_1',
      companyId: 'comp_a',
      customerId: 'cust_new',
      riderId: 'cap_someone',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7500,
      completedAt: new Date(T0.getTime() + 3600_000),
    });
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: new Date(T0.getTime() + 7200_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('rewarded');
    expect(summary.events[0].referrerRewardPaise).toBe(10_000);
    expect(summary.events[0].refereeRewardPaise).toBe(10_000);
    expect(summary.totalRewardedPaise).toBe(10_000);
    // Customer rewards do not touch the rider ledger.
    expect(h.entries.rows.filter((row: any) => row.referenceType === 'referral')).toHaveLength(0);
    expect(h.events.rows[0].referrerRewardedAt).toBeDefined();
    expect(h.events.rows[0].refereeRewardedAt).toBeDefined();
  });

  it('rejects captain qualification after the window expires', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_late' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    await seedCaptainTrips(h, 'cap_late', 5, new Date(T0.getTime() + 40 * 86_400_000));
    const summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 41 * 86_400_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('rejected');
    expect(summary.events[0].rejectionReason).toBe('QUALIFICATION_WINDOW_EXPIRED');
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(0);
  });

  it('counts only qualifying Rs60+ rides and Rs100+ parcels toward the 3-trip unlock', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_sub' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    // Below threshold, test, and non-qualifying trips must not progress.
    await seedCaptainTrips(h, 'cap_sub', 1, T0, 0, { farePaise: 5_999 });
    await seedCaptainTrips(h, 'cap_sub', 1, new Date(T0.getTime() + 2 * 3600_000), 1, { farePaise: 6_000 });
    await seedCaptainTrips(h, 'cap_sub', 1, new Date(T0.getTime() + 4 * 3600_000), 2, { isTest: true });

    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 6 * 3600_000), env: ENV },
    );
    expect(summary.events[0]).toMatchObject({ status: 'pending', qualificationProgress: 1 });
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(0);

    await seedCaptainTrips(h, 'cap_sub', 1, new Date(T0.getTime() + 7 * 3600_000), 3, { farePaise: 6_000 });
    await h.deliveryJobs.model.create({
      jobId: 'job_parcel_1',
      companyId: 'comp_a',
      status: 'delivered',
      deliveredAt: new Date(T0.getTime() + 9 * 3600_000),
      assignment: { riderId: 'cap_sub' },
      paymentStatus: 'paid',
      pricingSnapshot: { total: 100 },
      drop: { pincode: '500099' },
    });
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 12 * 3600_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('rewarded');
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(20_000);
    expect((await h.ledger.getBalance('comp_a', 'cap_sub')).payablePaise).toBe(10_000);
  });

  it('does not unlock captain referrals on repeated same-destination trips', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_same_drop' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    const seedRide = async (rideId: string, pincode: string, index: number) => {
      const completedAt = new Date(T0.getTime() + (index + 1) * 3600_000);
      await h.rides.model.create({
        rideId,
        companyId: 'comp_a',
        customerId: `cust_${index}`,
        status: 'completed',
        paymentStatus: 'paid',
        completedAt,
        assignment: { riderId: 'cap_same_drop' },
        fareSnapshot: { totalChargePaise: 20_000 },
        distanceKm: 5,
        drop: { pincode },
      });
    };
    await seedRide('rd_same_1', '500001', 0);
    await seedRide('rd_same_2', '500001', 1);
    await seedRide('rd_same_3', '500001', 2);

    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 8 * 3600_000), env: ENV },
    );
    expect(summary.events[0]).toMatchObject({ status: 'pending', qualificationProgress: 1 });
    expect((await h.ledger.getBalance('comp_a', 'cap_ref')).payablePaise).toBe(0);
    expect(
      h.fraudEvents.rows.some((row) => row.reasonCode === 'REPEATED_DESTINATION_TRIPS'),
    ).toBe(true);

    await seedRide('rd_distinct_2', '500002', 3);
    await seedRide('rd_distinct_3', '500003', 4);
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 12 * 3600_000), env: ENV },
    );
    expect(summary.events[0].status).toBe('rewarded');
  });

  it('blocks duplicate phone, payout account, address cluster and KYC bank graph links', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_one' },
      {
        code: referrer.code,
        phone: '+91 98765 43210',
        accountNumber: 'acct-xyz-123',
        address: 'Sector 17 Market',
      },
      { now: T0, env: ENV },
    );
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_two' },
        { code: referrer.code, phone: '9876543210' },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'DUPLICATE_PHONE_BLOCKED' }) });
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_three' },
        { code: referrer.code, accountNumber: 'acct-xyz-123' },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ reasonCode: 'SAME_PAYOUT_ACCOUNT_BLOCKED' }),
    });
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_four' },
        { code: referrer.code, address: 'sector 17 market' },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'ADDRESS_CLUSTER_BLOCKED' }) });

    // Same bank/UPI hash in KYC records blocks at apply time.
    await h.kyc.model.create({ companyId: 'comp_a', captainId: 'cap_ref', bankOrUpiHash: 'kyc-bank-hash' });
    await h.kyc.model.create({ companyId: 'comp_a', captainId: 'cap_five', bankOrUpiHash: 'kyc-bank-hash' });
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_five' },
        { code: referrer.code },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ reasonCode: 'SAME_PAYOUT_ACCOUNT_BLOCKED' }),
    });

    // Re-check before reward: KYC link added after apply blocks payout.
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_late' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    await h.kyc.model.create({ companyId: 'comp_a', captainId: 'cap_late', bankOrUpiHash: 'kyc-bank-hash' });
    await seedCaptainTrips(h, 'cap_late', 3, T0);
    const summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: new Date(T0.getTime() + 8 * 3600_000), env: ENV },
    );
    const late = summary.events.find((event: any) => event.eventId && event.status === 'rejected');
    expect(late).toMatchObject({ status: 'rejected', rejectionReason: 'SAME_PAYOUT_ACCOUNT_BLOCKED' });
    expect(
      h.fraudEvents.rows.some((row) => row.reasonCode === 'SAME_PAYOUT_ACCOUNT_BLOCKED'),
    ).toBe(true);
    expect(JSON.stringify(h.events.rows)).not.toContain('acct-xyz-123');
    expect(JSON.stringify(h.events.rows)).not.toContain('9876543210');
  });

  it('enforces the default max 5 paid referrals per referrer per IST month', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env: ENV },
    );
    for (let i = 1; i <= 5; i += 1) {
      await h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'customer', refereeId: `cust_cap_${i}` },
        { code: referrer.code },
        { now: T0, env: ENV },
      );
    }
    await expect(
      h.referrals.applyReferral(
        { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_cap_6' },
        { code: referrer.code },
        { now: T0, env: ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'REFERRAL_CAP_EXCEEDED' }) });
  });

  it('pauses referral rewards at the 10% monthly budget cap and resumes next IST month', async () => {
    const h = buildHarness();
    const env = {
      ...ENV,
      REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE: '500000',
      REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT: '10',
      RIDE_REFERRAL_CUSTOMER_REWARD_PAISE: '30000',
      RIDE_REFERRAL_JOINING_BONUS_PAISE: '10000',
    } as NodeJS.ProcessEnv;
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_budget_1' },
      { code: referrer.code },
      { now: T0, env },
    );
    await h.financials.model.create({
      rideId: 'rd_budget_1',
      companyId: 'comp_a',
      customerId: 'cust_budget_1',
      riderId: 'cap_someone',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7500,
      completedAt: new Date(T0.getTime() + 3600_000),
    });
    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: new Date(T0.getTime() + 2 * 3600_000), env },
    );
    expect(summary.events.find((event: any) => event.status === 'rewarded')).toBeDefined();

    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_budget_2' },
      { code: referrer.code },
      { now: new Date(T0.getTime() + 2 * 3600_000), env },
    );
    await h.financials.model.create({
      rideId: 'rd_budget_2',
      companyId: 'comp_a',
      customerId: 'cust_budget_2',
      riderId: 'cap_someone',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7500,
      completedAt: new Date(T0.getTime() + 3 * 3600_000),
    });
    const pausedNow = new Date(T0.getTime() + 4 * 3600_000);
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: pausedNow, env },
    );
    const pausedEvent = summary.events.find(
      (event: any) => event.status === 'paused' && event.pauseReason === 'REFERRAL_BUDGET_CAP_REACHED',
    );
    expect(pausedEvent).toBeDefined();
    expect(pausedEvent.rewardedAt).toBeUndefined();

    // Next IST month resets the budget window and releases the paused event.
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: new Date('2027-01-02T05:00:00.000Z'), env },
    );
    const rewardedEvents = summary.events.filter((event: any) => event.status === 'rewarded');
    expect(rewardedEvents).toHaveLength(2);
    expect(h.events.rows.filter((row) => row.status === 'rewarded')).toHaveLength(2);
  });

  it('assigns vehicle-type referral reward tiers to captain referees', async () => {
    const h = buildHarness();
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'captain', ownerId: 'cap_ref' },
      { now: T0, env: ENV },
    );
    const bike = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_bike' },
      { code: referrer.code, vehicleClass: 'BIKE' },
      { now: T0, env: ENV },
    );
    expect(bike.referrerRewardPaise).toBe(10_000);
    const auto = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_auto' },
      { code: referrer.code, vehicleType: 'AUTO' },
      { now: T0, env: ENV },
    );
    expect(auto.referrerRewardPaise).toBe(15_000);
    const cab = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_cab' },
      { code: referrer.code, vehicleClasses: ['CAB_MINI', 'CAB_SUV'] },
      { now: T0, env: ENV },
    );
    expect(cab.referrerRewardPaise).toBe(20_000);
    const envTiers = {
      ...ENV,
      RIDE_REFERRAL_BIKE_REWARD_PAISE: '12000',
      RIDE_REFERRAL_AUTO_REWARD_PAISE: '17000',
      RIDE_REFERRAL_CAB_REWARD_PAISE: '22000',
    } as NodeJS.ProcessEnv;
    const custom = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_bike_2' },
      { code: referrer.code, vehicleClass: 'BIKE_LITE' },
      { now: T0, env: envTiers },
    );
    expect(custom.referrerRewardPaise).toBe(12_000);
    await h.riders.model.create({
      companyId: 'comp_a',
      riderId: 'cap_auto_profile',
      vehicleClasses: ['AUTO'],
    });
    const fromProfile = await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'captain', refereeId: 'cap_auto_profile' },
      { code: referrer.code },
      { now: T0, env: ENV },
    );
    expect(fromProfile.referrerRewardPaise).toBe(15_000);
  });

  it('enforces the absolute referral monthly budget cap when configured', async () => {
    const h = buildHarness();
    const env = {
      ...ENV,
      RIDE_REFERRAL_CUSTOMER_REWARD_PAISE: '5000',
      RIDE_REFERRAL_JOINING_BONUS_PAISE: '5000',
      REFERRAL_MONTHLY_BUDGET_CAP_PAISE: '12000',
      REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE: '10000000',
      REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT: '10',
    } as NodeJS.ProcessEnv;
    const referrer = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: T0, env },
    );
    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_abs_1' },
      { code: referrer.code },
      { now: T0, env },
    );
    await h.financials.model.create({
      rideId: 'rd_abs_1',
      companyId: 'comp_a',
      customerId: 'cust_abs_1',
      riderId: 'cap_someone',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7500,
      completedAt: new Date(T0.getTime() + 3600_000),
    });
    let summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: new Date(T0.getTime() + 2 * 3600_000), env },
    );
    expect(summary.events.find((e: any) => e.status === 'rewarded')).toBeDefined();

    await h.referrals.applyReferral(
      { companyId: 'comp_a', refereeType: 'customer', refereeId: 'cust_abs_2' },
      { code: referrer.code },
      { now: new Date(T0.getTime() + 2 * 3600_000), env },
    );
    await h.financials.model.create({
      rideId: 'rd_abs_2',
      companyId: 'comp_a',
      customerId: 'cust_abs_2',
      riderId: 'cap_someone',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7500,
      completedAt: new Date(T0.getTime() + 3 * 3600_000),
    });
    summary = await h.referrals.getSummary(
      { companyId: 'comp_a', ownerType: 'customer', ownerId: 'cust_ref' },
      { now: new Date(T0.getTime() + 4 * 3600_000), env },
    );
    expect(
      summary.events.find(
        (e: any) => e.status === 'paused' && e.pauseReason === 'REFERRAL_BUDGET_CAP_REACHED',
      ),
    ).toBeDefined();
  });
});
