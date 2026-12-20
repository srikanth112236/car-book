import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * Local Rides public tracking/share-link token rules (Phase 2.5).
 *
 * Ride-scoped, expiring HMAC-SHA256 signed tokens; only the SHA-256 token
 * hash is stored on the ride (`tracking.share.tokenHash`). Production
 * requires `RIDE_TRACKING_SECRET` (or `RIDE_QUOTE_SECRET`).
 */

export const RIDE_SHARE_DEFAULT_TTL_SECONDS = 4 * 3600;
export const RIDE_SHARE_MIN_TTL_SECONDS = 300;
export const RIDE_SHARE_MAX_TTL_SECONDS = 7 * 24 * 3600;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function isRideTrackingProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function resolveRideShareTtlSeconds(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  const raw = override !== undefined ? override : env?.RIDE_SHARE_TTL_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return RIDE_SHARE_DEFAULT_TTL_SECONDS;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return RIDE_SHARE_DEFAULT_TTL_SECONDS;
  return clampInt(parsed, RIDE_SHARE_MIN_TTL_SECONDS, RIDE_SHARE_MAX_TTL_SECONDS);
}

export function resolveRideTrackingSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env?.RIDE_TRACKING_SECRET || env?.RIDE_QUOTE_SECRET;
  if (configured && String(configured).trim()) return String(configured).trim();
  if (isRideTrackingProduction(env)) {
    throw new ServiceUnavailableException({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      message: 'RIDE_TRACKING_SECRET is not configured',
    });
  }
  return 'dev-rides-tracking-secret';
}

export interface RideTrackingTokenPayload {
  v: 1;
  rideId: string;
  companyId: string;
  iat: number;
  exp: number;
}

export interface IssuedRideShareTracking {
  token: string;
  tokenHash: string;
  issuedAt: Date;
  expiresAt: Date;
  trackingUrl: string;
  payload: RideTrackingTokenPayload;
}

export function hashRideTrackingToken(token: string): string {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function signRideTrackingToken(
  input: { rideId: string; companyId: string; issuedAt: Date | number; expiresAt: Date | number },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const rideId = String(input.rideId || '').trim();
  const companyId = String(input.companyId || '').trim();
  if (!rideId || !companyId) throw new BadRequestException('rideId and companyId are required for tracking token');
  const iat = input.issuedAt instanceof Date ? input.issuedAt.getTime() : Number(input.issuedAt);
  const exp = input.expiresAt instanceof Date ? input.expiresAt.getTime() : Number(input.expiresAt);
  if (!Number.isFinite(iat) || !Number.isFinite(exp) || exp <= iat) {
    throw new BadRequestException('Invalid tracking token validity window');
  }
  const payload: RideTrackingTokenPayload = { v: 1, rideId, companyId, iat, exp };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', resolveRideTrackingSecret(env)).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyRideTrackingToken(
  token: string,
  options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
): RideTrackingTokenPayload {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_INVALID', message: 'Invalid tracking token' });
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_INVALID', message: 'Invalid tracking token' });
  }
  const [body, signature] = parts;
  const expected = createHmac('sha256', resolveRideTrackingSecret(env)).update(body).digest('base64url');
  const provided = Buffer.from(signature, 'utf8');
  const computed = Buffer.from(expected, 'utf8');
  if (provided.length !== computed.length || !timingSafeEqual(provided, computed)) {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_INVALID', message: 'Invalid tracking token' });
  }
  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_INVALID', message: 'Invalid tracking token' });
  }
  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.rideId !== 'string' ||
    !payload.rideId ||
    typeof payload.companyId !== 'string' ||
    !payload.companyId ||
    !Number.isFinite(Number(payload.iat)) ||
    !Number.isFinite(Number(payload.exp))
  ) {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_INVALID', message: 'Invalid tracking token' });
  }
  if (Number(payload.exp) <= now.getTime()) {
    throw new BadRequestException({ code: 'RIDE_TRACKING_TOKEN_EXPIRED', message: 'Tracking token expired' });
  }
  return {
    v: 1,
    rideId: payload.rideId,
    companyId: payload.companyId,
    iat: Number(payload.iat),
    exp: Number(payload.exp),
  };
}

export function buildRideTrackingUrl(token: string, env: NodeJS.ProcessEnv = process.env): string {
  const rawBase = String(env?.RIDE_TRACKING_BASE_URL || env?.WEB_URL || 'http://localhost:5174').trim();
  const base = rawBase.replace(/\/+$/, '');
  return `${base}/rides/track/${encodeURIComponent(token)}`;
}
