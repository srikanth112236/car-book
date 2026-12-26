import { createHmac } from 'crypto';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { RidePassService } from '../pass/ride-pass.service';
import { RidePaymentWebhookService } from '../webhooks/ride-payment-webhook.service';
import { createInMemoryModel } from '../rides/ride-test.models';

/**
 * P1.5 Pass trial + UPI autopay webhook sandbox integration: real pass
 * service, real entitlement service, real signed webhook pipeline and
 * in-memory models. Proves trial activation requires a verified capture,
 * mandate activation requires a verified webhook, charges extend the pass
 * only via verified webhooks (idempotent), and cancellation keeps benefits to
 * period end.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const WEBHOOK_SECRET = 'test_rides_pass_autopay_webhook_secret';

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_PASS_ENABLED: 'true',
  RIDES_PASS_AUTOPAY_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
  RIDES_WEBHOOK_SECRET: WEBHOOK_SECRET,
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '100',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
};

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
  const trials = createInMemoryModel({
    name: 'customer_pass_trials',
    unique: [
      { name: 'ux_customer_pass_trials_trial_id', fields: ['trialId'] },
      { name: 'ux_customer_pass_trials_customer', fields: ['companyId', 'customerId'] },
    ],
  });
  const autopays = createInMemoryModel({
    name: 'customer_pass_autopays',
    unique: [
      { name: 'ux_customer_pass_autopays_autopay_id', fields: ['autopayId'] },
      {
        name: 'ux_customer_pass_autopays_live_customer',
        fields: ['companyId', 'customerId'],
        partialFilterExpression: { isLive: true },
      },
    ],
  });
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const gateway = new RidesPaymentProviderService();
  const entitlements = new RidePassEntitlementService(passes.model, usages.model, audit as any);
  const passService = new RidePassService(
    passes.model,
    entitlements,
    gateway,
    audit as any,
    trials.model,
    autopays.model,
  );
  const webhookService = new RidePaymentWebhookService(
    events.model,
    undefined,
    undefined,
    audit as any,
    { env: ENV },
    undefined,
    passService,
  );
  return { passes, usages, trials, autopays, events, audit, passService, webhookService };
}

function signRides(rawBody: string, timestamp: string): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
}

async function ingestVerified(
  h: ReturnType<typeof setup>,
  payload: Record<string, any>,
  now: Date,
) {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return h.webhookService.ingest(
    {
      rawBody,
      ridesSignature: signRides(rawBody, timestamp),
      timestamp,
      env: ENV,
      now,
    },
    { process: false, now },
  );
}

describe('rides pass trial + autopay webhook sandbox integration (P1.5)', () => {
  it('activates a paid trial once on a verified capture and rejects tampered webhooks', async () => {
    const h = setup();
    const claimed = await h.passService.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: ENV });
    const pending = claimed.pendingPayment!;
    expect(pending.amountPaise).toBe(100);

    // Tampered signature never queues/activates anything.
    const tamperedBody = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_trial_tampered',
      companyId: 'comp_a',
      customerId: 'cust_1',
      passId: pending.passId,
      paymentId: pending.paymentId,
      providerPaymentId: 'pay_trial_x',
      amountPaise: 100,
      currency: 'INR',
    });
    await expect(
      h.webhookService.ingest(
        {
          rawBody: tamperedBody,
          ridesSignature: 'deadbeef',
          timestamp: String(Math.floor(NOW.getTime() / 1000)),
          env: ENV,
          now: NOW,
        },
        { process: false, now: NOW },
      ),
    ).rejects.toBeTruthy();
    expect(h.events.rows).toHaveLength(0);
    expect(h.passes.rows[0].isActive).toBe(false);

    const ack = await ingestVerified(
      h,
      {
        event: 'payment.captured',
        id: 'evt_trial_paid',
        companyId: 'comp_a',
        customerId: 'cust_1',
        passId: pending.passId,
        paymentId: pending.paymentId,
        providerPaymentId: 'pay_trial_x',
        amountPaise: 100,
        currency: 'INR',
      },
      NOW,
    );
    expect(ack.eventKind).toBe('captured');
    await h.webhookService.drain({ env: ENV, now: NOW });
    expect(h.passes.rows[0]).toMatchObject({ status: 'active', isActive: true });
    expect(h.trials.rows[0]).toMatchObject({ status: 'active', pricePaise: 100, trialDays: 7 });
    expect(h.passes.rows[0].receipts).toHaveLength(1);

    // Duplicate event is deduped without a second receipt.
    const dup = await ingestVerified(
      h,
      {
        event: 'payment.captured',
        id: 'evt_trial_paid',
        companyId: 'comp_a',
        customerId: 'cust_1',
        passId: pending.passId,
        paymentId: pending.paymentId,
        providerPaymentId: 'pay_trial_x',
        amountPaise: 100,
        currency: 'INR',
      },
      NOW,
    );
    expect(dup.duplicate).toBe(true);
    expect(h.passes.rows[0].receipts).toHaveLength(1);
  });

  it('activates autopay only on verified webhook, charges via subscription webhook idempotently and cancels at period end', async () => {
    const h = setup();
    const started = await h.passService.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    const subscriptionId = started.providerSubscriptionId!;
    const autopayId = started.autopayId!;
    expect(started.status).toBe('pending_authorization');
    expect(h.autopays.rows[0]).toMatchObject({ status: 'pending_authorization', isLive: true });

    // Unverified subscription.authenticated does not activate the mandate.
    const authBody = JSON.stringify({
      event: 'subscription.authenticated',
      id: 'evt_sub_auth',
      payload: {
        subscription: {
          entity: {
            id: subscriptionId,
            status: 'authenticated',
            notes: { autopayId, companyId: 'comp_a', customerId: 'cust_1' },
          },
        },
      },
    });
    await expect(
      h.webhookService.ingest(
        { rawBody: authBody, ridesSignature: 'bad', timestamp: '1', env: ENV, now: NOW },
        { process: false, now: NOW },
      ),
    ).rejects.toBeTruthy();
    expect(h.autopays.rows[0].status).toBe('pending_authorization');

    const authAck = await ingestVerified(
      h,
      {
        event: 'subscription.authenticated',
        id: 'evt_sub_auth',
        payload: {
          subscription: {
            entity: {
              id: subscriptionId,
              status: 'authenticated',
              notes: { autopayId, companyId: 'comp_a', customerId: 'cust_1' },
            },
          },
        },
      },
      NOW,
    );
    expect(authAck.eventKind).toBe('autopay_authorized');
    await h.webhookService.drain({ env: ENV, now: NOW });
    expect(h.autopays.rows[0]).toMatchObject({ status: 'active', isLive: true });
    expect(h.passes.rows).toHaveLength(0);

    // Verified subscription.charged creates the pass + receipt + charge entry.
    const chargeAt = new Date('2026-12-21T07:05:00.000Z');
    const chargePayload = {
      event: 'subscription.charged',
      id: 'evt_sub_charge_1',
      payload: {
        subscription: { entity: { id: subscriptionId, status: 'active' } },
        payment: {
          entity: {
            id: 'pay_sub_1',
            amount: 9900,
            currency: 'INR',
            status: 'captured',
            subscription_id: subscriptionId,
          },
        },
      },
    };
    const chargeAck = await ingestVerified(h, chargePayload, chargeAt);
    expect(chargeAck.eventKind).toBe('autopay_charged');
    await h.webhookService.drain({ env: ENV, now: chargeAt });
    if (h.events.rows[0]?.status !== 'processed') {
      await h.webhookService.drain({ env: ENV, now: chargeAt });
    }
    const passRow = h.passes.rows[0];
    expect(passRow).toMatchObject({
      status: 'active',
      isActive: true,
      periodStart: new Date('2026-12-21T07:05:00.000Z'),
      periodEnd: new Date('2027-01-21T07:05:00.000Z'),
    });
    expect(passRow.receipts).toHaveLength(1);
    expect(h.autopays.rows[0].charges).toHaveLength(1);
    expect(h.autopays.rows[0]).toMatchObject({ lastPaymentId: 'pay_sub_1' });

    // Same provider payment id with a different event id replays without duplication.
    await ingestVerified(
      h,
      { ...chargePayload, id: 'evt_sub_charge_1_dup' },
      new Date('2026-12-21T07:06:00.000Z'),
    );
    await h.webhookService.drain({ env: ENV, now: new Date('2026-12-21T07:06:00.000Z') });
    expect(h.passes.rows[0].receipts).toHaveLength(1);
    expect(h.autopays.rows[0].charges).toHaveLength(1);

    // Provider cancellation webhook keeps benefits to period end.
    const cancelAt = new Date('2026-12-22T07:00:00.000Z');
    const cancelAck = await ingestVerified(
      h,
      {
        event: 'subscription.cancelled',
        id: 'evt_sub_cancel',
        payload: {
          subscription: {
            entity: {
              id: subscriptionId,
              status: 'cancelled',
              notes: { autopayId, companyId: 'comp_a', customerId: 'cust_1' },
            },
          },
        },
      },
      cancelAt,
    );
    expect(cancelAck.eventKind).toBe('autopay_cancelled');
    await h.webhookService.drain({ env: ENV, now: cancelAt });
    if (h.events.rows[1]?.status !== 'processed') {
      await h.webhookService.drain({ env: ENV, now: cancelAt });
    }
    expect(h.autopays.rows[0]).toMatchObject({
      status: 'cancelled',
      cancelAtPeriodEnd: true,
      isLive: false,
    });
    const status = await h.passService.getStatus(CUSTOMER, {
      now: new Date('2027-01-01T07:00:00.000Z'),
      env: ENV,
    });
    expect(status).toMatchObject({
      active: true,
      status: 'cancelled_at_period_end',
      autoRenew: false,
    });
  });
});
