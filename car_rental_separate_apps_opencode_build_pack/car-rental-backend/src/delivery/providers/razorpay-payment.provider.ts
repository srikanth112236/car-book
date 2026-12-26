import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  CancelSubscriptionResult,
  CreatePaymentOrderInput,
  CreatePaymentOrderResult,
  CreateSubscriptionInput,
  CreateSubscriptionResult,
  PaymentProvider,
  RefundPaymentInput,
  RefundPaymentResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

export const DELIVERY_RAZORPAY_DEFAULT_API_BASE = 'https://api.razorpay.com/v1';
export const DELIVERY_RAZORPAY_DEFAULT_TIMEOUT_MS = 15000;
export const DELIVERY_LIVE_REFUND_DISCLOSURE =
  'Razorpay refund requested; final settlement depends on gateway confirmation and finance reconciliation.';
export const DELIVERY_TEST_REFUND_DISCLOSURE =
  'Razorpay test-mode refund requested; no real money is refunded in test mode.';

export const RAZORPAY_DELIVERY_REQUIRED_ENV = [
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
] as const;

export interface RazorpayDeliveryConfigValidation {
  ok: boolean;
  mode: 'live' | 'test' | 'unconfigured';
  missingEnv: string[];
  reason?: string;
}

type PaymentFetch = (url: string, init?: any) => Promise<any>;
type PaymentFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower === 'rzp_test_secret_dev_123'
  );
}

/**
 * Validates delivery payment credentials without making external calls.
 * Test-mode keys are allowed only outside production; production must use a
 * Razorpay live key id plus a live webhook secret. Actual key validity is
 * verified by the provider smoke/gate evidence, never assumed here.
 */
export function validateRazorpayDeliveryConfig(
  env: NodeJS.ProcessEnv = process.env,
): RazorpayDeliveryConfigValidation {
  const keyId = clean(env?.RAZORPAY_KEY_ID);
  const keySecret = clean(env?.RAZORPAY_KEY_SECRET);
  const webhookSecret = clean(env?.RAZORPAY_WEBHOOK_SECRET);
  const values: Record<string, string> = {
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  };
  const missingEnv = RAZORPAY_DELIVERY_REQUIRED_ENV.filter((name) => !values[name]);
  const mode: RazorpayDeliveryConfigValidation['mode'] = keyId.startsWith('rzp_live_')
    ? 'live'
    : keyId.startsWith('rzp_test_')
      ? 'test'
      : 'unconfigured';

  if (missingEnv.length) {
    return { ok: false, mode, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (mode === 'unconfigured') {
    return { ok: false, mode, missingEnv: [], reason: 'RAZORPAY_INVALID_KEY_ID' };
  }
  if (isPlaceholder(keySecret) || isPlaceholder(webhookSecret)) {
    return { ok: false, mode, missingEnv: [], reason: 'RAZORPAY_PLACEHOLDER_CREDENTIALS' };
  }
  if (String(env?.NODE_ENV || '').trim().toLowerCase() === 'production' && mode !== 'live') {
    return { ok: false, mode, missingEnv: [], reason: 'RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION' };
  }
  return { ok: true, mode, missingEnv: [] };
}

function providerUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PAYMENT_PROVIDER_UNAVAILABLE',
    provider: 'razorpay',
    reason,
    message: 'Payment gateway is unavailable; no payment state was changed',
    ...extra,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

/**
 * Live Razorpay delivery payment adapter (Chunk 8.1). Wired behind
 * `DELIVERY_PAYMENT_PROVIDER=razorpay`; production fails closed unless a live
 * key id and non-placeholder secrets are present. All external calls use the
 * REST API over injectable fetch so adapter behavior is testable without live
 * credentials. No card/bank data is logged or persisted.
 */
export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay';
  readonly live: boolean;
  readonly devMode = false;
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly webhookSecret: string;
  private readonly apiBase: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: PaymentFetch | null;
  private readonly validation: RazorpayDeliveryConfigValidation;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: { fetchImpl?: PaymentFetch } = {},
  ) {
    this.keyId = clean(env?.RAZORPAY_KEY_ID);
    this.keySecret = clean(env?.RAZORPAY_KEY_SECRET);
    this.webhookSecret = clean(env?.RAZORPAY_WEBHOOK_SECRET);
    this.validation = validateRazorpayDeliveryConfig(env);
    this.live = this.validation.ok && this.validation.mode === 'live';
    this.apiBase = (clean(env?.RAZORPAY_API_BASE) || DELIVERY_RAZORPAY_DEFAULT_API_BASE).replace(/\/+$/, '');
    const rawTimeout = Number(env?.RAZORPAY_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : DELIVERY_RAZORPAY_DEFAULT_TIMEOUT_MS;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_NOT_CONFIGURED',
        provider: 'payment',
        reason: this.validation.reason || 'RAZORPAY_NOT_CONFIGURED',
        missingEnv: this.validation.missingEnv,
        message: 'Delivery payment provider is not configured with valid credentials',
      });
    }
  }

  private authHeader(): string {
    return `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
  }

  private async request(
    path: string,
    input: { method: 'POST'; body: Record<string, any>; idempotencyKey?: string },
  ): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw providerUnavailable('FETCH_UNAVAILABLE');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.apiBase}${path}`, {
        method: input.method,
        headers: {
          'content-type': 'application/json',
          authorization: this.authHeader(),
          ...(input.idempotencyKey ? { 'x-razorpay-idempotency-key': input.idempotencyKey } : {}),
        },
        body: JSON.stringify(input.body),
        signal: controller.signal,
      })) as PaymentFetchResponse;
      const text =
        typeof response?.text === 'function'
          ? await response.text().catch(() => '')
          : typeof response?.json === 'function'
            ? JSON.stringify(await response.json().catch(() => null))
            : '';
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!response?.ok) {
        throw providerUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(data?.error?.code ?? data?.error?.reason)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw providerUnavailable('TIMEOUT');
      throw providerUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  private validateOrderInput(input: CreatePaymentOrderInput): {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  } {
    const amountPaise = Math.round(Number(input?.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'PAYMENT_AMOUNT_INVALID', message: 'amountPaise must be greater than zero' });
    }
    if (String(input?.currency || '').toUpperCase() !== 'INR') {
      throw new BadRequestException({ code: 'PAYMENT_CURRENCY_UNSUPPORTED', message: 'Only INR orders are supported' });
    }
    const receipt = clean(input?.receipt);
    if (!receipt) {
      throw new BadRequestException({ code: 'PAYMENT_RECEIPT_REQUIRED', message: 'receipt is required' });
    }
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries(input?.notes || {})) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    return { amountPaise, receipt: receipt.slice(0, 40), notes };
  }

  async createOrder(input: CreatePaymentOrderInput): Promise<CreatePaymentOrderResult> {
    this.assertConfigured();
    const valid = this.validateOrderInput(input);
    const idempotencyKey = clean(input?.idempotencyKey).slice(0, 120) || undefined;
    const data = await this.request('/orders', {
      method: 'POST',
      body: {
        amount: valid.amountPaise,
        currency: 'INR',
        receipt: valid.receipt,
        notes: valid.notes,
      },
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    const orderId = clean(data?.id);
    const responseAmount = Number(data?.amount);
    const responseCurrency = clean(data?.currency || 'INR').toUpperCase();
    if (!orderId || !Number.isFinite(responseAmount) || responseAmount !== valid.amountPaise || responseCurrency !== 'INR') {
      throw providerUnavailable('INVALID_ORDER_RESPONSE');
    }
    return {
      orderId,
      amountPaise: responseAmount,
      currency: 'INR',
      provider: this.name,
      devMode: false,
    };
  }

  async createRefund(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    this.assertConfigured();
    const paymentReference = clean(input?.paymentReference);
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
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries(input?.notes || {})) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    const receipt = clean(input?.receipt).slice(0, 40);
    const idempotencyKey = clean(input?.idempotencyKey).slice(0, 120) || undefined;
    const data = await this.request(`/payments/${encodeURIComponent(paymentReference)}/refund`, {
      method: 'POST',
      body: {
        amount: amountPaise,
        speed: 'normal',
        ...(receipt ? { receipt } : {}),
        notes,
      },
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    const refundId = clean(data?.id);
    const responseAmount = Number(data?.amount);
    const responsePaymentId = clean(data?.payment_id) || paymentReference;
    const responseCurrency = clean(data?.currency || 'INR').toUpperCase();
    if (
      !refundId ||
      !Number.isFinite(responseAmount) ||
      responseAmount !== amountPaise ||
      responsePaymentId !== paymentReference ||
      responseCurrency !== 'INR'
    ) {
      throw providerUnavailable('INVALID_REFUND_RESPONSE');
    }
    const rawStatus = clean(data?.status).toLowerCase();
    const status: RefundPaymentResult['status'] =
      rawStatus === 'processed' ? 'processed' : rawStatus === 'failed' ? 'failed' : 'pending';
    return {
      refundId,
      paymentReference,
      amountPaise: responseAmount,
      currency: 'INR',
      provider: this.name,
      status,
      live: this.live,
      devMode: false,
      disclosure: this.live ? DELIVERY_LIVE_REFUND_DISCLOSURE : DELIVERY_TEST_REFUND_DISCLOSURE,
    };
  }

  /**
   * P1.5: create a Razorpay subscription (monthly UPI autopay mandate) under a
   * lazily-created plan priced from the server-locked pass amount. The
   * subscription stays uncharged until the customer authorizes the mandate in
   * the UPI app and Razorpay delivers verified webhooks.
   */
  async createSubscription(input: CreateSubscriptionInput): Promise<CreateSubscriptionResult> {
    this.assertConfigured();
    const amountPaise = Math.round(Number(input?.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'PAYMENT_AMOUNT_INVALID', message: 'amountPaise must be greater than zero' });
    }
    if (String(input?.currency || '').toUpperCase() !== 'INR') {
      throw new BadRequestException({ code: 'PAYMENT_CURRENCY_UNSUPPORTED', message: 'Only INR subscriptions are supported' });
    }
    const totalCount = Math.round(Number(input?.totalCount));
    if (!Number.isInteger(totalCount) || totalCount < 1) {
      throw new BadRequestException({ code: 'SUBSCRIPTION_TOTAL_COUNT_INVALID', message: 'totalCount must be a positive integer' });
    }
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries(input?.notes || {})) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    const planName = clean(input?.planName).slice(0, 120) || 'Kwiqdo Pass';
    let planData: any;
    try {
      planData = await this.request('/plans', {
        method: 'POST',
        body: {
          period: 'monthly',
          interval: 1,
          item: {
            name: planName,
            amount: amountPaise,
            currency: 'INR',
            ...(clean(input?.planDescription) ? { description: clean(input.planDescription).slice(0, 250) } : {}),
          },
          notes,
        },
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      const reason = safeProviderCode(response?.reason || 'PROVIDER_ERROR');
      throw providerUnavailable(reason, { provider: this.name });
    }
    const planId = clean(planData?.id);
    const planAmount = Number(planData?.item?.amount ?? planData?.amount);
    if (!planId || (Number.isFinite(planAmount) && planAmount !== amountPaise)) {
      throw providerUnavailable('INVALID_PLAN_RESPONSE', { provider: this.name });
    }
    const idempotencyKey = clean(input?.idempotencyKey).slice(0, 120) || undefined;
    let data: any;
    try {
      data = await this.request('/subscriptions', {
        method: 'POST',
        body: {
          plan_id: planId,
          total_count: totalCount,
          quantity: 1,
          customer_notify: 1,
          notes,
        },
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      const reason = safeProviderCode(response?.reason || 'PROVIDER_ERROR');
      throw providerUnavailable(reason, { provider: this.name });
    }
    const subscriptionId = clean(data?.id);
    if (!subscriptionId) throw providerUnavailable('INVALID_SUBSCRIPTION_RESPONSE', { provider: this.name });
    const shortUrl = clean(data?.short_url);
    return {
      subscriptionId,
      ...(shortUrl ? { shortUrl } : {}),
      status: clean(data?.status).toLowerCase() || 'created',
      provider: this.name,
      devMode: false,
    };
  }

  /** P1.5: request Razorpay to cancel a subscription at the end of its current cycle. */
  async cancelSubscription(subscriptionId: string): Promise<CancelSubscriptionResult> {
    this.assertConfigured();
    const id = clean(subscriptionId);
    if (!id) {
      throw new BadRequestException({ code: 'SUBSCRIPTION_ID_REQUIRED', message: 'subscriptionId is required' });
    }
    let data: any;
    try {
      data = await this.request(`/subscriptions/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: { cancel_at_cycle_end: 1 },
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      const reason = safeProviderCode(response?.reason || 'PROVIDER_ERROR');
      throw providerUnavailable(reason, { provider: this.name });
    }
    const responseId = clean(data?.id) || id;
    return { subscriptionId: responseId, status: clean(data?.status).toLowerCase() || 'cancelled' };
  }

  /** Test/helper: sign a raw webhook body with the configured webhook secret. */
  signWebhook(rawBody: string | Buffer): string {
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
    return createHmac('sha256', this.webhookSecret).update(body).digest('hex');
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    if (!this.validation.ok) {
      return {
        valid: false,
        reason: `PROVIDER_NOT_CONFIGURED:${this.validation.reason || 'RAZORPAY_NOT_CONFIGURED'}`,
      };
    }
    const given = clean(input?.signature).toLowerCase();
    if (!given) return { valid: false, reason: 'MISSING_SIGNATURE_HEADERS' };
    const body = Buffer.isBuffer(input?.rawBody) ? input.rawBody.toString('utf8') : String(input?.rawBody ?? '');
    const expected = createHmac('sha256', this.webhookSecret).update(body).digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const givenBuf = Buffer.from(given, 'utf8');
    if (expectedBuf.length !== givenBuf.length || !timingSafeEqual(expectedBuf, givenBuf)) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }
    let payload: Record<string, any> = {};
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
    } catch {
      payload = {};
    }
    const eventId =
      clean(input?.eventId) ||
      clean(payload.id) ||
      clean(payload.eventId) ||
      `evt_${createHash('sha256').update(body).digest('hex').slice(0, 24)}`;
    const type = clean(payload.event ?? payload.type ?? 'razorpay.webhook').toLowerCase();
    return { valid: true, eventId, type };
  }
}
