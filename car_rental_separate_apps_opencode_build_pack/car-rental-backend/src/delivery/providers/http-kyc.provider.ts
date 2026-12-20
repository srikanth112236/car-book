import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createHash,
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import {
  KycProvider,
  VerifyDocumentInput,
  VerifyDocumentResult,
  VerifySelfieInput,
  VerifySelfieResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

export const DELIVERY_HTTP_KYC_DEFAULT_TIMEOUT_MS = 15000;
export const DELIVERY_HTTP_KYC_WEBHOOK_TOLERANCE_SEC = 300;

export const HTTP_KYC_REQUIRED_ENV = [
  'DELIVERY_KYC_API_KEY',
  'DELIVERY_KYC_BASE_URL',
  'DELIVERY_KYC_WEBHOOK_SECRET',
] as const;

export interface HttpKycConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type KycFetch = (url: string, init?: any) => Promise<any>;
type KycFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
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

/**
 * Validates generic HTTP KYC provider configuration (Chunk 8.2) without
 * making external calls. Production requires HTTPS base URL and non-placeholder
 * API/webhook secrets.
 */
export function validateHttpKycConfig(env: NodeJS.ProcessEnv = process.env): HttpKycConfigValidation {
  const values: Record<string, string> = {
    DELIVERY_KYC_API_KEY: clean(env?.DELIVERY_KYC_API_KEY),
    DELIVERY_KYC_BASE_URL: clean(env?.DELIVERY_KYC_BASE_URL),
    DELIVERY_KYC_WEBHOOK_SECRET: clean(env?.DELIVERY_KYC_WEBHOOK_SECRET),
  };
  const missingEnv = HTTP_KYC_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) {
    return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (placeholder(values.DELIVERY_KYC_API_KEY) || placeholder(values.DELIVERY_KYC_WEBHOOK_SECRET)) {
    return { ok: false, missingEnv: [], reason: 'KYC_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(values.DELIVERY_KYC_BASE_URL);
  if (!parsed) {
    return { ok: false, missingEnv: [], reason: 'KYC_INVALID_BASE_URL' };
  }
  const production = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (production && parsed.protocol !== 'https:') {
    return { ok: false, missingEnv: [], reason: 'KYC_INSECURE_BASE_URL_IN_PRODUCTION' };
  }
  return { ok: true, missingEnv: [] };
}

function kycUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'KYC_PROVIDER_UNAVAILABLE',
    provider: 'kyc',
    reason,
    message: 'KYC provider is unavailable; no verification result was applied',
    ...extra,
  });
}

function safeCode(value: unknown): string | undefined {
  const text = clean(value);
  if (!text) return undefined;
  return /^[A-Za-z0-9_.:-]{1,120}$/.test(text) ? text : 'KYC_PROVIDER_REASON';
}

function normalizeStatus(value: unknown): 'verified' | 'rejected' | 'manual_review' | undefined {
  const status = clean(value).toLowerCase();
  if (['verified', 'approved', 'valid'].includes(status)) return 'verified';
  if (['rejected', 'failed', 'invalid', 'denied'].includes(status)) return 'rejected';
  if (['manual_review', 'manual', 'pending', 'under_review', 'review'].includes(status)) return 'manual_review';
  return undefined;
}

/**
 * Generic live HTTP KYC/KYB/RC/insurance/PUC provider adapter (Chunk 8.2).
 *
 * Calls the configured provider over HTTP(S) with bearer auth and strict
 * response validation; production fails closed unless a valid HTTPS base URL
 * and non-placeholder API/webhook secrets are present. Raw document numbers
 * are sent only in the verification request body and never logged/stored.
 */
export class HttpKycProvider implements KycProvider {
  readonly name = 'kyc-provider';
  readonly live: boolean;
  readonly devMode = false;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly webhookSecret: string;
  private readonly timeoutMs: number;
  private readonly webhookToleranceSec: number;
  private readonly fetchImpl: KycFetch | null;
  private readonly validation: HttpKycConfigValidation;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: { fetchImpl?: KycFetch } = {},
  ) {
    this.apiKey = clean(env?.DELIVERY_KYC_API_KEY);
    this.baseUrl = clean(env?.DELIVERY_KYC_BASE_URL).replace(/\/+$/, '');
    this.webhookSecret = clean(env?.DELIVERY_KYC_WEBHOOK_SECRET);
    this.validation = validateHttpKycConfig(env);
    this.live = this.validation.ok;
    const rawTimeout = Number(env?.DELIVERY_KYC_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : DELIVERY_HTTP_KYC_DEFAULT_TIMEOUT_MS;
    const rawTolerance = Number(env?.DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC);
    this.webhookToleranceSec = Number.isFinite(rawTolerance)
      ? Math.min(3600, Math.max(30, Math.trunc(rawTolerance)))
      : DELIVERY_HTTP_KYC_WEBHOOK_TOLERANCE_SEC;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_NOT_CONFIGURED',
        provider: 'kyc',
        reason: this.validation.reason || 'KYC_NOT_CONFIGURED',
        missingEnv: this.validation.missingEnv,
        message: 'KYC provider is not configured with valid credentials',
      });
    }
  }

  private async request(path: string, body: Record<string, any>): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw kycUnavailable('FETCH_UNAVAILABLE');
    const serialized = JSON.stringify(body);
    const requestId = `kyc_${createHash('sha256').update(serialized).digest('hex').slice(0, 24)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
          'x-idempotency-key': requestId,
        },
        body: serialized,
        signal: controller.signal,
      })) as KycFetchResponse;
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
        throw kycUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeCode(data?.error?.code ?? data?.error?.reason ?? data?.code) || 'PROVIDER_REJECTED'}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw kycUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw kycUnavailable('TIMEOUT');
      throw kycUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async verifyDocument(input: VerifyDocumentInput): Promise<VerifyDocumentResult> {
    this.assertConfigured();
    const riderId = clean(input?.riderId);
    const documentType = clean(input?.documentType);
    const documentNumber = clean(input?.documentNumber);
    const documentRef = clean(input?.documentRef);
    const existingReference = clean(input?.providerReference);
    if (!riderId || !documentType || (!documentNumber && !documentRef && !existingReference)) {
      throw new BadRequestException({
        code: 'KYC_VERIFY_INPUT_INVALID',
        message: 'riderId, documentType and a document reference are required',
      });
    }
    const data = await this.request('/verify/document', {
      riderId,
      documentType,
      ...(documentNumber ? { documentNumber } : {}),
      ...(documentRef ? { documentRef } : {}),
      ...(existingReference ? { providerReference: existingReference } : {}),
    });
    const status = normalizeStatus(data.status) ?? normalizeStatus(data.result);
    if (!status) throw kycUnavailable('INVALID_PROVIDER_RESPONSE');
    const reasonCode = safeCode(data.reasonCode ?? data.reason_code ?? data.reason ?? data.code);
    const providerReference =
      clean(data.providerReference ?? data.provider_reference ?? data.reference ?? data.id).slice(0, 120) ||
      existingReference ||
      undefined;
    return {
      status,
      provider: clean(data.provider) || this.name,
      ...(reasonCode ? { reasonCode } : {}),
      checkedAt: new Date().toISOString(),
      devMode: false,
      ...(status === 'manual_review' ? { manualReview: true } : {}),
      ...(providerReference ? { providerReference } : {}),
    };
  }

  async verifySelfie(input: VerifySelfieInput): Promise<VerifySelfieResult> {
    this.assertConfigured();
    const riderId = clean(input?.riderId);
    const selfieReference = clean(input?.selfieReference);
    const challengeNonce = clean(input?.challengeNonce);
    if (!riderId || !selfieReference || !challengeNonce) {
      throw new BadRequestException({
        code: 'KYC_SELFIE_INPUT_INVALID',
        message: 'riderId, selfieReference and challengeNonce are required',
      });
    }
    const data = await this.request('/verify/selfie', {
      riderId,
      selfieReference,
      challengeNonce,
      ...(input?.deviceId ? { deviceId: clean(input.deviceId) } : {}),
    });
    const status = normalizeStatus(data.status) ?? normalizeStatus(data.result);
    if (!status) throw kycUnavailable('INVALID_PROVIDER_RESPONSE');
    if (typeof data.verified === 'boolean' && status === 'verified' && data.verified !== true) {
      throw kycUnavailable('INVALID_PROVIDER_RESPONSE');
    }
    if (typeof data.verified === 'boolean' && status === 'rejected' && data.verified !== false) {
      throw kycUnavailable('INVALID_PROVIDER_RESPONSE');
    }
    const reasonCode = safeCode(data.reasonCode ?? data.reason_code ?? data.reason ?? data.code);
    const providerReference = clean(
      data.providerReference ?? data.provider_reference ?? data.reference ?? data.id,
    ).slice(0, 120);
    return {
      verified: status === 'verified',
      status,
      provider: clean(data.provider) || this.name,
      ...(reasonCode ? { reasonCode } : {}),
      checkedAt: new Date().toISOString(),
      devMode: false,
      ...(status === 'manual_review' ? { manualReview: true } : {}),
      ...(providerReference ? { providerReference } : {}),
    };
  }

  /** Test/helper: sign a raw webhook body with the configured webhook secret. */
  signWebhook(rawBody: string | Buffer, timestamp: string): string {
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
    return createHmac('sha256', this.webhookSecret).update(`${timestamp}.${body}`).digest('hex');
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    this.assertConfigured();
    const signature = clean(input?.signature).toLowerCase();
    const timestamp = clean(input?.timestamp);
    if (!signature || !timestamp) return { valid: false, reason: 'MISSING_SIGNATURE_HEADERS' };
    const ts = Number(timestamp);
    const nowSec = Date.now() / 1000;
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > this.webhookToleranceSec) {
      return { valid: false, reason: 'STALE_TIMESTAMP' };
    }
    const body = Buffer.isBuffer(input?.rawBody) ? input.rawBody.toString('utf8') : String(input?.rawBody ?? '');
    const expected = this.signWebhook(body, timestamp);
    const expectedBuf = Buffer.from(expected, 'utf8');
    const givenBuf = Buffer.from(signature, 'utf8');
    if (expectedBuf.length !== givenBuf.length || !timingSafeEqual(expectedBuf, givenBuf)) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {};
    } catch {
      parsed = {};
    }
    const eventId =
      clean(input?.eventId) ||
      clean(parsed.id) ||
      clean(parsed.eventId) ||
      `kyc_evt_${createHash('sha256').update(body).digest('hex').slice(0, 24)}`;
    const type = clean(parsed.type ?? parsed.event ?? 'kyc.webhook').toLowerCase();
    return { valid: true, eventId, type };
  }
}
