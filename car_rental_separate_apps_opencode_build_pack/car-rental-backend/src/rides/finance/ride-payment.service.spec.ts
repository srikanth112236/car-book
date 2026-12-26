import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RideCompanyRevenueService } from './ride-company-revenue.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const CASH_ENV = { RIDES_CASH_MODE_ENABLED: 'true' };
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
    dropOtpVerifiedAt: NOW,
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

function buildHarness(options: { cashback?: any } = {}) {
  const financials = createInMemoryModel({
    name: 'ride_financials',
    unique: [{ fields: ['rideId'] }],
  });
  const paymentIntents = createInMemoryModel({
    name: 'ride_payment_intents',
    unique: [
      { name: 'ux_ride_payment_intents_intent_id', fields: ['intentId'] },
      { name: 'ux_ride_payment_intents_company_ride_mode', fields: ['companyId', 'rideId', 'mode'] },
    ],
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
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const companyRevenueModel = createInMemoryModel({
    name: 'ride_company_revenue_entries',
    unique: [
      { fields: ['revenueId'] },
      { fields: ['rideId'] },
    ],
  });
  const companyRevenue = new RideCompanyRevenueService(
    companyRevenueModel.model,
    audit as any,
  );
  const financialService = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
  );
  const ledgerService = new MobilityLedgerService(entries.model, states.model, audit as any);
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
    undefined,
    undefined,
    options.cashback as any,
    undefined,
    companyRevenue,
  );
  return {
    paymentService,
    financialService,
    ledgerService,
    companyRevenue,
    companyRevenueModel,
    financials,
    paymentIntents,
    counters,
    rides,
    assignments,
    availabilities,
    states,
    entries,
    audit,
  };
}

async function seedRide(h: ReturnType<typeof buildHarness>, ride: Record<string, any>) {
  await h.rides.model.create(ride);
  if (String(ride.status) === 'payment_pending') {
    await h.assignments.model.create({
      assignmentId: ride.assignment?.assignmentId ?? `asg_${ride.rideId}`,
      companyId: ride.companyId,
      rideId: ride.rideId,
      riderId: ride.assignment?.riderId ?? 'rider_1',
      vehicleId: ride.assignment?.vehicleId ?? 'veh_1',
      status: 'payment_pending',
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

describe('RidePaymentService end-ride payment selection + completion idempotency (Phase 3.3)', () => {
  it('selects online/company_qr pending states, creates a stored pending order + company QR, and supports customer order/status', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_1'));

    const online = await h.paymentService.selectPaymentMode(RIDER, 'rd_1', { mode: 'online' }, { now: NOW, env: {} });
    expect(online).toMatchObject({
      rideId: 'rd_1',
      mode: 'online',
      status: 'pending',
      amountDuePaise: 7400,
      amountPaidPaise: 0,
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentMode: 'online',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
      version: 5,
    });
    expect(h.rides.rows[0].payment.order).toMatchObject({
      rideId: 'rd_1',
      mode: 'online',
      provider: 'rides-dev-gateway',
      amountPaise: 7400,
      status: 'pending',
      devMode: true,
      live: false,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.mode_selected')).toHaveLength(1);

    // Replay service call with same mode returns existing pending state (no version bump/audit/order churn).
    const replay = await h.paymentService.selectPaymentMode(RIDER, 'rd_1', { mode: 'online' }, { now: NOW, env: {} });
    expect(replay).toMatchObject({ mode: 'online', status: 'pending', amountDuePaise: 7400 });
    expect(h.rides.rows[0].version).toBe(5);
    expect(auditCalls(h, 'rides.payment.mode_selected')).toHaveLength(1);

    // Switching to company_qr pending updates mode/order and drops stale fields.
    const qrMode = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_1',
      { mode: 'company_qr' },
      { now: NOW, env: {} },
    );
    expect(qrMode).toMatchObject({ mode: 'company_qr', status: 'pending', amountDuePaise: 7400 });
    expect(h.rides.rows[0].version).toBe(6);
    expect(h.rides.rows[0].payment.order.mode).toBe('company_qr');

    const qr = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_1',
      { ttlSeconds: 120 },
      { now: NOW, env: {} },
    );
    expect(qr).toMatchObject({
      rideId: 'rd_1',
      amountPaise: 7400,
      currency: 'INR',
      provider: 'dev-upi-qr',
      expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
      devMode: true,
      live: false,
    });
    expect(qr.qrId).toMatch(/^rqr_[a-f0-9]{16}$/);
    expect(qr.qrPayload).toContain('tr=rd_1');
    expect(h.rides.rows[0].payment.qr).toMatchObject({ qrId: qr.qrId, expiresAt: qr.expiresAt });
    expect(h.rides.rows[0].payment.order.mode).toBe('company_qr');

    const status = await h.paymentService.getCustomerPaymentStatus(CUSTOMER, 'rd_1');
    expect(status).toMatchObject({
      rideId: 'rd_1',
      mode: 'company_qr',
      status: 'pending',
      amountDuePaise: 7400,
      amountPaidPaise: 0,
      qr: expect.objectContaining({ qrId: qr.qrId }),
    });

    // Customer order endpoint: server-side locked amount, idempotent order replay, no client amount field.
    await seedRide(h, buildRide('rd_order', { customerId: 'cust_1' }));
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
      devMode: true,
      live: false,
    });
    expect(order.paymentId).toMatch(/^rpay_[a-f0-9]{16}$/);
    const order2 = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_order',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 5000), env: {} },
    );
    expect(order2.paymentId).toBe(order.paymentId);
    expect(order2.providerOrderId).toBe(order.providerOrderId);
    expect(auditCalls(h, 'rides.payment.order_created')).toHaveLength(1);
    const orderStatus = await h.paymentService.getCustomerPaymentStatus(CUSTOMER, 'rd_order');
    expect(orderStatus).toMatchObject({ mode: 'online', status: 'pending', amountDuePaise: 7400 });
    expect(orderStatus.qr).toBeUndefined();
  });

  it('completes a cash ride, records dues = commission + platform fee (+ tax/pass-through), releases assignment and replays idempotently', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_cash'));

    const result = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash',
      { mode: 'cash' },
      { now: NOW, env: CASH_ENV },
    );
    expect(result).toMatchObject({
      rideId: 'rd_cash',
      mode: 'cash',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      paidAt: NOW.toISOString(),
    });
    expect(result.qr).toBeUndefined();
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      version: 5,
      completedAt: NOW,
    });
    expect(h.rides.rows[0].payment).toMatchObject({
      mode: 'cash',
      status: 'paid',
      confirmedCashReceived: true,
      cashCollectedPaise: 7400,
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.financials.rows[0]).toMatchObject({
      rideId: 'rd_cash',
      riderId: 'rider_1',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      platformFeeChargePaise: 300,
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      paidAt: NOW,
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 1, onlineRides: 0, cashRides: 1 });
    expect(h.assignments.rows[0]).toMatchObject({
      status: 'completed',
      isActive: false,
      endedAt: NOW,
      version: 3,
    });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE', version: 4 });
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
      ['cash_collected', -7400],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 1365,
      signedBalancePaise: -1365,
    });
    expect((await h.ledgerService.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.completed')[0][0]).toMatchObject({
      entity: 'rides.payment',
      entityId: 'rd_cash',
      after: expect.objectContaining({
        mode: 'cash',
        status: 'paid',
        amountDuePaise: 7400,
        duesPaise: 1365,
        ledgerEntryTypes: ['ride_fare', 'commission', 'cash_collected'],
      }),
    });

    // Replay is idempotent: no extra financial/counter/ledger/audit/balance mutation.
    const replay = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash',
      { mode: 'cash' },
      { now: new Date(NOW.getTime() + 60_000), env: CASH_ENV },
    );
    expect(replay).toMatchObject({ mode: 'cash', status: 'paid', amountPaidPaise: 7400 });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.entries.rows).toHaveLength(3);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });
  });

  it('records tax + pass-through in cash dues and supports pending cash until confirmedCashReceived', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_tax', {
        amountDuePaise: 7550,
        fareSnapshot: {
          ...buildRide('rd_tax').fareSnapshot,
          taxPaise: 50,
          passThroughPaise: 100,
          totalChargePaise: 7550,
        },
      }),
    );
    const result = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_tax',
      { mode: 'cash' },
      { now: NOW, env: CASH_ENV },
    );
    expect(result).toMatchObject({ status: 'paid', amountDuePaise: 7550, amountPaidPaise: 7550 });
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      duesPaise: 1515, // commission 1065 + platform fee 300 + tax 50 + pass-through 100
      payablePaise: 0,
    });

    const pendingHarness = buildHarness();
    await seedRide(pendingHarness, buildRide('rd_cash_pending'));
    const pending = await pendingHarness.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash_pending',
      { mode: 'cash', confirmedCashReceived: false },
      { now: NOW, env: CASH_ENV },
    );
    expect(pending).toMatchObject({ mode: 'cash', status: 'pending', amountDuePaise: 7400, amountPaidPaise: 0 });
    expect(pendingHarness.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentMode: 'cash',
      paymentStatus: 'pending',
      version: 5,
    });
    expect(pendingHarness.rides.rows[0].payment.confirmedCashReceived).toBe(false);
    expect(pendingHarness.financials.rows).toHaveLength(0);
    expect(pendingHarness.entries.rows).toHaveLength(0);

    const confirmed = await pendingHarness.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash_pending',
      { mode: 'cash', confirmedCashReceived: true },
      { now: new Date(NOW.getTime() + 10_000), env: CASH_ENV },
    );
    expect(confirmed).toMatchObject({ status: 'paid', amountDuePaise: 7400, amountPaidPaise: 7400 });
    expect(pendingHarness.rides.rows[0].status).toBe('completed');
    expect(await pendingHarness.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });
  });

  it('blocks cash when the cash flag is off, under ONLINE_ONLY policy/override, or above the hard dues cap', async () => {
    const flagOff = buildHarness();
    await seedRide(flagOff, buildRide('rd_cash_flag'));
    const flagErr = await flagOff.paymentService
      .selectPaymentMode(RIDER, 'rd_cash_flag', { mode: 'cash' }, { now: NOW, env: {} })
      .catch((error) => error);
    expect(flagErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(flagErr)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
    });
    expect(flagOff.rides.rows[0].status).toBe('payment_pending');
    expect(flagOff.rides.rows[0].version).toBe(4);
    expect(flagOff.entries.rows).toHaveLength(0);

    const onlineOnly = buildHarness();
    await onlineOnly.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'online_only',
      duesPaise: 0,
      payablePaise: 0,
      version: 1,
    });
    await seedRide(onlineOnly, buildRide('rd_online_only'));
    const policyErr = await onlineOnly.paymentService
      .selectPaymentMode(RIDER, 'rd_online_only', { mode: 'cash' }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(policyErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(policyErr)).toMatchObject({
      code: 'RIDE_ONLINE_ONLY_POLICY',
      projectedDuesPaise: 1365,
    });
    expect(onlineOnly.financials.rows).toHaveLength(0);
    expect(onlineOnly.entries.rows).toHaveLength(0);

    const overrideHarness = buildHarness();
    await overrideHarness.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'standard',
      onlineOnlyOverride: true,
      duesPaise: 0,
      payablePaise: 0,
      version: 1,
    });
    await seedRide(overrideHarness, buildRide('rd_override'));
    const overrideErr = await overrideHarness.paymentService
      .selectPaymentMode(RIDER, 'rd_override', { mode: 'cash' }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(errorResponse(overrideErr)).toMatchObject({ code: 'RIDE_ONLINE_ONLY_POLICY' });

    const hardCap = buildHarness();
    await hardCap.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'standard',
      duesPaise: 14000,
      payablePaise: 0,
      version: 1,
    });
    await seedRide(
      hardCap,
      buildRide('rd_cap', {
        vehicleClass: 'BIKE',
        amountDuePaise: 7400,
      }),
    );
    const capErr = await hardCap.paymentService
      .selectPaymentMode(RIDER, 'rd_cap', { mode: 'cash' }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(capErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(capErr)).toMatchObject({
      code: 'RIDE_CASH_DUES_CAP_EXCEEDED',
      projectedDuesPaise: 15365,
      caps: { softPaise: 10000, hardPaise: 15000 },
    });
    expect(hardCap.rides.rows[0].status).toBe('payment_pending');
    expect(hardCap.entries.rows).toHaveLength(0);
  });

  it('confirms online payment once, replays duplicates, and keeps ledger/counter exact under concurrent confirmations', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_online'));
    await h.paymentService.selectPaymentMode(RIDER, 'rd_online', { mode: 'online' }, { now: NOW, env: {} });
    const storedOrder = h.rides.rows[0].payment.order;
    const confirmation = {
      companyId: 'comp_a',
      rideId: 'rd_online',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      paymentId: storedOrder.paymentId,
      providerOrderId: storedOrder.providerOrderId,
      providerPaymentId: 'pay_captured_1',
      actorId: 'webhook',
      now: NOW,
      env: {},
    };
    const first = await h.paymentService.confirmOnlinePayment(confirmation);
    expect(first).toMatchObject({
      rideId: 'rd_online',
      mode: 'online',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      paymentReference: 'pay_captured_1',
      paidAt: NOW.toISOString(),
      replayed: false,
      completed: true,
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountPaidPaise: 7400,
      completedAt: NOW,
      version: 6,
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.financials.rows[0]).toMatchObject({
      paymentMode: 'online',
      paymentStatus: 'paid',
      paymentReference: 'pay_captured_1',
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 1, onlineRides: 1, cashRides: 0 });
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
      signedBalancePaise: 6035,
    });
    expect((await h.ledgerService.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(h.assignments.rows[0]).toMatchObject({ status: 'completed', isActive: false });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE' });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);

    // Duplicate webhook confirmation: replay without additional financial/counter/ledger/balance mutation.
    const duplicate = await h.paymentService.confirmOnlinePayment({
      ...confirmation,
      providerPaymentId: 'pay_captured_1',
      now: new Date(NOW.getTime() + 1000),
    });
    expect(duplicate).toMatchObject({ status: 'paid', replayed: true, completed: true });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows.length).toBe(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.entries.rows).toHaveLength(2);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 6035, duesPaise: 0 });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);

    // Selecting the same mode after payment returns the paid state; another mode conflicts.
    const same = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_online',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 2000), env: {} },
    );
    expect(same).toMatchObject({ mode: 'online', status: 'paid', amountPaidPaise: 7400 });
    const other = await h.paymentService
      .selectPaymentMode(RIDER, 'rd_online', { mode: 'cash' }, { now: new Date(NOW.getTime() + 3000), env: CASH_ENV })
      .catch((error) => error);
    expect(other).toBeInstanceOf(ConflictException);
    expect(errorResponse(other)).toMatchObject({ code: 'RIDE_PAYMENT_ALREADY_PAID' });

    // Concurrent duplicate confirmations: exactly one winner, one financial row, one ledger set.
    const concurrent = buildHarness();
    await seedRide(concurrent, buildRide('rd_conc'));
    await concurrent.paymentService.selectPaymentMode(RIDER, 'rd_conc', { mode: 'online' }, { now: NOW, env: {} });
    const concurrentOrder = concurrent.rides.rows[0].payment.order;
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        concurrent.paymentService.confirmOnlinePayment({
          companyId: 'comp_a',
          rideId: 'rd_conc',
          mode: 'online',
          amountPaise: 7400,
          currency: 'INR',
          providerOrderId: concurrentOrder.providerOrderId,
          paymentId: concurrentOrder.paymentId,
          providerPaymentId: 'pay_conc',
          actorId: 'webhook',
          now: NOW,
          env: {},
        }),
      ),
    );
    expect(results.every((row) => row.status === 'paid')).toBe(true);
    expect(results.filter((row) => row.replayed === false)).toHaveLength(1);
    expect(concurrent.financials.rows).toHaveLength(1);
    expect(concurrent.counters.rows).toHaveLength(1);
    expect(concurrent.counters.rows[0].completedRides).toBe(1);
    expect(concurrent.entries.rows).toHaveLength(2);
    expect(await concurrent.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
    });
    expect((await concurrent.ledgerService.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
  });

  it('completes idempotently regardless of webhook ordering (confirmation before mode selection and QR flow)', async () => {
    const webhookFirst = buildHarness();
    await seedRide(webhookFirst, buildRide('rd_webhook_first', { paymentMode: undefined, payment: {} }));
    const confirmed = await webhookFirst.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_webhook_first',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      providerPaymentId: 'pay_early',
      actorId: 'webhook',
      now: NOW,
      env: {},
    });
    expect(confirmed).toMatchObject({
      status: 'paid',
      mode: 'online',
      paymentReference: 'pay_early',
      replayed: false,
      completed: true,
    });
    expect(webhookFirst.financials.rows).toHaveLength(1);
    expect(webhookFirst.entries.rows).toHaveLength(2);
    expect(await webhookFirst.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
    });
    // Late mode selection replays the completed paid state instead of creating an order/entry.
    const lateSelection = await webhookFirst.paymentService.selectPaymentMode(
      RIDER,
      'rd_webhook_first',
      { mode: 'online' },
      { now: new Date(NOW.getTime() + 5000), env: {} },
    );
    expect(lateSelection).toMatchObject({ mode: 'online', status: 'paid', amountDuePaise: 7400 });
    expect(webhookFirst.financials.rows).toHaveLength(1);
    expect(webhookFirst.entries.rows).toHaveLength(2);
    expect(auditCalls(webhookFirst, 'rides.payment.mode_selected')).toHaveLength(0);
    // Confirmation with a conflicting mode after completion is rejected.
    const conflict = await webhookFirst.paymentService
      .confirmOnlinePayment({
        companyId: 'comp_a',
        rideId: 'rd_webhook_first',
        mode: 'company_qr',
        amountPaise: 7400,
        providerPaymentId: 'pay_other',
        now: NOW,
        env: {},
      })
      .catch((error) => error);
    expect(conflict).toBeInstanceOf(ConflictException);
    expect(errorResponse(conflict)).toMatchObject({
      code: 'RIDE_PAYMENT_ALREADY_PAID',
      reasonCode: 'PAYMENT_MODE_CONFLICT',
    });

    const qrFlow = buildHarness();
    await seedRide(qrFlow, buildRide('rd_qr_flow'));
    const qr = await qrFlow.paymentService.createPaymentQr(RIDER, 'rd_qr_flow', {}, { now: NOW, env: {} });
    const qrConfirmed = await qrFlow.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_qr_flow',
      mode: 'company_qr',
      amountPaise: 7400,
      currency: 'INR',
      providerPaymentId: 'pay_qr_1',
      actorId: 'webhook',
      now: new Date(NOW.getTime() + 30_000),
      env: {},
    });
    expect(qrConfirmed).toMatchObject({
      mode: 'company_qr',
      status: 'paid',
      amountPaidPaise: 7400,
      qr: expect.objectContaining({ qrId: qr.qrId }),
      replayed: false,
      completed: true,
    });
    expect(await qrFlow.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
    });
    expect(qrFlow.counters.rows[0]).toMatchObject({ completedRides: 1, onlineRides: 1, cashRides: 0 });
  });

  it('rejects amount/currency/order mismatches without marking the ride paid or changing state', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_mismatch'));
    await h.paymentService.selectPaymentMode(RIDER, 'rd_mismatch', { mode: 'online' }, { now: NOW, env: {} });
    const order = h.rides.rows[0].payment.order;
    const base = {
      companyId: 'comp_a',
      rideId: 'rd_mismatch',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      providerOrderId: order.providerOrderId,
      paymentId: order.paymentId,
      now: NOW,
      env: {},
    };

    const amountErr = await h.paymentService
      .confirmOnlinePayment({ ...base, amountPaise: 7399 })
      .catch((error) => error);
    expect(amountErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(amountErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'AMOUNT_MISMATCH',
      expectedAmountPaise: 7400,
      receivedAmountPaise: 7399,
    });
    const currencyErr = await h.paymentService
      .confirmOnlinePayment({ ...base, currency: 'USD' })
      .catch((error) => error);
    expect(errorResponse(currencyErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'CURRENCY_MISMATCH',
    });
    const orderErr = await h.paymentService
      .confirmOnlinePayment({ ...base, providerOrderId: 'dev_order_other' })
      .catch((error) => error);
    expect(errorResponse(orderErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'ORDER_MISMATCH',
    });
    const paymentIdErr = await h.paymentService
      .confirmOnlinePayment({ ...base, paymentId: 'rpay_other' })
      .catch((error) => error);
    expect(errorResponse(paymentIdErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'ORDER_MISMATCH',
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentMode: 'online',
      paymentStatus: 'pending',
      version: 5,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(0);
  });

  it('fails closed in production for payment protocol routes and enforces cash settlement gates', async () => {
    const prod = { NODE_ENV: 'production' };
    const h = buildHarness();
    await seedRide(h, buildRide('rd_prod'));

    const onlineErr = await h.paymentService
      .selectPaymentMode(RIDER, 'rd_prod', { mode: 'online' }, { now: NOW, env: prod })
      .catch((error) => error);
    expect(onlineErr).toBeInstanceOf(Error);
    expect(errorResponse(onlineErr)).toMatchObject({ code: 'RIDE_SETTLEMENT_NOT_CONFIGURED' });
    const orderErr = await h.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_prod', { mode: 'online' }, { now: NOW, env: prod })
      .catch((error) => error);
    expect(errorResponse(orderErr)).toMatchObject({ code: 'RIDE_SETTLEMENT_NOT_CONFIGURED' });
    const qrErr = await h.paymentService
      .createPaymentQr(RIDER, 'rd_prod', {}, { now: NOW, env: prod })
      .catch((error) => error);
    expect(errorResponse(qrErr)).toMatchObject({ code: 'RIDE_SETTLEMENT_NOT_CONFIGURED' });
    expect(h.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    expect(h.rides.rows[0].paymentMode).toBeUndefined();
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);

    const routeProd = {
      NODE_ENV: 'production',
      RIDES_SETTLEMENT_MODE: 'route_split',
      RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
      RIDES_ROUTE_ELIGIBILITY_REF: 'route-ref',
      RIDES_CASH_MODE_ENABLED: 'true',
    };
    const providerErr = await h.paymentService
      .selectPaymentMode(RIDER, 'rd_prod', { mode: 'online' }, { now: NOW, env: routeProd })
      .catch((error) => error);
    expect(errorResponse(providerErr)).toMatchObject({ code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE' });
    const providerQrErr = await h.paymentService
      .createPaymentQr(RIDER, 'rd_prod', {}, { now: NOW, env: routeProd })
      .catch((error) => error);
    expect(errorResponse(providerQrErr)).toMatchObject({ code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE' });
    expect(h.rides.rows[0].version).toBe(4);

    // Production cash requires route_split + split flag + Route eligibility ref (or cash pilot ref).
    const missingRef = { ...routeProd, RIDES_ROUTE_ELIGIBILITY_REF: '' };
    const cashGateErr = await h.paymentService
      .selectPaymentMode(RIDER, 'rd_prod', { mode: 'cash' }, { now: NOW, env: missingRef })
      .catch((error) => error);
    expect(errorResponse(cashGateErr)).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'CASH_MODE_GATE_BLOCKED',
    });
    expect(h.rides.rows[0].status).toBe('payment_pending');

    const cashProd = buildHarness();
    await seedRide(cashProd, buildRide('rd_cash_prod'));
    const cashResult = await cashProd.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash_prod',
      { mode: 'cash' },
      { now: NOW, env: routeProd },
    );
    expect(cashResult).toMatchObject({ mode: 'cash', status: 'paid', amountPaidPaise: 7400 });
    expect(await cashProd.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });
  });

  it('enforces ownership, tenant isolation, status and validation boundaries', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_1'));

    await expect(
      h.paymentService.selectPaymentMode({ companyId: 'comp_a', riderId: 'rider_other' } as any, 'rd_1', { mode: 'online' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.paymentService.selectPaymentMode(RIDER, 'rd_missing', { mode: 'online' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.paymentService.selectPaymentMode(RIDER, 'rd_1', null as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.paymentService.selectPaymentMode(RIDER, 'rd_1', { mode: 'upi' }, { now: NOW, env: {} }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.paymentService.createPaymentOrder(CUSTOMER, 'rd_1', { mode: 'cash' }, { now: NOW, env: {} }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      h.paymentService.createPaymentOrder({ companyId: 'comp_a', customerId: 'cust_other' } as any, 'rd_1', { mode: 'online' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.paymentService.createPaymentOrder(CUSTOMER, 'rd_missing', { mode: 'online' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.paymentService.createPaymentQr({ companyId: 'comp_a', riderId: 'rider_other' } as any, 'rd_1', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.paymentService.getCustomerPaymentStatus({ companyId: 'comp_a', customerId: 'cust_other' } as any, 'rd_1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.paymentService.getPaymentStatus('', 'rd_1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.paymentService.getPaymentStatus('comp_a', 'rd_missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.paymentService.confirmOnlinePayment(null as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.paymentService.confirmOnlinePayment({
        companyId: 'comp_a',
        rideId: 'rd_missing',
        amountPaise: 7400,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Disallowed mode from zone config -> 422 without state change.
    const restricted = buildHarness();
    await seedRide(
      restricted,
      buildRide('rd_restricted', {
        allowedPaymentModes: ['online'],
        dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
      }),
    );
    const disallowed = await restricted.paymentService
      .selectPaymentMode(RIDER, 'rd_restricted', { mode: 'cash' }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(disallowed).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(disallowed)).toMatchObject({ code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED' });
    expect(restricted.rides.rows[0].version).toBe(4);

    // Non-payment_pending ride -> 409.
    const wrongStatus = buildHarness();
    await seedRide(wrongStatus, buildRide('rd_progress', { status: 'in_progress' }));
    const statusErr = await wrongStatus.paymentService
      .selectPaymentMode(RIDER, 'rd_progress', { mode: 'online' }, { now: NOW, env: {} })
      .catch((error) => error);
    expect(statusErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(statusErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'PAYMENT_NOT_PENDING',
    });

    // Paid/completed ride rejects new QR/order creation with RIDE_PAYMENT_ALREADY_PAID.
    await h.paymentService.selectPaymentMode(RIDER, 'rd_1', { mode: 'cash' }, { now: NOW, env: CASH_ENV });
    const qrPaidErr = await h.paymentService
      .createPaymentQr(RIDER, 'rd_1', {}, { now: NOW, env: {} })
      .catch((error) => error);
    expect(qrPaidErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(qrPaidErr)).toMatchObject({ code: 'RIDE_PAYMENT_ALREADY_PAID' });
    const orderPaidErr = await h.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_1', { mode: 'online' }, { now: NOW, env: {} })
      .catch((error) => error);
    expect(orderPaidErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(orderPaidErr)).toMatchObject({ code: 'RIDE_PAYMENT_ALREADY_PAID' });
  });
});

describe('RidePaymentService cash collection flow (Phase 4.4)', () => {
  it('confirms cash received after drop OTP, completes with the exact locked fare, records dues immediately and replays idempotently', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_cash_flow', {
        arrival: { drop: { otpVerifiedAt: NOW.toISOString() } },
      }),
    );

    // Pending cash selection first (driver chose cash), then explicit confirmation.
    const pending = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash_flow',
      { mode: 'cash', confirmedCashReceived: false },
      { now: NOW, env: CASH_ENV },
    );
    expect(pending).toMatchObject({ mode: 'cash', status: 'pending', amountDuePaise: 7400 });
    const confirmedAt = new Date(NOW.getTime() + 30_000);

    const result = await h.paymentService.confirmCashCollected(
      RIDER,
      'rd_cash_flow',
      { note: 'Cash handed over at drop' },
      { now: confirmedAt, env: CASH_ENV },
    );
    expect(result).toMatchObject({
      rideId: 'rd_cash_flow',
      mode: 'cash',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      lockedFarePaise: 7400,
      paidAt: confirmedAt.toISOString(),
      personalQrWarning: expect.stringContaining('personal QR'),
    });
    expect(result.qr).toBeUndefined();
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      completedAt: confirmedAt,
    });
    expect(h.rides.rows[0].payment).toMatchObject({
      mode: 'cash',
      status: 'paid',
      selectedAt: NOW.toISOString(),
      paidAt: confirmedAt.toISOString(),
      confirmedCashReceived: true,
      cashCollectedPaise: 7400,
      cashConfirmedBy: 'rider_1',
      dropOtpVerifiedAt: NOW.toISOString(),
      cashCollectionNote: 'Cash handed over at drop',
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.financials.rows[0]).toMatchObject({
      rideId: 'rd_cash_flow',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      commissionPaise: 1065,
      platformFeeChargePaise: 300,
    });
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 1, onlineRides: 0, cashRides: 1 });
    expect(h.assignments.rows[0]).toMatchObject({ status: 'completed', isActive: false, endedAt: confirmedAt });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE' });
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
      ['cash_collected', -7400],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 1365,
      signedBalancePaise: -1365,
    });
    expect((await h.ledgerService.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.cash_collected')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.cash_collected')[0][0]).toMatchObject({
      action: 'rides.payment.cash_collected',
      entity: 'rides.payment',
      entityId: 'rd_cash_flow',
      after: expect.objectContaining({
        mode: 'cash',
        status: 'paid',
        lockedFarePaise: 7400,
        cashCollectedPaise: 7400,
        dropOtpVerifiedAt: NOW.toISOString(),
        duesPaise: 1365,
        ledgerEntryTypes: ['ride_fare', 'commission', 'cash_collected'],
        personalQrWarning: expect.stringContaining('personal QR'),
      }),
    });

    // Customer fare/payment display carries exact locked amount + personal QR warning.
    const customerStatus = await h.paymentService.getCustomerPaymentStatus(
      CUSTOMER,
      'rd_cash_flow',
      { now: confirmedAt, env: CASH_ENV },
    );
    expect(customerStatus).toMatchObject({
      rideId: 'rd_cash_flow',
      mode: 'cash',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      lockedFarePaise: 7400,
      personalQrWarning: expect.stringContaining('personal QR'),
    });

    // Replay is idempotent across all payment/financial/ledger/audit state.
    const versionAfterConfirm = h.rides.rows[0].version;
    const replay = await h.paymentService.confirmCashCollected(
      RIDER,
      'rd_cash_flow',
      {},
      { now: new Date(confirmedAt.getTime() + 60_000), env: CASH_ENV },
    );
    expect(replay).toMatchObject({
      mode: 'cash',
      status: 'paid',
      amountPaidPaise: 7400,
      lockedFarePaise: 7400,
      personalQrWarning: expect.stringContaining('personal QR'),
    });
    expect(h.rides.rows[0].version).toBe(versionAfterConfirm);
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows[0].completedRides).toBe(1);
    expect(h.entries.rows).toHaveLength(3);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.cash_collected')).toHaveLength(1);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });

    // arrival.drop.otpVerifiedAt evidence alone is also accepted (confirmedAt direct path).
    const evidenceOnly = buildHarness();
    await seedRide(
      evidenceOnly,
      buildRide('rd_cash_evidence', {
        dropOtpVerifiedAt: undefined,
        arrival: { drop: { otpVerifiedAt: NOW.toISOString() } },
      }),
    );
    const evidenceResult = await evidenceOnly.paymentService.confirmCashCollected(
      RIDER,
      'rd_cash_evidence',
      {},
      { now: NOW, env: CASH_ENV },
    );
    expect(evidenceResult).toMatchObject({ mode: 'cash', status: 'paid', lockedFarePaise: 7400 });
    expect(await evidenceOnly.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });
  });

  it('blocks cash confirmation until drop OTP is verified, while payment is pending and when another mode already paid', async () => {
    const noOtp = buildHarness();
    await seedRide(noOtp, buildRide('rd_no_otp', { dropOtpVerifiedAt: undefined, arrival: {} }));
    const otpErr = await noOtp.paymentService
      .confirmCashCollected(RIDER, 'rd_no_otp', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(otpErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(otpErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
      rideId: 'rd_no_otp',
    });
    expect(noOtp.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    expect(noOtp.financials.rows).toHaveLength(0);
    expect(noOtp.entries.rows).toHaveLength(0);

    // Hardened selectPaymentMode cash path also requires drop OTP evidence.
    const noOtpMode = await noOtp.paymentService
      .selectPaymentMode(RIDER, 'rd_no_otp', { mode: 'cash' }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(noOtpMode).toBeInstanceOf(ConflictException);
    expect(errorResponse(noOtpMode)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
    });

    const wrongStatus = buildHarness();
    await seedRide(wrongStatus, buildRide('rd_cash_progress', { status: 'in_progress' }));
    const statusErr = await wrongStatus.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_progress', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(statusErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(statusErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'PAYMENT_NOT_PENDING',
    });

    const paidOnline = buildHarness();
    await seedRide(
      paidOnline,
      buildRide('rd_already_online', { status: 'completed', paymentMode: 'online', paymentStatus: 'paid' }),
    );
    const paidErr = await paidOnline.paymentService
      .confirmCashCollected(RIDER, 'rd_already_online', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(paidErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(paidErr)).toMatchObject({
      code: 'RIDE_PAYMENT_ALREADY_PAID',
      mode: 'online',
      requestedMode: 'cash',
    });
    expect(paidOnline.financials.rows).toHaveLength(0);
    expect(paidOnline.entries.rows).toHaveLength(0);
  });

  it('enforces cash policy/cap/settlement gates, rejects client amounts and scopes cash confirmation to the assigned rider', async () => {
    const flagOff = buildHarness();
    await seedRide(flagOff, buildRide('rd_cash_off'));
    const flagErr = await flagOff.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_off', {}, { now: NOW, env: {} })
      .catch((error) => error);
    expect(flagErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(flagErr)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
    });
    expect(flagOff.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    expect(flagOff.entries.rows).toHaveLength(0);

    const onlineOnly = buildHarness();
    await onlineOnly.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'online_only',
      duesPaise: 0,
      payablePaise: 0,
      version: 1,
    });
    await seedRide(onlineOnly, buildRide('rd_cash_online_only'));
    const policyErr = await onlineOnly.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_online_only', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(policyErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(policyErr)).toMatchObject({
      code: 'RIDE_ONLINE_ONLY_POLICY',
      projectedDuesPaise: 1365,
    });
    expect(onlineOnly.financials.rows).toHaveLength(0);
    expect(onlineOnly.entries.rows).toHaveLength(0);

    const hardCap = buildHarness();
    await hardCap.states.model.create({
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'standard',
      duesPaise: 14000,
      payablePaise: 0,
      version: 1,
    });
    await seedRide(hardCap, buildRide('rd_cash_cap', { vehicleClass: 'BIKE' }));
    const capErr = await hardCap.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_cap', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(capErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(capErr)).toMatchObject({
      code: 'RIDE_CASH_DUES_CAP_EXCEEDED',
      projectedDuesPaise: 15365,
    });
    expect(hardCap.entries.rows).toHaveLength(0);

    const restricted = buildHarness();
    await seedRide(
      restricted,
      buildRide('rd_cash_restricted', {
        allowedPaymentModes: ['online'],
        dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
      }),
    );
    const modeErr = await restricted.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_restricted', {}, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(modeErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(modeErr)).toMatchObject({ code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED' });

    // Production fails closed without settlement config; route_split + refs allows cash.
    const prod = buildHarness();
    await seedRide(prod, buildRide('rd_cash_prod_confirm'));
    const prodFlagErr = await prod.paymentService
      .confirmCashCollected(
        RIDER,
        'rd_cash_prod_confirm',
        {},
        { now: NOW, env: { NODE_ENV: 'production' } },
      )
      .catch((error) => error);
    expect(errorResponse(prodFlagErr)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
    });
    const prodErr = await prod.paymentService
      .confirmCashCollected(
        RIDER,
        'rd_cash_prod_confirm',
        {},
        { now: NOW, env: { NODE_ENV: 'production', RIDES_CASH_MODE_ENABLED: 'true' } },
      )
      .catch((error) => error);
    expect(errorResponse(prodErr)).toMatchObject({ code: 'RIDE_SETTLEMENT_NOT_CONFIGURED' });
    const routeProd = {
      NODE_ENV: 'production',
      RIDES_SETTLEMENT_MODE: 'route_split',
      RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
      RIDES_ROUTE_ELIGIBILITY_REF: 'route-ref',
      RIDES_CASH_MODE_ENABLED: 'true',
    };
    const missingRefErr = await prod.paymentService
      .confirmCashCollected(
        RIDER,
        'rd_cash_prod_confirm',
        {},
        { now: NOW, env: { ...routeProd, RIDES_ROUTE_ELIGIBILITY_REF: '' } },
      )
      .catch((error) => error);
    expect(errorResponse(missingRefErr)).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'CASH_MODE_GATE_BLOCKED',
    });
    expect(prod.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    const prodPaid = await prod.paymentService.confirmCashCollected(
      RIDER,
      'rd_cash_prod_confirm',
      {},
      { now: NOW, env: routeProd },
    );
    expect(prodPaid).toMatchObject({ mode: 'cash', status: 'paid', amountPaidPaise: 7400, lockedFarePaise: 7400 });
    expect(await prod.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({ duesPaise: 1365 });

    // Client-supplied amounts are never trusted or accepted.
    const clientAmount = buildHarness();
    await seedRide(clientAmount, buildRide('rd_cash_client_amount'));
    const amountErr = await clientAmount.paymentService
      .confirmCashCollected(RIDER, 'rd_cash_client_amount', { amountPaise: 1 }, { now: NOW, env: CASH_ENV })
      .catch((error) => error);
    expect(amountErr).toBeInstanceOf(BadRequestException);
    expect(errorResponse(amountErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED',
      reasonCode: 'CLIENT_AMOUNT_NOT_TRUSTED',
      field: 'amountPaise',
    });
    expect(clientAmount.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    expect(clientAmount.financials.rows).toHaveLength(0);

    // Ownership/tenant boundaries.
    const scoped = buildHarness();
    await seedRide(scoped, buildRide('rd_cash_owned'));
    await expect(
      scoped.paymentService.confirmCashCollected(
        { companyId: 'comp_a', riderId: 'rider_other' } as any,
        'rd_cash_owned',
        {},
        { now: NOW, env: CASH_ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      scoped.paymentService.confirmCashCollected(RIDER, 'rd_missing_cash', {}, { now: NOW, env: CASH_ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('exposes UX guardrails, zone-derived mode availability and failure retry/change-mode guidance', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_ux_status'));
    const selected = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_ux_status',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(selected).toMatchObject({
      guardrails: {
        tipPromptPolicy: 'disabled',
        advanceTipPrompts: false,
        postBookingFeePrompts: false,
        midCheckoutPriceChanges: false,
        fareLockedAtStart: true,
        fareLockedAtEnd: true,
        showExactLockedFare: true,
        personalQrWarning: expect.stringContaining('personal QR'),
      },
      paymentModeAvailability: [
        expect.objectContaining({ mode: 'online', available: true }),
        expect.objectContaining({ mode: 'company_qr', available: true }),
        expect.objectContaining({ mode: 'cash', available: false, reasonCode: 'CASH_MODE_DISABLED' }),
      ],
    });
    expect(selected.failureGuidance).toBeUndefined();

    const failed = buildHarness();
    await seedRide(
      failed,
      buildRide('rd_failed', {
        paymentMode: 'online',
        payment: {
          mode: 'online',
          status: 'pending',
          lastFailure: {
            providerOrderId: 'order_fail_1',
            reason: 'payment_failed',
            failedAt: NOW.toISOString(),
            source: 'webhook',
          },
          failedAttempts: 1,
        },
      }),
    );
    const status = await failed.paymentService.getCustomerPaymentStatus(CUSTOMER, 'rd_failed', {
      now: NOW,
      env: {},
    });
    expect(status.failureGuidance).toMatchObject({
      failed: true,
      failedAttempts: 1,
      retryAllowed: true,
      changeModeAllowed: true,
      recommendedActions: ['retry', 'change_mode'],
      lastFailureReason: 'payment_failed',
    });
    // Retry or switch mode still works after a failed attempt; the locked fare does not change.
    const switched = await failed.paymentService.selectPaymentMode(
      RIDER,
      'rd_failed',
      { mode: 'company_qr' },
      { now: NOW, env: {} },
    );
    expect(switched).toMatchObject({
      rideId: 'rd_failed',
      mode: 'company_qr',
      status: 'pending',
      amountDuePaise: 7400,
      lockedFarePaise: 7400,
    });

    // Client-supplied tips/hidden fees are rejected like client amounts and change no state.
    const tip = buildHarness();
    await seedRide(tip, buildRide('rd_tip'));
    const tipErr = await tip.paymentService
      .createPaymentOrder(CUSTOMER, 'rd_tip', { mode: 'online', tipPaise: 500 } as any, { now: NOW, env: {} })
      .catch((error) => error);
    expect(tipErr).toBeInstanceOf(BadRequestException);
    expect(errorResponse(tipErr)).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED',
      reasonCode: 'CLIENT_AMOUNT_NOT_TRUSTED',
      field: 'tipPaise',
    });
    expect(tip.rides.rows[0]).toMatchObject({ status: 'payment_pending', version: 4 });
    expect(tip.paymentIntents.rows).toHaveLength(0);
  });

  it('returns a deterministic customer ride receipt with locked fare, payment/refund facts and no tips', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_receipt', {
        status: 'completed',
        paymentStatus: 'paid',
        paymentMode: 'online',
        amountDuePaise: 0,
        amountPaidPaise: 7400,
        payment: {
          mode: 'online',
          status: 'paid',
          paidAt: NOW.toISOString(),
          paymentReference: 'pay_ref_rcpt',
          paymentId: 'rpay_rcpt',
          provider: 'rides-dev-gateway',
          live: false,
          devMode: true,
          disclosure: 'Dev payment disclosure',
        },
        refund: {
          refundId: 'rfd_rcpt',
          amountPaise: 2400,
          status: 'provider_refund_processed',
          providerRefund: { status: 'processed' },
          processedAt: NOW.toISOString(),
        },
      }),
    );
    const receipt = await h.paymentService.getCustomerReceipt(CUSTOMER, 'rd_receipt', { now: NOW });
    expect(receipt).toMatchObject({
      kind: 'ride',
      rideId: 'rd_receipt',
      issuedAt: NOW.toISOString(),
      rideStatus: 'completed',
      paymentStatus: 'paid',
      mode: 'online',
      currency: 'INR',
      totalChargePaise: 7400,
      amountPaidPaise: 7400,
      amountDuePaise: 0,
      lockedFarePaise: 7400,
      paymentReference: 'pay_ref_rcpt',
      provider: 'rides-dev-gateway',
      live: false,
      devMode: true,
      tipPaise: 0,
      tipPrompted: false,
      personalQrWarning: expect.stringContaining('personal QR'),
      guardrails: {
        advanceTipPrompts: false,
        postBookingFeePrompts: false,
        midCheckoutPriceChanges: false,
        showExactLockedFare: true,
      },
      fareBreakdown: expect.objectContaining({ totalChargePaise: 7400 }),
      refund: {
        refundId: 'rfd_rcpt',
        amountPaise: 2400,
        status: 'provider_refund_processed',
        providerRefundStatus: 'processed',
        processedAt: NOW.toISOString(),
      },
    });
    expect(receipt.receiptId).toMatch(/^rcpt_[a-f0-9]{20}$/);
    const replay = await h.paymentService.getCustomerReceipt(CUSTOMER, 'rd_receipt', { now: NOW });
    expect(replay.receiptId).toBe(receipt.receiptId);
    await expect(
      h.paymentService.getCustomerReceipt({ companyId: 'comp_a', customerId: 'cust_other' } as any, 'rd_receipt', {
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.paymentService.getCustomerReceipt(CUSTOMER, 'rd_missing_receipt', { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('applies booked cashback to the payable charge and redeems it on completion', async () => {
    const cashback = {
      handleRideCompleted: jest.fn(async () => undefined),
      reverseRideCashback: jest.fn(async () => ({ reversed: true })),
    };
    const h = buildHarness({ cashback });
    await seedRide(
      h,
      buildRide('rd_cash_cb', {
        cashbackAppliedPaise: 1_000,
        amountDuePaise: 6_400,
      }),
    );
    const result = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash_cb',
      { mode: 'cash' },
      { now: NOW, env: CASH_ENV },
    );
    expect(result).toMatchObject({
      rideId: 'rd_cash_cb',
      mode: 'cash',
      status: 'paid',
      amountDuePaise: 6_400,
      amountPaidPaise: 6_400,
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      amountDuePaise: 6_400,
      amountPaidPaise: 6_400,
    });
    expect(h.financials.rows[0]).toMatchObject({
      rideId: 'rd_cash_cb',
      totalChargePaise: 7400,
    });
    expect(cashback.handleRideCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        customerId: 'cust_1',
        rideId: 'rd_cash_cb',
        completedAt: NOW,
        now: NOW,
      }),
    );
  });
});

describe('booking payment split wiring (split_70_30 and online_100)', () => {
  it('split_70_30 collects only the company online share, credits the pilot wallet once, and exposes the split', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_split', { bookingPaymentMode: 'split_70_30' }));
    // fare subtotal 7100 + fee 300 = total 7400; CAB_MINI ride 1 @ 15% => commission 1065
    // split: target round(7400*30%) = 2220; min = 1065 + 300 = 1365
    // => companyCollect 2220, pilotDirect 5180, pilotWalletCredit 2220 - 1065 - 300 = 855
    const pending = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_split',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(pending).toMatchObject({
      status: 'pending',
      bookingPaymentMode: 'split_70_30',
      companyCollectPaise: 2220,
      pilotDirectPaise: 5180,
      pilotWalletCreditPaise: 855,
      companyRetainedPaise: 1365,
      companyShareStatus: 'pending',
      amountDuePaise: 2220,
    });
    const storedOrder = h.rides.rows[0].payment.order;
    expect(storedOrder.amountPaise).toBe(2220);

    const confirmation = {
      companyId: 'comp_a',
      rideId: 'rd_split',
      mode: 'online',
      amountPaise: 2220,
      currency: 'INR',
      paymentId: storedOrder.paymentId,
      providerOrderId: storedOrder.providerOrderId,
      providerPaymentId: 'pay_split_1',
      actorId: 'webhook',
      now: NOW,
      env: {},
    };
    // The full customer total is not the online-collected amount on a split ride.
    await expect(
      h.paymentService.confirmOnlinePayment({ ...confirmation, amountPaise: 7400 }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const paid = await h.paymentService.confirmOnlinePayment(confirmation);
    expect(paid).toMatchObject({
      status: 'paid',
      amountDuePaise: 2220,
      amountPaidPaise: 2220,
      bookingPaymentMode: 'split_70_30',
      companyCollectPaise: 2220,
      pilotDirectPaise: 5180,
      pilotWalletCreditPaise: 855,
      companyRetainedPaise: 1365,
      companyShareStatus: 'confirmed',
      replayed: false,
      completed: true,
    });
    expect(h.financials.rows[0]).toMatchObject({
      bookingPaymentMode: 'split_70_30',
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      totalChargePaise: 7400,
      companyCollectPaise: 2220,
      pilotDirectPaise: 5180,
      pilotWalletCreditPaise: 855,
      companyRetainedPaise: 1365,
      companyShareStatus: 'confirmed',
    });
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 2220],
      ['commission', -1065],
      ['platform_fee', -300],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 855,
      duesPaise: 0,
    });
    // Explicit company-revenue ledger row: retained = commission + fee.
    expect(h.companyRevenueModel.rows).toHaveLength(1);
    expect(h.companyRevenueModel.rows[0]).toMatchObject({
      rideId: 'rd_split',
      companyId: 'comp_a',
      riderId: 'rider_1',
      bookingPaymentMode: 'split_70_30',
      collectionStatus: 'collected_online',
      totalChargePaise: 7400,
      commissionPaise: 1065,
      platformFeePaise: 300,
      taxPaise: 0,
      companyCollectPaise: 2220,
      companyRetainedPaise: 1365,
      pilotDirectPaise: 5180,
      pilotWalletCreditPaise: 855,
      companyShareStatus: 'confirmed',
    });

    // Duplicate webhook confirmation replays without double-crediting the wallet.
    const replay = await h.paymentService.confirmOnlinePayment({
      ...confirmation,
      now: new Date(NOW.getTime() + 1000),
    });
    expect(replay).toMatchObject({ status: 'paid', replayed: true, pilotWalletCreditPaise: 855 });
    expect(h.entries.rows).toHaveLength(3);
    expect(h.companyRevenueModel.rows).toHaveLength(1);
    expect((await h.ledgerService.getBalance('comp_a', 'rider_1')).payablePaise).toBe(855);
  });

  it('online_100 collects the full fare online and credits net earnings (fee + tax retained)', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_online100', { bookingPaymentMode: 'online_100' }));
    const pending = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_online100',
      { mode: 'online' },
      { now: NOW, env: {} },
    );
    expect(pending).toMatchObject({
      status: 'pending',
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 7400,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 6035,
      companyRetainedPaise: 1365,
      companyShareStatus: 'pending',
      amountDuePaise: 7400,
    });
    const storedOrder = h.rides.rows[0].payment.order;
    expect(storedOrder.amountPaise).toBe(7400);
    const paid = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_online100',
      mode: 'online',
      amountPaise: 7400,
      currency: 'INR',
      paymentId: storedOrder.paymentId,
      providerOrderId: storedOrder.providerOrderId,
      providerPaymentId: 'pay_online100_1',
      actorId: 'webhook',
      now: NOW,
      env: {},
    });
    expect(paid).toMatchObject({
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 7400,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 6035,
      companyRetainedPaise: 1365,
      companyShareStatus: 'confirmed',
    });
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7400],
      ['commission', -1065],
      ['platform_fee', -300],
    ]);
    expect(await h.ledgerService.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
    });
    expect(h.companyRevenueModel.rows).toHaveLength(1);
    expect(h.companyRevenueModel.rows[0]).toMatchObject({
      rideId: 'rd_online100',
      bookingPaymentMode: 'online_100',
      collectionStatus: 'collected_online',
      companyCollectPaise: 7400,
      companyRetainedPaise: 1365,
      pilotWalletCreditPaise: 6035,
    });
  });

  it('prepaid order before pilot assignment collects only the split company share', async () => {
    const h = buildHarness();
    await seedRide(
      h,
      buildRide('rd_prepaid_split', {
        status: 'searching_driver',
        bookingPaymentMode: 'split_70_30',
        assignment: {},
      }),
    );
    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_prepaid_split',
      { mode: 'online', prepaid: true },
      { now: NOW, env: {} },
    );
    // 30% of 7400 = 2220 (floor: commission 1065 + fee 300 = 1365)
    expect(order).toMatchObject({ amountPaise: 2220, status: 'pending' });
  });

  it('split ride completed with cash records company revenue as dues accrued', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_split_cash', { bookingPaymentMode: 'split_70_30' }));
    const result = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_split_cash',
      { mode: 'cash' },
      { now: NOW, env: CASH_ENV },
    );
    expect(result).toMatchObject({ status: 'paid', mode: 'cash' });
    // Cash rail keeps legacy postings: pilot collected the full fare, owes commission + fee.
    expect(h.entries.rows.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
      ['cash_collected', -7400],
    ]);
    expect(h.companyRevenueModel.rows).toHaveLength(1);
    expect(h.companyRevenueModel.rows[0]).toMatchObject({
      rideId: 'rd_split_cash',
      bookingPaymentMode: 'split_70_30',
      paymentMode: 'cash',
      collectionStatus: 'dues_accrued',
      totalChargePaise: 7400,
      companyCollectPaise: 2220,
      companyRetainedPaise: 1365,
      pilotWalletCreditPaise: 855,
      companyShareStatus: 'confirmed',
    });
  });

  it('logs an NSF carry-over marker without capturing payment', async () => {
    const h = buildHarness();
    await seedRide(h, buildRide('rd_nsf_split', { bookingPaymentMode: 'split_70_30' }));
    const result = await h.paymentService.logNsfCarryOver(
      RIDER,
      'rd_nsf_split',
      { note: 'Customer will pay tomorrow' },
      { now: NOW, env: {} },
    );
    expect(result).toMatchObject({
      status: 'pending',
      bookingPaymentMode: 'split_70_30',
      companyCollectPaise: 2220,
      nsfCarryOver: {
        logged: true,
        status: 'carried_over',
        pendingOnlinePaise: 2220,
        note: 'Customer will pay tomorrow',
        loggedAt: NOW.toISOString(),
        loggedBy: 'rider_1',
      },
    });
    expect(h.rides.rows[0]).toMatchObject({ status: 'payment_pending', paymentStatus: 'pending' });
    expect(h.rides.rows[0].payment.nsfCarryOver).toMatchObject({
      logged: true,
      pendingOnlinePaise: 2220,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.nsf_carry_over_logged')).toHaveLength(1);
  });
});
