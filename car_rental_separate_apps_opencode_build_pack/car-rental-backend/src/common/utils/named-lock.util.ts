import { ConflictException } from '@nestjs/common';
import { Connection } from 'mongoose';
import { randomUUID } from 'crypto';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Distributed named lock backed by MongoDB.
 *
 * Used by schedulers so two Container Apps replicas cannot run the same sweep
 * at the same time. The lease expires automatically if a pod crashes.
 */
export async function withNamedLock<T>(
  conn: Connection,
  name: string,
  fn: () => Promise<T>,
  opts: { ttlMs?: number; waitMs?: number } = {},
): Promise<T> {
  const ttlMs = opts.ttlMs ?? 15 * 60_000;
  const waitMs = opts.waitMs ?? 1500;
  const deadline = Date.now() + waitMs;
  const lockId = `job:${name}`;
  const token = randomUUID();
  const col = conn.collection('job_locks');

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
            name,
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
      if (err?.code !== 11000) throw err;
    }
    await sleep(50);
  }

  throw new ConflictException(`Job '${name}' is already running on another instance`);
}
