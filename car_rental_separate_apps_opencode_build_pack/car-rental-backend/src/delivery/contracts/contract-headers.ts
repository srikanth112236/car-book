/**
 * Delivery / Rider platform API contract constants (Chunk 0.2).
 *
 * Versioning policy:
 * - Major version lives in the URI: /api/v1 (matches the existing platform).
 * - Breaking changes require /api/v2; additive fields ship in v1.
 * - Every delivery surface echoes `X-API-Version: 1` and `X-Correlation-Id`.
 * - Mutating endpoints that create money/job state require `Idempotency-Key`.
 * - Webhook callers must send a timestamped HMAC signature (replay protected).
 */
export const DELIVERY_API_VERSION = '1';
export const DELIVERY_API_PREFIX = '/api/v1';
export const DELIVERY_CONTRACT_VERSION = '2026-12-19';

export const DELIVERY_HEADERS = {
  apiVersion: 'X-API-Version',
  correlationId: 'X-Correlation-Id',
  idempotencyKey: 'Idempotency-Key',
  clientVersion: 'X-Client-Version',
  webhookSignature: 'X-Delivery-Signature',
  webhookTimestamp: 'X-Delivery-Timestamp',
  webhookEventId: 'X-Delivery-Event-Id',
  razorpaySignature: 'X-Razorpay-Signature',
  razorpayEventId: 'X-Razorpay-Event-Id',
  kycSignature: 'X-KYC-Signature',
  kycEventId: 'X-KYC-Event-Id',
} as const;

export type DeliveryAuthScheme =
  | 'public'
  | 'riderBearer'
  | 'bearerAuth'
  | 'webhookSignature';

export const DELIVERY_SECURITY_SCHEMES: Record<DeliveryAuthScheme, string | null> = {
  public: null,
  riderBearer: 'riderBearer',
  bearerAuth: 'bearerAuth',
  webhookSignature: 'webhookSignature',
};

/** Auth namespace isolation: rider tokens are never accepted by staff/admin routes and vice-versa. */
export const DELIVERY_AUTH_NAMESPACES = {
  rider: '/api/v1/rider/*',
  riderAuth: '/api/v1/rider/auth/*',
  public: '/api/v1/public/marketplace/delivery/*',
  admin: '/api/v1/admin/delivery/*',
  adminRiders: '/api/v1/admin/riders*, /api/v1/admin/rider-plans*, /api/v1/admin/rider-payouts*',
  seller: '/api/v1/seller/delivery/*',
  webhook: '/webhook/delivery/*',
} as const;

export const DELIVERY_IDEMPOTENCY_TTL_HOURS = 24;
export const DELIVERY_IDEMPOTENCY_KEY_PATTERN = '^[A-Za-z0-9._:-]{8,128}$';
