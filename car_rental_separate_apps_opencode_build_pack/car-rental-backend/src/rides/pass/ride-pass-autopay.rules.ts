import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { RIDE_PASS_PLAN_ID_DEFAULT } from './ride-pass.rules';

/**
 * Pure Local Rides Kwiqdo Pass trial + UPI autopay rules (P1.5).
 *
 * - Trial: one lifetime claim per customer (`customer_pass_trials`), trial
 *   length and price (default 7 days, Rs 1; Rs 0 supported) are env-driven
 *   and clamped. A trial is a normal pass row (same 40 fee waivers / 10%
 *   discount benefits) with a short `periodEnd`.
 * - Autopay: monthly UPI mandate/subscription via the configured payment
 *   provider. Activation happens ONLY on a verified webhook; each renewal
 *   charge is a verified webhook that extends the pass and appends a receipt
 *   (never a silent local charge). Cancel keeps benefits to period end.
 * - Failure grace + retry schedule: failed renewal charges increment retry
 *   state, extend entitlement to `graceUntil` (periodEnd + grace days), and
 *   schedule retry metadata; exhausting retry attempts halts the mandate.
 *
 * No I/O happens here; the service persists rows and calls the gateway.
 */

export const RIDE_PASS_TRIAL_STATUSES = [
  'pending_payment',
  'active',
  'converted',
  'expired',
  'refunded',
] as const;
export type RidePassTrialStatus = (typeof RIDE_PASS_TRIAL_STATUSES)[number];

export const RIDE_PASS_AUTOPAY_STATUSES = [
  'pending_authorization',
  'active',
  'cancel_at_period_end',
  'cancelled',
  'revoked',
  'failed',
] as const;
export type RidePassAutopayStatus = (typeof RIDE_PASS_AUTOPAY_STATUSES)[number];

export const RIDE_PASS_TRIAL_DISCLOSURE =
  'Kwiqdo Pass trial: one lifetime trial per customer (default 7 days, Rs 1; configurable). Trial includes the same Pass benefits as a paid month. At trial end it auto-converts to the monthly Pass (default Rs 99/month) only through a verified autopay charge webhook when an authorized UPI autopay mandate is active and auto-convert is enabled; otherwise the trial simply expires with no charge. No silent charges.';

export const RIDE_PASS_AUTOPAY_DISCLOSURE =
  'UPI autopay: authorizing the mandate does not charge you. Each monthly Pass charge (default Rs 99) happens only through the payment provider and is recorded as a receipt after a verified webhook. Failed charges are retried by the provider with a short grace period; after the retry limit the mandate stops. Cancel at any time: benefits continue until the current period end and no further charge is made. You can also revoke the mandate in your UPI app.';

export const RIDE_PASS_AUTOPAY_ENV = {
  maxRetries: 'RIDE_PASS_AUTOPAY_MAX_RETRIES',
  graceDays: 'RIDE_PASS_AUTOPAY_GRACE_DAYS',
  retryBaseHours: 'RIDE_PASS_AUTOPAY_RETRY_BASE_HOURS',
  maxCycles: 'RIDE_PASS_AUTOPAY_MAX_CYCLES',
  trialDays: 'RIDE_PASS_TRIAL_DAYS',
  trialPricePaise: 'RIDE_PASS_TRIAL_PRICE_PAISE',
} as const;

export const RIDE_PASS_AUTOPAY_BOUNDS = {
  maxRetries: { min: 1, max: 10 },
  graceDays: { min: 0, max: 14 },
  retryBaseHours: { min: 1, max: 72 },
  maxCycles: { min: 12, max: 600 },
  trialDays: { min: 1, max: 30 },
  trialPricePaise: { min: 0, max: 10_000 },
} as const;

export interface RidePassTrialConfig {
  trialDays: number;
  pricePaise: number;
  maxPricePaise: number;
  currency: 'INR';
  disclosure: string;
}

export interface RidePassAutopayConfig {
  maxRetries: number;
  graceDays: number;
  retryBaseHours: number;
  maxCycles: number;
  disclosure: string;
}

export interface RidePassTrialView {
  eligible: boolean;
  claimed: boolean;
  active: boolean;
  status: 'eligible' | RidePassTrialStatus;
  trialDays: number;
  pricePaise: number;
  autoConvert: boolean;
  reasonCode?: 'TRIAL_ALREADY_CLAIMED' | 'ACTIVE_PASS_EXISTS';
  periodStart?: string;
  periodEnd?: string;
  passId?: string;
  disclosure: string;
}

export interface RidePassAutopayChargeView {
  chargeId: string;
  passId?: string;
  providerPaymentId?: string;
  amountPaise: number;
  receiptId?: string;
  periodStart: string;
  periodEnd: string;
  chargedAt: string;
  renewal?: boolean;
}

export interface RidePassAutopayView {
  status: RidePassAutopayStatus | 'none';
  active: boolean;
  live: boolean;
  cancelAtPeriodEnd: boolean;
  autopayId?: string;
  provider?: string;
  providerSubscriptionId?: string;
  planId: string;
  amountPaise: number;
  currency: 'INR';
  maxCycles: number;
  startedAt?: string;
  authorizedAt?: string;
  cancelledAt?: string;
  revokedAt?: string;
  nextChargeAt?: string;
  lastChargeAt?: string;
  lastPaymentId?: string;
  retryCount: number;
  retryLimit: number;
  nextRetryAt?: string;
  graceUntil?: string;
  lastFailureReason?: string;
  authorization?: Record<string, any>;
  charges?: RidePassAutopayChargeView[];
  disclosure: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function clampEnvInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
  options: { allowZero?: boolean } = {},
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  const normalized = options.allowZero
    ? Math.min(bounds.max, Math.max(0, Math.trunc(parsed)))
    : Math.min(bounds.max, Math.max(bounds.min, Math.trunc(parsed)));
  return normalized;
}

export function resolveRidePassTrialConfig(
  env: NodeJS.ProcessEnv = process.env,
): RidePassTrialConfig {
  const maxPricePaise = RIDE_PASS_AUTOPAY_BOUNDS.trialPricePaise.max;
  return {
    trialDays: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.trialDays,
      7,
      RIDE_PASS_AUTOPAY_BOUNDS.trialDays,
    ),
    pricePaise: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.trialPricePaise,
      100,
      RIDE_PASS_AUTOPAY_BOUNDS.trialPricePaise,
      { allowZero: true },
    ),
    maxPricePaise,
    currency: 'INR',
    disclosure: RIDE_PASS_TRIAL_DISCLOSURE,
  };
}

export function resolveRidePassAutopayConfig(
  env: NodeJS.ProcessEnv = process.env,
): RidePassAutopayConfig {
  return {
    maxRetries: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.maxRetries,
      3,
      RIDE_PASS_AUTOPAY_BOUNDS.maxRetries,
    ),
    graceDays: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.graceDays,
      3,
      RIDE_PASS_AUTOPAY_BOUNDS.graceDays,
      { allowZero: true },
    ),
    retryBaseHours: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.retryBaseHours,
      24,
      RIDE_PASS_AUTOPAY_BOUNDS.retryBaseHours,
    ),
    maxCycles: clampEnvInt(
      env,
      RIDE_PASS_AUTOPAY_ENV.maxCycles,
      120,
      RIDE_PASS_AUTOPAY_BOUNDS.maxCycles,
    ),
    disclosure: RIDE_PASS_AUTOPAY_DISCLOSURE,
  };
}

export const RIDE_PASS_PLANS = ['monthly', 'trial'] as const;
export type RidePassPlan = (typeof RIDE_PASS_PLANS)[number];

/** Parse the additive subscribe plan choice (defaults to monthly). */
export function normalizeRidePassPlanChoice(input: unknown): {
  plan: RidePassPlan;
  autoConvert: boolean;
} {
  if (input === undefined || input === null) return { plan: 'monthly', autoConvert: true };
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      reasonCode: 'PASS_PLAN_INVALID',
      message: 'Pass subscribe body must be an object',
    });
  }
  const src = input as Record<string, any>;
  const rawPlan = src.plan === undefined || src.plan === null ? 'monthly' : clean(src.plan).toLowerCase();
  if (!(RIDE_PASS_PLANS as readonly string[]).includes(rawPlan)) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      reasonCode: 'PASS_PLAN_INVALID',
      message: 'plan must be monthly or trial',
    });
  }
  if (src.autoConvert !== undefined && src.autoConvert !== null && typeof src.autoConvert !== 'boolean') {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      reasonCode: 'PASS_PLAN_INVALID',
      message: 'autoConvert must be a boolean',
    });
  }
  return {
    plan: rawPlan as RidePassPlan,
    autoConvert: src.autoConvert === undefined || src.autoConvert === null ? true : src.autoConvert,
  };
}

/** Calendar-day addition in IST wall-clock terms (trial length). */
export function addRidePassDaysIst(input: Date | string | number, days: number): Date {
  const base = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(base.getTime())) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Valid date is required' });
  }
  const wholeDays = Math.max(0, Math.trunc(Number(days) || 0));
  return new Date(base.getTime() + wholeDays * 86_400_000);
}

export function deterministicRidePassTrialId(companyId: string, customerId: string): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify(['ride_pass_trial_v1', clean(companyId), clean(customerId)]),
    )
    .digest('hex');
  return `rpt_${digest.slice(0, 20)}`;
}

export function deterministicRidePassAutopayId(input: {
  companyId: string;
  customerId: string;
  sequence: number;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_pass_autopay_v1',
        clean(input.companyId),
        clean(input.customerId),
        Math.max(0, Math.trunc(Number(input.sequence) || 0)),
      ]),
    )
    .digest('hex');
  return `rpa_${digest.slice(0, 20)}`;
}

export function computeRidePassAutopayRetryAt(
  from: Date | string | number,
  attempt: number,
  baseHours: number,
): Date {
  const base = from instanceof Date ? from : new Date(from);
  const safeAttempt = Math.max(1, Math.trunc(Number(attempt) || 1));
  const hours = Math.max(1, Math.trunc(Number(baseHours) || 24)) * safeAttempt;
  return new Date(base.getTime() + Math.min(72, hours) * 3_600_000);
}

export function computeRidePassAutopayGraceUntil(
  periodEnd: Date | string | number | null | undefined,
  now: Date | string | number,
  graceDays: number,
): Date | undefined {
  const days = Math.max(0, Math.trunc(Number(graceDays) || 0));
  if (days <= 0) return undefined;
  const nowDate = now instanceof Date ? now : new Date(now);
  const end = periodEnd ? new Date(periodEnd) : null;
  const base =
    end && Number.isFinite(end.getTime()) && end.getTime() > nowDate.getTime() ? end : nowDate;
  return new Date(base.getTime() + days * 86_400_000);
}

export function buildRidePassTrialView(input: {
  trial?: Record<string, any> | null;
  hasActivePass: boolean;
  now?: Date;
  config: RidePassTrialConfig;
}): RidePassTrialView {
  const config = input.config;
  const trial = input.trial ?? null;
  const common = {
    trialDays: config.trialDays,
    pricePaise: config.pricePaise,
    disclosure: config.disclosure,
  };
  if (!trial) {
    const eligible = !input.hasActivePass;
    return {
      ...common,
      eligible,
      claimed: false,
      active: false,
      status: 'eligible',
      autoConvert: true,
      ...(eligible ? {} : { reasonCode: 'ACTIVE_PASS_EXISTS' as const }),
    };
  }
  const rawStatus = clean(trial.status).toLowerCase();
  const status: RidePassTrialStatus = (RIDE_PASS_TRIAL_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as RidePassTrialStatus)
    : 'pending_payment';
  const periodStart = trial.periodStart ? new Date(trial.periodStart) : null;
  const periodEnd = trial.periodEnd ? new Date(trial.periodEnd) : null;
  const active = status === 'active';
  return {
    ...common,
    trialDays: Math.max(1, Math.trunc(Number(trial.trialDays) || config.trialDays)),
    pricePaise: Math.max(0, Math.trunc(Number(trial.pricePaise ?? config.pricePaise) || 0)),
    eligible: false,
    claimed: true,
    active,
    status,
    autoConvert: trial.autoConvert !== false,
    reasonCode: 'TRIAL_ALREADY_CLAIMED',
    ...(trial.passId ? { passId: String(trial.passId) } : {}),
    ...(periodStart && Number.isFinite(periodStart.getTime())
      ? { periodStart: periodStart.toISOString() }
      : {}),
    ...(periodEnd && Number.isFinite(periodEnd.getTime())
      ? { periodEnd: periodEnd.toISOString() }
      : {}),
  };
}

function isoOrUndefined(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function buildRidePassAutopayView(input: {
  autopay?: Record<string, any> | null;
  planId?: string;
  amountPaise: number;
  config: RidePassAutopayConfig;
}): RidePassAutopayView {
  const config = input.config;
  const row = input.autopay ?? null;
  const planId = clean(row?.planId) || clean(input.planId) || RIDE_PASS_PLAN_ID_DEFAULT;
  const amountPaise = Math.max(
    0,
    Math.trunc(Number(row?.amountPaise ?? input.amountPaise) || 0),
  );
  if (!row) {
    return {
      status: 'none',
      active: false,
      live: false,
      cancelAtPeriodEnd: false,
      planId,
      amountPaise,
      currency: 'INR',
      maxCycles: config.maxCycles,
      retryCount: 0,
      retryLimit: config.maxRetries,
      disclosure: config.disclosure,
    };
  }
  const rawStatus = clean(row.status).toLowerCase();
  const status: RidePassAutopayStatus = (RIDE_PASS_AUTOPAY_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? (rawStatus as RidePassAutopayStatus)
    : 'pending_authorization';
  const charges = Array.isArray(row.charges) ? row.charges : [];
  return {
    status,
    active: status === 'active',
    live: row.isLive === true,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd === true || status === 'cancel_at_period_end',
    ...(row.autopayId ? { autopayId: String(row.autopayId) } : {}),
    ...(row.provider ? { provider: String(row.provider) } : {}),
    ...(row.providerSubscriptionId
      ? { providerSubscriptionId: String(row.providerSubscriptionId) }
      : {}),
    planId,
    amountPaise,
    currency: 'INR',
    maxCycles: Math.max(1, Math.trunc(Number(row.maxCycles) || config.maxCycles)),
    retryCount: Math.max(0, Math.trunc(Number(row.consecutiveFailures) || 0)),
    retryLimit: config.maxRetries,
    ...(isoOrUndefined(row.startedAt) ? { startedAt: isoOrUndefined(row.startedAt) } : {}),
    ...(isoOrUndefined(row.authorizedAt) ? { authorizedAt: isoOrUndefined(row.authorizedAt) } : {}),
    ...(isoOrUndefined(row.cancelledAt) ? { cancelledAt: isoOrUndefined(row.cancelledAt) } : {}),
    ...(isoOrUndefined(row.revokedAt) ? { revokedAt: isoOrUndefined(row.revokedAt) } : {}),
    ...(isoOrUndefined(row.nextChargeAt) ? { nextChargeAt: isoOrUndefined(row.nextChargeAt) } : {}),
    ...(isoOrUndefined(row.lastChargeAt) ? { lastChargeAt: isoOrUndefined(row.lastChargeAt) } : {}),
    ...(row.lastPaymentId ? { lastPaymentId: String(row.lastPaymentId) } : {}),
    ...(isoOrUndefined(row.nextRetryAt) ? { nextRetryAt: isoOrUndefined(row.nextRetryAt) } : {}),
    ...(isoOrUndefined(row.graceUntil) ? { graceUntil: isoOrUndefined(row.graceUntil) } : {}),
    ...(row.lastFailureReason ? { lastFailureReason: String(row.lastFailureReason) } : {}),
    ...(row.authorization && typeof row.authorization === 'object'
      ? { authorization: { ...row.authorization } }
      : {}),
    ...(charges.length
      ? {
          charges: charges.map((charge: any, index: number) => ({
            chargeId: String(charge?.chargeId || charge?.paymentId || `charge_${index + 1}`),
            ...(charge?.passId ? { passId: String(charge.passId) } : {}),
            ...(charge?.providerPaymentId
              ? { providerPaymentId: String(charge.providerPaymentId) }
              : {}),
            amountPaise: Math.max(0, Math.trunc(Number(charge?.amountPaise) || 0)),
            ...(charge?.receiptId ? { receiptId: String(charge.receiptId) } : {}),
            periodStart: isoOrUndefined(charge?.periodStart) ?? '',
            periodEnd: isoOrUndefined(charge?.periodEnd) ?? '',
            chargedAt: isoOrUndefined(charge?.chargedAt) ?? '',
            renewal: charge?.renewal === true,
          })),
        }
      : {}),
    disclosure: config.disclosure,
  };
}

/** Server-driven exact discount math for the Pass screen. */
export function buildRidePassDiscountMath(): {
  funding: 'platform';
  base: 'fare_before_tax';
  pass: { rateBps: number; perRideCapPaise: number; monthlyCapPaise: number };
  noPass: {
    rateBps: number;
    rideOrdinals: number[];
    perRideCapPaise: number;
    monthlyCapPaise: number;
  };
} {
  return {
    funding: 'platform',
    base: 'fare_before_tax',
    pass: { rateBps: 1000, perRideCapPaise: 5_000, monthlyCapPaise: 50_000 },
    noPass: {
      rateBps: 500,
      rideOrdinals: [1, 3, 5],
      perRideCapPaise: 3_000,
      monthlyCapPaise: 20_000,
    },
  };
}
