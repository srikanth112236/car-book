/**
 * Captain advance partner/lender provider boundary (P2.3).
 *
 * Selection:
 *  - `dev` (non-production only): deterministic sandbox disbursement/mandate/
 *    collection with explicit non-live disclosures; never marks money moved.
 *  - `http`: live lender partner via RIDE_ADVANCE_BASE_URL (HTTPS required
 *    except non-prod localhost) + RIDE_ADVANCE_API_KEY +
 *    RIDE_ADVANCE_TIMEOUT_MS.
 *
 * Production with no provider, `dev`, missing credentials or insecure URLs
 * fails closed with `503 RIDE_ADVANCE_PROVIDER_UNAVAILABLE` and zero state
 * change.
 */

export const RIDE_ADVANCE_PROVIDERS = ['dev', 'http'] as const;
export type RideAdvanceProviderKey = (typeof RIDE_ADVANCE_PROVIDERS)[number];

export const RIDE_ADVANCE_DEV_DISCLOSURE =
  'Dev advance adapter: sandbox only; no real loan was originated, no money moved and no live mandate was created.';
export const RIDE_ADVANCE_LIVE_DISCLOSURE =
  'Advance request sent to the configured lending partner; activation depends on partner confirmation.';
export const RIDE_ADVANCE_DEV_REPAYMENT_DISCLOSURE =
  'Dev advance adapter: simulated repayment collection; no real money moved.';
export const RIDE_ADVANCE_LIVE_REPAYMENT_DISCLOSURE =
  'Repayment collection submitted to the configured lending partner; status confirmed by partner response.';

export const RIDE_ADVANCE_PROVIDER_ENV = {
  provider: 'RIDE_ADVANCE_PROVIDER',
  baseUrl: 'RIDE_ADVANCE_BASE_URL',
  apiKey: 'RIDE_ADVANCE_API_KEY',
  timeoutMs: 'RIDE_ADVANCE_TIMEOUT_MS',
} as const;

export const RIDE_ADVANCE_PROVIDER_TIMEOUT_DEFAULT_MS = 8_000;
export const RIDE_ADVANCE_PROVIDER_TIMEOUT_MIN_MS = 1_000;
export const RIDE_ADVANCE_PROVIDER_TIMEOUT_MAX_MS = 30_000;

export interface RideAdvanceProviderSelection {
  ok: boolean;
  selected: string;
  provider?: RideAdvanceProviderKey;
  live: boolean;
  devMode: boolean;
  reasonCode?: string;
  missingEnv?: string[];
  baseUrl?: string;
  apiKey?: string;
  timeoutMs: number;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return clean(env?.NODE_ENV).toLowerCase() === 'production';
}

export function resolveRideAdvanceProviderTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.[RIDE_ADVANCE_PROVIDER_ENV.timeoutMs];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return RIDE_ADVANCE_PROVIDER_TIMEOUT_DEFAULT_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return RIDE_ADVANCE_PROVIDER_TIMEOUT_DEFAULT_MS;
  return Math.min(
    RIDE_ADVANCE_PROVIDER_TIMEOUT_MAX_MS,
    Math.max(RIDE_ADVANCE_PROVIDER_TIMEOUT_MIN_MS, Math.trunc(parsed)),
  );
}

interface BaseUrlValidation {
  ok: boolean;
  baseUrl?: string;
  reasonCode?: string;
}

function validateBaseUrl(rawUrl: unknown, isProd: boolean): BaseUrlValidation {
  const text = clean(rawUrl).replace(/\/+$/, '');
  if (!text) return { ok: false, reasonCode: 'ADVANCE_PROVIDER_BASE_URL_MISSING' };
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, reasonCode: 'ADVANCE_PROVIDER_BASE_URL_INVALID' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && !isProd && isLocalhost)) {
    return { ok: false, reasonCode: 'ADVANCE_PROVIDER_INSECURE_URL' };
  }
  return { ok: true, baseUrl: text };
}

export function resolveRideAdvanceProviderSelection(
  env: NodeJS.ProcessEnv = process.env,
): RideAdvanceProviderSelection {
  const isProd = isProductionEnv(env);
  const timeoutMs = resolveRideAdvanceProviderTimeoutMs(env);
  const raw = clean(env?.[RIDE_ADVANCE_PROVIDER_ENV.provider]).toLowerCase();
  const selected = raw || (isProd ? '' : 'dev');
  if (!selected) {
    return {
      ok: false,
      selected: '',
      live: false,
      devMode: false,
      reasonCode: 'ADVANCE_PROVIDER_NOT_CONFIGURED',
      missingEnv: [RIDE_ADVANCE_PROVIDER_ENV.provider],
      timeoutMs,
    };
  }
  if (!(RIDE_ADVANCE_PROVIDERS as readonly string[]).includes(selected)) {
    return {
      ok: false,
      selected,
      live: false,
      devMode: false,
      reasonCode: 'UNSUPPORTED_ADVANCE_PROVIDER',
      timeoutMs,
    };
  }
  if (selected === 'dev') {
    if (isProd) {
      return {
        ok: false,
        selected,
        live: false,
        devMode: false,
        reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        missingEnv: [RIDE_ADVANCE_PROVIDER_ENV.provider],
        timeoutMs,
      };
    }
    return { ok: true, selected, provider: 'dev', live: false, devMode: true, timeoutMs };
  }
  const urlResult = validateBaseUrl(env?.[RIDE_ADVANCE_PROVIDER_ENV.baseUrl], isProd);
  const urlReasonCode = urlResult.reasonCode || 'ADVANCE_PROVIDER_BASE_URL_INVALID';
  const resolvedBaseUrl = urlResult.baseUrl || '';
  const apiKey = clean(env?.[RIDE_ADVANCE_PROVIDER_ENV.apiKey]);
  if (!urlResult.ok) {
    return {
      ok: false,
      selected,
      live: false,
      devMode: false,
      reasonCode: urlReasonCode,
      missingEnv: [RIDE_ADVANCE_PROVIDER_ENV.baseUrl],
      timeoutMs,
    };
  }
  if (!apiKey) {
    return {
      ok: false,
      selected,
      live: false,
      devMode: false,
      reasonCode: 'ADVANCE_PROVIDER_API_KEY_MISSING',
      missingEnv: [RIDE_ADVANCE_PROVIDER_ENV.apiKey],
      timeoutMs,
    };
  }
  return {
    ok: true,
    selected,
    provider: 'http',
    live: true,
    devMode: false,
    baseUrl: resolvedBaseUrl,
    apiKey,
    timeoutMs,
  };
}
