/**
 * Pure offline action queue rules (P0.6).
 *
 * Actions are persisted by offlineQueue.ts (SecureStore) and replayed with the
 * same Idempotency-Key that was used for the failed request. No optimistic
 * money/ride state is derived from the queue.
 */
export type OfflineQueueStatus = 'pending' | 'failed';

export interface OfflineQueueAction {
  id: string;
  kind: string;
  rideId?: string;
  offerId?: string;
  body: Record<string, any>;
  idempotencyKey: string;
  status: OfflineQueueStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt?: string;
  lastError?: string;
}

export const OFFLINE_QUEUE_MAX_ACTIONS = 50;

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asBody(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, any>) }
    : {};
}

export function sanitizeOfflineQueue(raw: unknown): OfflineQueueAction[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const rows: OfflineQueueAction[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const source = item as Record<string, any>;
    const id = cleanString(source.id);
    const kind = cleanString(source.kind);
    const idempotencyKey = cleanString(source.idempotencyKey);
    if (!id || !kind || !idempotencyKey) continue;
    const status: OfflineQueueStatus = source.status === 'failed' ? 'failed' : 'pending';
    rows.push({
      id,
      kind,
      ...(cleanString(source.rideId) ? { rideId: cleanString(source.rideId) } : {}),
      ...(cleanString(source.offerId) ? { offerId: cleanString(source.offerId) } : {}),
      body: asBody(source.body),
      idempotencyKey,
      status,
      attempts: Math.max(0, Math.floor(Number(source.attempts) || 0)),
      createdAt: cleanString(source.createdAt) || new Date().toISOString(),
      updatedAt: cleanString(source.updatedAt) || new Date().toISOString(),
      ...(cleanString(source.lastAttemptAt) ? { lastAttemptAt: cleanString(source.lastAttemptAt) } : {}),
      ...(cleanString(source.lastError) ? { lastError: cleanString(source.lastError) } : {}),
    });
  }
  return rows
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(-OFFLINE_QUEUE_MAX_ACTIONS);
}

export function enqueueOfflineQueueAction(
  queue: OfflineQueueAction[],
  input: {
    kind: string;
    rideId?: string;
    offerId?: string;
    body?: Record<string, any>;
    idempotencyKey: string;
  },
  options: { id?: string; now?: string } = {},
): { queue: OfflineQueueAction[]; action: OfflineQueueAction } {
  const now = options.now ?? new Date().toISOString();
  const kind = cleanString(input.kind);
  const idempotencyKey = cleanString(input.idempotencyKey);
  if (!kind || !idempotencyKey) {
    throw new Error('Offline action kind and idempotencyKey are required');
  }
  const rideId = cleanString(input.rideId);
  const offerId = cleanString(input.offerId);
  const body = asBody(input.body);
  const rows = sanitizeOfflineQueue(queue);
  const existing = rows.find(
    (row) =>
      row.status === 'pending' &&
      row.kind === kind &&
      row.rideId === (rideId || undefined) &&
      row.offerId === (offerId || undefined),
  );
  if (existing) {
    if (existing.idempotencyKey === idempotencyKey) {
      existing.body = body;
      existing.updatedAt = now;
      return { queue: rows, action: { ...existing, body: { ...existing.body } } };
    }
    if (existing.attempts === 0) {
      existing.idempotencyKey = idempotencyKey;
      existing.body = body;
      existing.updatedAt = now;
      return { queue: rows, action: { ...existing, body: { ...existing.body } } };
    }
    return { queue: rows, action: { ...existing, body: { ...existing.body } } };
  }
  const action: OfflineQueueAction = {
    id: options.id ?? `oq_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${Math.random().toString(36).slice(2, 8)}`,
    kind,
    ...(rideId ? { rideId } : {}),
    ...(offerId ? { offerId } : {}),
    body,
    idempotencyKey,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
  return {
    queue: [...rows, action].slice(-OFFLINE_QUEUE_MAX_ACTIONS),
    action: { ...action, body: { ...action.body } },
  };
}

export function removeOfflineQueueAction(
  queue: OfflineQueueAction[],
  id: string,
): OfflineQueueAction[] {
  return queue.filter((row) => row.id !== id);
}

export function markOfflineQueueActionFailed(
  queue: OfflineQueueAction[],
  id: string,
  error: unknown,
  now: string = new Date().toISOString(),
): OfflineQueueAction[] {
  const message = String((error as any)?.message || error || 'Sync failed').slice(0, 300);
  return queue.map((row) =>
    row.id === id
      ? {
          ...row,
          status: 'failed' as const,
          attempts: row.attempts + 1,
          lastAttemptAt: now,
          lastError: message,
          updatedAt: now,
        }
      : row,
  );
}

export function retryFailedOfflineQueueActions(
  queue: OfflineQueueAction[],
): OfflineQueueAction[] {
  return queue.map((row) =>
    row.status === 'failed'
      ? { ...row, status: 'pending' as const, lastError: undefined, updatedAt: new Date().toISOString() }
      : row,
  );
}

export function discardFailedOfflineQueueActions(
  queue: OfflineQueueAction[],
): OfflineQueueAction[] {
  return queue.filter((row) => row.status !== 'failed');
}

export function countOfflineQueue(queue: OfflineQueueAction[]): {
  pending: number;
  failed: number;
  total: number;
} {
  const pending = queue.filter((row) => row.status === 'pending').length;
  const failed = queue.filter((row) => row.status === 'failed').length;
  return { pending, failed, total: queue.length };
}

export function isOfflineLikeError(error: unknown): boolean {
  const source = (error ?? {}) as any;
  const rawStatus = source.status ?? source.statusCode;
  if (rawStatus !== undefined && rawStatus !== null && rawStatus !== '') {
    const status = Number(rawStatus);
    if (Number.isFinite(status) && (status === 0 || status === 408 || status === 425 || status === 429 || status >= 500)) {
      return true;
    }
  }
  if (String(source.code ?? '').toUpperCase() === 'NETWORK_ERROR') return true;
  const message = String(source.message ?? source ?? '');
  return /failed to fetch|network request failed|network error|load failed|timeout|timed out|cannot reach|offline/i.test(
    message,
  );
}
