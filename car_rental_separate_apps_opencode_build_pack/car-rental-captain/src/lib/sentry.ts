let initialized = false;

const SECRET_KEY_RE = /(authorization|cookie|token|otp|password|secret|refresh|phone|email)/i;

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}...` : value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => scrubValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY_RE.test(key) ? '[redacted]' : scrubValue(entry, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Crash reporting is opt-in: no DSN means Sentry stays disabled and the app
 * runs exactly as before. Tokens, OTPs, phone numbers and emails are scrubbed
 * before any event leaves the device.
 */
export function initSentry(): void {
  if (initialized) return;
  initialized = true;
  const dsn = String(process.env.EXPO_PUBLIC_SENTRY_DSN ?? '').trim();
  if (!dsn) return;
  try {
    // Lazy require keeps Sentry's native module out of Expo Go startup.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Sentry = require('@sentry/react-native') as typeof import('@sentry/react-native');
    Sentry.init({
      dsn,
      enabled: true,
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend(event) {
        if (event.request) delete event.request.headers;
        if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
        if (event.contexts) event.contexts = scrubValue(event.contexts) as typeof event.contexts;
        if (event.breadcrumbs) {
          event.breadcrumbs = event.breadcrumbs.map((crumb) => ({
            ...crumb,
            data: scrubValue(crumb.data) as Record<string, unknown> | undefined,
          }));
        }
        if (event.user) {
          event.user = event.user.id ? { id: event.user.id } : {};
        }
        return event;
      },
    });
  } catch {
    /* crash reporting must never break app startup */
  }
}

export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  const dsn = String(process.env.EXPO_PUBLIC_SENTRY_DSN ?? '').trim();
  if (!dsn) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Sentry = require('@sentry/react-native') as typeof import('@sentry/react-native');
    Sentry.captureException(
      error,
      context ? { extra: scrubValue(context) as Record<string, unknown> } : undefined,
    );
  } catch {
    /* crash reporting must never break recovery UI */
  }
}
