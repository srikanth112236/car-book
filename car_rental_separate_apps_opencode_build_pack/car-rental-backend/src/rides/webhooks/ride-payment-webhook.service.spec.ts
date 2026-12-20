import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RidePaymentWebhookService } from './ride-payment-webhook.service';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const SECRET = 'test-rides-webhook-secret';
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_WEBHOOK_SECRET: SECRET,
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '50',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
};

function buildHarness() {
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
  });
  const payments: any = {
    confirmOnlinePayment: jest.fn(async (_input: any) => ({
      replayed: false,
      completed: true,
      paymentStatus: 'paid',
      status: 'completed',
    })),
    recordPaymentFailure: jest.fn(async (_input: any) => ({ status: 'recorded' })),
    recordPaymentRefund: jest.fn(async (_input: any) => ({ status: 'recorded' })),
  };
  const intents = { findByProviderOrderId: jest.fn(async (_orderId: string) => null as any) };
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RidePaymentWebhookService(
    events.model,
    payments as any,
    intents as any,
    audit as any,
    { env: ENV },
  );
  return { service, events, payments, intents, audit };
}

function signedEnvelope(payload: Record<string, any>, options: { now?: Date; secret?: string } = {}) {
  const now = options.now ?? NOW;
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const signature = createHmac('sha256', options.secret ?? SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return { rawBody, ridesSignature: signature, timestamp, eventId: payload.eventId, env: ENV, now };
}

function capturedPayload(overrides: Record<string, any> = {}) {
  return {
    event: 'payment.captured',
    eventId: 'evt_cap_1',
    companyId: 'comp_a',
    rideId: 'ride_1',
    providerOrderId: 'order_1',
    paymentId: 'pay_1',
    amountPaise: 7400,
    currency: 'INR',
    mode: 'online',
    ...overrides,
  };
}

describe('rides payment webhook pipeline (Phase 4.3)', () => {
  it('rejects unsigned/invalid webhooks without storing an event', async () => {
    const h = buildHarness();
    const rawBody = JSON.stringify(capturedPayload());
    await expect(
      h.service.ingest({
        rawBody,
        ridesSignature: 'deadbeef',
        timestamp: String(Math.floor(NOW.getTime() / 1000)),
        eventId: 'evt_bad',
        env: ENV,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.events.rows).toHaveLength(0);
    expect(h.payments.confirmOnlinePayment).not.toHaveBeenCalled();
  });

  it('acks 202-style fast, stores dedupe row, and processes asynchronously on the queue', async () => {
    const h = buildHarness();
    const ack = await h.service.ingest(signedEnvelope(capturedPayload()));
    expect(ack).toMatchObject({
      received: true,
      duplicate: false,
      eventId: 'evt_cap_1',
      eventKind: 'captured',
      status: 'queued',
    });
    // Ack returned before processing finished (queued/processing at ack time).
    for (let i = 0; i < 50; i += 1) {
      const row = h.events.rows[0];
      if (row && row.status === 'processed') break;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const row = h.events.rows[0];
    expect(row).toMatchObject({
      dedupeKey: 'rides_hmac:evt_cap_1',
      status: 'processed',
      companyId: 'comp_a',
      rideId: 'ride_1',
      attempts: 1,
    });
    expect(row.rawBodyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.payload).toMatchObject({ event: 'payment.captured' });
    // Raw signature is never persisted.
    expect(JSON.stringify(row)).not.toContain(ack.eventId + SECRET);
    expect(h.payments.confirmOnlinePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'ride_1',
        amountPaise: 7400,
        currency: 'INR',
        mode: 'online',
        providerOrderId: 'order_1',
        providerPaymentId: 'pay_1',
        paymentId: 'pay_1',
        actorId: 'payment_webhook',
      }),
    );
  });

  it('dedupes duplicate event ids (sequential + concurrent) without reprocessing', async () => {
    const h = buildHarness();
    const first = await h.service.ingest(signedEnvelope(capturedPayload()), { process: false });
    const second = await h.service.ingest(signedEnvelope(capturedPayload()), { process: false });
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(h.events.rows).toHaveLength(1);

    const h2 = buildHarness();
    const [a, b] = await Promise.all([
      h2.service.ingest(signedEnvelope(capturedPayload()), { process: false }),
      h2.service.ingest(signedEnvelope(capturedPayload()), { process: false }),
    ]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect(h2.events.rows).toHaveLength(1);
  });

  it('dead-letters permanent amount/order mismatch immediately and replays after DLQ fix', async () => {
    const h = buildHarness();
    h.payments.confirmOnlinePayment.mockRejectedValueOnce(
      new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
        reasonCode: 'AMOUNT_MISMATCH',
        message: 'Payment amount 1 does not match the locked ride charge 7400',
      }),
    );
    await h.service.ingest(signedEnvelope(capturedPayload({ eventId: 'evt_mismatch' })), {
      process: false,
    });
    const first = await h.service.drain({ now: NOW });
    expect(first.dead).toBe(1);
    const row = h.events.rows[0];
    expect(row.status).toBe('dead');
    expect(row.deadLetteredAt).toBeInstanceOf(Date);
    expect(row.lastError).toContain('AMOUNT_MISMATCH');

    // Drain does not pick up dead rows.
    await h.service.drain({ now: new Date(NOW.getTime() + 60000) });
    expect(h.payments.confirmOnlinePayment).toHaveBeenCalledTimes(1);

    const replayed = await h.service.replay({
      eventId: 'evt_mismatch',
      actorId: 'ops_1',
      now: new Date(NOW.getTime() + 60000),
      process: false,
    });
    expect(replayed.event).toMatchObject({ status: 'queued', attempts: 0, replayCount: 1 });
    expect(replayed.duplicateReplay).toBe(false);

    const second = await h.service.drain({ now: new Date(NOW.getTime() + 60000) });
    expect(second.processed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'processed', replayCount: 1 });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.webhook.replayed', actorId: 'ops_1' }),
    );
  });

  it('defers out-of-order capture until the ride exists, then processes on a later drain', async () => {
    const h = buildHarness();
    h.payments.confirmOnlinePayment.mockRejectedValueOnce(
      new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found' }),
    );
    await h.service.ingest(signedEnvelope(capturedPayload({ eventId: 'evt_ooo' })), { process: false });
    const first = await h.service.drain({ now: NOW });
    expect(first.deferred).toBe(1);
    const row = h.events.rows[0];
    expect(row.status).toBe('deferred');
    expect(row.lastError).toContain('RIDE_NOT_FOUND');
    expect(row.nextAttemptAt.getTime()).toBe(NOW.getTime() + 100);

    // Before the defer window elapses nothing is claimed.
    const early = await h.service.drain({ now: new Date(NOW.getTime() + 10) });
    expect(early.processed + early.deferred + early.failed + early.dead).toBe(0);
    expect(h.payments.confirmOnlinePayment).toHaveBeenCalledTimes(1);

    const later = await h.service.drain({ now: new Date(NOW.getTime() + 200) });
    expect(later.processed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'processed', attempts: 2 });
  });

  it('retries transient failures with backoff and dead-letters after maxAttempts', async () => {
    const h = buildHarness();
    h.payments.confirmOnlinePayment.mockRejectedValue(new Error('socket hang up'));
    await h.service.ingest(signedEnvelope(capturedPayload({ eventId: 'evt_retry' })), { process: false });

    const first = await h.service.drain({ now: NOW });
    expect(first.failed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'failed', attempts: 1 });
    expect(h.events.rows[0].nextAttemptAt.getTime()).toBe(NOW.getTime() + 100);

    const second = await h.service.drain({ now: new Date(NOW.getTime() + 100) });
    expect(second.failed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'failed', attempts: 2 });

    const third = await h.service.drain({ now: new Date(NOW.getTime() + 1000) });
    expect(third.dead).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'dead', attempts: 3 });
    expect(h.events.rows[0].deadLetteredAt).toBeInstanceOf(Date);
  });

  it('records failure webhooks idempotently and ignores stale failures after capture', async () => {
    const h = buildHarness();
    await h.service.ingest(
      signedEnvelope({
        event: 'payment.failed',
        eventId: 'evt_fail_1',
        companyId: 'comp_a',
        rideId: 'ride_1',
        providerOrderId: 'order_1',
        amountPaise: 7400,
        failureReason: 'insufficient_funds',
      }),
      { process: false },
    );
    const first = await h.service.drain({ now: NOW });
    expect(first.processed).toBe(1);
    expect(h.payments.recordPaymentFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'ride_1',
        providerOrderId: 'order_1',
        amountPaise: 7400,
        reason: 'insufficient_funds',
      }),
    );

    h.payments.recordPaymentFailure.mockResolvedValueOnce({
      status: 'ignored',
      reason: 'PAYMENT_ALREADY_PAID',
    });
    await h.service.ingest(
      signedEnvelope({
        event: 'payment.failed',
        eventId: 'evt_fail_2',
        companyId: 'comp_a',
        rideId: 'ride_1',
        providerOrderId: 'order_1',
      }),
      { process: false },
    );
    const second = await h.service.drain({ now: NOW });
    expect(second.ignored).toBe(1);
    expect(h.events.rows[1]).toMatchObject({
      status: 'ignored',
      lastError: 'PAYMENT_ALREADY_PAID',
    });
  });

  it('defers refund-before-capture and processes it once the payment is captured', async () => {
    const h = buildHarness();
    h.payments.recordPaymentRefund.mockResolvedValueOnce({
      status: 'deferred',
      reason: 'PAYMENT_NOT_CAPTURED',
    });
    await h.service.ingest(
      signedEnvelope({
        event: 'refund.processed',
        eventId: 'evt_refund_1',
        companyId: 'comp_a',
        rideId: 'ride_1',
        refundId: 'rf_1',
        refundAmountPaise: 3000,
      }),
      { process: false },
    );
    const first = await h.service.drain({ now: NOW });
    expect(first.deferred).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'deferred' });
    expect(h.payments.recordPaymentRefund).toHaveBeenCalledWith(
      expect.objectContaining({ refundId: 'rf_1', amountPaise: 3000 }),
    );

    const second = await h.service.drain({ now: new Date(NOW.getTime() + 100) });
    expect(second.processed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'processed' });
  });

  it('resolves company/ride/mode from the stored payment intent when notes are absent', async () => {
    const h = buildHarness();
    h.intents.findByProviderOrderId.mockResolvedValue({
      intentId: 'rpi_1',
      companyId: 'comp_a',
      rideId: 'ride_9',
      mode: 'company_qr',
    });
    await h.service.ingest(
      signedEnvelope({
        event: 'qr_code.credited',
        eventId: 'evt_qr_1',
        providerOrderId: 'order_9',
        amountPaise: 7400,
        currency: 'INR',
      }),
      { process: false },
    );
    const result = await h.service.drain({ now: NOW });
    expect(result.processed).toBe(1);
    expect(h.payments.confirmOnlinePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'ride_9',
        mode: 'company_qr',
        providerOrderId: 'order_9',
      }),
    );
    expect(h.events.rows[0]).toMatchObject({ companyId: 'comp_a', rideId: 'ride_9' });
  });

  it('ignores unknown event types and dead-letters events with no target reference', async () => {
    const h = buildHarness();
    await h.service.ingest(
      signedEnvelope({ event: 'payment.authorized', eventId: 'evt_unknown', companyId: 'comp_a', rideId: 'ride_1' }),
      { process: false },
    );
    await h.service.ingest(
      signedEnvelope({ event: 'payment.captured', eventId: 'evt_orphan', amountPaise: 7400 }),
      { process: false },
    );
    const result = await h.service.drain({ now: NOW });
    expect(result.ignored).toBe(1);
    expect(result.dead).toBe(1);
    const byId = Object.fromEntries(h.events.rows.map((row) => [row.eventId, row]));
    expect(byId.evt_unknown).toMatchObject({ status: 'ignored', lastError: 'EVENT_TYPE_IGNORED' });
    expect(byId.evt_orphan).toMatchObject({ status: 'dead', lastError: 'WEBHOOK_TARGET_UNRESOLVED' });
    expect(h.payments.confirmOnlinePayment).not.toHaveBeenCalled();
  });
});
