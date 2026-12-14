export interface CorsOriginOptions {
  /** Comma-separated production origins (WEB_URL). */
  webUrl?: string;
  /** Comma-separated additional origins (CORS_EXTRA_ORIGINS). */
  extraOrigins?: string;
  /** Production disables the localhost/127.0.0.1 dev wildcard. */
  isProduction: boolean;
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/** Build the explicit CORS allow-list. Localhost is dev-only. */
export function allowedCorsOrigins(options: CorsOriginOptions): string[] {
  const origins = [...splitList(options.webUrl), ...splitList(options.extraOrigins)];
  if (!options.isProduction) {
    origins.push('http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000');
  }
  return [...new Set(origins)];
}

/** Allow no-origin requests (curl/server), explicit entries, and dev loopback only. */
export function isCorsOriginAllowed(
  origin: string | undefined,
  allowedOrigins: string[],
  isProduction: boolean,
): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (!isProduction) {
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  }
  return false;
}

export function corsOriginCallback(options: CorsOriginOptions) {
  const allowedOrigins = allowedCorsOrigins(options);
  return (origin: string | undefined, callback: (err: Error | null, allowed?: boolean) => void) => {
    callback(null, isCorsOriginAllowed(origin, allowedOrigins, options.isProduction));
  };
}
