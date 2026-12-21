import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RidePaymentIntentService } from './ride-payment-intent.service';
import {
  RidesUpiQrProviderService,
  resolveRidesUpiQrProvider,
  HTTPRidesUpiQrAdapter,
  RidesDevUpiQrAdapter,
} from './ride-upi-qr.provider';
import {
  RIDE_DEV_UPI_QR_DISCLOSURE,
  RIDE_PAYMENT_CHIME_EVENT_TYPE,
  RIDE_PAYMENT_CHIME_SOUND,
} from './ride-payment.rules';
import {
  RIDE_UPI_QR_LIVE_DISCLOSURE,
  resolveRidePaymentPollIntervalMs,
  resolveRideUpiQrProviderSelection,
  resolveRideUpiQrTimeoutMs,
  validateRideUpiQrHttpConfig,
  validateRideUpiQrPayloadBinding,
} from './ride-upi-qr.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const LIVE_QR_ENV = {
  NODE_ENV: 'production',
  RIDES_SETTLEMENT_MODE: 'route_split',
  RIDES_UPI_QR_PROVIDER: 'http',
  RIDES_UPI_QR_BASE_URL: 'https://qr.provider.test',
  RIDES_UPI_QR_API_KEY: 'live-qr-secret-123',
  RIDES_UPI_QR_TIMEOUT_MS: '5000',
};

const APPROVED_LAUNCH_CONFIG = {
  launchMode: 'route_split_instant',
  cashAndPersonalQrEnabled: true,
  settlementFeatures: { splitSettlement: true, instantPayout: true, manualBatchPayout: false },
  approvals: { routePaApprovalRef: 'route-pa-ref-1', financeSignoffRef: 'finance-ref-1' },
};

function buildRide(rideId: string, overrides: Record<string, any> = {}) {
  return {
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    status: 'payment_pending',
    paymentStatus: 'pending',
    amountDuePaise: 7400,
    amountPaidPaise: 0,
    payment: {},
    allowedPaymentModes: ['online', 'company_qr', 'cash'],
    dispatch: {
      zoneSnapshot: {
        paymentMethods: ['online', 'company_qr', 'cash'],
        launchConfig: APPROVED_LAUNCH_CONFIG,
      },
    },
    rateCardId: 'rc_1',
    rateCardVersion: 2,
    rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
    appliedSnapshot: { roadKm: 6 },
    assignment: {
      assignmentId: `asg_${rideId}`,
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      status: 'payment_pending',
      isActive: true,
    },
    timeline: [{ status: 'payment_pending', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } }],
    events: [{ seq: 1, rideId, type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 4,
    eventSequence: 1,
    fareSnapshot: {
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 200,
      pickupCompensationPaise: 300,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 7100,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      currency: 'INR',
    },
    ...overrides,
  };
}

function buildHarness(options: { qrFetchImpl?: (url: string, init?: any) => Promise<any> } = {}) {
  const financials = createInMemoryModel({
    name: 'ride_financials',
    unique: [{ fields: ['rideId'] }],
  });
  const counters = createInMemoryModel({
    name: 'ride_daily_counters',
    unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ name: 'ux_rider_compliance_states_company_rider', fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { name: 'ux_mobility_ledger_entries_entry_id', fields: ['entryId'] },
      {
        name: 'ux_mobility_ledger_entries_idempotency',
        fields: ['riderId', 'referenceType', 'referenceId', 'type'],
      },
    ],
  });
  const paymentIntents = createInMemoryModel({
    name: 'ride_payment_intents',
    unique: [
      { name: 'ux_ride_payment_intents_intent_id', fields: ['intentId'] },
      { name: 'ux_ride_payment_intents_company_ride_mode', fields: ['companyId', 'rideId', 'mode'] },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const financialService = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
  );
  const ledgerService = new MobilityLedgerService(entries.model, states.model, audit as any);
  const qrProviderService = new RidesUpiQrProviderService(
    options.qrFetchImpl ? { fetchImpl: options.qrFetchImpl } : {},
  );
  const paymentService = new RidePaymentService(
    rides.model,
    assignments.model,
    states.model,
    financialService,
    ledgerService,
    audit as any,
    paymentIntents.model,
    undefined,
    undefined,
    qrProviderService,
  );
  return {
    paymentService,
    financialService,
    ledgerService,
    qrProviderService,
    financials,
    counters,
    rides,
    assignments,
    availabilities,
    states,
    entries,
    paymentIntents,
    audit,
  };
}

async function seedRide(h: ReturnType<typeof buildHarness>, ride: Record<string, any>) {
  await h.rides.model.create(ride);
  await h.assignments.model.create({
    assignmentId: ride.assignment?.assignmentId ?? `asg_${ride.rideId}`,
    companyId: ride.companyId,
    rideId: ride.rideId,
    riderId: ride.assignment?.riderId ?? 'rider_1',
    vehicleId: ride.assignment?.vehicleId ?? 'veh_1',
    status: ride.status,
    isActive: true,
    version: 2,
  });
  await h.availabilities.model.create({
    riderId: ride.assignment?.riderId ?? 'rider_1',
    companyId: ride.companyId,
    status: 'BUSY',
    activeJobId: ride.rideId,
    activeAssignmentId: ride.assignment?.assignmentId ?? `asg_${ride.rideId}`,
    version: 3,
  });
  return ride;
}

function auditCalls(h: ReturnType<typeof buildHarness>, action: string) {
  return h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === action);
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('company dynamic UPI QR provider + service (Phase 4.2)', () => {
  it('selects dev/http QR providers, enforces HTTPS + prod fail-closed, and validates QR payload binding', async () => {
    const devSelection = resolveRideUpiQrProviderSelection({});
    expect(devSelection).toMatchObject({
      ok: true,
      selected: 'dev',
      provider: 'dev',
      providerName: 'dev-upi-qr',
      live: false,
      devMode: true,
    });
    expect(resolveRidesUpiQrProvider({}).providerName).toBe('dev-upi-qr');

    const prodMissing = (() => {
      try {
        resolveRidesUpiQrProvider({ NODE_ENV: 'production' });
      } catch (error) {
        return error;
      }
    })();
    expect(prodMissing).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(prodMissing)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED',
    });

    const prodDev = (() => {
      try {
        resolveRidesUpiQrProvider({ NODE_ENV: 'production', RIDES_UPI_QR_PROVIDER: 'dev' });
      } catch (error) {
        return error;
      }
    })();
    expect(errorResponse(prodDev)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });

    expect(
      validateRideUpiQrHttpConfig({ RIDES_UPI_QR_PROVIDER: 'http' }),
    ).toMatchObject({ ok: false, reason: 'MISSING_PROVIDER_CREDENTIALS' });
    expect(
      validateRideUpiQrHttpConfig({
        RIDES_UPI_QR_BASE_URL: 'https://qr.example.test',
        RIDES_UPI_QR_API_KEY: 'change-me',
      }),
    ).toMatchObject({ ok: false, reason: 'UPI_QR_PLACEHOLDER_CREDENTIALS' });

    const prodHttp = validateRideUpiQrHttpConfig({
      ...LIVE_QR_ENV,
      RIDES_UPI_QR_BASE_URL: 'http://qr.provider.test',
    });
    expect(prodHttp).toMatchObject({ ok: false, reason: 'UPI_QR_INSECURE_BASE_URL' });
    const nonProdRemoteHttp = validateRideUpiQrHttpConfig({
      NODE_ENV: 'development',
      RIDES_UPI_QR_BASE_URL: 'http://qr.provider.test',
      RIDES_UPI_QR_API_KEY: 'test-key-123',
    });
    expect(nonProdRemoteHttp).toMatchObject({ ok: false, reason: 'UPI_QR_INSECURE_BASE_URL' });
    expect(
      validateRideUpiQrHttpConfig({
        NODE_ENV: 'development',
        RIDES_UPI_QR_BASE_URL: 'http://localhost:9999',
        RIDES_UPI_QR_API_KEY: 'test-key-123',
      }),
    ).toMatchObject({ ok: true });

    const liveSelection = resolveRideUpiQrProviderSelection(LIVE_QR_ENV);
    expect(liveSelection).toMatchObject({
      ok: true,
      selected: 'http',
      provider: 'http',
      providerName: 'http-upi-qr',
      live: true,
      devMode: false,
    });
    expect(resolveRidesUpiQrProvider(LIVE_QR_ENV).adapter).toBeInstanceOf(HTTPRidesUpiQrAdapter);
    expect(resolveRidesUpiQrProvider({}).adapter).toBeInstanceOf(RidesDevUpiQrAdapter);

    expect(resolveRideUpiQrTimeoutMs({})).toBe(15000);
    expect(resolveRideUpiQrTimeoutMs({ RIDES_UPI_QR_TIMEOUT_MS: '5' })).toBe(1000);
    expect(resolveRideUpiQrTimeoutMs({ RIDES_UPI_QR_TIMEOUT_MS: '999999' })).toBe(60000);
    expect(resolveRidePaymentPollIntervalMs({})).toBe(2000);
    expect(resolveRidePaymentPollIntervalMs({ RIDE_PAYMENT_POLL_MS: '10' })).toBe(500);
    expect(resolveRidePaymentPollIntervalMs({ RIDE_PAYMENT_POLL_MS: '999999' })).toBe(10000);

    const bound = validateRideUpiQrPayloadBinding({
      rideId: 'rd_1',
      amountPaise: 7400,
      upiUri: 'upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=74.00&cu=INR&tr=rd_1',
      qrPayload: 'upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=74.00&cu=INR&tr=rd_1',
    });
    expect(bound).toEqual({ ok: true });
    expect(
      validateRideUpiQrPayloadBinding({
        rideId: 'rd_1',
        amountPaise: 7400,
        upiUri: 'upi://pay?pa=wheelhouse@upi&am=73.00&tr=rd_1',
      }),
    ).toMatchObject({ ok: false, reason: 'QR_AMOUNT_MISMATCH' });
    expect(
      validateRideUpiQrPayloadBinding({
        rideId: 'rd_1',
        amountPaise: 7400,
        upiUri: 'upi://pay?pa=wheelhouse@upi&am=74.00&tr=rd_other',
      }),
    ).toMatchObject({ ok: false, reason: 'QR_RIDE_ID_NOT_BOUND' });
    expect(
      validateRideUpiQrPayloadBinding({
        rideId: 'rd_1',
        amountPaise: 7400,
        currency: 'USD',
        upiUri: 'upi://pay?pa=wheelhouse@upi&am=74.00&tr=rd_1',
      }),
    ).toMatchObject({ ok: false, reason: 'QR_CURRENCY_INVALID' });

    const dev = new RidesDevUpiQrAdapter();
    const first = await dev.createQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      ttlSeconds: 120,
      now: NOW,
      env: {},
    });
    const same = await dev.createQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      ttlSeconds: 120,
      now: NOW,
      env: {},
    });
    expect(first).toMatchObject({
      provider: 'dev-upi-qr',
      amountPaise: 7400,
      currency: 'INR',
      expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
      devMode: true,
      live: false,
      disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
    });
    expect(first.qrId).toMatch(/^rqr_[a-f0-9]{16}$/);
    expect(first.upiUri).toBe(first.qrPayload);
    expect(first.upiUri).toContain('am=74.00');
    expect(first.upiUri).toContain('tr=rd_1');
    expect(same.qrId).toBe(first.qrId);
    const differentExpiry = await dev.createQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      ttlSeconds: 300,
      now: NOW,
      env: {},
    });
    expect(differentExpiry.qrId).not.toBe(first.qrId);
    await expect(
      dev.expireQr({ companyId: 'comp_a', rideId: 'rd_1', qrId: first.qrId, now: NOW }),
    ).resolves.toMatchObject({
      provider: 'dev-upi-qr',
      qrId: first.qrId,
      expired: true,
      devMode: true,
      live: false,
    });
  });

  it('calls the configured HTTPS QR provider with locked ride/amount/TTL and fails closed on bad payloads or errors', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/expire')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ expired: true }) };
      }
      const body = JSON.parse(init.body);
      const upiUri = `upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=${(body.amountPaise / 100).toFixed(2)}&cu=INR&tr=${body.rideId}`;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            qrId: 'qr_live_1',
            rideId: body.rideId,
            upiUri,
            qrPayload: upiUri,
            amountPaise: body.amountPaise,
            currency: 'INR',
            expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
          }),
      };
    });
    const service = new RidesUpiQrProviderService({ fetchImpl });
    const created = await service.createQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      ttlSeconds: 300,
      now: NOW,
      env: LIVE_QR_ENV,
    });
    expect(created).toMatchObject({
      provider: 'http-upi-qr',
      qrId: 'qr_live_1',
      amountPaise: 7400,
      currency: 'INR',
      live: true,
      devMode: false,
      disclosure: RIDE_UPI_QR_LIVE_DISCLOSURE,
    });
    // Provider expiry earlier than requested is respected (never extended).
    expect(created.expiresAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://qr.provider.test/upi/qr');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.authorization).toBe('Bearer live-qr-secret-123');
    expect(calls[0].init.headers['x-idempotency-key']).toContain('ride_qr:');
    const body = JSON.parse(calls[0].init.body);
    expect(body).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_1',
      amountPaise: 7400,
      currency: 'INR',
      reference: 'rd_1',
      expiresInSec: 300,
    });

    const expired = await service.expireQr({
      companyId: 'comp_a',
      rideId: 'rd_1',
      qrId: 'qr_live_1',
      now: NOW,
      env: LIVE_QR_ENV,
    });
    expect(expired).toMatchObject({
      provider: 'http-upi-qr',
      qrId: 'qr_live_1',
      expired: true,
      live: true,
    });
    expect(calls[1].url).toBe('https://qr.provider.test/upi/qr/qr_live_1/expire');

    const mismatchFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          qrId: 'qr_wrong',
          upiUri: 'upi://pay?pa=wheelhouse@upi&am=1.00&tr=rd_1',
          qrPayload: 'upi://pay?pa=wheelhouse@upi&am=1.00&tr=rd_1',
          amountPaise: 100,
          currency: 'INR',
        }),
    }));
    const mismatchService = new RidesUpiQrProviderService({ fetchImpl: mismatchFetch });
    const mismatchErr = await mismatchService
      .createQr({ companyId: 'comp_a', rideId: 'rd_1', amountPaise: 7400, now: NOW, env: LIVE_QR_ENV })
      .catch((error) => error);
    expect(mismatchErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(mismatchErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'INVALID_QR_RESPONSE',
    });

    const unboundFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          qrId: 'qr_unbound',
          upiUri: 'upi://pay?pa=wheelhouse@upi&am=74.00&tr=rd_other',
          qrPayload: 'upi://pay?pa=wheelhouse@upi&am=74.00&tr=rd_other',
          amountPaise: 7400,
          currency: 'INR',
        }),
    }));
    const unboundService = new RidesUpiQrProviderService({ fetchImpl: unboundFetch });
    const unboundErr = await unboundService
      .createQr({ companyId: 'comp_a', rideId: 'rd_1', amountPaise: 7400, now: NOW, env: LIVE_QR_ENV })
      .catch((error) => error);
    expect(errorResponse(unboundErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'QR_PAYLOAD_NOT_BOUND',
      reason: 'QR_RIDE_ID_NOT_BOUND',
    });

    const httpFailFetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => JSON.stringify({ error: { code: 'BAD_GATEWAY' } }),
    }));
    const httpFailService = new RidesUpiQrProviderService({ fetchImpl: httpFailFetch });
    const httpErr = await httpFailService
      .createQr({ companyId: 'comp_a', rideId: 'rd_1', amountPaise: 7400, now: NOW, env: LIVE_QR_ENV })
      .catch((error) => error);
    expect(errorResponse(httpErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'HTTP_502:BAD_GATEWAY',
    });

    const timeoutFetch = jest.fn(async () => {
      const error: any = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    const timeoutService = new RidesUpiQrProviderService({ fetchImpl: timeoutFetch });
    const timeoutErr = await timeoutService
      .createQr({ companyId: 'comp_a', rideId: 'rd_1', amountPaise: 7400, now: NOW, env: LIVE_QR_ENV })
      .catch((error) => error);
    expect(errorResponse(timeoutErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'UPI_QR_TIMEOUT',
    });
  });

  it('creates a stored active QR with TTL/payload lock, replays without provider churn, and auto-regenerates after expiry', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_qr'));
    const createSpy = jest.spyOn(h.qrProviderService, 'createQr');
    const expireSpy = jest.spyOn(h.qrProviderService, 'expireQr');
    const env = { RIDE_PAYMENT_QR_TTL_SECONDS: '180' };

    const qr = await h.paymentService.createPaymentQr(RIDER, 'rd_qr', {}, { now: NOW, env });
    expect(qr).toMatchObject({
      rideId: 'rd_qr',
      provider: 'dev-upi-qr',
      amountPaise: 7400,
      currency: 'INR',
      status: 'active',
      devMode: true,
      live: false,
      expiresAt: new Date(NOW.getTime() + 180_000).toISOString(),
    });
    expect(qr.qrId).toMatch(/^rqr_[a-f0-9]{16}$/);
    expect(qr.qrPayload).toContain('am=74.00');
    expect(qr.qrPayload).toContain('tr=rd_qr');
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(expireSpy).not.toHaveBeenCalled();
    expect(h.rides.rows[0]).toMatchObject({
      paymentMode: 'company_qr',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
      version: 5,
    });
    expect(h.rides.rows[0].payment.qr).toMatchObject({
      qrId: qr.qrId,
      status: 'active',
      amountPaise: 7400,
      expiresAt: qr.expiresAt,
    });
    expect(auditCalls(h, 'rides.payment.qr_created')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.qr_created')[0][0].after).toMatchObject({
      qrId: qr.qrId,
      amountPaise: 7400,
      expiresAt: qr.expiresAt,
      provider: 'dev-upi-qr',
    });

    const replay = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr',
      {},
      { now: new Date(NOW.getTime() + 30_000), env },
    );
    expect(replay.qrId).toBe(qr.qrId);
    expect(replay.expiresAt).toBe(qr.expiresAt);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(h.rides.rows[0].version).toBe(5);
    expect(auditCalls(h, 'rides.payment.qr_created')).toHaveLength(1);

    // After TTL, a create request replaces the expired QR (no provider expire needed for an already expired QR).
    const afterExpiry = new Date(NOW.getTime() + 181_000);
    const next = await h.paymentService.createPaymentQr(RIDER, 'rd_qr', { ttlSeconds: 120 }, { now: afterExpiry, env });
    expect(next.qrId).not.toBe(qr.qrId);
    expect(next.status).toBe('active');
    expect(next.expiresAt).toBe(new Date(afterExpiry.getTime() + 120_000).toISOString());
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(expireSpy).not.toHaveBeenCalled();
    expect(h.rides.rows[0].payment.qr).toMatchObject({ qrId: next.qrId, status: 'active' });
    expect(h.rides.rows[0].payment.qrHistory).toHaveLength(1);
    expect(h.rides.rows[0].payment.qrHistory[0]).toMatchObject({
      qrId: qr.qrId,
      status: 'expired',
      replacedByQrId: next.qrId,
    });
    expect(auditCalls(h, 'rides.payment.qr_regenerated')).toHaveLength(1);

    // QR amount reuses a locked payment intent when present.
    await seedRide(h, buildRide('rd_qr_intent'));
    await h.paymentService.selectPaymentMode(RIDER, 'rd_qr_intent', { mode: 'company_qr' }, { now: NOW, env: {} });
    await h.rides.model.updateOne({ rideId: 'rd_qr_intent' }, { $set: { amountDuePaise: 9999 } });
    const intentQr = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_intent',
      { ttlSeconds: 120 },
      { now: NOW, env: {} },
    );
    expect(intentQr.amountPaise).toBe(7400);
    expect(h.rides.rows.find((row) => row.rideId === 'rd_qr_intent')?.payment.order.mode).toBe('company_qr');
  });

  it('regenerates and expires the active QR through provider adapter with audit/history and idempotent expire', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_qr_regen'));
    const createSpy = jest.spyOn(h.qrProviderService, 'createQr');
    const expireSpy = jest.spyOn(h.qrProviderService, 'expireQr');
    const env = {};

    const first = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_regen',
      { ttlSeconds: 600 },
      { now: NOW, env },
    );
    const regenerateAt = new Date(NOW.getTime() + 10_000);
    const second = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_regen',
      { ttlSeconds: 120, regenerate: true },
      { now: regenerateAt, env },
    );
    expect(second.qrId).not.toBe(first.qrId);
    expect(second.status).toBe('active');
    expect(second.expiresAt).toBe(new Date(regenerateAt.getTime() + 120_000).toISOString());
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(expireSpy).toHaveBeenCalledTimes(1);
    expect(expireSpy.mock.calls[0][0]).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_qr_regen',
      qrId: first.qrId,
    });
    expect(h.rides.rows[0].payment.qr).toMatchObject({ qrId: second.qrId, status: 'active' });
    expect(h.rides.rows[0].payment.qrHistory).toHaveLength(1);
    expect(h.rides.rows[0].payment.qrHistory[0]).toMatchObject({
      qrId: first.qrId,
      status: 'expired',
      replacedByQrId: second.qrId,
    });
    expect(auditCalls(h, 'rides.payment.qr_regenerated')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.qr_regenerated')[0][0].after).toMatchObject({
      qrId: second.qrId,
      previousQrId: first.qrId,
      regenerated: true,
    });

    const expiredAt = new Date(NOW.getTime() + 20_000);
    const expired = await h.paymentService.expirePaymentQr(RIDER, 'rd_qr_regen', {}, { now: expiredAt, env });
    expect(expired).toMatchObject({
      qrId: second.qrId,
      status: 'expired',
      expiredAt: expiredAt.toISOString(),
    });
    expect(expireSpy).toHaveBeenCalledTimes(2);
    expect(expireSpy.mock.calls[1][0]).toMatchObject({ qrId: second.qrId });
    expect(h.rides.rows[0].payment.qr).toMatchObject({
      qrId: second.qrId,
      status: 'expired',
      expiredAt: expiredAt.toISOString(),
    });
    expect(h.rides.rows[0].paymentStatus).toBe('pending');
    expect(auditCalls(h, 'rides.payment.qr_expired')).toHaveLength(1);

    // Expiring an already-expired QR is idempotent and does not call provider again.
    const expiredReplay = await h.paymentService.expirePaymentQr(
      RIDER,
      'rd_qr_regen',
      {},
      { now: new Date(expiredAt.getTime() + 5000), env },
    );
    expect(expiredReplay).toMatchObject({ qrId: second.qrId, status: 'expired' });
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(expireSpy).toHaveBeenCalledTimes(2);
    expect(auditCalls(h, 'rides.payment.qr_expired')).toHaveLength(1);

    // Expire with no QR is rejected; client amount fields are rejected before provider/state changes.
    await seedRide(h, buildRide('rd_qr_none'));
    await expect(h.paymentService.expirePaymentQr(RIDER, 'rd_qr_none', {}, { now: NOW, env })).rejects.toBeInstanceOf(
      ConflictException,
    );
    const amountErr = await h.paymentService
      .createPaymentQr(RIDER, 'rd_qr_none', { amountPaise: 1 }, { now: NOW, env })
      .catch((error) => error);
    expect(amountErr).toBeInstanceOf(BadRequestException);
    expect(errorResponse(amountErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED',
      reasonCode: 'CLIENT_AMOUNT_NOT_TRUSTED',
    });
    expect(h.rides.rows.find((row) => row.rideId === 'rd_qr_none')).toMatchObject({ version: 4, paymentStatus: 'pending' });
  });

  it('leaves state untouched when the QR provider fails and creates a live provider QR when configured', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_qr_fail'));
    const spy = jest.spyOn(h.qrProviderService, 'createQr').mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
        reasonCode: 'UPI_QR_TIMEOUT',
        message: 'QR provider timeout',
      }),
    );
    const failure = await h.paymentService
      .createPaymentQr(RIDER, 'rd_qr_fail', {}, { now: NOW, env: {} })
      .catch((error) => error);
    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(failure)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'UPI_QR_TIMEOUT',
    });
    expect(h.rides.rows[0]).toMatchObject({
      paymentStatus: 'pending',
      version: 4,
    });
    expect(h.rides.rows[0].paymentMode).toBeUndefined();
    expect(h.rides.rows[0].payment.qr).toBeUndefined();
    expect(auditCalls(h, 'rides.payment.qr_created')).toHaveLength(0);
    spy.mockRestore();

    const liveFetch = jest.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const upiUri = `upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=${(body.amountPaise / 100).toFixed(2)}&cu=INR&tr=${body.rideId}`;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            qrId: 'qr_live_service_1',
            rideId: body.rideId,
            upiUri,
            qrPayload: upiUri,
            amountPaise: body.amountPaise,
            currency: 'INR',
            expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
          }),
      };
    });
    const liveHarness = buildHarness({ qrFetchImpl: liveFetch });
    await seedRide(liveHarness, buildRide('rd_qr_live'));
    const liveQr = await liveHarness.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_live',
      { ttlSeconds: 120 },
      { now: NOW, env: LIVE_QR_ENV },
    );
    expect(liveQr).toMatchObject({
      qrId: 'qr_live_service_1',
      provider: 'http-upi-qr',
      amountPaise: 7400,
      status: 'active',
      live: true,
      devMode: false,
      disclosure: RIDE_UPI_QR_LIVE_DISCLOSURE,
    });
    expect(liveHarness.rides.rows[0].payment.qr).toMatchObject({
      qrId: 'qr_live_service_1',
      status: 'active',
      live: true,
      devMode: false,
    });
  });

  it('exposes QR/polling status and emits one rider voice-chime event when a company QR payment is captured', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_qr_paid'));
    const qr = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_paid',
      { ttlSeconds: 600 },
      { now: NOW, env: {} },
    );

    const polling = await h.paymentService.getPaymentStatus('comp_a', 'rd_qr_paid', {
      now: new Date(NOW.getTime() + 10_000),
      env: { RIDE_PAYMENT_POLL_MS: '1500' },
    });
    expect(polling).toMatchObject({
      rideId: 'rd_qr_paid',
      mode: 'company_qr',
      status: 'pending',
      qrStatus: 'active',
      pollIntervalMs: 1500,
      qr: expect.objectContaining({ qrId: qr.qrId, status: 'active', amountPaise: 7400 }),
    });
    const expiredPolling = await h.paymentService.getCustomerPaymentStatus(CUSTOMER, 'rd_qr_paid', {
      now: new Date(NOW.getTime() + 700_000),
      env: {},
    });
    expect(expiredPolling).toMatchObject({
      status: 'pending',
      qrStatus: 'expired',
      qr: expect.objectContaining({ qrId: qr.qrId, status: 'expired' }),
    });
    const riderPolling = await h.paymentService.getRiderPaymentStatus(RIDER, 'rd_qr_paid', { now: NOW, env: {} });
    expect(riderPolling).toMatchObject({ qrStatus: 'active', chimePending: false });

    const confirmation = {
      companyId: 'comp_a',
      rideId: 'rd_qr_paid',
      mode: 'company_qr',
      amountPaise: 7400,
      currency: 'INR',
      providerPaymentId: 'pay_qr_paid_1',
      actorId: 'webhook',
      now: new Date(NOW.getTime() + 30_000),
      env: {},
    };
    const paid = await h.paymentService.confirmOnlinePayment(confirmation);
    expect(paid).toMatchObject({
      rideId: 'rd_qr_paid',
      mode: 'company_qr',
      status: 'paid',
      amountPaidPaise: 7400,
      paymentReference: 'pay_qr_paid_1',
      qrStatus: 'paid',
      qr: expect.objectContaining({ qrId: qr.qrId, status: 'paid' }),
      replayed: false,
      completed: true,
    });
    const stored = h.rides.rows[0];
    expect(stored).toMatchObject({
      status: 'completed',
      paymentMode: 'company_qr',
      paymentStatus: 'paid',
      payment: expect.objectContaining({
        qr: expect.objectContaining({ qrId: qr.qrId, status: 'paid' }),
      }),
    });
    const chimeEvents = (stored.events ?? []).filter((event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE);
    expect(chimeEvents).toHaveLength(1);
    expect(chimeEvents[0].seq).toBeGreaterThan(1);
    expect(stored.eventSequence).toBe(chimeEvents[0].seq);
    expect(chimeEvents[0].data).toMatchObject({
      mode: 'company_qr',
      qrId: qr.qrId,
      amountPaise: 7400,
      paymentReference: 'pay_qr_paid_1',
      paymentStatus: 'paid',
      chime: true,
      voiceChime: true,
      chimeType: 'payment_received',
      sound: RIDE_PAYMENT_CHIME_SOUND,
      event: 'rider.payment_chime',
      deviceEvent: 'voice_chime',
      paidAt: new Date(NOW.getTime() + 30_000).toISOString(),
    });

    const duplicate = await h.paymentService.confirmOnlinePayment({
      ...confirmation,
      now: new Date(NOW.getTime() + 40_000),
    });
    expect(duplicate).toMatchObject({ status: 'paid', replayed: true, completed: true });
    expect((h.rides.rows[0].events ?? []).filter((event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE)).toHaveLength(1);
    expect(h.rides.rows[0].eventSequence).toBe(chimeEvents[0].seq);
    expect(h.financials.rows).toHaveLength(1);
    expect(h.entries.rows).toHaveLength(2);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);

    const afterPaid = await h.paymentService.getRiderPaymentStatus(RIDER, 'rd_qr_paid', {
      now: new Date(NOW.getTime() + 50_000),
      env: {},
    });
    expect(afterPaid).toMatchObject({
      status: 'paid',
      qrStatus: 'paid',
      qr: expect.objectContaining({ status: 'paid' }),
      chimePending: false,
    });
  });

  it('emits exactly one chime event/ledger set under concurrent company QR confirmations', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_qr_conc'));
    const qr = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr_conc',
      { ttlSeconds: 600 },
      { now: NOW, env: {} },
    );
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.paymentService.confirmOnlinePayment({
          companyId: 'comp_a',
          rideId: 'rd_qr_conc',
          mode: 'company_qr',
          amountPaise: 7400,
          currency: 'INR',
          providerPaymentId: 'pay_qr_conc',
          actorId: 'webhook',
          now: new Date(NOW.getTime() + 30_000),
          env: {},
        }),
      ),
    );
    expect(results.every((row) => row.status === 'paid')).toBe(true);
    expect(results.filter((row) => row.replayed === false)).toHaveLength(1);
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.entries.rows).toHaveLength(2);
    expect((h.rides.rows[0].events ?? []).filter((event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE)).toHaveLength(1);
    expect(h.rides.rows[0].payment.qr).toMatchObject({ qrId: qr.qrId, status: 'paid' });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
  });
});
