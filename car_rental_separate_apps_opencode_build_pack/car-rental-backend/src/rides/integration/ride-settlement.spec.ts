import { createHmac } from 'crypto';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RideFinancialService } from '../finance/ride-financial.service';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RidePaymentIntentService } from '../finance/ride-payment-intent.service';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidesUpiQrProviderService } from '../finance/ride-upi-qr.provider';
import { RidesPayoutProviderService } from '../finance/ride-payout-provider';
import { RideLinkedAccountService } from '../finance/ride-linked-account.service';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { RidePaymentWebhookService } from '../webhooks/ride-payment-webhook.service';

/**
 * Local Rides Phase 5.3 settlement sandbox integration.
 *
 * Wires the real payment, financial, ledger, linked-account, payout/Route
 * HTTP adapter, settlement transfer service and webhook pipeline with
 * injectable fetch mocks + in-memory models. No live credentials/network.
 */

const NOW = new Date('2026-12-21T09:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const ADMIN = { companyId: 'comp_a', sub: 'admin_1' } as any;

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_test_abc123',
  RAZORPAY_KEY_SECRET: 'test_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'test_webhook_abcdef',
  RIDES_WEBHOOK_SECRET: 'test_rides_hmac_secret',
  RIDES_SETTLEMENT_MODE: 'route_split',
  RIDES_PAYOUT_PROVIDER: 'http',
  RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test',
  RIDES_PAYOUT_API_KEY: 'pk_live_real_key_123',
  RIDES_UPI_QR_PROVIDER: 'dev',
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '100',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
};

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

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
    dispatch: { zoneSnapshot: { paymentMethods: ['online', 'company_qr', 'cash'] } },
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
    timeline: [
      { status: 'payment_pending', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } },
    ],
    events: [{ seq: 1, rideId, type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 4,
    eventSequence: 1,
    dropOtpVerifiedAt: NOW,
    arrival: { drop: { otpVerifiedAt: NOW.toISOString(), verified: true } },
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

function buildSandbox() {
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const counters = createInMemoryModel({
    name: 'ride_daily_counters',
    unique: [{ name: 'ux_ride_daily_counters_rider_day', fields: ['riderId', 'istDayKey'] }],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rider_availability' });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { fields: ['entryId'] },
      { fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
    ],
  });
  const intents = createInMemoryModel({
    name: 'ride_payment_intents',
    unique: [{ fields: ['intentId'] }, { fields: ['companyId', 'rideId', 'mode'] }],
  });
  const riders = createInMemoryModel({ name: 'rider' });
  riders.rows.push({ companyId: 'comp_a', riderId: 'rider_1' });
  const accounts = createInMemoryModel({
    name: 'rider_linked_accounts',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const transfers = createInMemoryModel({
    name: 'settlement_transfers',
    unique: [{ fields: ['transferId'] }, { fields: ['idempotencyKey'] }],
  });
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ fields: ['dedupeKey'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };

  const razorpayCalls: Array<{ url: string; init: any }> = [];
  const razorpayFetch = jest.fn(async (url: string, init: any) => {
    razorpayCalls.push({ url, init });
    const body = JSON.parse(init?.body ?? '{}');
    return response(200, { id: `order_test_${razorpayCalls.length}`, amount: body.amount, currency: 'INR' });
  });
  const payoutCalls: Array<{ url: string; init: any }> = [];
  let providerRefSeq = 0;
  const transferStatusByRef = new Map<string, string>();
  const transferAmountByRef = new Map<string, number>();
  const payoutFetch = jest.fn(async (url: string, init: any) => {
    payoutCalls.push({ url, init });
    const method = String(init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(init.body) : {};
    if (url.endsWith('/linked-accounts')) {
      return response(200, {
        providerAccountId: 'acc_sandbox_1',
        companyId: RIDER.companyId,
        riderId: RIDER.riderId,
        method: 'upi',
        kycStatus: 'verified',
        provider: 'http-payout',
      });
    }
    if (method === 'POST' && url.endsWith('/transfers')) {
      providerRefSeq += 1;
      const reference = `trf_sandbox_${providerRefSeq}`;
      transferStatusByRef.set(reference, 'created');
      transferAmountByRef.set(reference, Number(body.amountPaise));
      return response(200, {
        providerReference: reference,
        status: 'created',
        amount: Number(body.amountPaise),
        companyId: body.companyId,
        riderId: body.riderId,
      });
    }
    const reference = decodeURIComponent(url.split('/transfers/')[1]?.split('/')[0] ?? '');
    if (method === 'POST' && url.endsWith('/release')) {
      transferStatusByRef.set(reference, 'processed');
      return response(200, {
        id: reference,
        status: 'processed',
        amount: transferAmountByRef.get(reference) ?? Number(body.amountPaise),
        companyId: body.companyId,
        riderId: body.riderId,
      });
    }
    if (method === 'POST' && url.endsWith('/reverse')) {
      transferStatusByRef.set(reference, 'reversed');
      return response(200, {
        id: reference,
        status: 'reversed',
        amount: transferAmountByRef.get(reference),
        companyId: body.companyId,
        riderId: body.riderId,
      });
    }
    if (method === 'POST' && url.endsWith('/cancel')) {
      transferStatusByRef.set(reference, 'cancelled');
      return response(200, {
        id: reference,
        status: 'cancelled',
        amount: transferAmountByRef.get(reference),
        companyId: body.companyId,
        riderId: body.riderId,
      });
    }
    const status = transferStatusByRef.get(reference);
    if (!status) return response(404, { error: { code: 'NOT_FOUND' } });
    return response(200, {
      id: reference,
      status,
      amount: transferAmountByRef.get(reference),
    });
  });

  const financialService = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
  );
  const ledgerService = new MobilityLedgerService(entries.model, states.model, audit as any);
  const providerService = new RidesPaymentProviderService({ fetchImpl: razorpayFetch });
  const qrProviderService = new RidesUpiQrProviderService({ fetchImpl: jest.fn() });
  const intentService = new RidePaymentIntentService(intents.model, providerService);
  const payoutProviderService = new RidesPayoutProviderService({ fetchImpl: payoutFetch });
  const linkedAccountService = new RideLinkedAccountService(
    accounts.model,
    payoutProviderService,
    riders.model,
    audit as any,
  );
  const settlementService = new RideSettlementTransferService(
    transfers.model,
    payoutProviderService,
    linkedAccountService,
    ledgerService,
    financials.model,
    rides.model,
    entries.model,
    audit as any,
  );
  const paymentService = new RidePaymentService(
    rides.model,
    assignments.model,
    states.model,
    financialService,
    ledgerService,
    audit as any,
    intents.model,
    intentService,
    providerService,
    qrProviderService,
    settlementService,
  );
  const webhookService = new RidePaymentWebhookService(
    events.model,
    paymentService,
    intentService,
    audit as any,
    { env: ENV },
    settlementService,
  );
  return {
    financials,
    counters,
    rides,
    assignments,
    availabilities,
    states,
    entries,
    intents,
    riders,
    accounts,
    transfers,
    events,
    audit,
    financialService,
    ledgerService,
    intentService,
    payoutProviderService,
    linkedAccountService,
    settlementService,
    paymentService,
    webhookService,
    razorpayCalls,
    payoutCalls,
    razorpayFetch,
    payoutFetch,
  };
}

async function seedRide(h: ReturnType<typeof buildSandbox>, ride: Record<string, any>) {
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
}

describe('rides settlement sandbox integration (Phase 5.3)', () => {
  it('onboards a live linked account, captures online payment -> hold -> immediate release on completion -> paid + ledger, then reverses on full refund', async () => {
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_online'));

    const linked = await h.linkedAccountService.onboard(
      RIDER,
      { method: 'upi', accountHolderName: 'Ravi Kumar', upiId: 'ravi.kumar@okaxis' },
      { env: ENV, now: NOW },
    );
    expect(linked).toMatchObject({ status: 'active', kycStatus: 'verified', payoutReady: true });

    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_online',
      { mode: 'online' },
      { now: NOW, env: ENV },
    );
    expect(order).toMatchObject({ amountPaise: 7400, provider: 'razorpay' });

    const confirmed = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_online',
      amountPaise: 7400,
      currency: 'INR',
      mode: 'online',
      providerOrderId: order.providerOrderId,
      providerPaymentId: 'pay_sandbox_1',
      paymentId: order.paymentId,
      actorId: 'payment_webhook',
      now: NOW,
      env: ENV,
    });
    expect(confirmed).toMatchObject({ completed: true, replayed: false });
    expect(confirmed.ride.status).toBe('completed');

    // Split for 7400 locked charge: F=7100, slab 15% -> C=1065, E=6035, P=300 -> rider transfer 6035.
    const transfer = await h.settlementService.getTransferForRide('comp_a', 'rd_online');
    expect(transfer).toMatchObject({
      status: 'paid',
      paymentMode: 'online',
      grossChargePaise: 7400,
      commissionPaise: 1065,
      platformSharePaise: 1365,
      riderTransferPaise: 6035,
      provider: 'http-payout',
      providerReference: expect.stringMatching(/^trf_sandbox_/),
      live: true,
      devMode: false,
    });
    const createCall = h.payoutCalls.find(
      (call) => call.init.method === 'POST' && call.url.endsWith('/transfers'),
    );
    expect(JSON.parse(createCall!.init.body)).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      providerAccountId: 'acc_sandbox_1',
      amountPaise: 6035,
      currency: 'INR',
      hold: true,
    });
    expect(h.payoutCalls.some((call) => call.url.endsWith('/release'))).toBe(true);

    const payoutEntries = h.entries.rows.filter(
      (entry: any) => entry.rideId === 'rd_online' && entry.type === 'settlement_payout',
    );
    expect(payoutEntries).toHaveLength(1);
    expect(payoutEntries[0]).toMatchObject({
      amountPaise: -6035,
      referenceType: 'settlement',
      referenceId: transfer.transferId,
    });
    const balance = await h.ledgerService.getBalance('comp_a', 'rider_1');
    expect(balance.signedBalancePaise).toBe(0);

    // Admin list/detail/reconcile see the paid transfer and zero drift.
    const detail = await h.settlementService.listTransfers(ADMIN, {});
    expect(detail).toHaveLength(1);
    expect(detail[0]).toMatchObject({ transferId: transfer.transferId, status: 'paid' });
    const reconcile = await h.settlementService.reconcile(
      ADMIN,
      {
        periodFrom: new Date(NOW.getTime() - 3600_000).toISOString(),
        periodTo: new Date(NOW.getTime() + 3600_000).toISOString(),
      },
      { now: NOW },
    );
    expect(reconcile).toMatchObject({
      matchedCount: 1,
      exceptionCount: 0,
      totalRiderTransferPaise: 6035,
      totalCommissionPaise: 1065,
      totalPlatformFeePaise: 300,
      ledgerDriftPaise: 0,
    });

    // Duplicate/out-of-order verified transfer webhook processed idempotently.
    const raw1 = JSON.stringify({
      event: 'transfer.processed',
      id: 'evt_rp_transfer_paid_1',
      payload: {
        transfer: {
          entity: {
            id: transfer.providerReference,
            status: 'processed',
            amount: 6035,
            currency: 'INR',
            notes: {
              companyId: 'comp_a',
              rideId: 'rd_online',
              transferId: transfer.transferId,
              paymentId: transfer.paymentId,
            },
          },
        },
      },
    });
    const razorpaySig = createHmac('sha256', String(ENV.RAZORPAY_WEBHOOK_SECRET)).update(raw1).digest('hex');
    const ack = await h.webhookService.ingest(
      {
        rawBody: raw1,
        razorpaySignature: razorpaySig,
        eventId: 'evt_rp_transfer_paid_1',
        env: ENV,
        now: NOW,
      },
      { process: false, now: NOW },
    );
    expect(ack).toMatchObject({ eventKind: 'transfer_processed', duplicate: false });
    const dup = await h.webhookService.ingest(
      {
        rawBody: raw1,
        razorpaySignature: razorpaySig,
        eventId: 'evt_rp_transfer_paid_1',
        env: ENV,
        now: NOW,
      },
      { process: false, now: NOW },
    );
    expect(dup.duplicate).toBe(true);
    await h.webhookService.drain({ now: NOW, env: ENV });
    expect(h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout')).toHaveLength(1);
    expect((await h.settlementService.getTransferForRide('comp_a', 'rd_online')).status).toBe('paid');

    // Full refund reversal: provider reverse + ledger reversal once.
    const reversed = await h.settlementService.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_online',
      refundPaise: 7400,
      paidPaise: 7400,
      reason: 'customer refund after settlement',
      actorId: 'ops_1',
      now: NOW,
      env: ENV,
    });
    expect(reversed.status).toBe('reversed');
    expect(h.payoutCalls.some((call) => call.url.endsWith('/reverse'))).toBe(true);
    expect(
      h.entries.rows.filter((entry: any) => entry.type === 'reversal' && entry.rideId === 'rd_online'),
    ).toHaveLength(1);
  });

  it('holds prepaid capture transfer on_hold until completion/drop and releases without duplicate release', async () => {
    const h = buildSandbox();
    await seedRide(
      h,
      buildRide('rd_prepaid', {
        status: 'in_progress',
        dropOtpVerifiedAt: undefined,
        arrival: { drop: { verified: false } },
      }),
    );
    await h.linkedAccountService.onboard(
      RIDER,
      { method: 'upi', accountHolderName: 'Ravi Kumar', upiId: 'ravi.kumar@okaxis' },
      { env: ENV, now: NOW },
    );
    const order = await h.paymentService.createPrepaidPaymentOrder(
      CUSTOMER,
      'rd_prepaid',
      { mode: 'online' },
      { now: NOW, env: ENV },
    );
    const captured = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_prepaid',
      amountPaise: order.amountPaise,
      currency: 'INR',
      mode: 'online',
      providerOrderId: order.providerOrderId,
      providerPaymentId: 'pay_prepaid_1',
      paymentId: order.paymentId,
      actorId: 'payment_webhook',
      now: NOW,
      env: ENV,
    });
    expect(captured).toMatchObject({ completed: false, replayed: false });
    const held = await h.settlementService.getTransferForRide('comp_a', 'rd_prepaid');
    expect(held).toMatchObject({
      status: 'on_hold',
      releaseAttempts: 0,
      providerReference: expect.stringMatching(/^trf_sandbox_/),
    });
    expect(h.payoutCalls.some((call) => call.url.endsWith('/release'))).toBe(false);

    // Simulate drop OTP verified -> payment_pending; settle completion using captured funds.
    const rideRow = h.rides.rows.find((row: any) => row.rideId === 'rd_prepaid');
    rideRow.status = 'payment_pending';
    rideRow.dropOtpVerifiedAt = NOW;
    rideRow.arrival = { drop: { otpVerifiedAt: NOW.toISOString(), verified: true } };
    rideRow.version = Number(rideRow.version) + 1;
    const completed = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_prepaid',
      { mode: 'online' },
      { now: NOW, env: ENV },
    );
    expect(completed.status).toBe('paid');
    const paid = await h.settlementService.getTransferForRide('comp_a', 'rd_prepaid');
    expect(paid.status).toBe('paid');
    const releaseCalls = h.payoutCalls.filter((call) => call.url.endsWith('/release'));
    expect(releaseCalls).toHaveLength(1);

    // Replay completion / settlement is release-idempotent.
    await h.paymentService.selectPaymentMode(RIDER, 'rd_prepaid', { mode: 'online' }, { now: NOW, env: ENV });
    await h.settlementService.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_prepaid',
      riderId: 'rider_1',
      financial: h.financials.rows.find((row: any) => row.rideId === 'rd_prepaid'),
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_prepaid_1',
      ride: h.rides.rows.find((row: any) => row.rideId === 'rd_prepaid'),
      completionVerified: true,
      now: NOW,
      env: ENV,
    });
    expect(h.payoutCalls.filter((call) => call.url.endsWith('/release'))).toHaveLength(1);
    expect(h.entries.rows.filter((entry: any) => entry.type === 'settlement_payout')).toHaveLength(1);
  });

  it('provider timeout on release is recorded failed; a subsequent retry queries provider status first (never blind)', async () => {
    const h = buildSandbox();
    await seedRide(
      h,
      buildRide('rd_timeout', {
        status: 'in_progress',
        dropOtpVerifiedAt: undefined,
        arrival: { drop: { verified: false } },
      }),
    );
    await h.linkedAccountService.onboard(
      RIDER,
      { method: 'upi', accountHolderName: 'Ravi Kumar', upiId: 'ravi.kumar@okaxis' },
      { env: ENV, now: NOW },
    );
    const order = await h.paymentService.createPrepaidPaymentOrder(
      CUSTOMER,
      'rd_timeout',
      { mode: 'online' },
      { now: NOW, env: ENV },
    );
    await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_timeout',
      amountPaise: order.amountPaise,
      currency: 'INR',
      mode: 'online',
      providerOrderId: order.providerOrderId,
      providerPaymentId: 'pay_timeout_1',
      paymentId: order.paymentId,
      actorId: 'payment_webhook',
      now: NOW,
      env: ENV,
    });
    const held = await h.settlementService.getTransferForRide('comp_a', 'rd_timeout');
    const releaseIndex = h.payoutCalls.length;
    // Inject a release timeout on the next release POST.
    const originalFetch = h.payoutFetch.getMockImplementation()!;
    h.payoutFetch.mockImplementationOnce(async (url: string, init: any) => {
      h.payoutCalls.push({ url, init });
      const error: any = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    const rideRow = h.rides.rows.find((row: any) => row.rideId === 'rd_timeout');
    const failed = await h.settlementService.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_timeout',
      dropOtpVerifiedAt: NOW,
      ride: rideRow,
      now: NOW,
      env: ENV,
    });
    expect(failed.status).toBe('failed');
    const afterTimeout = await h.settlementService.getTransferForRide('comp_a', 'rd_timeout');
    expect(afterTimeout).toMatchObject({
      status: 'failed',
      failureReason: 'PAYOUT_TIMEOUT',
      releaseAttempts: 1,
    });
    expect(h.payoutCalls.slice(releaseIndex).filter((call) => call.url.endsWith('/release'))).toHaveLength(1);

    // Second release: must GET status first. Provider reports created (not released) -> release retried with attempt key 2.
    h.payoutFetch.mockImplementation(originalFetch);
    const retried = await h.settlementService.releaseForRide({
      companyId: 'comp_a',
      rideId: 'rd_timeout',
      dropOtpVerifiedAt: NOW,
      ride: rideRow,
      now: new Date(NOW.getTime() + 1000),
      env: ENV,
    });
    const retryCalls = h.payoutCalls.slice(releaseIndex);
    expect(retryCalls[1].init.method).toBe('GET');
    expect(retryCalls[1].url).toContain(`/transfers/${held.providerReference}`);
    expect(retryCalls[2].url).toContain(`/transfers/${held.providerReference}/release`);
    expect(retryCalls[2].init.headers['x-idempotency-key']).toBe(
      `${held.idempotencyKey}:release:2`,
    );
    expect(retried.status).toBe('released');
    expect((await h.settlementService.getTransferForRide('comp_a', 'rd_timeout')).status).toBe('paid');
  });

  it('selects an accelerated payout speed at payment-mode time, charges the instant fee into ledger entries, and reverses both (Phase 5.4)', async () => {
    const instantEnv: NodeJS.ProcessEnv = {
      ...ENV,
      RIDES_INSTANT_PAYOUT_ENABLED: 'true',
      RIDES_SETTLEMENT_MODE: 'route_split_instant',
      RIDES_FINANCE_SIGNOFF_REF: 'finance_signoff_1',
    };
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_inst'));
    await h.linkedAccountService.onboard(
      RIDER,
      { method: 'upi', accountHolderName: 'Ravi Kumar', upiId: 'ravi.kumar@okaxis' },
      { env: instantEnv, now: NOW },
    );

    // Cold/flag-off: accelerated payout speed is rejected fail-closed with no payment state change.
    let rejected: any = null;
    try {
      await h.paymentService.selectPaymentMode(
        RIDER,
        'rd_inst',
        { mode: 'online', payoutSpeed: 'instant' },
        { now: NOW, env: ENV },
      );
    } catch (error) {
      rejected = error;
    }
    expect(rejected?.getStatus?.()).toBe(503);
    expect(rejected?.getResponse?.()).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'INSTANT_PAYOUT_FLAG_DISABLED',
    });
    const untouched = h.rides.rows.find((row: any) => row.rideId === 'rd_inst');
    expect(untouched.paymentStatus).toBe('pending');
    expect(untouched.payment?.order).toBeUndefined();

    // Enabled: rider selects online + instant; payment status echoes payoutSpeed.
    const pending = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_inst',
      { mode: 'online', payoutSpeed: 'instant' },
      { now: NOW, env: instantEnv },
    );
    expect(pending).toMatchObject({ status: 'pending', payoutSpeed: 'instant', mode: 'online' });
    const storedRide = h.rides.rows.find((row: any) => row.rideId === 'rd_inst');
    const order = storedRide.payment.order;
    expect(storedRide.payment.payoutSpeed).toBe('instant');

    const confirmed = await h.paymentService.confirmOnlinePayment({
      companyId: 'comp_a',
      rideId: 'rd_inst',
      amountPaise: 7400,
      currency: 'INR',
      mode: 'online',
      providerOrderId: order.providerOrderId,
      providerPaymentId: 'pay_inst_1',
      paymentId: order.paymentId,
      actorId: 'payment_webhook',
      now: NOW,
      env: instantEnv,
    });
    expect(confirmed).toMatchObject({ completed: true, replayed: false, payoutSpeed: 'instant' });

    // 7400 locked charge -> F=7100, C=1065, E=6035, P=300; instant fee Rs 5 applies (below Rs 300 free threshold).
    const transfer = await h.settlementService.getTransferForRide('comp_a', 'rd_inst');
    expect(transfer).toMatchObject({
      status: 'paid',
      payoutSpeed: 'instant',
      payoutFeePaise: 500,
      netPayoutPaise: 5535,
      riderTransferPaise: 6035,
      freeInstantApplied: false,
      payoutPolicyApplied: true,
      providerReference: expect.stringMatching(/^trf_sandbox_/),
    });
    const createCall = h.payoutCalls.find(
      (call) => call.url.endsWith('/transfers') && call.init.method === 'POST',
    );
    expect(JSON.parse(createCall!.init.body)).toMatchObject({
      amountPaise: 5535,
      payoutSpeed: 'instant',
      instant: true,
      sameDay: false,
      hold: true,
    });
    const releaseCall = h.payoutCalls.find((call) => call.url.endsWith('/release'));
    expect(JSON.parse(releaseCall!.init.body)).toMatchObject({
      amountPaise: 5535,
      payoutSpeed: 'instant',
      instant: true,
    });
    const payoutEntries = h.entries.rows
      .filter((entry: any) => entry.rideId === 'rd_inst' && ['settlement_payout', 'payout_fee'].includes(entry.type))
      .map((entry: any) => [entry.type, entry.amountPaise])
      .sort((a: any, b: any) => String(a[0]).localeCompare(String(b[0])));
    expect(payoutEntries).toEqual([
      ['payout_fee', -500],
      ['settlement_payout', -5535],
    ]);
    expect((await h.ledgerService.getBalance('comp_a', 'rider_1')).signedBalancePaise).toBe(0);

    const listed = await h.settlementService.listTransfers(ADMIN, {});
    expect(listed[0]).toMatchObject({
      rideId: 'rd_inst',
      payoutSpeed: 'instant',
      payoutFeePaise: 500,
      netPayoutPaise: 5535,
      freeInstantApplied: false,
    });
    const reconcile = await h.settlementService.reconcile(
      ADMIN,
      {
        periodFrom: new Date(NOW.getTime() - 3600_000).toISOString(),
        periodTo: new Date(NOW.getTime() + 3600_000).toISOString(),
      },
      { now: NOW },
    );
    expect(reconcile).toMatchObject({ matchedCount: 1, exceptionCount: 0, ledgerDriftPaise: 0 });

    // Full refund reverses provider transfer and both ledger debits once.
    const reversed = await h.settlementService.reverseForRide({
      companyId: 'comp_a',
      rideId: 'rd_inst',
      refundPaise: 7400,
      paidPaise: 7400,
      reason: 'customer refund after instant payout',
      actorId: 'ops_1',
      now: NOW,
      env: instantEnv,
    });
    expect(reversed.status).toBe('reversed');
    const reversalEntries = h.entries.rows.filter(
      (entry: any) => entry.rideId === 'rd_inst' && entry.type === 'reversal',
    );
    expect(reversalEntries.map((entry: any) => entry.amountPaise).sort((a: number, b: number) => a - b)).toEqual([
      500, 5535,
    ]);
  });
});
