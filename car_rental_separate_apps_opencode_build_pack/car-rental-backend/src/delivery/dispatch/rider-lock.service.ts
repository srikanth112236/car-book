import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../../redis/redis.service';

/**
 * Redis rider accept lock (Chunk 3.5, Plan Section 7.4 Layer 2).
 *
 * Uses `SET lock:rider:{riderId} <jobId>:<token> PX <ttlMs> NX` so concurrent
 * accepts for the same rider serialise across API replicas. When Redis is not
 * configured/ready (local dev, tests) it degrades to an in-process lease map;
 * cross-process safety is still enforced by MongoDB transactions and the
 * unique partial active-assignment indexes.
 */

export const RIDER_LOCK_KEY_PREFIX = 'lock:rider:';
export const DEFAULT_ACCEPT_LOCK_TTL_MS = 5000;
export const MIN_ACCEPT_LOCK_TTL_MS = 500;
export const MAX_ACCEPT_LOCK_TTL_MS = 60000;
export const DEFAULT_ACCEPT_LOCK_WAIT_MS = 1500;
export const MIN_ACCEPT_LOCK_WAIT_MS = 0;
export const MAX_ACCEPT_LOCK_WAIT_MS = 10000;
export const DEFAULT_ACCEPT_LOCK_POLL_MS = 20;
export const MIN_ACCEPT_LOCK_POLL_MS = 5;
export const MAX_ACCEPT_LOCK_POLL_MS = 250;

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveAcceptLockTtlMs(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  const raw = override !== undefined ? Number(override) : parseEnvNumber(env.DELIVERY_ACCEPT_LOCK_TTL_MS, DEFAULT_ACCEPT_LOCK_TTL_MS);
  return clampNumber(raw, MIN_ACCEPT_LOCK_TTL_MS, MAX_ACCEPT_LOCK_TTL_MS);
}

export function resolveAcceptLockWaitMs(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  const raw = override !== undefined ? Number(override) : parseEnvNumber(env.DELIVERY_ACCEPT_LOCK_WAIT_MS, DEFAULT_ACCEPT_LOCK_WAIT_MS);
  return clampNumber(raw, MIN_ACCEPT_LOCK_WAIT_MS, MAX_ACCEPT_LOCK_WAIT_MS);
}

export function resolveAcceptLockPollMs(override?: number): number {
  const raw = override !== undefined ? Number(override) : DEFAULT_ACCEPT_LOCK_POLL_MS;
  return clampNumber(raw, MIN_ACCEPT_LOCK_POLL_MS, MAX_ACCEPT_LOCK_POLL_MS);
}

export function riderLockKey(riderId: string): string {
  const id = String(riderId || '').trim();
  if (!id) throw new BadRequestException('riderId is required for rider lock');
  return `${RIDER_LOCK_KEY_PREFIX}${id}`;
}

export interface RiderLockOptions {
  jobId: string;
  ttlMs?: number;
  waitMs?: number;
  pollMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RiderLockHandle {
  key: string;
  riderId: string;
  jobId: string;
  token: string;
  value: string;
  mode: 'redis' | 'memory';
  acquiredAt: number;
}

interface MemoryLockEntry {
  token: string;
  jobId: string;
  value: string;
  expiresAt: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(1, ms)));
}

const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

@Injectable()
export class RiderLockService {
  private readonly memoryLocks = new Map<string, MemoryLockEntry>();

  constructor(@Optional() private readonly redis?: RedisService) {}

  private getRedisClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  private tryMemoryAcquire(
    key: string,
    riderId: string,
    jobId: string,
    token: string,
    value: string,
    ttlMs: number,
    nowMs: number,
  ): RiderLockHandle | null {
    const existing = this.memoryLocks.get(key);
    if (existing && existing.expiresAt > nowMs) return null;
    if (existing) this.memoryLocks.delete(key);
    this.memoryLocks.set(key, {
      token,
      jobId,
      value,
      expiresAt: nowMs + ttlMs,
    });
    return {
      key,
      riderId,
      jobId,
      token,
      value,
      mode: 'memory',
      acquiredAt: nowMs,
    };
  }

  /**
   * Acquire the rider accept lock. Returns null when the lock stays busy for
   * the whole wait budget. Uses Redis SET NX PX when available, else memory.
   */
  async acquire(riderId: string, options: RiderLockOptions): Promise<RiderLockHandle | null> {
    const rid = String(riderId || '').trim();
    if (!rid) throw new BadRequestException('riderId is required');
    const jobId = String(options?.jobId || '').trim();
    if (!jobId) throw new BadRequestException('jobId is required for rider lock');
    const env = options.env ?? process.env;
    const ttlMs = resolveAcceptLockTtlMs(env, options.ttlMs);
    const waitMs = resolveAcceptLockWaitMs(env, options.waitMs);
    const pollMs = resolveAcceptLockPollMs(options.pollMs);
    const key = riderLockKey(rid);
    const deadline = Date.now() + waitMs;

    for (;;) {
      const token = randomUUID();
      const value = `${jobId}:${token}`;
      const client = this.getRedisClient();
      if (client) {
        try {
          const result = await client.set(key, value, 'PX', ttlMs, 'NX');
          if (result === 'OK') {
            return {
              key,
              riderId: rid,
              jobId,
              token,
              value,
              mode: 'redis',
              acquiredAt: Date.now(),
            };
          }
        } catch {
          // Redis became unavailable mid-acquire: fall back to the in-process lock.
          const handle = this.tryMemoryAcquire(key, rid, jobId, token, value, ttlMs, Date.now());
          if (handle) return handle;
        }
      } else {
        const handle = this.tryMemoryAcquire(key, rid, jobId, token, value, ttlMs, Date.now());
        if (handle) return handle;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await sleep(Math.min(pollMs, remaining));
    }
  }

  /** Release only if this handle still owns the lock (token/value match). */
  async release(handle: RiderLockHandle | null | undefined): Promise<void> {
    if (!handle) return;
    if (handle.mode === 'memory') {
      const existing = this.memoryLocks.get(handle.key);
      if (existing && existing.token === handle.token) {
        this.memoryLocks.delete(handle.key);
      }
      return;
    }
    const client = this.getRedisClient();
    if (!client) return;
    try {
      if (typeof client.eval === 'function') {
        await client.eval(RELEASE_SCRIPT, 1, handle.key, handle.value);
      } else {
        const current = await client.get(handle.key);
        if (current === handle.value) await client.del(handle.key);
      }
    } catch {
      /* best-effort release; TTL expires the lock automatically */
    }
  }
}
