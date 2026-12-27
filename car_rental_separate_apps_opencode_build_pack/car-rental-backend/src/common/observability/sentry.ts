import { Logger } from '@nestjs/common';

const logger = new Logger('SentryObservability');

const SENSITIVE_KEY_RE =
  /authorization|cookie|token|secret|password|otp|pin|signature|api[-_]?key|email|phone|mobile/i;

type SentryLike = {
  init: (options: Record<string, any>) => void;
  captureException: (err: unknown, context?: Record<string, any>) => void;
};

let sentryClient: SentryLike | null = null;
let initialized = false;

function scrubObject(input: unknown, depth = 0): unknown {
  if (depth > 3 || input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input
      .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]');
  }
  if (Array.isArray(input)) return input.slice(0, 20).map((v) => scrubObject(v, depth + 1));
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : scrubObject(v, depth + 1);
    }
    return out;
  }
  return input;
}

/**
 * Lazy, zero-crash Sentry / GlitchTip initializer for the backend.
 * Safe no-op when `SENTRY_DSN` is unset or `@sentry/node` is not installed.
 */
export function initBackendSentry(): boolean {
  if (initialized) return sentryClient !== null;
  initialized = true;

  const dsn = String(process.env.SENTRY_DSN || '').trim();
  if (!dsn) return false;

  let mod: SentryLike | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    mod = require('@sentry/node') as SentryLike;
  } catch {
    logger.warn('SENTRY_DSN is set but @sentry/node is not installed; skipping crash reporting.');
    return false;
  }

  if (!mod || typeof mod.init !== 'function') return false;

  try {
    mod.init({
      dsn,
      environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
      release: process.env.SENTRY_RELEASE || undefined,
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend(event: any) {
        if (event?.request?.headers) {
          event.request.headers = scrubObject(event.request.headers);
        }
        if (event?.request?.data) {
          event.request.data = scrubObject(event.request.data);
        }
        if (event?.user) {
          event.user = event.user.id ? { id: String(event.user.id) } : undefined;
        }
        return event;
      },
    });
    sentryClient = mod;
    logger.log('Backend Sentry/GlitchTip reporting initialized.');
    return true;
  } catch (err: any) {
    logger.warn(`Failed to initialize Sentry/GlitchTip: ${err?.message || err}`);
    return false;
  }
}

export function captureBackendException(
  exception: unknown,
  context?: {
    status?: number;
    method?: string;
    path?: string;
    correlationId?: string;
  },
): void {
  if (!sentryClient) return;
  try {
    sentryClient.captureException(exception, {
      tags: {
        ...(context?.status !== undefined ? { http_status: String(context.status) } : {}),
        ...(context?.method ? { http_method: context.method } : {}),
      },
      extra: {
        ...(context?.path ? { path: context.path } : {}),
        ...(context?.correlationId ? { correlationId: context.correlationId } : {}),
      },
    });
  } catch {
    // Never let telemetry throw inside exception handling.
  }
}
