import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RIDE_ERROR_CODES, RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';

/**
 * Local Rides feature flags - Phase 0.5.
 *
 * All flags default OFF in every environment. Values come from environment
 * variables (ADR-0007); zone capability config + settlement compliance gates
 * are separate second/third gates enforced in Phase 1+ controllers/services.
 * Invalid/blank values resolve to OFF (fail closed); an explicit false value
 * also resolves to OFF, so the resolver never throws mid-request.
 */
export const RIDE_FEATURE_FLAG_KEY = 'rideFeatureFlag';

export type RideFeatureFlagName = (typeof RIDES_FEATURE_FLAGS)[keyof typeof RIDES_FEATURE_FLAGS];

export interface ResolvedRideFeatureFlags {
  ridesEnabled: boolean;
  cashMode: boolean;
  splitSettlement: boolean;
  pass: boolean;
  passAutopay: boolean;
  instantPayout: boolean;
  referrals: boolean;
  scheduled: boolean;
  splitFare: boolean;
  combinedParcel: boolean;
  advances: boolean;
  supportSla: boolean;
  loyaltyStreaks: boolean;
}

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

/** Strict boolean parser: only recognized truthy values return true; everything else is false. */
export function parseRideFlag(raw: unknown): boolean {
  if (raw === true) return true;
  if (raw === false || raw === undefined || raw === null) return false;
  const value = String(raw).trim().toLowerCase();
  if (TRUE_VALUES.has(value)) return true;
  if (FALSE_VALUES.has(value)) return false;
  return false;
}

export function resolveRideFeatureFlags(env: NodeJS.ProcessEnv = process.env): ResolvedRideFeatureFlags {
  return {
    ridesEnabled: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.ridesEnabled]),
    cashMode: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.cashMode]),
    splitSettlement: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.splitSettlement]),
    pass: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.pass]),
    passAutopay: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.passAutopay]),
    instantPayout: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.instantPayout]),
    referrals: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.referrals]),
    scheduled: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.scheduled]),
    splitFare: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.splitFare]),
    combinedParcel: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.combinedParcel]),
    advances: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.advances]),
    supportSla: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.supportSla]),
    loyaltyStreaks: parseRideFlag(env?.[RIDES_FEATURE_FLAGS.loyaltyStreaks]),
  };
}

const FLAG_TO_PROPERTY: Record<RideFeatureFlagName, keyof ResolvedRideFeatureFlags> = {
  [RIDES_FEATURE_FLAGS.ridesEnabled]: 'ridesEnabled',
  [RIDES_FEATURE_FLAGS.cashMode]: 'cashMode',
  [RIDES_FEATURE_FLAGS.splitSettlement]: 'splitSettlement',
  [RIDES_FEATURE_FLAGS.pass]: 'pass',
  [RIDES_FEATURE_FLAGS.passAutopay]: 'passAutopay',
  [RIDES_FEATURE_FLAGS.instantPayout]: 'instantPayout',
  [RIDES_FEATURE_FLAGS.referrals]: 'referrals',
  [RIDES_FEATURE_FLAGS.scheduled]: 'scheduled',
  [RIDES_FEATURE_FLAGS.splitFare]: 'splitFare',
  [RIDES_FEATURE_FLAGS.combinedParcel]: 'combinedParcel',
  [RIDES_FEATURE_FLAGS.advances]: 'advances',
  [RIDES_FEATURE_FLAGS.supportSla]: 'supportSla',
  [RIDES_FEATURE_FLAGS.loyaltyStreaks]: 'loyaltyStreaks',
};

export function isRideFeatureEnabled(flag: RideFeatureFlagName | string, env: NodeJS.ProcessEnv = process.env): boolean {
  const property = FLAG_TO_PROPERTY[flag as RideFeatureFlagName];
  if (property) return resolveRideFeatureFlags(env)[property];
  // Unknown flag names are never enabled.
  return false;
}

/** Mark a rides controller/handler as requiring a rides feature flag (env-checked by RidesFeatureGuard). */
export const RequireRideFlag = (flag: RideFeatureFlagName | string) => SetMetadata(RIDE_FEATURE_FLAG_KEY, flag);

/**
 * Route guard for the rides feature flags. Apply per controller (class-level
 * @RequireRideFlag) or per handler; handlers without metadata are allowed so
 * the guard can be safely shared. Disabled flag -> 503 RIDES_DISABLED.
 *
 * Phase 1 controllers must combine this guard with:
 *  - zone capability config (enabledVehicleClasses/paymentMethods/permitFlags)
 *  - settlement compliance gates (ADR-0006)
 *  - permission guards on admin routes
 */
@Injectable()
export class RidesFeatureGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const flag = this.reflector.getAllAndOverride<string>(RIDE_FEATURE_FLAG_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!flag) return true;
    if (isRideFeatureEnabled(flag)) return true;
    throw new ServiceUnavailableException({
      code: 'RIDES_DISABLED',
      flag,
      message: `${RIDE_ERROR_CODES.RIDES_DISABLED.message} (${flag})`,
    });
  }
}
