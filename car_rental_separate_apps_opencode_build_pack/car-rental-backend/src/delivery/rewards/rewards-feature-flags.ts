/**
 * Rewards v3 cutover feature flags.
 *
 * Phase 0 (pre-flight) only defines and documents these flags; services are
 * wired to them in later phases so the current v2 behavior stays unchanged
 * until the cutover is intentional.
 */

export interface RewardsFeatureFlags {
  /** When true, new customer rides use the instant ride-discount engine. */
  customerDiscountEnabled: boolean;
  /** When true, legacy v2 cashback wallets are read-only history (no new grants/redemptions). */
  legacyCashbackReadOnly: boolean;
}

export const DEFAULT_REWARDS_FEATURE_FLAGS: RewardsFeatureFlags = {
  customerDiscountEnabled: false,
  legacyCashbackReadOnly: true,
};

function envBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null) return fallback;
  const value = String(raw).trim().toLowerCase();
  if (!value) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

export function resolveRewardsFeatureFlags(
  env: NodeJS.ProcessEnv = process.env,
): RewardsFeatureFlags {
  return {
    customerDiscountEnabled: envBool(
      env?.REWARDS_CUSTOMER_DISCOUNT_ENABLED,
      DEFAULT_REWARDS_FEATURE_FLAGS.customerDiscountEnabled,
    ),
    legacyCashbackReadOnly: envBool(
      env?.REWARDS_LEGACY_CASHBACK_READONLY,
      DEFAULT_REWARDS_FEATURE_FLAGS.legacyCashbackReadOnly,
    ),
  };
}

export function isCustomerDiscountEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveRewardsFeatureFlags(env).customerDiscountEnabled;
}

export function isLegacyCashbackReadOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveRewardsFeatureFlags(env).legacyCashbackReadOnly;
}
