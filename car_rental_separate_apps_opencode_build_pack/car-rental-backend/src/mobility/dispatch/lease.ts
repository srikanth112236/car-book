import { randomBytes } from 'crypto';

/**
 * Shared assignment lease primitives (Phase 2.1).
 * Extracted defaults/semantics from delivery dispatch-accept: random lease token,
 * issued/expires timestamps and pure validation helpers.
 */
export const DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS = 3600;
export const MIN_ASSIGNMENT_LEASE_TTL_SECONDS = 60;
export const MAX_ASSIGNMENT_LEASE_TTL_SECONDS = 86400;

export interface LeaseTtlConfig {
  envKey: string;
  defaultSeconds?: number;
  minSeconds?: number;
  maxSeconds?: number;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveLeaseTtlSeconds(
  env: NodeJS.ProcessEnv = process.env,
  override: number | undefined,
  config: LeaseTtlConfig,
): number {
  const fallback = config.defaultSeconds ?? DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS;
  const min = config.minSeconds ?? MIN_ASSIGNMENT_LEASE_TTL_SECONDS;
  const max = config.maxSeconds ?? MAX_ASSIGNMENT_LEASE_TTL_SECONDS;
  const raw = override !== undefined ? Number(override) : parseEnvNumber(env?.[config.envKey], fallback);
  return clampNumber(raw, min, max);
}

export interface AssignmentLease {
  token: string;
  issuedAt: Date;
  expiresAt: Date;
  ttlSeconds: number;
}

export interface AssignmentLeaseOptions {
  ttlSeconds: number;
  now?: Date;
  tokenPrefix?: string;
  tokenBytes?: number;
}

export function createAssignmentLease(options: AssignmentLeaseOptions): AssignmentLease {
  const now = options.now instanceof Date ? options.now : new Date();
  const ttl = Math.max(1, Math.trunc(Number(options.ttlSeconds) || 0));
  const prefix = options.tokenPrefix ?? 'lease_';
  const bytes = Math.max(8, Math.min(64, options.tokenBytes ?? 24));
  return {
    token: `${prefix}${randomBytes(bytes).toString('hex')}`,
    issuedAt: now,
    expiresAt: new Date(now.getTime() + ttl * 1000),
    ttlSeconds: ttl,
  };
}

export interface AssignmentLeaseValidationInput {
  active: boolean;
  leaseToken?: string | null;
  expectedToken?: string | null;
  leaseIssuedAt?: Date | string | null;
  leaseExpiresAt?: Date | string | null;
  leaseRevokedAt?: Date | string | null;
  now?: Date;
}

export interface AssignmentLeaseValidationResult {
  valid: boolean;
  reason?: 'INACTIVE' | 'REVOKED' | 'TOKEN_MISMATCH' | 'NOT_STARTED' | 'EXPIRED';
}

export function validateAssignmentLease(input: AssignmentLeaseValidationInput): AssignmentLeaseValidationResult {
  if (!input.active) return { valid: false, reason: 'INACTIVE' };
  if (input.leaseRevokedAt) return { valid: false, reason: 'REVOKED' };
  if (!input.leaseToken || (input.expectedToken && String(input.leaseToken) !== String(input.expectedToken))) {
    return { valid: false, reason: 'TOKEN_MISMATCH' };
  }
  const now = input.now instanceof Date ? input.now : new Date();
  if (input.leaseIssuedAt) {
    const issued = input.leaseIssuedAt instanceof Date ? input.leaseIssuedAt : new Date(String(input.leaseIssuedAt));
    if (Number.isFinite(issued.getTime()) && issued.getTime() > now.getTime()) {
      return { valid: false, reason: 'NOT_STARTED' };
    }
  }
  if (input.leaseExpiresAt) {
    const expires = input.leaseExpiresAt instanceof Date ? input.leaseExpiresAt : new Date(String(input.leaseExpiresAt));
    if (!Number.isFinite(expires.getTime()) || expires.getTime() <= now.getTime()) {
      return { valid: false, reason: 'EXPIRED' };
    }
  }
  return { valid: true };
}

export function revokeAssignmentLease(
  existing: { leaseToken?: string | null; leaseIssuedAt?: Date | null; leaseExpiresAt?: Date | null },
  now: Date = new Date(),
  reason?: string,
): { leaseRevokedAt: Date; leaseRevokeReason?: string; leaseToken: string | null; leaseExpiresAt: Date | null } {
  return {
    leaseRevokedAt: now,
    ...(reason ? { leaseRevokeReason: String(reason) } : {}),
    leaseToken: null,
    leaseExpiresAt: null,
  };
}
