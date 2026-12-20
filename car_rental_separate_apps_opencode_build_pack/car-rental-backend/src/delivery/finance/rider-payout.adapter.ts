import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';

/**
 * Rider payout adapter abstraction (Chunk 5.9 + Track 8.1 live HTTP adapter).
 *
 * Mirrors the delivery provider policy: the dev adapter is a deterministic
 * no-op allowed only outside production; production selects a live HTTP
 * payout provider only when credentials validate and otherwise fails closed
 * with 503 PAYOUT_PROVIDER_UNAVAILABLE. No real bank/UPI transfer is ever
 * initiated by the dev adapter and its reference is a local fixture.
 */

export const DELIVERY_DEV_PAYOUT_DISCLOSURE =
  'Dev payout adapter (no-op): no real bank/UPI transfer was initiated; provider reference is a local fixture.';
export const DELIVERY_LIVE_PAYOUT_DISCLOSURE =
  'Payout batch submitted to the configured provider; final settlement requires provider confirmation and reconciliation.';

export const HTTP_PAYOUT_REQUIRED_ENV = [
  'DELIVERY_PAYOUT_BASE_URL',
  'DELIVERY_PAYOUT_API_KEY',
] as const;

export interface RiderPayoutAdapterDestination {
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
}

export interface RiderPayoutAdapterItem {
  itemId: string;
  riderId: string;
  amount: number;
  method: 'bank' | 'upi';
  destination: RiderPayoutAdapterDestination;
  destinationMasked?: string;
}

export interface RiderPayoutAdapterInput {
  batchId: string;
  companyId: string;
  method: 'bank' | 'upi';
  totalAmount: number;
  riderCount: number;
  periodFrom: Date;
  periodTo: Date;
  riderIds?: string[];
  items?: RiderPayoutAdapterItem[];
  notes?: string;
}

export interface RiderPayoutAdapterResult {
  reference: string;
  provider: string;
  status: 'pending' | 'processing';
  live: boolean;
  devMode: boolean;
  disclosure: string;
  /** Optional per-rider references keyed by riderId (or itemId). */
  itemReferences?: Record<string, string>;
}

export interface RiderPayoutAdapter {
  readonly name: string;
  readonly live: boolean;
  readonly devMode: boolean;
  createPayout(input: RiderPayoutAdapterInput): Promise<RiderPayoutAdapterResult>;
}

export interface HttpPayoutConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type PayoutFetch = (url: string, init?: any) => Promise<any>;
type PayoutFetchResponse = {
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

export function validateHttpPayoutConfig(
  env: NodeJS.ProcessEnv = process.env,
): HttpPayoutConfigValidation {
  const values: Record<string, string> = {
    DELIVERY_PAYOUT_BASE_URL: clean(env.DELIVERY_PAYOUT_BASE_URL),
    DELIVERY_PAYOUT_API_KEY: clean(env.DELIVERY_PAYOUT_API_KEY),
  };
  const missingEnv = HTTP_PAYOUT_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) {
    return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (placeholder(values.DELIVERY_PAYOUT_API_KEY)) {
    return { ok: false, missingEnv: [], reason: 'PAYOUT_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(values.DELIVERY_PAYOUT_BASE_URL);
  if (!parsed) return { ok: false, missingEnv: [], reason: 'PAYOUT_INVALID_BASE_URL' };
  if (isProductionEnv(env) && parsed.protocol !== 'https:') {
    return { ok: false, missingEnv: [], reason: 'PAYOUT_INSECURE_BASE_URL_IN_PRODUCTION' };
  }
  return { ok: true, missingEnv: [] };
}

function payoutUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PAYOUT_PROVIDER_UNAVAILABLE',
    provider: 'payout',
    reason,
    message: 'Rider payout provider is unavailable; no payout batch or ledger entry was created',
    ...extra,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

export class DevRiderPayoutAdapter implements RiderPayoutAdapter {
  readonly name = 'dev-payout';
  readonly live = false;
  readonly devMode = true;

  async createPayout(input: RiderPayoutAdapterInput): Promise<RiderPayoutAdapterResult> {
    const basis = [
      input.companyId,
      input.batchId,
      input.method,
      input.riderCount,
      Number(input.totalAmount).toFixed(2),
      input.periodFrom.toISOString(),
      input.periodTo.toISOString(),
    ].join('|');
    const digest = createHash('sha256').update(basis).digest('hex').slice(0, 20);
    return {
      reference: `dev_payout_${digest}`,
      provider: this.name,
      status: 'pending',
      live: false,
      devMode: true,
      disclosure: DELIVERY_DEV_PAYOUT_DISCLOSURE,
    };
  }
}

/**
 * Generic live HTTP payout provider adapter (Track 8.1). Sends per-rider
 * payout items with decrypted destination details only in the outbound
 * provider request; validates response references/status strictly and fails
 * closed on misconfiguration/errors/timeouts/invalid responses.
 */
export class HttpRiderPayoutAdapter implements RiderPayoutAdapter {
  readonly name = 'http-payout';
  readonly live: boolean;
  readonly devMode = false;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: PayoutFetch | null;
  private readonly validation: HttpPayoutConfigValidation;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    options: { fetchImpl?: PayoutFetch } = {},
  ) {
    this.baseUrl = clean(env.DELIVERY_PAYOUT_BASE_URL).replace(/\/+$/, '');
    this.apiKey = clean(env.DELIVERY_PAYOUT_API_KEY);
    this.validation = validateHttpPayoutConfig(env);
    this.live = this.validation.ok;
    const rawTimeout = Number(env.DELIVERY_PAYOUT_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : 15000;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw payoutUnavailable(this.validation.reason || 'PAYOUT_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  private async request(path: string, body: Record<string, any>, idempotencyKey: string): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw payoutUnavailable('FETCH_UNAVAILABLE');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
          'x-idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })) as PayoutFetchResponse;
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
        throw payoutUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(data?.error?.code ?? data?.error?.reason ?? data?.code)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw payoutUnavailable('INVALID_PROVIDER_RESPONSE');
      }
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw payoutUnavailable('TIMEOUT');
      throw payoutUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async createPayout(input: RiderPayoutAdapterInput): Promise<RiderPayoutAdapterResult> {
    this.assertConfigured();
    const items = Array.isArray(input?.items) ? input.items : [];
    if (items.length === 0) {
      throw new BadRequestException({
        code: 'PAYOUT_ITEMS_REQUIRED',
        message: 'Payout items with rider destinations are required for live payouts',
      });
    }
    const payloadItems = items.map((item) => {
      const destination = item?.destination;
      if (!destination || !clean(destination.accountHolderName)) {
        throw new BadRequestException({
          code: 'PAYOUT_DESTINATION_REQUIRED',
          message: `Payout destination is required for rider ${item?.riderId || 'unknown'}`,
          riderId: item?.riderId,
        });
      }
      if (item.method === 'bank' && (!clean(destination.bankAccountNumber) || !clean(destination.ifscCode))) {
        throw new BadRequestException({
          code: 'PAYOUT_DESTINATION_REQUIRED',
          message: `Bank account and IFSC are required for rider ${item.riderId}`,
          riderId: item.riderId,
        });
      }
      if (item.method === 'upi' && !clean(destination.upiId)) {
        throw new BadRequestException({
          code: 'PAYOUT_DESTINATION_REQUIRED',
          message: `UPI id is required for rider ${item.riderId}`,
          riderId: item.riderId,
        });
      }
      const amountPaise = Math.round(Number(item.amount) * 100);
      if (!Number.isFinite(amountPaise) || amountPaise < 1) {
        throw new BadRequestException({
          code: 'PAYOUT_AMOUNT_INVALID',
          message: `Payout amount is invalid for rider ${item.riderId}`,
          riderId: item.riderId,
        });
      }
      return {
        itemId: clean(item.itemId),
        riderId: clean(item.riderId),
        amountPaise,
        method: item.method,
        destination:
          item.method === 'bank'
            ? {
                accountHolderName: clean(destination.accountHolderName),
                accountNumber: clean(destination.bankAccountNumber),
                ifscCode: clean(destination.ifscCode).toUpperCase(),
              }
            : {
                accountHolderName: clean(destination.accountHolderName),
                upiId: clean(destination.upiId),
              },
        ...(item.destinationMasked ? { destinationMasked: item.destinationMasked } : {}),
      };
    });
    const totalAmountPaise = Math.round(Number(input.totalAmount) * 100);
    if (!Number.isFinite(totalAmountPaise) || totalAmountPaise < 1) {
      throw new BadRequestException({ code: 'PAYOUT_AMOUNT_INVALID', message: 'Payout total amount is invalid' });
    }
    const itemsTotalPaise = payloadItems.reduce((sum, item) => sum + item.amountPaise, 0);
    if (itemsTotalPaise !== totalAmountPaise) {
      throw new BadRequestException({
        code: 'PAYOUT_TOTAL_MISMATCH',
        message: 'Payout totalAmount must equal the sum of rider payout items',
      });
    }
    const riderCount = Number(input.riderCount);
    if (!Number.isInteger(riderCount) || riderCount !== payloadItems.length) {
      throw new BadRequestException({
        code: 'PAYOUT_RIDER_COUNT_MISMATCH',
        message: 'Payout riderCount must equal the number of rider payout items',
      });
    }
    const data = await this.request(
      '/payouts',
      {
        batchId: clean(input.batchId),
        companyId: clean(input.companyId),
        currency: 'INR',
        method: input.method,
        totalAmountPaise,
        riderCount,
        periodFrom: input.periodFrom.toISOString(),
        periodTo: input.periodTo.toISOString(),
        ...(input.notes ? { notes: clean(input.notes) } : {}),
        items: payloadItems,
      },
      `payout-batch:${clean(input.companyId)}:${clean(input.batchId)}`.slice(0, 120),
    );
    const reference = clean(data.reference ?? data.id ?? data.payoutId ?? data.payout_id);
    if (!reference) throw payoutUnavailable('INVALID_PROVIDER_RESPONSE');
    const rawStatus = clean(data.status).toLowerCase();
    if (['failed', 'rejected', 'cancelled'].includes(rawStatus)) {
      throw payoutUnavailable('PAYOUT_PROVIDER_REJECTED', { providerStatus: rawStatus });
    }
    let status: RiderPayoutAdapterResult['status'];
    if (rawStatus === 'processing') status = 'processing';
    else if (['', 'pending', 'queued', 'created', 'accepted'].includes(rawStatus)) status = 'pending';
    else throw payoutUnavailable('INVALID_PROVIDER_RESPONSE');
    const itemReferences: Record<string, string> = {};
    if (Array.isArray(data.items)) {
      for (const row of data.items) {
        const riderId = clean(row?.riderId ?? row?.rider_id);
        const ref = clean(row?.reference ?? row?.id ?? row?.transferId ?? row?.transfer_id);
        if (riderId && ref) itemReferences[riderId] = ref;
        const itemId = clean(row?.itemId ?? row?.item_id);
        if (itemId && ref) itemReferences[itemId] = ref;
      }
    }
    return {
      reference,
      provider: clean(data.provider) || this.name,
      status,
      live: true,
      devMode: false,
      disclosure: DELIVERY_LIVE_PAYOUT_DISCLOSURE,
      ...(Object.keys(itemReferences).length ? { itemReferences } : {}),
    };
  }
}

export class UnavailableRiderPayoutAdapter implements RiderPayoutAdapter {
  readonly name = 'payout-unavailable';
  readonly live = false;
  readonly devMode = false;

  constructor(
    readonly reason = 'no live payout provider is wired yet (Track 8.1)',
    readonly missingEnv: string[] = [],
  ) {}

  async createPayout(_input: RiderPayoutAdapterInput): Promise<RiderPayoutAdapterResult> {
    throw new ServiceUnavailableException({
      code: 'PAYOUT_PROVIDER_UNAVAILABLE',
      provider: 'payout',
      reason: this.reason,
      missingEnv: this.missingEnv,
      message: `Rider payout provider is unavailable: ${this.reason}`,
    });
  }
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

/**
 * Resolve the payout adapter. `DELIVERY_PAYOUT_PROVIDER=http` (or `provider`)
 * selects the live generic HTTP adapter when credentials validate (production
 * requires HTTPS + API key); missing/invalid credentials fail closed. `dev`/
 * `noop` is allowed only outside production.
 */
export function resolveRiderPayoutAdapter(
  env: NodeJS.ProcessEnv = process.env,
): RiderPayoutAdapter {
  const selected = String(env?.DELIVERY_PAYOUT_PROVIDER || 'dev').trim().toLowerCase();
  const production = isProductionEnv(env);
  if (selected === 'http' || selected === 'provider') {
    const validation = validateHttpPayoutConfig(env);
    if (validation.ok) return new HttpRiderPayoutAdapter(env);
    return new UnavailableRiderPayoutAdapter(
      validation.reason || 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      validation.missingEnv,
    );
  }
  if (selected === 'dev' || selected === 'noop') {
    if (production) {
      return new UnavailableRiderPayoutAdapter('DEV_ADAPTER_DISABLED_IN_PRODUCTION');
    }
    return new DevRiderPayoutAdapter();
  }
  return new UnavailableRiderPayoutAdapter(`UNSUPPORTED_PROVIDER:${selected}`);
}
