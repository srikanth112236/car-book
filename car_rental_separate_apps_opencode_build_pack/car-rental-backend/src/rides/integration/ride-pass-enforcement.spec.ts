import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { RidePassService } from '../pass/ride-pass.service';
import { resolveRidePassPlanConfig } from '../pass/ride-pass.rules';
import { RideQuotesService } from '../quotes/ride-quotes.service';
import { RideCreateService } from '../rides/ride-create.service';
import { RideCancelService } from '../rides/ride-cancel.service';
import { createInMemoryModel } from '../rides/ride-test.models';

/**
 * Local Rides Phase 6.2 pass entitlement enforcement integration: real quote,
 * create, cancel, pass and entitlement services on in-memory models.
 *
 * Covers the 40th/41st fee-waiver boundary, concurrent quote consumption
 * fail-closed, customer binding of pass-waived quotes, 2 zero-penalty
 * cancellations + third charged, pass expiry mid-ride (locked fare stays
 * waived, new quotes lose the waiver), and pass expiry between quote and create.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const DEV_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_PASS_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
};
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2', userId: 'user_2' } as any;

const ZONE = {
  zoneId: 'zone_a',
  companyId: 'comp_a',
  tier: 'tier_1',
  maxRoadKm: 60,
  active: true,
  fallbackDistanceAllowed: false,
  enabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI'],
  paymentMethods: ['online', 'cash'],
  cancellationPolicy: {
    freeWindowMinutes: 3,
    freeIfDriverNotMovedMinutes: 3,
    customerFeePaise: 500,
    driverPenaltyPaise: 200,
    noShowFeePaise: 400,
  },
};

const CARD = {
  rateCardId: 'rc_zone_a',
  version: 1,
  companyId: 'comp_a',
  zoneId: 'zone_a',
  vehicleClass: 'BIKE',
  currency: 'INR',
  baseFarePaise: 2000,
  includedKm: 2,
  perKmPaise: 900,
  perMinPaise: 100,
  minFarePaise: 2500,
  nightWindow: { start: '22:00', end: '05:00' },
  nightMultiplierBps: 12500,
  waitingFreeMinutes: 5,
  waitingPerMinPaise: 150,
  freePickupKm: 2,
  pickupPerKmPaise: 300,
  platformFeePaise: 300,
  taxPct: 0,
  active: true,
  effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
};

const REQUEST = {
  pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
  drop: { lat: 17.45, lng: 78.46, pincode: '500032' },
  vehicleClass: 'BIKE',
  paymentMode: 'online',
};

const ROUTE = {
  distanceKm: 6,
  durationMin: 10,
  straightLineKm: 5,
  approximate: false,
  source: 'provider-road',
  provider: 'test',
  basis: 'provider-road',
  fallbackUsed: false,
};

function minutesAgo(mins: number): Date {
  return new Date(NOW.getTime() - mins * 60000);
}

function setup() {
  const passes = createInMemoryModel({
    name: 'customer_passes',
    unique: [
      { name: 'ux_customer_passes_pass_id', fields: ['passId'] },
      {
        name: 'ux_customer_passes_active_customer',
        fields: ['companyId', 'customerId'],
        partialFilterExpression: { isActive: true },
      },
    ],
  });
  const usages = createInMemoryModel({
    name: 'customer_pass_usages',
    unique: [
      { name: 'ux_customer_pass_usages_usage_id', fields: ['usageId'] },
      {
        name: 'ux_customer_pass_usages_company_customer_month',
        fields: ['companyId', 'customerId', 'istMonthKey'],
      },
    ],
  });
  const quotes = createInMemoryModel({
    name: 'ride_quotes',
    unique: [{ fields: ['quoteId'] }, { fields: ['tokenHash'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const availabilities = createInMemoryModel({ name: 'rider_availability' });
  const rateCards = createInMemoryModel({ name: 'ride_ratecards' });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const gateway = new RidesPaymentProviderService();
  const entitlements = new RidePassEntitlementService(passes.model, usages.model, audit as any);
  const passService = new RidePassService(passes.model, entitlements, gateway, audit as any);
  const zones: any = {
    resolveZoneForTrip: jest.fn(async () => ({
      ok: true,
      zone: { ...ZONE },
      pickupZone: ZONE,
      dropZone: ZONE,
    })),
  };
  const distance: any = { route: jest.fn(async () => ({ ...ROUTE })) };
  const quotesService = new RideQuotesService(
    quotes.model,
    rateCards.model,
    zones,
    distance,
    entitlements,
  );
  const dispatch: any = {
    startDispatch: jest.fn(async () => ({ skipped: false, dispatchedOffers: [] })),
  };
  const createService = new RideCreateService(
    rides.model,
    quotesService,
    zones,
    dispatch,
    audit as any,
    entitlements,
  );
  const cancelService = new RideCancelService(
    rides.model,
    assignments.model,
    offers.model,
    availabilities.model,
    audit as any,
    undefined,
    undefined,
    undefined,
    undefined,
    entitlements,
  );
  return {
    passes,
    usages,
    quotes,
    rides,
    assignments,
    offers,
    availabilities,
    rateCards,
    audit,
    gateway,
    entitlements,
    passService,
    zones,
    distance,
    quotesService,
    createService,
    cancelService,
  };
}

type Harness = ReturnType<typeof setup>;

function seedActivePass(
  h: Harness,
  overrides: Record<string, any> = {},
): Record<string, any> {
  const row = {
    passId: 'ps_seed_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    planId: 'wheelhouse_pass_monthly',
    planSnapshot: { ...resolveRidePassPlanConfig({}) },
    pricePaise: 9900,
    currency: 'INR',
    status: 'active',
    autoRenew: true,
    periodStart: new Date('2026-12-21T07:00:00.000Z'),
    periodEnd: new Date('2027-01-21T07:00:00.000Z'),
    isActive: true,
    order: {},
    receipts: [],
    version: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
  h.passes.rows.push(row);
  return row;
}

async function activatePass(h: Harness, now: Date = NOW): Promise<string> {
  const subscribed = await h.passService.subscribe(
    CUSTOMER,
    { autoRenew: true },
    { now, env: DEV_ENV },
  );
  const pending = subscribed.pendingPayment!;
  const confirmed = await h.passService.confirmPassPayment({
    passId: pending.passId,
    providerOrderId: pending.providerOrderId,
    providerPaymentId: 'pay_pass_1',
    amountPaise: 9900,
    now,
    env: DEV_ENV,
  });
  expect(confirmed.status).toBe('processed');
  return pending.passId;
}

async function quoteFor(
  h: Harness,
  customer = CUSTOMER,
  options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
) {
  return h.quotesService.createQuote(REQUEST, {
    companyId: customer.companyId,
    customer: { companyId: customer.companyId, customerId: customer.customerId },
    createdBy: customer.customerId,
    now: options.now ?? NOW,
    env: options.env ?? DEV_ENV,
  });
}

function seedCancelableRide(
  h: Harness,
  rideId: string,
  overrides: Record<string, any> = {},
) {
  return h.rides.model.create({
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'driver_assigned',
    paymentStatus: 'paid',
    amountDuePaise: 10000,
    amountPaidPaise: 10000,
    fareSnapshot: { totalChargePaise: 10000, currency: 'INR' },
    cancellationPolicy: { ...ZONE.cancellationPolicy },
    assignment: { assignmentId: `asg_${rideId}`, riderId: 'rider_1', vehicleId: 'veh_1' },
    timeline: [
      {
        status: 'searching_driver',
        at: minutesAgo(15).toISOString(),
        actor: { type: 'customer', id: 'cust_1' },
      },
    ],
    events: [
      { seq: 1, rideId, type: 'ride.created', data: {}, sentAt: minutesAgo(15).toISOString() },
    ],
    createdAt: minutesAgo(15),
    assignedAt: minutesAgo(10),
    version: 5,
    eventSequence: 1,
    ...overrides,
  });
}

describe('WheelHouse Pass entitlement enforcement (Phase 6.2)', () => {
  it('waives the platform fee for the 40th ride and charges it from the 41st ride', async () => {
    const h = setup();
    await h.rateCards.model.create(CARD);
    await activatePass(h);

    for (let i = 0; i < 40; i += 1) {
      const at = new Date(NOW.getTime() + i * 1000);
      const quote = await quoteFor(h, CUSTOMER, { now: at });
      expect(quote).toMatchObject({
        passApplied: true,
        fare: {
          platformFeePaise: 300,
          platformFeeChargePaise: 0,
          totalChargePaise: 6600,
        },
      });
      await h.createService.createRide(
        CUSTOMER,
        { quoteToken: quote.quoteToken, paymentMode: 'online' },
        { now: at, env: DEV_ENV },
      );
      expect(h.rides.rows[i]).toMatchObject({ passApplied: true, platformFeeWaived: true });
      expect(h.rides.rows[i].fareSnapshot).toMatchObject({
        platformFeeChargePaise: 0,
        totalChargePaise: 6600,
      });
    }
    expect(h.rides.rows).toHaveLength(40);
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(40);
    const exhausted = await h.entitlements.getEntitlementSnapshot('comp_a', 'cust_1', { now: NOW });
    expect(exhausted.benefits.feeWaivedRides).toMatchObject({
      used: 40,
      limit: 40,
      remaining: 0,
      eligible: false,
    });

    // 41st ride: quote has no pass waiver and the ride is created with the full Rs 3 fee.
    const at41 = new Date(NOW.getTime() + 41_000);
    const quote41 = await quoteFor(h, CUSTOMER, { now: at41 });
    expect(quote41).toMatchObject({
      passApplied: false,
      fare: { platformFeePaise: 300, platformFeeChargePaise: 300, totalChargePaise: 6900 },
    });
    await h.createService.createRide(
      CUSTOMER,
      { quoteToken: quote41.quoteToken, paymentMode: 'online' },
      { now: at41, env: DEV_ENV },
    );
    expect(h.rides.rows).toHaveLength(41);
    expect(h.rides.rows[40]).toMatchObject({ passApplied: false, platformFeeWaived: false });
    expect(h.rides.rows[40].fareSnapshot).toMatchObject({
      platformFeeChargePaise: 300,
      totalChargePaise: 6900,
    });
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(40);
  });

  it('fails closed when a pass-waived quote loses the last monthly slot to a concurrent ride', async () => {
    const h = setup();
    await h.rateCards.model.create(CARD);
    await activatePass(h);

    for (let i = 0; i < 39; i += 1) {
      const at = new Date(NOW.getTime() + i * 1000);
      const quote = await quoteFor(h, CUSTOMER, { now: at });
      expect(quote.passApplied).toBe(true);
      await h.createService.createRide(
        CUSTOMER,
        { quoteToken: quote.quoteToken, paymentMode: 'online' },
        { now: at, env: DEV_ENV },
      );
    }
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(39);

    const at = new Date(NOW.getTime() + 39_000);
    const quoteA = await quoteFor(h, CUSTOMER, { now: at });
    const quoteB = await quoteFor(h, CUSTOMER, { now: at });
    expect(quoteA.passApplied).toBe(true);
    expect(quoteB.passApplied).toBe(true);

    // Concurrent ride consumes the 40th and final fee-waived slot.
    await h.createService.createRide(
      CUSTOMER,
      { quoteToken: quoteB.quoteToken, paymentMode: 'online' },
      { now: at, env: DEV_ENV },
    );
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(40);

    // The other waived quote can no longer be redeemed: fail closed, no ride created.
    await expect(
      h.createService.createRide(
        CUSTOMER,
        { quoteToken: quoteA.quoteToken, paymentMode: 'online' },
        { now: at, env: DEV_ENV },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIDE_PASS_NOT_ACTIVE',
        reasonCode: 'PASS_LIMIT_REACHED',
        istMonthKey: '2026-12',
      }),
    });
    expect(h.rides.rows).toHaveLength(40);
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(40);
  });

  it('binds a pass-waived quote to its customer and rejects redemption by another customer', async () => {
    const h = setup();
    await h.rateCards.model.create(CARD);
    await activatePass(h);
    const quote = await quoteFor(h, CUSTOMER, { now: NOW });
    expect(quote.passApplied).toBe(true);

    await expect(
      h.createService.createRide(
        OTHER_CUSTOMER,
        { quoteToken: quote.quoteToken, paymentMode: 'online' },
        { now: NOW, env: DEV_ENV },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIDE_FORBIDDEN',
        reasonCode: 'PASS_QUOTE_CUSTOMER_MISMATCH',
      }),
    });
    expect(h.rides.rows).toHaveLength(0);
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(0);

    // Without the pass flag the public customer quote is not waived at all.
    const publicEnv = { ...DEV_ENV, RIDES_PASS_ENABLED: 'false' };
    const unwaived = await quoteFor(h, CUSTOMER, { now: NOW, env: publicEnv });
    expect(unwaived).toMatchObject({
      passApplied: false,
      fare: { platformFeeChargePaise: 300, totalChargePaise: 6900 },
    });
  });

  it('waives 2 customer cancellation fees per month and charges the 3rd (free-window cancels do not consume quota)', async () => {
    const h = setup();
    await activatePass(h);

    for (const [index, rideId] of ['rd_c1', 'rd_c2', 'rd_c3', 'rd_free'].entries()) {
      await seedCancelableRide(
        h,
        rideId,
        index === 3 ? { assignedAt: minutesAgo(1) } : {},
      );
    }

    const first = await h.cancelService.cancelByCustomer(
      CUSTOMER,
      'rd_c1',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: DEV_ENV },
    );
    expect(first).toMatchObject({
      cancelledBy: 'customer',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      ride: { status: 'cancelled_by_customer' },
      policySnapshot: { waived: true, waiverReason: 'PASS_FREE_CANCELLATION' },
    });
    const stored1 = h.rides.rows.find((row) => row.rideId === 'rd_c1');
    expect(stored1?.cancellation).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      waived: true,
      waiverReason: 'PASS_FREE_CANCELLATION',
      passWaiver: {
        metric: 'free_cancellation',
        applied: true,
        passId: h.passes.rows[0].passId,
        istMonthKey: '2026-12',
        used: 1,
        limit: 2,
      },
    });
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).freeCancellationsUsed).toBe(1);

    const second = await h.cancelService.cancelByCustomer(
      CUSTOMER,
      'rd_c2',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: DEV_ENV },
    );
    expect(second).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      policySnapshot: { waived: true, waiverReason: 'PASS_FREE_CANCELLATION' },
    });
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).freeCancellationsUsed).toBe(2);

    // A cancellation already free under the zone policy never consumes pass quota.
    const freeWindow = await h.cancelService.cancelByCustomer(
      CUSTOMER,
      'rd_free',
      { reasonCode: 'changed_plans' },
      { now: NOW, env: DEV_ENV },
    );
    expect(freeWindow).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      policySnapshot: { waived: true, waiverReason: 'FREE_WINDOW' },
    });
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).freeCancellationsUsed).toBe(2);
    expect(h.rides.rows.find((row) => row.rideId === 'rd_free')?.cancellation?.passWaiver).toBeUndefined();

    // 3rd fee-bearing cancellation is charged normally with the limit reason recorded.
    const third = await h.cancelService.cancelByCustomer(
      CUSTOMER,
      'rd_c3',
      { reasonCode: 'plans_changed' },
      { now: NOW, env: DEV_ENV },
    );
    expect(third).toMatchObject({
      feePaise: 500,
      refundDuePaise: 9500,
      driverCompensationPaise: 200,
      policySnapshot: { waived: false },
    });
    const stored3 = h.rides.rows.find((row) => row.rideId === 'rd_c3');
    expect(stored3?.cancellation).toMatchObject({
      feePaise: 500,
      waived: false,
      passWaiver: {
        metric: 'free_cancellation',
        applied: false,
        reasonCode: 'PASS_LIMIT_REACHED',
        used: 2,
        limit: 2,
      },
    });
    expect((await h.entitlements.getUsage('comp_a', 'cust_1', { now: NOW })).freeCancellationsUsed).toBe(2);
  });

  it('keeps a waived locked fare when the pass expires mid-ride and removes the waiver for new quotes', async () => {
    const h = setup();
    await h.rateCards.model.create(CARD);
    await activatePass(h);

    const quote = await quoteFor(h, CUSTOMER, { now: NOW });
    expect(quote.passApplied).toBe(true);
    await h.createService.createRide(
      CUSTOMER,
      { quoteToken: quote.quoteToken, paymentMode: 'online' },
      { now: NOW, env: DEV_ENV },
    );
    const rideRow = h.rides.rows[0];
    expect(rideRow.fareSnapshot).toMatchObject({
      platformFeeChargePaise: 0,
      totalChargePaise: 6600,
    });
    // Ride starts before expiry and is still in progress when the pass ends.
    rideRow.status = 'in_progress';
    rideRow.startedAt = NOW;

    const afterExpiry = new Date('2027-01-21T08:00:00.000Z'); // IST periodEnd 2027-01-21T07:00Z passed
    const status = await h.passService.getStatus(CUSTOMER, { now: afterExpiry, env: DEV_ENV });
    expect(status).toMatchObject({ active: false, status: 'expired' });
    expect(h.passes.rows[0]).toMatchObject({ status: 'expired', isActive: false });

    // The in-flight ride keeps its immutable waived fare snapshot (no mid-ride repricing).
    expect(h.rides.rows[0]).toMatchObject({
      status: 'in_progress',
      passApplied: true,
      platformFeeWaived: true,
    });
    expect(h.rides.rows[0].fareSnapshot).toMatchObject({
      platformFeeChargePaise: 0,
      totalChargePaise: 6600,
    });

    // New quotes after expiry no longer receive the pass fee waiver.
    const quoteAfter = await quoteFor(h, CUSTOMER, { now: afterExpiry });
    expect(quoteAfter).toMatchObject({
      passApplied: false,
      fare: { platformFeeChargePaise: 300, totalChargePaise: 6900 },
    });
    const blocked = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_after_expiry',
      now: afterExpiry,
    });
    expect(blocked).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });
  });

  it('fails closed when a pass-waived quote is redeemed after the pass expired (within quote TTL)', async () => {
    const h = setup();
    await h.rateCards.model.create(CARD);
    seedActivePass(h, {
      passId: 'ps_expiring',
      periodStart: new Date(NOW.getTime() - 30 * 24 * 3600_000),
      periodEnd: new Date(NOW.getTime() + 60_000),
    });

    const quote = await quoteFor(h, CUSTOMER, { now: NOW });
    expect(quote.passApplied).toBe(true);
    const createAt = new Date(NOW.getTime() + 120_000); // still within 300s quote TTL, pass ended at +60s
    await expect(
      h.createService.createRide(
        CUSTOMER,
        { quoteToken: quote.quoteToken, paymentMode: 'online' },
        { now: createAt, env: DEV_ENV },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIDE_PASS_NOT_ACTIVE',
        reasonCode: 'RIDE_PASS_NOT_ACTIVE',
      }),
    });
    expect(h.rides.rows).toHaveLength(0);
  });
});
