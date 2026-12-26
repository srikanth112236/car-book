/**
 * Captain KYC + DPDP privacy foundation constants and env readers.
 *
 * Pure configuration only (no I/O). Provider calls and persistence are added
 * in later phases; every phase reads the same literals/env bounds from here so
 * consent, hashing, TTL and payout-gate behavior stay consistent.
 */

export const KYC_STATUSES = [
  'unverified',
  'identity_verified',
  'needs_review',
  'rejected',
] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const KYC_CONSENT_PURPOSES = ['identity_vehicle_check', 'payout_bank_check'] as const;
export type KycConsentPurpose = (typeof KYC_CONSENT_PURPOSES)[number];

export const PRIVACY_CONSENT_PURPOSES = [
  'commute_reminders',
  'offers_and_savings',
  'milestone_alerts',
  'identity_vehicle_check',
  'payout_bank_check',
] as const;
export type PrivacyConsentPurpose = (typeof PRIVACY_CONSENT_PURPOSES)[number];

export const KYC_ERROR_CODES = {
  consentRequired: 'CONSENT_REQUIRED',
  formatInvalid: 'KYC_FORMAT_INVALID',
  duplicateIdentity: 'DUPLICATE_IDENTITY',
  incomplete: 'KYC_INCOMPLETE',
  bankVerificationRequired: 'BANK_VERIFICATION_REQUIRED',
  providerUnavailable: 'KYC_PROVIDER_UNAVAILABLE',
} as const;

export const KYC_DEFAULTS = {
  consentVersion: 'kyc-consent-v1',
  unverifiedTtlDays: 30,
  unverifiedTtlDaysMin: 1,
  unverifiedTtlDaysMax: 365,
  nameMatchTolerance: 0.85,
  nameMatchToleranceMin: 0.5,
  nameMatchToleranceMax: 1,
  cleanupBatchSize: 500,
  cleanupBatchSizeMin: 1,
  cleanupBatchSizeMax: 5000,
  minPepperLengthProduction: 16,
} as const;

export const KYC_ENV = {
  hashPepper: 'KYC_HASH_PEPPER',
  consentVersion: 'KYC_CONSENT_VERSION',
  unverifiedTtlDays: 'KYC_UNVERIFIED_TTL_DAYS',
  nameMatchTolerance: 'KYC_NAME_MATCH_TOLERANCE',
  provider: 'CAPTAIN_KYC_PROVIDER',
  payoutGate: 'CAPTAIN_KYC_PAYOUT_GATE',
  cleanupBatchSize: 'CAPTAIN_KYC_CLEANUP_BATCH_SIZE',
} as const;

/** Non-production deterministic fallback; production requires a real secret. */
export const KYC_DEV_HASH_PEPPER = 'wheelhouse-dev-kyc-pepper-local-only';

export type CaptainKycProviderMode = 'mock' | 'live' | 'disabled';

function isProductionEnv(env: NodeJS.ProcessEnv): boolean {
  return String(env?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
}

function clampedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function isKycStatus(value: unknown): value is KycStatus {
  return (KYC_STATUSES as readonly string[]).includes(String(value ?? ''));
}

export function isKycConsentPurpose(value: unknown): value is KycConsentPurpose {
  return (KYC_CONSENT_PURPOSES as readonly string[]).includes(String(value ?? ''));
}

export function isPrivacyConsentPurpose(value: unknown): value is PrivacyConsentPurpose {
  return (PRIVACY_CONSENT_PURPOSES as readonly string[]).includes(String(value ?? ''));
}

export function resolveKycConsentVersion(env: NodeJS.ProcessEnv = process.env): string {
  const raw = String(env?.[KYC_ENV.consentVersion] ?? '').trim();
  return raw || KYC_DEFAULTS.consentVersion;
}

export function resolveKycUnverifiedTtlDays(env: NodeJS.ProcessEnv = process.env): number {
  return Math.trunc(
    clampedNumber(
      env?.[KYC_ENV.unverifiedTtlDays],
      KYC_DEFAULTS.unverifiedTtlDaysMin,
      KYC_DEFAULTS.unverifiedTtlDaysMax,
      KYC_DEFAULTS.unverifiedTtlDays,
    ),
  );
}

export function resolveKycNameMatchTolerance(env: NodeJS.ProcessEnv = process.env): number {
  return clampedNumber(
    env?.[KYC_ENV.nameMatchTolerance],
    KYC_DEFAULTS.nameMatchToleranceMin,
    KYC_DEFAULTS.nameMatchToleranceMax,
    KYC_DEFAULTS.nameMatchTolerance,
  );
}

export function resolveCaptainKycCleanupBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  return Math.trunc(
    clampedNumber(
      env?.[KYC_ENV.cleanupBatchSize],
      KYC_DEFAULTS.cleanupBatchSizeMin,
      KYC_DEFAULTS.cleanupBatchSizeMax,
      KYC_DEFAULTS.cleanupBatchSize,
    ),
  );
}

export function resolveCaptainKycProviderMode(
  env: NodeJS.ProcessEnv = process.env,
): CaptainKycProviderMode {
  const raw = String(env?.[KYC_ENV.provider] ?? '').trim().toLowerCase();
  if (raw === 'mock' || raw === 'sandbox') return 'mock';
  if (raw === 'live' || raw === 'http') return 'live';
  if (raw === 'disabled' || raw === 'off') return 'disabled';
  return isProductionEnv(env) ? 'disabled' : 'mock';
}

export function resolveCaptainKycPayoutGateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env?.[KYC_ENV.payoutGate] ?? '').trim().toLowerCase();
  if (raw === '') return true;
  if (['false', '0', 'off', 'no', 'disabled'].includes(raw)) return false;
  return true;
}

/**
 * Server-side pepper for deterministic DL/RC/bank/UPI SHA-256 hashes.
 * Production fails closed when missing/short; never log or return the value.
 */
export function resolveKycHashPepper(env: NodeJS.ProcessEnv = process.env): string {
  const raw = String(env?.[KYC_ENV.hashPepper] ?? '').trim();
  if (raw) {
    if (isProductionEnv(env) && raw.length < KYC_DEFAULTS.minPepperLengthProduction) {
      throw new Error(
        `${KYC_ENV.hashPepper} must be at least ${KYC_DEFAULTS.minPepperLengthProduction} characters in production`,
      );
    }
    return raw;
  }
  if (isProductionEnv(env)) {
    throw new Error(`${KYC_ENV.hashPepper} is required in production`);
  }
  return KYC_DEV_HASH_PEPPER;
}
