import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { DevPaymentProvider, DELIVERY_DEV_REFUND_DISCLOSURE } from '../providers/dev-payment.provider';
import {
  RazorpayPaymentProvider,
  validateRazorpayDeliveryConfig,
  DELIVERY_LIVE_REFUND_DISCLOSURE,
  DELIVERY_TEST_REFUND_DISCLOSURE,
} from '../providers/razorpay-payment.provider';
import { UnavailablePaymentProvider } from '../providers/unavailable.providers';
import { PaymentProvider } from '../providers/provider.interfaces';
import { DeliveryPaymentService } from './delivery-payment.service';
import {
  classifyDeliveryWebhookEvent,
  normalizeDeliveryPaymentWebhook,
} from './delivery-payment-webhook.rules';
import {
  buildDeliveryPaymentsReadiness,
  reconcileGstInvoices,
} from './delivery-payments-readiness.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ENV_LIVE = {
  NODE_ENV: 'production',
  RAZORPAY_KEY_ID: 'rzp_live_key_123',
  RAZORPAY_KEY_SECRET: 'live-secret-123',
  RAZORPAY_WEBHOOK_SECRET: 'live-whsec-123',
  RAZORPAY_API_BASE: 'https://api.razorpay.test/v1/',
} as NodeJS.ProcessEnv;
const ENV_TEST = {
  NODE_ENV: 'test',
  RAZORPAY_KEY_ID: 'rzp_test_key_123',
  RAZORPAY_KEY_SECRET: 'test-secret-123',
  RAZORPAY_WEBHOOK_SECRET: 'test-whsec-123',
  RAZORPAY_API_BASE: 'https://api.razorpay.test/v1',
} as NodeJS.ProcessEnv;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function getPath(doc: any, key: string): any {
  if (doc && Object.prototype.hasOwnProperty.call(doc, key)) return doc[key];
  return key.split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function matchValue(actual: any, expected: any): boolean {
  if (expected instanceof Date) {
    return actual instanceof Date && actual.getTime() === expected.getTime();
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if ('$in' in expected) return expected.$in.map(String).includes(String(actual));
    return true;
  }
  return actual === expected;
}

function matches(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter || {})) {
    if (!matchValue(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set || {})) {
    if (!key.includes('.')) {
      doc[key] = clone(value);
      continue;
    }
    const parts = key.split('.');
    let cursor = doc;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!cursor[parts[i]] || typeof cursor[parts[i]] !== 'object') cursor[parts[i]] = {};
      cursor = cursor[parts[i]];
    }
    cursor[parts[parts.length - 1]] = clone(value);
  }
}

class FakeModel {
  docs: any[] = [];
  updateOneCalls: Array<{ filter: any; update: any }> = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.docs = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  async create(input: any) {
    const doc = { _id: `doc_${++this.seq}`, ...clone(input) };
    this.docs.push(doc);
    return clone(doc);
  }

  findOne(filter: Record<string, any>) {
    const row = this.docs.find((doc) => matches(doc, filter));
    return { lean: async () => (row ? clone(row) : null) };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.docs.find((doc) => matches(doc, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    this.updateOneCalls.push({ filter, update });
    let matchedCount = 0;
    for (const row of this.docs) {
      if (!matches(row, filter)) continue;
      matchedCount += 1;
      applyUpdate(row, update);
    }
    return { matchedCount, modifiedCount: matchedCount };
  }
}

function makeLiveProvider(overrides: Partial<PaymentProvider> = {}): PaymentProvider {
  return {
    name: 'razorpay',
    live: true,
    devMode: false,
    createOrder: jest.fn(async (input) => ({
      orderId: `order_live_${input.amountPaise}`,
      amountPaise: input.amountPaise,
      currency: 'INR',
      provider: 'razorpay',
      devMode: false,
    })),
    verifyWebhook: jest.fn(async () => ({ valid: true, eventId: 'evt_1', type: 'payment.captured' })),
    createRefund: jest.fn(async (input) => ({
      refundId: `rfnd_live_${input.amountPaise}`,
      paymentReference: input.paymentReference,
      amountPaise: input.amountPaise,
      currency: 'INR',
      provider: 'razorpay',
      status: 'processed' as const,
      live: true,
      devMode: false,
      disclosure: DELIVERY_LIVE_REFUND_DISCLOSURE,
    })),
    ...overrides,
  };
}

function makePaymentHarness(provider: PaymentProvider = makeLiveProvider()) {
  const intents = new FakeModel();
  const ledger = new FakeModel();
  const jobs = new FakeModel([{ companyId: 'comp_a', jobId: 'job_1', payment: { status: 'pending' } }]);
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryPaymentService(
    intents as any,
    ledger as any,
    provider,
    jobs as any,
    audit as any,
  );
  return { intents, ledger, jobs, audit, service, provider };
}

async function seedBookingIntent(
  h: ReturnType<typeof makePaymentHarness>,
  input: { companyId?: string; quoteId?: string; jobId?: string; amount?: number } = {},
) {
  const intent = await h.service.createBookingPaymentIntent({
    companyId: input.companyId ?? 'comp_a',
    quoteId: input.quoteId ?? 'dq_1',
    jobId: input.jobId ?? 'job_1',
    jobNumber: 'DEL-20261220-ABC123',
    amount: input.amount ?? 139.24,
    currency: 'INR',
    idempotencyKey: 'delivery-booking:comp_a:dq_1',
  });
  await h.service.createLedgerStub(intent as any, { now: NOW });
  return intent;
}

describe('delivery payments live adapter + webhook settlement (Chunk 8.1)', () => {
  describe('Razorpay delivery adapter', () => {
    it('validates credentials, requires live key in production and permits test keys only outside production', () => {
      expect(validateRazorpayDeliveryConfig(ENV_LIVE)).toEqual({ ok: true, mode: 'live', missingEnv: [] });
      expect(validateRazorpayDeliveryConfig(ENV_TEST)).toEqual({ ok: true, mode: 'test', missingEnv: [] });
      expect(
        validateRazorpayDeliveryConfig({ ...ENV_TEST, NODE_ENV: 'production' }),
      ).toMatchObject({ ok: false, reason: 'RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION' });
      expect(validateRazorpayDeliveryConfig({ NODE_ENV: 'production' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
      });
      expect(
        validateRazorpayDeliveryConfig({ ...ENV_LIVE, RAZORPAY_WEBHOOK_SECRET: 'change-me' }),
      ).toMatchObject({ ok: false, reason: 'RAZORPAY_PLACEHOLDER_CREDENTIALS' });
      expect(validateRazorpayDeliveryConfig({ ...ENV_LIVE, RAZORPAY_KEY_ID: 'bad_key' })).toMatchObject({
        ok: false,
        reason: 'RAZORPAY_INVALID_KEY_ID',
      });
    });

    it('creates a live order through Razorpay REST with basic auth, paise amount and idempotency header', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 'order_live_1', amount: 13924, currency: 'INR', status: 'created' }),
        };
      });
      const provider = new RazorpayPaymentProvider(ENV_LIVE, { fetchImpl });
      expect(provider.name).toBe('razorpay');
      expect(provider.live).toBe(true);
      expect(provider.devMode).toBe(false);

      const order = await provider.createOrder({
        amountPaise: 13924,
        currency: 'INR',
        receipt: 'DEL-20261220-ABC123-LONG-RECEIPT-NAME',
        notes: { companyId: 'comp_a', quoteId: 'dq_1' },
        idempotencyKey: 'delivery-booking:comp_a:dq_1',
      });
      expect(order).toEqual({
        orderId: 'order_live_1',
        amountPaise: 13924,
        currency: 'INR',
        provider: 'razorpay',
        devMode: false,
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.razorpay.test/v1/orders');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.headers.authorization).toBe(
        `Basic ${Buffer.from('rzp_live_key_123:live-secret-123').toString('base64')}`,
      );
      expect(calls[0].init.headers['x-razorpay-idempotency-key']).toBe('delivery-booking:comp_a:dq_1');
      expect(JSON.parse(calls[0].init.body)).toEqual({
        amount: 13924,
        currency: 'INR',
        receipt: 'DEL-20261220-ABC123-LONG-RECEIPT-NAME'.slice(0, 40),
        notes: { companyId: 'comp_a', quoteId: 'dq_1' },
      });
    });

    it('supports sandbox test-mode keys outside production and fails closed in production', async () => {
      const fetchImpl = jest.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'order_test_1', amount: 49900, currency: 'INR' }),
      }));
      const sandbox = new RazorpayPaymentProvider(ENV_TEST, { fetchImpl });
      expect(sandbox.live).toBe(false);
      await expect(
        sandbox.createOrder({ amountPaise: 49900, currency: 'INR', receipt: 'plan_daily' }),
      ).resolves.toMatchObject({ orderId: 'order_test_1', provider: 'razorpay', devMode: false });

      const prodTestKey = new RazorpayPaymentProvider({ ...ENV_TEST, NODE_ENV: 'production' }, { fetchImpl });
      expect(prodTestKey.live).toBe(false);
      await expect(
        prodTestKey.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'r1' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PROVIDER_NOT_CONFIGURED',
          reason: 'RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION',
        }),
      });
      expect(
        await prodTestKey.verifyWebhook({ rawBody: '{}', signature: prodTestKey.signWebhook('{}') }),
      ).toMatchObject({ valid: false, reason: expect.stringContaining('PROVIDER_NOT_CONFIGURED') });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('fails closed on provider HTTP errors, timeouts and mismatched order responses', async () => {
      const httpError = new RazorpayPaymentProvider(ENV_LIVE, {
        fetchImpl: jest.fn(async () => ({
          ok: false,
          status: 502,
          text: async () => JSON.stringify({ error: { code: 'BAD_GATEWAY', description: 'down' } }),
        })),
      });
      await expect(
        httpError.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'r1' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PAYMENT_PROVIDER_UNAVAILABLE',
          reason: 'HTTP_502:BAD_GATEWAY',
        }),
      });

      const timeout = new RazorpayPaymentProvider(ENV_LIVE, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'r1' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PAYMENT_PROVIDER_UNAVAILABLE', reason: 'TIMEOUT' }),
      });

      const amountMismatch = new RazorpayPaymentProvider(ENV_LIVE, {
        fetchImpl: jest.fn(async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 'order_x', amount: 999, currency: 'INR' }),
        })),
      });
      await expect(
        amountMismatch.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'r1' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'INVALID_ORDER_RESPONSE' }),
      });
      await expect(
        amountMismatch.createOrder({ amountPaise: 0, currency: 'INR', receipt: 'r1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        amountMismatch.createOrder({ amountPaise: 100, currency: 'USD' as any, receipt: 'r1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('verifies Razorpay raw-body HMAC webhooks, derives event ids and rejects tampering', async () => {
      const provider = new RazorpayPaymentProvider(ENV_LIVE);
      const rawBody = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 13924, currency: 'INR' } } },
      });
      const signature = provider.signWebhook(rawBody);
      const verified = await provider.verifyWebhook({ rawBody: Buffer.from(rawBody), signature });
      expect(verified).toMatchObject({ valid: true, type: 'payment.captured' });
      expect(verified.eventId).toMatch(/^evt_[a-f0-9]{24}$/);
      expect(await provider.verifyWebhook({ rawBody, signature, eventId: 'evt_header_1' })).toEqual({
        valid: true,
        eventId: 'evt_header_1',
        type: 'payment.captured',
      });
      expect(await provider.verifyWebhook({ rawBody: `${rawBody} `, signature })).toEqual({
        valid: false,
        reason: 'INVALID_SIGNATURE',
      });
      expect(await provider.verifyWebhook({ rawBody })).toEqual({
        valid: false,
        reason: 'MISSING_SIGNATURE_HEADERS',
      });
      expect(provider.signWebhook(rawBody)).toBe(
        createHmac('sha256', 'live-whsec-123').update(rawBody).digest('hex'),
      );
    });

    it('creates refunds through the provider with idempotency and maps test/live disclosures', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 'rfnd_1',
              payment_id: 'pay_1',
              amount: 5000,
              currency: 'INR',
              status: 'processed',
            }),
        };
      });
      const provider = new RazorpayPaymentProvider(ENV_LIVE, { fetchImpl });
      const result = await provider.createRefund({
        paymentReference: 'pay_1',
        amountPaise: 5000,
        currency: 'INR',
        receipt: 'refund-receipt',
        notes: { jobId: 'job_1' },
        idempotencyKey: 'refund-idem-1',
      });
      expect(result).toEqual({
        refundId: 'rfnd_1',
        paymentReference: 'pay_1',
        amountPaise: 5000,
        currency: 'INR',
        provider: 'razorpay',
        status: 'processed',
        live: true,
        devMode: false,
        disclosure: DELIVERY_LIVE_REFUND_DISCLOSURE,
      });
      expect(calls[0].url).toBe('https://api.razorpay.test/v1/payments/pay_1/refund');
      expect(calls[0].init.headers['x-razorpay-idempotency-key']).toBe('refund-idem-1');
      expect(JSON.parse(calls[0].init.body)).toEqual({
        amount: 5000,
        speed: 'normal',
        receipt: 'refund-receipt',
        notes: { jobId: 'job_1' },
      });

      const testProvider = new RazorpayPaymentProvider(ENV_TEST, { fetchImpl });
      const sandboxResult = await testProvider.createRefund({
        paymentReference: 'pay_1',
        amountPaise: 5000,
        currency: 'INR',
      });
      expect(sandboxResult).toMatchObject({
        live: false,
        disclosure: DELIVERY_TEST_REFUND_DISCLOSURE,
      });

      const badResponse = new RazorpayPaymentProvider(ENV_LIVE, {
        fetchImpl: jest.fn(async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 'rfnd_x', payment_id: 'pay_1', amount: 100, currency: 'INR' }),
        })),
      });
      await expect(
        badResponse.createRefund({ paymentReference: 'pay_1', amountPaise: 5000, currency: 'INR' }),
      ).rejects.toMatchObject({ status: 503 });
      await expect(
        badResponse.createRefund({ paymentReference: '', amountPaise: 5000, currency: 'INR' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps dev refunds explicit no-op and unavailable provider refunds fail closed', async () => {
      const dev = new DevPaymentProvider({ DELIVERY_DEV_WEBHOOK_SECRET: 'dev-secret' });
      const refund = await dev.createRefund({
        paymentReference: 'pay_dev',
        amountPaise: 2500,
        currency: 'INR',
        idempotencyKey: 'idem-1',
      });
      expect(refund).toMatchObject({
        provider: 'dev-payment',
        amountPaise: 2500,
        status: 'processed',
        devMode: true,
        live: false,
        disclosure: DELIVERY_DEV_REFUND_DISCLOSURE,
      });
      expect(refund.refundId).toMatch(/^dev_rfnd_/);
      await expect(
        dev.createRefund({ paymentReference: 'pay_dev', amountPaise: 0, currency: 'INR' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const unavailable = new UnavailablePaymentProvider('MISSING_PROVIDER_CREDENTIALS', ['RAZORPAY_KEY_ID']);
      await expect(
        unavailable.createRefund({ paymentReference: 'pay_1', amountPaise: 100, currency: 'INR' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'PROVIDER_NOT_CONFIGURED' }),
      });
    });
  });

  describe('webhook payload normalization', () => {
    it('normalizes flat dev payloads and nested Razorpay payment events', () => {
      expect(
        normalizeDeliveryPaymentWebhook({
          id: 'evt_flat',
          type: 'payment.captured',
          subscriptionId: 'rsub_1',
          companyId: 'comp_a',
          providerOrderId: 'order_flat',
          paymentReference: 'pay_flat',
        }),
      ).toMatchObject({
        eventType: 'payment.captured',
        eventKind: 'success',
        companyId: 'comp_a',
        subscriptionId: 'rsub_1',
        providerOrderId: 'order_flat',
        providerPaymentId: '',
        paymentReference: 'pay_flat',
      });

      const nested = normalizeDeliveryPaymentWebhook({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_nested_1',
              order_id: 'order_nested_1',
              amount: 176882,
              currency: 'INR',
              status: 'captured',
              notes: { companyId: 'comp_a', riderId: 'rider_1' },
            },
          },
        },
      });
      expect(nested).toMatchObject({
        eventType: 'payment.captured',
        eventKind: 'success',
        companyId: 'comp_a',
        riderId: 'rider_1',
        providerOrderId: 'order_nested_1',
        providerPaymentId: 'pay_nested_1',
        paymentReference: 'pay_nested_1',
        amountPaise: 176882,
        currency: 'INR',
        providerPaymentStatus: 'captured',
      });

      const failed = normalizeDeliveryPaymentWebhook({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_1',
              order_id: 'order_failed_1',
              amount: 5000,
              currency: 'INR',
              error_description: 'Insufficient funds',
            },
          },
        },
      });
      expect(failed).toMatchObject({
        eventKind: 'failure',
        providerOrderId: 'order_failed_1',
        failureReason: 'Insufficient funds',
      });
      const orderPaid = normalizeDeliveryPaymentWebhook({
        event: 'order.paid',
        payload: {
          order: {
            entity: {
              id: 'order_paid_1',
              amount_paid: 13924,
              currency: 'INR',
              status: 'paid',
              notes: { companyId: 'comp_a' },
            },
          },
        },
      });
      expect(orderPaid).toMatchObject({
        eventType: 'order.paid',
        eventKind: 'success',
        providerOrderId: 'order_paid_1',
        providerPaymentId: '',
        paymentReference: 'order_paid_1',
        amountPaise: 13924,
        currency: 'INR',
        companyId: 'comp_a',
        providerPaymentStatus: 'paid',
      });
      expect(classifyDeliveryWebhookEvent('payment.captured')).toBe('success');
      expect(classifyDeliveryWebhookEvent('order.paid')).toBe('success');
      expect(classifyDeliveryWebhookEvent('payment.failed')).toBe('failure');
      expect(classifyDeliveryWebhookEvent('refund.processed')).toBe('ignored');
      expect(classifyDeliveryWebhookEvent('')).toBe('ignored');
    });
  });

  describe('booking payment webhook settlement + refund service', () => {
    it('posts a live intent/ledger/job and audit once on verified capture, then dedupes replay', async () => {
      const h = makePaymentHarness();
      const intent = await seedBookingIntent(h);
      expect(intent).toMatchObject({ status: 'pending', live: true, devMode: false });
      expect(h.ledger.docs[0].status).toBe('stub_pending');

      const input = {
        eventId: 'evt_cap_1',
        eventType: 'payment.captured',
        providerOrderId: intent.providerOrderId,
        paymentReference: 'pay_live_1',
        amountPaise: 13924,
        currency: 'INR',
        companyId: 'comp_a',
        now: new Date(NOW.getTime() + 60_000),
      };
      const result = await h.service.settleBookingPaymentFromWebhook(input);
      expect(result).toEqual({
        handled: true,
        duplicate: false,
        intentId: intent.intentId,
        paymentStatus: 'paid',
      });
      expect(h.intents.docs[0]).toMatchObject({
        status: 'paid',
        paymentReference: 'pay_live_1',
        paymentEventId: 'evt_cap_1',
        paidAt: input.now,
      });
      expect(h.ledger.docs[0]).toMatchObject({
        status: 'posted',
        paymentReference: 'pay_live_1',
        paymentEventId: 'evt_cap_1',
        postedAt: input.now,
      });
      expect(h.jobs.docs[0].payment).toMatchObject({
        status: 'paid',
        paymentReference: 'pay_live_1',
        paymentEventId: 'evt_cap_1',
        paidAt: input.now,
      });
      expect(h.audit.write).toHaveBeenCalledTimes(1);
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'comp_a',
          actorId: 'payment_webhook',
          action: 'delivery.payment.captured',
          entity: 'delivery.paymentIntent',
          entityId: intent.intentId,
          after: expect.objectContaining({
            intentId: intent.intentId,
            jobId: 'job_1',
            eventId: 'evt_cap_1',
            eventType: 'payment.captured',
            paymentReference: 'pay_live_1',
            amountPaise: 13924,
          }),
        }),
      );

      const replay = await h.service.settleBookingPaymentFromWebhook({
        ...input,
        eventId: 'evt_cap_1_retry',
        now: new Date(NOW.getTime() + 120_000),
      });
      expect(replay).toEqual({
        handled: true,
        duplicate: true,
        intentId: intent.intentId,
        paymentStatus: 'paid',
      });
      expect(h.intents.docs).toHaveLength(1);
      expect(h.ledger.docs).toHaveLength(1);
      expect(h.ledger.docs[0].status).toBe('posted');
      expect(h.audit.write).toHaveBeenCalledTimes(1);
    });

    it('never marks a dev no-op intent paid and rejects mismatched amount/currency/company/event', async () => {
      const dev = makePaymentHarness(new DevPaymentProvider({ DELIVERY_DEV_WEBHOOK_SECRET: 'dev-secret' }));
      const devIntent = await seedBookingIntent(dev);
      expect(devIntent).toMatchObject({ devMode: true, live: false, status: 'pending' });
      expect(
        await dev.service.settleBookingPaymentFromWebhook({
          eventId: 'evt_dev',
          eventType: 'payment.captured',
          providerOrderId: devIntent.providerOrderId,
          amountPaise: 13924,
          currency: 'INR',
          now: NOW,
        }),
      ).toMatchObject({
        handled: false,
        duplicate: false,
        reason: 'DEV_PAYMENT_NOT_CAPTURABLE',
        paymentStatus: 'pending',
      });
      expect(dev.intents.docs[0].status).toBe('pending');
      expect(dev.ledger.docs[0].status).toBe('stub_pending');
      expect(dev.audit.write).not.toHaveBeenCalled();

      const h = makePaymentHarness();
      const intent = await seedBookingIntent(h);
      const base = {
        eventId: 'evt_bad',
        eventType: 'payment.captured',
        providerOrderId: intent.providerOrderId,
        paymentReference: 'pay_live_bad',
        amountPaise: 13924,
        currency: 'INR',
        companyId: 'comp_a',
        now: NOW,
      };
      expect(
        await h.service.settleBookingPaymentFromWebhook({ ...base, amountPaise: 13925 }),
      ).toMatchObject({ handled: false, reason: 'PAYMENT_AMOUNT_MISMATCH', paymentStatus: 'pending' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({ ...base, currency: 'USD' }),
      ).toMatchObject({ handled: false, reason: 'PAYMENT_CURRENCY_MISMATCH' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({ ...base, companyId: 'comp_other' }),
      ).toMatchObject({ handled: false, reason: 'PAYMENT_COMPANY_MISMATCH' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({ ...base, eventType: 'refund.processed' }),
      ).toMatchObject({ handled: false, reason: 'UNSUPPORTED_PAYMENT_EVENT' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({
          ...base,
          providerOrderId: 'order_missing',
        }),
      ).toMatchObject({ handled: false, reason: 'PAYMENT_INTENT_NOT_FOUND' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({ ...base, eventId: '', providerOrderId: '' }),
      ).toMatchObject({ handled: false, reason: 'PAYMENT_WEBHOOK_REFERENCE_REQUIRED' });
      expect(h.intents.docs[0].status).toBe('pending');
      expect(h.ledger.docs[0].status).toBe('stub_pending');
      expect(h.audit.write).not.toHaveBeenCalled();
    });

    it('settles non-production test-mode gateway intents for sandbox verification without marking live money', async () => {
      const h = makePaymentHarness(makeLiveProvider({ live: false }));
      const intent = await seedBookingIntent(h);
      expect(intent).toMatchObject({ live: false, devMode: false, status: 'pending' });
      const result = await h.service.settleBookingPaymentFromWebhook({
        eventId: 'evt_sandbox_1',
        eventType: 'payment.captured',
        providerOrderId: intent.providerOrderId,
        paymentReference: 'pay_test_1',
        amountPaise: 13924,
        currency: 'INR',
        now: NOW,
      });
      expect(result).toEqual({
        handled: true,
        duplicate: false,
        intentId: intent.intentId,
        paymentStatus: 'paid',
      });
      expect(h.intents.docs[0]).toMatchObject({
        status: 'paid',
        live: false,
        devMode: false,
        paymentReference: 'pay_test_1',
      });
      expect(h.ledger.docs[0]).toMatchObject({
        status: 'posted',
        live: false,
        devMode: false,
        paymentReference: 'pay_test_1',
      });
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'delivery.payment.captured' }),
      );
    });

    it('marks pending live intents failed on failure events without posting the ledger', async () => {
      const h = makePaymentHarness();
      const intent = await seedBookingIntent(h);
      const failed = await h.service.settleBookingPaymentFromWebhook({
        eventId: 'evt_fail_1',
        eventType: 'payment.failed',
        providerOrderId: intent.providerOrderId,
        paymentReference: 'pay_failed_1',
        failureReason: 'insufficient_funds',
        now: new Date(NOW.getTime() + 30_000),
      });
      expect(failed).toEqual({
        handled: true,
        duplicate: false,
        intentId: intent.intentId,
        paymentStatus: 'failed',
      });
      expect(h.intents.docs[0]).toMatchObject({
        status: 'failed',
        failureReason: 'insufficient_funds',
        paymentEventId: 'evt_fail_1',
      });
      expect(h.ledger.docs[0].status).toBe('stub_pending');
      expect(h.jobs.docs[0].payment).toMatchObject({
        status: 'failed',
        failureReason: 'insufficient_funds',
      });
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'delivery.payment.failed',
          after: expect.objectContaining({ failureReason: 'insufficient_funds' }),
        }),
      );
      expect(
        await h.service.settleBookingPaymentFromWebhook({
          eventId: 'evt_fail_1_retry',
          eventType: 'payment.failed',
          providerOrderId: intent.providerOrderId,
          now: new Date(NOW.getTime() + 40_000),
        }),
      ).toMatchObject({ handled: true, duplicate: true, paymentStatus: 'failed' });
      expect(
        await h.service.settleBookingPaymentFromWebhook({
          eventId: 'evt_late_capture',
          eventType: 'payment.captured',
          providerOrderId: intent.providerOrderId,
          amountPaise: 13924,
          currency: 'INR',
          now: new Date(NOW.getTime() + 50_000),
        }),
      ).toMatchObject({
        handled: false,
        duplicate: false,
        reason: 'PAYMENT_INTENT_NOT_PENDING',
        paymentStatus: 'failed',
      });
      expect(h.ledger.docs[0].status).toBe('stub_pending');
    });

    it('validates and delegates refunds through the payment service', async () => {
      const h = makePaymentHarness();
      const refund = await h.service.refundBookingPayment({
        paymentReference: 'pay_live_1',
        amount: 50,
        currency: 'INR',
        receipt: 'refund-1',
        notes: { jobId: 'job_1' },
        idempotencyKey: 'refund-idem-1',
      });
      expect(refund).toMatchObject({
        refundId: 'rfnd_live_5000',
        amountPaise: 5000,
        live: true,
        disclosure: DELIVERY_LIVE_REFUND_DISCLOSURE,
      });
      expect(h.provider.createRefund).toHaveBeenCalledWith({
        paymentReference: 'pay_live_1',
        amountPaise: 5000,
        currency: 'INR',
        receipt: 'refund-1',
        notes: { jobId: 'job_1' },
        idempotencyKey: 'refund-idem-1',
      });
      for (const invalid of [
        { paymentReference: '', amount: 50, currency: 'INR' },
        { paymentReference: 'pay_1', amount: 0, currency: 'INR' },
        { paymentReference: 'pay_1', amount: Number.NaN, currency: 'INR' },
        { paymentReference: 'pay_1', amount: 50, currency: 'USD' },
      ]) {
        await expect(h.service.refundBookingPayment(invalid as any)).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(h.provider.createRefund).toHaveBeenCalledTimes(1);
    });
  });

  describe('finance readiness + GST invoice reconciliation', () => {
    it('validates GST invoice math and reports per-invoice mismatch reasons', () => {
      const report = reconcileGstInvoices([
        { invoiceId: 'inv_1', currency: 'INR', baseAmount: 1499, gstPct: 18, taxAmount: 269.82, totalAmount: 1768.82 },
        { invoiceId: 'inv_2', currency: 'INR', baseAmount: 399, gstPct: 18, taxAmount: 71.82, totalAmount: 470.82 },
      ]);
      expect(report).toMatchObject({
        invoicesChecked: 2,
        matchedCount: 2,
        mismatchCount: 0,
        totalBaseAmount: 1898,
        totalTaxAmount: 341.64,
        totalInvoiceAmount: 2239.64,
        mismatches: [],
      });

      const bad = reconcileGstInvoices([
        { invoiceId: 'bad_tax', currency: 'INR', baseAmount: 100, gstPct: 18, taxAmount: 17, totalAmount: 118 },
        { invoiceId: 'bad_total', currency: 'INR', baseAmount: 100, gstPct: 18, taxAmount: 18, totalAmount: 119 },
        { invoiceId: 'bad_cur', currency: 'USD', baseAmount: 100, gstPct: 18, taxAmount: 18, totalAmount: 118 },
        { invoiceId: 'bad_pct', currency: 'INR', baseAmount: 100, gstPct: 150, taxAmount: 18, totalAmount: 118 },
      ]);
      expect(bad.invoicesChecked).toBe(4);
      expect(bad.matchedCount).toBe(0);
      expect(bad.mismatchCount).toBe(4);
      expect(bad.mismatches.find((row) => row.invoiceId === 'bad_tax')?.reasons).toContain('TAX_MISMATCH');
      expect(bad.mismatches.find((row) => row.invoiceId === 'bad_total')?.reasons).toContain('TOTAL_MISMATCH');
      expect(bad.mismatches.find((row) => row.invoiceId === 'bad_cur')?.reasons).toContain('CURRENCY_NOT_INR');
      expect(bad.mismatches.find((row) => row.invoiceId === 'bad_pct')?.reasons).toContain('GST_PCT_INVALID');
    });

    it('reports honest blockers in production and never claims live readiness without external refs/payouts', () => {
      const dev = buildDeliveryPaymentsReadiness({
        env: { NODE_ENV: 'test' },
        now: NOW,
      });
      expect(dev).toMatchObject({
        production: false,
        ok: true,
        liveReady: false,
        deliveryEnabled: false,
        codEnabled: false,
      });
      expect(dev.warnings.some((line) => line.startsWith('finance_signoff'))).toBe(true);
      expect(dev.externalEvidence).toEqual({
        financeSignoff: false,
        gstApproval: false,
        financeReconciliation: false,
        escrowPolicy: false,
        refundPolicy: false,
        codRemittanceOwner: false,
      });

      const productionEnv = {
        NODE_ENV: 'production',
        DELIVERY_ENABLED: 'true',
        DELIVERY_PAYMENT_PROVIDER: 'razorpay',
        ...ENV_LIVE,
        DELIVERY_FINANCE_SIGNOFF_REF: 'finance/approval-2026-12.json',
        DELIVERY_GST_APPROVAL_REF: 'tax/gst-approval-2026-12.pdf',
        DELIVERY_FINANCE_RECON_REF: 'finance/recon-2026-12.json',
        DELIVERY_ESCROW_POLICY_REF: 'policy/escrow-reserve-2026-12.pdf',
        DELIVERY_REFUND_POLICY_REF: 'policy/refund-dispute-2026-12.pdf',
      } as NodeJS.ProcessEnv;
      const production = buildDeliveryPaymentsReadiness({
        env: productionEnv,
        now: NOW,
        gstInvoices: [
          { invoiceId: 'inv_1', currency: 'INR', baseAmount: 1499, gstPct: 18, taxAmount: 269.82, totalAmount: 1768.82 },
        ],
      });
      expect(production.production).toBe(true);
      expect(production.liveReady).toBe(false);
      expect(production.ok).toBe(false);
      expect(production.checks.find((check) => check.id === 'payment_provider')).toMatchObject({
        ok: true,
        required: true,
      });
      expect(production.checks.find((check) => check.id === 'gst_invoice_integrity')).toMatchObject({
        ok: true,
        required: true,
      });
      expect(production.externalEvidence).toEqual({
        financeSignoff: true,
        gstApproval: true,
        financeReconciliation: true,
        escrowPolicy: true,
        refundPolicy: true,
        codRemittanceOwner: false,
      });
      expect(production.blockers).toEqual([expect.stringContaining('payout_provider')]);

      const withCod = buildDeliveryPaymentsReadiness({
        env: {
          ...productionEnv,
          DELIVERY_COD_ENABLED: 'true',
          DELIVERY_COD_REMITTANCE_OWNER: 'ops/finance-owner-ref',
        },
        now: NOW,
        gstInvoices: [
          { invoiceId: 'bad_tax', currency: 'INR', baseAmount: 100, gstPct: 18, taxAmount: 17, totalAmount: 118 },
        ],
      });
      expect(withCod.codEnabled).toBe(true);
      expect(withCod.blockers).toEqual(
        expect.arrayContaining([
          expect.stringContaining('cod_upi_qr_provider'),
          expect.stringContaining('payout_provider'),
          expect.stringContaining('gst_invoice_integrity'),
        ]),
      );
      expect(withCod.externalEvidence.codRemittanceOwner).toBe(true);

      const missingRefs = buildDeliveryPaymentsReadiness({
        env: {
          NODE_ENV: 'production',
          DELIVERY_ENABLED: 'true',
          DELIVERY_PAYMENT_PROVIDER: 'razorpay',
          RAZORPAY_KEY_ID: 'rzp_test_key_123',
          RAZORPAY_KEY_SECRET: 'test-secret-123',
          RAZORPAY_WEBHOOK_SECRET: 'test-whsec-123',
        },
        now: NOW,
      });
      expect(missingRefs.blockers).toEqual(
        expect.arrayContaining([
          expect.stringContaining('payment_provider'),
          expect.stringContaining('finance_signoff'),
          expect.stringContaining('gst_approval'),
          expect.stringContaining('finance_reconciliation'),
          expect.stringContaining('escrow_policy'),
          expect.stringContaining('refund_policy'),
        ]),
      );
    });
  });
});
