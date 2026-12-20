import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import {
  AcceptLockService,
  buildAcceptLockKey,
  resolveLockDurationMs,
  type AcceptLockConfig,
  type AcceptLockHandle,
} from '../../mobility/dispatch/accept-lock';

/**
 * Redis rider accept lock (Chunk 3.5, Plan Section 7.4 Layer 2) - now a thin
 * adapter over the shared mobility AcceptLockService (Phase 2.1) preserving
 * the delivery API, key format (`lock:rider:{riderId}`), env keys and defaults.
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

const DELIVERY_LOCK_CONFIG: AcceptLockConfig = {
  keyPrefix: RIDER_LOCK_KEY_PREFIX,
  subjectLabel: 'riderId',
  ttlEnvKey: 'DELIVERY_ACCEPT_LOCK_TTL_MS',
  waitEnvKey: 'DELIVERY_ACCEPT_LOCK_WAIT_MS',
  defaultTtlMs: DEFAULT_ACCEPT_LOCK_TTL_MS,
  minTtlMs: MIN_ACCEPT_LOCK_TTL_MS,
  maxTtlMs: MAX_ACCEPT_LOCK_TTL_MS,
  defaultWaitMs: DEFAULT_ACCEPT_LOCK_WAIT_MS,
  minWaitMs: MIN_ACCEPT_LOCK_WAIT_MS,
  maxWaitMs: MAX_ACCEPT_LOCK_WAIT_MS,
  defaultPollMs: DEFAULT_ACCEPT_LOCK_POLL_MS,
  minPollMs: MIN_ACCEPT_LOCK_POLL_MS,
  maxPollMs: MAX_ACCEPT_LOCK_POLL_MS,
};

export function resolveAcceptLockTtlMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  return resolveLockDurationMs(
    env,
    DELIVERY_LOCK_CONFIG.ttlEnvKey,
    override,
    DEFAULT_ACCEPT_LOCK_TTL_MS,
    MIN_ACCEPT_LOCK_TTL_MS,
    MAX_ACCEPT_LOCK_TTL_MS,
  );
}

export function resolveAcceptLockWaitMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  return resolveLockDurationMs(
    env,
    DELIVERY_LOCK_CONFIG.waitEnvKey,
    override,
    DEFAULT_ACCEPT_LOCK_WAIT_MS,
    MIN_ACCEPT_LOCK_WAIT_MS,
    MAX_ACCEPT_LOCK_WAIT_MS,
  );
}

export function resolveAcceptLockPollMs(override?: number): number {
  return resolveLockDurationMs(
    {},
    DELIVERY_LOCK_CONFIG.waitEnvKey,
    override,
    DEFAULT_ACCEPT_LOCK_POLL_MS,
    MIN_ACCEPT_LOCK_POLL_MS,
    MAX_ACCEPT_LOCK_POLL_MS,
  );
}

export function riderLockKey(riderId: string): string {
  try {
    return buildAcceptLockKey(RIDER_LOCK_KEY_PREFIX, riderId, 'riderId');
  } catch {
    throw new BadRequestException('riderId is required for rider lock');
  }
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

function toRiderHandle(handle: AcceptLockHandle | null): RiderLockHandle | null {
  if (!handle) return null;
  return {
    key: handle.key,
    riderId: handle.subjectId,
    jobId: handle.jobId,
    token: handle.token,
    value: handle.value,
    mode: handle.mode,
    acquiredAt: handle.acquiredAt,
  };
}

@Injectable()
export class RiderLockService {
  private readonly core: AcceptLockService;

  constructor(@Optional() private readonly redis?: RedisService) {
    this.core = new AcceptLockService(redis, DELIVERY_LOCK_CONFIG);
  }

  async acquire(riderId: string, options: RiderLockOptions): Promise<RiderLockHandle | null> {
    try {
      const handle = await this.core.acquire(riderId, options);
      return toRiderHandle(handle);
    } catch (error) {
      if (error instanceof BadRequestException) {
        const message = String((error.getResponse() as any)?.message || error.message || '');
        if (message.includes('subjectId')) {
          throw new BadRequestException(message.replace(/subjectId/g, 'riderId'));
        }
      }
      throw error;
    }
  }

  async release(handle: RiderLockHandle | null | undefined): Promise<void> {
    if (!handle) return;
    await this.core.release({
      key: handle.key,
      token: handle.token,
      value: handle.value,
      mode: handle.mode,
    });
  }
}
