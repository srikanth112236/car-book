import { ConflictException } from '@nestjs/common';
import { Connection } from 'mongoose';
import { randomUUID } from 'crypto';

const DEFAULT_TTL_MS = 60_000;
const DEFAULT_WAIT_MS = 8_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Short-lived per-asset mutex.
 *
 * Interval checks alone cannot stop two counters from both seeing "available"
 * and inserting overlapping bookings (Mongo snapshot isolation does not prevent
 * write skew). This lock serialises writes for the same vehicle across API
 * instances using an atomic upsert on the `asset_locks` collection. The lock is
 * released in `finally`; `lockedUntil` is a crash-safe lease.
 */
export async function withAssetLock<T>(
  conn: Connection,
  companyId: string,
  assetId: string,
  fn: () => Promise<T>,
  opts: { ttlMs?: number; waitMs?: number } = {},
): Promise<T> {
  if (!companyId || !assetId) return fn();

  const ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
  const waitMs = opts.waitMs ?? DEFAULT_WAIT_MS;
  const deadline = Date.now() + waitMs;
  const lockId = `${companyId}:${assetId}`;
  const token = randomUUID();
  const col = conn.collection('asset_locks');

  while (Date.now() < deadline) {
    const now = new Date();
    try {
      const res: any = await col.findOneAndUpdate(
        {
          _id: lockId as any,
          $or: [
            { lockedUntil: { $lte: now } },
            { lockedUntil: { $exists: false } },
            { lockedUntil: null },
          ],
        },
        {
          $set: {
            lockedUntil: new Date(now.getTime() + ttlMs),
            token,
            companyId,
            assetId,
            updatedAt: now,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );

      const doc: any = res?.value ?? res;
      if (doc?.token === token) {
        try {
          return await fn();
        } finally {
          await col
            .updateOne(
              { _id: lockId as any, token },
              { $set: { lockedUntil: new Date(0) }, $unset: { token: 1 } },
            )
            .catch(() => null);
        }
      }
    } catch (err: any) {
      // Concurrent upsert on the same _id is expected; retry until the lease
      // is free or the wait budget expires.
      if (err?.code !== 11000) throw err;
    }

    await sleep(25);
  }

  throw new ConflictException(
    'This asset is busy with another booking. Please retry in a moment.',
  );
}
