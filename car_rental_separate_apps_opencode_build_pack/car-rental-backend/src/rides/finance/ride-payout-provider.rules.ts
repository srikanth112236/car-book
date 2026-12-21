/**
 * Local Rides payout / linked-account provider rules (Phase 5.1).
 *
 * Selection mirrors the gateway/UPI QR rules:
 *  - `dev` (non-production only): deterministic no-op, never live-ready,
 *    KYC stays pending and no bank/UPI data leaves the process;
 *  - `http`: live provider via RIDES_PAYOUT_BASE_URL (HTTPS required except
 *    non-prod localhost) + RIDES_PAYOUT_API_KEY + RIDES_PAYOUT_TIMEOUT_MS.
 *
 * Production with no provider, `dev`, placeholder credentials or insecure URLs
 * fails closed with `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` and zero state change.
 */

export const RIDES_PAYOUT_PROVIDERS = ['dev', 'http'] as const;
export type RidePayoutProviderKey = (typeof RIDES_PAYOUT_PROVIDERS)[number];

export const RIDE_PAYOUT_DEV_DISCLOSURE =
  'Dev payout adapter: linked account/KYC were not submitted to a live provider; payouts remain disabled.';
export const RIDE_PAYOUT_LIVE_DISCLOSURE =
  'Linked account submitted to the configured payout provider; payouts require verified KYC and provider activation.';
export const RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE =
  'Dev payout adapter: settlement transfer recorded as a non-live simulation; no money moved and the dev adapter never reports paid status.';
export const RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE =
  'Settlement transfer submitted to the configured live payout/Route provider; final status requires provider response/webhook confirmation.';
export const RIDE_PAYOUT_DEFAULT_TIMEOUT_MS = 15000;
export const RIDE_PAYOUT_MIN_TIMEOUT_MS = 1000;
export const RIDE_PAYOUT_MAX_TIMEOUT_MS = 60000;

export const RIDE_PAYOUT_REQUIRED_ENV = ['RIDES_PAYOUT_BASE_URL', 'RIDES_PAYOUT_API_KEY'] as const;

export interface RidePayoutHttpConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface RidePayoutProviderSelection {
  ok: boolean;
  selected: string;
  provider?: RidePayoutProviderKey;
  providerName?: string;
  live?: boolean;
  devMode?: boolean;
  reasonCode?: string;
  missingEnv?: string[];
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('dev-secret')
  );
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

export function resolveRidePayoutTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env?.RIDES_PAYOUT_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return RIDE_PAYOUT_DEFAULT_TIMEOUT_MS;
  return Math.min(RIDE_PAYOUT_MAX_TIMEOUT_MS, Math.max(RIDE_PAYOUT_MIN_TIMEOUT_MS, Math.trunc(raw)));
}

export function validateRidePayoutHttpConfig(
  env: NodeJS.ProcessEnv = process.env,
): RidePayoutHttpConfigValidation {
  const baseUrl = clean(env?.RIDES_PAYOUT_BASE_URL);
  const apiKey = clean(env?.RIDES_PAYOUT_API_KEY);
  const values: Record<string, string> = {
    RIDES_PAYOUT_BASE_URL: baseUrl,
    RIDES_PAYOUT_API_KEY: apiKey,
  };
  const missingEnv = RIDE_PAYOUT_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) {
    return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (isPlaceholder(apiKey)) {
    return { ok: false, missingEnv: [], reason: 'PAYOUT_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(baseUrl);
  if (!parsed) {
    return { ok: false, missingEnv: [], reason: 'PAYOUT_INVALID_BASE_URL' };
  }
  const localHttpAllowed = !isProduction(env) && parsed.protocol === 'http:' && isLocalHostname(parsed.hostname);
  if (parsed.protocol !== 'https:' && !localHttpAllowed) {
    return { ok: false, missingEnv: [], reason: 'PAYOUT_INSECURE_BASE_URL' };
  }
  return {
    ok: true,
    missingEnv: [],
    baseUrl: baseUrl.replace(/\/+$/, ''),
    timeoutMs: resolveRidePayoutTimeoutMs(env),
  };
}

export function resolveRidePayoutProviderSelection(
  env: NodeJS.ProcessEnv = process.env,
): RidePayoutProviderSelection {
  const isProd = isProduction(env);
  const rawValue = clean(env?.RIDES_PAYOUT_PROVIDER).toLowerCase();
  const raw = rawValue === 'noop' ? 'dev' : rawValue === 'provider' || rawValue === 'live' ? 'http' : rawValue;
  const selected = raw || (isProd ? '' : 'dev');
  if (!selected) {
    return {
      ok: false,
      selected: '',
      reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      missingEnv: ['RIDES_PAYOUT_PROVIDER'],
    };
  }
  if (!(RIDES_PAYOUT_PROVIDERS as readonly string[]).includes(selected)) {
    return { ok: false, selected, reasonCode: 'UNSUPPORTED_PROVIDER' };
  }
  if (selected === 'dev') {
    if (isProd) {
      return {
        ok: false,
        selected,
        reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        missingEnv: ['RIDES_PAYOUT_PROVIDER'],
      };
    }
    return {
      ok: true,
      selected,
      provider: 'dev',
      providerName: 'dev-payout',
      live: false,
      devMode: true,
    };
  }
  const validation = validateRidePayoutHttpConfig(env);
  if (!validation.ok) {
    return {
      ok: false,
      selected,
      reasonCode: validation.reason || 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      missingEnv: validation.missingEnv,
    };
  }
  return {
    ok: true,
    selected,
    provider: 'http',
    providerName: 'http-payout',
    live: true,
    devMode: false,
  };
}
