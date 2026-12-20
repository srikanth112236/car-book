import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';

export const DELIVERY_TRACKING_DEFAULT_TTL_SECONDS = 7 * 24 * 3600;
export const DELIVERY_TRACKING_MIN_TTL_SECONDS = 300;
export const DELIVERY_TRACKING_MAX_TTL_SECONDS = 30 * 24 * 3600;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function resolveTrackingTtlSeconds(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  const raw = override ?? env?.DELIVERY_TRACKING_TTL_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DELIVERY_TRACKING_DEFAULT_TTL_SECONDS;
  }
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DELIVERY_TRACKING_DEFAULT_TTL_SECONDS;
  return clamp(parsed, DELIVERY_TRACKING_MIN_TTL_SECONDS, DELIVERY_TRACKING_MAX_TTL_SECONDS);
}

export function resolveTrackingSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured =
    env.DELIVERY_TRACKING_SECRET ||
    env.DELIVERY_QUOTE_SECRET ||
    env.MARKETPLACE_QUOTE_SECRET ||
    env.PUBLIC_BOOKING_SECRET;
  if (configured) return String(configured);
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
    throw new ServiceUnavailableException('DELIVERY_TRACKING_SECRET is not configured');
  }
  return 'dev-delivery-tracking-secret';
}

export interface DeliveryTrackingTokenPayload {
  v: 1;
  jobId: string;
  companyId: string;
  iat: number;
  exp: number;
}

export interface IssuedDeliveryTracking {
  token: string;
  tokenHash: string;
  issuedAt: Date;
  expiresAt: Date;
  trackingUrl: string;
  payload: DeliveryTrackingTokenPayload;
}

export function hashDeliveryTrackingToken(token: string): string {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function signDeliveryTrackingToken(
  input: { jobId: string; companyId: string; issuedAt: Date | number; expiresAt: Date | number },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const jobId = String(input.jobId || '').trim();
  const companyId = String(input.companyId || '').trim();
  if (!jobId || !companyId) throw new BadRequestException('jobId and companyId are required for tracking token');
  const iat = input.issuedAt instanceof Date ? input.issuedAt.getTime() : Number(input.issuedAt);
  const exp = input.expiresAt instanceof Date ? input.expiresAt.getTime() : Number(input.expiresAt);
  if (!Number.isFinite(iat) || !Number.isFinite(exp) || exp <= iat) {
    throw new BadRequestException('Invalid tracking token validity window');
  }
  const payload: DeliveryTrackingTokenPayload = { v: 1, jobId, companyId, iat, exp };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', resolveTrackingSecret(env)).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyDeliveryTrackingToken(
  token: string,
  options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
): DeliveryTrackingTokenPayload {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) {
    throw new BadRequestException('Invalid tracking token');
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new BadRequestException('Invalid tracking token');
  const [body, signature] = parts;
  const expected = createHmac('sha256', resolveTrackingSecret(env)).update(body).digest('base64url');
  const provided = Buffer.from(signature, 'utf8');
  const computed = Buffer.from(expected, 'utf8');
  if (provided.length !== computed.length || !timingSafeEqual(provided, computed)) {
    throw new BadRequestException('Invalid tracking token');
  }
  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestException('Invalid tracking token');
  }
  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.jobId !== 'string' ||
    !payload.jobId ||
    typeof payload.companyId !== 'string' ||
    !payload.companyId ||
    !Number.isFinite(Number(payload.iat)) ||
    !Number.isFinite(Number(payload.exp))
  ) {
    throw new BadRequestException('Invalid tracking token');
  }
  if (Number(payload.exp) <= now.getTime()) throw new BadRequestException('Tracking token expired');
  return {
    v: 1,
    jobId: payload.jobId,
    companyId: payload.companyId,
    iat: Number(payload.iat),
    exp: Number(payload.exp),
  };
}

export function buildDeliveryTrackingUrl(token: string, env: NodeJS.ProcessEnv = process.env): string {
  const rawBase = String(env.DELIVERY_TRACKING_BASE_URL || env.WEB_URL || 'http://localhost:5174').trim();
  const base = rawBase.replace(/\/+$/, '');
  return `${base}/delivery/track/${encodeURIComponent(token)}`;
}

/**
 * Job-scoped, expiring tracking tokens (Chunk 2.7; consumed by the Track 4
 * tracking endpoint and customer UI). Tokens are HMAC-signed and only the
 * SHA-256 hash is stored on the job (`tracking.tokenHash`); the raw token is
 * returned once at booking and re-derived for verified lookup.
 */
@Injectable()
export class DeliveryTrackingTokenService {
  issue(
    input: { jobId: string; companyId: string; now?: Date; env?: NodeJS.ProcessEnv; ttlSeconds?: number },
  ): IssuedDeliveryTracking {
    const env = input.env ?? process.env;
    const issuedAt = input.now instanceof Date ? input.now : new Date();
    const ttlSeconds = resolveTrackingTtlSeconds(env, input.ttlSeconds);
    const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
    const token = signDeliveryTrackingToken(
      { jobId: input.jobId, companyId: input.companyId, issuedAt, expiresAt },
      env,
    );
    return {
      token,
      tokenHash: hashDeliveryTrackingToken(token),
      issuedAt,
      expiresAt,
      trackingUrl: buildDeliveryTrackingUrl(token, env),
      payload: {
        v: 1,
        jobId: String(input.jobId),
        companyId: String(input.companyId),
        iat: issuedAt.getTime(),
        exp: expiresAt.getTime(),
      },
    };
  }

  /** Re-derive the same token from stored issuedAt/expiresAt (hash-only storage). */
  reissueFromStored(input: {
    jobId: string;
    companyId: string;
    issuedAt: Date | string;
    expiresAt: Date | string;
    env?: NodeJS.ProcessEnv;
  }): IssuedDeliveryTracking {
    const env = input.env ?? process.env;
    const issuedAt = input.issuedAt instanceof Date ? input.issuedAt : new Date(input.issuedAt);
    const expiresAt = input.expiresAt instanceof Date ? input.expiresAt : new Date(input.expiresAt);
    if (!Number.isFinite(issuedAt.getTime()) || !Number.isFinite(expiresAt.getTime())) {
      throw new BadRequestException('Stored tracking token window is invalid');
    }
    const token = signDeliveryTrackingToken(
      { jobId: input.jobId, companyId: input.companyId, issuedAt, expiresAt },
      env,
    );
    return {
      token,
      tokenHash: hashDeliveryTrackingToken(token),
      issuedAt,
      expiresAt,
      trackingUrl: buildDeliveryTrackingUrl(token, env),
      payload: {
        v: 1,
        jobId: String(input.jobId),
        companyId: String(input.companyId),
        iat: issuedAt.getTime(),
        exp: expiresAt.getTime(),
      },
    };
  }

  verify(token: string, options: { now?: Date; env?: NodeJS.ProcessEnv } = {}): DeliveryTrackingTokenPayload {
    return verifyDeliveryTrackingToken(token, options);
  }
}
