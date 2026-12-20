import { ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { RideCreateService } from './ride-create.service';
import { buildRideCreateDocument, resolveRideCreateContext } from './ride-create.rules';
import { createInMemoryModel } from './ride-test.models';

const NOW = new Date('2026-12-20T06:30:00.000Z');

const QUOTE = {
  quoteId: 'rq_1',
  companyId: 'comp_a',
  zoneId: 'zone_a',
  cityTier: 'tier_1',
  vehicleClass: 'BIKE',
  paymentMode: 'online',
  pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
  drop: { lat: 17.45, lng: 78.46, pincode: '500032' },
  distanceKm: 6,
  durationMin: 10,
  approximate: false,
  distanceSource: 'road',
  rateCardId: 'rc_1',
  rateCardVersion: 1,
  rateCardSnapshot: { rateCardId: 'rc_1', version: 1 },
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
  commissionBasePaise: 6600,
  applied: { roadKm: 6 },
  passApplied: false,
  platformFeeWaived: false,
  allowedPaymentModes: ['online', 'cash'],
  cancellationPolicy: { freeWindowMinutes: 3, customerFeePaise: 500 },
  expiresAt: new Date(NOW.getTime() + 300000).toISOString(),
  usedAt: null,
  quoteToken: 'quote-token-value-1234567890',
};

const ZONE = {
  zoneId: 'zone_a',
  companyId: 'comp_a',
  name: 'Hitech City',
  city: 'Hyderabad',
  tier: 'tier_1',
  active: true,
  maxRoadKm: 60,
  enabledVehicleClasses: ['BIKE', 'CAB_MINI'],
  paymentMethods: ['online', 'cash'],
  permitFlags: { bikeTaxi: true, cab: true },
  cancellationPolicy: { freeWindowMinutes: 3, customerFeePaise: 500 },
};

function buildHarness(overrides: { quote?: any; zone?: any; zoneFailure?: any; env?: NodeJS.ProcessEnv } = {}) {
  const ridesStore = createInMemoryModel({ name: 'rides' });
  const quote = { ...QUOTE, ...(overrides.quote ?? {}) };
  const zone = overrides.zone === undefined ? ZONE : overrides.zone;
  const quotes: any = {
    verifyQuoteToken: jest.fn(async () => ({ ...quote })),
    consumeQuoteToken: jest.fn(async (_token: string, opts: any) => ({
      ...quote,
      usedAt: NOW.toISOString(),
      rideId: opts?.rideId,
    })),
  };
  const zones: any = {
    resolveZoneForTrip: jest.fn(async () =>
      overrides.zoneFailure
        ? { ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' }
        : zone
          ? { ok: true, zone, pickupZone: zone, dropZone: zone }
          : { ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' },
    ),
  };
  const dispatch: any = { startDispatch: jest.fn(async () => ({ skipped: false, dispatchedOffers: [] })) };
  const audit: any = { write: jest.fn(async () => undefined) };
  const service = new RideCreateService(ridesStore.model, quotes, zones, dispatch, audit);
  return { service, ridesStore, quotes, zones, dispatch, audit };
}

const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' };

describe('RideCreateService + create rules (Phase 2.3)', () => {
  it('creates a ride from a verified single-use quote, revalidates zone/mode and starts wave dispatch', async () => {
    const { service, ridesStore, quotes, dispatch, audit } = buildHarness();
    const res = await service.createRide(
      CUSTOMER,
      { quoteToken: QUOTE.quoteToken, paymentMode: 'online', pickupNote: 'near gate' },
      { now: NOW, env: {} },
    );

    expect(quotes.verifyQuoteToken).toHaveBeenCalledWith(QUOTE.quoteToken, { now: NOW, env: {} });
    expect(quotes.consumeQuoteToken).toHaveBeenCalledWith(
      QUOTE.quoteToken,
      expect.objectContaining({ now: NOW, env: {}, rideId: expect.stringMatching(/^rd_/) }),
    );
    expect(ridesStore.rows).toHaveLength(1);
    const stored = ridesStore.rows[0];
    expect(stored).toMatchObject({
      companyId: 'comp_a',
      customerId: 'cust_1',
      customerUserId: 'user_1',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      status: 'searching_driver',
      paymentStatus: 'pending',
      quoteId: 'rq_1',
      rateCardId: 'rc_1',
      rateCardVersion: 1,
      commissionBasePaise: 6600,
      amountDuePaise: 6900,
      amountPaidPaise: 0,
      version: 0,
      eventSequence: 1,
      createdBy: 'customer',
    });
    expect(stored.pickup).toMatchObject({ lat: 17.44, lng: 78.44, note: 'near gate' });
    expect(stored.fareSnapshot.totalChargePaise).toBe(6900);
    expect(stored.payment).toMatchObject({ mode: 'online', status: 'pending', amountDuePaise: 6900 });
    expect(stored.dispatch.zoneSnapshot).toMatchObject({
      zoneId: 'zone_a',
      active: true,
      enabledVehicleClasses: ['BIKE', 'CAB_MINI'],
      paymentMethods: ['online', 'cash'],
      permitFlags: { bikeTaxi: true, cab: true },
      maxRoadKm: 60,
      tier: 'tier_1',
    });
    expect(stored.dispatch.startedAt).toEqual(NOW);
    expect(stored.timeline).toHaveLength(1);
    expect(stored.timeline[0]).toMatchObject({ status: 'searching_driver', at: NOW.toISOString() });
    expect(stored.events).toHaveLength(1);
    expect(stored.events[0]).toMatchObject({ seq: 1, type: 'ride.created' });
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'cust_1',
        action: 'rides.ride.create',
        entity: 'rides.ride',
        entityId: stored.rideId,
      }),
    );
    expect(dispatch.startDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        ride: expect.objectContaining({ rideId: stored.rideId, status: 'searching_driver' }),
        companyId: 'comp_a',
        now: NOW,
        env: {},
        actor: { type: 'customer', id: 'cust_1' },
      }),
    );
    expect(res).toMatchObject({
      rideId: stored.rideId,
      status: 'searching_driver',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      paymentStatus: 'pending',
      fare: { totalChargePaise: 6900, currency: 'INR' },
      approximate: false,
    });
  });

  it('rejects invalid quote/zone/class/mode/pass contexts with locked codes', async () => {
    const base = buildHarness();
    await expect(
      base.service.createRide({ companyId: 'comp_b', customerId: 'cust_1' }, { quoteToken: QUOTE.quoteToken }, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const zoneFail = buildHarness({ zoneFailure: true });
    await expect(
      zoneFail.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_ZONE_NOT_SERVICEABLE', reasonCode: 'PICKUP_OUTSIDE_ZONE' } });
    expect(zoneFail.quotes.consumeQuoteToken).not.toHaveBeenCalled();
    expect(zoneFail.ridesStore.rows).toHaveLength(0);

    const zoneMoved = buildHarness({ zone: { ...ZONE, zoneId: 'zone_other' } });
    await expect(
      zoneMoved.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_ZONE_NOT_SERVICEABLE', reasonCode: 'ZONE_CHANGED' } });

    const classOff = buildHarness({ zone: { ...ZONE, enabledVehicleClasses: ['CAB_MINI'] } });
    await expect(
      classOff.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_VEHICLE_CLASS_NOT_ENABLED' } });

    const badMode = buildHarness({ quote: { allowedPaymentModes: ['online'] } });
    await expect(
      badMode.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken, paymentMode: 'cash' }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED', reasonCode: 'PAYMENT_MODE_NOT_ALLOWED' } });

    const cashOff = buildHarness();
    await expect(
      cashOff.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken, paymentMode: 'cash' }, { now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED', reasonCode: 'CASH_MODE_DISABLED' } });
    expect(cashOff.quotes.consumeQuoteToken).not.toHaveBeenCalled();

    const cashOn = buildHarness();
    const cashRes = await cashOn.service.createRide(
      CUSTOMER,
      { quoteToken: QUOTE.quoteToken, paymentMode: 'cash' },
      { now: NOW, env: { RIDES_CASH_MODE_ENABLED: 'true' } },
    );
    expect(cashRes.paymentMode).toBe('cash');

    const passOff = buildHarness({ quote: { passApplied: true, platformFeeWaived: true } });
    await expect(
      passOff.service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_PASS_NOT_ACTIVE' } });
    const passOn = buildHarness({ quote: { passApplied: true, platformFeeWaived: true } });
    const passRes = await passOn.service.createRide(
      CUSTOMER,
      { quoteToken: QUOTE.quoteToken },
      { now: NOW, env: { RIDES_PASS_ENABLED: 'true' } },
    );
    expect(passRes.paymentMode).toBe('online');
    expect(passOn.ridesStore.rows[0].passApplied).toBe(true);
  });

  it('propagates single-use quote consume conflicts without persisting a ride', async () => {
    const { service, ridesStore, quotes } = buildHarness();
    quotes.consumeQuoteToken.mockRejectedValueOnce(
      new ConflictException({ code: 'RIDE_QUOTE_ALREADY_USED', message: 'Quote token has already been used' }),
    );
    await expect(
      service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_QUOTE_ALREADY_USED' } });
    expect(ridesStore.rows).toHaveLength(0);

    await expect(service.createRide(CUSTOMER, {}, { now: NOW })).rejects.toThrow('quoteToken is required');
  });

  it('lists and reads only the customer own rides', async () => {
    const { service, ridesStore } = buildHarness();
    await service.createRide(CUSTOMER, { quoteToken: QUOTE.quoteToken }, { now: NOW });
    await ridesStore.model.create({
      rideId: 'rd_other',
      companyId: 'comp_a',
      customerId: 'cust_2',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      status: 'searching_driver',
      fareSnapshot: { totalChargePaise: 5000, currency: 'INR' },
      createdAt: new Date(NOW.getTime() + 1000),
    });
    const list = await service.listMyRides(CUSTOMER, { page: 1, limit: 10 });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ rideId: ridesStore.rows[0].rideId, status: 'searching_driver' });
    const detail = await service.getMyRide(CUSTOMER, ridesStore.rows[0].rideId);
    expect(detail.rideId).toBe(ridesStore.rows[0].rideId);
    await expect(service.getMyRide(CUSTOMER, 'rd_other')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getMyRide(CUSTOMER, 'missing')).rejects.toMatchObject({ status: 404 });
  });

  it('validates pure create context/default document helpers', () => {
    const ctx = resolveRideCreateContext({
      quote: QUOTE as any,
      zone: ZONE as any,
      env: {},
    });
    expect(ctx.paymentMode).toBe('online');
    expect(ctx.zoneSnapshot.permitFlags).toEqual({ bikeTaxi: true, cab: true });

    expect(() =>
      resolveRideCreateContext({
        quote: { ...QUOTE, quoteId: 'rq_x' } as any,
        zone: null,
        env: {},
      }),
    ).toThrow(UnprocessableEntityException);

    const built = buildRideCreateDocument({
      rideId: 'rd_new',
      customerId: 'cust_1',
      quote: QUOTE as any,
      zoneSnapshot: ctx.zoneSnapshot,
      paymentMode: 'online',
      now: NOW,
    });
    expect(built.doc).toMatchObject({
      rideId: 'rd_new',
      status: 'searching_driver',
      amountDuePaise: 6900,
      eventSequence: 1,
      version: 0,
    });
    expect(built.event.type).toBe('ride.created');
    expect(built.audit.action).toBe('rides.ride.create');
  });
});
