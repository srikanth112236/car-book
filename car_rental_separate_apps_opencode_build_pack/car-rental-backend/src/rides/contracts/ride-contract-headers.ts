/**
 * Local Rides (Ola / Rapido / Uber style) API contract constants - Phase 0.
 *
 * Versioning policy (mirrors the delivery platform):
 * - Major version lives in the URI: /api/v1.
 * - Breaking changes require /api/v2; additive fields ship in v1.
 * - Every rides response echoes `X-API-Version: 1` and `X-Correlation-Id`.
 * - Money/state mutations require `Idempotency-Key` (TTL 24h).
 * - Gateway webhooks must be verified over the raw body with the provider
 *   signature header; dev/internal webhook callers use the timestamped HMAC.
 */
export const RIDES_API_VERSION = '1';
export const RIDES_API_PREFIX = '/api/v1';
export const RIDES_CONTRACT_VERSION = '2026-12-20';

export const RIDES_HEADERS = {
  apiVersion: 'X-API-Version',
  correlationId: 'X-Correlation-Id',
  idempotencyKey: 'Idempotency-Key',
  clientVersion: 'X-Client-Version',
  webhookSignature: 'X-Rides-Signature',
  webhookTimestamp: 'X-Rides-Timestamp',
  webhookEventId: 'X-Rides-Event-Id',
  razorpaySignature: 'X-Razorpay-Signature',
  razorpayEventId: 'X-Razorpay-Event-Id',
} as const;

export type RideAuthScheme =
  | 'public'
  | 'customerBearer'
  | 'riderBearer'
  | 'bearerAuth'
  | 'webhookSignature';

export const RIDE_SECURITY_SCHEMES: Record<RideAuthScheme, string | null> = {
  public: null,
  customerBearer: 'customerBearer',
  riderBearer: 'riderBearer',
  bearerAuth: 'bearerAuth',
  webhookSignature: 'webhookSignature',
};

/**
 * Auth namespace isolation:
 * - customer tokens are never accepted on rider/admin routes
 * - rider tokens are never accepted on customer/admin routes
 * - staff tokens are never accepted on rider/customer routes
 */
export const RIDE_AUTH_NAMESPACES = {
  public: '/api/v1/public/rides/*',
  customer: '/api/v1/portal/rides/*, /api/v1/portal/pass*',
  rider: '/api/v1/rider/rides/*',
  admin: '/api/v1/admin/rides/*',
  webhook: '/webhook/rides/*',
} as const;

export const RIDES_IDEMPOTENCY_TTL_HOURS = 24;
export const RIDES_IDEMPOTENCY_KEY_PATTERN = '^[A-Za-z0-9._:-]{8,128}$';
