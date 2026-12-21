import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RidePaymentIntentService } from './ride-payment-intent.service';
import {
  RidesPaymentProviderService,
  resolveRidesPaymentGateway,
} from './ride-payment-provider.service';
import {
  RIDE_LIVE_GATEWAY_DISCLOSURE,
  RIDE_TEST_GATEWAY_DISCLOSURE,
  resolveRideGatewayProviderSelection,
} from './ride-payment-provider.rules';
import { RIDE_DEV_GATEWAY_DISCLOSURE } from './ride-payment.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const RAZORPAY_TEST_ENV = {
  NODE_ENV: 'development',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_test_abc123',
  RAZORPAY_KEY_SECRET: 'test_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'test_webhook_abcdef',
};
const RAZORPAY_LIVE_PROD_ENV = {
  NODE_ENV: 'production',
  RIDES_SETTLEMENT_MODE: 'route_split',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_live_abc123',
  RAZORPAY_KEY_SECRET: 'live_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'live_webhook_abcdef',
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

function buildHarness(options: { fetchImpl?: (url: string, init?: any) => Promise<any> } = {}) {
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
  const providerService = new RidesPaymentProviderService(
    options.fetchImpl ? { fetchImpl: options.fetchImpl } : {},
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
    providerService,
  );
  return {
    paymentService,
    financialService,
    ledgerService,
    providerService,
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
  const status = String(ride.status);
  if (status !== 'completed' && status !== 'cancelled_by_customer' && status !== 'refunded') {
    await h.assignments.model.create({
      assignmentId: ride.assignment?.assignmentId ?? `asg_${ride.rideId}`,
      companyId: ride.companyId,
      rideId: ride.rideId,
      riderId: ride.assignment?.riderId ?? 'rider_1',
      vehicleId: ride.assignment?.vehicleId ?? 'veh_1',
      status,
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
  }
  return ride;
}

function auditCalls(h: ReturnType<typeof buildHarness>, action: string) {
  return h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === action);
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('Local Rides payment provider + per-ride payment intent (Phase 4.1)', () => {
  it('selects dev/razorpay provider via RIDES_GATEWAY_PROVIDER and fails closed in production', () => {
    const devSelection = resolveRideGatewayProviderSelection({});
    expect(devSelection).toMatchObject({ ok: true, selected: 'dev', provider: 'dev', gatewayMode: 'dev' });
    const devGateway = resolveRidesPaymentGateway({});
    expect(devGateway).toMatchObject({
      key: 'dev',
      providerName: 'rides-dev-gateway',
      gatewayMode: 'dev',
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_GATEWAY_DISCLOSURE,
    });

    expect(() => resolveRidesPaymentGateway({ NODE_ENV: 'production' })).toThrow(ServiceUnavailableException);
    const prodMissing = (() => {
      try {
        resolveRidesPaymentGateway({ NODE_ENV: 'production' });
      } catch (error) {
        return error;
      }
    })();
    expect(errorResponse(prodMissing)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
    });

    const prodDev = (() => {
      try {
        resolveRidesPaymentGateway({ NODE_ENV: 'production', RIDES_GATEWAY_PROVIDER: 'dev' });
      } catch (error) {
        return error;
      }
    })();
    expect(errorResponse(prodDev)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });

    const prodTestKeys = (() => {
      try {
        resolveRidesPaymentGateway({ ...RAZORPAY_LIVE_PROD_ENV, RAZORPAY_KEY_ID: 'rzp_test_abc123' });
      } catch (error) {
        return error;
      }
    })();
    expect(errorResponse(prodTestKeys)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION',
    });

    const unsupported = (() => {
      try {
        resolveRidesPaymentGateway({ RIDES_GATEWAY_PROVIDER: 'paytm' });
      } catch (error) {
        return error;
      }
    })();
    expect(errorResponse(unsupported)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'UNSUPPORTED_PROVIDER',
    });

    const testGateway = resolveRidesPaymentGateway(RAZORPAY_TEST_ENV);
    expect(testGateway).toMatchObject({
      key: 'razorpay',
      providerName: 'razorpay',
      gatewayMode: 'test',
      live: false,
      devMode: false,
      disclosure: RIDE_TEST_GATEWAY_DISCLOSURE,
    });
    const liveGateway = resolveRidesPaymentGateway(RAZORPAY_LIVE_PROD_ENV);
    expect(liveGateway).toMatchObject({
      key: 'razorpay',
      providerName: 'razorpay',
      gatewayMode: 'live',
      live: true,
      devMode: false,
      disclosure: RIDE_LIVE_GATEWAY_DISCLOSURE,
    });
  });

  it('creates one deterministic end-of-ride intent/order, rejects client amounts, and keeps the amount locked', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_order'));
    const createSpy = jest.spyOn(h.providerService, 'createOrder');

    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_order',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(order).toMatchObject({
      rideId: 'rd_order',
      provider: 'rides-dev-gateway',
      amountPaise: 7400,
      currency: 'INR',
      status: 'pending',
      paymentStage: 'end_of_ride',
      devMode: true,
      live: false,
    });
    expect(order.intentId).toMatch(/^rpi_[a-f0-9]{24}$/);
    expect(order.paymentId).toMatch(/^rpay_[a-f0-9]{16}$/);
    expect(order.providerOrderId).toMatch(/^dev_order_[a-f0-9]{20}$/);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_order',
      mode: 'online',
      amountPaise: 7400,
    });

    expect(h.paymentIntents.rows).toHaveLength(1);
    expect(h.paymentIntents.rows[0]).toMatchObject({
      intentId: order.intentId,
      paymentId: order.paymentId,
      companyId: 'comp_a',
      rideId: 'rd_order',
      mode: 'online',
      phase: 'end_of_ride',
      status: 'pending',
      amountPaise: 7400,
      lockedAmountPaise: 7400,
      lockedAmountSource: 'ride_financial_preview',
      provider: 'rides-dev-gateway',
      providerOrderId: order.providerOrderId,
      providerState: 'created',
      gatewayMode: 'dev',
      devMode: true,
      live: false,
    });
    expect(h.paymentIntents.rows[0].lockedFareSnapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.paymentIntents.rows[0].idempotencyKeyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.rides.rows[0]).toMatchObject({
      paymentMode: 'online',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
      version: 5,
    });
    expect(h.rides.rows[0].payment).toMatchObject({
      mode: 'online',
      status: 'pending',
      intentId: order.intentId,
      paymentId: order.paymentId,
      providerOrderId: order.providerOrderId,
      phase: 'end_of_ride',
    });
    expect(h.rides.rows[0].payment.order).toMatchObject({
      intentId: order.intentId,
      paymentStage: 'end_of_ride',
      amountPaise: 7400,
    });
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.order_created')[0][0].after).toMatchObject({
      amountPaise: 7400,
      intentId: order.intentId,
      paymentStage: 'end_of_ride',
    });

    // Replay returns the same locked order without a second provider call or audit.
    const replay = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_order',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 5000), env: {} },
    );
    expect(replay).toMatchObject({
      paymentId: order.paymentId,
      intentId: order.intentId,
      providerOrderId: order.providerOrderId,
      amountPaise: 7400,
    });
    expect(h.paymentIntents.rows).toHaveLength(1);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);

    // Client cannot reprice/replace the locked amount; retries stay on locked 7400.
    await h.rides.model.updateOne({ rideId: 'rd_order' }, { $set: { amountDuePaise: 9999 } });
    const lockedReplay = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_order',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 9000), env: {} },
    );
    expect(lockedReplay).toMatchObject({
      paymentId: order.paymentId,
      providerOrderId: order.providerOrderId,
      amountPaise: 7400,
    });

    await seedRide(h, buildRide('rd_client_amount'));
    for (const payload of [
      { mode: 'online', amountPaise: 1 },
      { mode: 'online', amount: 99 },
      { mode: 'online', totalChargePaise: 500 },
    ]) {
      const err = await h.paymentService
        .createPaymentOrder(CUSTOMER, 'rd_client_amount', payload, { now: NOW, env: {} })
        .catch((error) => error);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(errorResponse(err)).toMatchObject({
        code: 'RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED',
        reasonCode: 'CLIENT_AMOUNT_NOT_TRUSTED',
      });
    }
    expect(h.paymentIntents.rows.filter((row) => row.rideId === 'rd_client_amount')).toHaveLength(0);
    expect(h.rides.rows.find((row) => row.rideId === 'rd_client_amount')).toMatchObject({
      paymentStatus: 'pending',
      version: 4,
    });

    // Direct intent service call with a different amount is rejected as locked mismatch.
    const intentService = new RidePaymentIntentService(h.paymentIntents.model, h.providerService);
    const mismatch = await intentService
      .createOrderIntent({
        companyId: 'comp_a',
        rideId: 'rd_order',
        mode: 'online',
        amountPaise: 7500,
        env: {},
        now: NOW,
      })
      .catch((error) => error);
    expect(mismatch).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(mismatch)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'LOCKED_AMOUNT_CHANGED',
      expectedAmountPaise: 7400,
      receivedAmountPaise: 7500,
    });
  });

  it('collapses concurrent order creation for the same ride/mode onto one intent and one provider call', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_conc'));
    const createSpy = jest.spyOn(h.providerService, 'createOrder');
    const orders = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.paymentService.createPaymentOrder(CUSTOMER, 'rd_conc', { mode: 'online' }, { now: NOW, env: {} }),
      ),
    );
    const ids = new Set(orders.map((order) => order.intentId));
    expect(ids.size).toBe(1);
    expect(new Set(orders.map((order) => order.providerOrderId)).size).toBe(1);
    expect(orders.every((order) => order.amountPaise === 7400)).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(h.paymentIntents.rows.filter((row) => row.rideId === 'rd_conc')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);
    expect(h.rides.rows[0].paymentStatus).toBe('pending');
  });

  it('creates prepaid intent before driver assignment from the immutable fare snapshot without a commission preview', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_prepaid_search', {
        status: 'searching_driver',
        assignment: {},
      }),
    );
    const order = await h.paymentService.createPrepaidPaymentOrder(
      CUSTOMER,
      'rd_prepaid_search',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(order).toMatchObject({
      rideId: 'rd_prepaid_search',
      amountPaise: 7400,
      paymentStage: 'prepaid',
      provider: 'rides-dev-gateway',
    });
    expect(h.paymentIntents.rows[0]).toMatchObject({
      rideId: 'rd_prepaid_search',
      phase: 'prepaid',
      amountPaise: 7400,
      lockedAmountSource: 'ride_fare_snapshot',
      status: 'pending',
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'searching_driver',
      paymentMode: 'online',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
    });

    const tampered = buildHarness();
    await seedRide(
      tampered,
      buildRide('rd_prepaid_tamper', {
        status: 'searching_driver',
        assignment: {},
        fareSnapshot: {
          ...buildRide('rd_prepaid_tamper').fareSnapshot,
          totalChargePaise: 9999,
        },
      }),
    );
    const err = await tampered.paymentService
      .createPrepaidPaymentOrder(CUSTOMER, 'rd_prepaid_tamper', { mode: 'online' }, { now: NOW, env: {} })
      .catch((error) => error);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(errorResponse(err)).toMatchObject({ code: 'RIDE_FINANCIAL_SNAPSHOT_INVALID' });
    expect(tampered.paymentIntents.rows).toHaveLength(0);
    expect(tampered.rides.rows[0]).toMatchObject({ paymentStatus: 'pending', status: 'searching_driver' });
  });

  it('leaves ride/payment state untouched when the provider fails and succeeds on retry', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_fail'));
    const spy = jest.spyOn(h.providerService, 'createOrder').mockRejectedValueOnce(
      new ServiceUnavailableException({
        code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
        reasonCode: 'TIMEOUT',
        message: 'provider timeout',
      }),
    );
    const failure = await h.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_fail', { mode: 'online' }, { now: NOW, env: {} })
      .catch((error) => error);
    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(failure)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'TIMEOUT',
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      version: 4,
    });
    expect(h.rides.rows[0].paymentMode).toBeUndefined();
    expect(h.paymentIntents.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(0);
    spy.mockRestore();

    const recovered = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_fail',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(recovered).toMatchObject({
      rideId: 'rd_fail',
      amountPaise: 7400,
      status: 'pending',
      provider: 'rides-dev-gateway',
    });
    expect(h.paymentIntents.rows).toHaveLength(1);
    expect(h.rides.rows[0].paymentStatus).toBe('pending');
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);
  });

  it('supports prepaid intents: locked upfront capture, idempotent replay, then completion once after drop', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_prepaid', {
        status: 'in_progress',
        assignment: {
          assignmentId: 'asg_rd_prepaid',
          riderId: 'rider_1',
          vehicleId: 'veh_1',
          status: 'in_progress',
          isActive: true,
        },
      }),
    );

    const prepaid = await h.paymentService.createPrepaidPaymentOrder(
      CUSTOMER,
      'rd_prepaid',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(prepaid).toMatchObject({
      rideId: 'rd_prepaid',
      provider: 'rides-dev-gateway',
      amountPaise: 7400,
      status: 'pending',
      paymentStage: 'prepaid',
      devMode: true,
      live: false,
    });
    expect(prepaid.intentId).toMatch(/^rpi_/);
    expect(h.paymentIntents.rows[0]).toMatchObject({
      rideId: 'rd_prepaid',
      mode: 'online',
      phase: 'prepaid',
      status: 'pending',
      amountPaise: 7400,
      lockedAmountSource: 'ride_financial_preview',
    });
    // Ride stays in progress; no financial/ledger/counter mutation at order creation.
    expect(h.rides.rows[0]).toMatchObject({
      status: 'in_progress',
      paymentMode: 'online',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
      version: 5,
    });
    expect(h.rides.rows[0].payment).toMatchObject({
      prepaid: true,
      phase: 'prepaid',
      intentId: prepaid.intentId,
      providerOrderId: prepaid.providerOrderId,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.order_created')[0][0].after).toMatchObject({
      paymentStage: 'prepaid',
      prepaid: true,
      amountPaise: 7400,
    });

    const replayOrder = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_prepaid',
      { mode: 'online', prepaid: true },
      { now: new Date(NOW.getTime() + 1000), env: {} },
    );
    expect(replayOrder.intentId).toBe(prepaid.intentId);
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);

    const confirmed = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_prepaid',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      providerOrderId: prepaid.providerOrderId,
      paymentId: prepaid.paymentId,
      providerPaymentId: 'pay_prepaid_1',
      actorId: 'webhook',
      now: new Date(NOW.getTime() + 30_000),
      env: {},
    });
    expect(confirmed).toMatchObject({
      rideId: 'rd_prepaid',
      mode: 'online',
      status: 'paid',
      paymentStage: 'prepaid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      paymentReference: 'pay_prepaid_1',
      replayed: false,
      completed: false,
      financial: null,
      ledger: null,
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'in_progress',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      version: 6,
    });
    expect(h.rides.rows[0].payment).toMatchObject({
      prepaid: true,
      phase: 'prepaid',
      status: 'paid',
      paymentReference: 'pay_prepaid_1',
      intentId: prepaid.intentId,
    });
    expect(h.paymentIntents.rows[0]).toMatchObject({
      status: 'paid',
      providerPaymentId: 'pay_prepaid_1',
      paymentReference: 'pay_prepaid_1',
      providerOrderId: prepaid.providerOrderId,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(h.assignments.rows[0]).toMatchObject({ isActive: true, status: 'in_progress' });
    expect(auditCalls(h, 'rides.payment.prepaid_confirmed')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(0);

    // Duplicate prepaid webhook replays without further state/audit mutation.
    const duplicate = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_prepaid',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      providerOrderId: prepaid.providerOrderId,
      paymentId: prepaid.paymentId,
      providerPaymentId: 'pay_prepaid_1',
      actorId: 'webhook',
      now: new Date(NOW.getTime() + 40_000),
      env: {},
    });
    expect(duplicate).toMatchObject({ status: 'paid', replayed: true, completed: false });
    expect(h.rides.rows[0].version).toBe(6);
    expect(auditCalls(h, 'rides.payment.prepaid_confirmed')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(0);

    // Simulate drop OTP -> payment_pending, then rider mode selection completes once using prepaid capture.
    await h.rides.model.updateOne(
      { rideId: 'rd_prepaid' },
      { $set: { status: 'payment_pending' } },
    );
    await h.assignments.model.updateOne(
      { rideId: 'rd_prepaid' },
      { $set: { status: 'payment_pending' } },
    );
    const completed = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_prepaid',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 60_000), env: {} },
    );
    expect(completed).toMatchObject({
      rideId: 'rd_prepaid',
      mode: 'online',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });
    expect(h.rides.rows[0].status).toBe('completed');
    expect(h.financials.rows).toHaveLength(1);
    expect(h.financials.rows[0]).toMatchObject({
      rideId: 'rd_prepaid',
      paymentMode: 'online',
      paymentStatus: 'paid',
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      paymentReference: 'pay_prepaid_1',
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 1, onlineRides: 1, cashRides: 0 });
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
    });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    expect(h.paymentIntents.rows.filter((row) => row.rideId === 'rd_prepaid')).toHaveLength(1);

    const completionReplay = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_prepaid',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 120_000), env: {} },
    );
    expect(completionReplay).toMatchObject({ status: 'paid', amountPaidPaise: 7400 });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.entries.rows).toHaveLength(2);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);

    // Prepaid confirmation on a payment_pending ride is rejected if amount/order mismatches.
    await seedRide(h, buildRide('rd_prepaid_bad'));
    const second = await h.paymentService.createPrepaidPaymentOrder(
      CUSTOMER,
      'rd_prepaid_bad',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    const bad = await h.paymentService
      .confirmOnlinePayment({
        companyId: 'comp_a',
        rideId: 'rd_prepaid_bad',
        mode: 'online',
        amountPaise: 7399,
        providerOrderId: second.providerOrderId,
        providerPaymentId: 'pay_bad',
        now: NOW,
        env: {},
      })
      .catch((error) => error);
    expect(bad).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(bad)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'AMOUNT_MISMATCH',
    });
    expect(h.rides.rows.find((row) => row.rideId === 'rd_prepaid_bad')).toMatchObject({
      paymentStatus: 'pending',
    });
    expect(h.paymentIntents.rows.find((row) => row.rideId === 'rd_prepaid_bad')).toMatchObject({
      status: 'pending',
    });
    expect(auditCalls(h, 'rides.payment.prepaid_confirmed')).toHaveLength(1);

    await expect(
      h.paymentService.createPrepaidPaymentOrder(
        CUSTOMER,
        'rd_prepaid',
        { mode: 'online' },
        { now: NOW, env: {} },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates Razorpay orders through the shared provider interface with server-locked amount and maps failures', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: 'order_rzp_test_1',
            amount: 7400,
            currency: 'INR',
          }),
      };
    });
    const h = buildHarness({ fetchImpl });
    await seedRide(h, buildRide('rd_rzp'));
    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_rzp',
      { mode: 'online' },
      { now: NOW, env: RAZORPAY_TEST_ENV },
    );
    expect(order).toMatchObject({
      rideId: 'rd_rzp',
      provider: 'razorpay',
      providerOrderId: 'order_rzp_test_1',
      amountPaise: 7400,
      currency: 'INR',
      status: 'pending',
      paymentStage: 'end_of_ride',
      devMode: false,
      live: false,
      checkout: {
        provider: 'razorpay',
        keyId: 'rzp_test_abc123',
        orderId: 'order_rzp_test_1',
        amountPaise: 7400,
        currency: 'INR',
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.razorpay.com/v1/orders');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.authorization).toBe(
      `Basic ${Buffer.from('rzp_test_abc123:test_secret_abcdef').toString('base64')}`,
    );
    expect(calls[0].init.headers['x-razorpay-idempotency-key']).toBe(
      `comp_a|rd_rzp|online|7400`,
    );
    const body = JSON.parse(calls[0].init.body);
    expect(body).toMatchObject({
      amount: 7400,
      currency: 'INR',
      notes: {
        companyId: 'comp_a',
        rideId: 'rd_rzp',
        mode: 'online',
        intentId: order.intentId,
        paymentId: order.paymentId,
      },
    });
    expect(body.receipt.length).toBeLessThanOrEqual(40);
    expect(h.paymentIntents.rows[0]).toMatchObject({
      rideId: 'rd_rzp',
      provider: 'razorpay',
      providerOrderId: 'order_rzp_test_1',
      gatewayMode: 'test',
      live: false,
      devMode: false,
      amountPaise: 7400,
      checkout: expect.objectContaining({ keyId: 'rzp_test_abc123', orderId: 'order_rzp_test_1' }),
    });

    // Replay must not call Razorpay again.
    const replay = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_rzp',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 2000), env: RAZORPAY_TEST_ENV },
    );
    expect(replay.providerOrderId).toBe('order_rzp_test_1');
    expect(calls).toHaveLength(1);

    // Provider response amount mismatch fails closed with no intent/ride mutation.
    const mismatchFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'order_wrong', amount: 100, currency: 'INR' }),
    }));
    const mismatchHarness = buildHarness({ fetchImpl: mismatchFetch });
    await seedRide(mismatchHarness, buildRide('rd_rzp_bad'));
    const mismatchErr = await mismatchHarness.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_rzp_bad', { mode: 'online' }, { now: NOW, env: RAZORPAY_TEST_ENV })
      .catch((error) => error);
    expect(mismatchErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(mismatchErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'INVALID_ORDER_RESPONSE',
    });
    expect(mismatchHarness.paymentIntents.rows).toHaveLength(0);
    expect(mismatchHarness.rides.rows[0]).toMatchObject({ paymentStatus: 'pending', version: 4 });

    // Provider HTTP failure maps to RIDE_PAYMENT_PROVIDER_UNAVAILABLE and no state change.
    const httpFailFetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => JSON.stringify({ error: { code: 'BAD_GATEWAY' } }),
    }));
    const httpHarness = buildHarness({ fetchImpl: httpFailFetch });
    await seedRide(httpHarness, buildRide('rd_rzp_http'));
    const httpErr = await httpHarness.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_rzp_http', { mode: 'online' }, { now: NOW, env: RAZORPAY_TEST_ENV })
      .catch((error) => error);
    expect(httpErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(httpErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'HTTP_502:BAD_GATEWAY',
    });
    expect(httpHarness.paymentIntents.rows).toHaveLength(0);
    expect(httpHarness.rides.rows[0]).toMatchObject({ paymentStatus: 'pending', version: 4 });

    // Production route_split + live keys + provider works with the same interface.
    const liveFetch = jest.fn(async (_url: string, init: any) => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ id: 'order_rzp_live_1', amount: JSON.parse(init.body).amount, currency: 'INR' }),
    }));
    const prodHarness = buildHarness({ fetchImpl: liveFetch });
    await seedRide(prodHarness, buildRide('rd_rzp_prod'));
    const liveOrder = await prodHarness.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_rzp_prod',
      { mode: 'online' },
      { now: NOW, env: RAZORPAY_LIVE_PROD_ENV },
    );
    expect(liveOrder).toMatchObject({
      provider: 'razorpay',
      providerOrderId: 'order_rzp_live_1',
      amountPaise: 7400,
      live: true,
      devMode: false,
    });
    expect(liveFetch).toHaveBeenCalledTimes(1);
  });
});
