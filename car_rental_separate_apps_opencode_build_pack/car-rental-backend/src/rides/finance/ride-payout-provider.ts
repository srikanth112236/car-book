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
  RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
  RIDE_PAYOUT_LIVE_DISCLOSURE,
  RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
  resolveRidePayoutProviderSelection,
  resolveRidePayoutTimeoutMs,
  validateRidePayoutHttpConfig,
} from './ride-payout-provider.rules';
import {
  normalizeRideTransferProviderLookupStatus,
  type RideTransferProviderStatus,
} from './ride-settlement-transfer.rules';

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

export interface RidePayoutTransferCreateInput {
  companyId: string;
  riderId: string;
  transferId: string;
  idempotencyKey: string;
  providerAccountId?: string;
  amountPaise: number;
  currency?: string;
  rideId?: string;
  paymentId?: string;
  /** Phase 5.4 payout speed: standard (gateway cycle), same_day or instant. */
  payoutSpeed?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RidePayoutTransferQueryInput {
  companyId?: string;
  riderId?: string;
  transferId: string;
  providerReference?: string;
  amountPaise?: number;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RidePayoutTransferActionInput {
  companyId: string;
  riderId: string;
  transferId: string;
  providerReference: string;
  idempotencyKey: string;
  amountPaise?: number;
  payoutSpeed?: string;
  reason?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RidePayoutTransferResult {
  provider: string;
  providerReference: string;
  status: RideTransferProviderStatus;
  live: boolean;
  devMode: boolean;
  disclosure: string;
  failureReason?: string;
}

export interface RidePayoutAdapter {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  onboardLinkedAccount(input: RidePayoutOnboardingInput): Promise<RidePayoutOnboardingResult>;
  createTransfer(input: RidePayoutTransferCreateInput): Promise<RidePayoutTransferResult>;
  queryTransferStatus(input: RidePayoutTransferQueryInput): Promise<RidePayoutTransferResult>;
  releaseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult>;
  reverseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult>;
  cancelTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult>;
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

function validateTransferCreateInput(input: RidePayoutTransferCreateInput): {
  companyId: string;
  riderId: string;
  transferId: string;
  amountPaise: number;
  currency: string;
  idempotencyKey: string;
} {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException('Transfer input is required');
  }
  const companyId = clean(input.companyId);
  const riderId = clean(input.riderId);
  const transferId = clean(input.transferId);
  if (!companyId || !riderId || !transferId) {
    throw new BadRequestException('companyId, riderId and transferId are required');
  }
  const amountPaise = Number(input.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException('amountPaise must be a positive safe integer paise amount');
  }
  const currency = clean(input.currency || 'INR').toUpperCase();
  if (currency !== 'INR') {
    throw new BadRequestException('currency must be INR');
  }
  const idempotencyKey =
    clean(input.idempotencyKey) ||
    `ride_transfer:${companyId}:${riderId}:${transferId}`;
  return { companyId, riderId, transferId, amountPaise, currency, idempotencyKey };
}

function validateTransferActionInput(input: RidePayoutTransferActionInput): {
  companyId: string;
  riderId: string;
  transferId: string;
  providerReference: string;
  idempotencyKey: string;
} {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException('Transfer action input is required');
  }
  const companyId = clean(input.companyId);
  const riderId = clean(input.riderId);
  const transferId = clean(input.transferId);
  const providerReference = clean(input.providerReference);
  if (!companyId || !riderId || !transferId || !providerReference) {
    throw new BadRequestException('companyId, riderId, transferId and providerReference are required');
  }
  const idempotencyKey =
    clean(input.idempotencyKey) || `ride_transfer_action:${transferId}:${providerReference}`;
  return { companyId, riderId, transferId, providerReference, idempotencyKey };
}

/** Non-production deterministic simulated transfer state (never `paid`). */
const devTransferStates = new Map<string, RideTransferProviderStatus>();

function devTransferReference(input: {
  companyId: string;
  riderId: string;
  transferId: string;
  idempotencyKey?: string;
}): string {
  const digest = createHash('sha256')
    .update(
      `${input.companyId}|${input.riderId}|${input.transferId}|${input.idempotencyKey ?? ''}`,
    )
    .digest('hex');
  return `dev_stf_${digest.slice(0, 24)}`;
}

/**
 * Deterministic dev payout adapter (non-production only). It never marks KYC
 * verified, never reports live, never moves money and never reports a
 * settlement transfer as paid.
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

  private devResult(providerReference: string, status: RideTransferProviderStatus): RidePayoutTransferResult {
    // Defensive: the dev adapter must never claim a transfer is paid.
    const safeStatus: RideTransferProviderStatus = status === 'paid' ? 'processing' : status;
    return {
      provider: this.name,
      providerReference,
      status: safeStatus,
      live: false,
      devMode: true,
      disclosure: RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
    };
  }

  async createTransfer(input: RidePayoutTransferCreateInput): Promise<RidePayoutTransferResult> {
    const parsed = validateTransferCreateInput(input);
    const providerReference = devTransferReference(parsed);
    devTransferStates.set(providerReference, 'on_hold');
    return this.devResult(providerReference, 'on_hold');
  }

  async queryTransferStatus(input: RidePayoutTransferQueryInput): Promise<RidePayoutTransferResult> {
    const transferId = clean(input?.transferId);
    if (!transferId) throw new BadRequestException('transferId is required');
    const providerReference = clean(input?.providerReference) || devTransferReference({
      companyId: clean(input?.companyId) || 'dev',
      riderId: clean(input?.riderId) || 'dev',
      transferId,
    });
    const status = devTransferStates.get(providerReference) ?? 'on_hold';
    return this.devResult(providerReference, status);
  }

  async releaseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    const parsed = validateTransferActionInput(input);
    devTransferStates.set(parsed.providerReference, 'processing');
    return this.devResult(parsed.providerReference, 'processing');
  }

  async reverseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    const parsed = validateTransferActionInput(input);
    devTransferStates.set(parsed.providerReference, 'reversed');
    return this.devResult(parsed.providerReference, 'reversed');
  }

  async cancelTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    const parsed = validateTransferActionInput(input);
    devTransferStates.set(parsed.providerReference, 'cancelled');
    return this.devResult(parsed.providerReference, 'cancelled');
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
    body: Record<string, any> | null,
    idempotencyKey?: string,
    options: { method?: 'GET' | 'POST'; allowNotFound?: boolean } = {},
  ): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw payoutProviderUnavailable('PAYOUT_FETCH_UNAVAILABLE');
    const method = options.method ?? 'POST';
    const serialized = body ? JSON.stringify(body) : null;
    const key =
      clean(idempotencyKey).slice(0, 120) ||
      `ride_payout_${createHash('sha256')
        .update(`${method}:${path}:${serialized ?? ''}`)
        .digest('hex')
        .slice(0, 24)}`;
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.apiKey}`,
      'x-idempotency-key': key,
    };
    if (serialized !== null) headers['content-type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(serialized !== null ? { body: serialized } : {}),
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
        const status = Number(response?.status) || 0;
        if (status === 404 && options.allowNotFound === true) return null;
        throw payoutProviderUnavailable(
          `HTTP_${status}:${safeProviderCode(
            data?.error?.code ?? data?.error?.reason ?? data?.code,
          )}`,
          { providerStatus: status },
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

  private parseTransferResult(
    data: Record<string, any>,
    expected: {
      companyId: string;
      riderId: string;
      amountPaise?: number;
      providerReference?: string;
      requireReference?: boolean;
      allowedStatuses?: RideTransferProviderStatus[];
    },
  ): RidePayoutTransferResult {
    const providerReference = clean(
      data.providerReference ??
        data.transferReference ??
        data.transfer_reference ??
        data.id ??
        expected.providerReference,
    );
    if (expected.requireReference !== false && !providerReference) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'PROVIDER_TRANSFER_REFERENCE_MISSING',
      });
    }
    if (providerReference.length > 160) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'PROVIDER_TRANSFER_REFERENCE_INVALID',
      });
    }
    if (data.companyId !== undefined && clean(data.companyId) !== expected.companyId) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'TRANSFER_COMPANY_MISMATCH',
      });
    }
    if (data.riderId !== undefined && clean(data.riderId) !== expected.riderId) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'TRANSFER_RIDER_MISMATCH',
      });
    }
    if (expected.amountPaise !== undefined) {
      const rawAmount = data.amountPaise ?? data.amount_paise ?? data.amount;
      if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
        const amount = Number(rawAmount);
        if (!Number.isSafeInteger(amount) || amount !== expected.amountPaise) {
          throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
            reason: 'TRANSFER_AMOUNT_MISMATCH',
            expectedAmountPaise: expected.amountPaise,
          });
        }
      }
    }
    const statusRaw =
      data.transferStatus ?? data.transfer_status ?? data.status ?? data.state;
    const status = normalizeRideTransferProviderLookupStatus(statusRaw);
    if (!status || (status === 'not_found' && expected.requireReference !== false)) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'TRANSFER_STATUS_INVALID',
      });
    }
    if (expected.allowedStatuses && !expected.allowedStatuses.includes(status)) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'TRANSFER_STATUS_UNEXPECTED',
        providerStatus: status,
      });
    }
    const failureRaw =
      data.failureReason ??
      data.failure_reason ??
      data.error?.description ??
      data.error?.reason ??
      data.error_reason ??
      data.reason;
    const failureReason = failureRaw ? clean(failureRaw).slice(0, 200) : undefined;
    return {
      provider: clean(data.provider).slice(0, 80) || this.name,
      providerReference,
      status,
      live: true,
      devMode: false,
      disclosure: RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
      ...(failureReason ? { failureReason } : {}),
    };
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

  async createTransfer(input: RidePayoutTransferCreateInput): Promise<RidePayoutTransferResult> {
    this.assertConfigured();
    const parsed = validateTransferCreateInput(input);
    const payoutSpeed = clean(input.payoutSpeed).toLowerCase() || 'standard';
    const body: Record<string, any> = {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      transferId: parsed.transferId,
      amountPaise: parsed.amountPaise,
      currency: parsed.currency,
      hold: true,
      payoutSpeed,
      instant: payoutSpeed === 'instant',
      sameDay: payoutSpeed === 'same_day',
      ...(clean(input.providerAccountId) ? { providerAccountId: clean(input.providerAccountId) } : {}),
      ...(clean(input.rideId) ? { rideId: clean(input.rideId) } : {}),
      ...(clean(input.paymentId) ? { paymentId: clean(input.paymentId) } : {}),
      idempotencyKey: parsed.idempotencyKey,
    };
    const data = await this.request('/transfers', body, parsed.idempotencyKey);
    const result = this.parseTransferResult(data, {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      amountPaise: parsed.amountPaise,
      requireReference: true,
      allowedStatuses: ['on_hold'],
    });
    return result;
  }

  async queryTransferStatus(input: RidePayoutTransferQueryInput): Promise<RidePayoutTransferResult> {
    this.assertConfigured();
    const transferId = clean(input?.transferId);
    if (!transferId) throw new BadRequestException('transferId is required');
    const companyId = clean(input?.companyId) || 'unknown';
    const riderId = clean(input?.riderId) || 'unknown';
    const providerReference = clean(input?.providerReference);
    const path = providerReference
      ? `/transfers/${encodeURIComponent(providerReference)}`
      : `/transfers/by-transfer-id/${encodeURIComponent(transferId)}`;
    const data = await this.request(
      path,
      null,
      `ride_transfer_query:${providerReference || transferId}`,
      { method: 'GET', allowNotFound: true },
    );
    if (data === null) {
      return {
        provider: this.name,
        providerReference: providerReference || '',
        status: 'not_found',
        live: true,
        devMode: false,
        disclosure: RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
      };
    }
    return this.parseTransferResult(data, {
      companyId,
      riderId,
      ...(input?.amountPaise !== undefined ? { amountPaise: Number(input.amountPaise) } : {}),
      ...(providerReference ? { providerReference } : {}),
      requireReference: false,
      allowedStatuses: ['on_hold', 'processing', 'paid', 'failed', 'reversed', 'cancelled'],
    });
  }

  async releaseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    this.assertConfigured();
    const parsed = validateTransferActionInput(input);
    const data = await this.request(
      `/transfers/${encodeURIComponent(parsed.providerReference)}/release`,
      {
        companyId: parsed.companyId,
        riderId: parsed.riderId,
        transferId: parsed.transferId,
        amountPaise: Number(input.amountPaise) || undefined,
        ...(clean(input.payoutSpeed) ? { payoutSpeed: clean(input.payoutSpeed).toLowerCase() } : {}),
        instant: clean(input.payoutSpeed).toLowerCase() === 'instant',
        sameDay: clean(input.payoutSpeed).toLowerCase() === 'same_day',
        idempotencyKey: parsed.idempotencyKey,
      },
      parsed.idempotencyKey,
    );
    return this.parseTransferResult(data, {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      providerReference: parsed.providerReference,
      ...(input?.amountPaise !== undefined ? { amountPaise: Number(input.amountPaise) } : {}),
      requireReference: false,
      allowedStatuses: ['on_hold', 'processing', 'paid', 'failed', 'reversed', 'cancelled'],
    });
  }

  async reverseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    this.assertConfigured();
    const parsed = validateTransferActionInput(input);
    const data = await this.request(
      `/transfers/${encodeURIComponent(parsed.providerReference)}/reverse`,
      {
        companyId: parsed.companyId,
        riderId: parsed.riderId,
        transferId: parsed.transferId,
        amountPaise: Number(input.amountPaise) || undefined,
        reason: clean(input.reason).slice(0, 200) || 'ride_settlement_reversal',
        idempotencyKey: parsed.idempotencyKey,
      },
      parsed.idempotencyKey,
    );
    return this.parseTransferResult(data, {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      providerReference: parsed.providerReference,
      ...(input?.amountPaise !== undefined ? { amountPaise: Number(input.amountPaise) } : {}),
      requireReference: false,
      allowedStatuses: ['paid', 'processing', 'failed', 'reversed', 'cancelled'],
    });
  }

  async cancelTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    this.assertConfigured();
    const parsed = validateTransferActionInput(input);
    const data = await this.request(
      `/transfers/${encodeURIComponent(parsed.providerReference)}/cancel`,
      {
        companyId: parsed.companyId,
        riderId: parsed.riderId,
        transferId: parsed.transferId,
        reason: clean(input.reason).slice(0, 200) || 'ride_settlement_cancelled',
        idempotencyKey: parsed.idempotencyKey,
      },
      parsed.idempotencyKey,
    );
    return this.parseTransferResult(data, {
      companyId: parsed.companyId,
      riderId: parsed.riderId,
      providerReference: parsed.providerReference,
      requireReference: false,
      allowedStatuses: ['cancelled', 'reversed', 'failed', 'on_hold', 'processing', 'paid'],
    });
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

  private validateTransferResult(
    result: RidePayoutTransferResult,
    resolved: ResolvedRidePayoutProvider,
  ): RidePayoutTransferResult {
    const status = normalizeRideTransferProviderLookupStatus(result?.status);
    if (!status) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'TRANSFER_STATUS_INVALID',
      });
    }
    const live = result.live === true && resolved.live === true;
    const devMode = result.devMode === true || resolved.devMode === true || !live;
    // Dev/non-live adapters must never claim a transfer is paid.
    if (status === 'paid' && !live) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'NON_LIVE_PROVIDER_CANNOT_REPORT_PAID',
      });
    }
    if (status !== 'not_found' && !clean(result.providerReference)) {
      throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
        reason: 'PROVIDER_TRANSFER_REFERENCE_MISSING',
      });
    }
    return {
      provider: clean(result.provider).slice(0, 80) || resolved.providerName,
      providerReference: clean(result.providerReference),
      status,
      live,
      devMode,
      disclosure:
        clean(result.disclosure) || (devMode ? RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE : RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE),
      ...(result.failureReason ? { failureReason: clean(result.failureReason).slice(0, 200) } : {}),
    };
  }

  private async callTransferAdapter(
    input: { env?: NodeJS.ProcessEnv },
    run: (adapter: RidePayoutAdapter, env: NodeJS.ProcessEnv, resolved: ResolvedRidePayoutProvider) => Promise<RidePayoutTransferResult>,
  ): Promise<RidePayoutTransferResult> {
    const env = input?.env ?? process.env;
    const resolved = this.describe(env);
    let result: RidePayoutTransferResult;
    try {
      result = await run(resolved.adapter, env, resolved);
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof BadRequestException) throw error;
      throw payoutProviderUnavailable('PAYOUT_PROVIDER_ERROR');
    }
    return this.validateTransferResult(result, resolved);
  }

  async createTransfer(input: RidePayoutTransferCreateInput): Promise<RidePayoutTransferResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Transfer input is required');
    }
    const parsed = validateTransferCreateInput(input);
    return this.callTransferAdapter(input, (adapter, env, resolved) =>
      adapter.createTransfer({
        ...input,
        companyId: parsed.companyId,
        riderId: parsed.riderId,
        transferId: parsed.transferId,
        amountPaise: parsed.amountPaise,
        currency: parsed.currency,
        idempotencyKey: parsed.idempotencyKey,
        env,
        now: normalizeNow(input.now),
      }).then((result) => {
        if (result?.status !== 'on_hold') {
          throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
            reason: 'TRANSFER_NOT_HELD',
            live: resolved.live,
          });
        }
        return result;
      }),
    );
  }

  async queryTransferStatus(input: RidePayoutTransferQueryInput): Promise<RidePayoutTransferResult> {
    if (!input || typeof input !== 'object' || !clean(input.transferId)) {
      throw new BadRequestException('transferId is required');
    }
    return this.callTransferAdapter(input, (adapter, env) =>
      adapter.queryTransferStatus({ ...input, env, now: normalizeNow(input.now) }),
    );
  }

  async releaseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Transfer action input is required');
    }
    const parsed = validateTransferActionInput(input);
    return this.callTransferAdapter(input, (adapter, env) =>
      adapter.releaseTransfer({ ...input, ...parsed, env, now: normalizeNow(input.now) }),
    );
  }

  async reverseTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Transfer action input is required');
    }
    const parsed = validateTransferActionInput(input);
    return this.callTransferAdapter(input, (adapter, env) =>
      adapter.reverseTransfer({ ...input, ...parsed, env, now: normalizeNow(input.now) }),
    );
  }

  async cancelTransfer(input: RidePayoutTransferActionInput): Promise<RidePayoutTransferResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Transfer action input is required');
    }
    const parsed = validateTransferActionInput(input);
    return this.callTransferAdapter(input, (adapter, env) =>
      adapter.cancelTransfer({ ...input, ...parsed, env, now: normalizeNow(input.now) }),
    );
  }
}
