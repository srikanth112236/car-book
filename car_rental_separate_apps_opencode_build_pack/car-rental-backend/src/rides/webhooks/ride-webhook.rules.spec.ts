import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'crypto';
import {
  assertRideWebhookSignature,
  buildRideWebhookDedupeKey,
  classifyRidePaymentWebhookEvent,
  classifyRideWebhookProcessingError,
  computeRideWebhookBackoffMs,
  hashRideWebhookRawBody,
  normalizeRidePaymentWebhook,
  parseRideWebhookJson,
  resolveRideWebhookRetryPolicy,
  resolveRideWebhookToleranceSeconds,
  sanitizeRideWebhookPayload,
  verifyRideWebhookSignature,
} from './ride-webhook.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const TS = String(Math.floor(NOW.getTime() / 1000));
const SECRET = 'test-rides-webhook-secret';
const ENV = { NODE_ENV: 'test', RIDES_WEBHOOK_SECRET: SECRET };

function signRides(rawBody: string, timestamp = TS, secret = SECRET): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

function signRazorpay(rawBody: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

describe('rides payment webhook rules (Phase 4.3)', () => {
  it('verifies timestamped rides HMAC over exact raw bytes and rejects tamper/stale/missing headers', () => {
    const raw = JSON.stringify({ event: 'payment.captured', amountPaise: 7400 });
    const ok = verifyRideWebhookSignature({
      rawBody: raw,
      ridesSignature: signRides(raw),
      timestamp: TS,
      eventId: 'evt_1',
      env: ENV,
      now: NOW,
    });
    expect(ok).toMatchObject({ ok: true, scheme: 'rides_hmac', eventIdHeader: 'evt_1' });

    // Whitespace change in raw body invalidates HMAC even if JSON is equivalent.
    const reformatted = raw.replace(':', ': ');
    expect(
      verifyRideWebhookSignature({
        rawBody: reformatted,
        ridesSignature: signRides(raw),
        timestamp: TS,
        env: ENV,
        now: NOW,
      }),
    ).toMatchObject({ ok: false, reason: 'INVALID_SIGNATURE', statusCode: 400 });

    expect(
      verifyRideWebhookSignature({
        rawBody: raw,
        ridesSignature: signRides(raw, '1000'),
        timestamp: '1000',
        env: ENV,
        now: NOW,
      }),
    ).toMatchObject({ ok: false, reason: 'STALE_TIMESTAMP' });

    expect(
      verifyRideWebhookSignature({ rawBody: raw, timestamp: TS, env: ENV, now: NOW }),
    ).toMatchObject({ ok: false, reason: 'MISSING_SIGNATURE_HEADERS' });
  });

  it('verifies Razorpay X-Razorpay-Signature over raw body and fails closed without config in production', () => {
    const raw = '{"event":"payment.captured"}';
    const ok = verifyRideWebhookSignature({
      rawBody: raw,
      razorpaySignature: signRazorpay(raw),
      env: ENV,
    });
    expect(ok).toMatchObject({ ok: true, scheme: 'razorpay' });

    // Production never falls back to dev placeholder secrets.
    const missing = verifyRideWebhookSignature({
      rawBody: raw,
      razorpaySignature: signRazorpay(raw, 'rides-dev-webhook-secret'),
      env: { NODE_ENV: 'production' },
    });
    expect(missing).toMatchObject({
      ok: false,
      reason: 'WEBHOOK_SECRET_NOT_CONFIGURED',
      configError: true,
      statusCode: 503,
    });

    const placeholder = verifyRideWebhookSignature({
      rawBody: raw,
      razorpaySignature: signRazorpay(raw, 'change-me'),
      env: { NODE_ENV: 'production', RAZORPAY_WEBHOOK_SECRET: 'change-me' },
    });
    expect(placeholder).toMatchObject({ ok: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' });

    try {
      assertRideWebhookSignature({
        rawBody: raw,
        razorpaySignature: signRazorpay(raw, 'rides-dev-webhook-secret'),
        env: { NODE_ENV: 'production' },
      });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as any).getResponse()).toMatchObject({ code: 'RIDE_PROVIDER_NOT_CONFIGURED' });
    }

    try {
      assertRideWebhookSignature({ rawBody: raw, ridesSignature: 'deadbeef', timestamp: TS, env: ENV, now: NOW });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as any).getResponse()).toMatchObject({ code: 'RIDE_WEBHOOK_SIGNATURE_INVALID' });
    }
  });

  it('parses only JSON objects and clamps retry/retry-tolerance configuration', () => {
    expect(parseRideWebhookJson('{"a":1}')).toEqual({ a: 1 });
    expect(() => parseRideWebhookJson('not-json')).toThrow(BadRequestException);
    expect(() => parseRideWebhookJson('[1,2]')).toThrow(BadRequestException);

    expect(resolveRideWebhookToleranceSeconds({})).toBe(300);
    expect(resolveRideWebhookToleranceSeconds({ RIDE_WEBHOOK_TOLERANCE_SEC: '5' })).toBe(30);
    expect(resolveRideWebhookToleranceSeconds({ RIDE_WEBHOOK_TOLERANCE_SEC: '99999' })).toBe(3600);

    expect(resolveRideWebhookRetryPolicy({})).toEqual({
      maxAttempts: 5,
      retryBaseMs: 2000,
      deferMs: 2000,
      lockTimeoutMs: 60000,
    });
    const clamped = resolveRideWebhookRetryPolicy({
      RIDE_WEBHOOK_MAX_ATTEMPTS: '99',
      RIDE_WEBHOOK_RETRY_BASE_MS: '1',
      RIDE_WEBHOOK_DEFER_MS: '999999',
      RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '10',
    });
    expect(clamped).toEqual({
      maxAttempts: 10,
      retryBaseMs: 100,
      deferMs: 60000,
      lockTimeoutMs: 5000,
    });
    expect(computeRideWebhookBackoffMs(1, clamped)).toBe(100);
    expect(computeRideWebhookBackoffMs(3, clamped)).toBe(400);
    expect(computeRideWebhookBackoffMs(20, clamped)).toBe(6400);
  });

  it('classifies captured/failed/refunded event types and ignores unknown ones', () => {
    expect(classifyRidePaymentWebhookEvent('payment.captured')).toBe('captured');
    expect(classifyRidePaymentWebhookEvent('order.paid')).toBe('captured');
    expect(classifyRidePaymentWebhookEvent('qr_code.credited')).toBe('captured');
    expect(classifyRidePaymentWebhookEvent('payment.failed')).toBe('failed');
    expect(classifyRidePaymentWebhookEvent('refund.processed')).toBe('refunded');
    expect(classifyRidePaymentWebhookEvent('chargeback.created')).toBe('refunded');
    expect(classifyRidePaymentWebhookEvent('payment.authorized')).toBe('ignored');
    expect(classifyRidePaymentWebhookEvent('')).toBe('ignored');
  });

  it('normalizes Razorpay nested entities and flat dev payloads into one safe event shape', () => {
    const razorpay = normalizeRidePaymentWebhook(
      {
        id: 'evt_rp_1',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              order_id: 'order_1',
              amount: 7400,
              currency: 'INR',
              status: 'captured',
              notes: { companyId: 'comp_a', rideId: 'ride_1', mode: 'online' },
            },
          },
        },
      },
      { rawBodyHash: 'hash_1' },
    );
    expect(razorpay).toMatchObject({
      eventId: 'evt_rp_1',
      eventType: 'payment.captured',
      eventKind: 'captured',
      companyId: 'comp_a',
      rideId: 'ride_1',
      providerOrderId: 'order_1',
      providerPaymentId: 'pay_1',
      paymentId: 'pay_1',
      amountPaise: 7400,
      currency: 'INR',
      mode: 'online',
      providerPaymentStatus: 'captured',
    });

    const flat = normalizeRidePaymentWebhook(
      {
        event: 'refund.processed',
        eventId: 'evt_dev_1',
        companyId: 'comp_a',
        rideId: 'ride_1',
        orderId: 'order_1',
        paymentId: 'pay_1',
        refundId: 'rf_1',
        refundAmountPaise: 3000,
        currency: 'inr',
      },
      { rawBodyHash: 'hash_2' },
    );
    expect(flat).toMatchObject({
      eventId: 'evt_dev_1',
      eventKind: 'refunded',
      providerOrderId: 'order_1',
      refundId: 'rf_1',
      amountPaise: 3000,
      currency: 'INR',
    });

    // Deterministic fallback event id when provider sends none.
    const hash = hashRideWebhookRawBody('{"event":"payment.failed"}');
    const fallback = normalizeRidePaymentWebhook({ event: 'payment.failed' }, { rawBodyHash: hash });
    expect(fallback.eventId).toBe(`evt_${hash.slice(0, 32)}`);
    expect(fallback.eventKind).toBe('failed');
  });

  it('keeps the internal merchant payment id from notes separate from the provider payment id and normalizes QR entity amounts', () => {
    const online = normalizeRidePaymentWebhook({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_provider_1',
            order_id: 'order_provider_1',
            amount: 7400,
            currency: 'INR',
            status: 'captured',
            notes: {
              companyId: 'comp_a',
              rideId: 'ride_1',
              mode: 'online',
              paymentId: 'rpay_internal_1',
            },
          },
        },
        order: {
          entity: {
            id: 'order_provider_1',
            amount: 7400,
            currency: 'INR',
            notes: { companyId: 'comp_a', rideId: 'ride_1', mode: 'online', paymentId: 'rpay_internal_1' },
          },
        },
      },
    });
    expect(online).toMatchObject({
      providerPaymentId: 'pay_provider_1',
      paymentId: 'rpay_internal_1',
      providerOrderId: 'order_provider_1',
      amountPaise: 7400,
    });

    const qr = normalizeRidePaymentWebhook({
      event: 'qr_code.credited',
      payload: {
        qr_code: {
          entity: {
            id: 'qr_1',
            payment_amount: 7400,
            currency: 'INR',
            status: 'credited',
            notes: { companyId: 'comp_a', rideId: 'ride_1', mode: 'company_qr' },
            payments: [{ payment_id: 'pay_qr_1', amount: 7400, status: 'captured' }],
          },
        },
      },
    });
    expect(qr).toMatchObject({
      eventKind: 'captured',
      companyId: 'comp_a',
      rideId: 'ride_1',
      qrId: 'qr_1',
      providerPaymentId: 'pay_qr_1',
      paymentId: 'pay_qr_1',
      amountPaise: 7400,
      currency: 'INR',
      mode: 'company_qr',
    });
  });

  it('redacts card/bank/contact PII from stored webhook payloads without mutating the input', () => {
    const payload = {
      event: 'payment.captured',
      id: 'evt_pii',
      account_id: 'acc_1',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            amount: 7400,
            currency: 'INR',
            status: 'captured',
            email: 'rider@example.com',
            contact: '+919999999999',
            vpa: 'rider@upi',
            card: { id: 'card_1', last4: '1111', network: 'Visa' },
            bank: 'HDFC',
            notes: { companyId: 'comp_a', rideId: 'ride_1', mode: 'online' },
          },
        },
      },
    };
    const sanitized = sanitizeRideWebhookPayload(payload, 'hash_pii');
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain('rider@example.com');
    expect(serialized).not.toContain('9999999999');
    expect(serialized).not.toContain('rider@upi');
    expect(serialized).not.toContain('1111');
    expect(serialized).not.toContain('HDFC');
    expect(sanitized).toMatchObject({
      event: 'payment.captured',
      id: 'evt_pii',
      account_id: '[REDACTED]',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            amount: 7400,
            currency: 'INR',
            email: '[REDACTED]',
            contact: '[REDACTED]',
            vpa: '[REDACTED]',
            card: '[REDACTED]',
            bank: '[REDACTED]',
            notes: { companyId: 'comp_a', rideId: 'ride_1', mode: 'online' },
          },
        },
      },
    });
    // Input object is not mutated.
    expect((payload.payload.payment.entity as any).card.last4).toBe('1111');
    expect((payload.payload.payment.entity as any).email).toBe('rider@example.com');
  });

  it('builds scheme-scoped dedupe keys, classifies processor errors and bounds stored payloads', () => {
    expect(buildRideWebhookDedupeKey('Razorpay', ' evt_1 ')).toBe('razorpay:evt_1');
    expect(buildRideWebhookDedupeKey('rides_hmac', 'evt_1')).toBe('rides_hmac:evt_1');

    const permanent = Object.assign(new Error('bad amount'), {
      getResponse: () => ({ code: 'RIDE_PAYMENT_AMOUNT_MISMATCH', reasonCode: 'AMOUNT_MISMATCH' }),
      getStatus: () => 422,
    });
    expect(classifyRideWebhookProcessingError(permanent)).toMatchObject({
      permanent: true,
      defer: false,
      reasonCode: 'AMOUNT_MISMATCH',
    });

    const notFound = Object.assign(new Error('missing'), {
      getResponse: () => ({ code: 'RIDE_NOT_FOUND' }),
      getStatus: () => 404,
    });
    expect(classifyRideWebhookProcessingError(notFound)).toMatchObject({ permanent: false, defer: true });

    const notPending = Object.assign(new Error('state'), {
      getResponse: () => ({ code: 'RIDE_INVALID_TRANSITION', reasonCode: 'PAYMENT_NOT_PENDING' }),
      getStatus: () => 409,
    });
    expect(classifyRideWebhookProcessingError(notPending)).toMatchObject({ permanent: false, defer: true });

    const transient = new Error('provider down');
    expect(classifyRideWebhookProcessingError(transient)).toMatchObject({
      permanent: false,
      defer: false,
      reasonCode: 'PROCESSING_ERROR',
    });

    const big = { event: 'payment.captured', id: 'evt_big', blob: 'x'.repeat(40000) };
    const sanitized = sanitizeRideWebhookPayload(big, 'hash_big', 1024);
    expect(sanitized).toEqual({
      truncated: true,
      rawBodyHash: 'hash_big',
      event: 'payment.captured',
      id: 'evt_big',
    });
    const small = { event: 'payment.captured' };
    expect(sanitizeRideWebhookPayload(small, 'hash_small', 1024)).toBe(small);
  });
});
