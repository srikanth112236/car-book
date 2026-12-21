import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DevPaymentProvider } from '../../delivery/providers/dev-payment.provider';
import type {
  CreatePaymentOrderInput,
  CreatePaymentOrderResult,
  PaymentProvider,
  RefundPaymentInput,
  RefundPaymentResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from '../../delivery/providers/provider.interfaces';
import { RazorpayPaymentProvider } from '../../delivery/providers/razorpay-payment.provider';
import {
  RIDE_DEV_GATEWAY_DISCLOSURE,
  RIDE_DEV_GATEWAY_REFUND_DISCLOSURE,
  assertOnlineRidePaymentMode,
} from './ride-payment.rules';
import {
  RIDE_LIVE_GATEWAY_DISCLOSURE,
  RIDE_LIVE_GATEWAY_REFUND_DISCLOSURE,
  RIDE_TEST_GATEWAY_DISCLOSURE,
  RIDE_TEST_GATEWAY_REFUND_DISCLOSURE,
  resolveRideGatewayProviderSelection,
} from './ride-payment-provider.rules';

/**
 * Local Rides payment provider adapter (Phase 4.1).
 *
 * Reuses the shared `PaymentProvider` interface from the delivery provider
 * layer. The dev adapter is deterministic and explicitly labels that no money
 * was collected; the Razorpay adapter calls the shared REST adapter (live/test
 * credentials resolved by `RIDES_GATEWAY_PROVIDER`), and all provider failures
 * map to `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` with no payment state change.
 */

export type RideGatewayFetch = (url: string, init?: any) => Promise<any>;

export interface RidePaymentGatewayOptions {
  fetchImpl?: RideGatewayFetch;
}

export interface ResolvedRidePaymentGateway {
  key: 'dev' | 'razorpay';
  provider: PaymentProvider;
  providerName: string;
  gatewayMode: 'dev' | 'test' | 'live';
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface CreateRideGatewayOrderInput {
  companyId: string;
  rideId: string;
  mode: string;
  amountPaise: number;
  receipt?: string;
  idempotencyKey?: string;
  notes?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideGatewayOrderResult {
  provider: string;
  providerOrderId: string;
  amountPaise: number;
  currency: 'INR';
  gatewayMode: 'dev' | 'test' | 'live';
  live: boolean;
  devMode: boolean;
  disclosure: string;
  checkout?: Record<string, any>;
}

export interface CreateRidePassGatewayOrderInput {
  companyId: string;
  customerId: string;
  passId: string;
  planId: string;
  amountPaise: number;
  receipt?: string;
  idempotencyKey?: string;
  notes?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface CreateRideGatewayRefundInput {
  companyId: string;
  rideId: string;
  refundId: string;
  paymentReference: string;
  amountPaise: number;
  currency?: string;
  receipt?: string;
  reason?: string;
  idempotencyKey?: string;
  notes?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideGatewayRefundResult {
  provider: string;
  providerRefundId: string;
  paymentReference: string;
  amountPaise: number;
  currency: 'INR';
  status: 'processed' | 'pending' | 'failed';
  gatewayMode: 'dev' | 'test' | 'live';
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export function rideGatewayUnavailable(
  reasonCode: string,
  detail: Record<string, any> = {},
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
    reasonCode: reasonCode || 'PAYMENT_PROVIDER_NOT_CONFIGURED',
    message: 'Payment gateway provider is not configured; no payment state was changed',
    ...detail,
  });
}

/**
 * Deterministic dev gateway adapter implementing the shared PaymentProvider
 * contract. Order ids match the Phase 3 dev shape (`dev_order_<20hex>`) so
 * existing local/dev flows remain replay-safe; it never marks money paid.
 */
export class RidesDevPaymentProvider implements PaymentProvider {
  readonly name = 'rides-dev-gateway';
  readonly live = false;
  readonly devMode = true;
  private readonly delegate: DevPaymentProvider;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.delegate = new DevPaymentProvider(env);
  }

  async createOrder(input: CreatePaymentOrderInput): Promise<CreatePaymentOrderResult> {
    const amountPaise = Number(input?.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException({
        code: 'RIDE_PAYMENT_AMOUNT_INVALID',
        message: 'amountPaise must be a positive integer paise amount',
      });
    }
    if (String(input?.currency || 'INR').toUpperCase() !== 'INR') {
      throw new BadRequestException({
        code: 'RIDE_PAYMENT_CURRENCY_UNSUPPORTED',
        message: 'Only INR orders are supported',
      });
    }
    const basis =
      String(input?.idempotencyKey || '').trim() ||
      `${String(input?.receipt || '').trim()}|${amountPaise}|INR`;
    const digest = createHash('sha256').update(basis).digest('hex');
    return {
      orderId: `dev_order_${digest.slice(0, 20)}`,
      amountPaise,
      currency: 'INR',
      provider: this.name,
      devMode: true,
    };
  }

  async createRefund(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    const result = await this.delegate.createRefund(input);
    return { ...result, provider: this.name, disclosure: RIDE_DEV_GATEWAY_REFUND_DISCLOSURE };
  }

  verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return this.delegate.verifyWebhook(input);
  }
}

export function resolveRidesPaymentGateway(
  env: NodeJS.ProcessEnv = process.env,
  options: RidePaymentGatewayOptions = {},
): ResolvedRidePaymentGateway {
  const selection = resolveRideGatewayProviderSelection(env);
  if (!selection.ok || !selection.provider) {
    throw rideGatewayUnavailable(selection.reasonCode || 'PAYMENT_PROVIDER_NOT_CONFIGURED', {
      provider: selection.selected || null,
      ...(selection.missingEnv?.length ? { missingEnv: [...selection.missingEnv] } : {}),
    });
  }
  if (selection.provider === 'dev') {
    return {
      key: 'dev',
      provider: new RidesDevPaymentProvider(env),
      providerName: 'rides-dev-gateway',
      gatewayMode: 'dev',
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_GATEWAY_DISCLOSURE,
    };
  }
  const provider = new RazorpayPaymentProvider(env, {
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const live = selection.gatewayMode === 'live';
  return {
    key: 'razorpay',
    provider,
    providerName: provider.name || 'razorpay',
    gatewayMode: live ? 'live' : 'test',
    live,
    devMode: false,
    disclosure: live ? RIDE_LIVE_GATEWAY_DISCLOSURE : RIDE_TEST_GATEWAY_DISCLOSURE,
  };
}

function safeReason(value: unknown): string {
  const text = String(value ?? '').trim();
  return /^[A-Za-z0-9_.:-]{1,100}$/.test(text) ? text : 'PROVIDER_ERROR';
}

@Injectable()
export class RidesPaymentProviderService {
  constructor(@Optional() private readonly options: RidePaymentGatewayOptions = {}) {}

  /** Resolve/validate the configured gateway; throws 503 when fail-closed. */
  describe(env: NodeJS.ProcessEnv = process.env): ResolvedRidePaymentGateway {
    return resolveRidesPaymentGateway(env, this.options);
  }

  assertAvailable(env: NodeJS.ProcessEnv = process.env): ResolvedRidePaymentGateway {
    return this.describe(env);
  }

  /**
   * Create a provider order through the shared PaymentProvider interface.
   * Amount/currency are validated against the server-derived locked charge and
   * provider responses are cross-checked before returning any order metadata.
   */
  async createOrder(input: CreateRideGatewayOrderInput): Promise<RideGatewayOrderResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment order input is required');
    }
    const companyId = String(input.companyId || '').trim();
    const rideId = String(input.rideId || '').trim();
    if (!companyId || !rideId) {
      throw new BadRequestException('companyId and rideId are required');
    }
    const mode = assertOnlineRidePaymentMode(input.mode);
    const amountPaise = Number(input.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive integer paise amount');
    }
    const env = input.env ?? process.env;
    const gateway = this.describe(env);
    const receipt = String(input.receipt || `ride_${rideId}`).trim().slice(0, 40);
    const idempotencyKey =
      String(input.idempotencyKey || '').trim() ||
      `${companyId}|${rideId}|${mode}|${amountPaise}`;
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.notes || {})) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    const providerInput: CreatePaymentOrderInput = {
      amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        companyId,
        rideId,
        mode,
        ...notes,
      },
      idempotencyKey: idempotencyKey.slice(0, 120),
    };

    let result: CreatePaymentOrderResult;
    try {
      result = await gateway.provider.createOrder(providerInput);
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      if (response?.code === 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE') throw error;
      const reason = safeReason(response?.reason || response?.reasonCode || response?.code || 'PROVIDER_ERROR');
      throw rideGatewayUnavailable(reason, {
        provider: gateway.providerName,
        ...(Number.isFinite(Number(response?.providerStatus))
          ? { providerStatus: Number(response.providerStatus) }
          : {}),
      });
    }

    const orderId = String(result?.orderId || '').trim();
    const responseAmount = Number(result?.amountPaise);
    const responseCurrency = String(result?.currency || '').trim().toUpperCase();
    if (!orderId || !Number.isSafeInteger(responseAmount) || responseAmount !== amountPaise || responseCurrency !== 'INR') {
      throw rideGatewayUnavailable('INVALID_ORDER_RESPONSE', { provider: gateway.providerName });
    }

    const checkout =
      gateway.key === 'razorpay'
        ? {
            provider: 'razorpay',
            keyId: String(env?.RAZORPAY_KEY_ID || '').trim(),
            orderId,
            amountPaise,
            currency: 'INR',
          }
        : undefined;

    return {
      provider: gateway.providerName,
      providerOrderId: orderId,
      amountPaise,
      currency: 'INR',
      gatewayMode: gateway.gatewayMode,
      live: gateway.live,
      devMode: gateway.devMode,
      disclosure: gateway.disclosure,
      ...(checkout ? { checkout } : {}),
    };
  }

  /**
   * Create a provider order for a WheelHouse Pass purchase/renewal (Phase
   * 6.1). Amount is server-locked from the pass plan config; notes carry
   * `kind: 'pass'`, company/customer/pass/plan ids so payment webhooks route
   * to the pass engine without a rideId. Production fail-closed on missing
   * gateway credentials; no state is changed on provider failure.
   */
  async createPassOrder(input: CreateRidePassGatewayOrderInput): Promise<RideGatewayOrderResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('pass payment order input is required');
    }
    const companyId = String(input.companyId || '').trim();
    const customerId = String(input.customerId || '').trim();
    const passId = String(input.passId || '').trim();
    const planId = String(input.planId || '').trim();
    if (!companyId || !customerId || !passId || !planId) {
      throw new BadRequestException('companyId, customerId, passId and planId are required');
    }
    const amountPaise = Number(input.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive integer paise amount');
    }
    const env = input.env ?? process.env;
    const gateway = this.describe(env);
    const receipt = String(input.receipt || `pass_${passId}`).trim().slice(0, 40);
    const idempotencyKey =
      String(input.idempotencyKey || '').trim() ||
      `${companyId}|${customerId}|${passId}|${planId}|${amountPaise}`;
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries({
      kind: 'pass',
      companyId,
      customerId,
      passId,
      planId,
      paymentId: String(input.notes?.paymentId ?? '').trim() || undefined,
      ...(input.notes || {}),
    })) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    if (!notes.paymentId && input.notes?.paymentId !== undefined) delete notes.paymentId;

    let result: CreatePaymentOrderResult;
    try {
      result = await gateway.provider.createOrder({
        amountPaise,
        currency: 'INR',
        receipt,
        notes,
        idempotencyKey: idempotencyKey.slice(0, 120),
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      if (response?.code === 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE') throw error;
      const reason = safeReason(
        response?.reason || response?.reasonCode || response?.code || 'PROVIDER_ERROR',
      );
      throw rideGatewayUnavailable(reason, {
        provider: gateway.providerName,
        ...(Number.isFinite(Number(response?.providerStatus))
          ? { providerStatus: Number(response.providerStatus) }
          : {}),
      });
    }

    const orderId = String(result?.orderId || '').trim();
    const responseAmount = Number(result?.amountPaise);
    const responseCurrency = String(result?.currency || '').trim().toUpperCase();
    if (
      !orderId ||
      !Number.isSafeInteger(responseAmount) ||
      responseAmount !== amountPaise ||
      responseCurrency !== 'INR'
    ) {
      throw rideGatewayUnavailable('INVALID_ORDER_RESPONSE', { provider: gateway.providerName });
    }

    const checkout =
      gateway.key === 'razorpay'
        ? {
            provider: 'razorpay',
            keyId: String(env?.RAZORPAY_KEY_ID || '').trim(),
            orderId,
            amountPaise,
            currency: 'INR',
          }
        : undefined;

    return {
      provider: gateway.providerName,
      providerOrderId: orderId,
      amountPaise,
      currency: 'INR',
      gatewayMode: gateway.gatewayMode,
      live: gateway.live,
      devMode: gateway.devMode,
      disclosure: gateway.disclosure,
      ...(checkout ? { checkout } : {}),
    };
  }

  /**
   * Submit a provider refund through the shared PaymentProvider interface
   * (Phase 4.5). Amount/currency are validated server-side; production with no
   * configured gateway fails closed before any state change, and provider
   * failures map to `RIDE_PAYMENT_PROVIDER_UNAVAILABLE`.
   */
  async createRefund(input: CreateRideGatewayRefundInput): Promise<RideGatewayRefundResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment refund input is required');
    }
    const companyId = String(input.companyId || '').trim();
    const rideId = String(input.rideId || '').trim();
    const refundId = String(input.refundId || '').trim();
    const paymentReference = String(input.paymentReference || '').trim();
    if (!companyId || !rideId || !refundId) {
      throw new BadRequestException('companyId, rideId and refundId are required');
    }
    if (!paymentReference) {
      throw new BadRequestException(
        'paymentReference is required to submit a provider refund; no refund state was changed',
      );
    }
    const currency = String(input.currency || 'INR').trim().toUpperCase();
    if (currency !== 'INR') {
      throw new BadRequestException({
        code: 'RIDE_PAYMENT_CURRENCY_UNSUPPORTED',
        message: 'Only INR refunds are supported',
      });
    }
    const amountPaise = Number(input.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive integer paise amount');
    }
    const env = input.env ?? process.env;
    const gateway = this.describe(env);
    const receipt = String(input.receipt || `ride_${rideId}`).trim().slice(0, 40);
    const idempotencyKey =
      String(input.idempotencyKey || '').trim() ||
      `${companyId}|${rideId}|${refundId}|${amountPaise}`;
    const notes: Record<string, string> = {};
    for (const [key, value] of Object.entries({
      companyId,
      rideId,
      refundId,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.notes || {}),
    })) {
      if (value === undefined || value === null) continue;
      notes[String(key).slice(0, 64)] = String(value).slice(0, 256);
    }
    let result: RefundPaymentResult;
    try {
      result = await gateway.provider.createRefund({
        paymentReference,
        amountPaise,
        currency: 'INR',
        receipt,
        notes,
        idempotencyKey: idempotencyKey.slice(0, 120),
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      if (response?.code === 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE') throw error;
      const reason = safeReason(
        response?.reason || response?.reasonCode || response?.code || 'PROVIDER_ERROR',
      );
      throw rideGatewayUnavailable(reason, {
        provider: gateway.providerName,
        ...(Number.isFinite(Number(response?.providerStatus))
          ? { providerStatus: Number(response.providerStatus) }
          : {}),
      });
    }
    const providerRefundId = String(result?.refundId || '').trim();
    const responseAmount = Number(result?.amountPaise);
    const responseCurrency = String(result?.currency || '').trim().toUpperCase();
    const responseStatus = String(result?.status || '').trim().toLowerCase();
    if (
      !providerRefundId ||
      !Number.isSafeInteger(responseAmount) ||
      responseAmount !== amountPaise ||
      responseCurrency !== 'INR' ||
      !['processed', 'pending', 'failed'].includes(responseStatus)
    ) {
      throw rideGatewayUnavailable('INVALID_REFUND_RESPONSE', { provider: gateway.providerName });
    }
    const disclosure =
      gateway.key === 'dev'
        ? RIDE_DEV_GATEWAY_REFUND_DISCLOSURE
        : gateway.live
          ? RIDE_LIVE_GATEWAY_REFUND_DISCLOSURE
          : RIDE_TEST_GATEWAY_REFUND_DISCLOSURE;
    return {
      provider: gateway.providerName,
      providerRefundId,
      paymentReference,
      amountPaise,
      currency: 'INR',
      status: responseStatus as RideGatewayRefundResult['status'],
      gatewayMode: gateway.gatewayMode,
      live: gateway.live,
      devMode: gateway.devMode,
      disclosure,
    };
  }
}
