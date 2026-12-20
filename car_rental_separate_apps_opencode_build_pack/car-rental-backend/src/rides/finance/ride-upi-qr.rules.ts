import {
  RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS,
  RIDE_PAYMENT_QR_MAX_TTL_SECONDS,
  RIDE_PAYMENT_QR_MIN_TTL_SECONDS,
  resolveRidePaymentQrTtlSeconds,
} from './ride-payment.rules';

/**
 * Local Rides company dynamic UPI QR rules (Phase 4.2).
 *
 * Provider selection mirrors the payment gateway rules: `dev` (non-production
 * only deterministic no-op) or `http` (live HTTP QR provider; HTTPS required,
 * placeholder credentials rejected, production fail-closed). QR payloads are
 * bound to ride id + locked amount + TTL; status polling uses the server-side
 * ride payment state as the fallback when device push/chime events are delayed.
 */

export const RIDES_UPI_QR_PROVIDERS = ['dev', 'http'] as const;
export type RideUpiQrProviderKey = (typeof RIDES_UPI_QR_PROVIDERS)[number];

export const RIDE_UPI_QR_LIVE_DISCLOSURE =
  'Company UPI QR created with the configured provider; payment confirmation requires provider verification.';
export const RIDE_UPI_QR_DEFAULT_TIMEOUT_MS = 15000;
export const RIDE_UPI_QR_MIN_TIMEOUT_MS = 1000;
export const RIDE_UPI_QR_MAX_TIMEOUT_MS = 60000;
export const RIDE_PAYMENT_POLL_DEFAULT_MS = 2000;
export const RIDE_PAYMENT_POLL_MIN_MS = 500;
export const RIDE_PAYMENT_POLL_MAX_MS = 10000;

export const RIDE_UPI_QR_REQUIRED_ENV = ['RIDES_UPI_QR_BASE_URL', 'RIDES_UPI_QR_API_KEY'] as const;

export interface RideUpiQrHttpConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface RideUpiQrProviderSelection {
  ok: boolean;
  selected: string;
  provider?: RideUpiQrProviderKey;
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

export function resolveRideUpiQrTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env?.RIDES_UPI_QR_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return RIDE_UPI_QR_DEFAULT_TIMEOUT_MS;
  return Math.min(RIDE_UPI_QR_MAX_TIMEOUT_MS, Math.max(RIDE_UPI_QR_MIN_TIMEOUT_MS, Math.trunc(raw)));
}

export function validateRideUpiQrHttpConfig(
  env: NodeJS.ProcessEnv = process.env,
): RideUpiQrHttpConfigValidation {
  const baseUrl = clean(env?.RIDES_UPI_QR_BASE_URL);
  const apiKey = clean(env?.RIDES_UPI_QR_API_KEY);
  const values: Record<string, string> = {
    RIDES_UPI_QR_BASE_URL: baseUrl,
    RIDES_UPI_QR_API_KEY: apiKey,
  };
  const missingEnv = RIDE_UPI_QR_REQUIRED_ENV.filter((name) => !values[name]);
  if (missingEnv.length) {
    return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  }
  if (isPlaceholder(apiKey)) {
    return { ok: false, missingEnv: [], reason: 'UPI_QR_PLACEHOLDER_CREDENTIALS' };
  }
  const parsed = parseHttpUrl(baseUrl);
  if (!parsed) {
    return { ok: false, missingEnv: [], reason: 'UPI_QR_INVALID_BASE_URL' };
  }
  const localHttpAllowed = !isProduction(env) && parsed.protocol === 'http:' && isLocalHostname(parsed.hostname);
  if (parsed.protocol !== 'https:' && !localHttpAllowed) {
    return { ok: false, missingEnv: [], reason: 'UPI_QR_INSECURE_BASE_URL' };
  }
  return {
    ok: true,
    missingEnv: [],
    baseUrl: baseUrl.replace(/\/+$/, ''),
    timeoutMs: resolveRideUpiQrTimeoutMs(env),
  };
}

export function resolveRideUpiQrProviderSelection(
  env: NodeJS.ProcessEnv = process.env,
): RideUpiQrProviderSelection {
  const isProd = isProduction(env);
  const rawValue = clean(env?.RIDES_UPI_QR_PROVIDER).toLowerCase();
  const raw = rawValue === 'noop' ? 'dev' : rawValue === 'provider' || rawValue === 'live' ? 'http' : rawValue;
  const selected = raw || (isProd ? '' : 'dev');
  if (!selected) {
    return {
      ok: false,
      selected: '',
      reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED',
      missingEnv: ['RIDES_UPI_QR_PROVIDER'],
    };
  }
  if (!(RIDES_UPI_QR_PROVIDERS as readonly string[]).includes(selected)) {
    return { ok: false, selected, reasonCode: 'UNSUPPORTED_PROVIDER' };
  }
  if (selected === 'dev') {
    if (isProd) {
      return {
        ok: false,
        selected,
        reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        missingEnv: ['RIDES_UPI_QR_PROVIDER'],
      };
    }
    return {
      ok: true,
      selected,
      provider: 'dev',
      providerName: 'dev-upi-qr',
      live: false,
      devMode: true,
    };
  }
  const validation = validateRideUpiQrHttpConfig(env);
  if (!validation.ok) {
    return {
      ok: false,
      selected,
      reasonCode: validation.reason || 'UPI_QR_PROVIDER_NOT_CONFIGURED',
      missingEnv: validation.missingEnv,
    };
  }
  return {
    ok: true,
    selected,
    provider: 'http',
    providerName: 'http-upi-qr',
    live: true,
    devMode: false,
  };
}

/** Resolve/clamp QR TTL from env + request override (60..3600s, default 900s). */
export function resolveRideUpiQrTtlSeconds(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  return Math.min(
    RIDE_PAYMENT_QR_MAX_TTL_SECONDS,
    Math.max(
      RIDE_PAYMENT_QR_MIN_TTL_SECONDS,
      resolveRidePaymentQrTtlSeconds(env, override) || RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS,
    ),
  );
}

/** Resolve the status polling interval fallback (ms) from env. */
export function resolveRidePaymentPollIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env?.RIDE_PAYMENT_POLL_MS);
  if (!Number.isFinite(raw) || raw <= 0) return RIDE_PAYMENT_POLL_DEFAULT_MS;
  return Math.min(RIDE_PAYMENT_POLL_MAX_MS, Math.max(RIDE_PAYMENT_POLL_MIN_MS, Math.trunc(raw)));
}

export function isRidePaymentQrExpired(expiresAt: unknown, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  const expiry = new Date(String(expiresAt));
  return Number.isFinite(expiry.getTime()) && expiry.getTime() <= now.getTime();
}

export interface RideUpiQrPayloadBinding {
  rideId: string;
  amountPaise: number;
  currency?: string;
  upiUri: string;
  qrPayload?: string;
}

/**
 * Verify a QR payload is bound to the exact ride id + locked amount.
 * UPI URI must carry `am` equal to the server amount and `tr`/`tn` matching the
 * ride id; a distinct opaque payload must still contain both bindings.
 */
export function validateRideUpiQrPayloadBinding(
  input: RideUpiQrPayloadBinding,
): { ok: boolean; reason?: string } {
  const rideId = clean(input?.rideId);
  const amountPaise = Number(input?.amountPaise);
  if (!rideId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return { ok: false, reason: 'QR_BINDING_INPUT_INVALID' };
  }
  if (String(input?.currency || 'INR').trim().toUpperCase() !== 'INR') {
    return { ok: false, reason: 'QR_CURRENCY_INVALID' };
  }
  const upiUri = clean(input?.upiUri);
  const qrPayload = clean(input?.qrPayload) || upiUri;
  if (!upiUri || !qrPayload) return { ok: false, reason: 'QR_PAYLOAD_MISSING' };
  let parsed: URL;
  try {
    parsed = new URL(upiUri);
  } catch {
    return { ok: false, reason: 'QR_URI_INVALID' };
  }
  if (parsed.protocol !== 'upi:') return { ok: false, reason: 'QR_URI_INVALID' };
  const amRaw = parsed.searchParams.get('am');
  if (amRaw === null) return { ok: false, reason: 'QR_AMOUNT_MISSING' };
  const parsedAmount = Math.round(Number(amRaw) * 100);
  if (!Number.isFinite(parsedAmount) || parsedAmount !== amountPaise) {
    return { ok: false, reason: 'QR_AMOUNT_MISMATCH' };
  }
  const tr = parsed.searchParams.get('tr') ?? '';
  const tn = parsed.searchParams.get('tn') ?? '';
  if (!tr.includes(rideId) && !tn.includes(rideId)) {
    return { ok: false, reason: 'QR_RIDE_ID_NOT_BOUND' };
  }
  if (qrPayload !== upiUri) {
    const formatted = (amountPaise / 100).toFixed(2);
    if (!qrPayload.includes(rideId)) return { ok: false, reason: 'QR_RIDE_ID_NOT_BOUND' };
    if (!qrPayload.includes(formatted) && !qrPayload.includes(String(amountPaise))) {
      return { ok: false, reason: 'QR_AMOUNT_MISMATCH' };
    }
  }
  return { ok: true };
}
