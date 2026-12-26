import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_ADVANCE_DEV_DISCLOSURE,
  RIDE_ADVANCE_DEV_REPAYMENT_DISCLOSURE,
  RIDE_ADVANCE_LIVE_DISCLOSURE,
  RIDE_ADVANCE_LIVE_REPAYMENT_DISCLOSURE,
  resolveRideAdvanceProviderSelection,
  type RideAdvanceProviderSelection,
} from './ride-advance-provider.rules';

/**
 * Partner/lender provider service for captain earnings-linked advances (P2.3).
 *
 * Dev adapter: deterministic non-live disbursement/mandate/collection.
 * HTTP adapter: RIDE_ADVANCE_BASE_URL REST calls (`/advances/disburse`,
 * `/mandates`, `/repayments/collect`) with a bearer key, idempotency key and
 * timeout; provider/network/invalid responses fail closed with
 * `503 RIDE_ADVANCE_PROVIDER_UNAVAILABLE`.
 */

export type RideAdvanceFetch = (url: string, init?: any) => Promise<any>;

export interface RidesAdvanceProviderOptions {
  fetchImpl?: RideAdvanceFetch;
}

export interface RideAdvanceDisbursementInput {
  companyId: string;
  riderId: string;
  advanceId: string;
  principalPaise: number;
  repaymentMethod: string;
  idempotencyKey: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideAdvanceDisbursementResult {
  provider: string;
  providerReference: string;
  status: 'disbursed';
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface RideAdvanceMandateInput {
  companyId: string;
  riderId: string;
  advanceId: string;
  maxAmountPaise: number;
  idempotencyKey: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideAdvanceMandateResult {
  provider: string;
  providerReference: string;
  status: 'active';
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export interface RideAdvanceCollectionInput {
  companyId: string;
  riderId: string;
  advanceId: string;
  installmentId: string;
  amountPaise: number;
  repaymentMethod: string;
  mandateReference?: string;
  idempotencyKey: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideAdvanceCollectionResult {
  provider: string;
  providerReference?: string;
  status: 'collected' | 'failed';
  live: boolean;
  devMode: boolean;
  disclosure: string;
  failureReason?: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function providerFailure(reasonCode: string, detail: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'RIDE_ADVANCE_PROVIDER_UNAVAILABLE',
    reasonCode: reasonCode || 'ADVANCE_PROVIDER_UNKNOWN',
    message: 'Advance lending partner is unavailable; no advance state changed',
    ...detail,
  });
}

function devReference(prefix: string, seed: string): string {
  const digest = createHash('sha256').update(seed).digest('hex').slice(0, 20);
  return `${prefix}_${digest}`;
}

function validatePositiveInteger(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new BadRequestException(`${label} must be a positive integer paise amount`);
  }
  return parsed;
}

@Injectable()
export class RidesAdvanceProviderService {
  private readonly fetchImpl: RideAdvanceFetch | null;

  constructor(@Optional() options: RidesAdvanceProviderOptions = {}) {
    this.fetchImpl =
      options?.fetchImpl ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  describe(env: NodeJS.ProcessEnv = process.env): RideAdvanceProviderSelection {
    return resolveRideAdvanceProviderSelection(env);
  }

  assertAvailable(env: NodeJS.ProcessEnv = process.env): RideAdvanceProviderSelection {
    const selection = this.describe(env);
    if (!selection.ok) {
      throw providerFailure(selection.reasonCode || 'ADVANCE_PROVIDER_NOT_CONFIGURED', {
        ...(selection.missingEnv?.length ? { missingEnv: selection.missingEnv } : {}),
      });
    }
    return selection;
  }

  private async request(
    selection: RideAdvanceProviderSelection,
    path: string,
    body: Record<string, any>,
    idempotencyKey: string,
  ): Promise<Record<string, any>> {
    if (!this.fetchImpl) {
      throw providerFailure('ADVANCE_PROVIDER_FETCH_UNAVAILABLE');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), selection.timeoutMs);
    (timer as any)?.unref?.();
    let response: any;
    try {
      response = await this.fetchImpl(`${selection.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${selection.apiKey}`,
          'Idempotency-Key': idempotencyKey,
          'X-Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error: any) {
      throw providerFailure(error?.name === 'AbortError' ? 'ADVANCE_PROVIDER_TIMEOUT' : 'ADVANCE_PROVIDER_UNREACHABLE');
    } finally {
      clearTimeout(timer);
    }
    const status = Number(response?.status ?? 0);
    if (!response?.ok || status >= 500) {
      throw providerFailure(status >= 500 || !status ? 'ADVANCE_PROVIDER_UPSTREAM_ERROR' : 'ADVANCE_PROVIDER_REJECTED', {
        providerStatus: status || undefined,
      });
    }
    let data: any;
    try {
      data = await response.json();
    } catch {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'INVALID_JSON' });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'INVALID_BODY' });
    }
    return data;
  }

  async disburseAdvance(input: RideAdvanceDisbursementInput): Promise<RideAdvanceDisbursementResult> {
    const companyId = clean(input?.companyId);
    const riderId = clean(input?.riderId);
    const advanceId = clean(input?.advanceId);
    const principalPaise = validatePositiveInteger(input?.principalPaise, 'principalPaise');
    const idempotencyKey = clean(input?.idempotencyKey);
    if (!companyId || !riderId || !advanceId || !idempotencyKey) {
      throw new BadRequestException('companyId, riderId, advanceId and idempotencyKey are required');
    }
    const env = input.env ?? process.env;
    const selection = this.assertAvailable(env);
    if (selection.provider === 'dev') {
      return {
        provider: 'dev',
        providerReference: devReference('dev_adv', `${companyId}|${riderId}|${advanceId}|${idempotencyKey}`),
        status: 'disbursed',
        live: false,
        devMode: true,
        disclosure: RIDE_ADVANCE_DEV_DISCLOSURE,
      };
    }
    const data = await this.request(
      selection,
      '/advances/disburse',
      {
        companyId,
        riderId,
        advanceId,
        principalPaise,
        repaymentMethod: clean(input.repaymentMethod) || 'payout_deduction',
        idempotencyKey,
      },
      idempotencyKey,
    );
    const providerReference = clean(data.providerReference ?? data.reference ?? data.id);
    if (!providerReference || providerReference.length > 160) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'ADVANCE_REFERENCE_MISSING' });
    }
    const status = clean(data.status).toLowerCase();
    if (status && !['disbursed', 'success', 'approved', 'completed', 'active'].includes(status)) {
      throw providerFailure('ADVANCE_DISBURSEMENT_DECLINED', { providerStatus: status });
    }
    if (data.companyId !== undefined && clean(data.companyId) !== companyId) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'ADVANCE_COMPANY_MISMATCH' });
    }
    if (data.riderId !== undefined && clean(data.riderId) !== riderId) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'ADVANCE_RIDER_MISMATCH' });
    }
    return {
      provider: clean(data.provider).slice(0, 80) || 'http',
      providerReference,
      status: 'disbursed',
      live: true,
      devMode: false,
      disclosure: RIDE_ADVANCE_LIVE_DISCLOSURE,
    };
  }

  async setupMandate(input: RideAdvanceMandateInput): Promise<RideAdvanceMandateResult> {
    const companyId = clean(input?.companyId);
    const riderId = clean(input?.riderId);
    const advanceId = clean(input?.advanceId);
    const maxAmountPaise = validatePositiveInteger(input?.maxAmountPaise, 'maxAmountPaise');
    const idempotencyKey = clean(input?.idempotencyKey);
    if (!companyId || !riderId || !advanceId || !idempotencyKey) {
      throw new BadRequestException('companyId, riderId, advanceId and idempotencyKey are required');
    }
    const env = input.env ?? process.env;
    const selection = this.assertAvailable(env);
    if (selection.provider === 'dev') {
      return {
        provider: 'dev',
        providerReference: devReference('dev_mandate', `${companyId}|${riderId}|${advanceId}|${idempotencyKey}`),
        status: 'active',
        live: false,
        devMode: true,
        disclosure: RIDE_ADVANCE_DEV_DISCLOSURE,
      };
    }
    const data = await this.request(
      selection,
      '/mandates',
      { companyId, riderId, advanceId, maxAmountPaise, idempotencyKey },
      idempotencyKey,
    );
    const providerReference = clean(data.providerReference ?? data.mandateId ?? data.reference ?? data.id);
    if (!providerReference || providerReference.length > 160) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'MANDATE_REFERENCE_MISSING' });
    }
    const status = clean(data.status).toLowerCase();
    if (status && !['active', 'approved', 'created', 'pending', 'success'].includes(status)) {
      throw providerFailure('MANDATE_SETUP_DECLINED', { providerStatus: status });
    }
    return {
      provider: clean(data.provider).slice(0, 80) || 'http',
      providerReference,
      status: 'active',
      live: true,
      devMode: false,
      disclosure: RIDE_ADVANCE_LIVE_DISCLOSURE,
    };
  }

  async collectRepayment(input: RideAdvanceCollectionInput): Promise<RideAdvanceCollectionResult> {
    const companyId = clean(input?.companyId);
    const riderId = clean(input?.riderId);
    const advanceId = clean(input?.advanceId);
    const installmentId = clean(input?.installmentId);
    const amountPaise = validatePositiveInteger(input?.amountPaise, 'amountPaise');
    const idempotencyKey = clean(input?.idempotencyKey);
    if (!companyId || !riderId || !advanceId || !installmentId || !idempotencyKey) {
      throw new BadRequestException('companyId, riderId, advanceId, installmentId and idempotencyKey are required');
    }
    const env = input.env ?? process.env;
    const selection = this.assertAvailable(env);
    if (selection.provider === 'dev') {
      return {
        provider: 'dev',
        providerReference: devReference('dev_repay', `${companyId}|${riderId}|${advanceId}|${installmentId}|${idempotencyKey}`),
        status: 'collected',
        live: false,
        devMode: true,
        disclosure: RIDE_ADVANCE_DEV_REPAYMENT_DISCLOSURE,
      };
    }
    const data = await this.request(
      selection,
      '/repayments/collect',
      {
        companyId,
        riderId,
        advanceId,
        installmentId,
        amountPaise,
        repaymentMethod: clean(input.repaymentMethod) || 'upi_mandate',
        ...(clean(input.mandateReference) ? { mandateReference: clean(input.mandateReference) } : {}),
        idempotencyKey,
      },
      idempotencyKey,
    );
    const status = clean(data.status).toLowerCase();
    const providerReference = clean(data.providerReference ?? data.reference ?? data.id);
    if (['failed', 'declined', 'rejected', 'cancelled'].includes(status)) {
      return {
        provider: clean(data.provider).slice(0, 80) || 'http',
        ...(providerReference ? { providerReference } : {}),
        status: 'failed',
        live: true,
        devMode: false,
        disclosure: RIDE_ADVANCE_LIVE_REPAYMENT_DISCLOSURE,
        failureReason: clean(data.failureReason ?? data.reason).slice(0, 200) || 'MANDATE_COLLECTION_FAILED',
      };
    }
    if (!['collected', 'success', 'captured', 'paid', 'completed'].includes(status)) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'REPAYMENT_STATUS_INVALID' });
    }
    if (!providerReference || providerReference.length > 160) {
      throw providerFailure('INVALID_PROVIDER_RESPONSE', { reason: 'REPAYMENT_REFERENCE_MISSING' });
    }
    return {
      provider: clean(data.provider).slice(0, 80) || 'http',
      providerReference,
      status: 'collected',
      live: true,
      devMode: false,
      disclosure: RIDE_ADVANCE_LIVE_REPAYMENT_DISCLOSURE,
    };
  }
}
