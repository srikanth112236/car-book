import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DELIVERY_OTP_PATTERN } from '../contracts/common.dto';

/**
 * Delivery handover OTP rules (Chunk 5.8).
 *
 * Pickup/drop handover OTPs are generated when a job is created and stored
 * only as keyed HMAC-SHA256 hashes on `deliveryjobs` / `deliverystops`.
 * Raw OTPs are never persisted, logged or audited. In dev/staging the fixture
 * code is `DELIVERY_DEV_JOB_OTP_CODE` (default 123456); production generates a
 * random 4-digit code and fails closed if no OTP secret is configured.
 */

export const DELIVERY_JOB_OTP_DEFAULT_TTL_SECONDS = 24 * 3600;
export const DELIVERY_JOB_OTP_MIN_TTL_SECONDS = 300;
export const DELIVERY_JOB_OTP_MAX_TTL_SECONDS = 72 * 3600;
export const DELIVERY_JOB_OTP_DEFAULT_MAX_ATTEMPTS = 5;
export const DELIVERY_JOB_OTP_MIN_MAX_ATTEMPTS = 3;
export const DELIVERY_JOB_OTP_MAX_MAX_ATTEMPTS = 10;
export const DELIVERY_JOB_OTP_DEFAULT_RESEND_COOLDOWN_SEC = 30;
export const DELIVERY_JOB_OTP_MIN_RESEND_COOLDOWN_SEC = 10;
export const DELIVERY_JOB_OTP_MAX_RESEND_COOLDOWN_SEC = 300;
export const DELIVERY_JOB_OTP_DEFAULT_MAX_RESENDS = 5;
export const DELIVERY_JOB_OTP_MIN_MAX_RESENDS = 1;
export const DELIVERY_JOB_OTP_MAX_MAX_RESENDS = 20;

export type DeliveryJobOtpStage = 'pickup' | 'drop' | 'rto';
export type DeliveryJobOtpChannel = 'sms' | 'whatsapp';

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function isDeliveryJobOtpProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function resolveDeliveryJobOtpTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_JOB_OTP_TTL_SEC', DELIVERY_JOB_OTP_DEFAULT_TTL_SECONDS),
    DELIVERY_JOB_OTP_MIN_TTL_SECONDS,
    DELIVERY_JOB_OTP_MAX_TTL_SECONDS,
  );
}

export function resolveDeliveryJobOtpMaxAttempts(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_JOB_OTP_MAX_ATTEMPTS', DELIVERY_JOB_OTP_DEFAULT_MAX_ATTEMPTS),
    DELIVERY_JOB_OTP_MIN_MAX_ATTEMPTS,
    DELIVERY_JOB_OTP_MAX_MAX_ATTEMPTS,
  );
}

/** Resend cooldown in seconds between handover OTP sends for the same job+stage. */
export function resolveDeliveryJobOtpResendCooldownSec(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC', DELIVERY_JOB_OTP_DEFAULT_RESEND_COOLDOWN_SEC),
    DELIVERY_JOB_OTP_MIN_RESEND_COOLDOWN_SEC,
    DELIVERY_JOB_OTP_MAX_RESEND_COOLDOWN_SEC,
  );
}

/** Maximum number of manual resends allowed per job+stage. */
export function resolveDeliveryJobOtpMaxResends(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_JOB_OTP_MAX_RESENDS', DELIVERY_JOB_OTP_DEFAULT_MAX_RESENDS),
    DELIVERY_JOB_OTP_MIN_MAX_RESENDS,
    DELIVERY_JOB_OTP_MAX_MAX_RESENDS,
  );
}

/** Per-channel delivery adapter selection: SMS (default) or WhatsApp. */
export function normalizeDeliveryJobOtpChannel(
  value: unknown,
  fallback: DeliveryJobOtpChannel = 'sms',
): DeliveryJobOtpChannel {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'sms' || normalized === 'whatsapp') return normalized;
  throw new BadRequestException('channel must be sms or whatsapp');
}

/** Keyed handover-OTP secret; production fails closed when unset. */
export function resolveDeliveryJobOtpSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured =
    env?.DELIVERY_JOB_OTP_SECRET ||
    env?.DELIVERY_RIDER_OTP_SECRET ||
    env?.DELIVERY_QUOTE_SECRET ||
    env?.DELIVERY_TRACKING_SECRET ||
    env?.JWT_ACCESS_SECRET;
  if (configured) return String(configured);
  if (isDeliveryJobOtpProduction(env)) {
    throw new ServiceUnavailableException('DELIVERY_JOB_OTP_SECRET is not configured');
  }
  return 'dev-delivery-job-otp-secret';
}

export function generateDeliveryJobOtp(env: NodeJS.ProcessEnv = process.env): string {
  if (isDeliveryJobOtpProduction(env)) {
    return String(randomInt(1000, 10000));
  }
  const fixture = String(env?.DELIVERY_DEV_JOB_OTP_CODE ?? '').trim();
  if (DELIVERY_OTP_PATTERN.test(fixture)) return fixture;
  return '123456';
}

export function validateDeliveryJobOtpCode(otp: unknown): string {
  const value = String(otp ?? '').trim();
  if (!DELIVERY_OTP_PATTERN.test(value)) {
    throw new BadRequestException('otp must be a 4-6 digit numeric code');
  }
  return value;
}

export function hashDeliveryJobOtp(
  input: { companyId: string; jobId: string; stage: DeliveryJobOtpStage; otp: string },
  env: NodeJS.ProcessEnv = process.env,
): string {
  return createHmac('sha256', resolveDeliveryJobOtpSecret(env))
    .update(`${input.companyId}|${input.jobId}|${input.stage}|${String(input.otp)}`)
    .digest('hex');
}

export function verifyDeliveryJobOtpHash(
  input: { companyId: string; jobId: string; stage: DeliveryJobOtpStage; otp: string },
  expectedHash: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expectedHex = String(expectedHash || '').trim();
  if (!/^[a-f0-9]{64}$/i.test(expectedHex)) return false;
  const expected = Buffer.from(hashDeliveryJobOtp(input, env), 'hex');
  const provided = Buffer.from(expectedHex, 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
