import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import {
  CreatePaymentOrderInput,
  CreatePaymentOrderResult,
  PaymentProvider,
  RefundPaymentInput,
  RefundPaymentResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

export const DELIVERY_DEV_WEBHOOK_SECRET_DEFAULT = 'dev-delivery-webhook-secret';
export const DELIVERY_WEBHOOK_TOLERANCE_SEC = 300;
export const DELIVERY_DEV_REFUND_DISCLOSURE =
  'Dev refund adapter (no-op): no real money was refunded; refund reference is a local fixture.';

/**
 * Deterministic payment adapter (Chunk 0.3). Webhook signatures are real
 * HMAC-SHA256 over `${timestamp}.${rawBody}` so replay/signature logic can be
 * tested before a live gateway is wired in Track 8.
 */
export class DevPaymentProvider implements PaymentProvider {
  readonly name = 'dev-payment';
  readonly live = false;
  readonly devMode = true;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private webhookSecret(): string {
    return String(this.env.DELIVERY_DEV_WEBHOOK_SECRET || DELIVERY_DEV_WEBHOOK_SECRET_DEFAULT);
  }

  async createOrder(input: CreatePaymentOrderInput): Promise<CreatePaymentOrderResult> {
    const basis = input.idempotencyKey || `${input.receipt}|${input.amountPaise}|${input.currency}`;
    const digest = createHash('sha256').update(basis).digest('hex').slice(0, 16);
    return {
      orderId: `dev_order_${digest}`,
      amountPaise: input.amountPaise,
      currency: input.currency,
      provider: this.name,
      devMode: true,
    };
  }

  async createRefund(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    const paymentReference = String(input?.paymentReference ?? '').trim();
    if (!paymentReference) {
      throw new BadRequestException({ code: 'REFUND_PAYMENT_REFERENCE_REQUIRED', message: 'paymentReference is required' });
    }
    const amountPaise = Math.round(Number(input?.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'REFUND_AMOUNT_INVALID', message: 'amountPaise must be greater than zero' });
    }
    if (String(input?.currency || '').toUpperCase() !== 'INR') {
      throw new BadRequestException({ code: 'REFUND_CURRENCY_UNSUPPORTED', message: 'Only INR refunds are supported' });
    }
    const basis = input.idempotencyKey || `${paymentReference}|${amountPaise}|${input.receipt || ''}`;
    const digest = createHash('sha256').update(basis).digest('hex').slice(0, 16);
    return {
      refundId: `dev_rfnd_${digest}`,
      paymentReference,
      amountPaise,
      currency: 'INR',
      provider: this.name,
      status: 'processed',
      live: false,
      devMode: true,
      disclosure: DELIVERY_DEV_REFUND_DISCLOSURE,
    };
  }

  signWebhook(rawBody: string | Buffer, timestamp: string): string {
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
    return createHmac('sha256', this.webhookSecret()).update(`${timestamp}.${body}`).digest('hex');
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    if (!input.signature || !input.timestamp) {
      return { valid: false, reason: 'MISSING_SIGNATURE_HEADERS' };
    }
    const ts = Number(input.timestamp);
    const nowSec = Date.now() / 1000;
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > DELIVERY_WEBHOOK_TOLERANCE_SEC) {
      return { valid: false, reason: 'STALE_TIMESTAMP' };
    }
    const expected = this.signWebhook(input.rawBody, input.timestamp);
    const given = String(input.signature).trim().toLowerCase();
    const expectedBuf = Buffer.from(expected, 'utf8');
    const givenBuf = Buffer.from(given, 'utf8');
    if (expectedBuf.length !== givenBuf.length || !timingSafeEqual(expectedBuf, givenBuf)) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : String(input.rawBody));
    } catch {
      parsed = {};
    }
    const eventId =
      input.eventId ||
      (typeof parsed.id === 'string' ? parsed.id : undefined) ||
      (typeof parsed.eventId === 'string' ? parsed.eventId : undefined) ||
      createHash('sha1').update(`${input.timestamp}|${expected}`).digest('hex').slice(0, 16);
    return {
      valid: true,
      eventId,
      type: typeof parsed.type === 'string' ? parsed.type : typeof parsed.event === 'string' ? parsed.event : 'dev.event',
    };
  }
}
