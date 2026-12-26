import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { istDayKey } from '../contracts/ride-money.rules';
import {
  DEFAULT_RIDE_PAYOUT_SPEED_SLAB,
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_DAILY_MAX_PER_DAY,
  RIDE_PAYOUT_SPEED_SLABS,
  type RidePayoutSpeedSlab,
} from '../contracts/ride-domain';

export {
  DEFAULT_RIDE_PAYOUT_SPEED_SLAB,
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_DAILY_MAX_PER_DAY,
  RIDE_PAYOUT_SPEED_SLABS,
  type RidePayoutSpeedSlab,
};

/**
 * Pure payout speed-slab + 1-request-per-IST-day rules.
 *
 * Speed slabs:
 *  - `instant_15m`: priority payout (~15 minutes), configurable flat fee
 *    (`INSTANT_PAYOUT_FEE_PAISE`, default Rs 5). Fee is always 0 on T+1/T+2.
 *  - `t_plus_1`: next-day payout, Rs 0 fee.
 *  - `t_plus_2`: standard payout (up to 2 business days), Rs 0 fee.
 *
 * Daily quota: at most 1 payout request per pilot per IST calendar day
 * (00:00:00.000 to 23:59:59.999 Asia/Kolkata), regardless of speed slab.
 * Requests are rejected with HTTP 429 `PAYOUT_DAILY_LIMIT_REACHED` and
 * `nextAllowedAt` = next IST midnight.
 *
 * No I/O lives here; services persist rows and call providers.
 */

export const INSTANT_PAYOUT_FEE_ENV = 'INSTANT_PAYOUT_FEE_PAISE';
export const INSTANT_PAYOUT_FEE_DEFAULT_PAISE = 500;

export const RIDE_PAYOUT_SLAB_LABELS: Record<RidePayoutSpeedSlab, string> = {
  instant_15m: '15-Minute Priority',
  t_plus_1: 'Next-Day (T+1)',
  t_plus_2: 'Standard (T+2)',
};

export const RIDE_PAYOUT_SLAB_ARRIVAL_LABELS: Record<RidePayoutSpeedSlab, string> = {
  instant_15m: 'Within ~15 minutes',
  t_plus_1: 'Next business day',
  t_plus_2: 'Up to 2 business days',
};

export const RIDE_PAYOUT_SLABS_DISCLOSURE =
  '1 payout request per day (IST). Next-Day (T+1) and Standard (T+2) are always Rs 0 fee. 15-Minute Priority carries a flat configured fee.';

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;

function invalid(message: string, reasonCode = 'INVALID_PAYOUT_SLAB'): BadRequestException {
  return new BadRequestException({
    code: 'RIDE_PAYOUT_INVALID',
    reasonCode,
    message,
  });
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function isRidePayoutSpeedSlab(value: unknown): value is RidePayoutSpeedSlab {
  return (
    typeof value === 'string' &&
    (RIDE_PAYOUT_SPEED_SLABS as readonly string[]).includes(value.trim().toLowerCase())
  );
}

/** Map legacy `standard|same_day|instant` speeds to the new slab vocabulary. */
export function legacyPayoutSpeedToSlab(value: unknown): RidePayoutSpeedSlab | undefined {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'instant' || raw === 'same_day' || raw === 'instant_15m') return 'instant_15m';
  if (raw === 'standard' || raw === 't_plus_1') return 't_plus_1';
  if (raw === 't_plus_2') return 't_plus_2';
  return undefined;
}

/**
 * Normalize `speedSlab` (canonical) falling back to legacy `payoutSpeed`.
 * When neither is supplied, returns `fallback` (default instant_15m for the
 * payout endpoint).
 */
export function normalizeRidePayoutSpeedSlab(
  input: { speedSlab?: unknown; payoutSpeed?: unknown } | unknown,
  options: { fallback?: RidePayoutSpeedSlab; required?: boolean } = {},
): RidePayoutSpeedSlab | undefined {
  const source = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const slabRaw = source.speedSlab;
  const legacyRaw = source.payoutSpeed;
  let resolved: RidePayoutSpeedSlab | undefined;
  if (slabRaw !== undefined && slabRaw !== null && String(slabRaw).trim() !== '') {
    const raw = String(slabRaw).trim().toLowerCase();
    if (!isRidePayoutSpeedSlab(raw)) {
      throw invalid(
        `speedSlab must be one of ${RIDE_PAYOUT_SPEED_SLABS.join(', ')}`,
      );
    }
    resolved = raw;
  } else if (legacyRaw !== undefined && legacyRaw !== null && String(legacyRaw).trim() !== '') {
    resolved = legacyPayoutSpeedToSlab(legacyRaw);
    if (!resolved) {
      throw invalid(
        `payoutSpeed must be one of standard, same_day, instant, ${RIDE_PAYOUT_SPEED_SLABS.join(', ')}`,
      );
    }
  }
  if (!resolved) {
    if (options.fallback) return options.fallback;
    if (options.required) throw invalid('speedSlab is required');
    return undefined;
  }
  return resolved;
}

/** Configurable instant fee in paise (clamped 0..10000). T+1/T+2 always 0. */
export function resolveInstantPayoutFeePaise(
  env: NodeJS.ProcessEnv = process.env,
  overridePaise?: number | null,
): number {
  if (
    overridePaise !== undefined &&
    overridePaise !== null &&
    Number.isFinite(Number(overridePaise))
  ) {
    return clampInt(Number(overridePaise), 0, 10_000);
  }
  const raw = env?.[INSTANT_PAYOUT_FEE_ENV];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return INSTANT_PAYOUT_FEE_DEFAULT_PAISE;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return INSTANT_PAYOUT_FEE_DEFAULT_PAISE;
  return clampInt(parsed, 0, 10_000);
}

export function resolvePayoutSlabFeePaise(
  slab: RidePayoutSpeedSlab,
  env: NodeJS.ProcessEnv = process.env,
  instantFeeOverridePaise?: number | null,
): number {
  if (slab === 'instant_15m') return resolveInstantPayoutFeePaise(env, instantFeeOverridePaise);
  return 0;
}

export function payoutSlabLabel(slab: RidePayoutSpeedSlab): string {
  return RIDE_PAYOUT_SLAB_LABELS[slab];
}

export function payoutSlabArrivalLabel(slab: RidePayoutSpeedSlab): string {
  return RIDE_PAYOUT_SLAB_ARRIVAL_LABELS[slab];
}

/** Legacy provider speed for a slab. */
export function payoutSlabToProviderSpeed(slab: RidePayoutSpeedSlab): 'instant' | 'standard' {
  return slab === 'instant_15m' ? 'instant' : 'standard';
}

/** Legacy `payoutSpeed` value for persisted compatibility. */
export function payoutSlabToLegacySpeed(slab: RidePayoutSpeedSlab): 'instant' | 'standard' {
  return slab === 'instant_15m' ? 'instant' : 'standard';
}

/** IST calendar-day bounds for `now` (start inclusive, end exclusive). */
export function resolvePayoutIstDayBounds(nowInput: Date | string): {
  dayKey: string;
  start: Date;
  end: Date;
} {
  const now = nowInput instanceof Date ? nowInput : new Date(String(nowInput));
  const safeNow = Number.isFinite(now.getTime()) ? now : new Date();
  const dayKey = istDayKey(safeNow);
  const [year, month, day] = dayKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
  return {
    dayKey,
    start,
    end: new Date(start.getTime() + DAY_MS),
  };
}

/** Format a UTC instant as an IST ISO-8601 string with +05:30 offset. */
export function formatIstIso(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const y = shifted.getUTCFullYear();
  const m = pad(shifted.getUTCMonth() + 1);
  const d = pad(shifted.getUTCDate());
  const hh = pad(shifted.getUTCHours());
  const mm = pad(shifted.getUTCMinutes());
  const ss = pad(shifted.getUTCSeconds());
  const ms = pad(shifted.getUTCMilliseconds(), 3);
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}.${ms}+05:30`;
}

/** Next IST midnight strictly after `now`, formatted as ISO with +05:30. */
export function resolveNextPayoutAllowedAt(nowInput: Date | string): string {
  const { end } = resolvePayoutIstDayBounds(nowInput);
  return formatIstIso(end);
}

/**
 * Earliest release time for a speed slab:
 *  - instant_15m: now (priority payout processed immediately)
 *  - t_plus_1: start of the next IST calendar day (00:00 IST)
 *  - t_plus_2: start of the IST day after next (00:00 IST, two days out)
 */
export function resolvePayoutSlabEligibleAt(
  slab: RidePayoutSpeedSlab,
  nowInput: Date | string,
): Date {
  const now = nowInput instanceof Date ? nowInput : new Date(String(nowInput));
  const safeNow = Number.isFinite(now.getTime()) ? now : new Date();
  if (slab === 'instant_15m') return new Date(safeNow.getTime());
  const { end } = resolvePayoutIstDayBounds(safeNow);
  return slab === 't_plus_1' ? end : new Date(end.getTime() + DAY_MS);
}

/** True when the daily request quota has been consumed. */
export function isPayoutDailyLimitReached(
  payoutsToday: number,
  maxPerDay: number = RIDE_PAYOUT_DAILY_MAX_PER_DAY,
): boolean {
  const used = Math.max(0, Math.trunc(Number(payoutsToday) || 0));
  const max = Math.max(1, Math.trunc(Number(maxPerDay) || RIDE_PAYOUT_DAILY_MAX_PER_DAY));
  return used >= max;
}

export interface PayoutDailyLimitErrorShape {
  code: typeof RIDE_PAYOUT_DAILY_LIMIT_CODE;
  reasonCode: 'DAILY_REQUEST_LIMIT';
  message: string;
  nextAllowedAt: string;
  payoutsToday: number;
  maxPerDay: number;
  quotaResetsAtLabel: string;
}

/** Build the 429 error payload for a second request on the same IST day. */
export function buildPayoutDailyLimitError(input: {
  now: Date | string;
  payoutsToday?: number;
  maxPerDay?: number;
}): HttpException {
  const payoutsToday = Math.max(0, Math.trunc(Number(input?.payoutsToday) || 1));
  const maxPerDay = Math.max(
    1,
    Math.trunc(Number(input?.maxPerDay) || RIDE_PAYOUT_DAILY_MAX_PER_DAY),
  );
  const nextAllowedAt = resolveNextPayoutAllowedAt(input?.now ?? new Date());
  const body: PayoutDailyLimitErrorShape = {
    code: RIDE_PAYOUT_DAILY_LIMIT_CODE,
    reasonCode: 'DAILY_REQUEST_LIMIT',
    message: `Only ${maxPerDay} payout request${maxPerDay === 1 ? '' : 's'} allowed per IST day`,
    nextAllowedAt,
    payoutsToday,
    maxPerDay,
    quotaResetsAtLabel: '12:00 AM IST',
  };
  return new HttpException(body, HttpStatus.TOO_MANY_REQUESTS);
}

export interface PayoutSlabQuote {
  speedSlab: RidePayoutSpeedSlab;
  label: string;
  arrivalLabel: string;
  feePaise: number;
  /** Gross amount the pilot requested (before fee). */
  amountPaise: number;
  /** Amount the provider transfers: amount - fee. */
  netPayoutPaise: number;
  feeReasonCode: 'INSTANT_15M_FEE' | 'T_PLUS_1_FREE' | 'T_PLUS_2_FREE';
  providerSpeed: 'instant' | 'standard';
  disclosure: string;
}

/** Pure quote for a selected speed slab. */
export function evaluatePayoutSpeedSlabQuote(input: {
  speedSlab: RidePayoutSpeedSlab | string;
  amountPaise: number;
  env?: NodeJS.ProcessEnv;
  instantFeeOverridePaise?: number | null;
}): PayoutSlabQuote {
  const slab = isRidePayoutSpeedSlab(input?.speedSlab)
    ? (input.speedSlab as RidePayoutSpeedSlab)
    : normalizeRidePayoutSpeedSlab(input, { required: true })!;
  const amount = Number(input?.amountPaise);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw invalid('amountPaise must be a non-negative safe integer paise amount', 'INVALID_AMOUNT');
  }
  const feePaise = resolvePayoutSlabFeePaise(slab, input.env ?? process.env, input.instantFeeOverridePaise);
  const netPayoutPaise = Math.max(0, amount - feePaise);
  return {
    speedSlab: slab,
    label: RIDE_PAYOUT_SLAB_LABELS[slab],
    arrivalLabel: RIDE_PAYOUT_SLAB_ARRIVAL_LABELS[slab],
    feePaise,
    amountPaise: amount,
    netPayoutPaise,
    feeReasonCode:
      slab === 'instant_15m'
        ? 'INSTANT_15M_FEE'
        : slab === 't_plus_1'
          ? 'T_PLUS_1_FREE'
          : 'T_PLUS_2_FREE',
    providerSpeed: payoutSlabToProviderSpeed(slab),
    disclosure: RIDE_PAYOUT_SLABS_DISCLOSURE,
  };
}
