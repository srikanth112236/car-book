import { UnprocessableEntityException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RidePaymentWebhookService } from './ride-payment-webhook.service';
import {
  classifyRidePaymentWebhookEvent,
  normalizeRidePaymentWebhook,
} from './ride-webhook.rules';

const NOW = new Date('2026-12-21T08:00:00.000Z');
const SECRET = 'test-rides-webhook-secret';
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_WEBHOOK_SECRET: SECRET,
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '50',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
};

function signedEnvelope(payload: Record<string, any>) {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(NOW.getTime() / 1000));
  const signature = createHmac('sha256', SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
  return { rawBody, ridesSignature: signature, timestamp, eventId: payload.eventId, env: ENV, now: NOW };
}

function settlementPayload(overrides: Record<string, any> = {}) {
  return {
    event: 'transfer.processed',
    eventId: 'evt_tr_transfer_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    transferId: 'stf_123',
    providerReference: 'trf_provider_1',
    amountPaise: 6500,
    currency: 'INR',
    transferStatus: 'processed',
    ...overrides,
  };
}

function buildHarness() {
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const settlement: any = {
    applyTransferWebhook: jest.fn(async (input: any) => ({
      status: 'processed',
      companyId: input.companyId ?? 'comp_a',
      rideId: input.rideId ?? 'rd_1',
      result: { transferStatus: 'paid' },
      transfer: { status: 'paid' },
    })),
  };
  const service = new RidePaymentWebhookService(
    events.model,
    undefined as any,
    undefined as any,
    audit as any,
    { env: ENV },
    settlement as any,
  );
  return { events, audit, settlement, service };
}

describe('rides settlement webhook rules + pipeline (Phase 5.3)', () => {
  it('classifies transfer/settlement events before payment substring rules', () => {
    expect(classifyRidePaymentWebhookEvent('transfer.created')).toBe('transfer_created');
    expect(classifyRidePaymentWebhookEvent('transfer.processing')).toBe('transfer_processing');
    expect(classifyRidePaymentWebhookEvent('transfer.processed')).toBe('transfer_processed');
    expect(classifyRidePaymentWebhookEvent('transfer.settled')).toBe('transfer_processed');
    expect(classifyRidePaymentWebhookEvent('settlement.processed')).toBe('transfer_processed');
    expect(classifyRidePaymentWebhookEvent('transfer.failed')).toBe('transfer_failed');
    expect(classifyRidePaymentWebhookEvent('transfer.rejected')).toBe('transfer_failed');
    expect(classifyRidePaymentWebhookEvent('transfer.reversed')).toBe('transfer_reversed');
    expect(classifyRidePaymentWebhookEvent('settlement.reversed')).toBe('transfer_reversed');
    expect(classifyRidePaymentWebhookEvent('transfer.cancelled')).toBe('transfer_cancelled');
    // Existing payment event classification is unchanged.
    expect(classifyRidePaymentWebhookEvent('payment.captured')).toBe('captured');
    expect(classifyRidePaymentWebhookEvent('payment.failed')).toBe('failed');
    expect(classifyRidePaymentWebhookEvent('refund.processed')).toBe('refunded');
    expect(classifyRidePaymentWebhookEvent('payment.refunded')).toBe('refunded');
    expect(classifyRidePaymentWebhookEvent('qr_code.credited')).toBe('captured');
    expect(classifyRidePaymentWebhookEvent('payment.authorized')).toBe('ignored');
  });

  it('normalizes Razorpay Route transfer entity and flat settlement payloads', () => {
    const razorpay = normalizeRidePaymentWebhook(
      {
        id: 'evt_rp_transfer_1',
        event: 'transfer.processed',
        payload: {
          transfer: {
            entity: {
              id: 'trf_provider_1',
              status: 'processed',
              amount: 6500,
              currency: 'INR',
              notes: {
                companyId: 'comp_a',
                rideId: 'rd_1',
                transferId: 'stf_123',
                paymentId: 'pay_1',
                mode: 'online',
              },
            },
          },
        },
      },
      { rawBodyHash: 'hash_t1' },
    );
    expect(razorpay).toMatchObject({
      eventId: 'evt_rp_transfer_1',
      eventType: 'transfer.processed',
      eventKind: 'transfer_processed',
      companyId: 'comp_a',
      rideId: 'rd_1',
      transferId: 'stf_123',
      providerReference: 'trf_provider_1',
      amountPaise: 6500,
      currency: 'INR',
      mode: 'online',
      providerPaymentStatus: 'processed',
    });

    const failed = normalizeRidePaymentWebhook({
      event: 'transfer.failed',
      eventId: 'evt_tr_failed_1',
      companyId: 'comp_a',
      rideId: 'rd_1',
      transferId: 'stf_123',
      providerReference: 'trf_provider_1',
      failureReason: 'beneficiary_bank_failed',
      refundId: 'not_used',
      refundAmountPaise: 1,
    });
    expect(failed).toMatchObject({
      eventKind: 'transfer_failed',
      transferId: 'stf_123',
      providerReference: 'trf_provider_1',
      failureReason: 'beneficiary_bank_failed',
    });

    const reversed = normalizeRidePaymentWebhook({
      event: 'transfer.reversed',
      eventId: 'evt_tr_rev_1',
      transferId: 'stf_123',
      providerReference: 'trf_provider_1',
      amountPaise: 6500,
    });
    expect(reversed).toMatchObject({ eventKind: 'transfer_reversed', amountPaise: 6500 });
  });

  it('stores, dedupes and processes settlement webhooks idempotently through the durable queue', async () => {
    const h = buildHarness();
    const first = await h.service.ingest(signedEnvelope(settlementPayload()), { process: false });
    expect(first).toMatchObject({
      received: true,
      duplicate: false,
      eventId: 'evt_tr_transfer_1',
      eventKind: 'transfer_processed',
      status: 'queued',
    });
    const row = h.events.rows[0];
    expect(row).toMatchObject({
      dedupeKey: 'rides_hmac:evt_tr_transfer_1',
      eventType: 'transfer.processed',
      eventKind: 'transfer_processed',
      transferId: 'stf_123',
      providerReference: 'trf_provider_1',
      amountPaise: 6500,
      companyId: 'comp_a',
      rideId: 'rd_1',
    });

    const duplicate = await h.service.ingest(signedEnvelope(settlementPayload()), { process: false });
    expect(duplicate.duplicate).toBe(true);
    expect(h.events.rows).toHaveLength(1);
    expect(h.settlement.applyTransferWebhook).not.toHaveBeenCalled();

    const drained = await h.service.drain({ now: NOW, env: ENV });
    expect(drained.processed).toBe(1);
    expect(h.events.rows[0]).toMatchObject({
      status: 'processed',
      attempts: 1,
      result: { transferStatus: 'paid', replayed: false },
    });
    expect(h.settlement.applyTransferWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        transferId: 'stf_123',
        providerReference: 'trf_provider_1',
        eventId: 'evt_tr_transfer_1',
        eventType: 'transfer.processed',
        eventKind: 'transfer_processed',
        providerStatus: 'processed',
        amountPaise: 6500,
        actorId: 'settlement_webhook',
      }),
    );
  });

  it('maps settlement deferred/ignored/replayed outcomes and dead-letters permanent errors', async () => {
    const h = buildHarness();
    h.settlement.applyTransferWebhook.mockResolvedValueOnce({
      status: 'deferred',
      reason: 'TRANSFER_NOT_FOUND',
    });
    await h.service.ingest(
      signedEnvelope(settlementPayload({ eventId: 'evt_defer', event: 'transfer.created', transferStatus: 'created' })),
      { process: false },
    );
    const deferred = await h.service.drain({ now: NOW, env: ENV });
    expect(deferred.deferred).toBe(1);
    expect(h.events.rows[0]).toMatchObject({ status: 'deferred', lastError: 'TRANSFER_NOT_FOUND' });

    const h2 = buildHarness();
    h2.settlement.applyTransferWebhook.mockResolvedValueOnce({
      status: 'ignored',
      reason: 'STALE_TRANSFER_FAILURE_IGNORED',
      companyId: 'comp_a',
      rideId: 'rd_1',
    });
    await h2.service.ingest(signedEnvelope(settlementPayload({ eventId: 'evt_ign' })), { process: false });
    const ignored = await h2.service.drain({ now: NOW, env: ENV });
    expect(ignored.ignored).toBe(1);
    expect(h2.events.rows[0]).toMatchObject({ status: 'ignored', lastError: 'STALE_TRANSFER_FAILURE_IGNORED' });

    const h3 = buildHarness();
    h3.settlement.applyTransferWebhook.mockResolvedValueOnce({
      status: 'replayed',
      reason: 'EVENT_ALREADY_APPLIED',
      companyId: 'comp_a',
      rideId: 'rd_1',
      result: { transferStatus: 'paid' },
    });
    await h3.service.ingest(signedEnvelope(settlementPayload({ eventId: 'evt_replay' })), { process: false });
    const replay = await h3.service.drain({ now: NOW, env: ENV });
    expect(replay.processed).toBe(1);
    expect(h3.events.rows[0]).toMatchObject({
      status: 'processed',
      result: { replayed: true, transferStatus: 'paid' },
    });

    const h4 = buildHarness();
    h4.settlement.applyTransferWebhook.mockRejectedValueOnce(
      new UnprocessableEntityException({
        code: 'RIDE_SETTLEMENT_TRANSFER_INVALID',
        reasonCode: 'TRANSFER_AMOUNT_MISMATCH',
        message: 'amount mismatch',
      }),
    );
    await h4.service.ingest(signedEnvelope(settlementPayload({ eventId: 'evt_dead', amountPaise: 1 })), {
      process: false,
    });
    const dead = await h4.service.drain({ now: NOW, env: ENV });
    expect(dead.dead).toBe(1);
    expect(h4.events.rows[0]).toMatchObject({
      status: 'dead',
      attempts: 1,
    });
    expect(h4.events.rows[0].lastError).toContain('TRANSFER_AMOUNT_MISMATCH');

    // DLQ replay resets and reprocesses.
    h4.settlement.applyTransferWebhook.mockResolvedValueOnce({
      status: 'processed',
      companyId: 'comp_a',
      rideId: 'rd_1',
      result: { transferStatus: 'paid' },
      transfer: { status: 'paid' },
    });
    const replayed = await h4.service.replay({
      eventId: 'evt_dead',
      actorId: 'ops_1',
      now: new Date(NOW.getTime() + 60_000),
      process: false,
      env: ENV,
    });
    expect(replayed.event).toMatchObject({ status: 'queued', attempts: 0, replayCount: 1 });
    const again = await h4.service.drain({ now: new Date(NOW.getTime() + 60_000), env: ENV });
    expect(again.processed).toBe(1);
  });
});
