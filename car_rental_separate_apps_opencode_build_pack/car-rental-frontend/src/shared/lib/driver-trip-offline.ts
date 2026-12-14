import { api } from '@/lib/api-client';

export type QueuedDriverAction = {
  id: string;
  companyId: string;
  userId: string;
  kind: 'trip-status' | 'return-inspection' | 'sos';
  tripId?: string;
  bookingNumber?: string;
  nextStatus?: string;
  rideAction?: string;
  payload?: Record<string, any>;
  createdAt: string;
  attempts: number;
  lastError?: string;
  idempotencyKey?: string;
  status?: 'pending' | 'failed';
};

const PREFIX = 'wh-driver-trip-queue';
const EVENT = 'wh-driver-trip-queue-change';

function storageKey(companyId: string, userId: string) {
  return `${PREFIX}:${companyId}:${userId}`;
}

function read(companyId: string, userId: string): QueuedDriverAction[] {
  try {
    const raw = localStorage.getItem(storageKey(companyId, userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(companyId: string, userId: string, rows: QueuedDriverAction[]) {
  try {
    localStorage.setItem(storageKey(companyId, userId), JSON.stringify(rows.slice(-100)));
  } catch {
    /* storage may be full or unavailable */
  }
  try {
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* ignore */
  }
}

export function isNetworkFailure(err: any): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = String(err?.message || err || '');
  return /failed to fetch|networkerror|network error|load failed|timeout|timed out|offline/i.test(message);
}

export function queueDriverAction(
  companyId: string,
  userId: string,
  input: Omit<QueuedDriverAction, 'id' | 'companyId' | 'userId' | 'createdAt' | 'attempts'>,
): QueuedDriverAction {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const row: QueuedDriverAction = {
    ...input,
    id,
    idempotencyKey: id,
    status: 'pending',
    companyId,
    userId,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  const rows = read(companyId, userId);
  // Coalesce repeated status updates for the same trip.
  const next = rows.filter(
    (item) => !(item.kind === 'trip-status' && item.tripId === row.tripId && item.nextStatus === row.nextStatus),
  );
  next.push(row);
  write(companyId, userId, next);
  return row;
}

export function listDriverActions(companyId: string, userId: string): QueuedDriverAction[] {
  return read(companyId, userId);
}

export function subscribeDriverActionQueue(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

async function applyTripStatus(item: QueuedDriverAction) {
  if (!item.tripId) throw new Error('Queued trip action is missing the booking id');
  const ride = await api<any>(`/rides/by-booking/${item.tripId}`).catch(() => null);
  const action = item.rideAction || 'Start';
  const allowedFrom: Record<string, string[]> = {
    Accept: ['Scheduled', 'Assigned'],
    Reject: ['Scheduled', 'Assigned', 'Accepted'],
    Arrived: ['Scheduled', 'Assigned', 'Accepted'],
    Start: ['Accepted', 'Arrived'],
    Complete: ['Started', 'In Progress', 'Arrived'],
  };
  if (ride?.status && allowedFrom[action]?.length) {
    const current = String(ride.status);
    if (!allowedFrom[action].includes(current)) {
      const conflict: any = new Error(
        `This trip changed while you were offline (now ${current}). Review it before retrying.`,
      );
      conflict.permanent = true;
      throw conflict;
    }
  }
  if (ride?._id) {
    await api(`/rides/${ride._id}/action`, {
      method: 'POST',
      body: {
        action,
        clientActionId: item.idempotencyKey || item.id,
        ...(item.payload || {}),
      },
    });
    return;
  }
  await api(`/bookings/${item.tripId}/transition`, {
    method: 'POST',
    body: {
      to: item.nextStatus,
      clientActionId: item.idempotencyKey || item.id,
      ...(item.payload || {}),
    },
  });
}

export async function flushDriverActions(
  companyId: string,
  userId: string,
): Promise<{ synced: number; failed: number; firstError?: string }> {
  if (!companyId || !userId) return { synced: 0, failed: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { synced: 0, failed: 0 };
  const rows = read(companyId, userId);
  if (!rows.length) return { synced: 0, failed: 0 };
  let synced = 0;
  let failed = 0;
  let firstError: string | undefined;
  const remaining: QueuedDriverAction[] = [];

  for (const row of rows) {
    if (row.status === 'failed') {
      remaining.push(row);
      continue;
    }
    try {
      if (row.kind === 'return-inspection') {
        await api('/drivers/me/return-inspection', {
          method: 'POST',
          body: row.payload || {},
        });
      } else if (row.kind === 'sos') {
        await api('/drivers/me/sos', {
          method: 'POST',
          body: row.payload || {},
        });
      } else {
        await applyTripStatus(row);
      }
      synced += 1;
    } catch (err: any) {
      failed += 1;
      const permanent =
        err?.permanent === true ||
        Number(err?.statusCode) === 400 ||
        Number(err?.statusCode) === 403 ||
        Number(err?.statusCode) === 404 ||
        Number(err?.statusCode) === 409;
      firstError = firstError || err?.message || 'A saved driver action could not sync';
      remaining.push({
        ...row,
        attempts: (row.attempts || 0) + 1,
        lastError: err?.message || 'Sync failed',
        status: permanent ? 'failed' : 'pending',
      });
    }
  }
  write(companyId, userId, remaining);
  return { synced, failed, firstError };
}
