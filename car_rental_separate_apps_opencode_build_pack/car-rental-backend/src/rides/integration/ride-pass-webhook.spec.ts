import { createHmac } from 'crypto';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { RidePassService } from '../pass/ride-pass.service';
import { RidePaymentWebhookService } from '../webhooks/ride-payment-webhook.service';
import { createInMemoryModel } from '../rides/ride-test.models';

/**
 * Local Rides Phase 6.1 pass + payment webhook integration: real pass service,
 * real entitlement service, real webhook pipeline (signed raw body + durable
 * dedupe queue) and in-memory models. Proves pass purchase activates once on a
 * verified capture, duplicate/replayed webhooks are idempotent, and refund
 * webhooks revoke the pass + refund the receipt.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const WEBHOOK_SECRET = 'test_rides_pass_webhook_secret';

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_PASS_ENABLED: 'true',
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
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const gateway = new RidesPaymentProviderService();
  const entitlements = new RidePassEntitlementService(passes.model, usages.model, audit as any);
  const passService = new RidePassService(passes.model, entitlements, gateway, audit as any);
  const webhookService = new RidePaymentWebhookService(
    events.model,
    undefined,
    undefined,
    audit as any,
    { env: ENV },
    undefined,
    passService,
  );
  return { passes, usages, events, audit, entitlements, passService, webhookService };
}

function signRides(rawBody: string, timestamp: string): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
}

describe('rides pass purchase/renew/refund webhook sandbox integration (Phase 6.1)', () => {
  it('activates a pass once from a verified capture webhook, dedupes replays and revokes on refund webhook', async () => {
    const h = setup();
    const subscribed = await h.passService.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: ENV });
    const pending = subscribed.pendingPayment!;
    expect(pending).toMatchObject({ status: 'pending', amountPaise: 9900 });
    const passId = pending.passId;
    const orderId = pending.providerOrderId;

    // Tampered/unsigned webhook never activates the pass.
    const tampered = await h.webhookService
      .ingest(
        {
          rawBody: JSON.stringify({
            event: 'payment.captured',
            id: 'evt_pass_tampered',
            companyId: 'comp_a',
            passId,
            customerId: 'cust_1',
            planId: 'wheelhouse_pass_monthly',
            providerOrderId: orderId,
            providerPaymentId: 'pay_tampered',
            amountPaise: 9900,
            currency: 'INR',
          }),
          ridesSignature: 'deadbeef',
          timestamp: String(Math.floor(NOW.getTime() / 1000)),
          env: ENV,
          now: NOW,
        },
        { process: false },
      )
      .catch((error) => error);
    expect(tampered).toBeInstanceOf(Error);
    expect(h.passes.rows[0]).toMatchObject({ status: 'pending_payment', isActive: false });
    expect(h.events.rows).toHaveLength(0);

    // Verified capture webhook (dev internal HMAC scheme over timestamp.rawBody).
    const timestamp = String(Math.floor(NOW.getTime() / 1000));
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_pass_1',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: orderId,
      providerPaymentId: 'pay_pass_webhook_1',
      amountPaise: 9900,
      currency: 'INR',
    });
    const ack = await h.webhookService.ingest(
      {
        rawBody,
        ridesSignature: signRides(rawBody, timestamp),
        timestamp,
        env: ENV,
        now: NOW,
      },
      { process: false },
    );
    expect(ack).toMatchObject({
      received: true,
      duplicate: false,
      eventId: 'evt_pass_1',
      eventKind: 'captured',
      status: 'queued',
    });
    expect(h.events.rows[0]).toMatchObject({
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      companyId: 'comp_a',
      providerOrderId: orderId,
      status: 'queued',
    });
    const drained = await h.webhookService.drain({ env: ENV, now: NOW });
    expect(drained).toMatchObject({ processed: 1, ignored: 0, dead: 0 });
    expect(h.events.rows[0]).toMatchObject({
      status: 'processed',
      result: expect.objectContaining({
        passId,
        replayed: false,
        active: true,
        status: 'active',
        renewal: false,
      }),
    });
    expect(h.passes.rows).toHaveLength(1);
    expect(h.passes.rows[0]).toMatchObject({
      passId,
      status: 'active',
      isActive: true,
      autoRenew: true,
      providerPaymentId: 'pay_pass_webhook_1',
      receipts: [
        expect.objectContaining({
          status: 'paid',
          amountPaise: 9900,
          paymentReference: 'pay_pass_webhook_1',
          provider: 'rides-dev-gateway',
          live: false,
          devMode: true,
          tipPaise: 0,
        }),
      ],
    });

    // Duplicate delivery of the same event id: duplicate ack, no reprocessing.
    const duplicateAck = await h.webhookService.ingest(
      {
        rawBody,
        ridesSignature: signRides(rawBody, timestamp),
        timestamp,
        env: ENV,
        now: NOW,
      },
      { process: false },
    );
    expect(duplicateAck).toMatchObject({ received: true, duplicate: true, eventId: 'evt_pass_1' });
    expect(await h.webhookService.drain({ env: ENV, now: NOW })).toMatchObject({ processed: 0 });
    expect(h.events.rows).toHaveLength(1);
    expect(h.passes.rows[0].receipts).toHaveLength(1);

    // Different event id replaying the same paid order: processed as replay, no second receipt.
    const replayBody = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_pass_1_replay',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: orderId,
      providerPaymentId: 'pay_pass_webhook_1',
      amountPaise: 9900,
      currency: 'INR',
    });
    const replayAt = new Date(NOW.getTime() + 1000);
    const replayTs = String(Math.floor(replayAt.getTime() / 1000));
    await h.webhookService.ingest(
      {
        rawBody: replayBody,
        ridesSignature: signRides(replayBody, replayTs),
        timestamp: replayTs,
        env: ENV,
        now: replayAt,
      },
      { process: false },
    );
    const replayDrain = await h.webhookService.drain({ env: ENV, now: replayAt });
    expect(replayDrain).toMatchObject({ processed: 1, dead: 0 });
    const replayRow = h.events.rows.find((row: any) => row.eventId === 'evt_pass_1_replay');
    expect(replayRow).toMatchObject({
      status: 'processed',
      result: expect.objectContaining({ passId, replayed: true, active: true }),
    });
    expect(h.passes.rows[0].receipts).toHaveLength(1);

    // Pass entitlement/usage works after webhook activation.
    const usage = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_webhook_1',
      now: NOW,
      env: ENV,
    });
    expect(usage).toMatchObject({ allowed: true, applied: true });
    expect(await h.passService.getStatus(CUSTOMER, { now: NOW, env: ENV })).toMatchObject({
      active: true,
      status: 'active',
      feeWaivedRidesUsed: 1,
      latestReceipt: { status: 'paid', amountPaise: 9900 },
    });

    // Verified refund webhook revokes the pass and marks the latest receipt refunded.
    const refundAt = new Date(NOW.getTime() + 5000);
    const refundTs = String(Math.floor(refundAt.getTime() / 1000));
    const refundBody = JSON.stringify({
      event: 'refund.processed',
      id: 'evt_pass_refund_1',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: orderId,
      refundId: 'rfnd_webhook_1',
      amountPaise: 9900,
      currency: 'INR',
      providerPaymentStatus: 'processed',
    });
    await h.webhookService.ingest(
      {
        rawBody: refundBody,
        ridesSignature: signRides(refundBody, refundTs),
        timestamp: refundTs,
        env: ENV,
        now: refundAt,
      },
      { process: false },
    );
    const refundDrain = await h.webhookService.drain({ env: ENV, now: refundAt });
    expect(refundDrain).toMatchObject({ processed: 1, ignored: 0, dead: 0 });
    expect(h.passes.rows[0]).toMatchObject({
      status: 'refunded',
      isActive: false,
      autoRenew: false,
      refundId: 'rfnd_webhook_1',
      refundedPaise: 9900,
      receipts: [expect.objectContaining({ status: 'refunded' })],
    });
    expect(await h.passService.getStatus(CUSTOMER, { now: refundAt, env: ENV })).toMatchObject({
      active: false,
      status: 'none',
      latestReceipt: { status: 'refunded' },
    });
  });

  it('renews an active pass through a second verified capture webhook without creating a second pass row', async () => {
    const h = setup();
    await h.passService.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: ENV });
    const passId = h.passes.rows[0].passId;
    await h.passService.confirmPassPayment({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_initial',
      amountPaise: 9900,
      now: NOW,
      env: ENV,
    });
    const renewal = await h.passService.subscribe(
      CUSTOMER,
      { autoRenew: true },
      { now: new Date(NOW.getTime() + 3600_000), env: ENV },
    );
    const renewalOrder = renewal.pendingPayment!;
    expect(renewalOrder).toMatchObject({ renewal: true, amountPaise: 9900, passId });
    const capturedAt = new Date(NOW.getTime() + 7200_000);
    const timestamp = String(Math.floor(capturedAt.getTime() / 1000));
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_pass_renew_1',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: renewalOrder.providerOrderId,
      providerPaymentId: 'pay_renew_webhook_1',
      amountPaise: 9900,
      currency: 'INR',
    });
    await h.webhookService.ingest(
      {
        rawBody,
        ridesSignature: signRides(rawBody, timestamp),
        timestamp,
        env: ENV,
        now: capturedAt,
      },
      { process: false },
    );
    expect(await h.webhookService.drain({ env: ENV, now: capturedAt })).toMatchObject({
      processed: 1,
      dead: 0,
    });
    expect(h.passes.rows).toHaveLength(1);
    expect(h.passes.rows[0]).toMatchObject({
      status: 'active',
      isActive: true,
      autoRenew: true,
      periodStart: new Date('2026-12-21T07:00:00.000Z'),
    });
    expect(h.passes.rows[0].receipts).toHaveLength(2);
    expect(h.passes.rows[0].receipts[1]).toMatchObject({
      status: 'paid',
      amountPaise: 9900,
      paymentReference: 'pay_renew_webhook_1',
      periodStart: renewalOrder.periodStart,
      periodEnd: renewalOrder.periodEnd,
    });
    const status = await h.passService.getStatus(CUSTOMER, { now: capturedAt, env: ENV });
    expect(status).toMatchObject({
      active: true,
      status: 'active',
      periodEnd: renewalOrder.periodEnd,
    });
    expect(status.pendingPayment).toBeUndefined();
  });

  it('revokes an active pass and blocks entitlements on a verified chargeback payment webhook (replay-safe)', async () => {
    const h = setup();
    const subscribed = await h.passService.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: ENV });
    const pending = subscribed.pendingPayment!;
    const passId = pending.passId;
    const orderId = pending.providerOrderId;
    const timestamp = String(Math.floor(NOW.getTime() / 1000));
    const captureBody = JSON.stringify({
      event: 'payment.captured',
      id: 'evt_pass_cb_capture',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: orderId,
      providerPaymentId: 'pay_pass_cb_1',
      amountPaise: 9900,
      currency: 'INR',
    });
    await h.webhookService.ingest(
      {
        rawBody: captureBody,
        ridesSignature: signRides(captureBody, timestamp),
        timestamp,
        env: ENV,
        now: NOW,
      },
      { process: false },
    );
    expect(await h.webhookService.drain({ env: ENV, now: NOW })).toMatchObject({
      processed: 1,
      dead: 0,
    });
    expect(h.passes.rows[0]).toMatchObject({ status: 'active', isActive: true });

    const chargebackAt = new Date(NOW.getTime() + 5000);
    const chargebackTs = String(Math.floor(chargebackAt.getTime() / 1000));
    const chargebackBody = JSON.stringify({
      event: 'chargeback.created',
      id: 'evt_pass_chargeback_1',
      companyId: 'comp_a',
      passId,
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
      providerOrderId: orderId,
      providerPaymentId: 'pay_pass_cb_1',
      refundId: 'rfnd_chargeback_1',
      amountPaise: 9900,
      currency: 'INR',
      payload: { payment: { entity: { status: 'chargeback_accepted' } } },
    });
    await h.webhookService.ingest(
      {
        rawBody: chargebackBody,
        ridesSignature: signRides(chargebackBody, chargebackTs),
        timestamp: chargebackTs,
        env: ENV,
        now: chargebackAt,
      },
      { process: false },
    );
    expect(await h.webhookService.drain({ env: ENV, now: chargebackAt })).toMatchObject({
      processed: 1,
      ignored: 0,
      dead: 0,
    });
    expect(h.passes.rows[0]).toMatchObject({
      status: 'refunded',
      isActive: false,
      autoRenew: false,
      refundId: 'rfnd_chargeback_1',
      refundStatus: 'chargeback_accepted',
      refundedPaise: 9900,
      receipts: [expect.objectContaining({ status: 'refunded' })],
    });
    // Chargeback revokes entitlement immediately.
    const blocked = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_after_chargeback',
      now: chargebackAt,
      env: ENV,
    });
    expect(blocked).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });

    // Duplicate delivery of the same chargeback event id is deduped with no mutation.
    const duplicate = await h.webhookService.ingest(
      {
        rawBody: chargebackBody,
        ridesSignature: signRides(chargebackBody, chargebackTs),
        timestamp: chargebackTs,
        env: ENV,
        now: chargebackAt,
      },
      { process: false },
    );
    expect(duplicate).toMatchObject({ received: true, duplicate: true, eventId: 'evt_pass_chargeback_1' });
    expect(await h.webhookService.drain({ env: ENV, now: chargebackAt })).toMatchObject({ processed: 0 });
    expect(h.passes.rows[0].receipts).toHaveLength(1);
  });
});
