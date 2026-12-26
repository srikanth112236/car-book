import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { RIDE_PASS_DEFAULTS } from '../contracts/ride-money.rules';

/**
 * Pure Local Rides Kwiqdo Pass rules (Phase 6.1).
 *
 * - Plan config: Rs 99/month default (locked `RIDE_PASS_DEFAULTS`) with safe
 *   env overrides and clamping; plan config is snapshotted per pass purchase.
 * - Period arithmetic: one calendar month in IST wall-clock time with day
 *   clamping (Jan 31 -> Feb 28/29); usage counters reset per IST calendar
 *   month (`YYYY-MM`) independent of the pass purchase period.
 * - Public status mapping: `none | active | cancelled_at_period_end | expired`
 *   (pending/failed/refunded purchases expose `none` + payment details).
 * - Entitlement/usage view builders and benefit evaluation (fee waiver,
 *   free cancellations, rental coupon, delivery insurance cover, surge cap).
 *
 * No I/O happens here; the service persists rows and calls the gateway.
 */

export const RIDE_PASS_PUBLIC_STATUSES = [
  'none',
  'active',
  'cancelled_at_period_end',
  'expired',
] as const;
export type RidePassPublicStatus = (typeof RIDE_PASS_PUBLIC_STATUSES)[number];

export const RIDE_PASS_INTERNAL_STATUSES = [
  'pending_payment',
  'active',
  'cancelled_at_period_end',
  'expired',
  'payment_failed',
  'refunded',
] as const;
export type RidePassInternalStatus = (typeof RIDE_PASS_INTERNAL_STATUSES)[number];

export const RIDE_PASS_BENEFIT_METRICS = [
  'fee_waived_ride',
  'free_cancellation',
  'rental_coupon',
  'delivery_insurance_claim',
] as const;
export type RidePassBenefitMetric = (typeof RIDE_PASS_BENEFIT_METRICS)[number];

export const RIDE_PASS_PLAN_ID_DEFAULT = 'wheelhouse_pass_monthly';
export const RIDE_PASS_PLAN_NAME = 'Kwiqdo Pass';
export const RIDE_PASS_BILLING_PERIOD_MONTHS = 1;
export const RIDE_PASS_IST_OFFSET_MINUTES = 330;

export const RIDE_PASS_DISCLOSURE =
  'Kwiqdo Pass: monthly plan (default Rs 99/month) with 40 platform-fee-waived rides/IST month, 2 free cancellations/IST month, rental coupon, delivery insurance cover hook and surge cap; entitlement/usage is server-enforced per IST calendar month. Monthly cashback stacks separately: take 10 payment-settled rides in an IST calendar month to unlock up to ₹250 cashback, applied on rides 11–15 (Pass + 10 rides each worth ₹130 or more = ₹250; Pass + 10 rides any fare = ₹150; no Pass + 10 rides each worth ₹130 or more = ₹150; no Pass + 10 rides any fare = ₹100); unused cashback expires at the end of the month. Auto-renew never charges silently: renewal requires a verified gateway payment.';

export const RIDE_PASS_CASHBACK_DISCLOSURE =
  'Take 10 rides to unlock up to ₹250 cashback (applied on rides 11–15). Monthly cashback is separate from platform-fee waivers: one reward per customer per IST calendar month, auto-applied as up to 5 installments on rides 11–15; cancelled, failed, refunded, zero-fare and test rides do not count, and unused cashback expires at the end of the month.';

/** Reserved coupon code for the monthly pass rental coupon (> Rs 1,500 booking). */
export const RIDE_PASS_RENTAL_COUPON_CODE = 'WHEELHOUSE_PASS_RENTAL';

export const RIDE_PASS_DELIVERY_INSURANCE_HOOK_DISCLOSURE =
  'Kwiqdo Pass delivery-insurance cover hook: up to the configured cover (default Rs 2,000) per IST month; actual delivery insurance activation remains pending legal/insurer sign-off (D8), so this hook records only pass entitlement usage and never claims live coverage.';

export const RIDE_PASS_SURGE_CAP_HOOK_DISCLOSURE =
  'Kwiqdo Pass surge-cap hook: caps any future surge multiplier at the configured bps (default 1.2x); launch has no surge pricing, so the hook is inactive until a surge engine exists.';

export const RIDE_PASS_PLAN_ENV = {
  planId: 'RIDE_PASS_PLAN_ID',
  pricePaise: 'RIDE_PASS_PRICE_PAISE',
  feeWaivedRidesPerMonth: 'RIDE_PASS_FEE_WAIVED_RIDES_PER_MONTH',
  freeCancellationsPerMonth: 'RIDE_PASS_FREE_CANCELLATIONS_PER_MONTH',
  rentalCouponPaise: 'RIDE_PASS_RENTAL_COUPON_PAISE',
  rentalCouponMinBookingPaise: 'RIDE_PASS_RENTAL_COUPON_MIN_BOOKING_PAISE',
  rentalCouponsPerMonth: 'RIDE_PASS_RENTAL_COUPONS_PER_MONTH',
  deliveryInsuranceCoverPaise: 'RIDE_PASS_DELIVERY_INSURANCE_COVER_PAISE',
  deliveryInsuranceClaimsPerMonth: 'RIDE_PASS_DELIVERY_INSURANCE_CLAIMS_PER_MONTH',
  surgeCapBps: 'RIDE_PASS_SURGE_CAP_BPS',
} as const;

export const RIDE_PASS_PLAN_BOUNDS = {
  pricePaise: { min: 1, max: 10_000_000 },
  feeWaivedRidesPerMonth: { min: 0, max: 500 },
  freeCancellationsPerMonth: { min: 0, max: 50 },
  rentalCouponPaise: { min: 0, max: 100_000 },
  rentalCouponMinBookingPaise: { min: 0, max: 10_000_000 },
  rentalCouponsPerMonth: { min: 0, max: 50 },
  deliveryInsuranceCoverPaise: { min: 0, max: 1_000_000 },
  deliveryInsuranceClaimsPerMonth: { min: 0, max: 50 },
  surgeCapBps: { min: 10_000, max: 30_000 },
} as const;

export interface RidePassPlanConfig {
  planId: string;
  planName: string;
  pricePaise: number;
  currency: 'INR';
  billingPeriodMonths: number;
  feeWaivedRidesPerMonth: number;
  freeCancellationsPerMonth: number;
  rentalCouponPaise: number;
  rentalCouponMinBookingPaise: number;
  rentalCouponsPerMonth: number;
  deliveryInsuranceCoverPaise: number;
  deliveryInsuranceClaimsPerMonth: number;
  surgeCapBps: number;
  disclosure: string;
}

export interface RidePassIstMonthBounds {
  monthKey: string;
  start: Date;
  end: Date;
}

export interface RidePassUsageCounters {
  feeWaivedRidesUsed: number;
  freeCancellationsUsed: number;
  rentalCouponsUsed: number;
  deliveryInsuranceClaimsUsed: number;
}

export interface RidePassPublicState {
  active: boolean;
  status: RidePassPublicStatus;
}

export interface RidePassBenefitBenefitView {
  used: number;
  limit: number;
  remaining: number;
  eligible: boolean;
}

export interface RidePassEntitlementsView {
  planId: string;
  planName: string;
  pricePaise: number;
  currency: 'INR';
  billingPeriodMonths: number;
  active: boolean;
  status: RidePassPublicStatus;
  autoRenew: boolean;
  passId?: string;
  periodStart?: string;
  periodEnd?: string;
  istMonthKey: string;
  istMonthStart: string;
  istMonthEnd: string;
  usage: RidePassUsageCounters;
  limits: {
    feeWaivedRidesPerMonth: number;
    freeCancellationsPerMonth: number;
    rentalCouponsPerMonth: number;
    deliveryInsuranceClaimsPerMonth: number;
  };
  benefits: {
    feeWaivedRides: RidePassBenefitBenefitView;
    freeCancellations: RidePassBenefitBenefitView;
    rentalCoupon: RidePassBenefitBenefitView & {
      discountPaise: number;
      minBookingPaise: number;
      code: string;
    };
    deliveryInsurance: RidePassBenefitBenefitView & {
      coverPaise: number;
      insuranceActive: false;
      disclosure: string;
    };
    surgeCap: {
      bps: number;
      active: boolean;
    };
    cashback: {
      disclosure: string;
      tiers: Array<{
        code: string;
        title: string;
        requiresPass: boolean;
        minRides: number;
        minRideFarePaise: number;
        rewardValuePaise: number;
        maxRides: number;
      }>;
    };
  };
  disclosure: string;
}

export interface RidePassBenefitEvaluation {
  metric: RidePassBenefitMetric;
  allowed: boolean;
  reasonCode?: 'RIDE_PASS_NOT_ACTIVE' | 'PASS_LIMIT_REACHED';
  used: number;
  limit: number;
  remaining: number;
  active: boolean;
  status: RidePassPublicStatus;
  passId?: string;
  istMonthKey: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function asValidDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampInt(parsed, bounds.min, bounds.max);
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : 0;
}

function validPlanId(value: unknown): string {
  const raw = clean(value);
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(raw) ? raw : RIDE_PASS_PLAN_ID_DEFAULT;
}

/** Resolve the current pass plan config from env (locked defaults + safe clamps). */
export function resolveRidePassPlanConfig(
  env: NodeJS.ProcessEnv = process.env,
): RidePassPlanConfig {
  return {
    planId: validPlanId(env?.[RIDE_PASS_PLAN_ENV.planId]),
    planName: RIDE_PASS_PLAN_NAME,
    pricePaise: envInt(
      env,
      RIDE_PASS_PLAN_ENV.pricePaise,
      RIDE_PASS_DEFAULTS.pricePaise,
      RIDE_PASS_PLAN_BOUNDS.pricePaise,
    ),
    currency: 'INR',
    billingPeriodMonths: RIDE_PASS_BILLING_PERIOD_MONTHS,
    feeWaivedRidesPerMonth: envInt(
      env,
      RIDE_PASS_PLAN_ENV.feeWaivedRidesPerMonth,
      RIDE_PASS_DEFAULTS.feeWaivedRidesPerMonth,
      RIDE_PASS_PLAN_BOUNDS.feeWaivedRidesPerMonth,
    ),
    freeCancellationsPerMonth: envInt(
      env,
      RIDE_PASS_PLAN_ENV.freeCancellationsPerMonth,
      RIDE_PASS_DEFAULTS.freeCancellationsPerMonth,
      RIDE_PASS_PLAN_BOUNDS.freeCancellationsPerMonth,
    ),
    rentalCouponPaise: envInt(
      env,
      RIDE_PASS_PLAN_ENV.rentalCouponPaise,
      RIDE_PASS_DEFAULTS.rentalCouponPaise,
      RIDE_PASS_PLAN_BOUNDS.rentalCouponPaise,
    ),
    rentalCouponMinBookingPaise: envInt(
      env,
      RIDE_PASS_PLAN_ENV.rentalCouponMinBookingPaise,
      RIDE_PASS_DEFAULTS.rentalCouponMinBookingPaise,
      RIDE_PASS_PLAN_BOUNDS.rentalCouponMinBookingPaise,
    ),
    rentalCouponsPerMonth: envInt(
      env,
      RIDE_PASS_PLAN_ENV.rentalCouponsPerMonth,
      1,
      RIDE_PASS_PLAN_BOUNDS.rentalCouponsPerMonth,
    ),
    deliveryInsuranceCoverPaise: envInt(
      env,
      RIDE_PASS_PLAN_ENV.deliveryInsuranceCoverPaise,
      RIDE_PASS_DEFAULTS.deliveryInsuranceCoverPaise,
      RIDE_PASS_PLAN_BOUNDS.deliveryInsuranceCoverPaise,
    ),
    deliveryInsuranceClaimsPerMonth: envInt(
      env,
      RIDE_PASS_PLAN_ENV.deliveryInsuranceClaimsPerMonth,
      1,
      RIDE_PASS_PLAN_BOUNDS.deliveryInsuranceClaimsPerMonth,
    ),
    surgeCapBps: envInt(
      env,
      RIDE_PASS_PLAN_ENV.surgeCapBps,
      RIDE_PASS_DEFAULTS.surgeCapBps,
      RIDE_PASS_PLAN_BOUNDS.surgeCapBps,
    ),
    disclosure: RIDE_PASS_DISCLOSURE,
  };
}

/** Safe normalization of a persisted plan snapshot (fallback to current env config). */
export function normalizeRidePassPlanSnapshot(
  input: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RidePassPlanConfig {
  const base = resolveRidePassPlanConfig(env);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return base;
  const src = input as Record<string, any>;
  const intOrBase = (key: keyof typeof RIDE_PASS_PLAN_BOUNDS, fallback: number): number => {
    if (src[key] === undefined || src[key] === null || String(src[key]).trim() === '') return fallback;
    const num = Number(src[key]);
    if (!Number.isFinite(num)) return fallback;
    return clampInt(num, RIDE_PASS_PLAN_BOUNDS[key].min, RIDE_PASS_PLAN_BOUNDS[key].max);
  };
  return {
    planId: validPlanId(src.planId ?? base.planId),
    planName: clean(src.planName) || base.planName,
    pricePaise: intOrBase('pricePaise', base.pricePaise),
    currency: 'INR',
    billingPeriodMonths: RIDE_PASS_BILLING_PERIOD_MONTHS,
    feeWaivedRidesPerMonth: intOrBase('feeWaivedRidesPerMonth', base.feeWaivedRidesPerMonth),
    freeCancellationsPerMonth: intOrBase('freeCancellationsPerMonth', base.freeCancellationsPerMonth),
    rentalCouponPaise: intOrBase('rentalCouponPaise', base.rentalCouponPaise),
    rentalCouponMinBookingPaise: intOrBase(
      'rentalCouponMinBookingPaise',
      base.rentalCouponMinBookingPaise,
    ),
    rentalCouponsPerMonth: intOrBase('rentalCouponsPerMonth', base.rentalCouponsPerMonth),
    deliveryInsuranceCoverPaise: intOrBase(
      'deliveryInsuranceCoverPaise',
      base.deliveryInsuranceCoverPaise,
    ),
    deliveryInsuranceClaimsPerMonth: intOrBase(
      'deliveryInsuranceClaimsPerMonth',
      base.deliveryInsuranceClaimsPerMonth,
    ),
    surgeCapBps: intOrBase('surgeCapBps', base.surgeCapBps),
    disclosure: clean(src.disclosure) || base.disclosure,
  };
}

function istShifted(date: Date): Date {
  return new Date(date.getTime() + RIDE_PASS_IST_OFFSET_MINUTES * 60_000);
}

/** IST calendar month key (`YYYY-MM`). */
export function istMonthKey(input: Date | string | number = new Date()): string {
  const date = asValidDate(input);
  if (!date) throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Valid date is required' });
  const shifted = istShifted(date);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Half-open IST calendar month bounds [start, end) as UTC instants. */
export function resolveRideIstMonthBounds(
  input: Date | string | number = new Date(),
): RidePassIstMonthBounds {
  const date = asValidDate(input);
  if (!date) throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Valid date is required' });
  const shifted = istShifted(date);
  const year = shifted.getUTCFullYear();
  const monthIndex = shifted.getUTCMonth();
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const start = new Date(
    Date.UTC(year, monthIndex, 1) - RIDE_PASS_IST_OFFSET_MINUTES * 60_000,
  );
  const end = new Date(
    Date.UTC(year, monthIndex + 1, 1) - RIDE_PASS_IST_OFFSET_MINUTES * 60_000,
  );
  return { monthKey, start, end };
}

/**
 * Add one calendar month preserving IST wall-clock time; day-of-month is
 * clamped to the target month length (Jan 31 + 1 month -> Feb 28/29).
 */
export function addRidePassOneMonthIst(input: Date | string | number): Date {
  const date = asValidDate(input);
  if (!date) throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Valid date is required' });
  const shifted = istShifted(date);
  const year = shifted.getUTCFullYear();
  const monthIndex = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const targetMonthAbsolute = monthIndex + 1;
  const targetYear = year + Math.floor(targetMonthAbsolute / 12);
  const targetMonth = ((targetMonthAbsolute % 12) + 12) % 12;
  const daysInTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTarget);
  const targetShiftedMs = Date.UTC(
    targetYear,
    targetMonth,
    targetDay,
    shifted.getUTCHours(),
    shifted.getUTCMinutes(),
    shifted.getUTCSeconds(),
    shifted.getUTCMilliseconds(),
  );
  return new Date(targetShiftedMs - RIDE_PASS_IST_OFFSET_MINUTES * 60_000);
}

export function buildRidePassUsageId(
  companyId: string,
  customerId: string,
  monthKey: string,
): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_pass_usage_v1',
        clean(companyId),
        clean(customerId),
        clean(monthKey),
      ]),
    )
    .digest('hex');
  return `cpu_${digest.slice(0, 24)}`;
}

export function deterministicRidePassPaymentId(input: {
  companyId: string;
  customerId: string;
  passId: string;
  planId: string;
  amountPaise: number;
  periodStart: Date | string;
}): string {
  const start = asValidDate(input.periodStart);
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_pass_payment_v1',
        clean(input.companyId),
        clean(input.customerId),
        clean(input.passId),
        clean(input.planId),
        Math.trunc(Number(input.amountPaise) || 0),
        start ? start.toISOString() : '',
      ]),
    )
    .digest('hex');
  return `rpp_${digest.slice(0, 20)}`;
}

/** Public status mapping (expiry evaluated at read time). */
export function resolveRidePassPublicStatus(
  pass: Record<string, any> | null | undefined,
  nowInput: Date | string = new Date(),
): RidePassPublicState {
  if (!pass) return { active: false, status: 'none' };
  const now = asValidDate(nowInput) ?? new Date();
  const status = clean(pass.status).toLowerCase();
  if (status === 'active' || status === 'cancelled_at_period_end') {
    const periodEnd = asValidDate(pass.periodEnd);
    // P1.5: an active pass with a failed autopay renewal keeps benefits until
    // its failure-grace boundary (never extends a cancelled-at-period-end pass).
    const graceUntil = status === 'active' ? asValidDate(pass.graceUntil) : null;
    const effectiveEnd =
      graceUntil && (!periodEnd || graceUntil.getTime() > periodEnd.getTime())
        ? graceUntil
        : periodEnd;
    if (!effectiveEnd || effectiveEnd.getTime() <= now.getTime()) {
      return { active: false, status: 'expired' };
    }
    return { active: true, status: status as RidePassPublicStatus };
  }
  if (status === 'expired') return { active: false, status: 'expired' };
  return { active: false, status: 'none' };
}

export function normalizeRidePassUsageCounters(input: unknown): RidePassUsageCounters {
  const src = input && typeof input === 'object' ? (input as Record<string, any>) : {};
  return {
    feeWaivedRidesUsed: nonNegInt(src.feeWaivedRidesUsed),
    freeCancellationsUsed: nonNegInt(src.freeCancellationsUsed),
    rentalCouponsUsed: nonNegInt(src.rentalCouponsUsed),
    deliveryInsuranceClaimsUsed: nonNegInt(src.deliveryInsuranceClaimsUsed),
  };
}

export function buildRidePassEntitlementsView(input: {
  pass?: Record<string, any> | null;
  usage?: unknown;
  plan: RidePassPlanConfig;
  now?: Date | string;
}): RidePassEntitlementsView {
  const now = asValidDate(input.now) ?? new Date();
  const plan = input.plan;
  const pass = input.pass ?? null;
  const usage = normalizeRidePassUsageCounters(input.usage);
  const state = resolveRidePassPublicStatus(pass, now);
  const month = resolveRideIstMonthBounds(now);
  const benefit = (
    used: number,
    limit: number,
  ): RidePassBenefitBenefitView => ({
    used,
    limit,
    remaining: Math.max(0, limit - used),
    eligible: state.active && limit > used,
  });
  const periodStart = asValidDate(pass?.periodStart);
  const periodEnd = asValidDate(pass?.periodEnd);
  const fee = benefit(usage.feeWaivedRidesUsed, plan.feeWaivedRidesPerMonth);
  const cancel = benefit(usage.freeCancellationsUsed, plan.freeCancellationsPerMonth);
  const rental = benefit(usage.rentalCouponsUsed, plan.rentalCouponsPerMonth);
  const insurance = benefit(
    usage.deliveryInsuranceClaimsUsed,
    plan.deliveryInsuranceClaimsPerMonth,
  );
  return {
    planId: plan.planId,
    planName: plan.planName,
    pricePaise: plan.pricePaise,
    currency: plan.currency,
    billingPeriodMonths: plan.billingPeriodMonths,
    active: state.active,
    status: state.status,
    autoRenew: pass ? pass.autoRenew !== false : false,
    ...(pass?.passId ? { passId: String(pass.passId) } : {}),
    ...(periodStart ? { periodStart: periodStart.toISOString() } : {}),
    ...(periodEnd ? { periodEnd: periodEnd.toISOString() } : {}),
    istMonthKey: month.monthKey,
    istMonthStart: month.start.toISOString(),
    istMonthEnd: month.end.toISOString(),
    usage: { ...usage },
    limits: {
      feeWaivedRidesPerMonth: plan.feeWaivedRidesPerMonth,
      freeCancellationsPerMonth: plan.freeCancellationsPerMonth,
      rentalCouponsPerMonth: plan.rentalCouponsPerMonth,
      deliveryInsuranceClaimsPerMonth: plan.deliveryInsuranceClaimsPerMonth,
    },
    benefits: {
      feeWaivedRides: fee,
      freeCancellations: cancel,
      rentalCoupon: {
        ...rental,
        discountPaise: plan.rentalCouponPaise,
        minBookingPaise: plan.rentalCouponMinBookingPaise,
        code: RIDE_PASS_RENTAL_COUPON_CODE,
      },
      deliveryInsurance: {
        ...insurance,
        coverPaise: plan.deliveryInsuranceCoverPaise,
        insuranceActive: false as const,
        disclosure: RIDE_PASS_DELIVERY_INSURANCE_HOOK_DISCLOSURE,
      },
      surgeCap: {
        bps: plan.surgeCapBps,
        active: state.active,
      },
      cashback: {
        disclosure: RIDE_PASS_CASHBACK_DISCLOSURE,
        tiers: [
          {
            code: 'CASHBACK_PASS_VALUE',
            title: '₹250 cashback with Pass',
            requiresPass: true,
            minRides: 10,
            minRideFarePaise: 13_000,
            rewardValuePaise: 25_000,
            maxRides: 5,
          },
          {
            code: 'CASHBACK_PASS_ANY',
            title: '₹150 cashback with Pass',
            requiresPass: true,
            minRides: 10,
            minRideFarePaise: 0,
            rewardValuePaise: 15_000,
            maxRides: 5,
          },
          {
            code: 'CASHBACK_NOPASS_VALUE',
            title: '₹150 cashback on ₹130+ rides',
            requiresPass: false,
            minRides: 10,
            minRideFarePaise: 13_000,
            rewardValuePaise: 15_000,
            maxRides: 5,
          },
          {
            code: 'CASHBACK_NOPASS_ANY',
            title: '₹100 cashback on any rides',
            requiresPass: false,
            minRides: 10,
            minRideFarePaise: 0,
            rewardValuePaise: 10_000,
            maxRides: 5,
          },
        ],
      },
    },
    disclosure: plan.disclosure,
  };
}

function benefitCounterFor(metric: RidePassBenefitMetric): {
  key: keyof RidePassUsageCounters;
  limitKey: keyof RidePassPlanConfig;
} {
  switch (metric) {
    case 'fee_waived_ride':
      return { key: 'feeWaivedRidesUsed', limitKey: 'feeWaivedRidesPerMonth' };
    case 'free_cancellation':
      return { key: 'freeCancellationsUsed', limitKey: 'freeCancellationsPerMonth' };
    case 'rental_coupon':
      return { key: 'rentalCouponsUsed', limitKey: 'rentalCouponsPerMonth' };
    case 'delivery_insurance_claim':
      return {
        key: 'deliveryInsuranceClaimsUsed',
        limitKey: 'deliveryInsuranceClaimsPerMonth',
      };
  }
}

/** Evaluate whether one pass benefit is currently usable for the IST month. */
export function evaluateRidePassBenefit(input: {
  plan: RidePassPlanConfig;
  pass?: Record<string, any> | null;
  usage?: unknown;
  metric: RidePassBenefitMetric | string;
  now?: Date | string;
}): RidePassBenefitEvaluation {
  const metric = String(input.metric ?? '').trim().toLowerCase() as RidePassBenefitMetric;
  if (!(RIDE_PASS_BENEFIT_METRICS as readonly string[]).includes(metric)) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      message: `Unknown pass benefit metric '${metric}'`,
    });
  }
  const now = asValidDate(input.now) ?? new Date();
  const state = resolveRidePassPublicStatus(input.pass, now);
  const month = resolveRideIstMonthBounds(now);
  const usage = normalizeRidePassUsageCounters(input.usage);
  const { key, limitKey } = benefitCounterFor(metric);
  const used = usage[key];
  const limit = Math.max(0, Math.trunc(Number(input.plan[limitKey]) || 0));
  const remaining = Math.max(0, limit - used);
  if (!state.active) {
    return {
      metric,
      allowed: false,
      reasonCode: 'RIDE_PASS_NOT_ACTIVE',
      used,
      limit,
      remaining,
      active: false,
      status: state.status,
      ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
      istMonthKey: month.monthKey,
    };
  }
  if (used >= limit) {
    return {
      metric,
      allowed: false,
      reasonCode: 'PASS_LIMIT_REACHED',
      used,
      limit,
      remaining: 0,
      active: true,
      status: state.status,
      ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
      istMonthKey: month.monthKey,
    };
  }
  return {
    metric,
    allowed: true,
    used,
    limit,
    remaining,
    active: true,
    status: state.status,
    ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
    istMonthKey: month.monthKey,
  };
}

export type RidePassBenefitHookReasonCode =
  | 'RIDE_PASS_NOT_ACTIVE'
  | 'PASS_LIMIT_REACHED'
  | 'PASS_COUPON_MIN_BOOKING_NOT_MET'
  | 'PASS_COUPON_NOT_CONFIGURED'
  | 'PASS_INSURANCE_COVER_NOT_CONFIGURED';

export interface RidePassRentalCouponEvaluation {
  metric: 'rental_coupon';
  code: typeof RIDE_PASS_RENTAL_COUPON_CODE;
  allowed: boolean;
  reasonCode?: RidePassBenefitHookReasonCode;
  discountPaise: number;
  bookingSubtotalPaise: number;
  minBookingPaise: number;
  used: number;
  limit: number;
  remaining: number;
  active: boolean;
  status: RidePassPublicStatus;
  passId?: string;
  istMonthKey: string;
  planId: string;
}

function assertNonNegativePaise(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      message: `${label} must be a non-negative integer paise amount`,
    });
  }
  return num;
}

/**
 * Evaluate the monthly pass rental coupon for a rental booking subtotal.
 * The booking must be strictly greater than `rentalCouponMinBookingPaise`
 * (default Rs 1,500 = 150000 paise) and the customer must have an active
 * pass with unused monthly rental-coupon quota. Read-only; `consumeRentalCoupon`
 * in the entitlement service records the idempotent usage increment.
 */
export function evaluateRidePassRentalCoupon(input: {
  plan: RidePassPlanConfig;
  pass?: Record<string, any> | null;
  usage?: unknown;
  bookingSubtotalPaise: number;
  now?: Date | string;
}): RidePassRentalCouponEvaluation {
  const now = asValidDate(input.now) ?? new Date();
  const state = resolveRidePassPublicStatus(input.pass, now);
  const month = resolveRideIstMonthBounds(now);
  const usage = normalizeRidePassUsageCounters(input.usage);
  const used = usage.rentalCouponsUsed;
  const limit = Math.max(0, Math.trunc(Number(input.plan.rentalCouponsPerMonth) || 0));
  const remaining = Math.max(0, limit - used);
  const minBookingPaise = Math.max(
    0,
    Math.trunc(Number(input.plan.rentalCouponMinBookingPaise) || 0),
  );
  const couponPaise = Math.max(0, Math.trunc(Number(input.plan.rentalCouponPaise) || 0));
  const bookingSubtotalPaise = assertNonNegativePaise(
    input.bookingSubtotalPaise,
    'bookingSubtotalPaise',
  );
  const base = {
    metric: 'rental_coupon' as const,
    code: RIDE_PASS_RENTAL_COUPON_CODE as typeof RIDE_PASS_RENTAL_COUPON_CODE,
    bookingSubtotalPaise,
    minBookingPaise,
    used,
    limit,
    remaining,
    active: state.active,
    status: state.status,
    ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
    istMonthKey: month.monthKey,
    planId: input.plan.planId,
  };
  if (!state.active) {
    return { ...base, allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE', discountPaise: 0 };
  }
  if (bookingSubtotalPaise <= minBookingPaise) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'PASS_COUPON_MIN_BOOKING_NOT_MET',
      discountPaise: 0,
    };
  }
  if (used >= limit) {
    return { ...base, allowed: false, reasonCode: 'PASS_LIMIT_REACHED', discountPaise: 0 };
  }
  if (couponPaise <= 0) {
    return { ...base, allowed: false, reasonCode: 'PASS_COUPON_NOT_CONFIGURED', discountPaise: 0 };
  }
  return {
    ...base,
    allowed: true,
    discountPaise: Math.min(couponPaise, bookingSubtotalPaise),
  };
}

export interface RidePassDeliveryInsuranceEvaluation {
  metric: 'delivery_insurance_claim';
  allowed: boolean;
  reasonCode?: RidePassBenefitHookReasonCode;
  claimPaise: number;
  approvedPaise: number;
  uncoveredPaise: number;
  coverPaise: number;
  used: number;
  limit: number;
  remaining: number;
  active: boolean;
  status: RidePassPublicStatus;
  passId?: string;
  istMonthKey: string;
  planId: string;
  insuranceActive: false;
  disclosure: string;
}

/**
 * Evaluate the delivery-insurance cover hook up to the configured cover
 * (default 200000 paise = Rs 2,000) per IST month. The hook never claims live
 * insurance: actual delivery insurance activation stays pending D8 sign-off.
 */
export function evaluateRidePassDeliveryInsuranceClaim(input: {
  plan: RidePassPlanConfig;
  pass?: Record<string, any> | null;
  usage?: unknown;
  claimPaise: number;
  now?: Date | string;
}): RidePassDeliveryInsuranceEvaluation {
  const now = asValidDate(input.now) ?? new Date();
  const state = resolveRidePassPublicStatus(input.pass, now);
  const month = resolveRideIstMonthBounds(now);
  const usage = normalizeRidePassUsageCounters(input.usage);
  const used = usage.deliveryInsuranceClaimsUsed;
  const limit = Math.max(
    0,
    Math.trunc(Number(input.plan.deliveryInsuranceClaimsPerMonth) || 0),
  );
  const remaining = Math.max(0, limit - used);
  const coverPaise = Math.max(
    0,
    Math.trunc(Number(input.plan.deliveryInsuranceCoverPaise) || 0),
  );
  const claimPaise = assertNonNegativePaise(input.claimPaise, 'claimPaise');
  if (claimPaise <= 0) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      message: 'claimPaise must be a positive integer paise amount',
    });
  }
  const base = {
    metric: 'delivery_insurance_claim' as const,
    claimPaise,
    coverPaise,
    used,
    limit,
    remaining,
    active: state.active,
    status: state.status,
    ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
    istMonthKey: month.monthKey,
    planId: input.plan.planId,
    insuranceActive: false as const,
    disclosure: RIDE_PASS_DELIVERY_INSURANCE_HOOK_DISCLOSURE,
  };
  if (!state.active) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'RIDE_PASS_NOT_ACTIVE',
      approvedPaise: 0,
      uncoveredPaise: 0,
    };
  }
  if (used >= limit) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'PASS_LIMIT_REACHED',
      approvedPaise: 0,
      uncoveredPaise: 0,
    };
  }
  if (coverPaise <= 0) {
    return {
      ...base,
      allowed: false,
      reasonCode: 'PASS_INSURANCE_COVER_NOT_CONFIGURED',
      approvedPaise: 0,
      uncoveredPaise: 0,
    };
  }
  const approvedPaise = Math.min(claimPaise, coverPaise);
  return {
    ...base,
    allowed: true,
    approvedPaise,
    uncoveredPaise: claimPaise - approvedPaise,
  };
}

export interface RidePassSurgeCapEvaluation {
  metric: 'surge_cap';
  passActive: boolean;
  status: RidePassPublicStatus;
  passId?: string;
  planId: string;
  istMonthKey: string;
  capBps: number;
  requestedSurgeBps: number;
  effectiveSurgeBps: number;
  capped: boolean;
  surgePricingActive: false;
}

/**
 * Surge-cap hook: when a pass is active, any future surge multiplier above
 * `surgeCapBps` (default 12000 bps = 1.2x) is capped to the plan value. Launch
 * has no surge pricing yet, so `surgePricingActive` is always false and the
 * fare engine is unchanged until a surge engine exists.
 */
export function evaluateRidePassSurgeCap(input: {
  plan: RidePassPlanConfig;
  pass?: Record<string, any> | null;
  requestedSurgeBps: number;
  now?: Date | string;
}): RidePassSurgeCapEvaluation {
  const requested = Number(input.requestedSurgeBps);
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 100_000) {
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      message: 'requestedSurgeBps must be an integer between 0 and 100000',
    });
  }
  const now = asValidDate(input.now) ?? new Date();
  const state = resolveRidePassPublicStatus(input.pass, now);
  const month = resolveRideIstMonthBounds(now);
  const capBps = Math.max(10_000, Math.trunc(Number(input.plan.surgeCapBps) || 10_000));
  const capped = state.active && requested > capBps;
  return {
    metric: 'surge_cap',
    passActive: state.active,
    status: state.status,
    ...(input.pass?.passId ? { passId: String(input.pass.passId) } : {}),
    planId: input.plan.planId,
    istMonthKey: month.monthKey,
    capBps,
    requestedSurgeBps: requested,
    effectiveSurgeBps: capped ? capBps : requested,
    capped,
    surgePricingActive: false,
  };
}

export function normalizeRidePassSubscribeInput(input: unknown): {
  autoRenew: boolean;
  paymentOrderId?: string;
} {
  if (input === undefined || input === null) return { autoRenew: true };
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Pass subscribe body must be an object' });
  }
  const src = input as Record<string, any>;
  if (src.autoRenew !== undefined && src.autoRenew !== null && typeof src.autoRenew !== 'boolean') {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'autoRenew must be a boolean' });
  }
  const paymentOrderId = clean(src.paymentOrderId) || undefined;
  return {
    autoRenew: src.autoRenew === undefined || src.autoRenew === null ? true : src.autoRenew,
    ...(paymentOrderId ? { paymentOrderId } : {}),
  };
}
