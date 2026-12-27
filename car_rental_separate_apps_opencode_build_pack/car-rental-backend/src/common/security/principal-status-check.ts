import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Types, type Connection } from 'mongoose';

const CACHE_TTL_MS = 15_000;
const INACTIVE_RIDER_STATUSES = new Set([
  'suspended',
  'blocked',
  'inactive',
  'deactivated',
  'banned',
  'rejected',
]);

interface CachedPrincipalState {
  expiresAt: number;
  active: boolean;
  suspended?: boolean;
  tokenVersion: number | null;
}

const principalCache = new Map<string, CachedPrincipalState>();

interface RedisCacheLike {
  del: (key: string) => Promise<unknown>;
  publish?: (channel: string, message: string) => Promise<unknown>;
}

let principalRedisClient: RedisCacheLike | null = null;

/**
 * Optionally attach a Redis client so `invalidatePrincipalCache()` can evict
 * cached revocation/status entries across nodes (best-effort, non-breaking).
 */
export function registerPrincipalCacheRedisClient(client: RedisCacheLike | null | undefined): void {
  principalRedisClient = client ?? null;
}

export const PRINCIPAL_CACHE_INVALIDATE_CHANNEL = 'principal_cache:invalidate';

/** Remove a single key (or all keys for `'*'`) from the local status cache. */
export function applyPrincipalCacheInvalidation(cacheKey: string): void {
  const key = String(cacheKey || '').trim();
  if (!key) return;
  if (key === '*') {
    principalCache.clear();
    return;
  }
  principalCache.delete(key);
}

interface RedisSubscriberLike {
  on: (event: string, listener: (channel: string, message: string) => void) => unknown;
  subscribe?: (...channels: string[]) => Promise<unknown>;
}

/**
 * Subscribe a Redis pub/sub client to `principal_cache:invalidate` so
 * revocations and suspensions clear local caches immediately across nodes.
 */
export async function subscribePrincipalCacheInvalidation(
  subscriber: RedisSubscriberLike | null | undefined,
): Promise<void> {
  if (!subscriber) return;
  subscriber.on('message', (channel: string, message: string) => {
    if (channel === PRINCIPAL_CACHE_INVALIDATE_CHANNEL) {
      applyPrincipalCacheInvalidation(message);
    }
  });
  if (typeof subscriber.subscribe === 'function') {
    await subscriber.subscribe(PRINCIPAL_CACHE_INVALIDATE_CHANNEL).catch(() => null);
  }
}

/**
 * Immediately evict a user or rider entry from the local status cache and
 * best-effort clear/publish the corresponding Redis key when registered.
 */
export async function invalidatePrincipalCache(
  kind: 'user' | 'rider',
  id: string,
  companyId?: string,
): Promise<void> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  const cacheKey =
    kind === 'rider' && companyId
      ? `rider:${String(companyId).trim()}:${cleanId}`
      : `${kind}:${cleanId}`;
  principalCache.delete(cacheKey);
  if (kind === 'rider' && !companyId) {
    for (const key of principalCache.keys()) {
      if (key.startsWith('rider:') && key.endsWith(`:${cleanId}`)) {
        principalCache.delete(key);
      }
    }
  }
  if (principalRedisClient) {
    const redisKey = `principal_cache:${cacheKey}`;
    await principalRedisClient.del(redisKey).catch(() => null);
    if (typeof principalRedisClient.publish === 'function') {
      await principalRedisClient
        .publish('principal_cache:invalidate', cacheKey)
        .catch(() => null);
    }
  }
}

/**
 * Resolve the JWT access verification secret.
 * Fails closed in production when no secret is configured instead of falling
 * back to the development placeholder secret.
 */
export function resolveJwtAccessSecret(config?: ConfigService): string {
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const configured =
    config?.get<string>('app.jwtAccessSecret') || process.env.JWT_ACCESS_SECRET;
  if (configured && String(configured).trim()) {
    return String(configured).trim();
  }
  if (isProd) {
    throw new UnauthorizedException('JWT access secret is not configured');
  }
  return 'wheelhouse-dev-secret-change-me';
}

function getCached(key: string): CachedPrincipalState | null {
  const entry = principalCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    principalCache.delete(key);
    return null;
  }
  return entry;
}

function setCached(key: string, value: Omit<CachedPrincipalState, 'expiresAt'>): void {
  if (principalCache.size > 5_000) {
    principalCache.clear();
  }
  principalCache.set(key, { ...value, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * Verify that a rider principal is not suspended/inactive and that its token
 * version matches the persisted record (when present). Uses a short 15s TTL
 * cache to avoid adding per-request DB load.
 */
export async function assertRiderPrincipalActive(
  connection: Connection | undefined,
  opts: { companyId: string; riderId: string; payload: any },
): Promise<void> {
  if (!connection) return;
  const cacheKey = `rider:${opts.companyId}:${opts.riderId}`;
  let state = getCached(cacheKey);
  if (!state) {
    const rider: any = await connection
      .collection('riders')
      .findOne(
        { companyId: opts.companyId, riderId: opts.riderId },
        { projection: { status: 1, suspended: 1, tokenVersion: 1 } },
      );
    if (!rider) {
      throw new UnauthorizedException('Rider account not found or deactivated');
    }
    const status = String(rider.status || '').trim().toLowerCase();
    const suspended = rider.suspended === true || status === 'suspended';
    const active = !suspended && !INACTIVE_RIDER_STATUSES.has(status);
    const tokenVersion = typeof rider.tokenVersion === 'number' ? rider.tokenVersion : null;
    state = { active, suspended, tokenVersion, expiresAt: 0 };
    setCached(cacheKey, { active, suspended, tokenVersion });
  }
  if (!state.active) {
    throw new ForbiddenException(
      state.suspended ? 'Rider account is suspended' : 'Rider account is inactive',
    );
  }
  if (typeof state.tokenVersion === 'number') {
    const claimTv = typeof opts.payload?.tv === 'number' ? opts.payload.tv : 0;
    if (claimTv !== state.tokenVersion) {
      throw new UnauthorizedException('Token revoked');
    }
  }
}

/**
 * Verify that a customer/user principal is active and that its tokenVersion
 * matches the persisted user record (treating a missing `tv` claim as 0).
 */
export async function assertUserPrincipalActive(
  connection: Connection | undefined,
  opts: { userId?: string; payload: any },
): Promise<void> {
  if (!connection || !opts.userId) return;
  const cacheKey = `user:${opts.userId}`;
  let state = getCached(cacheKey);
  if (!state) {
    const idFilter = Types.ObjectId.isValid(opts.userId)
      ? { _id: new Types.ObjectId(opts.userId) }
      : { _id: opts.userId as any };
    const user: any = await connection
      .collection('users')
      .findOne(idFilter, { projection: { status: 1, tokenVersion: 1 } });
    if (!user) {
      throw new UnauthorizedException('User inactive');
    }
    const active = String(user.status || '').trim().toLowerCase() === 'active';
    const tokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : null;
    state = { active, tokenVersion, expiresAt: 0 };
    setCached(cacheKey, { active, tokenVersion });
  }
  if (!state.active) {
    throw new UnauthorizedException('User inactive');
  }
  if (typeof state.tokenVersion === 'number') {
    const claimTv = typeof opts.payload?.tv === 'number' ? opts.payload.tv : 0;
    if (claimTv !== state.tokenVersion) {
      throw new UnauthorizedException('Token revoked');
    }
  }
}
