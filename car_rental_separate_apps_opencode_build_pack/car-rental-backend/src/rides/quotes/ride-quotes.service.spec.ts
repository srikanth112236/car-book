import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { RideQuotesService } from './ride-quotes.service';

const NOW = new Date('2026-12-20T06:30:00.000Z'); // 12:00 IST

const ZONE = {
  zoneId: 'zone_a',
  companyId: 'comp_a',
  tier: 'tier_1',
  maxRoadKm: 60,
  fallbackDistanceAllowed: false,
  enabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI'],
  paymentMethods: ['online', 'cash'],
  launchConfig: {
    launchMode: 'route_split_instant',
    cashAndPersonalQrEnabled: true,
    settlementFeatures: { splitSettlement: true, instantPayout: true, manualBatchPayout: false },
    approvals: { routePaApprovalRef: 'route-pa-ref-1', financeSignoffRef: 'finance-ref-1' },
  },
  cancellationPolicy: { freeWindowMinutes: 3, freeIfDriverNotMovedMinutes: 3, customerFeePaise: 0 },
};

function card(overrides: Record<string, any> = {}) {
  return {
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
    ...overrides,
  };
}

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

function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return (value as any[]).some((cond) => matches(doc, cond));
    if (value === null) return doc[key] === null || doc[key] === undefined;
    if (value && typeof value === 'object') {
      if (value.$gt instanceof Date) {
        const docValue = doc[key] instanceof Date ? doc[key] : new Date(doc[key]);
        return docValue.getTime() > value.$gt.getTime();
      }
      if (Array.isArray((value as any).$in)) return (value as any).$in.includes(doc[key]);
    }
    return doc[key] === value;
  });
}

function buildHarness(options: { cards?: any[]; zone?: any | null; route?: any; cashback?: any; passes?: any; discount?: any } = {}) {
  const quotes: any[] = [];
  const cards = (options.cards ?? [card()]).map((row) => ({ ...row }));
  const quotesModel: any = {
    create: jest.fn(async (payload: any) => {
      quotes.push({ ...payload });
      return payload;
    }),
    findOne: jest.fn((filter: any) => ({
      lean: async () => {
        const found = quotes.find((row) => matches(row, filter));
        return found ? { ...found } : null;
      },
    })),
    updateOne: jest.fn(async (filter: any, update: any) => {
      const found = quotes.find((row) => matches(row, filter));
      if (!found) return { modifiedCount: 0 };
      Object.assign(found, update.$set ?? {});
      return { modifiedCount: 1 };
    }),
  };
  const cardsModel: any = {
    find: jest.fn((filter: any) => ({
      lean: async () => cards.filter((row) => matches(row, filter)).map((row) => ({ ...row })),
    })),
  };
  const zone = options.zone === undefined ? ZONE : options.zone;
  const zonesStub: any = {
    resolveZoneForTrip: jest.fn(async () =>
      zone
        ? { ok: true, zone, pickupZone: zone, dropZone: zone }
        : { ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' },
    ),
  };
  const route = options.route ?? ROUTE;
  const distanceStub: any = {
    route: jest.fn(async () => route),
  };
  const service = new RideQuotesService(
    quotesModel,
    cardsModel,
    zonesStub,
    distanceStub,
    options.passes as any,
    options.cashback as any,
    options.discount as any,
  );
  return { service, quotes, quotesModel, cardsModel, zonesStub, distanceStub };
}

const REQUEST = {
  pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
  drop: { lat: 17.45, lng: 78.46, pincode: '500032' },
  vehicleClass: 'BIKE',
  paymentMode: 'online',
};

describe('RideQuotesService (Phase 1.4)', () => {
  it('creates a signed single-use quote with immutable fare/rate-card snapshot', async () => {
    const { service, quotes, zonesStub, distanceStub, cardsModel } = buildHarness();
    const res = await service.createQuote(REQUEST, { companyId: 'comp_a', now: NOW, env: {} });

    expect(zonesStub.resolveZoneForTrip).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
      { lat: 17.45, lng: 78.46, pincode: '500032' },
      { companyId: 'comp_a' },
    );
    expect(distanceStub.route).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44 },
      { lat: 17.45, lng: 78.46 },
      { allowApproximate: false, env: {} },
    );
    expect(cardsModel.find).toHaveBeenCalledWith({ companyId: 'comp_a', vehicleClass: 'BIKE', active: true });

    expect(res).toMatchObject({
      quoteId: expect.stringMatching(/^rq_/),
      expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      distanceKm: 6,
      durationMin: 10,
      approximate: false,
      rateCardId: 'rc_zone_a',
      rateCardVersion: 1,
      passApplied: false,
      passAvailable: false,
      passPricePaise: 9900,
      passMonthlyCapRides: 40,
      allowedPaymentModes: ['online', 'cash'],
      cancellationPolicy: ZONE.cancellationPolicy,
      contractVersion: '2026-12-20',
      fare: {
        baseFarePaise: 2000,
        distanceFarePaise: 3600,
        timeFarePaise: 1000,
        nightFarePaise: 0,
        waitingFarePaise: 0,
        pickupCompensationPaise: 0,
        extraStopFarePaise: 0,
        fareSubtotalPaise: 6600,
        platformFeePaise: 300,
        platformFeeChargePaise: 300,
        taxPaise: 0,
        passThroughPaise: 0,
        totalChargePaise: 6900,
        currency: 'INR',
      },
    });
    expect(res.quoteToken.split('.')).toHaveLength(2);

    expect(quotes).toHaveLength(1);
    const stored = quotes[0];
    expect(stored.quoteId).toBe(res.quoteId);
    expect(stored.tokenHash).toBe(createHash('sha256').update(res.quoteToken).digest('hex'));
    expect(stored.tokenHash).not.toBe(res.quoteToken);
    expect(stored).toMatchObject({
      companyId: 'comp_a',
      zoneId: 'zone_a',
      cityTier: 'tier_1',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      distanceSource: 'provider-road',
      approximate: false,
      commissionBasePaise: 6600,
      passApplied: false,
      platformFeeWaived: false,
      allowedPaymentModes: ['online', 'cash'],
      contractVersion: '2026-12-20',
      createdBy: 'public',
    });
    expect(stored.expiresAt).toEqual(new Date(NOW.getTime() + 300_000));
    expect(stored.rateCardSnapshot).toMatchObject({ rateCardId: 'rc_zone_a', version: 1, baseFarePaise: 2000 });
    expect(stored.fareSnapshot.totalChargePaise).toBe(6900);
    expect(stored.appliedSnapshot.roadKm).toBe(6);
  });

  it('enforces zone, vehicle-class and payment-mode policy', async () => {
    await expect(
      buildHarness({ zone: null }).service.createQuote(REQUEST, { now: NOW, env: {} }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_ZONE_NOT_SERVICEABLE', reasonCode: 'PICKUP_OUTSIDE_ZONE' }),
    });

    await expect(
      buildHarness().service.createQuote({ ...REQUEST, vehicleClass: 'CAB_SUV' }, { now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_VEHICLE_CLASS_NOT_ENABLED' }) });

    await expect(
      buildHarness().service.createQuote({ ...REQUEST, vehicleClass: 'TRUCK' }, { now: NOW, env: {} }),
    ).rejects.toThrow(BadRequestException);

    const disallowed = buildHarness();
    await expect(
      disallowed.service.createQuote({ ...REQUEST, paymentMode: 'company_qr' }, { now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED' }) });
    expect(disallowed.quotes).toHaveLength(0);

    const cash = buildHarness();
    const cashRes = await cash.service.createQuote({ ...REQUEST, paymentMode: 'cash' }, { now: NOW, env: {} });
    expect(cashRes.quoteId).toBeTruthy();
    expect(cash.quotes[0].paymentMode).toBe('cash');
  });

  it('fails closed when routing is unavailable and respects zone approximate fallback + maxRoadKm', async () => {
    const failing = buildHarness({
      route: undefined,
      zone: { ...ZONE, fallbackDistanceAllowed: true },
    });
    failing.distanceStub.route.mockRejectedValueOnce(new ServiceUnavailableException({ code: 'ROUTING_PROVIDER_UNAVAILABLE' }));
    await expect(failing.service.createQuote(REQUEST, { now: NOW, env: {} })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_ROUTING_UNAVAILABLE' }),
    });
    expect(failing.quotes).toHaveLength(0);

    const approx = buildHarness({
      zone: { ...ZONE, fallbackDistanceAllowed: true },
      route: { ...ROUTE, distanceKm: 5.5, approximate: true, source: 'dev-haversine', basis: 'dev-approx-road' },
    });
    const approxRes = await approx.service.createQuote(REQUEST, { now: NOW, env: {} });
    expect(approx.distanceStub.route).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44 },
      { lat: 17.45, lng: 78.46 },
      { allowApproximate: true, env: {} },
    );
    expect(approxRes.approximate).toBe(true);
    expect(approx.quotes[0].distanceSource).toBe('dev-haversine');

    const tooFar = buildHarness({ route: { ...ROUTE, distanceKm: 75 } });
    await expect(tooFar.service.createQuote(REQUEST, { now: NOW, env: {} })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_ZONE_NOT_SERVICEABLE', reasonCode: 'MAX_ROAD_KM_EXCEEDED' }),
    });
    expect(tooFar.quotes).toHaveLength(0);

    const badRoute = buildHarness({ route: { ...ROUTE, durationMin: -5 } });
    await expect(badRoute.service.createQuote(REQUEST, { now: NOW, env: {} })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_ROUTING_UNAVAILABLE' }),
    });
  });

  it('prefers zone-specific rate card over tier fallback, ignores expired/inactive and fails when no active card', async () => {
    const tierCard = card({ rateCardId: 'rc_tier_1', zoneId: undefined, cityTier: 'tier_1', baseFarePaise: 1800 });
    const zoneCard = card({ rateCardId: 'rc_zone_a', baseFarePaise: 2200 });
    const h = buildHarness({ cards: [tierCard, zoneCard] });
    const res = await h.service.createQuote(REQUEST, { now: NOW, env: {} });
    expect(res.rateCardId).toBe('rc_zone_a');
    expect(res.fare.baseFarePaise).toBe(2200);

    const onlyTier = buildHarness({ cards: [tierCard] });
    expect((await onlyTier.service.createQuote(REQUEST, { now: NOW, env: {} })).rateCardId).toBe('rc_tier_1');

    await expect(buildHarness({ cards: [] }).service.createQuote(REQUEST, { now: NOW, env: {} })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_RATE_CARD_NOT_CONFIGURED' }),
    });
    const expiredCard = card({ effectiveTo: new Date('2026-12-01T00:00:00.000Z') });
    await expect(buildHarness({ cards: [expiredCard] }).service.createQuote(REQUEST, { now: NOW, env: {} })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_RATE_CARD_NOT_CONFIGURED' }),
    });
  });

  it('applies pass fee-waiver hook and quote TTL env/override with 600s clamp', async () => {
    const waived = buildHarness();
    const res = await waived.service.createQuote(REQUEST, {
      now: NOW,
      env: {},
      passApplied: true,
      platformFeeWaived: true,
    });
    expect(res.passApplied).toBe(true);
    expect(res.fare.platformFeeChargePaise).toBe(0);
    expect(res.fare.platformFeePaise).toBe(300);
    expect(res.fare.totalChargePaise).toBe(6600);
    expect(waived.quotes[0]).toMatchObject({ passApplied: true, platformFeeWaived: true });

    const envTtl = await buildHarness().service.createQuote(REQUEST, {
      now: NOW,
      env: { RIDE_QUOTE_TTL_SECONDS: '9999' },
    });
    expect(envTtl.expiresAt).toBe(new Date(NOW.getTime() + 600_000).toISOString());

    const overrideTtl = await buildHarness().service.createQuote(REQUEST, {
      now: NOW,
      env: { RIDE_QUOTE_TTL_SECONDS: '500' },
      ttlSeconds: 60,
    });
    expect(overrideTtl.expiresAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());

    const prodNoSecret = buildHarness();
    await expect(
      prodNoSecret.service.createQuote(REQUEST, { now: NOW, env: { NODE_ENV: 'production' } }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_PROVIDER_NOT_CONFIGURED' }) });
    expect(prodNoSecret.quotes).toHaveLength(0);
  });

  it('verifies signature/hash/expiry and consumes one-use quote atomically', async () => {
    const h = buildHarness();
    const env = { RIDE_QUOTE_SECRET: 'test-secret' };
    const created = await h.service.createQuote(REQUEST, { now: NOW, env });
    const token = created.quoteToken;

    const verified = await h.service.verifyQuoteToken(token, { now: new Date(NOW.getTime() + 10_000), env });
    expect(verified).toMatchObject({
      quoteId: created.quoteId,
      companyId: 'comp_a',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      rateCardId: 'rc_zone_a',
      rateCardVersion: 1,
      commissionBasePaise: 6600,
      usedAt: null,
    });
    expect(verified.fare.totalChargePaise).toBe(6900);
    expect(verified.expiresAt).toBe(created.expiresAt);

    // Tampered signature / malformed token / wrong secret.
    const tampered = token.slice(0, -2) + (token.endsWith('aa') ? 'bb' : 'aa');
    await expect(h.service.verifyQuoteToken(tampered, { now: NOW, env })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_QUOTE_INVALID' }),
    });
    await expect(h.service.verifyQuoteToken('not-a-token', { now: NOW, env })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_QUOTE_INVALID' }),
    });
    await expect(
      h.service.verifyQuoteToken(token, { now: NOW, env: { RIDE_QUOTE_SECRET: 'other-secret' } }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_QUOTE_INVALID' }) });

    // Expired (payload + record expiry are both now + 300s).
    await expect(
      h.service.verifyQuoteToken(token, { now: new Date(NOW.getTime() + 301_000), env }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_QUOTE_EXPIRED' }) });

    // Stored hash mismatch -> invalid.
    const originalHash = h.quotes[0].tokenHash;
    h.quotes[0].tokenHash = 'deadbeef';
    await expect(h.service.verifyQuoteToken(token, { now: NOW, env })).rejects.toBeInstanceOf(BadRequestException);
    h.quotes[0].tokenHash = originalHash;

    // Atomic race loser (modifiedCount 0) -> already used/expired conflict.
    h.quotesModel.updateOne.mockResolvedValueOnce({ modifiedCount: 0 });
    await expect(
      h.service.consumeQuoteToken(token, { now: new Date(NOW.getTime() + 5_000), env, rideId: 'ride_1' }),
    ).rejects.toBeInstanceOf(ConflictException);

    const consumed = await h.service.consumeQuoteToken(token, {
      now: new Date(NOW.getTime() + 5_000),
      env,
      rideId: 'ride_1',
    });
    expect(consumed.usedAt).toBe(new Date(NOW.getTime() + 5_000).toISOString());
    expect(consumed.rideId).toBe('ride_1');
    expect(h.quotes[0].usedAt).toEqual(new Date(NOW.getTime() + 5_000));
    expect(h.quotes[0].rideId).toBe('ride_1');

    await expect(h.service.verifyQuoteToken(token, { now: NOW, env })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_QUOTE_ALREADY_USED' }),
    });
    await expect(h.service.consumeQuoteToken(token, { now: NOW, env })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_QUOTE_ALREADY_USED' }),
    });
  });

  it('returns a sanitized quote snapshot and fails clearly when missing', async () => {
    const h = buildHarness();
    const created = await h.service.createQuote(REQUEST, { now: NOW, env: {} });
    const snapshot = await h.service.getQuoteSnapshot(created.quoteId);
    expect(snapshot).toMatchObject({
      quoteId: created.quoteId,
      companyId: 'comp_a',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      fare: expect.objectContaining({ totalChargePaise: 6900 }),
    });
    expect(snapshot).not.toHaveProperty('tokenHash');
    expect(snapshot).not.toHaveProperty('quoteToken');
    await expect(h.service.getQuoteSnapshot('missing')).rejects.toThrow(NotFoundException);
    await expect(h.service.getQuoteSnapshot('')).rejects.toThrow(BadRequestException);
    // Ensure error shape matches catalogue conventions on conflict exceptions.
    await expect(
      h.service.verifyQuoteToken('bad', { now: NOW, env: {} }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('previews the next monthly cashback installment for an authenticated customer quote', async () => {
    const cashback = {
      previewForRide: jest.fn(async () => ({
        cashbackAppliedPaise: 1_000,
        savingsLines: [
          {
            code: 'MONTHLY_CASHBACK',
            label: 'Monthly cashback installment (2026-12)',
            amountPaise: 1_000,
            source: 'customer_cashback_wallet',
            walletId: 'ccw_1',
            monthKey: '2026-12',
            installmentIndex: 0,
          },
        ],
        walletId: 'ccw_1',
        monthKey: '2026-12',
        installmentIndex: 0,
      })),
    };
    const h = buildHarness({ cashback });
    const res = await h.service.createQuote(REQUEST, {
      companyId: 'comp_a',
      now: NOW,
      env: {},
      customer: { companyId: 'comp_a', customerId: 'cust_1' },
    });
    expect(cashback.previewForRide).toHaveBeenCalledWith({
      companyId: 'comp_a',
      customerId: 'cust_1',
      farePaise: 6900,
      now: NOW,
    });
    expect(res).toMatchObject({
      quoteId: expect.stringMatching(/^rq_/),
      passApplied: false,
      cashbackAppliedPaise: 1_000,
      cashbackWalletId: 'ccw_1',
      payableTotalPaise: 5900,
      savingsLines: [
        expect.objectContaining({
          code: 'MONTHLY_CASHBACK',
          amountPaise: 1_000,
          walletId: 'ccw_1',
        }),
      ],
    });
    expect(h.quotes[0]).toMatchObject({
      cashbackAppliedPaise: 1_000,
      savingsLines: [expect.objectContaining({ amountPaise: 1_000 })],
      fareSnapshot: expect.objectContaining({ totalChargePaise: 6900 }),
    });
  });

  it('stacks the pass platform-fee waiver with monthly cashback on the same quote', async () => {
    const passes = {
      evaluateBenefit: jest.fn(async () => ({
        evaluation: { allowed: true, passId: 'ps_1', istMonthKey: '2026-12' },
      })),
    };
    const cashback = {
      previewForRide: jest.fn(async () => ({
        cashbackAppliedPaise: 1_000,
        savingsLines: [
          {
            code: 'MONTHLY_CASHBACK',
            label: 'Monthly cashback installment (2026-12)',
            amountPaise: 1_000,
            walletId: 'ccw_1',
            monthKey: '2026-12',
            installmentIndex: 0,
          },
        ],
        walletId: 'ccw_1',
      })),
    };
    const h = buildHarness({ passes, cashback });
    const res = await h.service.createQuote(REQUEST, {
      companyId: 'comp_a',
      now: NOW,
      env: { RIDES_PASS_ENABLED: 'true' },
      customer: { companyId: 'comp_a', customerId: 'cust_1' },
    });
    expect(cashback.previewForRide).toHaveBeenCalledWith({
      companyId: 'comp_a',
      customerId: 'cust_1',
      farePaise: 6_600,
      now: NOW,
    });
    expect(res).toMatchObject({
      passApplied: true,
      passAvailable: true,
      passPricePaise: 9900,
      passMonthlyCapRides: 40,
      cashbackAppliedPaise: 1_000,
      payableTotalPaise: 5_600,
      fare: expect.objectContaining({
        platformFeeChargePaise: 0,
        totalChargePaise: 6_600,
      }),
      savingsLines: [expect.objectContaining({ code: 'MONTHLY_CASHBACK', amountPaise: 1_000 })],
    });
  });

  it('exposes server-driven Pass hint metadata on quotes', async () => {
    const h = buildHarness();
    const enabled = await h.service.createQuote(REQUEST, {
      companyId: 'comp_a',
      now: NOW,
      env: {
        RIDES_PASS_ENABLED: 'true',
        RIDE_PASS_PRICE_PAISE: '12345',
        RIDE_PASS_FEE_WAIVED_RIDES_PER_MONTH: '25',
      },
    });
    expect(enabled).toMatchObject({
      passAvailable: true,
      passPricePaise: 12345,
      passMonthlyCapRides: 25,
    });
    const disabled = await h.service.createQuote(REQUEST, {
      companyId: 'comp_a',
      now: NOW,
      env: { RIDES_PASS_ENABLED: 'false' },
    });
    expect(disabled).toMatchObject({
      passAvailable: false,
      passPricePaise: 9900,
      passMonthlyCapRides: 40,
    });
  });

  it('uses the v3 instant ride discount engine when enabled', async () => {
    const previous = process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED;
    process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED = 'true';
    try {
      const discount = {
        previewForRide: jest.fn(async () => ({
          discountAppliedPaise: 750,
          passActive: false,
          rideOrdinal: 1,
          rateBps: 500,
          perRideCapPaise: 3000,
          ruleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
          monthlyCapPaise: 20000,
          monthlyUsedPaise: 0,
          monthlyReservedPaise: 0,
          monthlyRemainingPaise: 19150,
          eligible: true,
          savingsLines: [
            {
              code: 'RIDE_DISCOUNT',
              label: 'Ride discount · 5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
              amountPaise: 750,
              source: 'customer_ride_discount',
              monthKey: '2026-12',
              rideOrdinal: 1,
              ruleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
            },
          ],
        })),
      };
      const cashback = { previewForRide: jest.fn() };
      const h = buildHarness({ discount, cashback });
      const res = await h.service.createQuote(REQUEST, {
        companyId: 'comp_a',
        now: NOW,
        env: {},
        customer: { companyId: 'comp_a', customerId: 'cust_1' },
      });
      expect(discount.previewForRide).toHaveBeenCalledWith({
        companyId: 'comp_a',
        customerId: 'cust_1',
        farePaise: 6900,
        now: NOW,
      });
      expect(cashback.previewForRide).not.toHaveBeenCalled();
      expect(res).toMatchObject({
        quoteId: expect.stringMatching(/^rq_/),
        discountAppliedPaise: 750,
        discountRuleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
        discountMonthlyCapPaise: 20000,
        discountMonthlyUsedPaise: 0,
        discountMonthlyRemainingPaise: 19150,
        payableTotalPaise: 6150,
        savingsLines: [expect.objectContaining({ code: 'RIDE_DISCOUNT', amountPaise: 750 })],
      });
      expect(res.cashbackAppliedPaise).toBeUndefined();
      expect(h.quotes[0]).toMatchObject({
        discountAppliedPaise: 750,
        discountRuleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
        cashbackAppliedPaise: 0,
      });
    } finally {
      if (previous === undefined) delete process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED;
      else process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED = previous;
    }
  });
});

describe('RideQuotesService scheduled rides (P1.3)', () => {
  const SCHEDULED_ENV = { RIDES_SCHEDULED_ENABLED: 'true' } as NodeJS.ProcessEnv;
  const in2h = new Date(NOW.getTime() + 2 * 3600_000).toISOString();

  it('issues scheduled quotes with disclosure and persists scheduledAt', async () => {
    const { service, quotes } = buildHarness();
    const res = await service.createQuote(
      { ...REQUEST, scheduledAt: in2h },
      { companyId: 'comp_a', now: NOW, env: SCHEDULED_ENV },
    );
    expect(res.scheduledAt).toBe(in2h);
    expect(res.cancellationDisclosure).toContain('15 minutes before scheduled pickup');
    expect(quotes[0].scheduledAt).toBeDefined();
    const verified = await service.verifyQuoteToken(res.quoteToken, { now: NOW, env: SCHEDULED_ENV });
    expect(verified.scheduledAt).toBe(in2h);
  });

  it('fails closed when scheduled rides are disabled or the time is too soon', async () => {
    const { service } = buildHarness();
    await expect(
      service.createQuote({ ...REQUEST, scheduledAt: in2h }, { companyId: 'comp_a', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDE_SCHEDULED_DISABLED' }) });
    const tooSoon = new Date(NOW.getTime() + 5 * 60_000).toISOString();
    await expect(
      service.createQuote(
        { ...REQUEST, scheduledAt: tooSoon },
        { companyId: 'comp_a', now: NOW, env: SCHEDULED_ENV },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'SCHEDULE_TOO_SOON' }) });
  });
});
