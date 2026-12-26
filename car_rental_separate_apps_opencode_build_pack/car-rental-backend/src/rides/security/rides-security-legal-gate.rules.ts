import type { RidesAbusePolicy } from './rides-abuse.rules';
import { resolveRidesAbusePolicy } from './rides-abuse.rules';
import {
  RIDE_PII_DATA_CATEGORIES,
  RIDE_PII_DATA_CATEGORY_IDS,
} from './rides-pii-redaction.rules';
import { isPlaceholderOrDevFallbackSecret } from './rides-security-scan.rules';
import { RIDE_VEHICLE_CLASSES } from '../contracts/ride-domain';

/**
 * Local Rides Phase 8.7 security/legal launch gate rules (pure).
 *
 * External approvals (pen test, DPDP/DPIA, consent/terms, insurance/declared
 * value, state AVS/aggregator, secret-manager/rotation) are presence-validated
 * evidence references. Missing or placeholder refs keep gates OPEN; this module
 * never fabricates a pass and never reads secrets into report output.
 */

export type RideGateStatus = 'pass' | 'open' | 'fail';

export interface RideSecurityGateEvaluation {
  id: string;
  title: string;
  owner: string;
  requiresExternalSignoff: boolean;
  status: RideGateStatus;
  blockers: string[];
  missingEvidence: string[];
  policyFailures: string[];
  evidenceRefs: string[];
  details?: Record<string, unknown>;
}

export const RIDES_SECURITY_LEGAL_DEFAULTS = {
  penTestMaxAgeDays: 180,
  consentVersion: 'rides-consent-v1',
  termsVersion: 'rides-terms-v1',
  privacyPolicyVersion: 'rides-privacy-v1',
  locationRetentionDays: 30,
  locationRetentionMinDays: 1,
  locationRetentionMaxDays: 365,
  auditRetentionDays: 365,
  auditRetentionMinDays: 30,
  auditRetentionMaxDays: 3650,
  secretRotationMaxAgeDays: 90,
  secretRotationMinAgeDays: 30,
  secretRotationMaxWindowDays: 365,
  insuranceCoveragePaise: 0,
  declaredValueThresholdPaise: 50_000,
  declaredValueMaxPaise: 10_000_000,
  minDriverPayoutPct: 80,
  maxCommissionBps: 2000,
  maxSurgeMultiplierBps: 12_000,
} as const;

export const RIDE_PEN_TEST_REQUIRED_SCOPES = [
  'auth',
  'payments',
  'webhooks',
  'tracking',
  'realtime',
  'admin',
] as const;

export const RIDE_CONSENT_ESSENTIAL_PURPOSES = [
  'ride_booking',
  'location_tracking',
  'payment_processing',
  'safety_communications',
] as const;

export const RIDE_CONSENT_OPTIONAL_PURPOSES = [
  'marketing',
  'analytics',
  'product_improvement',
] as const;

export const RIDE_LOCATION_REQUIRED_PURPOSES = [
  'ride_booking',
  'live_tracking',
  'safety_sos',
] as const;

export const RIDE_LOCATION_ALLOWED_PURPOSES = [
  ...RIDE_LOCATION_REQUIRED_PURPOSES,
  'dispute_evidence',
  'pickup_eta',
] as const;

export const RIDE_LOCATION_ALLOWED_ACCESS_ROLES = [
  'admin',
  'ops',
  'support',
  'safety',
  'dispute_officer',
  'auditor',
] as const;

export interface RidesSecurityLegalPolicy {
  penTestMaxAgeDays: number;
  consentVersion: string;
  termsVersion: string;
  privacyPolicyVersion: string;
  locationRetentionDays: number;
  auditRetentionDays: number;
  secretRotationMaxAgeDays: number;
  insuranceCoveragePaise: number;
  declaredValueThresholdPaise: number;
  declaredValueMaxPaise: number;
  minDriverPayoutPct: number;
  maxCommissionBps: number;
  maxSurgeMultiplierBps: number;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isMissingValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

function envText(env: NodeJS.ProcessEnv | undefined, key: string): string | undefined {
  const text = clean(env?.[key]);
  return text || undefined;
}

function envIntClamped(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const text = envText(env, key);
  if (text === undefined) return fallback;
  const parsed = Number.parseInt(text, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function envIntOptional(env: NodeJS.ProcessEnv | undefined, key: string): number | undefined {
  const text = envText(env, key);
  if (text === undefined) return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function envBoolOptional(env: NodeJS.ProcessEnv | undefined, key: string): boolean | undefined {
  const text = envText(env, key)?.toLowerCase();
  if (text === undefined) return undefined;
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return undefined;
}

function envList(env: NodeJS.ProcessEnv | undefined, key: string): string[] | undefined {
  const text = envText(env, key);
  if (text === undefined) return undefined;
  const values = text
    .split(/[,\n]/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return values.length ? values : undefined;
}

function envJsonObject(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
): Record<string, unknown> | undefined {
  const text = envText(env, key);
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function resolveRidesSecurityLegalPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidesSecurityLegalPolicy {
  const declaredValueMaxPaise = envIntClamped(
    env,
    'RIDES_DECLARED_VALUE_MAX_PAISE',
    RIDES_SECURITY_LEGAL_DEFAULTS.declaredValueMaxPaise,
    1_000,
    100_000_000_000,
  );
  const declaredValueThreshold = envIntClamped(
    env,
    'RIDES_DECLARED_VALUE_THRESHOLD_PAISE',
    RIDES_SECURITY_LEGAL_DEFAULTS.declaredValueThresholdPaise,
    0,
    100_000_000_000,
  );
  return {
    penTestMaxAgeDays: envIntClamped(
      env,
      'RIDES_PEN_TEST_MAX_AGE_DAYS',
      RIDES_SECURITY_LEGAL_DEFAULTS.penTestMaxAgeDays,
      30,
      730,
    ),
    consentVersion:
      envText(env, 'RIDES_CONSENT_VERSION') ?? RIDES_SECURITY_LEGAL_DEFAULTS.consentVersion,
    termsVersion: envText(env, 'RIDES_TERMS_VERSION') ?? RIDES_SECURITY_LEGAL_DEFAULTS.termsVersion,
    privacyPolicyVersion:
      envText(env, 'RIDES_PRIVACY_POLICY_VERSION') ??
      RIDES_SECURITY_LEGAL_DEFAULTS.privacyPolicyVersion,
    locationRetentionDays: envIntClamped(
      env,
      'RIDES_LOCATION_RETENTION_DAYS',
      RIDES_SECURITY_LEGAL_DEFAULTS.locationRetentionDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.locationRetentionMinDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.locationRetentionMaxDays,
    ),
    auditRetentionDays: envIntClamped(
      env,
      'RIDES_AUDIT_RETENTION_DAYS',
      RIDES_SECURITY_LEGAL_DEFAULTS.auditRetentionDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.auditRetentionMinDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.auditRetentionMaxDays,
    ),
    secretRotationMaxAgeDays: envIntClamped(
      env,
      'RIDES_SECRET_ROTATION_MAX_AGE_DAYS',
      RIDES_SECURITY_LEGAL_DEFAULTS.secretRotationMaxAgeDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.secretRotationMinAgeDays,
      RIDES_SECURITY_LEGAL_DEFAULTS.secretRotationMaxWindowDays,
    ),
    insuranceCoveragePaise: envIntClamped(
      env,
      'RIDES_INSURANCE_COVERAGE_PAISE',
      RIDES_SECURITY_LEGAL_DEFAULTS.insuranceCoveragePaise,
      0,
      100_000_000_000,
    ),
    declaredValueThresholdPaise: Math.min(declaredValueThreshold, declaredValueMaxPaise),
    declaredValueMaxPaise,
    minDriverPayoutPct: envIntClamped(
      env,
      'RIDES_LEGAL_MIN_DRIVER_PAYOUT_PCT',
      RIDES_SECURITY_LEGAL_DEFAULTS.minDriverPayoutPct,
      50,
      100,
    ),
    maxCommissionBps: envIntClamped(
      env,
      'RIDES_LEGAL_MAX_COMMISSION_BPS',
      RIDES_SECURITY_LEGAL_DEFAULTS.maxCommissionBps,
      0,
      5000,
    ),
    maxSurgeMultiplierBps: envIntClamped(
      env,
      'RIDES_LEGAL_MAX_SURGE_BPS',
      RIDES_SECURITY_LEGAL_DEFAULTS.maxSurgeMultiplierBps,
      0,
      50_000,
    ),
  };
}

export interface RideEvidenceRefCheck {
  present: boolean;
  valid: boolean;
  value?: string;
  reason?: string;
}

const EVIDENCE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/#@+=,-]{3,239}$/;
const PLACEHOLDER_REF_RE =
  /(?:^|[^a-z0-9])(?:change[-_.]?me|placeholder|todo|tbd|pending|open|none|na|n\/a|example|sample|dummy|fake|test|testing|dev|local|mock|unsigned|unapproved|not[-_.]?approved|replace[-_.]?me|your[-_.]?(?:ref|key|secret)|xxx+|insert)(?:$|[^a-z0-9])/i;

/** Validate an external evidence reference without inventing or resolving it. */
export function classifyRideEvidenceRef(value: unknown): RideEvidenceRefCheck {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { present: false, valid: false, reason: 'MISSING' };
  if (text.length < 4) return { present: true, valid: false, value: text, reason: 'TOO_SHORT' };
  if (text.length > 240) return { present: true, valid: false, value: text, reason: 'TOO_LONG' };
  if (/\s/.test(text)) return { present: true, valid: false, value: text, reason: 'CONTAINS_WHITESPACE' };
  if (!EVIDENCE_REF_RE.test(text)) {
    return { present: true, valid: false, value: text, reason: 'INVALID_CHARACTERS' };
  }
  if (PLACEHOLDER_REF_RE.test(text)) {
    return { present: true, valid: false, value: text, reason: 'PLACEHOLDER' };
  }
  return { present: true, valid: true, value: text };
}

export function isValidRideEvidenceRef(value: unknown): boolean {
  return classifyRideEvidenceRef(value).valid;
}

function requireEvidenceRef(
  value: unknown,
  label: string,
  missingEvidence: string[],
  policyFailures: string[],
  evidenceRefs: string[],
): string | undefined {
  const check = classifyRideEvidenceRef(value);
  if (!check.present) {
    missingEvidence.push(`${label}_MISSING`);
    return undefined;
  }
  if (!check.valid) {
    policyFailures.push(`${label}_INVALID:${check.reason ?? 'INVALID'}`);
    return undefined;
  }
  if (check.value) evidenceRefs.push(check.value);
  return check.value;
}

function buildGateEvaluation(
  input: Omit<RideSecurityGateEvaluation, 'status' | 'blockers'>,
): RideSecurityGateEvaluation {
  const missingEvidence = [...new Set(input.missingEvidence)];
  const policyFailures = [...new Set(input.policyFailures)];
  const blockers = [...new Set([...policyFailures, ...missingEvidence])];
  const status: RideGateStatus = policyFailures.length
    ? 'fail'
    : missingEvidence.length
      ? 'open'
      : 'pass';
  return {
    ...input,
    status,
    blockers,
    missingEvidence,
    policyFailures,
    evidenceRefs: [...new Set(input.evidenceRefs.filter(Boolean))],
  };
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  return null;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeList(value: unknown, lowercase = true): string[] {
  const entries = Array.isArray(value)
    ? value.flatMap((item) => String(item ?? '').split(/[,\s]+/))
    : String(value ?? '').split(/[,\n]/);
  const out = entries
    .map((entry) => {
      const text = entry.trim();
      return lowercase ? text.toLowerCase() : text;
    })
    .filter(Boolean);
  return [...new Set(out)];
}

function safeNonNegInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
}

function safePositiveInt(value: unknown): number | undefined {
  const num = safeNonNegInt(value);
  return num !== undefined && num > 0 ? num : undefined;
}

// ---------------------------------------------------------------------------
// Penetration test gate
// ---------------------------------------------------------------------------

export interface RidePenTestInput {
  reportRef?: unknown;
  completedAt?: unknown;
  scope?: unknown;
  criticalOpen?: unknown;
  highOpen?: unknown;
  mediumOpen?: unknown;
  lowOpen?: unknown;
  acceptedRiskRef?: unknown;
  retestCompletedAt?: unknown;
}

export function evaluateRidePenTestGate(
  input: RidePenTestInput | undefined,
  policy: RidesSecurityLegalPolicy,
  now: Date = new Date(),
): RideSecurityGateEvaluation {
  const src = asObject(input) as RidePenTestInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];

  requireEvidenceRef(src.reportRef, 'PEN_TEST_REPORT_REF', missingEvidence, policyFailures, evidenceRefs);

  const completedAt = toDate(src.completedAt);
  if (isMissingValue(src.completedAt)) {
    missingEvidence.push('PEN_TEST_COMPLETED_AT_MISSING');
  } else if (!completedAt) {
    policyFailures.push('PEN_TEST_COMPLETED_AT_INVALID');
  } else {
    if (completedAt.getTime() > now.getTime() + 24 * 3600 * 1000) {
      policyFailures.push('PEN_TEST_COMPLETED_AT_IN_FUTURE');
    }
    const ageDays = Math.floor((now.getTime() - completedAt.getTime()) / (24 * 3600 * 1000));
    if (ageDays > policy.penTestMaxAgeDays) {
      policyFailures.push(`PEN_TEST_REPORT_STALE:${ageDays}>${policy.penTestMaxAgeDays}`);
    }
  }

  const scopeTokens = normalizeList(src.scope);
  if (!scopeTokens.length) {
    missingEvidence.push('PEN_TEST_SCOPE_MISSING');
  } else {
    for (const required of RIDE_PEN_TEST_REQUIRED_SCOPES) {
      if (!scopeTokens.includes(required)) {
        missingEvidence.push(`PEN_TEST_SCOPE_MISSING:${required}`);
      }
    }
  }

  const findingKeys: Array<['criticalOpen' | 'highOpen' | 'mediumOpen' | 'lowOpen', string]> = [
    ['criticalOpen', 'CRITICAL'],
    ['highOpen', 'HIGH'],
    ['mediumOpen', 'MEDIUM'],
    ['lowOpen', 'LOW'],
  ];
  const findings: Record<string, number> = {};
  let anyFindingProvided = false;
  let findingsValid = true;
  for (const [key, label] of findingKeys) {
    const value = (src as Record<string, unknown>)[key];
    if (value === undefined || value === null || value === '') continue;
    anyFindingProvided = true;
    const parsed = safeNonNegInt(value);
    if (parsed === undefined) {
      findingsValid = false;
      policyFailures.push(`PEN_TEST_${label}_FINDINGS_INVALID`);
      continue;
    }
    findings[key] = parsed;
    if ((label === 'CRITICAL' || label === 'HIGH') && parsed > 0) {
      policyFailures.push(`PEN_TEST_OPEN_${label}_FINDINGS:${parsed}`);
    }
  }
  if (!anyFindingProvided) {
    missingEvidence.push('PEN_TEST_FINDINGS_MISSING');
  } else if (findingsValid) {
    const residual = (findings.mediumOpen ?? 0) + (findings.lowOpen ?? 0);
    if (residual > 0) {
      requireEvidenceRef(
        src.acceptedRiskRef,
        'PEN_TEST_RESIDUAL_RISK_ACCEPTANCE_REF',
        missingEvidence,
        policyFailures,
        evidenceRefs,
      );
    } else if (src.acceptedRiskRef !== undefined && src.acceptedRiskRef !== null && clean(src.acceptedRiskRef) !== '') {
      requireEvidenceRef(
        src.acceptedRiskRef,
        'PEN_TEST_ACCEPTED_RISK_REF',
        missingEvidence,
        policyFailures,
        evidenceRefs,
      );
    }
  }

  if (!isMissingValue(src.retestCompletedAt)) {
    const retestAt = toDate(src.retestCompletedAt);
    if (!retestAt || retestAt.getTime() > now.getTime() + 24 * 3600 * 1000) {
      policyFailures.push('PEN_TEST_RETEST_DATE_INVALID');
    } else if (completedAt && retestAt.getTime() < completedAt.getTime()) {
      policyFailures.push('PEN_TEST_RETEST_BEFORE_REPORT');
    }
  }

  return buildGateEvaluation({
    id: 'pen_test',
    title: 'Independent rides penetration test and remediation closure',
    owner: 'Security / External Pen-Test Vendor',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      requiredScopes: [...RIDE_PEN_TEST_REQUIRED_SCOPES],
      maxAgeDays: policy.penTestMaxAgeDays,
    },
  });
}

// ---------------------------------------------------------------------------
// DPDP / PII review gate
// ---------------------------------------------------------------------------

export interface RideDpdpPiiReviewInput {
  dpdpApprovalRef?: unknown;
  piiReviewRef?: unknown;
  breachProcessRef?: unknown;
  erasureProcessRef?: unknown;
  grievanceOfficerRef?: unknown;
  retentionScheduleRef?: unknown;
  reviewedDataCategories?: unknown;
}

export function evaluateRideDpdpPiiReviewGate(
  input: RideDpdpPiiReviewInput | undefined,
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideDpdpPiiReviewInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];

  requireEvidenceRef(src.dpdpApprovalRef, 'DPDP_APPROVAL_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(src.piiReviewRef, 'PII_REVIEW_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(src.breachProcessRef, 'BREACH_PROCESS_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(src.erasureProcessRef, 'ERASURE_PROCESS_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(src.grievanceOfficerRef, 'GRIEVANCE_OFFICER_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(
    src.retentionScheduleRef,
    'RETENTION_SCHEDULE_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  const categories = normalizeList(src.reviewedDataCategories);
  if (!categories.length) {
    missingEvidence.push('PII_REVIEWED_DATA_CATEGORIES_MISSING');
  } else {
    for (const category of RIDE_PII_DATA_CATEGORY_IDS) {
      if (!categories.includes(category)) {
        missingEvidence.push(`PII_DATA_CATEGORY_NOT_REVIEWED:${category}`);
      }
    }
  }

  return buildGateEvaluation({
    id: 'dpdp_pii_review',
    title: 'DPDP Act / PII data-category review and grievance/breach/erasure process',
    owner: 'Legal / DPO / Security',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      dataCategories: RIDE_PII_DATA_CATEGORIES.map((category) => ({
        id: category.id,
        sensitivity: category.sensitivity,
        retentionConfig: category.retentionConfig ?? null,
        encryptedAtRest: category.encryptedAtRest === true,
      })),
    },
  });
}

// ---------------------------------------------------------------------------
// Consent / terms gate
// ---------------------------------------------------------------------------

export interface RideConsentTermsInput {
  consentLegalApprovalRef?: unknown;
  termsLegalApprovalRef?: unknown;
  privacyPolicyApprovalRef?: unknown;
  publishedConsentVersion?: unknown;
  publishedTermsVersion?: unknown;
  publishedPrivacyPolicyVersion?: unknown;
  acceptanceStorageRef?: unknown;
  withdrawalProcessRef?: unknown;
  acceptanceRecords?: unknown;
}

export interface RideConsentAcceptanceValidation {
  valid: boolean;
  blockers: string[];
  purposes: {
    essential: string[];
    optional: string[];
  };
}

export function validateRideConsentAcceptance(
  record: unknown,
  policy: RidesSecurityLegalPolicy = resolveRidesSecurityLegalPolicy({}),
  now: Date = new Date(),
): RideConsentAcceptanceValidation {
  const src = asObject(record);
  const blockers: string[] = [];
  if (!src || Object.keys(src).length === 0) {
    return {
      valid: false,
      blockers: ['CONSENT_RECORD_MISSING'],
      purposes: { essential: [], optional: [] },
    };
  }
  if (!clean(src.companyId)) blockers.push('COMPANY_ID_MISSING');
  if (!clean(src.customerId)) blockers.push('CUSTOMER_ID_MISSING');

  const consentVersion = clean(src.consentVersion);
  if (!consentVersion) blockers.push('CONSENT_VERSION_MISSING');
  else if (consentVersion !== policy.consentVersion) blockers.push('CONSENT_VERSION_MISMATCH');

  const termsVersion = clean(src.termsVersion);
  if (!termsVersion) blockers.push('TERMS_VERSION_MISSING');
  else if (termsVersion !== policy.termsVersion) blockers.push('TERMS_VERSION_MISMATCH');

  const privacyVersion =
    src.privacyPolicyVersion === undefined ? policy.privacyPolicyVersion : clean(src.privacyPolicyVersion);
  if (!privacyVersion) blockers.push('PRIVACY_POLICY_VERSION_MISSING');
  else if (privacyVersion !== policy.privacyPolicyVersion) blockers.push('PRIVACY_POLICY_VERSION_MISMATCH');

  const acceptedEssential: string[] = [];
  const acceptedOptional: string[] = [];
  const rawPurposes = src.purposes;
  if (Array.isArray(rawPurposes)) {
    const normalized = normalizeList(rawPurposes);
    for (const purpose of RIDE_CONSENT_ESSENTIAL_PURPOSES) {
      if (!normalized.includes(purpose)) blockers.push(`ESSENTIAL_PURPOSE_MISSING:${purpose}`);
      else acceptedEssential.push(purpose);
    }
    for (const purpose of RIDE_CONSENT_OPTIONAL_PURPOSES) {
      if (normalized.includes(purpose)) acceptedOptional.push(purpose);
    }
    const allowed = new Set<string>([
      ...RIDE_CONSENT_ESSENTIAL_PURPOSES,
      ...RIDE_CONSENT_OPTIONAL_PURPOSES,
    ]);
    for (const purpose of normalized) {
      if (!allowed.has(purpose)) blockers.push(`UNKNOWN_CONSENT_PURPOSE:${purpose}`);
    }
  } else if (rawPurposes && typeof rawPurposes === 'object') {
    const purposes = rawPurposes as Record<string, unknown>;
    for (const purpose of RIDE_CONSENT_ESSENTIAL_PURPOSES) {
      if (purposes[purpose] !== true) blockers.push(`ESSENTIAL_PURPOSE_NOT_ACCEPTED:${purpose}`);
      else acceptedEssential.push(purpose);
    }
    for (const purpose of RIDE_CONSENT_OPTIONAL_PURPOSES) {
      if (purposes[purpose] === true) acceptedOptional.push(purpose);
      else if (purposes[purpose] !== undefined && typeof purposes[purpose] !== 'boolean') {
        blockers.push(`OPTIONAL_PURPOSE_INVALID:${purpose}`);
      }
    }
    const allowed = new Set<string>([
      ...RIDE_CONSENT_ESSENTIAL_PURPOSES,
      ...RIDE_CONSENT_OPTIONAL_PURPOSES,
    ]);
    for (const key of Object.keys(purposes)) {
      if (!allowed.has(key) && purposes[key] === true) {
        blockers.push(`UNKNOWN_CONSENT_PURPOSE:${key}`);
      }
    }
  } else {
    blockers.push('CONSENT_PURPOSES_INVALID');
  }

  const acceptedAt = toDate(src.acceptedAt);
  if (isMissingValue(src.acceptedAt)) {
    blockers.push('CONSENT_ACCEPTED_AT_MISSING');
  } else if (!acceptedAt || acceptedAt.getTime() > now.getTime() + 5 * 60 * 1000) {
    blockers.push('CONSENT_ACCEPTED_AT_INVALID');
  }

  if (!isMissingValue(src.withdrawnAt)) {
    const withdrawnAt = toDate(src.withdrawnAt);
    if (!withdrawnAt || withdrawnAt.getTime() > now.getTime() + 5 * 60 * 1000) {
      blockers.push('CONSENT_WITHDRAWN_AT_INVALID');
    } else {
      blockers.push('CONSENT_WITHDRAWN');
      if (acceptedAt && withdrawnAt.getTime() < acceptedAt.getTime()) {
        blockers.push('CONSENT_WITHDRAWN_BEFORE_ACCEPTANCE');
      }
    }
  }

  return {
    valid: blockers.length === 0,
    blockers: [...new Set(blockers)],
    purposes: { essential: acceptedEssential, optional: acceptedOptional },
  };
}

function checkVersion(
  value: unknown,
  label: string,
  expected: string,
  missingEvidence: string[],
  policyFailures: string[],
): void {
  const text = clean(value);
  if (!text) {
    missingEvidence.push(`${label}_MISSING`);
    return;
  }
  if (text !== expected) policyFailures.push(`${label}_MISMATCH`);
}

export function evaluateRideConsentTermsGate(
  input: RideConsentTermsInput | undefined,
  policy: RidesSecurityLegalPolicy,
  now: Date = new Date(),
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideConsentTermsInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];

  requireEvidenceRef(
    src.consentLegalApprovalRef,
    'CONSENT_LEGAL_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.termsLegalApprovalRef,
    'TERMS_LEGAL_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.privacyPolicyApprovalRef,
    'PRIVACY_POLICY_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.acceptanceStorageRef,
    'CONSENT_ACCEPTANCE_STORAGE_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.withdrawalProcessRef,
    'CONSENT_WITHDRAWAL_PROCESS_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  checkVersion(
    src.publishedConsentVersion,
    'PUBLISHED_CONSENT_VERSION',
    policy.consentVersion,
    missingEvidence,
    policyFailures,
  );
  checkVersion(
    src.publishedTermsVersion,
    'PUBLISHED_TERMS_VERSION',
    policy.termsVersion,
    missingEvidence,
    policyFailures,
  );
  checkVersion(
    src.publishedPrivacyPolicyVersion,
    'PUBLISHED_PRIVACY_POLICY_VERSION',
    policy.privacyPolicyVersion,
    missingEvidence,
    policyFailures,
  );

  if (Array.isArray(src.acceptanceRecords)) {
    if (!src.acceptanceRecords.length) {
      missingEvidence.push('CONSENT_ACCEPTANCE_SAMPLES_MISSING');
    }
    src.acceptanceRecords.forEach((record, index) => {
      const result = validateRideConsentAcceptance(record, policy, now);
      if (!result.valid) {
        policyFailures.push(`CONSENT_ACCEPTANCE_SAMPLE_INVALID:${index}:${result.blockers.join('+')}`);
      }
    });
  }

  return buildGateEvaluation({
    id: 'consent_terms',
    title: 'DPDP consent, passenger terms, privacy policy and versioned acceptance',
    owner: 'Legal / Product / DPO',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      consentVersion: policy.consentVersion,
      termsVersion: policy.termsVersion,
      privacyPolicyVersion: policy.privacyPolicyVersion,
      essentialPurposes: [...RIDE_CONSENT_ESSENTIAL_PURPOSES],
      optionalPurposes: [...RIDE_CONSENT_OPTIONAL_PURPOSES],
    },
  });
}

// ---------------------------------------------------------------------------
// Insurance / declared value gate
// ---------------------------------------------------------------------------

export interface RideInsuranceDeclaredValueInput {
  policyRef?: unknown;
  legalApprovalRef?: unknown;
  active?: unknown;
  coveragePaise?: unknown;
  declaredValuePaise?: unknown;
  declaredValueDeclaredAt?: unknown;
  tripValuePaise?: unknown;
}

export interface RideDeclaredValueEvaluation {
  ok: boolean;
  required: boolean;
  blockers: string[];
  coveragePaise?: number;
  declaredValuePaise?: number;
  tripValuePaise?: number;
  thresholdPaise: number;
  maxDeclaredValuePaise: number;
}

export function evaluateRideDeclaredValueCoverage(
  input: RideInsuranceDeclaredValueInput | undefined,
  policy: RidesSecurityLegalPolicy = resolveRidesSecurityLegalPolicy({}),
  now: Date = new Date(),
): RideDeclaredValueEvaluation {
  const src = asObject(input) as RideInsuranceDeclaredValueInput;
  const blockers: string[] = [];

  const coverageRaw = src.coveragePaise ?? policy.insuranceCoveragePaise;
  const coveragePaise = safeNonNegInt(coverageRaw);
  if (coverageRaw !== undefined && coverageRaw !== null && coverageRaw !== '' && coveragePaise === undefined) {
    blockers.push('INSURANCE_COVERAGE_INVALID');
  }

  const tripValueRaw = src.tripValuePaise;
  const tripValuePaise = safeNonNegInt(tripValueRaw);
  if (
    tripValueRaw !== undefined &&
    tripValueRaw !== null &&
    tripValueRaw !== '' &&
    tripValuePaise === undefined
  ) {
    blockers.push('TRIP_VALUE_INVALID');
  }

  const declaredRaw = src.declaredValuePaise;
  const declaredValuePaise = safeNonNegInt(declaredRaw);
  if (
    declaredRaw !== undefined &&
    declaredRaw !== null &&
    declaredRaw !== '' &&
    declaredValuePaise === undefined
  ) {
    blockers.push('DECLARED_VALUE_INVALID');
  } else if (declaredValuePaise !== undefined) {
    if (declaredValuePaise > policy.declaredValueMaxPaise) {
      blockers.push(`DECLARED_VALUE_EXCEEDS_MAX:${declaredValuePaise}>${policy.declaredValueMaxPaise}`);
    }
    if (declaredValuePaise > 0) {
      const declaredAt = toDate(src.declaredValueDeclaredAt);
      if (!declaredAt) {
        blockers.push(
          isMissingValue(src.declaredValueDeclaredAt)
            ? 'DECLARED_VALUE_DECLARED_AT_MISSING'
            : 'DECLARED_VALUE_DECLARED_AT_INVALID',
        );
      } else if (declaredAt.getTime() > now.getTime() + 5 * 60 * 1000) {
        blockers.push('DECLARED_VALUE_DECLARED_AT_IN_FUTURE');
      }
      if (coveragePaise !== undefined && coveragePaise > 0 && coveragePaise < declaredValuePaise) {
        blockers.push(`DECLARED_VALUE_EXCEEDS_COVERAGE:${declaredValuePaise}>${coveragePaise}`);
      }
    }
  }

  const required =
    tripValuePaise !== undefined && tripValuePaise > policy.declaredValueThresholdPaise;
  if (required && (declaredValuePaise === undefined || declaredValuePaise <= 0)) {
    blockers.push('DECLARED_VALUE_REQUIRED');
  }

  return {
    ok: blockers.length === 0,
    required,
    blockers: [...new Set(blockers)],
    ...(coveragePaise !== undefined ? { coveragePaise } : {}),
    ...(declaredValuePaise !== undefined ? { declaredValuePaise } : {}),
    ...(tripValuePaise !== undefined ? { tripValuePaise } : {}),
    thresholdPaise: policy.declaredValueThresholdPaise,
    maxDeclaredValuePaise: policy.declaredValueMaxPaise,
  };
}

export function evaluateRideInsuranceDeclaredValueGate(
  input: RideInsuranceDeclaredValueInput | undefined,
  policy: RidesSecurityLegalPolicy,
  now: Date = new Date(),
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideInsuranceDeclaredValueInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];

  requireEvidenceRef(src.policyRef, 'INSURANCE_POLICY_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(
    src.legalApprovalRef,
    'INSURANCE_LEGAL_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  if (src.active === undefined || src.active === null) {
    missingEvidence.push('INSURANCE_ACTIVE_STATUS_MISSING');
  } else if (src.active !== true) {
    policyFailures.push('INSURANCE_NOT_ACTIVE');
  }

  const coverageRaw = src.coveragePaise ?? policy.insuranceCoveragePaise;
  const coveragePaise = safeNonNegInt(coverageRaw);
  if (coverageRaw === undefined || coverageRaw === null || coverageRaw === '') {
    missingEvidence.push('INSURANCE_COVERAGE_MISSING');
  } else if (coveragePaise === undefined) {
    policyFailures.push('INSURANCE_COVERAGE_INVALID');
  } else if (coveragePaise <= 0) {
    if (src.coveragePaise === undefined && policy.insuranceCoveragePaise === 0) {
      missingEvidence.push('INSURANCE_COVERAGE_NOT_CONFIGURED');
    } else {
      policyFailures.push('INSURANCE_COVERAGE_NOT_POSITIVE');
    }
  }

  const declared = evaluateRideDeclaredValueCoverage(src, policy, now);
  for (const blocker of declared.blockers) {
    if (blocker === 'DECLARED_VALUE_REQUIRED' || blocker === 'DECLARED_VALUE_DECLARED_AT_MISSING') {
      missingEvidence.push(blocker);
    } else {
      policyFailures.push(blocker);
    }
  }

  return buildGateEvaluation({
    id: 'insurance_declared_value',
    title: 'Passenger/driver/vehicle insurance policy and declared-value coverage',
    owner: 'Legal / Finance / Insurance Broker',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      coveragePaise: coveragePaise ?? null,
      declaredValueThresholdPaise: policy.declaredValueThresholdPaise,
      declaredValueMaxPaise: policy.declaredValueMaxPaise,
      declaredValueRequired: declared.required,
    },
  });
}

// ---------------------------------------------------------------------------
// State AVS / aggregator guidelines gate
// ---------------------------------------------------------------------------

export interface RideStateAvsAggregatorInput {
  stateCode?: unknown;
  zoneId?: unknown;
  vehicleClass?: unknown;
  legalAggregatorApprovalRef?: unknown;
  stateGuidelinesRef?: unknown;
  grievanceOfficerRef?: unknown;
  insurancePolicyRef?: unknown;
  permitFlags?: unknown;
  baseFarePaise?: unknown;
  stateBaseFareMaxPaise?: unknown;
  commissionRateBps?: unknown;
  driverPayoutSharePct?: unknown;
  surgeMultiplierBps?: unknown;
}

const RIDE_CLASS_PERMIT_KEY: Record<string, string> = {
  SCOOTY: 'bikeTaxi',
  BIKE_LITE: 'bikeTaxi',
  BIKE: 'bikeTaxi',
  E_AUTO: 'auto',
  AUTO: 'auto',
  CAB_ECONOMY: 'cab',
  CAB_MINI: 'cab',
  CAB_PRIME: 'cab',
  CAB_SUV: 'cab',
};

export function evaluateRideStateAvsAggregatorGate(
  input: RideStateAvsAggregatorInput | undefined,
  policy: RidesSecurityLegalPolicy,
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideStateAvsAggregatorInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];
  const stateCode = clean(src.stateCode).toUpperCase();

  if (!stateCode) {
    missingEvidence.push('STATE_CODE_MISSING');
  } else if (!/^[A-Z]{2,3}(?:-[A-Z0-9]{1,4})?$/.test(stateCode)) {
    policyFailures.push('STATE_CODE_INVALID');
  }

  requireEvidenceRef(
    src.legalAggregatorApprovalRef,
    'LEGAL_AGGREGATOR_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.stateGuidelinesRef,
    'STATE_AVS_GUIDELINES_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.grievanceOfficerRef,
    'STATE_GRIEVANCE_OFFICER_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.insurancePolicyRef,
    'STATE_INSURANCE_POLICY_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  const vehicleClass = clean(src.vehicleClass).toUpperCase();
  let permitKey: string | undefined;
  if (!vehicleClass) {
    missingEvidence.push('STATE_VEHICLE_CLASS_MISSING');
  } else if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)) {
    policyFailures.push(`STATE_VEHICLE_CLASS_INVALID:${vehicleClass}`);
  } else {
    permitKey = RIDE_CLASS_PERMIT_KEY[vehicleClass];
  }

  const permitFlags = src.permitFlags;
  if (permitFlags === undefined || permitFlags === null) {
    missingEvidence.push('STATE_PERMIT_FLAGS_MISSING');
  } else if (typeof permitFlags !== 'object' || Array.isArray(permitFlags)) {
    policyFailures.push('STATE_PERMIT_FLAGS_INVALID');
  } else if (permitKey) {
    const flag = (permitFlags as Record<string, unknown>)[permitKey];
    if (flag !== true) policyFailures.push(`STATE_PERMIT_NOT_ALLOWED:${permitKey}`);
  }

  const baseFareCapRaw = src.stateBaseFareMaxPaise;
  const baseFareCap = safePositiveInt(baseFareCapRaw);
  if (baseFareCapRaw === undefined || baseFareCapRaw === null || baseFareCapRaw === '') {
    missingEvidence.push('STATE_BASE_FARE_CAP_MISSING');
  } else if (baseFareCap === undefined) {
    policyFailures.push('STATE_BASE_FARE_CAP_INVALID');
  }
  if (src.baseFarePaise !== undefined && src.baseFarePaise !== null && src.baseFarePaise !== '') {
    const baseFare = safeNonNegInt(src.baseFarePaise);
    if (baseFare === undefined) policyFailures.push('BASE_FARE_INVALID');
    else if (baseFareCap !== undefined && baseFare > baseFareCap) {
      policyFailures.push(`BASE_FARE_EXCEEDS_STATE_CAP:${baseFare}>${baseFareCap}`);
    }
  }

  const commissionRaw = src.commissionRateBps;
  if (commissionRaw === undefined || commissionRaw === null || commissionRaw === '') {
    missingEvidence.push('STATE_COMMISSION_RATE_MISSING');
  } else {
    const commission = safeNonNegInt(commissionRaw);
    if (commission === undefined || commission > 10_000) {
      policyFailures.push('STATE_COMMISSION_RATE_INVALID');
    } else if (commission > policy.maxCommissionBps) {
      policyFailures.push(
        `COMMISSION_RATE_EXCEEDS_AGGREGATOR_CAP:${commission}>${policy.maxCommissionBps}`,
      );
    }
  }

  const payoutRaw = src.driverPayoutSharePct;
  if (payoutRaw === undefined || payoutRaw === null || payoutRaw === '') {
    missingEvidence.push('STATE_DRIVER_PAYOUT_SHARE_MISSING');
  } else {
    const payout = Number(payoutRaw);
    if (!Number.isFinite(payout) || payout < 0 || payout > 100) {
      policyFailures.push('STATE_DRIVER_PAYOUT_SHARE_INVALID');
    } else if (payout < policy.minDriverPayoutPct) {
      policyFailures.push(
        `DRIVER_PAYOUT_SHARE_BELOW_MIN:${payout}<${policy.minDriverPayoutPct}`,
      );
    }
  }

  if (
    src.surgeMultiplierBps !== undefined &&
    src.surgeMultiplierBps !== null &&
    src.surgeMultiplierBps !== ''
  ) {
    const surge = safeNonNegInt(src.surgeMultiplierBps);
    if (surge === undefined || surge < 10_000) {
      policyFailures.push('STATE_SURGE_MULTIPLIER_INVALID');
    } else if (surge > policy.maxSurgeMultiplierBps) {
      policyFailures.push(
        `STATE_SURGE_EXCEEDS_CAP:${surge}>${policy.maxSurgeMultiplierBps}`,
      );
    }
  }

  return buildGateEvaluation({
    id: 'state_avs_aggregator',
    title: 'State AVS / Motor Vehicle Aggregator Guidelines, permits, fares and payout share',
    owner: 'Legal / State Compliance / Ops',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      stateCode: stateCode || null,
      zoneId: clean(src.zoneId) || null,
      vehicleClass: vehicleClass || null,
      permitKey: permitKey ?? null,
      baseFareCapPaise: baseFareCap ?? null,
      minDriverPayoutPct: policy.minDriverPayoutPct,
      maxCommissionBps: policy.maxCommissionBps,
      maxSurgeMultiplierBps: policy.maxSurgeMultiplierBps,
    },
  });
}

// ---------------------------------------------------------------------------
// DPIA / location storage gate
// ---------------------------------------------------------------------------

export interface RideDpiaLocationInput {
  dpiaRef?: unknown;
  legalApprovalRef?: unknown;
  purposes?: unknown;
  retentionDays?: unknown;
  ttlEnforced?: unknown;
  sampledPersistence?: unknown;
  encryptionAtRest?: unknown;
  accessRoles?: unknown;
  erasureProcessRef?: unknown;
  breachNotificationProcessRef?: unknown;
  dataLocalizationRegion?: unknown;
  consentVersion?: unknown;
}

export function evaluateRideDpiaLocationGate(
  input: RideDpiaLocationInput | undefined,
  policy: RidesSecurityLegalPolicy,
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideDpiaLocationInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];

  requireEvidenceRef(src.dpiaRef, 'DPIA_REF', missingEvidence, policyFailures, evidenceRefs);
  requireEvidenceRef(
    src.legalApprovalRef,
    'DPIA_LEGAL_APPROVAL_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.erasureProcessRef,
    'LOCATION_ERASURE_PROCESS_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.breachNotificationProcessRef,
    'LOCATION_BREACH_NOTIFICATION_PROCESS_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  const purposes = normalizeList(src.purposes);
  if (!purposes.length) {
    missingEvidence.push('LOCATION_PURPOSES_MISSING');
  } else {
    for (const required of RIDE_LOCATION_REQUIRED_PURPOSES) {
      if (!purposes.includes(required)) missingEvidence.push(`LOCATION_PURPOSE_MISSING:${required}`);
    }
    for (const purpose of purposes) {
      if (!(RIDE_LOCATION_ALLOWED_PURPOSES as readonly string[]).includes(purpose)) {
        policyFailures.push(`LOCATION_PURPOSE_NOT_ALLOWED:${purpose}`);
      }
    }
  }

  const retentionRaw = src.retentionDays;
  let retentionDays: number | undefined;
  if (retentionRaw === undefined || retentionRaw === null || retentionRaw === '') {
    missingEvidence.push('LOCATION_RETENTION_DAYS_MISSING');
  } else {
    retentionDays = safePositiveInt(retentionRaw);
    if (retentionDays === undefined) {
      policyFailures.push('LOCATION_RETENTION_DAYS_INVALID');
    } else if (retentionDays > policy.locationRetentionDays) {
      policyFailures.push(
        `LOCATION_RETENTION_EXCEEDS_POLICY:${retentionDays}>${policy.locationRetentionDays}`,
      );
    }
  }

  if (src.ttlEnforced === undefined) missingEvidence.push('LOCATION_TTL_ENFORCEMENT_MISSING');
  else if (src.ttlEnforced !== true) policyFailures.push('LOCATION_TTL_NOT_ENFORCED');

  if (src.sampledPersistence === undefined) {
    missingEvidence.push('LOCATION_SAMPLED_PERSISTENCE_MISSING');
  } else if (src.sampledPersistence !== true) {
    policyFailures.push('LOCATION_PERSISTENCE_NOT_MINIMIZED');
  }

  if (src.encryptionAtRest === undefined) missingEvidence.push('LOCATION_ENCRYPTION_AT_REST_MISSING');
  else if (src.encryptionAtRest !== true) policyFailures.push('LOCATION_ENCRYPTION_AT_REST_REQUIRED');

  const accessRoles = normalizeList(src.accessRoles);
  if (src.accessRoles === undefined || src.accessRoles === null || src.accessRoles === '') {
    missingEvidence.push('LOCATION_ACCESS_ROLES_MISSING');
  } else if (!accessRoles.length) {
    policyFailures.push('LOCATION_ACCESS_ROLES_EMPTY');
  } else {
    for (const role of accessRoles) {
      if (!(RIDE_LOCATION_ALLOWED_ACCESS_ROLES as readonly string[]).includes(role)) {
        policyFailures.push(`LOCATION_ACCESS_ROLE_NOT_ALLOWED:${role}`);
      }
    }
  }

  const region = clean(src.dataLocalizationRegion).toLowerCase();
  if (!region) {
    missingEvidence.push('DATA_LOCALIZATION_REGION_MISSING');
  } else if (region !== 'in' && region !== 'india') {
    policyFailures.push(`DATA_LOCALIZATION_NOT_INDIA:${region}`);
  }

  const consentVersion = clean(src.consentVersion);
  if (!consentVersion) {
    missingEvidence.push('DPIA_CONSENT_VERSION_MISSING');
  } else if (consentVersion !== policy.consentVersion) {
    policyFailures.push('DPIA_CONSENT_VERSION_MISMATCH');
  }

  return buildGateEvaluation({
    id: 'dpia_location_storage',
    title: 'DPIA for location storage, retention, access and erasure',
    owner: 'Legal / DPO / Security',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      retentionDays: retentionDays ?? null,
      maxRetentionDays: policy.locationRetentionDays,
      requiredPurposes: [...RIDE_LOCATION_REQUIRED_PURPOSES],
      allowedAccessRoles: [...RIDE_LOCATION_ALLOWED_ACCESS_ROLES],
      consentVersion: policy.consentVersion,
    },
  });
}

// ---------------------------------------------------------------------------
// Secrets management gate
// ---------------------------------------------------------------------------

export interface RideSecretGroupDefinition {
  id: string;
  envKeys: string[];
  required: 'core' | 'settlement' | 'payout_http' | 'upi_qr_http';
}

export const RIDE_SECRET_GROUPS: readonly RideSecretGroupDefinition[] = [
  { id: 'jwt_access', envKeys: ['JWT_ACCESS_SECRET'], required: 'core' },
  { id: 'field_encryption', envKeys: ['FIELD_ENCRYPTION_KEY'], required: 'core' },
  { id: 'quote_signing', envKeys: ['RIDE_QUOTE_SECRET', 'RIDES_QUOTE_SECRET'], required: 'core' },
  { id: 'tracking_signing', envKeys: ['RIDE_TRACKING_SECRET', 'RIDE_QUOTE_SECRET'], required: 'core' },
  { id: 'otp_signing', envKeys: ['RIDE_OTP_SECRET', 'RIDE_QUOTE_SECRET'], required: 'core' },
  {
    id: 'webhook_verification',
    envKeys: ['RIDES_WEBHOOK_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
    required: 'core',
  },
  { id: 'gateway_keys', envKeys: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'], required: 'settlement' },
  { id: 'payout_api', envKeys: ['RIDES_PAYOUT_API_KEY'], required: 'payout_http' },
  { id: 'upi_qr_api', envKeys: ['RIDES_UPI_QR_API_KEY'], required: 'upi_qr_http' },
] as const;

export interface RideLeakedSecretFinding {
  kind?: string;
  file?: string;
  line?: number;
}

export interface RideUnsafeLogInputFinding {
  file?: string;
  line?: number;
  term?: string;
}

export interface RideSecretsGateInput {
  secretManagerRef?: unknown;
  rotationPolicyRef?: unknown;
  lastRotatedAt?: unknown;
  leakedSecrets?: RideLeakedSecretFinding[];
  unsafeLogFindings?: RideUnsafeLogInputFinding[];
}

function isProductionEnv(env: NodeJS.ProcessEnv): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function secretGroupRequired(group: RideSecretGroupDefinition, env: NodeJS.ProcessEnv): boolean {
  if (group.required === 'core') return true;
  const settlementMode = clean(env?.RIDES_SETTLEMENT_MODE).toLowerCase();
  if (group.required === 'settlement') {
    return ['prepaid_direct', 'route_split', 'route_split_instant'].includes(settlementMode);
  }
  if (group.required === 'payout_http') {
    return clean(env?.RIDES_PAYOUT_PROVIDER).toLowerCase() === 'http';
  }
  if (group.required === 'upi_qr_http') {
    return clean(env?.RIDES_UPI_QR_PROVIDER).toLowerCase() === 'http';
  }
  return false;
}

export function evaluateRideSecretsManagementGate(
  input: RideSecretsGateInput | undefined,
  env: NodeJS.ProcessEnv = process.env,
  policy: RidesSecurityLegalPolicy = resolveRidesSecurityLegalPolicy(env),
  now: Date = new Date(),
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideSecretsGateInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];
  const prod = isProductionEnv(env);

  requireEvidenceRef(
    src.secretManagerRef,
    'SECRET_MANAGER_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );
  requireEvidenceRef(
    src.rotationPolicyRef,
    'SECRET_ROTATION_POLICY_REF',
    missingEvidence,
    policyFailures,
    evidenceRefs,
  );

  const lastRotatedAt = toDate(src.lastRotatedAt);
  if (isMissingValue(src.lastRotatedAt)) {
    missingEvidence.push('SECRET_ROTATED_AT_MISSING');
  } else if (!lastRotatedAt || lastRotatedAt.getTime() > now.getTime() + 5 * 60 * 1000) {
    policyFailures.push('SECRET_ROTATED_AT_INVALID');
  } else {
    const ageDays = Math.floor((now.getTime() - lastRotatedAt.getTime()) / (24 * 3600 * 1000));
    if (ageDays > policy.secretRotationMaxAgeDays) {
      policyFailures.push(`SECRET_ROTATION_OVERDUE:${ageDays}>${policy.secretRotationMaxAgeDays}`);
    }
  }

  const configuredGroups: string[] = [];
  const missingGroups: string[] = [];
  const placeholderGroups: string[] = [];
  for (const group of RIDE_SECRET_GROUPS) {
    if (!secretGroupRequired(group, env)) continue;
    const rawValues = group.envKeys
      .map((key) => clean(env?.[key]))
      .filter((value) => value.length > 0);
    if (!rawValues.length) {
      missingGroups.push(group.id);
      if (prod) policyFailures.push(`SECRET_NOT_CONFIGURED:${group.id}`);
      else missingEvidence.push(`SECRET_NOT_CONFIGURED:${group.id}`);
      continue;
    }
    const usable = rawValues.some((value) => !isPlaceholderOrDevFallbackSecret(value));
    if (!usable) {
      placeholderGroups.push(group.id);
      if (prod) policyFailures.push(`SECRET_PLACEHOLDER_IN_USE:${group.id}`);
      else missingEvidence.push(`SECRET_DEV_FALLBACK_NOT_FOR_LAUNCH:${group.id}`);
      continue;
    }
    configuredGroups.push(group.id);
    if (group.id === 'gateway_keys' && prod) {
      for (const key of group.envKeys) {
        const value = clean(env?.[key]);
        if (value.toLowerCase().startsWith('rzp_test_')) {
          policyFailures.push(`TEST_GATEWAY_KEY_IN_PRODUCTION:${key}`);
        }
      }
    }
  }

  const leaks = Array.isArray(src.leakedSecrets) ? src.leakedSecrets : [];
  for (const leak of leaks.slice(0, 20)) {
    policyFailures.push(
      `SECRET_LEAK_DETECTED:${clean(leak?.kind) || 'unknown'}:${clean(leak?.file) || 'unknown'}:${Number.isFinite(Number(leak?.line)) ? Number(leak?.line) : 0}`,
    );
  }
  if (leaks.length > 20) policyFailures.push(`SECRET_LEAK_ADDITIONAL_FINDINGS:${leaks.length - 20}`);

  const unsafeLogs = Array.isArray(src.unsafeLogFindings) ? src.unsafeLogFindings : [];
  for (const finding of unsafeLogs.slice(0, 20)) {
    policyFailures.push(
      `UNSAFE_PII_LOG_STATEMENT:${clean(finding?.file) || 'unknown'}:${Number.isFinite(Number(finding?.line)) ? Number(finding?.line) : 0}:${clean(finding?.term) || 'pii'}`,
    );
  }
  if (unsafeLogs.length > 20) {
    policyFailures.push(`UNSAFE_PII_LOG_ADDITIONAL_FINDINGS:${unsafeLogs.length - 20}`);
  }

  return buildGateEvaluation({
    id: 'secrets_management',
    title: 'Secret manager, rotation, production secret hygiene and repo leak scan',
    owner: 'Security / DevOps',
    requiresExternalSignoff: true,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      production: prod,
      maxRotationAgeDays: policy.secretRotationMaxAgeDays,
      configuredGroups,
      missingGroups,
      placeholderGroups,
      leakedSecretCount: leaks.length,
      unsafeLogCount: unsafeLogs.length,
    },
  });
}

// ---------------------------------------------------------------------------
// Rate limit / abuse control gate
// ---------------------------------------------------------------------------

export interface RideRateLimitControlInput {
  controllerThrottlesVerified?: boolean;
  abuseEvaluatorVerified?: boolean;
  controllerFileCount?: number;
  unthrottledControllers?: string[];
  policy?: RidesAbusePolicy;
}

export function evaluateRideRateLimitControlGate(
  input: RideRateLimitControlInput | undefined,
  env: NodeJS.ProcessEnv = process.env,
): RideSecurityGateEvaluation {
  const src = asObject(input) as RideRateLimitControlInput;
  const missingEvidence: string[] = [];
  const policyFailures: string[] = [];
  const evidenceRefs: string[] = [];
  const policy = src.policy ?? resolveRidesAbusePolicy(env);

  for (const [bucket, limit] of Object.entries(policy.limits)) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      policyFailures.push(`RATE_LIMIT_BUCKET_INVALID:${bucket}`);
    }
  }
  if (!Number.isSafeInteger(policy.windowSec) || policy.windowSec < 1) {
    policyFailures.push('RATE_LIMIT_WINDOW_INVALID');
  }
  if (!Number.isSafeInteger(policy.abuseWindowSec) || policy.abuseWindowSec < 1) {
    policyFailures.push('ABUSE_WINDOW_INVALID');
  }

  if (src.controllerThrottlesVerified === undefined) {
    missingEvidence.push('CONTROLLER_THROTTLE_COVERAGE_NOT_VERIFIED');
  } else if (src.controllerThrottlesVerified !== true) {
    policyFailures.push('CONTROLLER_THROTTLES_MISSING');
  }
  const unthrottled = Array.isArray(src.unthrottledControllers)
    ? src.unthrottledControllers.map((value) => clean(value)).filter(Boolean)
    : [];
  if (unthrottled.length) {
    policyFailures.push(`UNTHROTTLED_CONTROLLERS:${unthrottled.sort().join('+')}`);
  }
  if (src.controllerFileCount !== undefined && (!Number.isSafeInteger(src.controllerFileCount) || src.controllerFileCount < 1)) {
    policyFailures.push('CONTROLLER_FILE_COUNT_INVALID');
  }

  if (src.abuseEvaluatorVerified === undefined) {
    missingEvidence.push('ABUSE_EVALUATOR_VERIFICATION_MISSING');
  } else if (src.abuseEvaluatorVerified !== true) {
    policyFailures.push('ABUSE_EVALUATOR_NOT_VERIFIED');
  }

  return buildGateEvaluation({
    id: 'rate_limit_abuse',
    title: 'Rides HTTP throttling, OTP/webhook/tracking abuse rules and regression tests',
    owner: 'Engineering / Security',
    requiresExternalSignoff: false,
    missingEvidence,
    policyFailures,
    evidenceRefs,
    details: {
      buckets: Object.keys(policy.limits).length,
      windowSec: policy.windowSec,
      abuseWindowSec: policy.abuseWindowSec,
      controllerFileCount: src.controllerFileCount ?? null,
      unthrottledControllers: unthrottled,
      otpMaxFailures: policy.otpMaxFailures,
      invalidWebhookMax: policy.invalidWebhookMax,
      invalidTrackingMax: policy.invalidTrackingMax,
      idempotencyConflictMax: policy.idempotencyConflictMax,
    },
  });
}

// ---------------------------------------------------------------------------
// Aggregate gate + env input builder
// ---------------------------------------------------------------------------

export interface RidesSecurityLegalGateInput {
  penTest?: RidePenTestInput;
  dpdpPii?: RideDpdpPiiReviewInput;
  consentTerms?: RideConsentTermsInput;
  insurance?: RideInsuranceDeclaredValueInput;
  avsAggregator?: RideStateAvsAggregatorInput;
  dpiaLocation?: RideDpiaLocationInput;
  secrets?: RideSecretsGateInput;
  rateLimit?: RideRateLimitControlInput;
}

export interface RidesSecurityLegalGateResult {
  generatedAt: string;
  environment: string;
  overallStatus: RideGateStatus;
  readyForLaunch: boolean;
  localControlsPassed: boolean;
  counts: { pass: number; open: number; fail: number };
  openExternalGates: string[];
  policy: RidesSecurityLegalPolicy;
  gates: RideSecurityGateEvaluation[];
  disclaimer: string;
}

function buildPermitFlagsFromEnv(env: NodeJS.ProcessEnv): Record<string, boolean> | undefined {
  const json = envJsonObject(env, 'RIDES_STATE_PERMIT_FLAGS');
  if (json) return json as Record<string, boolean>;
  const entries: Array<[string, string]> = [
    ['bikeTaxi', 'RIDES_STATE_PERMIT_BIKE_TAXI'],
    ['auto', 'RIDES_STATE_PERMIT_AUTO'],
    ['cab', 'RIDES_STATE_PERMIT_CAB'],
  ];
  const out: Record<string, boolean> = {};
  let any = false;
  for (const [key, envKey] of entries) {
    const value = envBoolOptional(env, envKey);
    if (value !== undefined) {
      out[key] = value;
      any = true;
    }
  }
  return any ? out : undefined;
}

/** Build structured gate input from documented env refs; never resolves/fakes refs. */
export function buildRidesSecurityLegalGateInputFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RidesSecurityLegalGateInput {
  const policy = resolveRidesSecurityLegalPolicy(env);
  return {
    penTest: {
      reportRef: envText(env, 'RIDES_PEN_TEST_REF'),
      completedAt: envText(env, 'RIDES_PEN_TEST_COMPLETED_AT'),
      scope: envList(env, 'RIDES_PEN_TEST_SCOPE'),
      criticalOpen: envIntOptional(env, 'RIDES_PEN_TEST_CRITICAL_OPEN'),
      highOpen: envIntOptional(env, 'RIDES_PEN_TEST_HIGH_OPEN'),
      mediumOpen: envIntOptional(env, 'RIDES_PEN_TEST_MEDIUM_OPEN'),
      lowOpen: envIntOptional(env, 'RIDES_PEN_TEST_LOW_OPEN'),
      acceptedRiskRef: envText(env, 'RIDES_PEN_TEST_ACCEPTED_RISK_REF'),
      retestCompletedAt: envText(env, 'RIDES_PEN_TEST_RETEST_COMPLETED_AT'),
    },
    dpdpPii: {
      dpdpApprovalRef: envText(env, 'RIDES_DPDP_APPROVAL_REF'),
      piiReviewRef: envText(env, 'RIDES_PII_REVIEW_REF'),
      breachProcessRef: envText(env, 'RIDES_DPDP_BREACH_PROCESS_REF'),
      erasureProcessRef: envText(env, 'RIDES_DPDP_ERASURE_PROCESS_REF'),
      grievanceOfficerRef: envText(env, 'RIDES_DPDP_GRIEVANCE_OFFICER_REF'),
      retentionScheduleRef: envText(env, 'RIDES_DPDP_RETENTION_SCHEDULE_REF'),
      reviewedDataCategories: envList(env, 'RIDES_DPDP_REVIEWED_CATEGORIES'),
    },
    consentTerms: {
      consentLegalApprovalRef: envText(env, 'RIDES_CONSENT_LEGAL_APPROVAL_REF'),
      termsLegalApprovalRef: envText(env, 'RIDES_TERMS_LEGAL_APPROVAL_REF'),
      privacyPolicyApprovalRef: envText(env, 'RIDES_PRIVACY_POLICY_APPROVAL_REF'),
      publishedConsentVersion: envText(env, 'RIDES_PUBLISHED_CONSENT_VERSION'),
      publishedTermsVersion: envText(env, 'RIDES_PUBLISHED_TERMS_VERSION'),
      publishedPrivacyPolicyVersion: envText(env, 'RIDES_PUBLISHED_PRIVACY_VERSION'),
      acceptanceStorageRef: envText(env, 'RIDES_CONSENT_ACCEPTANCE_STORAGE_REF'),
      withdrawalProcessRef: envText(env, 'RIDES_CONSENT_WITHDRAWAL_PROCESS_REF'),
    },
    insurance: {
      policyRef: envText(env, 'RIDES_INSURANCE_POLICY_REF'),
      legalApprovalRef: envText(env, 'RIDES_INSURANCE_LEGAL_APPROVAL_REF'),
      active: envBoolOptional(env, 'RIDES_INSURANCE_ACTIVE'),
      coveragePaise: envIntOptional(env, 'RIDES_INSURANCE_COVERAGE_PAISE'),
      declaredValuePaise: envIntOptional(env, 'RIDES_DECLARED_VALUE_PAISE'),
      declaredValueDeclaredAt: envText(env, 'RIDES_DECLARED_VALUE_DECLARED_AT'),
      tripValuePaise: envIntOptional(env, 'RIDES_TRIP_VALUE_PAISE'),
    },
    avsAggregator: {
      stateCode: envText(env, 'RIDES_STATE_CODE'),
      zoneId: envText(env, 'RIDES_STATE_ZONE_ID'),
      vehicleClass: envText(env, 'RIDES_STATE_VEHICLE_CLASS'),
      legalAggregatorApprovalRef: envText(env, 'RIDES_LEGAL_AGGREGATOR_APPROVAL_REF'),
      stateGuidelinesRef: envText(env, 'RIDES_STATE_AVS_GUIDELINES_REF'),
      grievanceOfficerRef: envText(env, 'RIDES_STATE_GRIEVANCE_OFFICER_REF'),
      insurancePolicyRef: envText(env, 'RIDES_INSURANCE_POLICY_REF'),
      permitFlags: buildPermitFlagsFromEnv(env),
      baseFarePaise: envIntOptional(env, 'RIDES_STATE_BASE_FARE_PAISE'),
      stateBaseFareMaxPaise: envIntOptional(env, 'RIDES_STATE_BASE_FARE_MAX_PAISE'),
      commissionRateBps: envIntOptional(env, 'RIDES_STATE_COMMISSION_BPS'),
      driverPayoutSharePct: envIntOptional(env, 'RIDES_STATE_DRIVER_PAYOUT_PCT'),
      surgeMultiplierBps: envIntOptional(env, 'RIDES_STATE_SURGE_BPS'),
    },
    dpiaLocation: {
      dpiaRef: envText(env, 'RIDES_DPIA_REF'),
      legalApprovalRef: envText(env, 'RIDES_DPIA_LEGAL_APPROVAL_REF'),
      purposes: envList(env, 'RIDES_LOCATION_PURPOSES'),
      retentionDays: envIntOptional(env, 'RIDES_LOCATION_RETENTION_DAYS'),
      ttlEnforced: envBoolOptional(env, 'RIDES_LOCATION_TTL_ENFORCED'),
      sampledPersistence: envBoolOptional(env, 'RIDES_LOCATION_SAMPLED_PERSISTENCE'),
      encryptionAtRest: envBoolOptional(env, 'RIDES_LOCATION_ENCRYPTION_AT_REST'),
      accessRoles: envList(env, 'RIDES_LOCATION_ACCESS_ROLES'),
      erasureProcessRef: envText(env, 'RIDES_DPDP_ERASURE_PROCESS_REF'),
      breachNotificationProcessRef: envText(env, 'RIDES_DPDP_BREACH_PROCESS_REF'),
      dataLocalizationRegion: envText(env, 'RIDES_DATA_LOCALIZATION_REGION'),
      consentVersion: envText(env, 'RIDES_CONSENT_VERSION') ?? policy.consentVersion,
    },
    secrets: {
      secretManagerRef: envText(env, 'RIDES_SECRET_MANAGER_REF'),
      rotationPolicyRef: envText(env, 'RIDES_SECRET_ROTATION_POLICY_REF'),
      lastRotatedAt: envText(env, 'RIDES_SECRET_ROTATED_AT'),
    },
  };
}

export function evaluateRidesSecurityLegalGate(
  input: RidesSecurityLegalGateInput = {},
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): RidesSecurityLegalGateResult {
  const policy = resolveRidesSecurityLegalPolicy(env);
  const gates: RideSecurityGateEvaluation[] = [
    evaluateRidePenTestGate(input?.penTest, policy, now),
    evaluateRideDpdpPiiReviewGate(input?.dpdpPii),
    evaluateRideConsentTermsGate(input?.consentTerms, policy, now),
    evaluateRideInsuranceDeclaredValueGate(input?.insurance, policy, now),
    evaluateRideStateAvsAggregatorGate(input?.avsAggregator, policy),
    evaluateRideDpiaLocationGate(input?.dpiaLocation, policy),
    evaluateRideSecretsManagementGate(input?.secrets, env, policy, now),
    evaluateRideRateLimitControlGate(input?.rateLimit, env),
  ];
  const counts = {
    pass: gates.filter((gate) => gate.status === 'pass').length,
    open: gates.filter((gate) => gate.status === 'open').length,
    fail: gates.filter((gate) => gate.status === 'fail').length,
  };
  const overallStatus: RideGateStatus = counts.fail
    ? 'fail'
    : counts.open
      ? 'open'
      : 'pass';
  return {
    generatedAt: now.toISOString(),
    environment: clean(env?.NODE_ENV) || 'development',
    overallStatus,
    readyForLaunch: overallStatus === 'pass',
    localControlsPassed: gates
      .filter((gate) => !gate.requiresExternalSignoff)
      .every((gate) => gate.status === 'pass'),
    counts,
    openExternalGates: gates
      .filter((gate) => gate.requiresExternalSignoff && gate.status !== 'pass')
      .map((gate) => gate.id),
    policy,
    gates,
    disclaimer:
      'Local code/rules/readiness report only. Evidence refs are presence-validated, never fabricated; all external legal, DPDP/DPIA, pen-test, insurance, state AVS/aggregator, secret-manager and production operations approvals remain OPEN until recorded evidence is attached.',
  };
}
