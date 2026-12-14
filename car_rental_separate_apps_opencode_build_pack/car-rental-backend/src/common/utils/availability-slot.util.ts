import { ConflictException, Logger } from '@nestjs/common';
import { ClientSession, Connection } from 'mongoose';
import { randomUUID } from 'crypto';

/**
 * C2 unique availability rows.
 *
 * The per-asset mutex serialises writers, but it is still a lease that is
 * released after the request. This collection adds the durable uniqueness
 * guarantee: one active row per company + asset type + asset id + exact start
 * time. A second booking for the same asset/start fails with HTTP 409 even if
 * two API instances race or a previous process crashed mid-request.
 *
 * Rows are reserved as `pending` with a short TTL, then marked `booked` after
 * the booking is written. A pending row left behind by a crash is removed by
 * the next reservation for the same key, or by the periodic expiry cleanup.
 */
export const AVAILABILITY_SLOT_COLLECTION = 'availability_slots';
const PENDING_TTL_MS = 120_000;
const logger = new Logger('AvailabilitySlots');
const indexPromises = new WeakMap<Connection, Promise<void>>();

export type AvailabilityAssetType = 'vehicle' | 'driver';

export interface AvailabilityAsset {
  assetType: AvailabilityAssetType;
  assetId: string;
}

export interface ReserveAvailabilityInput {
  companyId: string;
  branchId?: string;
  startAt: Date;
  endAt?: Date;
  assets: AvailabilityAsset[];
}

export interface AvailabilityReservation {
  reservationId: string | null;
  count: number;
}

export async function ensureAvailabilitySlotIndexes(conn: Connection): Promise<void> {
  let pending = indexPromises.get(conn);
  if (!pending) {
    pending = (async () => {
      const col = conn.db.collection(AVAILABILITY_SLOT_COLLECTION);
      await col.createIndex(
        { companyId: 1, assetType: 1, assetId: 1, startAt: 1 },
        { unique: true, name: 'uniq_company_asset_start' },
      );
      await col.createIndex({ bookingId: 1 }, { name: 'booking_slots' });
      await col.createIndex(
        { status: 1, expiresAt: 1 },
        { name: 'pending_expiry', sparse: true },
      );
    })();
    indexPromises.set(conn, pending);
  }
  try {
    await pending;
  } catch (error) {
    indexPromises.delete(conn);
    throw error;
  }
}

function normaliseDate(value: Date | string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date;
}

function slotKey(companyId: string, asset: AvailabilityAsset, startAt: Date) {
  return {
    companyId,
    assetType: asset.assetType,
    assetId: String(asset.assetId),
    startAt,
  };
}

/**
 * Reserve exact-start rows for the supplied assets. All rows share one
 * reservation id so a failed create can release only its own rows.
 */
export async function reserveAvailabilitySlots(
  conn: Connection,
  input: ReserveAvailabilityInput,
  session?: ClientSession,
): Promise<AvailabilityReservation> {
  const startAt = normaliseDate(input.startAt);
  const assets = (input.assets || []).filter((asset) => asset?.assetId);
  if (!startAt || assets.length === 0) {
    return { reservationId: null, count: 0 };
  }

  await ensureAvailabilitySlotIndexes(conn);
  const col = conn.db.collection(AVAILABILITY_SLOT_COLLECTION);
  const reservationId = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PENDING_TTL_MS);
  const endAt = normaliseDate(input.endAt);

  try {
    for (const asset of assets) {
      const key = slotKey(input.companyId, asset, startAt);
      let inserted = false;
      for (let attempt = 0; attempt < 2 && !inserted; attempt++) {
        try {
          await col.insertOne(
            {
              ...key,
              branchId: input.branchId,
              endAt,
              status: 'pending',
              reservationId,
              bookingId: null,
              expiresAt,
              createdAt: now,
              updatedAt: now,
            },
            session ? { session } : {},
          );
          inserted = true;
        } catch (error: any) {
          if (error?.code !== 11000) throw error;
          // A crashed request may have left a pending row. Reclaim only an
          // expired pending row; a booked row is a real conflict.
          const reclaimed = await col.deleteOne(
            {
              ...key,
              status: 'pending',
              expiresAt: { $lt: now },
            },
            session ? { session } : {},
          );
          if (reclaimed.deletedCount && attempt === 0) continue;
          throw new ConflictException({
            message:
              'This asset already has a booking or reservation at the selected start time',
            conflicts: [
              {
                resource: asset.assetType,
                resourceId: asset.assetId,
                scheduledAt: startAt,
                reason: 'availability slot already held',
              },
            ],
          });
        }
      }
    }
  } catch (error) {
    await releaseAvailabilityReservation(conn, reservationId, session).catch((cleanupError) => {
      logger.error(`Failed to release pending availability reservation ${reservationId}: ${cleanupError}`);
    });
    throw error;
  }

  return { reservationId, count: assets.length };
}

export async function markAvailabilitySlotsBooked(
  conn: Connection,
  reservationId: string | null,
  bookingId: string,
  session?: ClientSession,
): Promise<void> {
  if (!reservationId) return;
  const col = conn.db.collection(AVAILABILITY_SLOT_COLLECTION);
  const result = await col.updateMany(
    { reservationId, status: 'pending' },
    {
      $set: {
        status: 'booked',
        bookingId: String(bookingId),
        bookedAt: new Date(),
        updatedAt: new Date(),
      },
      $unset: { expiresAt: '' },
    },
    session ? { session } : {},
  );
  if (!result.matchedCount) {
    throw new ConflictException(
      'Availability reservation expired before the booking was saved; retry the booking',
    );
  }
}

export async function releaseAvailabilityReservation(
  conn: Connection,
  reservationId: string | null,
  session?: ClientSession,
): Promise<void> {
  if (!reservationId) return;
  await conn.db
    .collection(AVAILABILITY_SLOT_COLLECTION)
    .deleteMany({ reservationId, status: 'pending' }, session ? { session } : {});
}

export async function releaseBookingAvailabilitySlots(
  conn: Connection,
  bookingId: string,
  session?: ClientSession,
): Promise<void> {
  if (!bookingId) return;
  await conn.db
    .collection(AVAILABILITY_SLOT_COLLECTION)
    .deleteMany({ bookingId: String(bookingId) }, session ? { session } : {});
}

export async function listBookingAvailabilitySlots(
  conn: Connection,
  bookingId: string,
  session?: ClientSession,
): Promise<Array<{ assetType: string; assetId: string }>> {
  if (!bookingId) return [];
  return conn.db
    .collection(AVAILABILITY_SLOT_COLLECTION)
    .find(
      { bookingId: String(bookingId), status: 'booked' },
      session ? { session } : {},
    )
    .project({ _id: 0, assetType: 1, assetId: 1 })
    .toArray() as Promise<Array<{ assetType: string; assetId: string }>>;
}

export async function releaseBookingSlotsExcept(
  conn: Connection,
  bookingId: string,
  keep: AvailabilityAsset[],
  session?: ClientSession,
): Promise<void> {
  if (!bookingId) return;
  const keepKeys = keep.map((asset) => `${asset.assetType}:${asset.assetId}`);
  const col = conn.db.collection(AVAILABILITY_SLOT_COLLECTION);
  const rows = await col
    .find({ bookingId: String(bookingId) }, session ? { session } : {})
    .project({ assetType: 1, assetId: 1 })
    .toArray();
  const removeIds = rows
    .filter((row: any) => !keepKeys.includes(`${row.assetType}:${row.assetId}`))
    .map((row: any) => row._id)
    .filter(Boolean);
  if (removeIds.length) {
    await col.deleteMany({ _id: { $in: removeIds } }, session ? { session } : {});
  }
}

export async function cleanupExpiredAvailabilitySlots(conn: Connection): Promise<number> {
  await ensureAvailabilitySlotIndexes(conn);
  const result = await conn.db.collection(AVAILABILITY_SLOT_COLLECTION).deleteMany({
    status: 'pending',
    expiresAt: { $lt: new Date() },
  });
  return result.deletedCount ?? 0;
}
