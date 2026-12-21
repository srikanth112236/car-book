import { createHash } from 'crypto';

/**
 * Local Rides rate-limit and abuse-evaluation pure rules (Phase 8.7).
 *
 * The Nest throttler still enforces HTTP request buckets in-process; these
 * helpers define the reviewable policy, privacy-safe bucket keys and pure
 * abuse decision logic for OTP, webhook, tracking-token and idempotency
 * abuse signals. No I/O and no raw identifiers in keys/reports.
 */

export const RIDES_ABUSE_DEFAULTS = {
  windowSec: 60,
  abuseWindowSec: 300,
  serviceabilityPerMin: 60,
  quotePerMin: 120,
  trackingReadPerMin: 240,
  trackingEventsPerMin: 240,
  trackingStreamPerMin: 60,
  webhookPerMin: 600,
  bookingPerMin: 30,
  paymentOrderPerMin: 30,
  otpVerifyPerMin: 20,
  chatPerMin: 60,
  callSessionPerMin: 20,
  sosPerMin: 20,
  financePerMin: 120,
  customerRiderDefaultPerMin: 240,
  adminDefaultPerMin: 120,
  otpMaxFailures: 5,
  otpCooldownSec: 900,
  invalidWebhookMax: 20,
  invalidTrackingMax: 30,
  quoteSpamMax: 60,
  idempotencyConflictMax: 10,
} as const;

export type RideRateLimitBucket =
  | 'serviceability'
  | 'quote'
  | 'trackingRead'
  | 'trackingEvents'
  | 'trackingStream'
  | 'webhook'
  | 'booking'
  | 'paymentOrder'
  | 'otpVerify'
  | 'chat'
  | 'callSession'
  | 'sos'
  | 'finance'
  | 'customerRiderDefault'
  | 'adminDefault';

export interface RidesAbusePolicy {
  windowSec: number;
  abuseWindowSec: number;
  limits: Record<RideRateLimitBucket, number>;
  otpMaxFailures: number;
  otpCooldownSec: number;
  invalidWebhookMax: number;
  invalidTrackingMax: number;
  quoteSpamMax: number;
  idempotencyConflictMax: number;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || clean(raw) === '') return fallback;
  const parsed = Number.parseInt(clean(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function resolveRidesAbusePolicy(env: NodeJS.ProcessEnv = process.env): RidesAbusePolicy {
  return {
    windowSec: envInt(env, 'RIDES_RATE_LIMIT_WINDOW_SEC', RIDES_ABUSE_DEFAULTS.windowSec, 10, 3600),
    abuseWindowSec: envInt(
      env,
      'RIDES_ABUSE_WINDOW_SEC',
      RIDES_ABUSE_DEFAULTS.abuseWindowSec,
      30,
      86_400,
    ),
    limits: {
      serviceability: envInt(
        env,
        'RIDES_RATE_LIMIT_SERVICEABILITY_PER_MIN',
        RIDES_ABUSE_DEFAULTS.serviceabilityPerMin,
        1,
        100_000,
      ),
      quote: envInt(env, 'RIDES_RATE_LIMIT_QUOTE_PER_MIN', RIDES_ABUSE_DEFAULTS.quotePerMin, 1, 100_000),
      trackingRead: envInt(
        env,
        'RIDES_RATE_LIMIT_TRACKING_PER_MIN',
        RIDES_ABUSE_DEFAULTS.trackingReadPerMin,
        1,
        100_000,
      ),
      trackingEvents: envInt(
        env,
        'RIDES_RATE_LIMIT_TRACKING_EVENTS_PER_MIN',
        RIDES_ABUSE_DEFAULTS.trackingEventsPerMin,
        1,
        100_000,
      ),
      trackingStream: envInt(
        env,
        'RIDES_RATE_LIMIT_TRACKING_STREAM_PER_MIN',
        RIDES_ABUSE_DEFAULTS.trackingStreamPerMin,
        1,
        100_000,
      ),
      webhook: envInt(env, 'RIDES_RATE_LIMIT_WEBHOOK_PER_MIN', RIDES_ABUSE_DEFAULTS.webhookPerMin, 1, 100_000),
      booking: envInt(env, 'RIDES_RATE_LIMIT_BOOKING_PER_MIN', RIDES_ABUSE_DEFAULTS.bookingPerMin, 1, 100_000),
      paymentOrder: envInt(
        env,
        'RIDES_RATE_LIMIT_PAYMENT_ORDER_PER_MIN',
        RIDES_ABUSE_DEFAULTS.paymentOrderPerMin,
        1,
        100_000,
      ),
      otpVerify: envInt(
        env,
        'RIDES_RATE_LIMIT_OTP_VERIFY_PER_MIN',
        RIDES_ABUSE_DEFAULTS.otpVerifyPerMin,
        1,
        100_000,
      ),
      chat: envInt(env, 'RIDES_RATE_LIMIT_CHAT_PER_MIN', RIDES_ABUSE_DEFAULTS.chatPerMin, 1, 100_000),
      callSession: envInt(
        env,
        'RIDES_RATE_LIMIT_CALL_SESSION_PER_MIN',
        RIDES_ABUSE_DEFAULTS.callSessionPerMin,
        1,
        100_000,
      ),
      sos: envInt(env, 'RIDES_RATE_LIMIT_SOS_PER_MIN', RIDES_ABUSE_DEFAULTS.sosPerMin, 1, 100_000),
      finance: envInt(env, 'RIDES_RATE_LIMIT_FINANCE_PER_MIN', RIDES_ABUSE_DEFAULTS.financePerMin, 1, 100_000),
      customerRiderDefault: envInt(
        env,
        'RIDES_RATE_LIMIT_CUSTOMER_RIDER_PER_MIN',
        RIDES_ABUSE_DEFAULTS.customerRiderDefaultPerMin,
        1,
        100_000,
      ),
      adminDefault: envInt(
        env,
        'RIDES_RATE_LIMIT_ADMIN_PER_MIN',
        RIDES_ABUSE_DEFAULTS.adminDefaultPerMin,
        1,
        100_000,
      ),
    },
    otpMaxFailures: envInt(env, 'RIDES_ABUSE_OTP_MAX_FAILURES', RIDES_ABUSE_DEFAULTS.otpMaxFailures, 1, 50),
    otpCooldownSec: envInt(
      env,
      'RIDES_ABUSE_OTP_COOLDOWN_SEC',
      RIDES_ABUSE_DEFAULTS.otpCooldownSec,
      30,
      86_400,
    ),
    invalidWebhookMax: envInt(
      env,
      'RIDES_ABUSE_WEBHOOK_INVALID_MAX',
      RIDES_ABUSE_DEFAULTS.invalidWebhookMax,
      1,
      10_000,
    ),
    invalidTrackingMax: envInt(
      env,
      'RIDES_ABUSE_TRACKING_INVALID_MAX',
      RIDES_ABUSE_DEFAULTS.invalidTrackingMax,
      1,
      10_000,
    ),
    quoteSpamMax: envInt(env, 'RIDES_ABUSE_QUOTE_SPAM_MAX', RIDES_ABUSE_DEFAULTS.quoteSpamMax, 1, 10_000),
    idempotencyConflictMax: envInt(
      env,
      'RIDES_ABUSE_IDEMPOTENCY_CONFLICT_MAX',
      RIDES_ABUSE_DEFAULTS.idempotencyConflictMax,
      1,
      10_000,
    ),
  };
}

function toMs(value: unknown): number | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Privacy-safe bucket key: SHA-256 of scope/parts, never raw phone/token/IP. */
export function buildRideAbuseKey(scope: string, parts: unknown[] = []): string {
  const safeScope = clean(scope).toLowerCase().replace(/[^a-z0-9_.:-]/g, '') || 'unknown';
  const material = parts.map((part) => clean(part)).join('|');
  const digest = createHash('sha256').update(`${safeScope}|${material}`).digest('hex');
  return `rides:abuse:${safeScope}:${digest.slice(0, 32)}`;
}

export interface RideRateLimitEvaluation {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  resetAt: string;
}

/** Sliding-window rate limit evaluation over caller-supplied event timestamps. */
export function evaluateRideRateLimit(input: {
  hits: Array<number | string | Date>;
  now: Date | number | string;
  limit: number;
  windowSec: number;
}): RideRateLimitEvaluation {
  const nowMs = toMs(input?.now) ?? Date.now();
  const windowSec = Math.min(86_400, Math.max(1, Math.trunc(Number(input?.windowSec) || 60)));
  const limit = Math.max(1, Math.trunc(Number(input?.limit) || 1));
  const windowStart = nowMs - windowSec * 1000;
  const hits = (Array.isArray(input?.hits) ? input.hits : [])
    .map(toMs)
    .filter((value): value is number => value !== null && value >= windowStart && value <= nowMs)
    .sort((a, b) => a - b);
  const count = hits.length;
  const allowed = count < limit;
  const remaining = Math.max(0, limit - count);
  let retryAfterSec = 0;
  let resetAt = nowMs + windowSec * 1000;
  if (!allowed) {
    const blockingHit = hits[Math.max(0, count - limit)] ?? hits[0] ?? nowMs;
    const releaseMs = blockingHit + windowSec * 1000;
    retryAfterSec = Math.max(1, Math.ceil((releaseMs - nowMs) / 1000));
    resetAt = releaseMs;
  } else if (hits.length) {
    resetAt = hits[0] + windowSec * 1000;
  }
  return {
    allowed,
    count,
    limit,
    remaining,
    retryAfterSec,
    resetAt: new Date(resetAt).toISOString(),
  };
}

export type RideAbuseSignalCode =
  | 'OTP_FAILURE_LIMIT'
  | 'WEBHOOK_SIGNATURE_FAILURES'
  | 'TRACKING_TOKEN_ENUMERATION'
  | 'QUOTE_REQUEST_SPAM'
  | 'IDEMPOTENCY_KEY_CONFLICTS';

export interface RideAbuseReason {
  code: RideAbuseSignalCode;
  count: number;
  limit: number;
  retryAfterSec: number;
  action: 'cooldown' | 'block' | 'throttle';
}

export interface RideAbuseEvaluation {
  blocked: boolean;
  severity: 'none' | 'warn' | 'block';
  reasons: RideAbuseReason[];
  evaluatedAt: string;
}

/**
 * Evaluate abuse signals over the configured window. OTP failures use the
 * longer OTP cooldown window; the remaining signals use `abuseWindowSec`.
 */
export function evaluateRideAbuseSignals(
  input: {
    now?: Date | number | string;
    otpFailures?: Array<number | string | Date>;
    invalidWebhookSignatures?: Array<number | string | Date>;
    invalidTrackingTokens?: Array<number | string | Date>;
    quoteRequests?: Array<number | string | Date>;
    idempotencyConflicts?: Array<number | string | Date>;
  },
  policy: RidesAbusePolicy = resolveRidesAbusePolicy({}),
): RideAbuseEvaluation {
  const nowMs = toMs(input?.now) ?? Date.now();
  const reasons: RideAbuseReason[] = [];
  const evaluate = (
    values: Array<number | string | Date> | undefined,
    limit: number,
    windowSec: number,
    code: RideAbuseSignalCode,
    action: RideAbuseReason['action'],
  ) => {
    const windowStart = nowMs - windowSec * 1000;
    const timestamps = (Array.isArray(values) ? values : [])
      .map(toMs)
      .filter((value): value is number => value !== null && value >= windowStart && value <= nowMs)
      .sort((a, b) => a - b);
    if (timestamps.length < limit) return;
    const blockingHit = timestamps[Math.max(0, timestamps.length - limit)] ?? nowMs;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((blockingHit + windowSec * 1000 - nowMs) / 1000),
    );
    reasons.push({ code, count: timestamps.length, limit, retryAfterSec, action });
  };

  evaluate(
    input?.otpFailures,
    policy.otpMaxFailures,
    policy.otpCooldownSec,
    'OTP_FAILURE_LIMIT',
    'cooldown',
  );
  evaluate(
    input?.invalidWebhookSignatures,
    policy.invalidWebhookMax,
    policy.abuseWindowSec,
    'WEBHOOK_SIGNATURE_FAILURES',
    'block',
  );
  evaluate(
    input?.invalidTrackingTokens,
    policy.invalidTrackingMax,
    policy.abuseWindowSec,
    'TRACKING_TOKEN_ENUMERATION',
    'block',
  );
  evaluate(
    input?.quoteRequests,
    policy.quoteSpamMax,
    policy.abuseWindowSec,
    'QUOTE_REQUEST_SPAM',
    'throttle',
  );
  evaluate(
    input?.idempotencyConflicts,
    policy.idempotencyConflictMax,
    policy.abuseWindowSec,
    'IDEMPOTENCY_KEY_CONFLICTS',
    'throttle',
  );

  const blocked = reasons.some((reason) => reason.action === 'block' || reason.action === 'cooldown');
  const severity: RideAbuseEvaluation['severity'] = blocked
    ? 'block'
    : reasons.length
      ? 'warn'
      : 'none';
  return {
    blocked,
    severity,
    reasons,
    evaluatedAt: new Date(nowMs).toISOString(),
  };
}
