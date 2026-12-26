/**
 * Captain KYC/DPDP audit + log redaction helpers (pure).
 *
 * Raw DL/RC/bank/UPI values, holder names, provider session codes and ID
 * images must never reach logs or audit rows. `sanitizeKycAuditEntry` uses an
 * explicit key allowlist (fail-closed: unknown keys are dropped) and scrubs
 * any free-text values that look like sensitive identifiers.
 */

const SAFE_AUDIT_PAYLOAD_KEYS = new Set<string>([
  'companyId',
  'branchId',
  'actorId',
  'captainId',
  'riderId',
  'subjectType',
  'subjectId',
  'requestId',
  'status',
  'previousStatus',
  'newStatus',
  'reasonCode',
  'reasonCodes',
  'provider',
  'providerRefId',
  'identityVerified',
  'bankVerified',
  'nameMatchScore',
  'consentVersion',
  'consentPurposes',
  'consentGivenAt',
  'consentWithdrawnAt',
  'lastVerifiedAt',
  'expiresAt',
  'canClaimPayouts',
  'dlMasked',
  'rcMasked',
  'bankOrUpiMasked',
  'purposes',
  'withdrawnPurposes',
  'activeRestrictions',
  'erasedCategories',
  'retainedCategories',
  'batchSize',
  'purged',
  'batches',
  'remaining',
  'cached',
]);

const FORBIDDEN_KYC_KEYS = new Set<string>([
  'dlnumber',
  'rcnumber',
  'accountnumber',
  'bankaccountnumber',
  'upiid',
  'ifsccode',
  'holder',
  'holdername',
  'dlholdername',
  'rcholdername',
  'accountholdername',
  'rawdl',
  'rawrc',
  'rawbank',
  'rawupi',
  'rawbody',
  'documentimage',
  'photo',
  'image',
  'sessioncode',
  'sessionid',
  'authorization',
  'token',
  'secret',
  'pepper',
  'password',
]);

const UPI_PATTERN = /[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}/g;
const IFSC_PATTERN = /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi;
const DL_RC_PATTERN = /\b[A-Z]{2}[-\s]?\d{2}[-\s]?(?:[A-Z]{1,3}[-\s]?)?\d{4}[A-Z0-9]*\b/gi;
const LONG_NUMBER_PATTERN = /\b\d{6,}\b/g;

/** Scrub identifier-shaped text before it can reach a log line or audit field. */
export function redactKycText(value: unknown): string {
  const text = String(value ?? '');
  if (!text) return '';
  return text
    .replace(UPI_PATTERN, '[REDACTED_UPI]')
    .replace(IFSC_PATTERN, '[REDACTED_IFSC]')
    .replace(DL_RC_PATTERN, '[REDACTED_DOC]')
    .replace(LONG_NUMBER_PATTERN, '[REDACTED_NUMBER]');
}

/**
 * Reduce an arbitrary payload to allowlisted, non-identifying audit metadata.
 * Unknown keys are dropped (fail-closed); nested plain objects recurse with the
 * same allowlist so raw fields hidden inside provider payloads never survive.
 */
export function sanitizeKycAuditPayload(value: unknown, depth = 0): any {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return redactKycText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (depth > 4) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeKycAuditPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!SAFE_AUDIT_PAYLOAD_KEYS.has(key)) continue;
      out[key] = sanitizeKycAuditPayload(item, depth + 1);
    }
    return out;
  }
  return null;
}

export interface CaptainKycAuditEntry {
  companyId: string;
  branchId?: string;
  actorId?: string;
  action: string;
  entity?: string;
  entityId?: string;
  before?: any;
  after?: any;
}

/** Build the only audit entry shape CaptainKyc modules are allowed to write. */
export function sanitizeKycAuditEntry(entry: CaptainKycAuditEntry): CaptainKycAuditEntry | null {
  if (!entry || typeof entry !== 'object') return null;
  const companyId = String(entry.companyId ?? '').trim();
  const action = String(entry.action ?? '').trim();
  if (!companyId || !action) return null;
  return {
    companyId,
    action,
    ...(entry.branchId ? { branchId: String(entry.branchId).trim().slice(0, 120) } : {}),
    ...(entry.actorId ? { actorId: redactKycText(entry.actorId).slice(0, 160) } : {}),
    ...(entry.entity ? { entity: String(entry.entity).trim().slice(0, 120) } : {}),
    ...(entry.entityId ? { entityId: redactKycText(entry.entityId).slice(0, 160) } : {}),
    ...(entry.before !== undefined ? { before: sanitizeKycAuditPayload(entry.before) } : {}),
    ...(entry.after !== undefined ? { after: sanitizeKycAuditPayload(entry.after) } : {}),
  };
}

/** Recursive guard used by tests/validators to detect raw KYC keys on any object. */
export function containsSensitiveKycKey(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => containsSensitiveKycKey(item));
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KYC_KEYS.has(key.toLowerCase())) return true;
    if (containsSensitiveKycKey(item)) return true;
  }
  return false;
}

/** Short, PII-free error reason for logs/responses. */
export function safeKycErrorReason(error: any, maxLength = 200): string {
  const response = typeof error?.getResponse === 'function' ? error.getResponse() : error?.response;
  const candidate =
    (response && typeof response === 'object' && (response.reasonCode || response.code || response.reason)) ||
    error?.reasonCode ||
    error?.code ||
    error?.message ||
    'KYC_ERROR';
  const text = redactKycText(candidate).replace(/\s+/g, ' ').trim();
  return (text || 'KYC_ERROR').slice(0, Math.max(1, maxLength));
}
