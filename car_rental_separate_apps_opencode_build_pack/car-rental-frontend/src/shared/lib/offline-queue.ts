import { resolveActiveScope } from '@/shared/lib/handover-db';

/**
 * Durable queue for handover submissions that could not reach the server.
 * Media is stored as Blobs. Legacy data-URL rows remain readable and are
 * converted the next time they are saved.
 */

const DB_NAME = 'WheelHouseOfflineDB';
const DB_VERSION = 1;
const STORE = 'inspection_queue';

export type QueuedMediaConflict = {
  field: string;
  previous: any;
  incoming: any;
  detectedAt: string;
};

export type QueuedInspection = {
  key: string;
  companyId: string;
  userId: string;
  bookingId: string;
  bookingNumber: string;
  type: 'pickup' | 'return';
  payload: {
    checklist: Record<string, any>;
    odometer?: number;
    fuelLevel?: number;
    meterReading?: number;
    meterUnit?: 'km' | 'hours';
    notes?: string;
    photoRefs: string[];
    photoDataUrls: string[];
    photoBlobs?: Blob[];
    videoRef?: string;
    videoDataUrl?: string;
    videoBlob?: Blob;
    qrVerifiedAt?: string;
    qrPurpose: 'pickup' | 'return';
    scannedAt: string;
  };
  createdAt: string;
  updatedAt: string;
  attempts: number;
  lastError?: string;
  lastAttemptAt?: string;
  /** Non-empty fields that differed when two offline saves were merged. */
  conflicts?: QueuedMediaConflict[];
  mergedAt?: string;
};

const QUEUE_EVENT = 'wh-offline-queue-change';

/** Convert a data URL, object URL or Blob URL to bytes. */
export async function mediaUrlToBlob(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not read the local media file.');
  return response.blob();
}

/** Backwards-compatible name used by existing queue migrations. */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return mediaUrlToBlob(dataUrl);
}

export function isLocalMediaUrl(value?: string | null): boolean {
  return Boolean(value && (value.startsWith('data:') || value.startsWith('blob:')));
}

export function blobToObjectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

export function revokeLocalMediaUrl(value?: string | null) {
  if (!value || !value.startsWith('blob:')) return;
  try {
    URL.revokeObjectURL(value);
  } catch {
    /* ignore */
  }
}

function sameValue(a: any, b: any) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

async function blobFingerprint(blob: Blob): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${blob.size}:${blob.type || 'application/octet-stream'}`;
  }
}

async function mergeMediaBlobs(existing: Blob[] = [], incoming: Blob[] = []): Promise<Blob[]> {
  const seen = new Set<string>();
  const output: Blob[] = [];
  for (const blob of [...existing, ...incoming]) {
    if (!blob) continue;
    const fingerprint = await blobFingerprint(blob);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    output.push(blob);
  }
  return output;
}

function mergeStringList(existing: string[] = [], incoming: string[] = []): string[] {
  return [...new Set([...existing, ...incoming].filter(Boolean))];
}

/**
 * Merge a newer offline save into the existing queue row. Explicitly entered
 * values win, media is de-duplicated, and fields that were already populated
 * with a different value are recorded as conflicts for review. This keeps
 * repeated offline saves from overwriting each other silently.
 */
export async function mergeQueuedPayload(
  existing: QueuedInspection['payload'],
  incoming: QueuedInspection['payload'],
): Promise<{ payload: QueuedInspection['payload']; conflicts: QueuedMediaConflict[] }> {
  const detectedAt = new Date().toISOString();
  const conflicts: QueuedMediaConflict[] = [];
  const payload: QueuedInspection['payload'] = {
    ...existing,
    ...incoming,
    checklist: { ...(existing.checklist || {}) },
    photoRefs: mergeStringList(existing.photoRefs, incoming.photoRefs),
    photoDataUrls: mergeStringList(existing.photoDataUrls, incoming.photoDataUrls),
    photoBlobs: await mergeMediaBlobs(existing.photoBlobs, incoming.photoBlobs),
  };

  for (const field of ['odometer', 'fuelLevel', 'meterReading'] as const) {
    const next = incoming[field];
    const previous = existing[field];
    if (next === undefined || next === null) {
      payload[field] = previous;
      continue;
    }
    if (previous !== undefined && previous !== null && Number(previous) !== Number(next)) {
      conflicts.push({ field, previous, incoming: next, detectedAt });
    }
    payload[field] = next;
  }

  if (incoming.notes !== undefined && String(incoming.notes || '').trim()) {
    if (
      String(existing.notes || '').trim() &&
      String(existing.notes || '').trim() !== String(incoming.notes || '').trim()
    ) {
      conflicts.push({ field: 'notes', previous: existing.notes, incoming: incoming.notes, detectedAt });
    }
    payload.notes = incoming.notes;
  } else {
    payload.notes = existing.notes;
  }

  for (const [key, next] of Object.entries(incoming.checklist || {})) {
    if (next === undefined) continue;
    const previous = (existing.checklist || {})[key];
    const bothPresent =
      previous !== undefined &&
      previous !== null &&
      previous !== '' &&
      next !== null &&
      next !== '';
    if (bothPresent && !sameValue(previous, next)) {
      conflicts.push({
        field: `checklist.${key}`,
        previous,
        incoming: next,
        detectedAt,
      });
    }
    payload.checklist[key] = next;
  }

  if (incoming.videoBlob) {
    payload.videoBlob = incoming.videoBlob;
    payload.videoRef = undefined;
    payload.videoDataUrl = undefined;
  } else if (incoming.videoRef) {
    payload.videoRef = incoming.videoRef;
    payload.videoBlob = undefined;
    payload.videoDataUrl = undefined;
  } else if (incoming.videoDataUrl) {
    payload.videoDataUrl = incoming.videoDataUrl;
    payload.videoBlob = undefined;
    payload.videoRef = undefined;
  } else {
    payload.videoBlob = existing.videoBlob;
    payload.videoRef = existing.videoRef;
    payload.videoDataUrl = existing.videoDataUrl;
  }

  return { payload, conflicts };
}

export function queuedMediaBytes(entry: QueuedInspection): number {
  const photos = entry.payload.photoBlobs || [];
  const dataUrlBytes = (value?: string) =>
    value && value.startsWith('data:') ? Math.max(0, Math.round(value.length * 0.75)) : 0;
  return (
    (entry.payload.videoBlob?.size || dataUrlBytes(entry.payload.videoDataUrl)) +
    photos.reduce((sum, blob) => sum + (blob?.size || 0), 0) +
    (entry.payload.photoDataUrls || []).reduce((sum, value) => sum + dataUrlBytes(value), 0)
  );
}

export function queuedMediaCount(entry: QueuedInspection): number {
  return (
    (entry.payload.videoBlob || entry.payload.videoDataUrl ? 1 : 0) +
    (entry.payload.photoBlobs?.length || 0) +
    (entry.payload.photoDataUrls?.length || 0)
  );
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('Offline storage is not available on this device'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('companyId', 'companyId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open offline storage'));
  });
}

export function inspectionQueueKey(input: {
  companyId: string;
  userId: string;
  bookingId: string;
  type: 'pickup' | 'return';
}) {
  return `${input.companyId}:${input.userId}:${input.bookingId}:${input.type}`;
}

export function notifyOfflineQueueChange() {
  try {
    window.dispatchEvent(new Event(QUEUE_EVENT));
  } catch {
    /* ignore */
  }
}

export async function queueInspection(
  input: Omit<QueuedInspection, 'key' | 'createdAt' | 'updatedAt' | 'attempts' | 'lastError' | 'lastAttemptAt'> & {
    key?: string;
  },
): Promise<QueuedInspection> {
  const now = new Date().toISOString();
  const key =
    input.key ||
    inspectionQueueKey({
      companyId: input.companyId,
      userId: input.userId,
      bookingId: input.bookingId,
      type: input.type,
    });
  const existing = await getQueuedInspection(key);
  const merged = existing
    ? await mergeQueuedPayload(existing.payload, input.payload)
    : { payload: input.payload, conflicts: [] as QueuedMediaConflict[] };
  const entry: QueuedInspection = {
    ...input,
    payload: merged.payload,
    key,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    attempts: existing?.attempts || 0,
    lastError: undefined,
    lastAttemptAt: existing?.lastAttemptAt,
    conflicts: merged.conflicts,
    mergedAt: existing ? now : undefined,
  };
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save the offline handover'));
  });
  notifyOfflineQueueChange();
  return entry;
}

export async function getQueuedInspection(key: string): Promise<QueuedInspection | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as QueuedInspection) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function listQueuedInspections(
  companyId?: string,
  userId?: string,
): Promise<QueuedInspection[]> {
  try {
    const db = await openDB();
    const rows = await new Promise<QueuedInspection[]>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as QueuedInspection[]) || []);
      req.onerror = () => resolve([]);
    });
    return rows
      .filter((row) => !companyId || row.companyId === companyId)
      .filter((row) => !userId || row.userId === userId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  } catch {
    return [];
  }
}

export async function countQueuedInspections(companyId?: string, userId?: string): Promise<number> {
  return (await listQueuedInspections(companyId, userId)).length;
}

export async function updateQueuedInspection(
  key: string,
  patch: Partial<Pick<QueuedInspection, 'attempts' | 'lastError' | 'lastAttemptAt'>>,
): Promise<void> {
  const existing = await getQueuedInspection(key);
  if (!existing) return;
  const db = await openDB();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  notifyOfflineQueueChange();
}

export async function removeQueuedInspection(key: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  notifyOfflineQueueChange();
}

export async function removeQueuedInspectionForBooking(
  bookingId: string,
  type: 'pickup' | 'return',
  scope?: { companyId: string; userId: string },
): Promise<void> {
  const active = scope || resolveActiveScope();
  const key = inspectionQueueKey({
    companyId: active.companyId,
    userId: active.userId,
    bookingId,
    type,
  });
  await removeQueuedInspection(key);
}

export async function clearOfflineQueue(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    notifyOfflineQueueChange();
  } catch {
    /* no queue */
  }
}
