import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  RIDES_FEATURE_FLAGS,
  RIDE_PAYOUT_SPEEDS,
  type RidePayoutSpeed,
  type RideSettlementMode,
} from '../contracts/ride-domain';
import { RIDE_PAYOUT_POLICY_DEFAULTS, istDayKey } from '../contracts/ride-money.rules';
import { parseRideFlag, isRideFeatureEnabled } from '../security/rides-feature-flags';
import { isRidePaymentProduction, resolveRideSettlementMode } from './ride-payment.rules';
import { resolveRideZoneLaunchReadiness } from './ride-launch-gating.rules';

/**
 * Pure Local Rides rider payout speed + fee policy rules (Phase 5.4).
 *
 * - `standard` is the default gateway settlement cycle (T+1/T+2 per account
 *   terms) and is always free.
 * - `same_day` and `instant` are optional accelerated speeds behind
 *   `RIDES_INSTANT_PAYOUT_ENABLED` (+ production `route_split_instant` +
 *   split flag + Route eligibility ref + finance sign-off ref gates). Their
 *   flat fees are configurable and charged to the rider who chooses them.
 * - One free `instant` payout per IST day is configurable (default 1) when
 *   the transfer amount is at least the threshold (default Rs 300 = 30000
 *   paise), dues are clean and the rolling online share is >= 40%.
 * - Fees never alter the Phase 5.2 dues-offset/split amounts; the provider
 *   transfer pays the net amount (`riderTransfer - fee`) and the fee is
 *   recorded as a separate `payout_fee` ledger debit when the transfer is paid.
 *
 * No I/O happens here; services persist rows, read online share/free quota
 * usage and call the payout provider.
 */

export const RIDE_PAYOUT_POLICY_INVALID = 'RIDE_PAYOUT_POLICY_INVALID';

export const RIDE_PAYOUT_SPEED_LABELS: Record<RidePayoutSpeed, string> = {
  standard: 'Gateway cycle (T+1/T+2 per account terms)',
  same_day: 'Same-day payout (T+0)',
  instant: 'Instant payout',
};

export const RIDE_PAYOUT_POLICY_ENV = {
  sameDayFeePaise: 'RIDE_PAYOUT_SAME_DAY_FEE_PAISE',
  instantFeePaise: 'RIDE_PAYOUT_INSTANT_FEE_PAISE',
  freeInstantPayoutsPerDay: 'RIDE_PAYOUT_FREE_INSTANT_PER_DAY',
  freeInstantMinAmountPaise: 'RIDE_PAYOUT_FREE_INSTANT_MIN_AMOUNT_PAISE',
  minOnlineSharePct: 'RIDE_PAYOUT_FREE_INSTANT_MIN_ONLINE_SHARE_PCT',
  requireCleanDues: 'RIDE_PAYOUT_FREE_INSTANT_REQUIRE_CLEAN_DUES',
} as const;

export const RIDE_PAYOUT_POLICY_BOUNDS = {
  feePaise: { min: 0, max: 10_000 },
  freeInstantPayoutsPerDay: { min: 0, max: 20 },
  freeInstantMinAmountPaise: { min: 0, max: 10_000_000 },
  minOnlineSharePct: { min: 0, max: 100 },
} as const;

export const RIDE_PAYOUT_POLICY_DEFAULT_CONFIG = {
  sameDayFeePaise: RIDE_PAYOUT_POLICY_DEFAULTS.extraInstantFeePaise,
  instantFeePaise: RIDE_PAYOUT_POLICY_DEFAULTS.extraInstantFeePaise,
  freeInstantPayoutsPerDay: RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantPayoutsPerDay,
  freeInstantMinAmountPaise: RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantMinAmountPaise,
  minOnlineSharePctForFreeInstant: RIDE_PAYOUT_POLICY_DEFAULTS.minOnlineSharePctForFreeInstant,
  requireCleanDues: true,
} as const;

export const RIDE_PAYOUT_UX_DISCLOSURE =
  'Standard gateway-cycle settlement (T+1/T+2 per account terms) is free. Same-day/instant payout speeds are optional, require the provider/Route gates, and charge only the displayed fee when selected (one configured free instant payout per day may waive the instant fee when the threshold, clean-dues and online-share policy is met).';

export const RIDE_PAYOUT_SPEED_BLOCKERS = {
  instantPayoutFlagDisabled: 'INSTANT_PAYOUT_FLAG_DISABLED',
  instantSettlementModeRequired: 'INSTANT_SETTLEMENT_MODE_REQUIRED',
  splitSettlementFlagDisabled: 'SPLIT_SETTLEMENT_FLAG_DISABLED',
  routeEligibilityRefRequired: 'ROUTE_ELIGIBILITY_REF_REQUIRED',
  financeSignoffRefRequired: 'FINANCE_SIGNOFF_REF_REQUIRED',
  zeroTransfer: 'ZERO_TRANSFER',
  feeExceedsTransfer: 'PAYOUT_FEE_EXCEEDS_TRANSFER',
  freeDailyLimitReached: 'FREE_INSTANT_DAILY_LIMIT_REACHED',
  belowFreeMinAmount: 'BELOW_FREE_INSTANT_MIN_AMOUNT',
  outstandingDues: 'OUTSTANDING_DUES',
  onlineShareBelowMinimum: 'ONLINE_SHARE_BELOW_MINIMUM',
} as const;

export interface RidePayoutPolicyConfig {
  sameDayFeePaise: number;
  instantFeePaise: number;
  freeInstantPayoutsPerDay: number;
  freeInstantMinAmountPaise: number;
  minOnlineSharePctForFreeInstant: number;
  requireCleanDues: boolean;
}

export interface RidePayoutSpeedAvailability {
  production: boolean;
  settlementMode: RideSettlementMode;
  instantPayoutFlagEnabled: boolean;
  splitSettlementFlagEnabled: boolean;
  routeEligibilityRefPresent: boolean;
  financeSignoffRefPresent: boolean;
  acceleratedEnabled: boolean;
  blockers: string[];
  allowedSpeeds: RidePayoutSpeed[];
}

export interface RidePayoutSpeedQuote {
  payoutSpeed: RidePayoutSpeed;
  allowed: boolean;
  blockedReason?: string;
  blockers: string[];
  riderTransferPaise: number;
  feePaise: number;
  netPayoutPaise: number;
  freeInstantApplied: boolean;
  freeEligible: boolean;
  freeInstantBlockers: string[];
  freeInstantUsedToday: number;
  freeInstantRemainingToday: number;
  feeReasonCode: string;
  cycleLabel: string;
  availability: RidePayoutSpeedAvailability;
  policy: RidePayoutPolicyConfig;
  disclosure: string;
}

export interface RidePayoutUxSpeedOption {
  speed: RidePayoutSpeed;
  label: string;
  feePaise: number;
  estimatedFeePaise: number;
  available: boolean;
  free: boolean;
  blockers: string[];
  cycleLabel: string;
  feeReasonCode: string;
  feeExceedsPayable: boolean;
  freeEligible?: boolean;
  freeInstantBlockers?: string[];
  freeInstantUsedToday?: number;
  freeInstantRemainingToday?: number;
  thresholdPaise?: number;
  minOnlineSharePct?: number;
  requireCleanDues?: boolean;
  freeInstantPayoutsPerDay?: number;
}

export interface RidePayoutUxData {
  currency: 'INR';
  defaultSpeed: 'standard';
  freeInstantPayoutsPerDay: number;
  freeInstantMinAmountPaise: number;
  extraInstantFeePaise: number;
  minOnlineSharePctForFreeInstant: number;
  instantPayoutEnabled: boolean;
  instantPayoutBlockers: string[];
  settlementCycle: Record<RidePayoutSpeed, string>;
  modes: RidePayoutUxSpeedOption[];
  standard: RidePayoutUxSpeedOption;
  sameDay: RidePayoutUxSpeedOption;
  instant: RidePayoutUxSpeedOption;
  freeInstantUsedToday: number;
  freeInstantRemainingToday: number;
  cleanDues: boolean;
  onlineSharePct: number;
  payablePaise: number;
  policy: RidePayoutPolicyConfig;
  disclosure: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function invalid(message: string, reasonCode?: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_PAYOUT_POLICY_INVALID,
    ...(reasonCode ? { reasonCode } : {}),
    message,
  });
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

function envBool(env: NodeJS.ProcessEnv | undefined, key: string, fallback: boolean): boolean {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  return parseRideFlag(raw);
}

export function isRidePayoutSpeed(value: unknown): value is RidePayoutSpeed {
  return (
    typeof value === 'string' &&
    (RIDE_PAYOUT_SPEEDS as readonly string[]).includes(value.trim().toLowerCase())
  );
}

export function normalizeRidePayoutSpeed(
  value: unknown,
  label = 'payoutSpeed',
): RidePayoutSpeed {
  const raw = clean(value).toLowerCase();
  if (!(RIDE_PAYOUT_SPEEDS as readonly string[]).includes(raw)) {
    throw invalid(`${label} must be one of ${RIDE_PAYOUT_SPEEDS.join(', ')}`, 'INVALID_PAYOUT_SPEED');
  }
  return raw as RidePayoutSpeed;
}

/** Resolve configurable payout fee/free-instant policy from env (clamped). */
export function resolveRidePayoutPolicyConfig(
  env: NodeJS.ProcessEnv = process.env,
): RidePayoutPolicyConfig {
  return {
    sameDayFeePaise: envInt(
      env,
      RIDE_PAYOUT_POLICY_ENV.sameDayFeePaise,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.sameDayFeePaise,
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise,
    ),
    instantFeePaise: envInt(
      env,
      RIDE_PAYOUT_POLICY_ENV.instantFeePaise,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.instantFeePaise,
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise,
    ),
    freeInstantPayoutsPerDay: envInt(
      env,
      RIDE_PAYOUT_POLICY_ENV.freeInstantPayoutsPerDay,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.freeInstantPayoutsPerDay,
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantPayoutsPerDay,
    ),
    freeInstantMinAmountPaise: envInt(
      env,
      RIDE_PAYOUT_POLICY_ENV.freeInstantMinAmountPaise,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.freeInstantMinAmountPaise,
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantMinAmountPaise,
    ),
    minOnlineSharePctForFreeInstant: envInt(
      env,
      RIDE_PAYOUT_POLICY_ENV.minOnlineSharePct,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.minOnlineSharePctForFreeInstant,
      RIDE_PAYOUT_POLICY_BOUNDS.minOnlineSharePct,
    ),
    requireCleanDues: envBool(
      env,
      RIDE_PAYOUT_POLICY_ENV.requireCleanDues,
      RIDE_PAYOUT_POLICY_DEFAULT_CONFIG.requireCleanDues,
    ),
  };
}

function mergeConfig(
  base: RidePayoutPolicyConfig,
  override?: Partial<RidePayoutPolicyConfig> | null,
): RidePayoutPolicyConfig {
  if (!override || typeof override !== 'object') return base;
  const out: RidePayoutPolicyConfig = { ...base };
  if (override.sameDayFeePaise !== undefined) {
    out.sameDayFeePaise = clampInt(
      Number(override.sameDayFeePaise),
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise.min,
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise.max,
    );
  }
  if (override.instantFeePaise !== undefined) {
    out.instantFeePaise = clampInt(
      Number(override.instantFeePaise),
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise.min,
      RIDE_PAYOUT_POLICY_BOUNDS.feePaise.max,
    );
  }
  if (override.freeInstantPayoutsPerDay !== undefined) {
    out.freeInstantPayoutsPerDay = clampInt(
      Number(override.freeInstantPayoutsPerDay),
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantPayoutsPerDay.min,
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantPayoutsPerDay.max,
    );
  }
  if (override.freeInstantMinAmountPaise !== undefined) {
    out.freeInstantMinAmountPaise = clampInt(
      Number(override.freeInstantMinAmountPaise),
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantMinAmountPaise.min,
      RIDE_PAYOUT_POLICY_BOUNDS.freeInstantMinAmountPaise.max,
    );
  }
  if (override.minOnlineSharePctForFreeInstant !== undefined) {
    out.minOnlineSharePctForFreeInstant = clampInt(
      Number(override.minOnlineSharePctForFreeInstant),
      RIDE_PAYOUT_POLICY_BOUNDS.minOnlineSharePct.min,
      RIDE_PAYOUT_POLICY_BOUNDS.minOnlineSharePct.max,
    );
  }
  if (override.requireCleanDues !== undefined) {
    out.requireCleanDues = override.requireCleanDues === true;
  }
  return out;
}

/**
 * Accelerated payout speed availability: non-production needs only the
 * `RIDES_INSTANT_PAYOUT_ENABLED` flag (and must not explicitly choose the
 * non-instant `route_split`/`prepaid_direct` launch modes); production
 * requires route_split_instant + split flag + Route eligibility ref + instant
 * flag + finance sign-off ref. Anything else fails closed to standard only.
 */
export interface RidePayoutZoneGateInput {
  /** Zone launch config snapshot; null/undefined = unconfigured (legacy non-prod, fail-closed prod). */
  launchConfig?: unknown;
}

export function evaluateRidePayoutSpeedAvailability(
  env: NodeJS.ProcessEnv = process.env,
  zoneGate?: RidePayoutZoneGateInput,
): RidePayoutSpeedAvailability {
  const production = isRidePaymentProduction(env);
  const settlementMode = resolveRideSettlementMode(env);
  const instantPayoutFlagEnabled = isRideFeatureEnabled(
    RIDES_FEATURE_FLAGS.instantPayout,
    env,
  );
  const splitSettlementFlagEnabled = isRideFeatureEnabled(
    RIDES_FEATURE_FLAGS.splitSettlement,
    env,
  );
  const routeEligibilityRefPresent = Boolean(clean(env?.RIDES_ROUTE_ELIGIBILITY_REF));
  const financeSignoffRefPresent = Boolean(clean(env?.RIDES_FINANCE_SIGNOFF_REF));
  const blockers: string[] = [];
  if (!instantPayoutFlagEnabled) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.instantPayoutFlagDisabled);
  }
  if (production) {
    if (settlementMode !== 'route_split_instant') {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.instantSettlementModeRequired);
    }
    if (!splitSettlementFlagEnabled) {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.splitSettlementFlagDisabled);
    }
    if (!routeEligibilityRefPresent) {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.routeEligibilityRefRequired);
    }
    if (!financeSignoffRefPresent) {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.financeSignoffRefRequired);
    }
  } else if (settlementMode === 'prepaid_direct' || settlementMode === 'route_split') {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.instantSettlementModeRequired);
  }
  // Phase 5.6: per-zone compliance gate. Evaluated only when a zone context
  // is supplied (settlement service always supplies it; pure env-only callers
  // keep the global P5.4 behavior).
  if (zoneGate) {
    const readiness = resolveRideZoneLaunchReadiness(zoneGate.launchConfig, env);
    if (readiness.enforced && !readiness.features.instantPayout.enabled) {
      for (const blocker of readiness.features.instantPayout.blockers) {
        if (!blockers.includes(blocker)) blockers.push(blocker);
      }
    }
  }
  const acceleratedEnabled = blockers.length === 0;
  return {
    production,
    settlementMode,
    instantPayoutFlagEnabled,
    splitSettlementFlagEnabled,
    routeEligibilityRefPresent,
    financeSignoffRefPresent,
    acceleratedEnabled,
    blockers,
    allowedSpeeds: acceleratedEnabled ? [...RIDE_PAYOUT_SPEEDS] : ['standard'],
  };
}

/** Fail-closed gate for selecting/executing an accelerated payout speed. */
export function assertRidePayoutSpeedAvailable(
  speedInput: unknown,
  env: NodeJS.ProcessEnv = process.env,
  zoneGate?: RidePayoutZoneGateInput,
): RidePayoutSpeed {
  const speed = normalizeRidePayoutSpeed(speedInput);
  if (speed === 'standard') return speed;
  const availability = evaluateRidePayoutSpeedAvailability(env, zoneGate);
  if (!availability.acceleratedEnabled) {
    throw new ServiceUnavailableException({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: availability.blockers[0] || 'INSTANT_PAYOUT_DISABLED',
      message:
        'Same-day/instant payout speed is not enabled; the default free gateway-cycle settlement remains available',
      payoutSpeed: speed,
      settlementMode: availability.settlementMode,
      blockers: availability.blockers,
    });
  }
  return speed;
}

/** IST calendar-day bounds for the daily free-instant quota. */
export function resolveRideIstDayBounds(nowInput: Date | string): {
  dayKey: string;
  start: Date;
  end: Date;
} {
  const now = nowInput instanceof Date ? nowInput : new Date(String(nowInput));
  const safeNow = Number.isFinite(now.getTime()) ? now : new Date();
  const dayKey = istDayKey(safeNow);
  const [year, month, day] = dayKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - 330 * 60_000);
  return { dayKey, start, end: new Date(start.getTime() + 86_400_000) };
}

/** Whether a settlement transfer row has consumed a free instant slot today. */
export function isRideFreeInstantConsumedStatus(status: unknown): boolean {
  const value = clean(status).toLowerCase();
  return value !== 'cancelled' && value !== 'reversed';
}

function freeInstantBlockersFor(input: {
  amountPaise: number;
  duesPaise: number;
  onlineSharePct: number;
  freeInstantUsedToday: number;
  config: RidePayoutPolicyConfig;
}): string[] {
  const blockers: string[] = [];
  if (input.amountPaise < input.config.freeInstantMinAmountPaise) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.belowFreeMinAmount);
  }
  if (input.freeInstantUsedToday >= input.config.freeInstantPayoutsPerDay) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.freeDailyLimitReached);
  }
  if (input.config.requireCleanDues && input.duesPaise > 0) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.outstandingDues);
  }
  if (input.onlineSharePct < input.config.minOnlineSharePctForFreeInstant) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.onlineShareBelowMinimum);
  }
  return blockers;
}

function validateAmount(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw invalid(`${label} must be a non-negative safe integer paise amount`, 'INVALID_AMOUNT');
  }
  return num;
}

function validateOnlineSharePct(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw invalid('onlineSharePct must be a number between 0 and 100', 'INVALID_ONLINE_SHARE');
  }
  return clampInt(num, 0, 100);
}

function validateUsedToday(value: unknown): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw invalid('freeInstantUsedToday must be a non-negative integer', 'INVALID_FREE_INSTANT_USAGE');
  }
  return num;
}

/**
 * Evaluate one payout-speed quote for a rider transfer amount + dues/online
 * share/free-quota usage. Fee is charged only for the accelerated speed the
 * rider chose; free instant eligibility never changes the split/dues offset.
 */
export function evaluateRidePayoutSpeedQuote(input: {
  payoutSpeed: RidePayoutSpeed | string;
  riderTransferPaise: number;
  duesPaise?: number;
  onlineSharePct?: number;
  freeInstantUsedToday?: number;
  env?: NodeJS.ProcessEnv;
  config?: Partial<RidePayoutPolicyConfig> | null;
  zoneGate?: RidePayoutZoneGateInput;
}): RidePayoutSpeedQuote {
  if (!input || typeof input !== 'object') {
    throw invalid('payout speed quote input is required', 'INVALID_INPUT');
  }
  const payoutSpeed = normalizeRidePayoutSpeed(input.payoutSpeed);
  const riderTransferPaise = validateAmount(input.riderTransferPaise, 'riderTransferPaise');
  const duesPaise = validateAmount(input.duesPaise ?? 0, 'duesPaise');
  const onlineSharePct = validateOnlineSharePct(input.onlineSharePct ?? 0);
  const freeInstantUsedToday = validateUsedToday(input.freeInstantUsedToday ?? 0);
  const env = input.env ?? process.env;
  const config = mergeConfig(resolveRidePayoutPolicyConfig(env), input.config);
  const availability = evaluateRidePayoutSpeedAvailability(env, input.zoneGate);
  const cycleLabel = RIDE_PAYOUT_SPEED_LABELS[payoutSpeed];
  const freeRemainingBefore = Math.max(
    0,
    config.freeInstantPayoutsPerDay - freeInstantUsedToday,
  );

  if (payoutSpeed === 'standard') {
    return {
      payoutSpeed,
      allowed: true,
      blockers: [],
      riderTransferPaise,
      feePaise: 0,
      netPayoutPaise: riderTransferPaise,
      freeInstantApplied: false,
      freeEligible: false,
      freeInstantBlockers: [],
      freeInstantUsedToday,
      freeInstantRemainingToday: freeRemainingBefore,
      feeReasonCode: 'STANDARD_FREE',
      cycleLabel,
      availability,
      policy: config,
      disclosure: RIDE_PAYOUT_UX_DISCLOSURE,
    };
  }

  const blockers = [...availability.blockers];
  if (payoutSpeed === 'same_day') {
    const fee = config.sameDayFeePaise;
    if (riderTransferPaise <= 0) {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.zeroTransfer);
    }
    if (fee > 0 && riderTransferPaise - fee <= 0) {
      blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer);
    }
    const allowed = blockers.length === 0;
    return {
      payoutSpeed,
      allowed,
      ...(allowed ? {} : { blockedReason: blockers[0] }),
      blockers,
      riderTransferPaise,
      feePaise: fee,
      netPayoutPaise: Math.max(0, riderTransferPaise - fee),
      freeInstantApplied: false,
      freeEligible: false,
      freeInstantBlockers: [],
      freeInstantUsedToday,
      freeInstantRemainingToday: freeRemainingBefore,
      feeReasonCode: fee > 0 ? 'SAME_DAY_FEE' : 'SAME_DAY_FREE',
      cycleLabel,
      availability,
      policy: config,
      disclosure: RIDE_PAYOUT_UX_DISCLOSURE,
    };
  }

  // instant
  if (riderTransferPaise <= 0) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.zeroTransfer);
  }
  const freeInstantBlockers = freeInstantBlockersFor({
    amountPaise: riderTransferPaise,
    duesPaise,
    onlineSharePct,
    freeInstantUsedToday,
    config,
  });
  const freeEligible = riderTransferPaise > 0 && freeInstantBlockers.length === 0;
  const fee = freeEligible ? 0 : config.instantFeePaise;
  if (riderTransferPaise > 0 && fee > 0 && riderTransferPaise - fee <= 0) {
    blockers.push(RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer);
  }
  const allowed = blockers.length === 0;
  const freeInstantApplied = allowed && freeEligible;
  return {
    payoutSpeed,
    allowed,
    ...(allowed ? {} : { blockedReason: blockers[0] }),
    blockers,
    riderTransferPaise,
    feePaise: fee,
    netPayoutPaise: Math.max(0, riderTransferPaise - fee),
    freeInstantApplied,
    freeEligible,
    freeInstantBlockers,
    freeInstantUsedToday,
    freeInstantRemainingToday: Math.max(
      0,
      freeRemainingBefore - (freeInstantApplied ? 1 : 0),
    ),
    feeReasonCode: freeInstantApplied
      ? 'FREE_INSTANT_ELIGIBLE'
      : allowed
        ? 'INSTANT_FEE'
        : blockers[0],
    cycleLabel,
    availability,
    policy: config,
    disclosure: RIDE_PAYOUT_UX_DISCLOSURE,
  };
}

/** Rider payout UX data embedded in the finance summary (`instantPayout`). */
export function buildRidePayoutUxData(input: {
  payablePaise: number;
  duesPaise: number;
  onlineSharePct: number;
  freeInstantUsedToday?: number;
  env?: NodeJS.ProcessEnv;
  config?: Partial<RidePayoutPolicyConfig> | null;
  zoneGate?: RidePayoutZoneGateInput;
}): RidePayoutUxData {
  if (!input || typeof input !== 'object') {
    throw invalid('payout UX input is required', 'INVALID_INPUT');
  }
  const payablePaise = validateAmount(input.payablePaise ?? 0, 'payablePaise');
  const duesPaise = validateAmount(input.duesPaise ?? 0, 'duesPaise');
  const onlineSharePct = validateOnlineSharePct(input.onlineSharePct ?? 0);
  const freeInstantUsedToday = validateUsedToday(input.freeInstantUsedToday ?? 0);
  const env = input.env ?? process.env;
  const config = mergeConfig(resolveRidePayoutPolicyConfig(env), input.config);
  const availability = evaluateRidePayoutSpeedAvailability(env, input.zoneGate);
  const freeRemaining = Math.max(0, config.freeInstantPayoutsPerDay - freeInstantUsedToday);
  const freeBlockers = freeInstantBlockersFor({
    amountPaise: payablePaise,
    duesPaise,
    onlineSharePct,
    freeInstantUsedToday,
    config,
  });
  const freeEligible = payablePaise > 0 && freeBlockers.length === 0;
  const instantFee = freeEligible ? 0 : config.instantFeePaise;
  const instantFeeExceeds =
    payablePaise > 0 && instantFee > 0 && instantFee >= payablePaise;
  const instantBlockers = [
    ...availability.blockers,
    ...(instantFeeExceeds ? [RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer] : []),
  ];
  const instantAvailable = instantBlockers.length === 0;
  const sameDayFeeExceeds =
    payablePaise > 0 &&
    config.sameDayFeePaise > 0 &&
    config.sameDayFeePaise >= payablePaise;
  const sameDayBlockers = [
    ...availability.blockers,
    ...(sameDayFeeExceeds ? [RIDE_PAYOUT_SPEED_BLOCKERS.feeExceedsTransfer] : []),
  ];
  const sameDayAvailable = sameDayBlockers.length === 0;

  const standard: RidePayoutUxSpeedOption = {
    speed: 'standard',
    label: RIDE_PAYOUT_SPEED_LABELS.standard,
    feePaise: 0,
    estimatedFeePaise: 0,
    available: true,
    free: true,
    blockers: [],
    cycleLabel: RIDE_PAYOUT_SPEED_LABELS.standard,
    feeReasonCode: 'STANDARD_FREE',
    feeExceedsPayable: false,
  };
  const sameDay: RidePayoutUxSpeedOption = {
    speed: 'same_day',
    label: RIDE_PAYOUT_SPEED_LABELS.same_day,
    feePaise: config.sameDayFeePaise,
    estimatedFeePaise: config.sameDayFeePaise,
    available: sameDayAvailable,
    free: config.sameDayFeePaise === 0,
    blockers: sameDayBlockers,
    cycleLabel: RIDE_PAYOUT_SPEED_LABELS.same_day,
    feeReasonCode:
      config.sameDayFeePaise > 0 ? 'SAME_DAY_FEE' : 'SAME_DAY_FREE',
    feeExceedsPayable: sameDayFeeExceeds,
  };
  const instant: RidePayoutUxSpeedOption = {
    speed: 'instant',
    label: RIDE_PAYOUT_SPEED_LABELS.instant,
    feePaise: config.instantFeePaise,
    estimatedFeePaise: instantFee,
    available: instantAvailable,
    free: instantFee === 0,
    blockers: instantBlockers,
    cycleLabel: RIDE_PAYOUT_SPEED_LABELS.instant,
    feeReasonCode: freeEligible
      ? 'FREE_INSTANT_ELIGIBLE'
      : instantAvailable
        ? 'INSTANT_FEE'
        : instantBlockers[0] || 'INSTANT_PAYOUT_UNAVAILABLE',
    feeExceedsPayable: instantFeeExceeds,
    freeEligible,
    freeInstantBlockers: freeBlockers,
    freeInstantUsedToday,
    freeInstantRemainingToday: freeRemaining,
    thresholdPaise: config.freeInstantMinAmountPaise,
    minOnlineSharePct: config.minOnlineSharePctForFreeInstant,
    requireCleanDues: config.requireCleanDues,
    freeInstantPayoutsPerDay: config.freeInstantPayoutsPerDay,
  };
  return {
    currency: 'INR',
    defaultSpeed: 'standard',
    freeInstantPayoutsPerDay: config.freeInstantPayoutsPerDay,
    freeInstantMinAmountPaise: config.freeInstantMinAmountPaise,
    extraInstantFeePaise: config.instantFeePaise,
    minOnlineSharePctForFreeInstant: config.minOnlineSharePctForFreeInstant,
    instantPayoutEnabled: availability.acceleratedEnabled,
    instantPayoutBlockers: [...availability.blockers],
    settlementCycle: {
      standard: RIDE_PAYOUT_SPEED_LABELS.standard,
      same_day: RIDE_PAYOUT_SPEED_LABELS.same_day,
      instant: RIDE_PAYOUT_SPEED_LABELS.instant,
    },
    modes: [standard, sameDay, instant],
    standard,
    sameDay,
    instant,
    freeInstantUsedToday,
    freeInstantRemainingToday: freeRemaining,
    cleanDues: duesPaise === 0,
    onlineSharePct,
    payablePaise,
    policy: config,
    disclosure: RIDE_PAYOUT_UX_DISCLOSURE,
  };
}

/**
 * Provider transfer amount (paise): the net amount after any rider payout fee.
 * Falls back to the gross rider transfer for legacy rows without the field.
 */
export function resolveRideProviderTransferPaise(row: {
  netPayoutPaise?: number | null;
  riderTransferPaise?: number | null;
}): number {
  const net = Number(row?.netPayoutPaise);
  if (row?.netPayoutPaise !== undefined && row?.netPayoutPaise !== null && Number.isSafeInteger(net) && net >= 0) {
    return net;
  }
  const gross = Number(row?.riderTransferPaise);
  return Number.isSafeInteger(gross) && gross >= 0 ? gross : 0;
}
