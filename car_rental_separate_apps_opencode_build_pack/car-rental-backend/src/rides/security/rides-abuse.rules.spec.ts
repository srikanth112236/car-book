import {
  RIDES_ABUSE_DEFAULTS,
  buildRideAbuseKey,
  evaluateRideAbuseSignals,
  evaluateRideRateLimit,
  resolveRidesAbusePolicy,
} from './rides-abuse.rules';

describe('rides rate-limit and abuse rules (Phase 8.7)', () => {
  const NOW = new Date('2026-12-21T12:00:00.000Z');

  it('resolves defaults and clamps env bucket/abuse thresholds', () => {
    const defaults = resolveRidesAbusePolicy({});
    expect(defaults.windowSec).toBe(RIDES_ABUSE_DEFAULTS.windowSec);
    expect(defaults.abuseWindowSec).toBe(RIDES_ABUSE_DEFAULTS.abuseWindowSec);
    expect(defaults.limits).toMatchObject({
      serviceability: 60,
      quote: 120,
      trackingRead: 240,
      trackingStream: 60,
      webhook: 600,
      booking: 30,
      paymentOrder: 30,
      otpVerify: 20,
      chat: 60,
      callSession: 20,
      sos: 20,
      finance: 120,
      customerRiderDefault: 240,
      adminDefault: 120,
    });
    expect(defaults).toMatchObject({
      otpMaxFailures: 5,
      otpCooldownSec: 900,
      invalidWebhookMax: 20,
      invalidTrackingMax: 30,
      quoteSpamMax: 60,
      idempotencyConflictMax: 10,
    });

    const clamped = resolveRidesAbusePolicy({
      RIDES_RATE_LIMIT_WINDOW_SEC: '1',
      RIDES_ABUSE_WINDOW_SEC: '999999',
      RIDES_RATE_LIMIT_QUOTE_PER_MIN: '999999',
      RIDES_RATE_LIMIT_SERVICEABILITY_PER_MIN: '0',
      RIDES_RATE_LIMIT_WEBHOOK_PER_MIN: 'not-a-number',
      RIDES_ABUSE_OTP_MAX_FAILURES: '0',
      RIDES_ABUSE_OTP_COOLDOWN_SEC: '10',
      RIDES_ABUSE_WEBHOOK_INVALID_MAX: '99999',
    });
    expect(clamped.windowSec).toBe(10);
    expect(clamped.abuseWindowSec).toBe(86_400);
    expect(clamped.limits.quote).toBe(100_000);
    expect(clamped.limits.serviceability).toBe(1);
    expect(clamped.limits.webhook).toBe(RIDES_ABUSE_DEFAULTS.webhookPerMin);
    expect(clamped.otpMaxFailures).toBe(1);
    expect(clamped.otpCooldownSec).toBe(30);
    expect(clamped.invalidWebhookMax).toBe(10_000);
  });

  it('evaluates sliding-window rate limits with retry-after/reset', () => {
    const allow = evaluateRideRateLimit({
      hits: [NOW.getTime() - 90_000, NOW.getTime() - 10_000],
      now: NOW,
      limit: 3,
      windowSec: 60,
    });
    expect(allow).toMatchObject({ allowed: true, count: 1, limit: 3, remaining: 2, retryAfterSec: 0 });
    expect(allow.resetAt).toBe(new Date(NOW.getTime() + 50_000).toISOString());

    const block = evaluateRideRateLimit({
      hits: [NOW.getTime() - 30_000, NOW.getTime() - 20_000, NOW.getTime() - 5_000],
      now: NOW,
      limit: 3,
      windowSec: 60,
    });
    expect(block.allowed).toBe(false);
    expect(block.count).toBe(3);
    expect(block.remaining).toBe(0);
    expect(block.retryAfterSec).toBe(30);
    expect(block.resetAt).toBe(new Date(NOW.getTime() + 30_000).toISOString());

    const invalidInputs = evaluateRideRateLimit({
      hits: ['bad' as any, NOW.getTime() + 60_000],
      now: NOW,
      limit: 1,
      windowSec: 0,
    });
    expect(invalidInputs.allowed).toBe(true);
    expect(invalidInputs.count).toBe(0);
  });

  it('blocks OTP/webhook/tracking abuse and warns on quote/idempotency spam', () => {
    const policy = resolveRidesAbusePolicy({});
    const otpFailures = Array.from({ length: 5 }, (_value, index) => NOW.getTime() - index * 1000);
    const otp = evaluateRideAbuseSignals({ now: NOW, otpFailures }, policy);
    expect(otp).toMatchObject({ blocked: true, severity: 'block' });
    expect(otp.reasons).toEqual([
      expect.objectContaining({ code: 'OTP_FAILURE_LIMIT', count: 5, limit: 5, action: 'cooldown' }),
    ]);
    expect(otp.reasons[0].retryAfterSec).toBeGreaterThan(0);

    // Old OTP failures outside the 900s cooldown window are ignored.
    const oldOtp = evaluateRideAbuseSignals(
      {
        now: NOW,
        otpFailures: otpFailures.map((ts) => ts - (policy.otpCooldownSec + 1) * 1000),
      },
      policy,
    );
    expect(oldOtp).toEqual({ blocked: false, severity: 'none', reasons: [], evaluatedAt: NOW.toISOString() });

    const webhook = evaluateRideAbuseSignals(
      {
        now: NOW,
        invalidWebhookSignatures: Array.from({ length: 20 }, () => NOW.toISOString()),
      },
      policy,
    );
    expect(webhook.blocked).toBe(true);
    expect(webhook.reasons).toEqual([
      expect.objectContaining({ code: 'WEBHOOK_SIGNATURE_FAILURES', action: 'block' }),
    ]);

    const tracking = evaluateRideAbuseSignals(
      {
        now: NOW,
        invalidTrackingTokens: Array.from({ length: 30 }, (_v, i) => NOW.getTime() - i * 1000),
      },
      policy,
    );
    expect(tracking.blocked).toBe(true);
    expect(tracking.reasons[0]).toMatchObject({ code: 'TRACKING_TOKEN_ENUMERATION', action: 'block' });

    const spam = evaluateRideAbuseSignals(
      {
        now: NOW,
        quoteRequests: Array.from({ length: 60 }, () => NOW.getTime()),
        idempotencyConflicts: Array.from({ length: 10 }, () => NOW.getTime()),
      },
      policy,
    );
    expect(spam.blocked).toBe(false);
    expect(spam.severity).toBe('warn');
    expect(spam.reasons.map((reason) => reason.code)).toEqual([
      'QUOTE_REQUEST_SPAM',
      'IDEMPOTENCY_KEY_CONFLICTS',
    ]);
  });

  it('builds privacy-safe abuse keys without raw identifiers', () => {
    const key = buildRideAbuseKey('quote', ['9876543210', 'token_abc']);
    expect(key).toMatch(/^rides:abuse:quote:[a-f0-9]{32}$/);
    expect(key).not.toContain('9876543210');
    expect(key).not.toContain('token_abc');
    expect(buildRideAbuseKey('quote', ['9876543210', 'token_abc'])).toBe(key);
    expect(buildRideAbuseKey('otp', ['9876543210', 'token_abc'])).not.toBe(key);
    expect(buildRideAbuseKey('   ', ['x'])).toMatch(/^rides:abuse:unknown:[a-f0-9]{32}$/);
  });
});
