/**
 * Local Rides secret/placeholder/source-scan rules (Phase 8.7). Pure helpers;
 * the CLI walks files and calls these scanners. Findings never contain raw
 * secret values.
 */

export interface RideSecretFinding {
  kind: string;
  line: number;
  column: number;
  maskedValue: '[REDACTED]';
}

const DEV_FALLBACK_MARKERS = [
  'change-me',
  'change_me',
  'changeme',
  'placeholder',
  'replace-me',
  'replace_me',
  'replace-with',
  'your-secret',
  'your_secret',
  'your-key',
  'your_key',
  'todo',
  'tbd',
  'example',
  'dummy',
  'fake',
  'dev-rides-',
  'rides-dev-',
  'wheelhouse-dev-',
  'dev-field-encryption-key',
  'dev-secret',
  'dev-delivery-webhook-secret',
];

/**
 * True for blank values, obvious placeholders and known non-production dev
 * fixtures. Production launch gates must reject these as real secrets.
 */
export function isPlaceholderOrDevFallbackSecret(value: unknown): boolean {
  const text = String(value ?? '').trim();
  if (!text) return true;
  const lower = text.toLowerCase();
  if (lower.length < 8) return true;
  if (DEV_FALLBACK_MARKERS.some((marker) => lower.includes(marker))) return true;
  if (/(^|[^a-z])(test|dev|local|mock)([^a-z]|$)/.test(lower)) return true;
  return false;
}

interface SecretPattern {
  kind: string;
  regex: RegExp;
  captureValues?: boolean;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    kind: 'private_key_block',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
  {
    kind: 'razorpay_live_key',
    regex: /\brzp_live_[A-Za-z0-9]{10,}\b/g,
  },
  {
    kind: 'razorpay_test_key',
    regex: /\brzp_test_[A-Za-z0-9]{10,}\b/g,
  },
  {
    kind: 'stripe_live_key',
    regex: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g,
  },
  {
    kind: 'aws_access_key',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    kind: 'database_uri_credentials',
    regex:
      /\b(?:mongodb(?:\+srv)?|redis|rediss|postgres(?:ql)?|mysql):\/\/[^:\s/@]+:[^@\s/]+@/gi,
  },
  {
    kind: 'jwt_token',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    kind: 'bearer_token',
    regex: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
  },
  {
    kind: 'hardcoded_secret_assignment',
    regex:
      /\b[A-Z0-9_]*(?:SECRET|PASSWORD|API_KEY|TOKEN)[A-Z0-9_]*\s*[:=]\s*['"]([^'"\s]{8,})['"]/g,
    captureValues: true,
  },
];

function lineAndColumn(source: string, index: number): { line: number; column: number } {
  const prefix = source.slice(0, Math.max(0, index));
  const lines = prefix.split(/\r?\n/);
  return {
    line: lines.length,
    column: (lines[lines.length - 1]?.length ?? 0) + 1,
  };
}

/** Scan text for secret-like material; reports only kind/line/column. */
export function scanRideTextForSecrets(text: unknown): RideSecretFinding[] {
  const source = String(text ?? '');
  const findings: RideSecretFinding[] = [];
  for (const pattern of SECRET_PATTERNS) {
    const regex = new RegExp(
      pattern.regex.source,
      pattern.regex.flags.includes('g') ? pattern.regex.flags : `${pattern.regex.flags}g`,
    );
    let match: RegExpExecArray | null;
    while ((match = regex.exec(source)) !== null) {
      if (pattern.kind === 'hardcoded_secret_assignment') {
        const captured = match[1] ?? '';
        if (isPlaceholderOrDevFallbackSecret(captured)) continue;
      }
      const pos = lineAndColumn(source, match.index);
      findings.push({
        kind: pattern.kind,
        line: pos.line,
        column: pos.column,
        maskedValue: '[REDACTED]',
      });
      if (findings.length >= 500) return findings;
    }
  }
  return findings;
}

export interface RideUnsafeLogFinding {
  line: number;
  reason: 'pii_or_secret_in_log_statement';
  term: string;
}

const LOG_CALL_RE = /\bconsole\.(?:log|error|warn|debug|info)\s*\(/i;
const LOG_SENSITIVE_TERM_RE =
  /\b(phone|mobile|email|aadhaar|pan|accountNumber|bankAccount|ifsc|upiId|token|secret|password|authorization|signature|otp|payload|pickup|drop|location)\b/i;

/**
 * Static heuristic: flag console logging statements that reference sensitive
 * identifiers. The CLI reports line numbers only, never the log body.
 */
export function scanRideTextForUnsafeLogging(text: unknown): RideUnsafeLogFinding[] {
  const lines = String(text ?? '').split(/\r?\n/);
  const findings: RideUnsafeLogFinding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!LOG_CALL_RE.test(line)) continue;
    const term = line.match(LOG_SENSITIVE_TERM_RE)?.[1];
    if (!term) continue;
    findings.push({
      line: index + 1,
      reason: 'pii_or_secret_in_log_statement',
      term: term.toLowerCase(),
    });
  }
  return findings;
}

/** Redact env-like values from a URI for report display. */
export function redactRideUri(uri: unknown): string {
  return String(uri ?? '').replace(/\/\/[^@/]+@/, '//***@');
}
