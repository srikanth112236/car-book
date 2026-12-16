import * as crypto from 'crypto';

const LEASE_MS = 15_000;
const WAIT_MS = 20_000;
const RETRY_MS = 25;

const indexPromises = new WeakMap<object, Promise<void>>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Cross-process mutex for one company's audit chain append.
 *
 * Uses a Mongo lease document (`audit_write_locks`) with a unique companyId
 * index. Local in-process queues still serialize normal writes; this lock
 * protects the chain when more than one API replica writes at the same time.
 * When no Mongo connection is available (unit tests), it runs the work
 * directly so the in-memory queue remains testable.
 */
export async function withAuditCompanyLock<T>(
  connection: any,
  companyId: string,
  work: () => Promise<T>,
): Promise<T> {
  const db = connection?.db;
  if (!db || typeof db.collection !== 'function') return work();

  const locks = db.collection('audit_write_locks');
  let indexReady = indexPromises.get(db);
  if (!indexReady) {
    indexReady = Promise.resolve()
      .then(() => locks.createIndex?.({ companyId: 1 }, { unique: true }))
      .then(() => undefined)
      .catch(() => undefined);
    indexPromises.set(db, indexReady);
  }
  await indexReady;

  const owner = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`;
  const deadline = Date.now() + WAIT_MS;
  let acquired = false;

  while (Date.now() < deadline) {
    const now = new Date();
    try {
      const result = await locks.findOneAndUpdate(
        {
          companyId,
          $or: [
            { lockedUntil: { $lt: now } },
            { lockedUntil: { $exists: false } },
            { lockedUntil: null },
          ],
        },
        {
          $set: {
            companyId,
            owner,
            lockedUntil: new Date(now.getTime() + LEASE_MS),
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
      const doc = (result as any)?.value ?? result;
      if (doc && String(doc.owner || '') === owner) {
        acquired = true;
        break;
      }
    } catch (error: any) {
      // A concurrent upsert can race the unique index; retry until the lease
      // is free or the wait budget expires.
      if (error?.code !== 11000) {
        // Collection/index unavailable: fall back to the local queue rather
        // than dropping the audit entry.
        return work();
      }
    }
    await sleep(RETRY_MS);
  }

  if (!acquired) {
    throw new Error(`Timed out acquiring audit chain lock for ${companyId}`);
  }
  try {
    return await work();
  } finally {
    await locks
      .updateOne({ companyId, owner }, { $unset: { lockedUntil: '', owner: '' } })
      .catch(() => undefined);
  }
}
