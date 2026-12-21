import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_LINKED_ACCOUNT_METHODS,
  type RideKycStatus,
  type RideLinkedAccountMethod,
  type RideLinkedAccountStatus,
} from '../contracts/ride-domain';
import {
  deriveRideLinkedAccountStatus,
  normalizeRideKycStatus,
} from './ride-linked-account.rules';
import {
  RIDE_PAYOUT_DEV_DISCLOSURE,
  RIDE_PAYOUT_LIVE_DISCLOSURE,
  resolveRidePayoutProviderSelection,
  resolveRidePayoutTimeoutMs,
  validateRidePayoutHttpConfig,
} from './ride-payout-provider.rules';

/**
 * Local Rides payout / linked-account provider adapters (Phase 5.1).
 *
 * - Dev adapter: deterministic no-op, explicitly labelled non-live; only
 *   selectable outside production. Never marks KYC verified or live-ready.
 * - HTTP adapter: configured via RIDES_PAYOUT_PROVIDER=http +
 *   RIDES_PAYOUT_BASE_URL (HTTPS required except non-prod localhost) +
 *   RIDES_PAYOUT_API_KEY + RIDES_PAYOUT_TIMEOUT_MS; fails closed on missing
 *   credentials, insecure URLs, provider errors/timeouts or invalid responses.
 *
 * Raw bank/UPI details are sent only to the configured provider and are never
 * logged or returned in errors. All failures map to
 * `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` with no linked-account state change.
 */

export type RidePayoutFetch = (url: string, init?: any) => Promise<any>;

type RidePayoutFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

export interface RidePayoutProviderOptions {
  fetchImpl?: RidePayoutFetch;
}

export interface RidePayoutOnboardingInput {
  companyId: string;
  riderId: string;
  method: RideLinkedAccountMethod;
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  fingerprint: string;
  idempotencyKey?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RidePayoutOnboardingResult {
  provider: string;
  providerAccountId: string;
  kycStatus: RideKycStatus;
  status: RideLinkedAccountStatus;
  kycRejectionReason?: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface RidePayoutAdapter {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  onboardLinkedAccount(input: RidePayoutOnboardingInput): Promise<RidePayoutOnboardingResult>;
}

export interface ResolvedRidePayoutProvider {
  adapter: RidePayoutAdapter;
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

export function payoutProviderUnavailable(
  reasonCode: string,
  detail: Record<string, any> = {},
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
    reasonCode: reasonCode || 'PAYOUT_PROVIDER_NOT_CONFIGURED',
    message: 'Rider payout provider is unavailable; no linked account state changed',
    ...detail,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

function validateOnboardingInput(input: RidePayoutOnboardingInput): {
  companyId: string;
  riderId: string;
  method: RideLinkedAccountMethod;
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  fingerprint: string;
} {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException('Linked account onboarding input is required');
  }
  const companyId = clean(input.companyId);
  const riderId = clean(input.riderId);
  if (!companyId || !riderId) {
    throw new BadRequestException('companyId and riderId are required');
  }
  const method = clean(input.method).toLowerCase() as RideLinkedAccountMethod;
  if (!(RIDE_LINKED_ACCOUNT_METHODS as readonly string[]).includes(method)) {
    throw new BadRequestException('method must be bank or upi');
  }
  const accountHolderName = clean(input.accountHolderName).replace(/\s+/g, ' ');
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    throw new BadRequestException('accountHolderName must be 2-120 characters');
  }
  if (method === 'bank') {
    const bankAccountNumber = clean(input.bankAccountNumber).replace(/\s+/g, '');
    const ifscCode = clean(input.ifscCode).toUpperCase();
    if (!/^[0-9]{6,18}$/.test(bankAccountNumber) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) {
      throw new BadRequestException('Bank linked account details are invalid');
    }
    return {
      companyId,
      riderId,
      method,
      accountHolderName,
      bankAccountNumber,
      ifscCode,
      fingerprint: clean(input.fingerprint),
    };
  }
  const upiId = clean(input.upiId);
  if (!/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$/.test(upiId)) {
    throw new BadRequestException('UPI linked account details are invalid');
  }
  return {
    companyId,
    riderId,
    method,
    accountHolderName,
    upiId,
    fingerprint: clean(input.fingerprint),
  };
}

/**
 * Deterministic dev payout adapter (non-production only). It never marks KYC
 * verified, never reports live, and never moves money.
 */
export class RidesDevPayoutAdapter implements RidePayoutAdapter {
  readonly name = 'dev-payout';
  readonly live = false;
  readonly devMode = true;

  async onboardLinkedAccount(input: RidePayoutOnboardingInput): Promise<RidePayoutOnboardingResult> {
    const parsed = validateOnboardingInput(input);
    const digest = createHash('sha256')
      .update(
        `${parsed.companyId}|${parsed.riderId}|${parsed.method}|${parsed.fingerprint || parsed.accountHolderName}`,
      )
      .digest('hex');
    return {
      provider: this.name,
      providerAccountId: `rpa_${digest.slice(0, 24)}`,
      kycStatus: 'pending',
      status: deriveRideLinkedAccountStatus('pending'),
      live: false,
      devMode: true,
      disclosure: RIDE_PAYOUT_DEV_DISCLOSURE,
    };
  }
}

export class HTTPRidesPayoutAdapter implements RidePayoutAdapter {
  readonly name = 'http-payout';
  readonly live: boolean;
  readonly devMode = false;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: RidePayoutFetch | null;
  private readonly validation: ReturnType<typeof validateRidePayoutHttpConfig>;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: RidePayoutProviderOptions = {},
  ) {
    this.validation = validateRidePayoutHttpConfig(env);
    this.live = this.validation.ok;
    this.baseUrl = clean(env?.RIDES_PAYOUT_BASE_URL).replace(/\/+$/, '');
    this.apiKey = clean(env?.RIDES_PAYOUT_API_KEY);
    this.timeoutMs = resolveRidePayoutTimeoutMs(env);
    this.fetchImpl =
      options.fetchImpl ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw payoutProviderUnavailable(this.validation.reason || 'PAYOUT_PROVIDER_NOT_CONFIGURED', {
        ...(this.validation.missingEnv?.length ? { missingEnv: [...this.validation.missingEnv] } : {}),
      });
    }
  }

  private async request(
    path: string,
    body: Record<string, any>,
    idempotencyKey?: string,
  ): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw payoutProviderUnavailable('PAYOUT_FETCH_UNAVAILABLE');
    const serialized = JSON.stringify(body);
    const key =
      clean(idempotencyKey).slice(0, 120) ||
      `ride_payout_${createHash('sha256').update(serialized).digest('hex').slice(0, 24)}`;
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
      })) as RidePayoutFetchResponse;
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
        throw payoutProviderUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(
            data?.error?.code ?? data?.error?.reason ?? data?.code,
          )}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw payoutProviderUnavailable('PAYOUT_TIMEOUT');
      throw payoutProviderUnavailable('PAYOUT_NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async onboardLinkedAccount(input: RidePayoutOnboardingInput): Promise<RidePayoutOnboardingResult> {
    this.assertConfigured();
    const parsed = validateOnboardingInput(input);
    const fingerprint =
      parsed.fingerprint ||
      createHash('sha256')
        .update(
          `${parsed.companyId}|${parsed.riderId}|${parsed.method}|${parsed.accountHolderName}|${
            parsed.bankAccountNumber ?? parsed.upiId ?? ''
          }|${parsed.ifscCode ?? ''}`,
        )
        .digest('hex');
    const idempotencyKey =
      clean(input?.idempotencyKey) ||
      `ride_linked_account:${parsed.companyId}:${parsed.riderId}:${parsed.method}:${fingerprint}`;
    const body: Record<string, any> = {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      method: parsed.method,
      accountHolderName: parsed.accountHolderName,
      ...(parsed.method === 'bank'
        ? { bankAccountNumber: parsed.bankAccountNumber, ifscCode: parsed.ifscCode }
        : { upiId: parsed.upiId }),
      fingerprint,
    };
    const data = await this.request('/linked-accounts', body, idempotencyKey);
    const providerAccountId = clean(data.providerAccountId ?? data.accountId ?? data.id);
    if (!providerAccountId || providerAccountId.length > 160) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', { reason: 'PROVIDER_ACCOUNT_ID_MISSING' });
    }
    if (data.companyId !== undefined && clean(data.companyId) !== parsed.companyId) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', { reason: 'LINKED_ACCOUNT_COMPANY_MISMATCH' });
    }
    if (data.riderId !== undefined && clean(data.riderId) !== parsed.riderId) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', { reason: 'LINKED_ACCOUNT_RIDER_MISMATCH' });
    }
    if (data.method !== undefined && clean(data.method).toLowerCase() !== parsed.method) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', { reason: 'LINKED_ACCOUNT_METHOD_MISMATCH' });
    }
    const kycRaw =
      data.kycStatus ??
      data.kyc_status ??
      (data.kyc && typeof data.kyc === 'object' ? data.kyc.status : undefined) ??
      data.status;
    const kycStatus = normalizeRideKycStatus(kycRaw);
    if (!kycStatus) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', { reason: 'KYC_STATUS_INVALID' });
    }
    const rejectionRaw =
      kycStatus === 'rejected'
        ? data.kycRejectionReason ?? data.kyc_rejection_reason ?? data.rejectionReason ?? data.reason
        : undefined;
    const kycRejectionReason = rejectionRaw ? clean(rejectionRaw).slice(0, 200) : undefined;
    const providerName = clean(data.provider).slice(0, 80) || this.name;
    return {
      provider: providerName,
      providerAccountId,
      kycStatus,
      status: deriveRideLinkedAccountStatus(kycStatus),
      ...(kycRejectionReason ? { kycRejectionReason } : {}),
      live: true,
      devMode: false,
      disclosure: RIDE_PAYOUT_LIVE_DISCLOSURE,
    };
  }
}

export function resolveRidesPayoutProvider(
  env: NodeJS.ProcessEnv = process.env,
  options: RidePayoutProviderOptions = {},
): ResolvedRidePayoutProvider {
  const selection = resolveRidePayoutProviderSelection(env);
  if (!selection.ok || !selection.provider) {
    throw payoutProviderUnavailable(selection.reasonCode || 'PAYOUT_PROVIDER_NOT_CONFIGURED', {
      provider: selection.selected || null,
      ...(selection.missingEnv?.length ? { missingEnv: [...selection.missingEnv] } : {}),
    });
  }
  if (selection.provider === 'dev') {
    return {
      adapter: new RidesDevPayoutAdapter(),
      providerName: 'dev-payout',
      live: false,
      devMode: true,
      disclosure: RIDE_PAYOUT_DEV_DISCLOSURE,
    };
  }
  const adapter = new HTTPRidesPayoutAdapter(env, options);
  return {
    adapter,
    providerName: adapter.name,
    live: adapter.live,
    devMode: false,
    disclosure: RIDE_PAYOUT_LIVE_DISCLOSURE,
  };
}

@Injectable()
export class RidesPayoutProviderService {
  constructor(@Optional() private readonly options: RidePayoutProviderOptions = {}) {}

  describe(env: NodeJS.ProcessEnv = process.env): ResolvedRidePayoutProvider {
    return resolveRidesPayoutProvider(env, this.options);
  }

  assertAvailable(env: NodeJS.ProcessEnv = process.env): ResolvedRidePayoutProvider {
    return this.describe(env);
  }

  async onboardLinkedAccount(input: RidePayoutOnboardingInput): Promise<RidePayoutOnboardingResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Linked account onboarding input is required');
    }
    const env = input.env ?? process.env;
    const resolved = this.describe(env);
    let result: RidePayoutOnboardingResult;
    try {
      result = await resolved.adapter.onboardLinkedAccount({
        ...input,
        env,
        now: normalizeNow(input.now),
      });
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      throw payoutProviderUnavailable('PAYOUT_PROVIDER_ERROR');
    }
    const kycStatus = normalizeRideKycStatus(result?.kycStatus);
    const providerAccountId = clean(result?.providerAccountId);
    if (!kycStatus || !providerAccountId) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE');
    }
    return {
      provider: clean(result.provider).slice(0, 80) || resolved.providerName,
      providerAccountId,
      kycStatus,
      status: deriveRideLinkedAccountStatus(kycStatus),
      ...(result.kycRejectionReason
        ? { kycRejectionReason: clean(result.kycRejectionReason).slice(0, 200) }
        : {}),
      live: result.live === true && resolved.live === true,
      devMode: result.devMode === true || resolved.devMode === true,
      disclosure: clean(result.disclosure) || resolved.disclosure,
    };
  }
}
