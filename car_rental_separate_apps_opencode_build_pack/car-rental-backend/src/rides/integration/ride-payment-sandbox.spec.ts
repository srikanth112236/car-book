import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHmac } from 'crypto';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RideFinancialService } from '../finance/ride-financial.service';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import { RidePaymentIntentService } from '../finance/ride-payment-intent.service';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidesUpiQrProviderService } from '../finance/ride-upi-qr.provider';
import { RidePaymentReconciliationService } from '../finance/ride-payment-reconciliation.service';
import { RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION } from '../finance/ride-payment-reconciliation.rules';
import { RIDE_PAYMENT_CHIME_EVENT_TYPE } from '../finance/ride-payment.rules';
import { RidePaymentWebhookService } from '../webhooks/ride-payment-webhook.service';

/**
 * Local Rides Phase 4.6 payment sandbox integration.
 *
 * Wires the real payment, intent, financial, ledger, provider adapter
 * (Razorpay test-mode REST + company UPI QR HTTP), webhook pipeline and
 * reconciliation services together with injectable fetch mocks and in-memory
 * models. No live provider credentials or network calls are used.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;

const RAZORPAY_KEY_ID = 'rzp_test_abc123';
const RAZORPAY_KEY_SECRET = 'test_secret_abcdef';
const RAZORPAY_WEBHOOK_SECRET = 'test_webhook_abcdef';
const RIDES_WEBHOOK_SECRET = 'test_rides_hmac_secret';

const SANDBOX_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  RIDES_UPI_QR_PROVIDER: 'http',
  RIDES_UPI_QR_BASE_URL: 'https://qr.provider.test',
  RIDES_UPI_QR_API_KEY: 'sandbox-qr-api-key',
  RIDES_UPI_QR_TIMEOUT_MS: '5000',
  RIDES_CASH_MODE_ENABLED: 'true',
  RIDES_WEBHOOK_SECRET,
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '100',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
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
    timeline: [
      { status: 'payment_pending', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_1' } },
    ],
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

type FetchImpl = (url: string, init?: any) => Promise<any>;

function createRazorpayFetch(calls: Array<{ url: string; init: any }>): FetchImpl {
  let seq = 0;
  return jest.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    const body = JSON.parse(init?.body ?? '{}');
    seq += 1;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          id: `order_rzp_test_${seq}`,
          amount: body.amount,
          currency: body.currency ?? 'INR',
        }),
    };
  });
}

function createQrFetch(calls: Array<{ url: string; init: any }>): FetchImpl {
  return jest.fn(async (url: string, init: any) => {
    calls.push({ url, init });
    if (url.endsWith('/expire')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ expired: true }) };
    }
    const body = JSON.parse(init?.body ?? '{}');
    const amount = (Number(body.amountPaise) / 100).toFixed(2);
    const upiUri = `upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=${amount}&cu=INR&tr=${body.rideId}`;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          qrId: `qr_${body.rideId}`,
          rideId: body.rideId,
          upiUri,
          qrPayload: upiUri,
          amountPaise: body.amountPaise,
          currency: 'INR',
          expiresAt: new Date(NOW.getTime() + 120_000).toISOString(),
        }),
    };
  });
}

function buildSandbox(
  options: {
    razorpayFetch?: FetchImpl;
    qrFetch?: FetchImpl;
  } = {},
) {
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
  const intents = createInMemoryModel({
    name: 'ride_payment_intents',
    unique: [
      { name: 'ux_ride_payment_intents_intent_id', fields: ['intentId'] },
      { name: 'ux_ride_payment_intents_company_ride_mode', fields: ['companyId', 'rideId', 'mode'] },
    ],
  });
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
  });

  const razorpayCalls: Array<{ url: string; init: any }> = [];
  const qrCalls: Array<{ url: string; init: any }> = [];
  const razorpayFetch = options.razorpayFetch ?? createRazorpayFetch(razorpayCalls);
  const qrFetch = options.qrFetch ?? createQrFetch(qrCalls);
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
  const providerService = new RidesPaymentProviderService({ fetchImpl: razorpayFetch });
  const qrProviderService = new RidesUpiQrProviderService({ fetchImpl: qrFetch });
  const intentService = new RidePaymentIntentService(intents.model, providerService);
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
  );
  const webhookService = new RidePaymentWebhookService(
    events.model,
    paymentService,
    intentService,
    audit as any,
    { env: SANDBOX_ENV },
  );
  const reconciliationService = new RidePaymentReconciliationService(
    rides.model,
    financials.model,
    entries.model,
    intents.model,
    audit as any,
  );

  return {
    paymentService,
    financialService,
    ledgerService,
    intentService,
    providerService,
    qrProviderService,
    webhookService,
    reconciliationService,
    financials,
    counters,
    rides,
    assignments,
    availabilities,
    states,
    entries,
    intents,
    events,
    audit,
    razorpayFetch,
    qrFetch,
    razorpayCalls,
    qrCalls,
  };
}

type Sandbox = ReturnType<typeof buildSandbox>;

async function seedRide(h: Sandbox, ride: Record<string, any>) {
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

function razorpaySign(rawBody: string, secret = RAZORPAY_WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function railsSign(rawBody: string, timestamp: string, secret = RIDES_WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function razorpayCapturedPayload(input: {
  orderId: string;
  paymentId: string;
  amountPaise: number;
  rideId: string;
  mode?: string;
  internalPaymentId?: string;
  intentId?: string;
}) {
  const notes = {
    companyId: 'comp_a',
    rideId: input.rideId,
    mode: input.mode ?? 'online',
    ...(input.internalPaymentId ? { paymentId: input.internalPaymentId } : {}),
    ...(input.intentId ? { intentId: input.intentId } : {}),
  };
  return {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: input.paymentId,
          order_id: input.orderId,
          amount: input.amountPaise,
          currency: 'INR',
          status: 'captured',
          email: 'rider@example.com',
          contact: '+919999999999',
          vpa: 'rider@upi',
          card: { id: 'card_test_1', last4: '1111', network: 'Visa' },
          bank: 'HDFC',
          notes,
        },
      },
      order: {
        entity: {
          id: input.orderId,
          amount: input.amountPaise,
          currency: 'INR',
          notes,
        },
      },
    },
  };
}

function qrCreditedPayload(input: {
  rideId: string;
  qrId: string;
  paymentId: string;
  amountPaise: number;
}) {
  return {
    event: 'qr_code.credited',
    payload: {
      qr_code: {
        entity: {
          id: input.qrId,
          payment_amount: input.amountPaise,
          payments_amount_received: input.amountPaise,
          currency: 'INR',
          status: 'credited',
          notes: { companyId: 'comp_a', rideId: input.rideId, mode: 'company_qr' },
          payments: [
            {
              payment_id: input.paymentId,
              amount: input.amountPaise,
              currency: 'INR',
              status: 'captured',
            },
          ],
        },
      },
    },
  };
}

function ingestRazorpay(
  h: Sandbox,
  payload: Record<string, any>,
  options: {
    eventId: string;
    secret?: string;
    rawBody?: string;
    signature?: string;
    env?: NodeJS.ProcessEnv;
    now?: Date;
  },
) {
  const rawBody = options.rawBody ?? JSON.stringify(payload);
  return h.webhookService.ingest(
    {
      rawBody,
      razorpaySignature: options.signature ?? razorpaySign(rawBody, options.secret ?? RAZORPAY_WEBHOOK_SECRET),
      eventId: options.eventId,
      env: options.env ?? SANDBOX_ENV,
      now: options.now ?? NOW,
    },
    { process: false, now: options.now ?? NOW },
  );
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

function auditCalls(h: Sandbox, action: string) {
  return h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === action);
}

function entrySummary(h: Sandbox, rideId: string) {
  return h.entries.rows
    .filter((entry) => entry.rideId === rideId)
    .map((entry) => [entry.type, entry.amountPaise])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

describe('rides payment sandbox integration (Phase 4.6)', () => {
  it('settles Razorpay test-mode online, company QR and cash rides to the exact locked paise and reconciles provider vs ledger', async () => {
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_online'));
    await seedRide(h, buildRide('rd_qr'));
    await seedRide(h, buildRide('rd_cash', { arrival: { drop: { otpVerifiedAt: NOW.toISOString() } } }));

    // 1) Razorpay test-mode order (POST /orders through the shared adapter).
    const onlineOrder = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_online',
      { mode: 'online' },
      { now: NOW, env: SANDBOX_ENV },
    );
    expect(onlineOrder).toMatchObject({
      rideId: 'rd_online',
      provider: 'razorpay',
      amountPaise: 7400,
      currency: 'INR',
      status: 'pending',
      paymentStage: 'end_of_ride',
      live: false,
      devMode: false,
      checkout: {
        provider: 'razorpay',
        keyId: RAZORPAY_KEY_ID,
        amountPaise: 7400,
        currency: 'INR',
      },
    });
    expect(h.razorpayCalls).toHaveLength(1);
    expect(h.razorpayCalls[0].url).toBe('https://api.razorpay.com/v1/orders');
    expect(h.razorpayCalls[0].init.method).toBe('POST');
    expect(JSON.parse(h.razorpayCalls[0].init.body)).toMatchObject({
      amount: 7400,
      currency: 'INR',
      notes: {
        companyId: 'comp_a',
        rideId: 'rd_online',
        mode: 'online',
        paymentId: onlineOrder.paymentId,
      },
    });
    expect(h.rides.rows.find((row) => row.rideId === 'rd_online')).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);

    // 2) Company dynamic UPI QR through the HTTP adapter mock.
    const qr = await h.paymentService.createPaymentQr(
      RIDER,
      'rd_qr',
      { ttlSeconds: 300 },
      { now: NOW, env: SANDBOX_ENV },
    );
    expect(qr).toMatchObject({
      rideId: 'rd_qr',
      qrId: 'qr_rd_qr',
      provider: 'http-upi-qr',
      amountPaise: 7400,
      currency: 'INR',
      status: 'active',
      live: true,
      devMode: false,
    });
    expect(qr.upiUri).toContain('am=74.00');
    expect(qr.upiUri).toContain('tr=rd_qr');
    expect(h.qrCalls).toHaveLength(1);
    expect(h.qrCalls[0].url).toBe('https://qr.provider.test/upi/qr');
    expect(h.qrCalls[0].init.method).toBe('POST');
    expect(JSON.parse(h.qrCalls[0].init.body)).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_qr',
      amountPaise: 7400,
      currency: 'INR',
      reference: 'rd_qr',
      expiresInSec: 300,
    });
    expect(h.rides.rows.find((row) => row.rideId === 'rd_qr').payment.qr).toMatchObject({
      qrId: 'qr_rd_qr',
      status: 'active',
      amountPaise: 7400,
    });

    // 3) Cash: driver selects cash, then confirms collection after drop OTP.
    const pendingCash = await h.paymentService.selectPaymentMode(
      RIDER,
      'rd_cash',
      { mode: 'cash', confirmedCashReceived: false },
      { now: NOW, env: SANDBOX_ENV },
    );
    expect(pendingCash).toMatchObject({ mode: 'cash', status: 'pending', amountDuePaise: 7400 });
    const cashConfirmedAt = new Date(NOW.getTime() + 20_000);
    const cashPaid = await h.paymentService.confirmCashCollected(
      RIDER,
      'rd_cash',
      { note: 'Cash handed over at drop' },
      { now: cashConfirmedAt, env: SANDBOX_ENV },
    );
    expect(cashPaid).toMatchObject({
      rideId: 'rd_cash',
      mode: 'cash',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });

    // 4) Signed Razorpay capture + QR credited webhooks (raw-body HMAC).
    const onlinePayload = razorpayCapturedPayload({
      orderId: onlineOrder.providerOrderId,
      paymentId: 'pay_rzp_1',
      internalPaymentId: onlineOrder.paymentId,
      intentId: onlineOrder.intentId,
      amountPaise: 7400,
      rideId: 'rd_online',
    });
    const onlineRawBody = JSON.stringify(onlinePayload);
    const onlineSignature = razorpaySign(onlineRawBody);
    const onlineAck = await ingestRazorpay(h, onlinePayload, {
      eventId: 'evt_rzp_cap_1',
      rawBody: onlineRawBody,
      signature: onlineSignature,
    });
    expect(onlineAck).toMatchObject({
      received: true,
      duplicate: false,
      eventId: 'evt_rzp_cap_1',
      eventKind: 'captured',
      status: 'queued',
    });

    const qrPayload = qrCreditedPayload({
      rideId: 'rd_qr',
      qrId: qr.qrId,
      paymentId: 'pay_qr_1',
      amountPaise: 7400,
    });
    const qrAck = await ingestRazorpay(h, qrPayload, { eventId: 'evt_qr_cap_1' });
    expect(qrAck).toMatchObject({
      received: true,
      duplicate: false,
      eventId: 'evt_qr_cap_1',
      eventKind: 'captured',
      status: 'queued',
    });

    // Stored events keep only safe facts: card/bank/contact PII redacted, no raw signature.
    const storedOnlineEvent = h.events.rows.find((row) => row.eventId === 'evt_rzp_cap_1');
    expect(storedOnlineEvent).toMatchObject({
      dedupeKey: 'razorpay:evt_rzp_cap_1',
      signatureScheme: 'razorpay',
      status: 'queued',
    });
    expect(storedOnlineEvent.rawBodyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(storedOnlineEvent.payload.payload.payment.entity).toMatchObject({
      id: 'pay_rzp_1',
      amount: 7400,
      email: '[REDACTED]',
      contact: '[REDACTED]',
      vpa: '[REDACTED]',
      card: '[REDACTED]',
      bank: '[REDACTED]',
      notes: {
        companyId: 'comp_a',
        rideId: 'rd_online',
        mode: 'online',
        paymentId: onlineOrder.paymentId,
      },
    });
    const storedEventsJson = JSON.stringify(h.events.rows);
    expect(storedEventsJson).not.toContain('rider@example.com');
    expect(storedEventsJson).not.toContain('+919999999999');
    expect(storedEventsJson).not.toContain('rider@upi');
    expect(storedEventsJson).not.toContain('card_test_1');
    expect(storedEventsJson).not.toContain(onlineSignature);
    expect(storedEventsJson).not.toContain(RAZORPAY_KEY_SECRET);
    expect(storedEventsJson).not.toContain(RAZORPAY_WEBHOOK_SECRET);

    const drained = await h.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(drained).toMatchObject({ processed: 2, failed: 0, deferred: 0, dead: 0 });

    // Online ride settled exactly once.
    const onlineRide = h.rides.rows.find((row) => row.rideId === 'rd_online');
    expect(onlineRide).toMatchObject({
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });
    expect(onlineRide.payment).toMatchObject({
      mode: 'online',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      providerOrderId: onlineOrder.providerOrderId,
      providerPaymentId: 'pay_rzp_1',
      paymentReference: 'pay_rzp_1',
      paymentId: onlineOrder.paymentId,
    });
    const onlineIntent = h.intents.rows.find((row) => row.rideId === 'rd_online');
    expect(onlineIntent).toMatchObject({
      mode: 'online',
      status: 'paid',
      amountPaise: 7400,
      provider: 'razorpay',
      providerOrderId: onlineOrder.providerOrderId,
      providerPaymentId: 'pay_rzp_1',
      gatewayMode: 'test',
      live: false,
      devMode: false,
    });
    expect(entrySummary(h, 'rd_online')).toEqual([
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);

    // Company QR ride settled exactly once, chime emitted once.
    const qrRide = h.rides.rows.find((row) => row.rideId === 'rd_qr');
    expect(qrRide).toMatchObject({
      status: 'completed',
      paymentMode: 'company_qr',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });
    expect(qrRide.payment).toMatchObject({
      mode: 'company_qr',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      providerPaymentId: 'pay_qr_1',
      paymentReference: 'pay_qr_1',
      qr: { qrId: 'qr_rd_qr', status: 'paid', amountPaise: 7400 },
    });
    const qrChimeEvents = (qrRide.events ?? []).filter(
      (event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE,
    );
    expect(qrChimeEvents).toHaveLength(1);
    expect(qrChimeEvents[0].data).toMatchObject({
      mode: 'company_qr',
      qrId: 'qr_rd_qr',
      amountPaise: 7400,
      paymentReference: 'pay_qr_1',
      paymentStatus: 'paid',
      chime: true,
    });
    expect(h.intents.rows.find((row) => row.rideId === 'rd_qr')).toMatchObject({
      mode: 'company_qr',
      status: 'paid',
      amountPaise: 7400,
      providerPaymentId: 'pay_qr_1',
    });
    expect(entrySummary(h, 'rd_qr')).toEqual([
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);

    // Cash ride settled with dues debited immediately.
    const cashRide = h.rides.rows.find((row) => row.rideId === 'rd_cash');
    expect(cashRide).toMatchObject({
      status: 'completed',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });
    expect(entrySummary(h, 'rd_cash')).toEqual([
      ['cash_collected', -7400],
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);

    // Immutable financial snapshots match the locked fare to the paise.
    expect(h.financials.rows).toHaveLength(3);
    for (const [rideId, mode] of [
      ['rd_online', 'online'],
      ['rd_qr', 'company_qr'],
      ['rd_cash', 'cash'],
    ] as const) {
      expect(h.financials.rows.find((row) => row.rideId === rideId)).toMatchObject({
        rideId,
        paymentMode: mode,
        paymentStatus: 'paid',
        fareSubtotalPaise: 7100,
        platformFeeChargePaise: 300,
        commissionPaise: 1065,
        totalChargePaise: 7400,
        amountPaidPaise: 7400,
      });
    }
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 3 });

    // 5) Reconcile provider payment facts vs locked fare, financial snapshot and ledger.
    const reconciliation = await h.reconciliationService.reconcileAll({
      companyId: 'comp_a',
      now: NOW,
      includeMatched: true,
    });
    expect(reconciliation).toMatchObject({
      generatedAt: NOW.toISOString(),
      companyId: 'comp_a',
      checkedRides: 3,
      matchedCount: 3,
      driftCount: 0,
      totalDriftProviderVsLockedPaise: 0,
      totalDriftProviderVsFinancialPaise: 0,
      totalDriftLedgerVsExpectedPaise: 0,
      matches: true,
      driftRides: [],
    });
    const rowsByRide = new Map((reconciliation.rides ?? []).map((row) => [row.rideId, row]));
    for (const rideId of ['rd_online', 'rd_qr', 'rd_cash']) {
      expect(rowsByRide.get(rideId)).toMatchObject({
        rideId,
        mode: rideId === 'rd_online' ? 'online' : rideId === 'rd_qr' ? 'company_qr' : 'cash',
        paymentStatus: 'paid',
        financialStatus: 'paid',
        providerAmountPaise: 7400,
        lockedChargePaise: 7400,
        financialTotalChargePaise: 7400,
        driftProviderVsLockedPaise: 0,
        driftProviderVsFinancialPaise: 0,
        driftLedgerVsExpectedPaise: 0,
        mismatchReasons: [],
        matches: true,
      });
    }
    expect(rowsByRide.get('rd_online')).toMatchObject({
      expectedLedgerNetPaise: 6035,
      completionLedgerNetPaise: 6035,
      providerOrderId: onlineOrder.providerOrderId,
      providerPaymentId: 'pay_rzp_1',
    });
    expect(rowsByRide.get('rd_qr')).toMatchObject({
      expectedLedgerNetPaise: 6035,
      completionLedgerNetPaise: 6035,
      providerPaymentId: 'pay_qr_1',
    });
    expect(rowsByRide.get('rd_cash')).toMatchObject({
      expectedLedgerNetPaise: -1365,
      completionLedgerNetPaise: -1365,
      providerPaymentId: null,
    });
    expect(auditCalls(h, RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION)).toHaveLength(1);
    expect(auditCalls(h, RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION)[0][0]).toMatchObject({
      actorId: 'payment_reconciliation_job',
      after: { checkedRides: 3, matchedCount: 3, driftCount: 0 },
    });

    // 6) Replayed/duplicate webhooks never double-credit or duplicate chime.
    const duplicateOnline = await ingestRazorpay(h, onlinePayload, {
      eventId: 'evt_rzp_cap_1',
      rawBody: onlineRawBody,
      signature: onlineSignature,
    });
    expect(duplicateOnline).toMatchObject({ duplicate: true, status: 'processed' });
    const duplicateQr = await ingestRazorpay(h, qrPayload, { eventId: 'evt_qr_cap_1' });
    expect(duplicateQr).toMatchObject({ duplicate: true, status: 'processed' });
    const replayDrain = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 1000),
      env: SANDBOX_ENV,
    });
    expect(replayDrain).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 0 });
    expect(h.events.rows).toHaveLength(2);
    expect(h.entries.rows).toHaveLength(7);
    expect(h.financials.rows).toHaveLength(3);
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 3 });
    const qrRideAfterReplay = h.rides.rows.find((row) => row.rideId === 'rd_qr');
    expect(
      (qrRideAfterReplay.events ?? []).filter(
        (event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE,
      ),
    ).toHaveLength(1);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(3);

    // No secrets or PII leak into audit entries.
    const auditJson = JSON.stringify(h.audit.write.mock.calls);
    expect(auditJson).not.toContain(RAZORPAY_KEY_SECRET);
    expect(auditJson).not.toContain(RAZORPAY_WEBHOOK_SECRET);
    expect(auditJson).not.toContain('rider@example.com');
    expect(auditJson).not.toContain('+919999999999');
  });

  it('rejects invalid, tampered, forged and misconfigured webhook signatures with zero stored events and no state change', async () => {
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_sig'));
    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_sig',
      { mode: 'online' },
      { now: NOW, env: SANDBOX_ENV },
    );
    const payload = razorpayCapturedPayload({
      orderId: order.providerOrderId,
      paymentId: 'pay_sig_1',
      internalPaymentId: order.paymentId,
      amountPaise: 7400,
      rideId: 'rd_sig',
    });
    const rawBody = JSON.stringify(payload);
    const ridesLibraryTimestamp = String(Math.floor(NOW.getTime() / 1000));

    const expectIngestError = async (input: any): Promise<any> => {
      try {
        await h.webhookService.ingest(input, { process: false, now: NOW });
        throw new Error('expected webhook ingest to reject');
      } catch (error) {
        return error;
      }
    };

    // Forged signature (signed with attacker secret).
    const forged = await expectIngestError({
      rawBody,
      razorpaySignature: razorpaySign(rawBody, 'attacker-secret'),
      eventId: 'evt_sig_forged',
      env: SANDBOX_ENV,
      now: NOW,
    });
    expect(forged).toBeInstanceOf(BadRequestException);
    expect(forged.getStatus()).toBe(400);
    expect(errorResponse(forged)).toMatchObject({
      code: 'RIDE_WEBHOOK_SIGNATURE_INVALID',
      reasonCode: 'INVALID_SIGNATURE',
    });

    // Tampered body: signature was computed over the original bytes.
    const tampered = await expectIngestError({
      rawBody: rawBody.replace('"amount":7400', '"amount":1'),
      razorpaySignature: razorpaySign(rawBody),
      eventId: 'evt_sig_tampered',
      env: SANDBOX_ENV,
      now: NOW,
    });
    expect(tampered).toBeInstanceOf(BadRequestException);
    expect(errorResponse(tampered)).toMatchObject({
      code: 'RIDE_WEBHOOK_SIGNATURE_INVALID',
      reasonCode: 'INVALID_SIGNATURE',
    });

    // Missing signature headers.
    const missing = await expectIngestError({
      rawBody,
      eventId: 'evt_sig_missing',
      env: SANDBOX_ENV,
      now: NOW,
    });
    expect(missing).toBeInstanceOf(BadRequestException);
    expect(errorResponse(missing)).toMatchObject({
      code: 'RIDE_WEBHOOK_SIGNATURE_INVALID',
      reasonCode: 'MISSING_SIGNATURE_HEADERS',
    });

    // Stale timestamped rides_hmac signature (replay outside tolerance window).
    const staleTimestamp = String(Math.floor(NOW.getTime() / 1000) - 3600);
    const stale = await expectIngestError({
      rawBody,
      ridesSignature: railsSign(rawBody, staleTimestamp),
      timestamp: staleTimestamp,
      eventId: 'evt_sig_stale',
      env: SANDBOX_ENV,
      now: NOW,
    });
    expect(stale).toBeInstanceOf(BadRequestException);
    expect(errorResponse(stale)).toMatchObject({
      code: 'RIDE_WEBHOOK_SIGNATURE_INVALID',
      reasonCode: 'STALE_TIMESTAMP',
    });

    // A valid timestamped rides_hmac signature for the same body is accepted
    // only as a separate scheme-scoped event id; discard it from this check.
    const prodMissing = await expectIngestError({
      rawBody,
      razorpaySignature: razorpaySign(rawBody, 'rides-dev-webhook-secret'),
      eventId: 'evt_sig_prod_missing',
      env: { NODE_ENV: 'production', RAZORPAY_WEBHOOK_SECRET: '', RIDES_WEBHOOK_SECRET: '' },
      now: NOW,
    });
    expect(prodMissing).toBeInstanceOf(ServiceUnavailableException);
    expect(prodMissing.getStatus()).toBe(503);
    expect(errorResponse(prodMissing)).toMatchObject({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      reasonCode: 'WEBHOOK_SECRET_NOT_CONFIGURED',
    });

    expect(Number(ridesLibraryTimestamp)).toBeGreaterThan(0);
    expect(h.events.rows).toHaveLength(0);
    expect(h.rides.rows.find((row) => row.rideId === 'rd_sig')).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
      version: 5,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(h.intents.rows.find((row) => row.rideId === 'rd_sig')).toMatchObject({ status: 'pending' });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(0);
  });

  it('dead-letters an amount-mismatch webhook as an exception without marking the ride paid', async () => {
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_mismatch'));
    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_mismatch',
      { mode: 'online' },
      { now: NOW, env: SANDBOX_ENV },
    );
    const payload = razorpayCapturedPayload({
      orderId: order.providerOrderId,
      paymentId: 'pay_mismatch_1',
      internalPaymentId: order.paymentId,
      amountPaise: 7300,
      rideId: 'rd_mismatch',
    });

    await ingestRazorpay(h, payload, { eventId: 'evt_mismatch_1' });
    const first = await h.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(first).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 1 });
    const row = h.events.rows[0];
    expect(row).toMatchObject({
      eventId: 'evt_mismatch_1',
      status: 'dead',
      attempts: 1,
      amountPaise: 7300,
    });
    expect(row.deadLetteredAt).toBeInstanceOf(Date);
    expect(row.processedAt).toBeInstanceOf(Date);
    expect(row.lastError).toContain('AMOUNT_MISMATCH');
    expect(row.payload.payload.payment.entity.card).toBe('[REDACTED]');
    expect(row.payload.payload.payment.entity.email).toBe('[REDACTED]');

    // Exception is durable; later drains do not retry dead rows or mark paid.
    const later = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 60_000),
      env: SANDBOX_ENV,
    });
    expect(later).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 0 });
    expect(h.rides.rows.find((entry) => entry.rideId === 'rd_mismatch')).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountDuePaise: 7400,
      amountPaidPaise: 0,
    });
    expect(h.intents.rows.find((entry) => entry.rideId === 'rd_mismatch')).toMatchObject({
      status: 'pending',
      amountPaise: 7400,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(0);
  });

  it('recovers a worker crash mid-processing and retries exactly once with zero double credits', async () => {
    // (a) Stale processing lock from a crashed worker is reclaimed after the timeout.
    const stale = buildSandbox();
    await seedRide(stale, buildRide('rd_crash_lock'));
    const staleOrder = await stale.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_crash_lock',
      { mode: 'online' },
      { now: NOW, env: SANDBOX_ENV },
    );
    await ingestRazorpay(
      stale,
      razorpayCapturedPayload({
        orderId: staleOrder.providerOrderId,
        paymentId: 'pay_crash_lock',
        internalPaymentId: staleOrder.paymentId,
        amountPaise: 7400,
        rideId: 'rd_crash_lock',
      }),
      { eventId: 'evt_crash_lock' },
    );
    // A fresh lock (1s old) must not be stolen.
    await stale.events.model.updateOne(
      { dedupeKey: 'razorpay:evt_crash_lock' },
      {
        $set: {
          status: 'processing',
          lockedAt: new Date(NOW.getTime() - 1000),
          attempts: 1,
          nextAttemptAt: NOW,
        },
      },
    );
    const locked = await stale.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(locked).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 0 });
    expect(stale.events.rows[0].status).toBe('processing');
    expect(stale.rides.rows[0].paymentStatus).toBe('pending');

    // Once the lock is older than RIDE_WEBHOOK_LOCK_TIMEOUT_MS (5000ms), it is reclaimed.
    await stale.events.model.updateOne(
      { dedupeKey: 'razorpay:evt_crash_lock' },
      { $set: { lockedAt: new Date(NOW.getTime() - 15_000) } },
    );
    const recovered = await stale.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(recovered).toMatchObject({ processed: 1, failed: 0, deferred: 0, dead: 0 });
    expect(stale.events.rows[0]).toMatchObject({ status: 'processed', attempts: 2 });
    expect(stale.events.rows[0].result).toMatchObject({
      replayed: false,
      completed: true,
      paymentStatus: 'paid',
    });
    expect(stale.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountPaidPaise: 7400,
    });
    expect(stale.financials.rows).toHaveLength(1);
    expect(stale.entries.rows).toHaveLength(2);
    expect(stale.intents.rows).toHaveLength(1);
    expect(entrySummary(stale, 'rd_crash_lock')).toEqual([
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);
    const staleReconcile = await stale.reconciliationService.reconcileAll({
      companyId: 'comp_a',
      now: NOW,
    });
    expect(staleReconcile).toMatchObject({ checkedRides: 1, matches: true, driftCount: 0 });

    // (b) Worker throws after the payment effect committed: transient retry
    // replays confirmation idempotently with no duplicate financial/ledger/chime.
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_crash_effect'));
    const order = await h.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_crash_effect',
      { mode: 'online' },
      { now: NOW, env: SANDBOX_ENV },
    );
    await ingestRazorpay(
      h,
      razorpayCapturedPayload({
        orderId: order.providerOrderId,
        paymentId: 'pay_crash_effect',
        internalPaymentId: order.paymentId,
        amountPaise: 7400,
        rideId: 'rd_crash_effect',
      }),
      { eventId: 'evt_crash_effect' },
    );
    const originalConfirm = h.paymentService.confirmOnlinePayment.bind(h.paymentService);
    let confirmCalls = 0;
    const confirmSpy = jest
      .spyOn(h.paymentService, 'confirmOnlinePayment')
      .mockImplementation(async (input: any) => {
        confirmCalls += 1;
        const result = await originalConfirm(input);
        if (confirmCalls === 1) {
          throw new Error('simulated worker crash after payment persisted');
        }
        return result;
      });

    const crashed = await h.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(crashed).toMatchObject({ processed: 0, failed: 1, deferred: 0, dead: 0 });
    expect(h.events.rows[0]).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: expect.stringContaining('simulated worker crash'),
    });
    expect(h.events.rows[0].nextAttemptAt.getTime()).toBe(NOW.getTime() + 100);
    // Effect committed before the crash: ride already paid but event still failed.
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountPaidPaise: 7400,
    });
    const versionAfterCrash = h.rides.rows[0].version;
    expect(h.financials.rows).toHaveLength(1);
    expect(h.entries.rows).toHaveLength(2);
    expect(h.intents.rows).toHaveLength(1);
    expect(h.intents.rows[0]).toMatchObject({ status: 'paid' });
    expect(confirmCalls).toBe(1);
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);

    // Before backoff elapses nothing is retried.
    const early = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 10),
      env: SANDBOX_ENV,
    });
    expect(early).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 0 });
    expect(confirmCalls).toBe(1);

    // Retry after backoff replays idempotently and marks the event processed.
    const retried = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 200),
      env: SANDBOX_ENV,
    });
    expect(retried).toMatchObject({ processed: 1, failed: 0, deferred: 0, dead: 0 });
    expect(h.events.rows[0]).toMatchObject({ status: 'processed', attempts: 2 });
    expect(h.events.rows[0].result).toMatchObject({
      replayed: true,
      completed: true,
      paymentStatus: 'paid',
      rideStatus: 'completed',
    });
    expect(confirmCalls).toBe(2);
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentStatus: 'paid',
      amountPaidPaise: 7400,
      version: versionAfterCrash,
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.counters.rows[0]).toMatchObject({ completedRides: 1 });
    expect(h.entries.rows).toHaveLength(2);
    expect(entrySummary(h, 'rd_crash_effect')).toEqual([
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);
    expect(h.intents.rows).toHaveLength(1);
    expect(h.intents.rows[0]).toMatchObject({ status: 'paid' });
    expect(auditCalls(h, 'rides.payment.completed')).toHaveLength(1);
    const reconcile = await h.reconciliationService.reconcileAll({
      companyId: 'comp_a',
      now: new Date(NOW.getTime() + 200),
    });
    expect(reconcile).toMatchObject({ checkedRides: 1, matches: true, driftCount: 0 });

    // Subsequent drains do nothing once processed.
    const settled = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 60_000),
      env: SANDBOX_ENV,
    });
    expect(settled).toMatchObject({ processed: 0, failed: 0, deferred: 0, dead: 0 });
    expect(h.entries.rows).toHaveLength(2);
    confirmSpy.mockRestore();
  });

  it('defers out-of-order captures until payment_pending and credits exactly once on retry', async () => {
    const h = buildSandbox();
    await seedRide(h, buildRide('rd_ooo', { status: 'in_progress' }));
    const payload = razorpayCapturedPayload({
      orderId: 'order_ooo_1',
      paymentId: 'pay_ooo_1',
      amountPaise: 7400,
      rideId: 'rd_ooo',
    });
    await ingestRazorpay(h, payload, { eventId: 'evt_ooo_1' });

    const first = await h.webhookService.drain({ now: NOW, env: SANDBOX_ENV });
    expect(first).toMatchObject({ processed: 0, deferred: 1, failed: 0, dead: 0 });
    expect(h.events.rows[0]).toMatchObject({
      status: 'deferred',
      attempts: 1,
      lastError: expect.stringContaining('PAYMENT_NOT_PENDING'),
    });
    expect(h.events.rows[0].nextAttemptAt.getTime()).toBe(NOW.getTime() + 100);
    expect(h.rides.rows[0]).toMatchObject({
      status: 'in_progress',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);

    // Ride reaches payment_pending and the out-of-order capture is retried.
    await h.rides.model.updateOne(
      { companyId: 'comp_a', rideId: 'rd_ooo' },
      { $set: { status: 'payment_pending' } },
    );
    const second = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 200),
      env: SANDBOX_ENV,
    });
    expect(second).toMatchObject({ processed: 1, deferred: 0, failed: 0, dead: 0 });
    expect(h.events.rows[0]).toMatchObject({ status: 'processed', attempts: 2 });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
    });
    expect(h.financials.rows).toHaveLength(1);
    expect(h.financials.rows[0]).toMatchObject({ totalChargePaise: 7400, amountPaidPaise: 7400 });
    expect(h.entries.rows).toHaveLength(2);
    expect(h.intents.rows[0]).toMatchObject({
      status: 'paid',
      amountPaise: 7400,
      providerPaymentId: 'pay_ooo_1',
    });
    expect(entrySummary(h, 'rd_ooo')).toEqual([
      ['commission', -1065],
      ['ride_fare', 7100],
    ]);

    // Duplicate delivery of the same event id is deduped with no further credit.
    const duplicate = await ingestRazorpay(h, payload, { eventId: 'evt_ooo_1' });
    expect(duplicate).toMatchObject({ duplicate: true, status: 'processed' });
    const after = await h.webhookService.drain({
      now: new Date(NOW.getTime() + 60_000),
      env: SANDBOX_ENV,
    });
    expect(after).toMatchObject({ processed: 0, deferred: 0, failed: 0, dead: 0 });
    expect(h.entries.rows).toHaveLength(2);
    expect(h.financials.rows).toHaveLength(1);
    const reconciliation = await h.reconciliationService.reconcileAll({
      companyId: 'comp_a',
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(reconciliation).toMatchObject({ checkedRides: 1, matches: true, driftCount: 0 });
  });

  it('flags provider amount vs financial vs ledger drift through the reconciliation service and audits the run', async () => {
    const h = buildSandbox();
    await h.rides.model.create({
      rideId: 'rd_drift',
      companyId: 'comp_a',
      customerId: 'cust_1',
      riderId: 'rider_1',
      status: 'completed',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7300,
      fareSnapshot: { totalChargePaise: 7400 },
      payment: {
        mode: 'online',
        status: 'paid',
        amountDuePaise: 7400,
        amountPaidPaise: 7300,
        providerOrderId: 'order_drift',
        providerPaymentId: 'pay_drift',
        paymentReference: 'pay_drift',
      },
      version: 7,
    });
    await h.rides.model.create(
      buildRide('rd_pending_untouched', {
        payment: {},
        amountPaidPaise: 0,
      }),
    );
    await h.financials.model.create({
      rideId: 'rd_drift',
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentMode: 'online',
      paymentStatus: 'paid',
      commissionBasePaise: 7100,
      fareSubtotalPaise: 7100,
      commissionPaise: 1065,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      amountDuePaise: 7400,
      amountPaidPaise: 7300,
      paymentReference: 'pay_drift',
    });
    await h.entries.model.create({
      entryId: 'mle_drift_fare',
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_drift',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_drift',
    });
    await h.entries.model.create({
      entryId: 'mle_drift_commission',
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_drift',
      type: 'commission',
      amountPaise: -1065,
      referenceType: 'ride',
      referenceId: 'rd_drift',
    });

    const row = await h.reconciliationService.reconcileRide('comp_a', 'rd_drift');
    expect(row).toMatchObject({
      rideId: 'rd_drift',
      mode: 'online',
      paymentStatus: 'paid',
      providerAmountPaise: 7300,
      lockedChargePaise: 7400,
      financialTotalChargePaise: 7400,
      driftProviderVsLockedPaise: -100,
      driftProviderVsFinancialPaise: -100,
      driftLedgerVsExpectedPaise: 0,
      matches: false,
    });
    expect(row.mismatchReasons).toEqual([
      'PROVIDER_AMOUNT_VS_LOCKED_MISMATCH',
      'PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH',
    ]);

    const report = await h.reconciliationService.reconcileAll({
      companyId: 'comp_a',
      now: NOW,
    });
    expect(report).toMatchObject({
      generatedAt: NOW.toISOString(),
      companyId: 'comp_a',
      checkedRides: 1,
      matchedCount: 0,
      driftCount: 1,
      totalDriftProviderVsLockedPaise: -100,
      totalDriftProviderVsFinancialPaise: -100,
      totalDriftLedgerVsExpectedPaise: 0,
      matches: false,
    });
    expect(report.driftRides.map((entry) => entry.rideId)).toEqual(['rd_drift']);
    expect(auditCalls(h, RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION)).toHaveLength(1);
    expect(auditCalls(h, RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION)[0][0]).toMatchObject({
      actorId: 'payment_reconciliation_job',
      after: {
        checkedRides: 1,
        matchedCount: 0,
        driftCount: 1,
        totalDriftProviderVsLockedPaise: -100,
        totalDriftProviderVsFinancialPaise: -100,
      },
    });

    await expect(
      h.reconciliationService.reconcileRide('comp_a', 'rd_missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('enforces zone payment-mode gating and cash flag-off without changing payment state', async () => {
    const h = buildSandbox();
    await seedRide(
      h,
      buildRide('rd_zone_online_only', {
        allowedPaymentModes: ['online'],
        dispatch: { zoneSnapshot: { paymentMethods: ['online'] } },
      }),
    );

    const cashNotAllowed = await h.paymentService
      .selectPaymentMode(RIDER, 'rd_zone_online_only', { mode: 'cash' }, { now: NOW, env: SANDBOX_ENV })
      .catch((error) => error);
    expect(cashNotAllowed).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(cashNotAllowed)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'PAYMENT_MODE_NOT_ALLOWED',
    });

    const qrNotAllowed = await h.paymentService
      .createPaymentQr(RIDER, 'rd_zone_online_only', { ttlSeconds: 300 }, { now: NOW, env: SANDBOX_ENV })
      .catch((error) => error);
    expect(qrNotAllowed).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(qrNotAllowed)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'PAYMENT_MODE_NOT_ALLOWED',
    });

    const orderNotAllowed = await h.paymentService
      .createPaymentOrder(
        CUSTOMER,
        'rd_zone_online_only',
        { mode: 'company_qr' },
        { now: NOW, env: SANDBOX_ENV },
      )
      .catch((error) => error);
    expect(orderNotAllowed).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(orderNotAllowed)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'PAYMENT_MODE_NOT_ALLOWED',
    });
    expect(h.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
      version: 4,
    });
    expect(h.qrCalls).toHaveLength(0);
    expect(h.intents.rows).toHaveLength(0);
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);

    await seedRide(
      h,
      buildRide('rd_cash_flag_off', {
        arrival: { drop: { otpVerifiedAt: NOW.toISOString() } },
      }),
    );
    const flagOff = await h.paymentService
      .confirmCashCollected(
        RIDER,
        'rd_cash_flag_off',
        {},
        { now: NOW, env: { ...SANDBOX_ENV, RIDES_CASH_MODE_ENABLED: 'false' } },
      )
      .catch((error) => error);
    expect(flagOff).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(flagOff)).toMatchObject({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
    });
    expect(h.rides.rows.find((row) => row.rideId === 'rd_cash_flag_off')).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
      version: 4,
    });
    expect(h.financials.rows).toHaveLength(0);
    expect(h.entries.rows).toHaveLength(0);
  });

  it('fails closed for production provider misconfiguration/outages and never marks paid with dev adapters', async () => {
    const prod = buildSandbox();
    await seedRide(prod, buildRide('rd_prod'));

    const missingProd = await prod.paymentService
      .createPaymentOrder(
        CUSTOMER,
        'rd_prod',
        { mode: 'online' },
        {
          now: NOW,
          env: {
            NODE_ENV: 'production',
            RIDES_SETTLEMENT_MODE: 'route_split',
            RIDES_GATEWAY_PROVIDER: 'razorpay',
          },
        },
      )
      .catch((error) => error);
    expect(missingProd).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(missingProd)).toMatchObject({ code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE' });

    const devInProd = await prod.paymentService
      .createPaymentOrder(
        CUSTOMER,
        'rd_prod',
        { mode: 'online' },
        {
          now: NOW,
          env: {
            NODE_ENV: 'production',
            RIDES_SETTLEMENT_MODE: 'route_split',
            RIDES_GATEWAY_PROVIDER: 'dev',
          },
        },
      )
      .catch((error) => error);
    expect(devInProd).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(devInProd)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });

    const qrDevInProd = await prod.paymentService
      .createPaymentQr(
        RIDER,
        'rd_prod',
        { ttlSeconds: 300 },
        {
          now: NOW,
          env: {
            NODE_ENV: 'production',
            RIDES_SETTLEMENT_MODE: 'route_split',
            RIDES_UPI_QR_PROVIDER: 'dev',
          },
        },
      )
      .catch((error) => error);
    expect(qrDevInProd).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(qrDevInProd)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    expect(prod.razorpayCalls).toHaveLength(0);
    expect(prod.qrCalls).toHaveLength(0);
    expect(prod.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
      version: 4,
    });
    expect(prod.intents.rows).toHaveLength(0);

    // Provider HTTP outage maps to a clear unavailable error with no state change.
    const outageCalls: Array<{ url: string; init: any }> = [];
    const outage = buildSandbox({
      razorpayFetch: jest.fn(async (url: string, init: any) => {
        outageCalls.push({ url, init });
        return {
          ok: false,
          status: 502,
          text: async () => JSON.stringify({ error: { code: 'BAD_GATEWAY' } }),
        };
      }),
    });
    await seedRide(outage, buildRide('rd_outage'));
    const outageErr = await outage.paymentService
      .createPaymentOrder(
        CUSTOMER,
        'rd_outage',
        { mode: 'online' },
        { now: NOW, env: SANDBOX_ENV },
      )
      .catch((error) => error);
    expect(outageErr).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(outageErr)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'HTTP_502:BAD_GATEWAY',
    });
    expect(outageCalls).toHaveLength(1);
    expect(outage.intents.rows).toHaveLength(0);
    expect(outage.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
      version: 4,
    });

    // Dev adapters remain pending, labelled, and never mark a ride paid by themselves.
    const dev = buildSandbox();
    await seedRide(dev, buildRide('rd_dev_online'));
    const devOrder = await dev.paymentService.createPaymentOrder(
      CUSTOMER,
      'rd_dev_online',
      { mode: 'online' },
      { now: NOW, env: { NODE_ENV: 'development' } },
    );
    expect(devOrder).toMatchObject({
      provider: 'rides-dev-gateway',
      amountPaise: 7400,
      status: 'pending',
      devMode: true,
      live: false,
    });
    expect(devOrder.disclosure).toMatch(/no real payment/i);
    expect(dev.rides.rows[0]).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
    });
    expect(dev.financials.rows).toHaveLength(0);
    expect(dev.entries.rows).toHaveLength(0);

    await seedRide(dev, buildRide('rd_dev_qr'));
    const devQr = await dev.paymentService.createPaymentQr(
      RIDER,
      'rd_dev_qr',
      { ttlSeconds: 300 },
      { now: NOW, env: { NODE_ENV: 'development' } },
    );
    expect(devQr).toMatchObject({
      provider: 'dev-upi-qr',
      amountPaise: 7400,
      currency: 'INR',
      status: 'active',
      devMode: true,
      live: false,
    });
    expect(devQr.disclosure).toMatch(/no real payment/i);
    expect(dev.rides.rows.find((row) => row.rideId === 'rd_dev_qr')).toMatchObject({
      status: 'payment_pending',
      paymentStatus: 'pending',
      amountPaidPaise: 0,
    });
    expect(
      (dev.rides.rows.find((row) => row.rideId === 'rd_dev_qr').events ?? []).filter(
        (event: any) => event.type === RIDE_PAYMENT_CHIME_EVENT_TYPE,
      ),
    ).toHaveLength(0);
    expect(dev.financials.rows).toHaveLength(0);
    expect(dev.entries.rows).toHaveLength(0);
  });
});
