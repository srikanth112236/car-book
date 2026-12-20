import { BadRequestException } from '@nestjs/common';
import {
  RIDE_PAYMENT_MODES,
  RIDE_VEHICLE_CLASSES,
  type RidePaymentMode,
  type RideVehicleClass,
} from '../contracts/ride-domain';
import {
  RIDE_ONLINE_POLICY,
  duesCapsForVehicleClass,
  evaluateOnlinePaymentPolicy,
  type RideDuesCapPaise,
} from '../contracts/ride-money.rules';

/**
 * Local Rides rider compliance rules (Phase 3.4): pure, deterministic, no I/O.
 *
 * - Payment policy labels locked as FULL / ONLINE_ONLY. Persisted state keeps
 *   the locked API values `standard` (FULL) and `online_only` (ONLINE_ONLY) for
 *   backwards compatibility; input normalization accepts either spelling.
 * - Rolling online ratio: default window 10, minimum sample 10, below 40%
 *   enters ONLINE_ONLY, recovers at >= 45% (hysteresis). Window/config can be
 *   overridden through RIDE_ONLINE_POLICY_* env keys within safe clamps.
 * - Soft/hard negative dues caps by vehicle class (locked defaults, optional
 *   validated per-rider caps override).
 * - Slab/abuse override: a slab override (canonical 15% = 1500 bps) also keeps
 *   the rider ONLINE_ONLY until cleared/audited admin override; an explicit
 *   onlineOnlyOverride forces ONLINE_ONLY on its own.
 * - Compliance cooldown blocks dispatch offers/acceptance until expiry.
 */

export const RIDE_PAYMENT_POLICY_LABELS = ['FULL', 'ONLINE_ONLY'] as const;
export type RidePaymentPolicyLabel = (typeof RIDE_PAYMENT_POLICY_LABELS)[number];

export const RIDE_ONLINE_POLICY_ENV = {
  windowRides: 'RIDE_ONLINE_POLICY_WINDOW_RIDES',
  minSampleRides: 'RIDE_ONLINE_POLICY_MIN_SAMPLE_RIDES',
  minOnlineSharePct: 'RIDE_ONLINE_POLICY_MIN_ONLINE_SHARE_PCT',
  recoveryHysteresisPct: 'RIDE_ONLINE_POLICY_RECOVERY_HYSTERESIS_PCT',
} as const;

export const RIDE_ONLINE_POLICY_BOUNDS = {
  windowRides: { min: 1, max: 100 },
  minSampleRides: { min: 0, max: 100 },
  minOnlineSharePct: { min: 0, max: 100 },
  recoveryHysteresisPct: { min: 0, max: 100 },
} as const;

export const RIDE_ABUSE_OVERRIDE_RATE_BPS = 1500;

export interface RideOnlinePolicyConfig {
  windowRides: number;
  minSampleRides: number;
  minOnlineSharePct: number;
  recoveryHysteresisPct: number;
}

export interface RideRollingOnlinePolicyResult {
  paymentPolicy: 'standard' | 'online_only';
  onlineSharePct: number;
  enforced: boolean;
  reason?: string;
  completedRideCount: number;
  onlineRideCount: number;
  rollingWindowRides: number;
  windowRides: number;
  minSampleRides: number;
  minOnlineSharePct: number;
  recoveryHysteresisPct: number;
  recentPaymentModes: string[];
}

export interface RideCompliancePolicyInputLike {
  paymentPolicy?: string | null;
  rollingPaymentPolicy?: string | null;
  onlineOnlyOverride?: boolean | null;
  slabOverrideRateBps?: number | null;
}

export interface RideComplianceBlocker {
  code:
    | 'COMPLIANCE_BLOCKED'
    | 'DUES_HARD_CAP_EXCEEDED'
    | 'ONLINE_ONLY_CASH_BLOCKED'
    | 'COOLDOWN_ACTIVE';
  category: 'compliance';
  message: string;
  detail?: Record<string, any>;
}

export interface RideCompliancePolicyEvaluation {
  allowed: boolean;
  effectivePaymentPolicy: 'standard' | 'online_only';
  paymentPolicyLabel: RidePaymentPolicyLabel;
  onlineOnly: boolean;
  caps: RideDuesCapPaise;
  duesPaise: number;
  cooldownActive: boolean;
  cooldownUntil?: string;
  softWarning: boolean;
  warnings: string[];
  blockers: RideComplianceBlocker[];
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

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Normalize a policy spelling to the persisted/DTO value:
 * FULL / full / standard -> `standard`; ONLINE_ONLY / online_only -> `online_only`.
 */
export function normalizeRidePaymentPolicy(value: unknown): 'standard' | 'online_only' {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (raw === 'online_only' || raw === 'onlineonly') return 'online_only';
  return 'standard';
}

export function ridePaymentPolicyLabel(value: unknown): RidePaymentPolicyLabel {
  return normalizeRidePaymentPolicy(value) === 'online_only' ? 'ONLINE_ONLY' : 'FULL';
}

/** Resolve rolling online-rule config from env (locked defaults, safe clamps). */
export function resolveRideOnlinePolicyConfig(env: NodeJS.ProcessEnv = process.env): RideOnlinePolicyConfig {
  const windowRides = envInt(
    env,
    RIDE_ONLINE_POLICY_ENV.windowRides,
    RIDE_ONLINE_POLICY.rollingWindowRides,
    RIDE_ONLINE_POLICY_BOUNDS.windowRides,
  );
  const rawMinSample = envInt(
    env,
    RIDE_ONLINE_POLICY_ENV.minSampleRides,
    RIDE_ONLINE_POLICY.minSampleRides,
    RIDE_ONLINE_POLICY_BOUNDS.minSampleRides,
  );
  const minSampleRides = Math.min(windowRides, rawMinSample);
  const minOnlineSharePct = envInt(
    env,
    RIDE_ONLINE_POLICY_ENV.minOnlineSharePct,
    RIDE_ONLINE_POLICY.minOnlineSharePct,
    RIDE_ONLINE_POLICY_BOUNDS.minOnlineSharePct,
  );
  const rawRecovery = envInt(
    env,
    RIDE_ONLINE_POLICY_ENV.recoveryHysteresisPct,
    RIDE_ONLINE_POLICY.recoveryHysteresisPct,
    RIDE_ONLINE_POLICY_BOUNDS.recoveryHysteresisPct,
  );
  const recoveryHysteresisPct = Math.max(minOnlineSharePct, rawRecovery);
  return { windowRides, minSampleRides, minOnlineSharePct, recoveryHysteresisPct };
}

export function isOnlinePaymentModeForRollingRatio(mode: unknown): boolean {
  const value = String(mode ?? '').trim().toLowerCase();
  return value === 'online' || value === 'company_qr';
}

/**
 * Evaluate the rolling online ratio from a newest-first payment-mode list.
 * Only the first `windowRides` valid modes are considered; online includes
 * `online` and `company_qr`, cash does not. Hysteresis is applied through the
 * locked `evaluateOnlinePaymentPolicy`.
 */
export function evaluateRideRollingOnlinePolicy(input: {
  recentPaymentModes: Array<string | null | undefined>;
  currentlyOnlineOnly?: boolean;
  env?: NodeJS.ProcessEnv;
  config?: Partial<RideOnlinePolicyConfig>;
}): RideRollingOnlinePolicyResult {
  const baseConfig = resolveRideOnlinePolicyConfig(input?.env ?? process.env);
  const config: RideOnlinePolicyConfig = {
    windowRides: input?.config?.windowRides !== undefined
      ? clampInt(Number(input.config.windowRides), RIDE_ONLINE_POLICY_BOUNDS.windowRides.min, RIDE_ONLINE_POLICY_BOUNDS.windowRides.max)
      : baseConfig.windowRides,
    minSampleRides: input?.config?.minSampleRides !== undefined
      ? clampInt(Number(input.config.minSampleRides), RIDE_ONLINE_POLICY_BOUNDS.minSampleRides.min, RIDE_ONLINE_POLICY_BOUNDS.minSampleRides.max)
      : baseConfig.minSampleRides,
    minOnlineSharePct: input?.config?.minOnlineSharePct !== undefined
      ? clampInt(Number(input.config.minOnlineSharePct), RIDE_ONLINE_POLICY_BOUNDS.minOnlineSharePct.min, RIDE_ONLINE_POLICY_BOUNDS.minOnlineSharePct.max)
      : baseConfig.minOnlineSharePct,
    recoveryHysteresisPct: input?.config?.recoveryHysteresisPct !== undefined
      ? clampInt(Number(input.config.recoveryHysteresisPct), RIDE_ONLINE_POLICY_BOUNDS.recoveryHysteresisPct.min, RIDE_ONLINE_POLICY_BOUNDS.recoveryHysteresisPct.max)
      : baseConfig.recoveryHysteresisPct,
  };
  config.minSampleRides = Math.min(config.minSampleRides, config.windowRides);
  config.recoveryHysteresisPct = Math.max(config.minOnlineSharePct, config.recoveryHysteresisPct);

  const validModes = (Array.isArray(input?.recentPaymentModes) ? input.recentPaymentModes : [])
    .map((mode) => String(mode ?? '').trim().toLowerCase())
    .filter((mode) => (RIDE_PAYMENT_MODES as readonly string[]).includes(mode));
  const sampled = validModes.slice(0, config.windowRides);
  const onlineRideCount = sampled.filter((mode) => isOnlinePaymentModeForRollingRatio(mode)).length;
  const evaluation = evaluateOnlinePaymentPolicy({
    completedRideCount: sampled.length,
    onlineRideCount,
    currentlyOnlineOnly: input?.currentlyOnlineOnly === true,
    windowRides: config.windowRides,
    minSampleRides: config.minSampleRides,
    minOnlineSharePct: config.minOnlineSharePct,
    recoveryHysteresisPct: config.recoveryHysteresisPct,
  });
  return {
    ...evaluation,
    completedRideCount: sampled.length,
    onlineRideCount,
    rollingWindowRides: sampled.length,
    windowRides: config.windowRides,
    minSampleRides: config.minSampleRides,
    minOnlineSharePct: config.minOnlineSharePct,
    recoveryHysteresisPct: config.recoveryHysteresisPct,
    recentPaymentModes: sampled,
  };
}

export function normalizeSlabOverrideRateBps(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0 || num > 10_000) return undefined;
  return num;
}

export function assertValidSlabOverrideRateBps(value: unknown): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0 || num > 10_000) {
    throw new BadRequestException('slabOverrideRateBps must be an integer between 0 and 10000');
  }
  return num;
}

export function resolveCommissionRateBps(baseRateBps: number, slabOverrideRateBps?: unknown): number {
  const override = normalizeSlabOverrideRateBps(slabOverrideRateBps);
  return override !== undefined ? override : baseRateBps;
}

/** Effective ONLINE_ONLY state from rolling policy + admin overrides/abuse lock. */
export function isOnlineOnlyPolicy(input: RideCompliancePolicyInputLike | null | undefined): boolean {
  if (!input || typeof input !== 'object') return false;
  const source = input.paymentPolicy ?? input.rollingPaymentPolicy ?? 'standard';
  if (normalizeRidePaymentPolicy(source) === 'online_only') return true;
  if (input.onlineOnlyOverride === true) return true;
  if (normalizeSlabOverrideRateBps(input.slabOverrideRateBps) !== undefined) return true;
  return false;
}

export function resolveEffectiveRidePaymentPolicy(
  input: RideCompliancePolicyInputLike | null | undefined,
): 'standard' | 'online_only' {
  return isOnlineOnlyPolicy(input) ? 'online_only' : 'standard';
}

export function effectiveRidePaymentPolicyLabel(
  input: RideCompliancePolicyInputLike | null | undefined,
): RidePaymentPolicyLabel {
  return resolveEffectiveRidePaymentPolicy(input) === 'online_only' ? 'ONLINE_ONLY' : 'FULL';
}

/** Resolve soft/hard dues caps by class, honouring a validated per-rider override. */
export function resolveRideDuesCaps(
  vehicleClass: RideVehicleClass | string,
  override?: Partial<RideDuesCapPaise> | null,
): RideDuesCapPaise {
  const klass = String(vehicleClass ?? '').trim().toUpperCase();
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(klass)) {
    throw new BadRequestException(`vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  const defaults = duesCapsForVehicleClass(klass as RideVehicleClass);
  if (!override || typeof override !== 'object') return { ...defaults };
  const soft = Number(override.softPaise);
  const hard = Number(override.hardPaise);
  const validSoft = Number.isSafeInteger(soft) && soft >= 0;
  const validHard = Number.isSafeInteger(hard) && hard >= 0;
  if (!validSoft && !validHard) return { ...defaults };
  const resolved = {
    softPaise: validSoft ? soft : defaults.softPaise,
    hardPaise: validHard ? hard : defaults.hardPaise,
  };
  return resolved.softPaise <= resolved.hardPaise ? resolved : { ...defaults };
}

/**
 * Shared compliance gate used by dispatch eligibility (offer time) and accept
 * service (accept time): blocked state, dues soft/hard caps, effective
 * ONLINE_ONLY cash block (including overrides/slab-abuse lock), and cooldown.
 */
export function evaluateRideCompliancePolicy(input: {
  vehicleClass: RideVehicleClass | string;
  paymentMode?: RidePaymentMode | string | null;
  compliance?: Record<string, any> | null;
  now?: Date | string;
}): RideCompliancePolicyEvaluation {
  if (!input || typeof input !== 'object') throw new BadRequestException('compliance input is required');
  const klass = String(input.vehicleClass ?? '').trim().toUpperCase();
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(klass)) {
    throw new BadRequestException(`vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  const now = parseDate(input.now) ?? new Date();
  const compliance = input.compliance && typeof input.compliance === 'object' ? input.compliance : {};
  const blockers: RideComplianceBlocker[] = [];
  const warnings: string[] = [];

  if (compliance.blocked === true) {
    blockers.push({
      code: 'COMPLIANCE_BLOCKED',
      category: 'compliance',
      message: 'Rider compliance state is blocked',
      detail: { reason: compliance.blockReason ?? null },
    });
  }
  const caps = resolveRideDuesCaps(klass, compliance.caps);
  const duesRaw = Number(compliance.duesPaise);
  const duesPaise = Number.isFinite(duesRaw) && duesRaw > 0 ? Math.trunc(duesRaw) : 0;
  if (duesPaise >= caps.hardPaise) {
    blockers.push({
      code: 'DUES_HARD_CAP_EXCEEDED',
      category: 'compliance',
      message: `Rider dues ${duesPaise} paise reached hard cap ${caps.hardPaise} paise`,
      detail: { duesPaise, hardCapPaise: caps.hardPaise },
    });
  } else if (duesPaise >= caps.softPaise) {
    warnings.push(`Rider dues ${duesPaise} paise reached soft cap ${caps.softPaise} paise`);
  }

  const onlineOnly = isOnlineOnlyPolicy(compliance as RideCompliancePolicyInputLike);
  const paymentPolicy = onlineOnly ? 'online_only' : 'standard';
  const paymentMode = String(input.paymentMode ?? '').trim().toLowerCase();
  if (onlineOnly && paymentMode === 'cash') {
    blockers.push({
      code: 'ONLINE_ONLY_CASH_BLOCKED',
      category: 'compliance',
      message: 'Rider is on ONLINE_ONLY policy; cash ride is blocked',
      detail: { paymentPolicy, paymentMode },
    });
  }

  const cooldownDate = parseDate(compliance.cooldownUntil);
  const cooldownActive = Boolean(cooldownDate && cooldownDate.getTime() > now.getTime());
  if (cooldownActive && cooldownDate) {
    blockers.push({
      code: 'COOLDOWN_ACTIVE',
      category: 'compliance',
      message: 'Rider is in a compliance cooldown',
      detail: { cooldownUntil: cooldownDate.toISOString(), reason: compliance.cooldownReason ?? null },
    });
  }

  return {
    allowed: blockers.length === 0,
    effectivePaymentPolicy: onlineOnly ? 'online_only' : 'standard',
    paymentPolicyLabel: onlineOnly ? 'ONLINE_ONLY' : 'FULL',
    onlineOnly,
    caps,
    duesPaise,
    cooldownActive,
    ...(cooldownDate ? { cooldownUntil: cooldownDate.toISOString() } : {}),
    softWarning: duesPaise >= caps.softPaise,
    warnings,
    blockers,
  };
}
