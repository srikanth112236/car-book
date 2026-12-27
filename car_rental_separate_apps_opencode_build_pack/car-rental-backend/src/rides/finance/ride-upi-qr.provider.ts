import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { RIDE_DEV_UPI_QR_DISCLOSURE } from './ride-payment.rules';
import {
  RIDE_UPI_QR_LIVE_DISCLOSURE,
  resolveRideUpiQrProviderSelection,
  resolveRideUpiQrTimeoutMs,
  resolveRideUpiQrTtlSeconds,
  validateRideUpiQrHttpConfig,
  validateRideUpiQrPayloadBinding,
} from './ride-upi-qr.rules';

/**
 * Local Rides company dynamic UPI QR provider adapters (Phase 4.2).
 *
 * - Dev adapter: deterministic no-op, explicitly labelled no real payment; only
 *   selectable outside production.
 * - HTTP adapter: configured via RIDES_UPI_QR_PROVIDER=http +
 *   RIDES_UPI_QR_BASE_URL (HTTPS required except non-prod localhost) +
 *   RIDES_UPI_QR_API_KEY + RIDES_UPI_QR_TIMEOUT_MS; fails closed on missing
 *   credentials, insecure URLs, provider errors/timeouts or unbound payloads.
 *
 * QR payloads must bind ride id + locked amount + TTL; provider secrets are
 * never logged or returned.
 */

export type RideUpiQrFetch = (url: string, init?: any) => Promise<any>;

type RideUpiQrFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

export interface RideUpiQrProviderOptions {
  fetchImpl?: RideUpiQrFetch;
}

export interface RideUpiQrCreateInput {
  companyId: string;
  rideId: string;
  amountPaise: number;
  currency?: 'INR';
  ttlSeconds?: number;
  expiresInSec?: number;
  idempotencyKey?: string;
  reference?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideUpiQrProviderResult {
  provider: string;
  qrId: string;
  upiUri: string;
  qrPayload: string;
  amountPaise: number;
  currency: 'INR';
  expiresAt: string;
  createdAt?: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface RideUpiQrExpireInput {
  companyId: string;
  rideId: string;
  qrId: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideUpiQrExpireResult {
  provider: string;
  qrId: string;
  expired: boolean;
  expiredAt: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface RideUpiQrAdapter {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  createQr(input: RideUpiQrCreateInput): Promise<RideUpiQrProviderResult>;
  expireQr(input: RideUpiQrExpireInput): Promise<RideUpiQrExpireResult>;
}

export interface ResolvedRideUpiQrProvider {
  adapter: RideUpiQrAdapter;
  providerName: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime()) : new Date();
}

function rideQrUnavailable(
  reasonCode: string,
  detail: Record<string, any> = {},
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
    reasonCode: reasonCode || 'UPI_QR_PROVIDER_NOT_CONFIGURED',
    message: 'Company UPI QR provider is unavailable; no QR was created',
    ...detail,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

function validateCreateInput(input: RideUpiQrCreateInput): {
  companyId: string;
  rideId: string;
  amountPaise: number;
  currency: 'INR';
  now: Date;
  ttlSeconds: number;
  expiresAt: Date;
} {
  const companyId = clean(input?.companyId);
  const rideId = clean(input?.rideId);
  if (!companyId || !rideId) throw new BadRequestException('companyId and rideId are required');
  const amountPaise = Number(input?.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException('amountPaise must be a positive integer paise amount');
  }
  if (String(input?.currency || 'INR').trim().toUpperCase() !== 'INR') {
    throw new BadRequestException('Only INR UPI QR is supported');
  }
  const now = normalizeNow(input?.now);
  const env = input?.env ?? process.env;
  const ttlSeconds = resolveRideUpiQrTtlSeconds(
    env,
    input?.ttlSeconds !== undefined ? input.ttlSeconds : input?.expiresInSec,
  );
  return {
    companyId,
    rideId,
    amountPaise,
    currency: 'INR',
    now,
    ttlSeconds,
    expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
  };
}

/**
 * Deterministic dev company UPI QR adapter (non-production only). It never
 * marks a payment paid; confirmation still requires the verified hook.
 */
export class RidesDevUpiQrAdapter implements RideUpiQrAdapter {
  readonly name = 'dev-upi-qr';
  readonly live = false;
  readonly devMode = true;

  async createQr(input: RideUpiQrCreateInput): Promise<RideUpiQrProviderResult> {
    const { companyId, rideId, amountPaise, now, expiresAt } = validateCreateInput(input);
    const digest = createHash('sha256')
      .update(`${companyId}|${rideId}|${amountPaise}|${expiresAt.getTime()}`)
      .digest('hex');
    const qrId = `rqr_${digest.slice(0, 16)}`;
    const env = input.env ?? process.env;
    const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
    const configuredVpa = String(env.MERCHANT_UPI_VPA || '').trim();
    if (isProd && !configuredVpa) {
      throw new ServiceUnavailableException('MERCHANT_UPI_VPA is not configured');
    }
    const merchantVpa = configuredVpa || 'kwiqdo@upi';
    const amount = (amountPaise / 100).toFixed(2);
    const upiUri = `upi://pay?pa=${encodeURIComponent(merchantVpa)}&pn=Kwiqdo&am=${amount}&cu=INR&tr=${encodeURIComponent(rideId)}`;
    return {
      provider: this.name,
      qrId,
      upiUri,
      qrPayload: upiUri,
      amountPaise,
      currency: 'INR',
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
    };
  }

  async expireQr(input: RideUpiQrExpireInput): Promise<RideUpiQrExpireResult> {
    const qrId = clean(input?.qrId);
    if (!clean(input?.companyId) || !clean(input?.rideId) || !qrId) {
      throw new BadRequestException('companyId, rideId and qrId are required');
    }
    const now = normalizeNow(input?.now);
    return {
      provider: this.name,
      qrId,
      expired: true,
      expiredAt: now.toISOString(),
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
    };
  }
}

export class HTTPRidesUpiQrAdapter implements RideUpiQrAdapter {
  readonly name = 'http-upi-qr';
  readonly live: boolean;
  readonly devMode = false;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: RideUpiQrFetch | null;
  private readonly validation: ReturnType<typeof validateRideUpiQrHttpConfig>;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: RideUpiQrProviderOptions = {},
  ) {
    this.validation = validateRideUpiQrHttpConfig(env);
    this.live = this.validation.ok;
    this.baseUrl = clean(env?.RIDES_UPI_QR_BASE_URL).replace(/\/+$/, '');
    this.apiKey = clean(env?.RIDES_UPI_QR_API_KEY);
    this.timeoutMs = resolveRideUpiQrTimeoutMs(env);
    this.fetchImpl =
      options.fetchImpl ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw rideQrUnavailable(this.validation.reason || 'UPI_QR_PROVIDER_NOT_CONFIGURED', {
        ...(this.validation.missingEnv?.length ? { missingEnv: [...this.validation.missingEnv] } : {}),
      });
    }
  }

  private async request(
    path: string,
    body: Record<string, any>,
    idempotencyKey?: string,
    allowEmpty = false,
  ): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw rideQrUnavailable('UPI_QR_FETCH_UNAVAILABLE');
    const serialized = JSON.stringify(body);
    const key =
      clean(idempotencyKey).slice(0, 120) ||
      `ride_qr_${createHash('sha256').update(serialized).digest('hex').slice(0, 24)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
          'x-idempotency-key': key,
        },
        body: serialized,
        signal: controller.signal,
      })) as RideUpiQrFetchResponse;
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
        throw rideQrUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(
            data?.error?.code ?? data?.error?.reason ?? data?.code,
          )}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (data === null && allowEmpty) return {};
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw rideQrUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw rideQrUnavailable('UPI_QR_TIMEOUT');
      throw rideQrUnavailable('UPI_QR_NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async createQr(input: RideUpiQrCreateInput): Promise<RideUpiQrProviderResult> {
    this.assertConfigured();
    const { companyId, rideId, amountPaise, now, ttlSeconds, expiresAt } = validateCreateInput(input);
    const idempotencyKey =
      clean(input?.idempotencyKey) ||
      `ride_qr:${companyId}:${rideId}:${amountPaise}:${expiresAt.getTime()}`;
    const data = await this.request(
      '/upi/qr',
      {
        companyId,
        rideId,
        amountPaise,
        currency: 'INR',
        reference: clean(input?.reference) || rideId,
        expiresInSec: ttlSeconds,
        expiresAt: expiresAt.toISOString(),
      },
      idempotencyKey,
    );
    const qrId = clean(data.qrId ?? data.id);
    const upiUri = clean(data.upiUri ?? data.upi_uri ?? data.qrPayload);
    const qrPayload = clean(data.qrPayload ?? data.qr_payload ?? upiUri);
    const responseAmount = data.amountPaise === undefined ? amountPaise : Number(data.amountPaise);
    const responseCurrency = clean(data.currency || 'INR').toUpperCase();
    if (data.rideId !== undefined && clean(data.rideId) !== rideId) {
      throw rideQrUnavailable('INVALID_QR_RESPONSE', { reason: 'QR_RIDE_ID_MISMATCH' });
    }
    if (
      !qrId ||
      !upiUri ||
      !qrPayload ||
      !Number.isFinite(responseAmount) ||
      responseAmount !== amountPaise ||
      responseCurrency !== 'INR'
    ) {
      throw rideQrUnavailable('INVALID_QR_RESPONSE');
    }
    let resolvedExpiry = expiresAt;
    if (data.expiresAt !== undefined && data.expiresAt !== null && clean(data.expiresAt)) {
      const parsed = new Date(String(data.expiresAt));
      if (!Number.isFinite(parsed.getTime())) {
        throw rideQrUnavailable('INVALID_QR_RESPONSE', { reason: 'QR_EXPIRY_INVALID' });
      }
      // Never allow a provider response to extend beyond our requested TTL.
      resolvedExpiry = parsed.getTime() < expiresAt.getTime() ? parsed : expiresAt;
    }
    if (resolvedExpiry.getTime() <= now.getTime()) {
      throw rideQrUnavailable('INVALID_QR_RESPONSE', { reason: 'QR_EXPIRY_IN_PAST' });
    }
    const binding = validateRideUpiQrPayloadBinding({
      rideId,
      amountPaise,
      currency: 'INR',
      upiUri,
      qrPayload,
    });
    if (!binding.ok) {
      throw rideQrUnavailable('QR_PAYLOAD_NOT_BOUND', {
        reason: binding.reason,
      });
    }
    return {
      provider: clean(data.provider) || this.name,
      qrId,
      upiUri,
      qrPayload,
      amountPaise: responseAmount,
      currency: 'INR',
      expiresAt: resolvedExpiry.toISOString(),
      createdAt: now.toISOString(),
      live: true,
      devMode: false,
      disclosure: RIDE_UPI_QR_LIVE_DISCLOSURE,
    };
  }

  async expireQr(input: RideUpiQrExpireInput): Promise<RideUpiQrExpireResult> {
    this.assertConfigured();
    const companyId = clean(input?.companyId);
    const rideId = clean(input?.rideId);
    const qrId = clean(input?.qrId);
    if (!companyId || !rideId || !qrId) {
      throw new BadRequestException('companyId, rideId and qrId are required');
    }
    const now = normalizeNow(input?.now);
    const data = await this.request(
      `/upi/qr/${encodeURIComponent(qrId)}/expire`,
      { companyId, rideId, qrId },
      `ride_qr_expire:${companyId}:${rideId}:${qrId}`,
      true,
    );
    if (data && data.expired === false) {
      throw rideQrUnavailable('QR_EXPIRE_REJECTED');
    }
    return {
      provider: clean(data?.provider) || this.name,
      qrId,
      expired: true,
      expiredAt: now.toISOString(),
      live: true,
      devMode: false,
      disclosure: RIDE_UPI_QR_LIVE_DISCLOSURE,
    };
  }
}

export function resolveRidesUpiQrProvider(
  env: NodeJS.ProcessEnv = process.env,
  options: RideUpiQrProviderOptions = {},
): ResolvedRideUpiQrProvider {
  const selection = resolveRideUpiQrProviderSelection(env);
  if (!selection.ok || !selection.provider) {
    throw rideQrUnavailable(selection.reasonCode || 'UPI_QR_PROVIDER_NOT_CONFIGURED', {
      provider: selection.selected || null,
      ...(selection.missingEnv?.length ? { missingEnv: [...selection.missingEnv] } : {}),
    });
  }
  if (selection.provider === 'dev') {
    return {
      adapter: new RidesDevUpiQrAdapter(),
      providerName: 'dev-upi-qr',
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
    };
  }
  const adapter = new HTTPRidesUpiQrAdapter(env, options);
  return {
    adapter,
    providerName: adapter.name,
    live: adapter.live,
    devMode: false,
    disclosure: RIDE_UPI_QR_LIVE_DISCLOSURE,
  };
}

@Injectable()
export class RidesUpiQrProviderService {
  constructor(@Optional() private readonly options: RideUpiQrProviderOptions = {}) {}

  describe(env: NodeJS.ProcessEnv = process.env): ResolvedRideUpiQrProvider {
    return resolveRidesUpiQrProvider(env, this.options);
  }

  assertAvailable(env: NodeJS.ProcessEnv = process.env): ResolvedRideUpiQrProvider {
    return this.describe(env);
  }

  async createQr(input: RideUpiQrCreateInput): Promise<RideUpiQrProviderResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('QR create input is required');
    }
    const env = input.env ?? process.env;
    const resolved = this.describe(env);
    let result: RideUpiQrProviderResult;
    try {
      result = await resolved.adapter.createQr({ ...input, env });
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      throw rideQrUnavailable('UPI_QR_PROVIDER_ERROR');
    }
    const binding = validateRideUpiQrPayloadBinding({
      rideId: input.rideId,
      amountPaise: input.amountPaise,
      currency: result.currency,
      upiUri: result.upiUri,
      qrPayload: result.qrPayload,
    });
    if (!binding.ok) {
      throw rideQrUnavailable('QR_PAYLOAD_NOT_BOUND', { reason: binding.reason });
    }
    return {
      ...result,
      provider: result.provider || resolved.providerName,
      live: result.live === true && resolved.live,
      devMode: result.devMode === true || resolved.devMode,
      disclosure: result.disclosure || resolved.disclosure,
    };
  }

  async expireQr(input: RideUpiQrExpireInput): Promise<RideUpiQrExpireResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('QR expire input is required');
    }
    const env = input.env ?? process.env;
    const resolved = this.describe(env);
    try {
      return await resolved.adapter.expireQr({ ...input, env });
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      throw rideQrUnavailable('UPI_QR_PROVIDER_ERROR');
    }
  }
}
