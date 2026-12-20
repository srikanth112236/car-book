import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';

export const DELIVERY_DEV_UPI_DISCLOSURE =
  'Dev UPI QR adapter: no real payment was collected and no live UPI provider is connected.';
export const DELIVERY_LIVE_UPI_DISCLOSURE =
  'UPI QR created with the configured provider; payment confirmation requires provider verification.';

export const HTTP_UPI_QR_REQUIRED_ENV = [
  'DELIVERY_UPI_QR_BASE_URL',
  'DELIVERY_UPI_QR_API_KEY',
] as const;

export interface UpiQrCreateInput {
  companyId: string;
  jobId: string;
  jobNumber?: string;
  amountPaise: number;
  currency: 'INR';
  reference?: string;
  idempotencyKey?: string;
  expiresInSec?: number;
  now?: Date;
}

export interface UpiQrCreateResult {
  provider: string;
  qrId: string;
  upiUri: string;
  qrPayload: string;
  amountPaise: number;
  currency: string;
  devMode: boolean;
  live: boolean;
  expiresAt: string;
  disclosure: string;
}

export interface UpiQrVerifyInput {
  companyId: string;
  jobId: string;
  amountPaise: number;
  upiRef: string;
  qrId?: string;
  now?: Date;
}

export interface UpiQrVerifyResult {
  verified: boolean;
  provider: string;
  upiRef: string;
  amountPaise: number;
  paidAt: string;
  devMode: boolean;
  live: boolean;
  disclosure: string;
}

export interface UpiQrAdapter {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  createQr(input: UpiQrCreateInput): Promise<UpiQrCreateResult>;
  verifyPayment(input: UpiQrVerifyInput): Promise<UpiQrVerifyResult>;
}

export interface HttpUpiQrConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type UpiFetch = (url: string, init?: any) => Promise<any>;
type UpiFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function placeholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('dev-secret')
  );
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Validates generic HTTP UPI QR provider config (Chunk 8.1); production requires HTTPS. */
export function validateHttpUpiQrConfig(
  env: NodeJS.ProcessEnv = process.env,
): HttpUpiQrConfigValidation {
  const values: Record<string, string> = {
    DELIVERY_UPI_QR_BASE_URL: clean(env.DELIVERY_UPI_QR_BASE_URL),
    DELIVERY_UPI_QR_API_KEY: clean(env.DELIVERY_UPI_QR_API_KEY),
  };
  const missingEnv = HTTP_UPI_QR_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) {
    return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (placeholder(values.DELIVERY_UPI_QR_API_KEY)) {
    return { ok: false, missingEnv: [], reason: 'UPI_QR_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(values.DELIVERY_UPI_QR_BASE_URL);
  if (!parsed) return { ok: false, missingEnv: [], reason: 'UPI_QR_INVALID_BASE_URL' };
  if (isProduction(env) && parsed.protocol !== 'https:') {
    return { ok: false, missingEnv: [], reason: 'UPI_QR_INSECURE_BASE_URL_IN_PRODUCTION' };
  }
  return { ok: true, missingEnv: [] };
}

function upiUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'UPI_QR_UNAVAILABLE',
    provider: 'upi_qr',
    reason,
    message: 'UPI QR provider is unavailable; no COD payment state was changed',
    ...extra,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

function validUpiRef(value: unknown): string {
  const ref = String(value ?? '').trim();
  if (!/^[A-Za-z0-9._:@/-]{4,120}$/.test(ref)) {
    throw new BadRequestException({
      code: 'COD_UPI_REF_INVALID',
      message: 'upiRef must be 4-120 characters (letters, digits, . _ : @ / -)',
    });
  }
  return ref;
}

/**
 * Deterministic dev UPI QR fallback adapter. Never selected in production.
 * Returns a deterministic UPI URI/payload and verifies references locally so
 * COD fallback flows are testable without claiming a real payment.
 */
export class DevUpiQrAdapter implements UpiQrAdapter {
  readonly name = 'dev-upi-qr';
  readonly live = false;
  readonly devMode = true;

  async createQr(input: UpiQrCreateInput): Promise<UpiQrCreateResult> {
    const amountPaise = Math.round(Number(input.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'COD_AMOUNT_INVALID', message: 'amountPaise must be positive' });
    }
    const basis = input.idempotencyKey || `${input.companyId}:${input.jobId}:${amountPaise}`;
    const digest = createHash('sha256').update(basis).digest('hex').slice(0, 16);
    const qrId = `devqr_${digest}`;
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const ttlSec = Math.max(60, Math.min(3600, Math.trunc(Number(input.expiresInSec) || 900)));
    const amount = (amountPaise / 100).toFixed(2);
    const tr = input.reference
      ? encodeURIComponent(String(input.reference).slice(0, 60))
      : qrId;
    const upiUri = `upi://pay?pa=wheelhouse.dev@upi&pn=WheelHouse&am=${amount}&cu=INR&tr=${tr}`;
    return {
      provider: this.name,
      qrId,
      upiUri,
      qrPayload: upiUri,
      amountPaise,
      currency: 'INR',
      devMode: true,
      live: false,
      expiresAt: new Date(now.getTime() + ttlSec * 1000).toISOString(),
      disclosure: DELIVERY_DEV_UPI_DISCLOSURE,
    };
  }

  async verifyPayment(input: UpiQrVerifyInput): Promise<UpiQrVerifyResult> {
    const upiRef = validUpiRef(input.upiRef);
    const amountPaise = Math.round(Number(input.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'COD_AMOUNT_INVALID', message: 'amountPaise must be positive' });
    }
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    return {
      verified: true,
      provider: this.name,
      upiRef,
      amountPaise,
      paidAt: now.toISOString(),
      devMode: true,
      live: false,
      disclosure: DELIVERY_DEV_UPI_DISCLOSURE,
    };
  }
}

/**
 * Locked-box integration note: live UPI QR provider support (Chunk 8.1) uses
 * the generic HTTP contract below and fails closed on errors/timeouts/invalid
 * responses. Provider credentials are never logged; raw UPI references are
 * only accepted from validated COD input and returned with the verification.
 */
export class HttpUpiQrAdapter implements UpiQrAdapter {
  readonly name = 'http-upi-qr';
  readonly live: boolean;
  readonly devMode = false;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: UpiFetch | null;
  private readonly validation: HttpUpiQrConfigValidation;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: { fetchImpl?: UpiFetch } = {},
  ) {
    this.baseUrl = clean(env.DELIVERY_UPI_QR_BASE_URL).replace(/\/+$/, '');
    this.apiKey = clean(env.DELIVERY_UPI_QR_API_KEY);
    this.validation = validateHttpUpiQrConfig(env);
    this.live = this.validation.ok;
    const rawTimeout = Number(env.DELIVERY_UPI_QR_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : 15000;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw upiUnavailable(this.validation.reason || 'UPI_QR_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
        code: 'UPI_QR_UNAVAILABLE',
      });
    }
  }

  private async request(path: string, body: Record<string, any>, idempotencyKey?: string): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw upiUnavailable('FETCH_UNAVAILABLE');
    const serialized = JSON.stringify(body);
    const key =
      clean(idempotencyKey).slice(0, 120) ||
      `upi_${createHash('sha256').update(serialized).digest('hex').slice(0, 24)}`;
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
      })) as UpiFetchResponse;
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
        throw upiUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(data?.error?.code ?? data?.error?.reason ?? data?.code)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw upiUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw upiUnavailable('TIMEOUT');
      throw upiUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async createQr(input: UpiQrCreateInput): Promise<UpiQrCreateResult> {
    this.assertConfigured();
    const amountPaise = Math.round(Number(input?.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'COD_AMOUNT_INVALID', message: 'amountPaise must be positive' });
    }
    if (String(input?.currency || '').toUpperCase() !== 'INR') {
      throw new BadRequestException({ code: 'COD_AMOUNT_INVALID', message: 'Only INR UPI QR is supported' });
    }
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const expiresInSec = Math.max(60, Math.min(3600, Math.trunc(Number(input.expiresInSec) || 900)));
    const data = await this.request(
      '/upi/qr',
      {
        companyId: clean(input.companyId),
        jobId: clean(input.jobId),
        ...(input.jobNumber ? { jobNumber: clean(input.jobNumber) } : {}),
        amountPaise,
        currency: 'INR',
        ...(input.reference ? { reference: clean(input.reference) } : {}),
        expiresInSec,
      },
      input.idempotencyKey,
    );
    const qrId = clean(data.qrId ?? data.id);
    const upiUri = clean(data.upiUri ?? data.upi_uri ?? data.qrPayload);
    const qrPayload = clean(data.qrPayload ?? data.qr_payload ?? upiUri);
    const responseAmount = data.amountPaise === undefined ? amountPaise : Number(data.amountPaise);
    const responseCurrency = clean(data.currency || 'INR').toUpperCase();
    if (
      !qrId ||
      !upiUri ||
      !Number.isFinite(responseAmount) ||
      responseAmount !== amountPaise ||
      responseCurrency !== 'INR'
    ) {
      throw upiUnavailable('INVALID_QR_RESPONSE');
    }
    let expiresAt = new Date(now.getTime() + expiresInSec * 1000);
    if (data.expiresAt) {
      const parsed = new Date(String(data.expiresAt));
      if (!Number.isFinite(parsed.getTime())) throw upiUnavailable('INVALID_QR_RESPONSE');
      expiresAt = parsed;
    }
    return {
      provider: clean(data.provider) || this.name,
      qrId,
      upiUri,
      qrPayload: qrPayload || upiUri,
      amountPaise,
      currency: 'INR',
      devMode: false,
      live: true,
      expiresAt: expiresAt.toISOString(),
      disclosure: DELIVERY_LIVE_UPI_DISCLOSURE,
    };
  }

  async verifyPayment(input: UpiQrVerifyInput): Promise<UpiQrVerifyResult> {
    this.assertConfigured();
    const upiRef = validUpiRef(input?.upiRef);
    const amountPaise = Math.round(Number(input?.amountPaise));
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      throw new BadRequestException({ code: 'COD_AMOUNT_INVALID', message: 'amountPaise must be positive' });
    }
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const data = await this.request('/upi/verify', {
      companyId: clean(input.companyId),
      jobId: clean(input.jobId),
      amountPaise,
      currency: 'INR',
      upiRef,
      ...(input.qrId ? { qrId: clean(input.qrId) } : {}),
    });
    if (typeof data.verified !== 'boolean') throw upiUnavailable('INVALID_VERIFY_RESPONSE');
    const responseAmount =
      data.amountPaise === undefined ? amountPaise : Math.round(Number(data.amountPaise));
    if (!Number.isFinite(responseAmount)) throw upiUnavailable('INVALID_VERIFY_RESPONSE');
    if (data.verified === true && responseAmount !== amountPaise) {
      throw upiUnavailable('AMOUNT_MISMATCH', { expectedPaise: amountPaise, actualPaise: responseAmount });
    }
    const responseRef = clean(data.upiRef ?? data.upi_ref) || upiRef;
    if (data.verified === true && responseRef !== upiRef) {
      throw upiUnavailable('UPI_REF_MISMATCH');
    }
    const paidAtRaw = clean(data.paidAt ?? data.paid_at);
    const paidAt = paidAtRaw && Number.isFinite(new Date(paidAtRaw).getTime()) ? new Date(paidAtRaw).toISOString() : now.toISOString();
    return {
      verified: data.verified,
      provider: clean(data.provider) || this.name,
      upiRef: responseRef,
      amountPaise: responseAmount,
      paidAt,
      devMode: false,
      live: true,
      disclosure: DELIVERY_LIVE_UPI_DISCLOSURE,
    };
  }
}

/**
 * Production / unsupported provider adapter: always fails closed (503
 * UPI_QR_UNAVAILABLE).
 */
export class UnavailableUpiQrAdapter implements UpiQrAdapter {
  readonly name = 'unavailable-upi-qr';
  readonly live = false;
  readonly devMode = false;

  constructor(private readonly reason = 'LIVE_UPI_QR_NOT_IMPLEMENTED') {}

  private fail(): never {
    throw new ServiceUnavailableException({
      code: 'UPI_QR_UNAVAILABLE',
      message:
        'Live UPI QR fallback provider is not configured; UPI QR collection is unavailable',
      reason: this.reason,
    });
  }

  async createQr(_input: UpiQrCreateInput): Promise<UpiQrCreateResult> {
    this.fail();
  }

  async verifyPayment(_input: UpiQrVerifyInput): Promise<UpiQrVerifyResult> {
    this.fail();
  }
}

export function resolveUpiQrAdapter(env: NodeJS.ProcessEnv = process.env): UpiQrAdapter {
  const provider = String(env?.DELIVERY_UPI_QR_PROVIDER || 'dev')
    .trim()
    .toLowerCase();
  const production = isProduction(env);
  if (provider === 'http' || provider === 'provider') {
    const validation = validateHttpUpiQrConfig(env);
    if (validation.ok) return new HttpUpiQrAdapter(env);
    return new UnavailableUpiQrAdapter(validation.reason || 'UPI_QR_PROVIDER_NOT_CONFIGURED');
  }
  if (provider === 'dev' || provider === 'noop') {
    if (production) return new UnavailableUpiQrAdapter('DEV_ADAPTER_DISABLED_IN_PRODUCTION');
    return new DevUpiQrAdapter();
  }
  return new UnavailableUpiQrAdapter(`UNSUPPORTED_PROVIDER:${provider}`);
}
