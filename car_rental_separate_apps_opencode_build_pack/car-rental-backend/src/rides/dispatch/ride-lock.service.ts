import { Optional } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import {
  AcceptLockService,
  buildAcceptLockKey,
  resolveLockDurationMs,
  type AcceptLockConfig,
  type AcceptLockHandle,
} from '../../mobility/dispatch/accept-lock';

/**
 * Local Rides accept lock adapter over shared mobility AcceptLockService
 * (Phase 2.3). Uses the same rider lock namespace as delivery so one driver
 * cannot race a ride accept and a delivery accept simultaneously.
 */
export const RIDE_ACCEPT_LOCK_KEY_PREFIX = 'lock:rider:';
export const DEFAULT_RIDE_ACCEPT_LOCK_TTL_MS = 5000;
export const MIN_RIDE_ACCEPT_LOCK_TTL_MS = 500;
export const MAX_RIDE_ACCEPT_LOCK_TTL_MS = 60000;
export const DEFAULT_RIDE_ACCEPT_LOCK_WAIT_MS = 1500;
export const MIN_RIDE_ACCEPT_LOCK_WAIT_MS = 0;
export const MAX_RIDE_ACCEPT_LOCK_WAIT_MS = 10000;
export const DEFAULT_RIDE_ACCEPT_LOCK_POLL_MS = 20;
export const MIN_RIDE_ACCEPT_LOCK_POLL_MS = 5;
export const MAX_RIDE_ACCEPT_LOCK_POLL_MS = 250;

export const RIDE_LOCK_CONFIG: AcceptLockConfig = {
  keyPrefix: RIDE_ACCEPT_LOCK_KEY_PREFIX,
  subjectLabel: 'riderId',
  ttlEnvKey: 'RIDE_ACCEPT_LOCK_TTL_MS',
  waitEnvKey: 'RIDE_ACCEPT_LOCK_WAIT_MS',
  defaultTtlMs: DEFAULT_RIDE_ACCEPT_LOCK_TTL_MS,
  minTtlMs: MIN_RIDE_ACCEPT_LOCK_TTL_MS,
  maxTtlMs: MAX_RIDE_ACCEPT_LOCK_TTL_MS,
  defaultWaitMs: DEFAULT_RIDE_ACCEPT_LOCK_WAIT_MS,
  minWaitMs: MIN_RIDE_ACCEPT_LOCK_WAIT_MS,
  maxWaitMs: MAX_RIDE_ACCEPT_LOCK_WAIT_MS,
  defaultPollMs: DEFAULT_RIDE_ACCEPT_LOCK_POLL_MS,
  minPollMs: MIN_RIDE_ACCEPT_LOCK_POLL_MS,
  maxPollMs: MAX_RIDE_ACCEPT_LOCK_POLL_MS,
};

export function resolveRideAcceptLockTtlMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  return resolveLockDurationMs(
    env,
    RIDE_LOCK_CONFIG.ttlEnvKey,
    override,
    DEFAULT_RIDE_ACCEPT_LOCK_TTL_MS,
    MIN_RIDE_ACCEPT_LOCK_TTL_MS,
    MAX_RIDE_ACCEPT_LOCK_TTL_MS,
  );
}

export function resolveRideAcceptLockWaitMs(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  return resolveLockDurationMs(
    env,
    RIDE_LOCK_CONFIG.waitEnvKey,
    override,
    DEFAULT_RIDE_ACCEPT_LOCK_WAIT_MS,
    MIN_RIDE_ACCEPT_LOCK_WAIT_MS,
    MAX_RIDE_ACCEPT_LOCK_WAIT_MS,
  );
}

export function resolveRideAcceptLockPollMs(override?: number): number {
  return resolveLockDurationMs(
    {},
    RIDE_LOCK_CONFIG.waitEnvKey,
    override,
    DEFAULT_RIDE_ACCEPT_LOCK_POLL_MS,
    MIN_RIDE_ACCEPT_LOCK_POLL_MS,
    MAX_RIDE_ACCEPT_LOCK_POLL_MS,
  );
}

export function rideAcceptLockKey(riderId: string): string {
  return buildAcceptLockKey(RIDE_ACCEPT_LOCK_KEY_PREFIX, riderId, 'riderId');
}

@Injectable()
export class RideRiderLockService extends AcceptLockService {
  constructor(@Optional() redis?: RedisService) {
    super(redis, RIDE_LOCK_CONFIG);
  }

  acquireRide(riderId: string, options: { jobId: string; ttlMs?: number; waitMs?: number; pollMs?: number; env?: NodeJS.ProcessEnv }): Promise<AcceptLockHandle | null> {
    return this.acquire(riderId, options);
  }
}
