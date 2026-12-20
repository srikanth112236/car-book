import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';

/**
 * Local Rides handover OTP rules (Phase 2.5).
 *
 * Pickup and drop OTPs are generated at ride creation and stored only as keyed
 * HMAC-SHA256 hashes on the ride (`pickupOtpHash` / `dropOtpHash`); raw OTPs
 * are never persisted, logged or audited. Non-production defaults to a
 * deterministic dev fixture (`RIDE_DEV_OTP_CODE`, default `1234`) for tests;
 * production requires `RIDE_OTP_SECRET` and a random 4-digit code.
 */

export type RideOtpStage = 'pickup' | 'drop';

export const RIDE_OTP_PATTERN = /^[0-9]{4,6}$/;
export const RIDE_OTP_DEFAULT_TTL_SECONDS = 24 * 3600;
export const RIDE_OTP_MIN_TTL_SECONDS = 300;
export const RIDE_OTP_MAX_TTL_SECONDS = 72 * 3600;
export const RIDE_OTP_DEFAULT_MAX_ATTEMPTS = 5;
export const RIDE_OTP_MIN_MAX_ATTEMPTS = 3;
export const RIDE_OTP_MAX_MAX_ATTEMPTS = 10;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function isRideOtpProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function resolveRideOtpTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'RIDE_OTP_TTL_SECONDS', RIDE_OTP_DEFAULT_TTL_SECONDS),
    RIDE_OTP_MIN_TTL_SECONDS,
    RIDE_OTP_MAX_TTL_SECONDS,
  );
}

export function resolveRideOtpMaxAttempts(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'RIDE_OTP_MAX_ATTEMPTS', RIDE_OTP_DEFAULT_MAX_ATTEMPTS),
    RIDE_OTP_MIN_MAX_ATTEMPTS,
    RIDE_OTP_MAX_MAX_ATTEMPTS,
  );
}

/** Keyed OTP secret; production fails closed when unset. */
export function resolveRideOtpSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env?.RIDE_OTP_SECRET || env?.RIDE_QUOTE_SECRET;
  if (configured && String(configured).trim()) return String(configured).trim();
  if (isRideOtpProduction(env)) {
    throw new ServiceUnavailableException({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      message: 'RIDE_OTP_SECRET is not configured',
    });
  }
  return 'dev-rides-otp-secret';
}

function normalizeStage(stage: unknown): RideOtpStage {
  const value = String(stage ?? '').trim().toLowerCase();
  if (value !== 'pickup' && value !== 'drop') {
    throw new BadRequestException('otp stage must be pickup or drop');
  }
  return value;
}

/** Generate a 4-digit handover OTP (dev fixture in non-production). */
export function generateRideOtp(input: { stage: RideOtpStage | string; env?: NodeJS.ProcessEnv }): string {
  const stage = normalizeStage(input.stage);
  const env = input.env ?? process.env;
  if (!isRideOtpProduction(env)) {
    const stageSpecific = String(
      env?.[stage === 'pickup' ? 'RIDE_DEV_PICKUP_OTP' : 'RIDE_DEV_DROP_OTP'] ?? '',
    ).trim();
    if (RIDE_OTP_PATTERN.test(stageSpecific)) return stageSpecific;
    const fixture = String(env?.RIDE_DEV_OTP_CODE ?? '').trim();
    if (RIDE_OTP_PATTERN.test(fixture)) return fixture;
    return '1234';
  }
  // Production: random 4-digit code using CSPRNG.
  return String(randomInt(1000, 10000));
}

export function validateRideOtpCode(otp: unknown): string {
  const value = String(otp ?? '').trim();
  if (!RIDE_OTP_PATTERN.test(value)) {
    throw new BadRequestException('otp must be a 4-6 digit numeric code');
  }
  return value;
}

export function hashRideOtp(
  input: { companyId: string; rideId: string; stage: RideOtpStage | string; otp: string },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const stage = normalizeStage(input.stage);
  const companyId = String(input.companyId || '').trim();
  const rideId = String(input.rideId || '').trim();
  if (!companyId || !rideId) throw new BadRequestException('companyId and rideId are required for ride OTP');
  return createHmac('sha256', resolveRideOtpSecret(env))
    .update(`${companyId}|${rideId}|${stage}|${String(input.otp)}`)
    .digest('hex');
}

export function verifyRideOtpHash(
  input: { companyId: string; rideId: string; stage: RideOtpStage | string; otp: string },
  expectedHash: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expectedHex = String(expectedHash || '').trim();
  if (!/^[a-f0-9]{64}$/i.test(expectedHex)) return false;
  const expected = Buffer.from(hashRideOtp(input, env), 'hex');
  const provided = Buffer.from(expectedHex, 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
