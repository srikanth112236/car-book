import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { RIDES_IDEMPOTENCY_KEY_PATTERN } from '../contracts/ride-contract-headers';

/** Pure idempotency helpers for Local Rides (mirrors delivery idempotency semantics). */
export const RIDE_IDEMPOTENCY_KEY_ERROR =
  'Idempotency-Key header is required (8-128 chars: letters, digits, . _ : -)';

const KEY_RE = new RegExp(RIDES_IDEMPOTENCY_KEY_PATTERN);

export const RIDE_IDEMPOTENCY_DEFAULT_LEASE_SECONDS = 60;
export const RIDE_IDEMPOTENCY_MIN_LEASE_SECONDS = 5;
export const RIDE_IDEMPOTENCY_MAX_LEASE_SECONDS = 600;
export const RIDE_IDEMPOTENCY_DEFAULT_WAIT_MS = 3000;
export const RIDE_IDEMPOTENCY_MAX_WAIT_MS = 10_000;

function parseIntEnv(raw: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function resolveRideIdempotencyLeaseSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env?.RIDE_IDEMPOTENCY_LEASE_SECONDS, RIDE_IDEMPOTENCY_DEFAULT_LEASE_SECONDS),
    RIDE_IDEMPOTENCY_MIN_LEASE_SECONDS,
    RIDE_IDEMPOTENCY_MAX_LEASE_SECONDS,
  );
}

export function resolveRideIdempotencyWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env?.RIDE_IDEMPOTENCY_WAIT_MS, RIDE_IDEMPOTENCY_DEFAULT_WAIT_MS),
    0,
    RIDE_IDEMPOTENCY_MAX_WAIT_MS,
  );
}

export function normalizeRideIdempotencyKey(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || !KEY_RE.test(value)) throw new BadRequestException(RIDE_IDEMPOTENCY_KEY_ERROR);
  return value;
}

/** Deterministic JSON serialization (sorted keys, undefined omitted). */
export function stableRideStringify(value: any): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableRideStringify(item))).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined && typeof value[key] !== 'function')
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableRideStringify(value[key])}`).join(',')}}`;
}

export function hashRideRequestPayload(payload: unknown): string {
  return createHash('sha256').update(stableRideStringify(payload ?? null)).digest('hex');
}

export function hashRideIdempotencyKey(scope: string, key: string): string {
  return createHash('sha256').update(`${scope}:${key}`).digest('hex');
}

export function buildRideRequestScope(input: {
  method: string;
  path: string;
  companyId?: string;
  actorId?: string;
}): string {
  const method = String(input.method || 'POST').trim().toUpperCase();
  const rawPath = String(input.path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const bits = [`${method} ${rawPath}`];
  if (input.companyId) bits.push(`company:${String(input.companyId).trim()}`);
  if (input.actorId) bits.push(`actor:${String(input.actorId).trim()}`);
  return bits.join('|');
}

export function sanitizeRideIdempotencyBody(body: any): any {
  if (body === undefined || body === null) return null;
  try {
    return JSON.parse(JSON.stringify(body));
  } catch {
    return String(body);
  }
}
