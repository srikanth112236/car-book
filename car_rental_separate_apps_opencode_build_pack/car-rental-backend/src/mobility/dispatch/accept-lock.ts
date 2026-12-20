import { BadRequestException, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../../redis/redis.service';

/**
 * Shared distributed accept lock (Phase 2.1) - extracted from delivery
 * RiderLockService. Redis `SET key value PX ttl NX` with token-checked release
 * and an in-process memory fallback when Redis is unavailable.
 */
export interface AcceptLockConfig {
  keyPrefix: string;
  subjectLabel?: string;
  ttlEnvKey: string;
  waitEnvKey: string;
  defaultTtlMs: number;
  minTtlMs: number;
  maxTtlMs: number;
  defaultWaitMs: number;
  minWaitMs: number;
  maxWaitMs: number;
  defaultPollMs: number;
  minPollMs: number;
  maxPollMs: number;
}

export interface AcceptLockOptions {
  jobId: string;
  ttlMs?: number;
  waitMs?: number;
  pollMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface AcceptLockHandle {
  key: string;
  subjectId: string;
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

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveLockDurationMs(
  env: NodeJS.ProcessEnv,
  envKey: string,
  override: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = override !== undefined ? Number(override) : parseEnvNumber(env?.[envKey], fallback);
  return clampNumber(raw, min, max);
}

export function buildAcceptLockKey(prefix: string, subjectId: string, label = 'subjectId'): string {
  const id = String(subjectId || '').trim();
  if (!id) throw new BadRequestException(`${label} is required for lock`);
  return `${prefix}${id}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(1, ms)));
}

const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export class AcceptLockService {
  private readonly memoryLocks = new Map<string, MemoryLockEntry>();

  constructor(
    @Optional() private readonly redis: RedisService | undefined,
    private readonly config: AcceptLockConfig,
  ) {}

  resolveTtlMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
    return resolveLockDurationMs(
      env,
      this.config.ttlEnvKey,
      override,
      this.config.defaultTtlMs,
      this.config.minTtlMs,
      this.config.maxTtlMs,
    );
  }

  resolveWaitMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
    return resolveLockDurationMs(
      env,
      this.config.waitEnvKey,
      override,
      this.config.defaultWaitMs,
      this.config.minWaitMs,
      this.config.maxWaitMs,
    );
  }

  resolvePollMs(override?: number): number {
    return resolveLockDurationMs({}, this.config.waitEnvKey, override, this.config.defaultPollMs, this.config.minPollMs, this.config.maxPollMs);
  }

  keyFor(subjectId: string): string {
    return buildAcceptLockKey(this.config.keyPrefix, subjectId, this.config.subjectLabel ?? 'subjectId');
  }

  private getRedisClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  private tryMemoryAcquire(
    key: string,
    subjectId: string,
    jobId: string,
    token: string,
    value: string,
    ttlMs: number,
    nowMs: number,
  ): AcceptLockHandle | null {
    const existing = this.memoryLocks.get(key);
    if (existing && existing.expiresAt > nowMs) return null;
    if (existing) this.memoryLocks.delete(key);
    this.memoryLocks.set(key, { token, jobId, value, expiresAt: nowMs + ttlMs });
    return { key, subjectId, jobId, token, value, mode: 'memory', acquiredAt: nowMs };
  }

  async acquire(subjectId: string, options: AcceptLockOptions): Promise<AcceptLockHandle | null> {
    const sid = String(subjectId || '').trim();
    if (!sid) throw new BadRequestException(`${this.config.subjectLabel ?? 'subjectId'} is required`);
    const jobId = String(options?.jobId || '').trim();
    if (!jobId) throw new BadRequestException('jobId is required for lock');
    const env = options.env ?? process.env;
    const ttlMs = this.resolveTtlMs(env, options.ttlMs);
    const waitMs = this.resolveWaitMs(env, options.waitMs);
    const pollMs = this.resolvePollMs(options.pollMs);
    const key = this.keyFor(sid);
    const deadline = Date.now() + waitMs;

    for (;;) {
      const token = randomUUID();
      const value = `${jobId}:${token}`;
      const client = this.getRedisClient();
      if (client) {
        try {
          const result = await client.set(key, value, 'PX', ttlMs, 'NX');
          if (result === 'OK') {
            return { key, subjectId: sid, jobId, token, value, mode: 'redis', acquiredAt: Date.now() };
          }
        } catch {
          const handle = this.tryMemoryAcquire(key, sid, jobId, token, value, ttlMs, Date.now());
          if (handle) return handle;
        }
      } else {
        const handle = this.tryMemoryAcquire(key, sid, jobId, token, value, ttlMs, Date.now());
        if (handle) return handle;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await sleep(Math.min(pollMs, remaining));
    }
  }

  async release(handle: Pick<AcceptLockHandle, 'key' | 'token' | 'value' | 'mode'> | null | undefined): Promise<void> {
    if (!handle) return;
    if (handle.mode === 'memory') {
      const existing = this.memoryLocks.get(handle.key);
      if (existing && existing.token === handle.token) this.memoryLocks.delete(handle.key);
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
