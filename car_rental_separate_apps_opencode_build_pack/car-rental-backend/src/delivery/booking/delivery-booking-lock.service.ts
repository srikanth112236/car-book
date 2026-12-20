import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import { randomUUID } from 'crypto';
import { ClientSession, Model } from 'mongoose';
import { withTransaction } from '../../common/utils/transaction.util';
import { DeliveryBookingLock, DeliveryBookingLockDocument } from './schemas/delivery-booking-lock.schema';

export const DELIVERY_BOOKING_LOCK_DEFAULT_TTL_MS = 15_000;
export const DELIVERY_BOOKING_LOCK_MIN_TTL_MS = 1_000;
export const DELIVERY_BOOKING_LOCK_MAX_TTL_MS = 120_000;
export const DELIVERY_BOOKING_LOCK_DEFAULT_WAIT_MS = 5_000;
export const DELIVERY_BOOKING_LOCK_MAX_WAIT_MS = 30_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseIntEnv(raw: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveBookingLockTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_BOOKING_LOCK_TTL_MS, DELIVERY_BOOKING_LOCK_DEFAULT_TTL_MS),
    DELIVERY_BOOKING_LOCK_MIN_TTL_MS,
    DELIVERY_BOOKING_LOCK_MAX_TTL_MS,
  );
}

export function resolveBookingLockWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_BOOKING_LOCK_WAIT_MS, DELIVERY_BOOKING_LOCK_DEFAULT_WAIT_MS),
    0,
    DELIVERY_BOOKING_LOCK_MAX_WAIT_MS,
  );
}

export interface DeliveryBookingLockComponents {
  companyId: string;
  quoteId?: string;
  idempotencyKeyHash?: string;
  customerPhone?: string;
  slotId?: string;
  /** Extra deterministic suffix keys (prefixed with `booking:<companyId>:`). */
  extraKeys?: string[];
}

function normalizePhoneForLock(phone: string): string {
  return String(phone || '').replace(/[^\d+]/g, '');
}

/**
 * Deterministic, sorted, de-duplicated lock keys for a booking transaction.
 * Sorted acquisition avoids deadlocks; hashing keys/phoneness avoids PII.
 */
export function buildDeliveryBookingLockKeys(input: DeliveryBookingLockComponents): string[] {
  const companyId = String(input?.companyId || '').trim();
  if (!companyId) throw new BadRequestException('companyId is required for booking lock keys');
  const keys: string[] = [];
  const quoteId = String(input.quoteId || '').trim();
  if (quoteId) keys.push(`booking:quote:${companyId}:${quoteId}`);
  const idempotencyKeyHash = String(input.idempotencyKeyHash || '').trim();
  if (idempotencyKeyHash) keys.push(`booking:idem:${companyId}:${idempotencyKeyHash}`);
  const slotId = String(input.slotId || '').trim();
  if (slotId) keys.push(`booking:slot:${companyId}:${slotId}`);
  if (input.customerPhone) {
    const phone = normalizePhoneForLock(input.customerPhone);
    if (phone) {
      const phoneHash = crypto.createHash('sha256').update(phone).digest('hex').slice(0, 32);
      keys.push(`booking:customer:${companyId}:${phoneHash}`);
    }
  }
  for (const extra of input.extraKeys ?? []) {
    const value = String(extra || '').trim();
    if (value) keys.push(`booking:${companyId}:${value}`);
  }
  const uniqueSorted = [...new Set(keys)].sort();
  if (uniqueSorted.length === 0) {
    throw new BadRequestException(
      'At least one booking lock component (quoteId, idempotencyKeyHash, customerPhone, slotId or extraKeys) is required',
    );
  }
  return uniqueSorted;
}

export interface BookingLockOptions {
  ttlMs?: number;
  waitMs?: number;
  pollMs?: number;
  owner?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Atomic booking lock service (Chunk 2.6).
 *
 * Serialises booking transactions across API replicas using short-lived
 * MongoDB lease rows (`deliverybookinglocks`, unique `lockKey`). Locks are
 * always acquired in sorted key order and released in reverse order; leases
 * expire automatically if a process crashes. `withLockedTransaction` combines
 * the lock with the Mongo transaction helper so quote consumption + job/stop/
 * parcel creation + event/outbox writes run atomically (Chunk 2.7 booking).
 */
@Injectable()
export class DeliveryBookingLockService {
  /** Poll interval while waiting for a busy lock key. */
  protected pollIntervalMs = 25;

  constructor(
    @InjectModel(DeliveryBookingLock.name)
    private readonly locks: Model<DeliveryBookingLockDocument>,
  ) {}

  buildLockKeys(components: DeliveryBookingLockComponents): string[] {
    return buildDeliveryBookingLockKeys(components);
  }

  async withBookingLock<T>(
    components: DeliveryBookingLockComponents,
    fn: () => Promise<T>,
    opts: BookingLockOptions = {},
  ): Promise<T> {
    return this.withBookingLocks(buildDeliveryBookingLockKeys(components), fn, opts);
  }

  /**
   * Run a callback inside a MongoDB transaction on the lock model's DB
   * connection (direct callback with undefined session when unavailable).
   */
  async runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
    const db = (this.locks as any)?.db;
    if (!db || typeof db.admin !== 'function') return fn(undefined);
    return withTransaction(db, fn);
  }

  async withBookingLocks<T>(
    keys: string[],
    fn: () => Promise<T>,
    opts: BookingLockOptions = {},
  ): Promise<T> {
    const normalized = [...new Set((keys ?? []).map((key) => String(key || '').trim()).filter(Boolean))].sort();
    if (normalized.length === 0) throw new BadRequestException('At least one booking lock key is required');
    const ttlMs = clamp(
      Number(opts.ttlMs ?? resolveBookingLockTtlMs()),
      DELIVERY_BOOKING_LOCK_MIN_TTL_MS,
      DELIVERY_BOOKING_LOCK_MAX_TTL_MS,
    );
    const waitMs = clamp(
      Number(opts.waitMs ?? resolveBookingLockWaitMs()),
      0,
      DELIVERY_BOOKING_LOCK_MAX_WAIT_MS,
    );
    const pollMs = clamp(Number(opts.pollMs ?? this.pollIntervalMs), 5, 1000);
    const deadline = Date.now() + waitMs;
    const token = randomUUID();
    const acquired: string[] = [];

    try {
      for (const key of normalized) {
        let locked = false;
        while (!locked) {
          const now = new Date();
          try {
            const doc: any = await this.locks.findOneAndUpdate(
              {
                lockKey: key,
                $or: [
                  { leaseExpiresAt: { $lte: now } },
                  { leaseExpiresAt: { $exists: false } },
                  { leaseExpiresAt: null },
                ],
              },
              {
                $set: {
                  lockKey: key,
                  token,
                  ...(opts.owner ? { owner: String(opts.owner) } : {}),
                  leaseExpiresAt: new Date(now.getTime() + ttlMs),
                  acquiredAt: now,
                  releasedAt: null,
                },
              },
              { upsert: true, new: true },
            );
            if (doc?.token === token) locked = true;
          } catch (err: any) {
            // A concurrent upsert on the unique lockKey is expected when the
            // existing lease is still held: treat as busy and retry.
            if (err?.code !== 11000) throw err;
          }
          if (!locked) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              throw new ConflictException({
                code: 'BOOKING_LOCK_BUSY',
                message: `Booking lock busy for key '${key}' after waiting ${waitMs}ms`,
                statusCode: 409,
              });
            }
            await sleep(Math.min(pollMs, Math.max(1, remaining)));
          }
        }
        acquired.push(key);
      }
      return await fn();
    } finally {
      await this.releaseLocks(acquired, token);
    }
  }

  private async releaseLocks(keys: string[], token: string): Promise<void> {
    for (const key of [...keys].reverse()) {
      try {
        await this.locks.updateOne(
          { lockKey: key, token },
          {
            $set: { leaseExpiresAt: new Date(0), releasedAt: new Date() },
            $unset: { token: 1, owner: 1 },
          },
        );
      } catch {
        /* best-effort release; the lease expires on its own */
      }
    }
  }

  /**
   * Acquire the booking locks and run `fn` inside a MongoDB transaction
   * (falls back to a direct callback when transactions are unavailable / in
   * unit harnesses without a connection).
   */
  async withLockedTransaction<T>(
    components: DeliveryBookingLockComponents,
    fn: (session?: ClientSession) => Promise<T>,
    opts: BookingLockOptions = {},
  ): Promise<T> {
    const keys = buildDeliveryBookingLockKeys(components);
    return this.withBookingLocks(keys, () => this.runInTransaction(fn), opts);
  }
}
