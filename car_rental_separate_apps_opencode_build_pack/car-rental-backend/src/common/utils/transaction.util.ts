import { Connection, ClientSession } from 'mongoose';
import { Logger } from '@nestjs/common';

const logger = new Logger('TransactionUtil');
let isReplicaSetCached: boolean | null = null;

/**
 * Checks whether the MongoDB deployment supports multi-document transactions.
 * Transactions require a replica set or sharded cluster (mongos).
 */
export async function isReplicaSetSupported(conn: Connection): Promise<boolean> {
  if (isReplicaSetCached !== null) return isReplicaSetCached;
  try {
    const admin = (conn.db as any).admin();
    const res = await admin.command({ hello: 1 }).catch(() => admin.command({ isMaster: 1 }));
    isReplicaSetCached = Boolean(res.setName || res.msg === 'isdbgrid');
  } catch (err: any) {
    logger.debug(`Could not determine replica set status: ${err.message}`);
    isReplicaSetCached = false;
  }
  return isReplicaSetCached;
}

/**
 * Executes a function within a MongoDB transaction if replica sets are supported,
 * or runs directly if running on a standalone MongoDB instance.
 */
export async function withTransaction<T>(
  conn: Connection,
  fn: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  const supportsTx = await isReplicaSetSupported(conn);
  if (!supportsTx) {
    return fn(undefined);
  }

  const session = await conn.startSession();
  session.startTransaction();
  try {
    const result = await fn(session);
    await session.commitTransaction();
    return result;
  } catch (err: any) {
    try {
      await session.abortTransaction();
    } catch {
      /* noop */
    }
    // If standalone MongoDB threw code 20 (IllegalOperation) unexpectedly
    if (err?.code === 20 || /Transaction numbers are only allowed/i.test(err?.message)) {
      isReplicaSetCached = false;
      return fn(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
