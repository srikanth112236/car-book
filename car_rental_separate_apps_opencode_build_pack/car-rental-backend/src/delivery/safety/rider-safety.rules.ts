export const SHIFT_SELFIE_TTL_DEFAULT_SEC = 8 * 3600;
export const SHIFT_SELFIE_TTL_MIN_SEC = 3600;
export const SHIFT_SELFIE_TTL_MAX_SEC = 24 * 3600;
export const SELFIE_CHALLENGE_TTL_DEFAULT_SEC = 120;
export const SELFIE_CHALLENGE_TTL_MIN_SEC = 30;
export const SELFIE_CHALLENGE_TTL_MAX_SEC = 600;
export const SOS_LOCATION_SHARE_DEFAULT_MIN = 30;
export const SOS_LOCATION_SHARE_MIN_MIN = 5;
export const SOS_LOCATION_SHARE_MAX_MIN = 120;

export type ShiftSelfieBlockerCode =
  | 'SELFIE_VERIFICATION_REQUIRED'
  | 'SELFIE_VERIFICATION_EXPIRED'
  | 'SELFIE_VERIFICATION_FAILED';

export interface ShiftSelfieState {
  verified: boolean;
  blockerCode?: ShiftSelfieBlockerCode;
  verifiedAt?: string;
  expiresAt?: string;
  lastStatus?: string;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const raw = value === undefined || value === null || String(value).trim() === '' ? NaN : Number.parseInt(String(value), 10);
  const parsed = Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveShiftSelfieTtlSec(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_SHIFT_SELFIE_TTL_SEC,
    SHIFT_SELFIE_TTL_DEFAULT_SEC,
    SHIFT_SELFIE_TTL_MIN_SEC,
    SHIFT_SELFIE_TTL_MAX_SEC,
  );
}

export function resolveSelfieChallengeTtlSec(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC,
    SELFIE_CHALLENGE_TTL_DEFAULT_SEC,
    SELFIE_CHALLENGE_TTL_MIN_SEC,
    SELFIE_CHALLENGE_TTL_MAX_SEC,
  );
}

export function resolveSosLocationShareMinutes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_SOS_LOCATION_SHARE_MINUTES,
    SOS_LOCATION_SHARE_DEFAULT_MIN,
    SOS_LOCATION_SHARE_MIN_MIN,
    SOS_LOCATION_SHARE_MAX_MIN,
  );
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Evaluates the rider's shift-start selfie/liveness state. A verified selfie is
 * valid until `shiftSelfieExpiresAt` (or `shiftSelfieVerifiedAt + TTL`). Failed
 * or invalidated attempts clear `shiftSelfieVerifiedAt`, so a failed selfie
 * blocks the shift (online readiness) until a new check succeeds.
 */
export function evaluateShiftSelfieState(
  rider: Record<string, any> | null | undefined,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): ShiftSelfieState {
  if (!rider || typeof rider !== 'object') {
    return { verified: false, blockerCode: 'SELFIE_VERIFICATION_REQUIRED' };
  }
  const lastStatus = rider.shiftSelfieLastStatus ? String(rider.shiftSelfieLastStatus) : undefined;
  const verifiedAt = parseDate(rider.shiftSelfieVerifiedAt);
  const explicitExpires = parseDate(rider.shiftSelfieExpiresAt);
  if (!verifiedAt) {
    if (lastStatus === 'failed') {
      return {
        verified: false,
        blockerCode: 'SELFIE_VERIFICATION_FAILED',
        ...(lastStatus ? { lastStatus } : {}),
      };
    }
    return {
      verified: false,
      blockerCode: 'SELFIE_VERIFICATION_REQUIRED',
      ...(lastStatus ? { lastStatus } : {}),
    };
  }
  const ttlMs = resolveShiftSelfieTtlSec(env) * 1000;
  const expiresAt = explicitExpires ?? new Date(verifiedAt.getTime() + ttlMs);
  if (expiresAt.getTime() <= now.getTime()) {
    return {
      verified: false,
      blockerCode: 'SELFIE_VERIFICATION_EXPIRED',
      verifiedAt: verifiedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      ...(lastStatus ? { lastStatus } : {}),
    };
  }
  return {
    verified: true,
    verifiedAt: verifiedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    ...(lastStatus ? { lastStatus } : {}),
  };
}
