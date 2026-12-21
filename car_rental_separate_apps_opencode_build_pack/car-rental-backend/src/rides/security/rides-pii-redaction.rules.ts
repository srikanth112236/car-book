/**
 * Local Rides PII classification, redaction and DPDP review helpers
 * (Phase 8.7). Pure functions only; no I/O, no persistence.
 *
 * The same rules power log/audit redaction, secret/PII source scans and the
 * DPIA data-category inventory. Exact coordinates, phone/email, KYC/payout
 * identifiers, auth tokens and secrets are treated as sensitive and are never
 * returned raw by scan/redaction helpers.
 */

export type RidePiiCategory =
  | 'email'
  | 'upi'
  | 'pan'
  | 'aadhaar'
  | 'card'
  | 'ifsc'
  | 'bank_account'
  | 'phone'
  | 'auth_token';

export interface RidePiiPattern {
  category: RidePiiCategory;
  regex: RegExp;
}

export const RIDE_PII_PATTERNS: readonly RidePiiPattern[] = [
  {
    category: 'email',
    regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gi,
  },
  {
    category: 'upi',
    regex: /\b[A-Za-z0-9._-]{2,}@(?![A-Za-z0-9.-]*\.[A-Za-z]{2,}\b)[A-Za-z]{2,}\b/g,
  },
  {
    category: 'pan',
    regex: /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/g,
  },
  {
    category: 'aadhaar',
    regex: /(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g,
  },
  {
    category: 'card',
    regex: /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g,
  },
  {
    category: 'ifsc',
    regex: /\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b/g,
  },
  {
    category: 'bank_account',
    regex: /\b(?:account(?:\s*(?:no|number))?|a\/c)\s*[:#-]?\s*\d{9,18}\b/gi,
  },
  {
    category: 'phone',
    regex: /(?<!\d)(?:\+91[-\s]?)?[6-9]\d{9}(?!\d)/g,
  },
  {
    category: 'auth_token',
    regex:
      /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
];

export interface RidePiiFinding {
  category: RidePiiCategory;
  count: number;
  maskedSamples: string[];
}

export interface RidePiiScanResult {
  total: number;
  findings: RidePiiFinding[];
}

const SENSITIVE_KEY_RE =
  /(phone|mobile|email|contact|aadhaar|pan(?:number|_number)?|bank|account(?:number|no)?|ifsc|upi|vpa|card|token|secret|password|authorization|signature|otp|hash|deviceid|device_id|rrn|authcode|auth_code|kyc)/i;
const LOCATION_KEY_RE =
  /(lat|lng|latitude|longitude|coordinates?|geo|location|pickup|drop|address|addresslabel)/i;
const DEFAULT_REDACTION = '[REDACTED]';

function freshGlobalRegex(pattern: RegExp): RegExp {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return new RegExp(pattern.source, flags);
}

/** Replace PII values in a free-text string without returning them raw. */
export function redactRidePiiText(text: unknown, replacement = DEFAULT_REDACTION): string {
  let out = String(text ?? '');
  for (const pattern of RIDE_PII_PATTERNS) {
    out = out.replace(
      freshGlobalRegex(pattern.regex),
      replacement === DEFAULT_REDACTION ? `[REDACTED:${pattern.category}]` : replacement,
    );
  }
  return out;
}

/** Scan free text for PII; findings contain only categories/counts/masked markers. */
export function scanRidePiiText(text: unknown, maxSamplesPerCategory = 3): RidePiiScanResult {
  const source = String(text ?? '');
  const findings: RidePiiFinding[] = [];
  let total = 0;
  for (const pattern of RIDE_PII_PATTERNS) {
    const regex = freshGlobalRegex(pattern.regex);
    let count = 0;
    while (regex.exec(source) !== null) {
      count += 1;
      if (count > 10_000) break;
    }
    if (!count) continue;
    total += count;
    const samples = Array.from(
      { length: Math.min(count, Math.max(0, maxSamplesPerCategory)) },
      () => `[REDACTED:${pattern.category}]`,
    );
    findings.push({ category: pattern.category, count, maskedSamples: samples });
  }
  return { total, findings };
}

export interface RidePiiRedactionOptions {
  /** Mask exact coordinates/address/pickup/drop fields (default true). */
  maskLocation?: boolean;
  /** Maximum object depth before values collapse to [REDACTED]. */
  maxDepth?: number;
  /** Maximum array entries retained. */
  maxArrayItems?: number;
}

function redactRidePiiValue(
  value: unknown,
  options: Required<Pick<RidePiiRedactionOptions, 'maxDepth' | 'maxArrayItems'>> &
    Pick<RidePiiRedactionOptions, 'maskLocation'>,
  depth: number,
): unknown {
  if (value === null || value === undefined) return value;
  if (depth > options.maxDepth) return DEFAULT_REDACTION;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return redactRidePiiText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, options.maxArrayItems)
      .map((entry) => redactRidePiiValue(entry, options, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = DEFAULT_REDACTION;
        continue;
      }
      if (options.maskLocation && LOCATION_KEY_RE.test(key)) {
        out[key] = '[REDACTED:LOCATION]';
        continue;
      }
      out[key] = redactRidePiiValue(raw, options, depth + 1);
    }
    return out;
  }
  return DEFAULT_REDACTION;
}

/**
 * Deep-redact PII/secrets/location fields from a log/audit-like payload.
 * Never mutates the input; safe for unknown circular-free JSON structures.
 */
export function redactRidePii(input: unknown, options: RidePiiRedactionOptions = {}): unknown {
  const resolved = {
    maskLocation: options.maskLocation !== false,
    maxDepth: Math.min(12, Math.max(1, Math.trunc(Number(options.maxDepth) || 8))),
    maxArrayItems: Math.min(500, Math.max(1, Math.trunc(Number(options.maxArrayItems) || 100))),
  };
  return redactRidePiiValue(input, resolved, 0);
}

/** Round exact coordinates for coarse operational analytics (default ~1.1 km). */
export function roundRideCoordinates(
  lat: unknown,
  lng: unknown,
  decimals = 2,
): { lat: number; lng: number; precision: 'coarse_rounded' } | null {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) return null;
  if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) return null;
  const places = Math.min(6, Math.max(0, Math.trunc(Number(decimals))));
  const factor = 10 ** places;
  return {
    lat: Math.round(latNum * factor) / factor,
    lng: Math.round(lngNum * factor) / factor,
    precision: 'coarse_rounded',
  };
}

export interface RidePiiDataCategory {
  id: string;
  fields: string[];
  purpose: string;
  sensitivity: 'personal' | 'sensitive_location' | 'financial' | 'sensitive_identity' | 'operational';
  retentionConfig?: string;
  encryptedAtRest?: boolean;
  notes?: string;
}

/**
 * DPDP data inventory for local passenger rides (Phase 8.7). Used by the DPIA
 * gate to require review of every category before launch; never a substitute
 * for legal/DPDP sign-off.
 */
export const RIDE_PII_DATA_CATEGORIES: readonly RidePiiDataCategory[] = [
  {
    id: 'identity',
    fields: ['customerId', 'customerUserId', 'riderId', 'vehicleId', 'rideId', 'displayName'],
    purpose: 'ride_booking_and_account_mapping',
    sensitivity: 'personal',
  },
  {
    id: 'contact',
    fields: ['phone', 'email', 'maskedNumber'],
    purpose: 'ride_communication_and_support',
    sensitivity: 'personal',
    notes: 'Raw phone/email are masked in public tracking, chat/call DTOs, audits and logs.',
  },
  {
    id: 'location',
    fields: ['pickup', 'drop', 'lat', 'lng', 'h3r9', 'arrival', 'tracking', 'locationSnapshot'],
    purpose: 'pickup_drop_navigation_safety_disputes',
    sensitivity: 'sensitive_location',
    retentionConfig: 'RIDES_LOCATION_RETENTION_DAYS',
    notes: 'Redis presence hot path + sampled persistence; TTL/retention required; exact coordinates never public.',
  },
  {
    id: 'payment',
    fields: ['ride_payment_intents', 'ride_financials', 'settlement_transfers', 'refund'],
    purpose: 'payment_settlement_reconciliation',
    sensitivity: 'financial',
    retentionConfig: 'RIDES_AUDIT_RETENTION_DAYS',
    notes: 'Card/bank payload fields are redacted before webhook persistence.',
  },
  {
    id: 'kyc_payout',
    fields: ['bankAccountNumber', 'ifscCode', 'upiId', 'accountHolderName', 'kycStatus', 'linkedAccounts'],
    purpose: 'rider_onboarding_and_payouts',
    sensitivity: 'sensitive_identity',
    encryptedAtRest: true,
    notes: 'AES-256-GCM field encryption; only masked destination/holder returned or audited.',
  },
  {
    id: 'communication',
    fields: ['chatMessages', 'callSessions', 'ratingComment'],
    purpose: 'ride_coordination_safety_and_feedback',
    sensitivity: 'personal',
    notes: 'Masked phone relay only; chat/call timestamps and text sanitized; internal sender ids dropped.',
  },
  {
    id: 'safety',
    fields: ['safety_sos_events', 'sos', 'locationSnapshot'],
    purpose: 'emergency_response_and_incident_review',
    sensitivity: 'sensitive_location',
    retentionConfig: 'RIDES_LOCATION_RETENTION_DAYS',
    notes: 'SOS location snapshots labelled stale/mock/unavailable; admin-only queue.',
  },
  {
    id: 'device',
    fields: ['deviceId', 'pushToken', 'clientVersion'],
    purpose: 'realtime_notifications_and_security',
    sensitivity: 'personal',
  },
  {
    id: 'audit',
    fields: ['auditlogs', 'timeline', 'events'],
    purpose: 'security_audit_dispute_and_reconciliation',
    sensitivity: 'operational',
    retentionConfig: 'RIDES_AUDIT_RETENTION_DAYS',
    notes: 'Hash-chained audit; PII/secrets redacted from summaries/audit metadata.',
  },
] as const;

export const RIDE_PII_DATA_CATEGORY_IDS = RIDE_PII_DATA_CATEGORIES.map((entry) => entry.id);

export function classifyRidePiiField(fieldName: string): string {
  const key = String(fieldName ?? '').trim();
  if (!key) return 'unknown';
  const lower = key.toLowerCase();
  if (/(bank|account|ifsc|upi|kyc|pan|aadhaar)/i.test(lower)) return 'kyc_payout';
  if (/(lat|lng|pickup|drop|location|h3|geo|address)/i.test(lower)) return 'location';
  if (/(phone|mobile|email|contact)/i.test(lower)) return 'contact';
  if (/(payment|amount|refund|settlement|ledger|fare)/i.test(lower)) return 'payment';
  if (/(chat|call|rating|comment)/i.test(lower)) return 'communication';
  if (/(sos|safety|smooth)/i.test(lower)) return 'safety';
  if (/(device|push)/i.test(lower)) return 'device';
  if (RIDE_PII_DATA_CATEGORY_IDS.includes(lower)) return lower;
  if (/(phone|mobile|email|contact)/i.test(lower)) return 'contact';
  if (/(payment|amount|refund|settlement|ledger|fare)/i.test(lower)) return 'payment';
  if (/(chat|call|rating|comment)/i.test(lower)) return 'communication';
  if (/(sos|safety|smooth)/i.test(lower)) return 'safety';
  if (/(device|push)/i.test(lower)) return 'device';
  if (/(token|secret|password|authorization|signature|otp|hash|auth)/i.test(lower)) return 'auth';
  if (/(audit|timeline|event)/i.test(lower)) return 'audit';
  return 'identity';
}
