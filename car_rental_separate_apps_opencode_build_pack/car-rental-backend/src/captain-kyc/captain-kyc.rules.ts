import { createHmac } from 'node:crypto';
import {
  KYC_ERROR_CODES,
  isKycConsentPurpose,
  resolveKycNameMatchTolerance,
  resolveKycUnverifiedTtlDays,
  type KycConsentPurpose,
} from './captain-kyc.constants';

/**
 * Pure Captain KYC Stage 0 rules (C1.2–C1.6).
 *
 * No I/O, no DB, no provider calls. These helpers validate/normalize raw
 * identifiers, produce masks + peppered hashes, score holder-name matches,
 * compute TTL expiry and evaluate consent/duplicate/payout-eligibility gates.
 * Raw identifiers are never returned in masks/hashes or persisted by services.
 */

export const KYC_FORMAT_ERROR_CODES = {
  dl: 'DL_FORMAT_INVALID',
  rc: 'RC_FORMAT_INVALID',
  bankAccount: 'BANK_ACCOUNT_FORMAT_INVALID',
  ifsc: 'IFSC_FORMAT_INVALID',
  upi: 'UPI_FORMAT_INVALID',
  bankOrUpi: 'BANK_OR_UPI_FORMAT_INVALID',
} as const;
export type KycFormatErrorCode =
  (typeof KYC_FORMAT_ERROR_CODES)[keyof typeof KYC_FORMAT_ERROR_CODES];

export interface FormatValidationResult {
  ok: boolean;
  normalized?: string;
  code?: KycFormatErrorCode;
  message?: string;
}

const DL_PATTERN = /^[A-Z]{2}\d{2}(?:19|20)\d{2}\d{6,8}$/;
const RC_STANDARD_PATTERN = /^[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}$/;
const RC_BH_PATTERN = /^\d{2}BH\d{4}[A-Z]{1,2}$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const BANK_ACCOUNT_PATTERN = /^\d{6,18}$/;
const UPI_PATTERN = /^[a-z0-9._-]{2,80}@[a-z0-9.-]{2,80}$/;

function stripSeparators(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
}

// ---------------------------------------------------------------------------
// C1.2 — Format validation + normalization
// ---------------------------------------------------------------------------

export function normalizeDlNumber(raw: unknown): string {
  return stripSeparators(raw);
}

export function validateDlNumber(raw: unknown): FormatValidationResult {
  const normalized = normalizeDlNumber(raw);
  if (!DL_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.dl,
      message: 'dlNumber must be a valid Indian driving licence number',
    };
  }
  return { ok: true, normalized };
}

export function normalizeRcNumber(raw: unknown): string {
  return stripSeparators(raw);
}

export function validateRcNumber(raw: unknown): FormatValidationResult {
  const normalized = normalizeRcNumber(raw);
  if (!RC_STANDARD_PATTERN.test(normalized) && !RC_BH_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.rc,
      message: 'rcNumber must be a valid Indian vehicle registration number',
    };
  }
  return { ok: true, normalized };
}

export function normalizeIfscCode(raw: unknown): string {
  return stripSeparators(raw);
}

export function validateIfscCode(raw: unknown): FormatValidationResult {
  const normalized = normalizeIfscCode(raw);
  if (!IFSC_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.ifsc,
      message: 'ifscCode must be a valid 11-character IFSC code',
    };
  }
  return { ok: true, normalized };
}

export function normalizeBankAccountNumber(raw: unknown): string {
  return String(raw ?? '').trim().replace(/[\s-]+/g, '');
}

export function validateBankAccountNumber(raw: unknown): FormatValidationResult {
  const normalized = normalizeBankAccountNumber(raw);
  if (!BANK_ACCOUNT_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.bankAccount,
      message: 'accountNumber must be 6-18 digits for bank payouts',
    };
  }
  return { ok: true, normalized };
}

export function normalizeUpiId(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function validateUpiId(raw: unknown): FormatValidationResult {
  const normalized = normalizeUpiId(raw);
  if (!UPI_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.upi,
      message: 'upiId must be a valid UPI VPA',
    };
  }
  return { ok: true, normalized };
}

export type ParsedKycBankOrUpi =
  | {
      method: 'bank';
      accountNumber: string;
      ifscCode: string;
      accountHolderName: string;
      masked: string;
    }
  | {
      method: 'upi';
      upiId: string;
      accountHolderName: string;
      masked: string;
    };

export interface BankOrUpiValidationResult {
  ok: boolean;
  value?: ParsedKycBankOrUpi;
  code?: KycFormatErrorCode;
  message?: string;
}

export interface BankOrUpiRawInput {
  method?: unknown;
  accountHolderName?: unknown;
  accountNumber?: unknown;
  ifscCode?: unknown;
  upiId?: unknown;
}

/** Validate bank/UPI input (Stage 0) and return normalized values + safe mask. */
export function validateBankOrUpiDetails(input: BankOrUpiRawInput): BankOrUpiValidationResult {
  const method = String(input?.method ?? '').trim().toLowerCase();
  const accountHolderName = String(input?.accountHolderName ?? '').trim();
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    return {
      ok: false,
      code: KYC_FORMAT_ERROR_CODES.bankOrUpi,
      message: 'accountHolderName must be 2-120 characters',
    };
  }
  if (method === 'bank') {
    const account = validateBankAccountNumber(input?.accountNumber);
    if (!account.ok) return { ok: false, code: account.code, message: account.message };
    const ifsc = validateIfscCode(input?.ifscCode);
    if (!ifsc.ok) return { ok: false, code: ifsc.code, message: ifsc.message };
    return {
      ok: true,
      value: {
        method: 'bank',
        accountNumber: account.normalized,
        ifscCode: ifsc.normalized,
        accountHolderName,
        masked: maskLastFour(account.normalized),
      },
    };
  }
  if (method === 'upi') {
    const upi = validateUpiId(input?.upiId);
    if (!upi.ok) return { ok: false, code: upi.code, message: upi.message };
    return {
      ok: true,
      value: {
        method: 'upi',
        upiId: upi.normalized,
        accountHolderName,
        masked: maskLastFour(upi.normalized),
      },
    };
  }
  return {
    ok: false,
    code: KYC_FORMAT_ERROR_CODES.bankOrUpi,
    message: 'method must be bank or upi',
  };
}

// ---------------------------------------------------------------------------
// C1.3 — Masks + peppered SHA-256 (HMAC-SHA256) hashes
// ---------------------------------------------------------------------------

/** Safe display mask showing only the last 4 characters (never length or prefix). */
export function maskLastFour(raw: unknown): string {
  const normalized = String(raw ?? '').replace(/\s+/g, '');
  if (!normalized) return '';
  if (normalized.length <= 4) return '*'.repeat(normalized.length);
  return `******${normalized.slice(-4)}`;
}

export function maskDlNumber(raw: unknown): string {
  return maskLastFour(normalizeDlNumber(raw));
}

export function maskRcNumber(raw: unknown): string {
  return maskLastFour(normalizeRcNumber(raw));
}

export function maskBankAccountNumber(raw: unknown): string {
  return maskLastFour(normalizeBankAccountNumber(raw));
}

export function maskUpiId(raw: unknown): string {
  return maskLastFour(normalizeUpiId(raw));
}

export type KycHashKind = 'dl' | 'rc' | 'bankOrUpi';

/**
 * Deterministic peppered hash (HMAC-SHA256) for duplicate detection and
 * payout-verification caching. The same normalized value + pepper always
 * produces the same hex digest; the raw value cannot be recovered.
 */
export function hashKycIdentifier(
  kind: KycHashKind,
  normalizedValue: string,
  pepper: string,
): string {
  const value = String(normalizedValue ?? '').trim();
  const secret = String(pepper ?? '').trim();
  if (!value) throw new Error('normalizedValue is required for KYC hashing');
  if (!secret) throw new Error('KYC hash pepper is required');
  return createHmac('sha256', secret).update(`${kind}:${value}`).digest('hex');
}

/** Hash normalized bank (IFSC + account) or UPI VPA for `bankOrUpiHash`. */
export function hashBankOrUpi(parsed: ParsedKycBankOrUpi, pepper: string): string {
  if (parsed.method === 'bank') {
    return hashKycIdentifier('bankOrUpi', `bank:${parsed.ifscCode}:${parsed.accountNumber}`, pepper);
  }
  return hashKycIdentifier('bankOrUpi', `upi:${parsed.upiId}`, pepper);
}

export interface VehicleIdentityDigests {
  ok?: boolean;
  dlNormalized?: string;
  rcNormalized?: string;
  dlMasked?: string;
  rcMasked?: string;
  dlHash?: string;
  rcHash?: string;
  code?: KycFormatErrorCode;
  message?: string;
}

/**
 * Validate + normalize DL/RC and produce masks/hashes in one pass. Returns the
 * failing format result without hashing when either value is invalid.
 */
export function buildVehicleIdentityDigests(input: {
  dlNumber: unknown;
  rcNumber: unknown;
  pepper: string;
}): VehicleIdentityDigests {
  const dl = validateDlNumber(input?.dlNumber);
  if (!dl.ok) return { ok: false, code: dl.code, message: dl.message };
  const rc = validateRcNumber(input?.rcNumber);
  if (!rc.ok) return { ok: false, code: rc.code, message: rc.message };
  return {
    ok: true,
    dlNormalized: dl.normalized,
    rcNormalized: rc.normalized,
    dlMasked: maskDlNumber(dl.normalized),
    rcMasked: maskRcNumber(rc.normalized),
    dlHash: hashKycIdentifier('dl', dl.normalized, input?.pepper),
    rcHash: hashKycIdentifier('rc', rc.normalized, input?.pepper),
  };
}

// ---------------------------------------------------------------------------
// C1.4 — Holder-name normalization + cross-match scoring
// ---------------------------------------------------------------------------

export function normalizeHolderName(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = new Array<number>(b.length + 1);
  let current = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[b.length];
}

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 0;
  const ratio = 1 - levenshteinDistance(a, b) / maxLen;
  if ((a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))) {
    return Math.max(ratio, 0.85);
  }
  return Math.max(0, Math.min(1, ratio));
}

/** Order-insensitive token similarity in [0, 1]; handles initials and typos. */
export function computeHolderNameSimilarity(left: unknown, right: unknown): number {
  const a = normalizeHolderName(left);
  const b = normalizeHolderName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  if ([...aTokens].sort().join(' ') === [...bTokens].sort().join(' ')) return 1;
  const used = new Set<number>();
  let total = 0;
  for (const token of aTokens) {
    let best = 0;
    let bestIndex = -1;
    for (let i = 0; i < bTokens.length; i += 1) {
      if (used.has(i)) continue;
      const similarity = tokenSimilarity(token, bTokens[i]);
      if (similarity > best) {
        best = similarity;
        bestIndex = i;
      }
    }
    if (bestIndex >= 0) {
      used.add(bestIndex);
      total += best;
    }
  }
  const denom = Math.max(aTokens.length, bTokens.length) || 1;
  return Math.round((total / denom) * 10000) / 10000;
}

export interface HolderNameMatchResult {
  score: number;
  tolerance: number;
  matched: boolean;
  decision: 'match' | 'needs_review';
}

/** Cross-match DL vs RC holder names; below tolerance marks `needs_review`. */
export function evaluateHolderNameMatch(
  dlHolderName: unknown,
  rcHolderName: unknown,
  options: { tolerance?: number; env?: NodeJS.ProcessEnv } = {},
): HolderNameMatchResult {
  const rawTolerance =
    typeof options.tolerance === 'number' && Number.isFinite(options.tolerance)
      ? options.tolerance
      : resolveKycNameMatchTolerance(options.env);
  const tolerance = Math.min(1, Math.max(0.5, rawTolerance));
  const score = computeHolderNameSimilarity(dlHolderName, rcHolderName);
  const matched = score >= tolerance;
  return {
    score,
    tolerance,
    matched,
    decision: matched ? 'match' : 'needs_review',
  };
}

// ---------------------------------------------------------------------------
// C1.5 — TTL retention helpers
// ---------------------------------------------------------------------------

/** Only `identity_verified` records are exempt from the unverified TTL. */
export function requiresKycRetentionTtl(status: unknown): boolean {
  return String(status ?? '') !== 'identity_verified';
}

/**
 * `expiresAt = now + KYC_UNVERIFIED_TTL_DAYS` for unverified/needs_review/
 * rejected records; cleared (`null`) once `identity_verified`.
 */
export function computeKycExpiresAt(
  status: unknown,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Date | null {
  if (!requiresKycRetentionTtl(status)) return null;
  const base = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  return new Date(base.getTime() + resolveKycUnverifiedTtlDays(env) * 24 * 60 * 60 * 1000);
}

export function isUnverifiedKycExpired(
  record: { status?: unknown; expiresAt?: Date | string | null } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!record || !requiresKycRetentionTtl(record.status)) return false;
  if (!record.expiresAt) return false;
  const expiry =
    record.expiresAt instanceof Date ? record.expiresAt : new Date(String(record.expiresAt));
  return Number.isFinite(expiry.getTime()) && expiry.getTime() <= now.getTime();
}

// ---------------------------------------------------------------------------
// C1.6 — Consent gate, eligibility, duplicate-identity rules
// ---------------------------------------------------------------------------

export interface KycConsentRecordLike {
  consentPurposes?: string[] | null;
  consentWithdrawnAt?: Date | string | null;
}

export interface KycConsentGateInput {
  consentGiven?: unknown;
  consentPurposes?: unknown;
  requiredPurpose: KycConsentPurpose;
  record?: KycConsentRecordLike | null;
}

export interface KycConsentGateResult {
  allowed: boolean;
  code?: 'CONSENT_REQUIRED';
  purposes: KycConsentPurpose[];
}

/**
 * Explicit itemized consent check. `consentGiven` must be literal true; when
 * purposes are supplied they must include the required purpose; after a KYC
 * consent withdrawal the request must explicitly re-supply that purpose.
 */
export function evaluateKycConsent(input: KycConsentGateInput): KycConsentGateResult {
  if (!input) return { allowed: false, code: KYC_ERROR_CODES.consentRequired, purposes: [] };
  const requested: KycConsentPurpose[] = [];
  if (Array.isArray(input.consentPurposes)) {
    for (const item of input.consentPurposes) {
      if (isKycConsentPurpose(item) && !requested.includes(item)) requested.push(item);
    }
  }
  if (input.consentGiven !== true) {
    return { allowed: false, code: KYC_ERROR_CODES.consentRequired, purposes: [] };
  }
  if (requested.length > 0 && !requested.includes(input.requiredPurpose)) {
    return { allowed: false, code: KYC_ERROR_CODES.consentRequired, purposes: [] };
  }
  const recordWithdrawn = Boolean(input.record?.consentWithdrawnAt);
  if (recordWithdrawn && !requested.includes(input.requiredPurpose)) {
    return { allowed: false, code: KYC_ERROR_CODES.consentRequired, purposes: [] };
  }
  return {
    allowed: true,
    purposes: requested.length > 0 ? requested : [input.requiredPurpose],
  };
}

export interface KycEligibilityRecord {
  status?: string | null;
  identityVerified?: boolean | null;
  bankVerified?: boolean | null;
  consentPurposes?: string[] | null;
  consentGivenAt?: Date | string | null;
  consentWithdrawnAt?: Date | string | null;
  expiresAt?: Date | string | null;
}

export interface PayoutEligibilityResult {
  canClaimPayouts: boolean;
  blockers: string[];
}

/**
 * Payout / cash-bonus / Free-Day claim eligibility:
 * - `status !== 'identity_verified'` -> KYC_INCOMPLETE
 * - withdrawn/missing KYC consent -> CONSENT_REQUIRED
 * - `!bankVerified` -> BANK_VERIFICATION_REQUIRED
 */
export function evaluatePayoutEligibility(
  record: KycEligibilityRecord | null | undefined,
  options: { payoutGateEnabled?: boolean } = {},
): PayoutEligibilityResult {
  if (options.payoutGateEnabled === false) return { canClaimPayouts: true, blockers: [] };
  const blockers: string[] = [];
  if (!record || record.status !== 'identity_verified') {
    blockers.push(KYC_ERROR_CODES.incomplete);
  }
  const purposes = Array.isArray(record?.consentPurposes) ? record!.consentPurposes! : [];
  const consentWithdrawn = Boolean(record?.consentWithdrawnAt);
  const verifiedWithoutRequiredConsent =
    record?.bankVerified === true &&
    (record?.status === 'identity_verified' || record?.identityVerified === true) &&
    (!purposes.includes('identity_vehicle_check') || !purposes.includes('payout_bank_check'));
  if (consentWithdrawn || verifiedWithoutRequiredConsent) {
    blockers.push(KYC_ERROR_CODES.consentRequired);
  }
  if (!record?.bankVerified) {
    blockers.push(KYC_ERROR_CODES.bankVerificationRequired);
  }
  return { canClaimPayouts: blockers.length === 0, blockers };
}

export const KYC_DUPLICATE_HASH_FIELDS = ['dlHash', 'rcHash', 'bankOrUpiHash'] as const;

// ---------------------------------------------------------------------------
// C9.1 Legacy approved captain compatibility (grandfather policy)
// ---------------------------------------------------------------------------

export const LEGACY_KYC_PROVIDER_NAME = 'legacy_grandfathered' as const;

export interface LegacyRiderKycLike {
  kycStatus?: unknown;
  documentsVerified?: unknown;
  kycVerifiedAt?: unknown;
}

/**
 * Legacy captains onboarded before staged captain KYC have
 * `Rider.kycStatus === 'approved'` (or documents verified) and no
 * `captain_kyc_records` row. They are grandfathered for identity only; bank
 * verification is still required on first payout claim.
 */
export function isLegacyApprovedKycRider(rider: LegacyRiderKycLike | null | undefined): boolean {
  if (!rider || typeof rider !== 'object') return false;
  const status = String(rider.kycStatus ?? '').trim().toLowerCase();
  return status === 'approved' || rider.documentsVerified === true;
}

export function resolveLegacyKycVerifiedAt(
  rider: LegacyRiderKycLike | null | undefined,
  fallback: Date = new Date(),
): Date {
  const raw = rider?.kycVerifiedAt;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    const parsed = new Date(String(raw));
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return fallback instanceof Date && Number.isFinite(fallback.getTime())
    ? fallback
    : new Date();
}

export function buildLegacyCaptainKycRecord(input: {
  recordId: string;
  companyId: string;
  captainId: string;
  rider: LegacyRiderKycLike | null | undefined;
  now: Date;
  consentVersion: string;
}): Record<string, any> | null {
  if (!input || !isLegacyApprovedKycRider(input.rider)) return null;
  const verifiedAt = resolveLegacyKycVerifiedAt(input.rider, input.now);
  const companyId = String(input.companyId ?? '').trim();
  const captainId = String(input.captainId ?? '').trim();
  const recordId = String(input.recordId ?? '').trim();
  if (!companyId || !captainId || !recordId) return null;
  return {
    recordId,
    companyId,
    captainId,
    status: 'identity_verified',
    identityVerified: true,
    identityVerifiedAt: verifiedAt,
    bankVerified: false,
    bankVerifiedAt: null,
    consentGivenAt: verifiedAt,
    consentVersion: String(input.consentVersion ?? 'kyc-consent-v1').trim() || 'kyc-consent-v1',
    consentPurposes: ['identity_vehicle_check'],
    consentWithdrawnAt: null,
    lastVerifiedAt: verifiedAt,
    expiresAt: null,
    provider: LEGACY_KYC_PROVIDER_NAME,
    version: 0,
  };
}
export type KycDuplicateHashField = (typeof KYC_DUPLICATE_HASH_FIELDS)[number];
export const KYC_DUPLICATE_IDENTITY_REASON = 'duplicate_identity' as const;

/** Recognized KYC gate error codes surfaced by CaptainKycService. */
export const KYC_GATE_ERROR_CODES = [
  KYC_ERROR_CODES.incomplete,
  KYC_ERROR_CODES.bankVerificationRequired,
  KYC_ERROR_CODES.consentRequired,
  KYC_ERROR_CODES.duplicateIdentity,
  KYC_ERROR_CODES.providerUnavailable,
] as const;

/**
 * Extract a known KYC gate error code from a thrown Nest/HTTP exception (or a
 * plain error with `.code`). Returns the fallback when none is recognized.
 */
export function extractKycErrorCode(error: unknown, fallback: string = KYC_ERROR_CODES.incomplete): string {
  const anyError = error as any;
  const response =
    typeof anyError?.getResponse === 'function' ? anyError.getResponse() : anyError?.response;
  const codes: string[] = [];
  if (response && typeof response === 'object') {
    if (response.code) codes.push(String(response.code));
    if (response.reasonCode) codes.push(String(response.reasonCode));
  }
  if (anyError?.code) codes.push(String(anyError.code));
  for (const code of codes) {
    if ((KYC_GATE_ERROR_CODES as readonly string[]).includes(code)) return code;
  }
  return fallback;
}

export interface KycDuplicateRecordLike {
  captainId?: string | null;
  status?: string | null;
  identityVerified?: boolean | null;
  dlHash?: string | null;
  rcHash?: string | null;
  bankOrUpiHash?: string | null;
}

export function isActiveVerifiedKycRecord(record: KycDuplicateRecordLike | null | undefined): boolean {
  if (!record) return false;
  return record.status === 'identity_verified' || record.identityVerified === true;
}

export interface DuplicateMatch {
  field: KycDuplicateHashField;
  captainId: string;
}

export interface DuplicateEvaluationResult {
  duplicate: boolean;
  reasonCode: typeof KYC_DUPLICATE_IDENTITY_REASON | null;
  matches: DuplicateMatch[];
}

/**
 * Pure duplicate check over candidate records: a non-empty hash is a duplicate
 * when an active verified record belonging to another captain owns it.
 */
export function evaluateDuplicateIdentity(input: {
  currentCaptainId?: string | null;
  dlHash?: string | null;
  rcHash?: string | null;
  bankOrUpiHash?: string | null;
  records?: KycDuplicateRecordLike[] | null;
}): DuplicateEvaluationResult {
  const currentCaptainId = String(input?.currentCaptainId ?? '').trim();
  const records = Array.isArray(input?.records) ? input!.records! : [];
  const matches: DuplicateMatch[] = [];
  for (const field of KYC_DUPLICATE_HASH_FIELDS) {
    const hash = String(input?.[field] ?? '').trim();
    if (!hash) continue;
    for (const record of records) {
      if (!isActiveVerifiedKycRecord(record)) continue;
      const owner = String(record?.captainId ?? '').trim();
      if (!owner || owner === currentCaptainId) continue;
      if (String(record?.[field] ?? '').trim() !== hash) continue;
      if (!matches.some((match) => match.field === field && match.captainId === owner)) {
        matches.push({ field, captainId: owner });
      }
    }
  }
  return {
    duplicate: matches.length > 0,
    reasonCode: matches.length > 0 ? KYC_DUPLICATE_IDENTITY_REASON : null,
    matches,
  };
}

/**
 * Mongo filter for the Stage 0 duplicate hash gate: same tenant, another
 * captain, same hash, active verified record only.
 */
export function buildDuplicateIdentityFilter(input: {
  companyId: string;
  captainId: string;
  field: KycDuplicateHashField;
  hash: string;
}): Record<string, any> {
  const companyId = String(input?.companyId ?? '').trim();
  const captainId = String(input?.captainId ?? '').trim();
  const hash = String(input?.hash ?? '').trim();
  if (!companyId || !captainId || !hash) {
    throw new Error('companyId, captainId and hash are required for duplicate lookup');
  }
  const field = input.field;
  if (!(KYC_DUPLICATE_HASH_FIELDS as readonly string[]).includes(field)) {
    throw new Error('field must be dlHash, rcHash or bankOrUpiHash');
  }
  return {
    companyId,
    captainId: { $ne: captainId },
    [field]: hash,
    $or: [{ status: 'identity_verified' }, { identityVerified: true }],
  };
}
