import * as SecureStore from 'expo-secure-store';
import NetInfo from '@react-native-community/netinfo';
import {
  countOfflineQueue,
  discardFailedOfflineQueueActions,
  enqueueOfflineQueueAction,
  isOfflineLikeError,
  markOfflineQueueActionFailed,
  removeOfflineQueueAction,
  retryFailedOfflineQueueActions,
  sanitizeOfflineQueue,
  type OfflineQueueAction,
} from './offline-queue-rules';

const STORAGE_KEY = 'wh_customer_offline_queue_v1';

let memoryQueue: OfflineQueueAction[] | null = null;
let flushInFlight: Promise<OfflineQueueFlushResult> | null = null;
const listeners = new Set<(rows: OfflineQueueAction[]) => void>();

export interface OfflineQueueFlushResult {
  synced: number;
  failed: number;
  pending: number;
  failedQueued: number;
  firstError?: string;
}

function notify(rows: OfflineQueueAction[]) {
  for (const listener of [...listeners]) {
    try {
      listener(rows.map((row) => ({ ...row, body: { ...row.body } })));
    } catch {
      /* listener errors never break persistence */
    }
  }
}

async function loadRows(): Promise<OfflineQueueAction[]> {
  if (memoryQueue) return memoryQueue;
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    memoryQueue = sanitizeOfflineQueue(raw);
    return memoryQueue;
  } catch {
    memoryQueue = [];
    return memoryQueue;
  }
}

async function saveRows(rows: OfflineQueueAction[]): Promise<void> {
  const clean = sanitizeOfflineQueue(rows);
  memoryQueue = clean;
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* local queue persistence is best-effort; memory copy remains */
  }
  notify(clean);
}

export function subscribeOfflineQueue(
  listener: (rows: OfflineQueueAction[]) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadOfflineQueue(): Promise<OfflineQueueAction[]> {
  const rows = await loadRows();
  return rows.map((row) => ({ ...row, body: { ...row.body } }));
}

export async function enqueueOfflineAction(input: {
  kind: string;
  rideId?: string;
  offerId?: string;
  body?: Record<string, any>;
  idempotencyKey: string;
}): Promise<OfflineQueueAction> {
  const rows = await loadRows();
  const result = enqueueOfflineQueueAction(rows, input);
  await saveRows(result.queue);
  return result.action;
}

export async function isOfflineFailure(error: unknown): Promise<boolean> {
  if (isOfflineLikeError(error)) return true;
  try {
    const state = await NetInfo.fetch();
    return state.isConnected === false;
  } catch {
    return false;
  }
}

export async function flushOfflineQueue(
  executor: (action: OfflineQueueAction) => Promise<unknown>,
): Promise<OfflineQueueFlushResult> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    const rows = await loadRows();
    let next = rows.map((row) => ({ ...row, body: { ...row.body } }));
    let synced = 0;
    let failed = 0;
    let firstError: string | undefined;
    for (const action of rows) {
      if (action.status !== 'pending') continue;
      try {
        await executor(action);
        next = removeOfflineQueueAction(next, action.id);
        synced += 1;
      } catch (error: any) {
        next = markOfflineQueueActionFailed(next, action.id, error);
        failed += 1;
        if (!firstError) firstError = String(error?.message || error || 'Sync failed');
      }
    }
    if (synced > 0 || failed > 0) await saveRows(next);
    const counts = countOfflineQueue(next);
    return {
      synced,
      failed,
      pending: counts.pending,
      failedQueued: counts.failed,
      ...(firstError ? { firstError } : {}),
    };
  })().finally(() => {
    flushInFlight = null;
  });
  return flushInFlight;
}

export async function retryFailedOfflineActions(): Promise<void> {
  const rows = await loadRows();
  await saveRows(retryFailedOfflineQueueActions(rows));
}

export async function discardFailedOfflineActions(): Promise<void> {
  const rows = await loadRows();
  await saveRows(discardFailedOfflineQueueActions(rows));
}

export async function clearOfflineQueue(): Promise<void> {
  await saveRows([]);
}
