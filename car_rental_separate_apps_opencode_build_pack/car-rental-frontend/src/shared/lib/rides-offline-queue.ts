/**
 * Durable offline action queue for Local Rides (Phase 7.4).
 *
 * Stores OTP / trip-status / cancellation mutations that could not be sent
 * while offline or during a transient network failure. Every action carries a
 * stable Idempotency-Key generated once (or reused from the failed request) so
 * replay is safe even when the original request reached the server but the
 * response was lost. Actions are written to localStorage (small JSON bodies,
 * never media/tokens) under the shared-desk prefix that session cleanup wipes.
 */

export type RidesOfflineRole = 'rider' | 'customer';

export type RidesOfflineActionKind =
  | 'rider-arrive-pickup'
  | 'rider-arrive-drop'
  | 'rider-pickup-verify'
  | 'rider-drop-verify'
  | 'rider-cancel'
  | 'customer-cancel';

export const RIDES_OFFLINE_ACTION_KINDS: readonly RidesOfflineActionKind[] = [
  'rider-arrive-pickup',
  'rider-arrive-drop',
  'rider-pickup-verify',
  'rider-drop-verify',
  'rider-cancel',
  'customer-cancel',
] as const;

export interface RidesOfflineAction {
  id: string;
  scope: string;
  role: RidesOfflineRole;
  kind: RidesOfflineActionKind;
  rideId: string;
  body: Record<string, any>;
  idempotencyKey: string;
  coalesceKey?: string;
  status: 'pending' | 'failed';
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastAttemptAt?: string;
  lastError?: string;
  lastStatusCode?: number;
}

export interface EnqueueRidesOfflineActionInput {
  scope: string;
  role: RidesOfflineRole;
  kind: RidesOfflineActionKind;
  rideId: string;
  body?: Record<string, any>;
  /** Reuse the failed request's key when possible. Generated when omitted. */
  idempotencyKey?: string;
  /** Pending actions sharing a coalesce key are merged while un-attempted. */
  coalesceKey?: string;
}

export const RIDES_OFFLINE_STORAGE_KEY = 'wh-rides-offline-queue-v1';
export const RIDES_OFFLINE_MAX_ACTIONS = 50;
export const RIDES_OFFLINE_EVENT = 'wh-rides-offline-queue-change';
export const RIDES_OFFLINE_SYNCED_EVENT = 'wh-rides-offline-synced';

const KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function nowIso(): string {
  return new Date().toISOString();
}

function randomSuffix(): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newRidesOfflineIdempotencyKey(prefix = 'rides-offline'): string {
  const safePrefix = String(prefix || 'rides-offline').replace(/[^A-Za-z0-9._:-]/g, '-');
  return `${safePrefix}-${randomSuffix()}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 128);
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function cloneAction(action: RidesOfflineAction): RidesOfflineAction {
  return {
    ...action,
    body: { ...(action.body ?? {}) },
  };
}

function sortActions(rows: RidesOfflineAction[]): RidesOfflineAction[] {
  // Stable sort by creation time; equal timestamps keep queue insertion order.
  return [...rows].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function readAll(): RidesOfflineAction[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(RIDES_OFFLINE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (row: any) =>
          row &&
          typeof row.id === 'string' &&
          typeof row.scope === 'string' &&
          typeof row.kind === 'string' &&
          typeof row.rideId === 'string' &&
          typeof row.idempotencyKey === 'string',
      )
      .map((row: any) => cloneAction(row as RidesOfflineAction));
  } catch {
    return [];
  }
}

function emitChange(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(RIDES_OFFLINE_EVENT));
    }
  } catch {
    /* ignore */
  }
}

function writeAll(rows: RidesOfflineAction[]): void {
  const trimmed = sortActions(rows)
    .slice(-RIDES_OFFLINE_MAX_ACTIONS)
    .map(cloneAction);
  const store = storage();
  if (store) {
    try {
      store.setItem(RIDES_OFFLINE_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      /* storage unavailable/full; caller still receives the action */
    }
  }
  emitChange();
}

function validateInput(input: EnqueueRidesOfflineActionInput): void {
  if (!input || typeof input !== 'object') throw new Error('Offline action input is required');
  if (!String(input.scope ?? '').trim()) throw new Error('Offline action scope is required');
  if (input.role !== 'rider' && input.role !== 'customer') {
    throw new Error(`Unsupported offline role '${String((input as any).role)}'`);
  }
  if (!RIDES_OFFLINE_ACTION_KINDS.includes(input.kind)) {
    throw new Error(`Unsupported offline action kind '${String((input as any).kind)}'`);
  }
  const kindRole: Record<RidesOfflineActionKind, RidesOfflineRole> = {
    'rider-arrive-pickup': 'rider',
    'rider-arrive-drop': 'rider',
    'rider-pickup-verify': 'rider',
    'rider-drop-verify': 'rider',
    'rider-cancel': 'rider',
    'customer-cancel': 'customer',
  };
  if (kindRole[input.kind] !== input.role) {
    throw new Error(`Offline action kind '${input.kind}' does not belong to role '${input.role}'`);
  }
  const rideId = String(input.rideId ?? '').trim();
  if (!rideId || rideId.length > 160) throw new Error('Offline action rideId is required');
  if (
    input.body !== undefined &&
    (typeof input.body !== 'object' || input.body === null || Array.isArray(input.body))
  ) {
    throw new Error('Offline action body must be an object');
  }
  if (input.idempotencyKey !== undefined && !KEY_RE.test(String(input.idempotencyKey).trim())) {
    throw new Error('Offline action idempotencyKey must be 8-128 safe characters');
  }
}

export function enqueueRidesOfflineAction(
  input: EnqueueRidesOfflineActionInput,
  options: { now?: () => Date } = {},
): RidesOfflineAction {
  validateInput(input);
  const now = (options.now ?? (() => new Date()))().toISOString();
  const scope = String(input.scope).trim();
  const rideId = String(input.rideId).trim();
  const idempotencyKey = String(
    input.idempotencyKey ?? newRidesOfflineIdempotencyKey(`rides-${input.kind}`),
  ).trim();
  const coalesceKey = input.coalesceKey ? String(input.coalesceKey).trim() : undefined;
  const rows = readAll();

  if (coalesceKey) {
    const existing = rows.find(
      (row) => row.scope === scope && row.coalesceKey === coalesceKey && row.status === 'pending',
    );
    if (existing) {
      if (existing.idempotencyKey === idempotencyKey) {
        existing.body = { ...(input.body ?? {}) };
        existing.updatedAt = now;
        writeAll(rows);
        return cloneAction(existing);
      }
      if (existing.attempts === 0) {
        existing.idempotencyKey = idempotencyKey;
        existing.body = { ...(input.body ?? {}) };
        existing.updatedAt = now;
        writeAll(rows);
        return cloneAction(existing);
      }
      // Already attempted once: keep the original stable key/payload so replay
      // stays idempotent; the newer tap is a duplicate of the same action.
      return cloneAction(existing);
    }
  }

  const row: RidesOfflineAction = {
    id: `roa_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${randomSuffix().slice(0, 8)}`,
    scope,
    role: input.role,
    kind: input.kind,
    rideId,
    body: { ...(input.body ?? {}) },
    idempotencyKey,
    ...(coalesceKey ? { coalesceKey } : {}),
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
  rows.push(row);
  writeAll(rows);
  return cloneAction(row);
}

export function listRidesOfflineActions(scope?: string): RidesOfflineAction[] {
  const rows = readAll();
  const scoped = scope ? rows.filter((row) => row.scope === scope) : rows;
  return sortActions(scoped).map(cloneAction);
}

export function countRidesOfflineActions(scope?: string): {
  pending: number;
  failed: number;
  total: number;
} {
  const rows = listRidesOfflineActions(scope);
  const pending = rows.filter((row) => row.status === 'pending').length;
  const failed = rows.length - pending;
  return { pending, failed, total: rows.length };
}

export function removeRidesOfflineAction(id: string): boolean {
  const key = String(id ?? '').trim();
  if (!key) return false;
  const rows = readAll();
  const next = rows.filter((row) => row.id !== key);
  if (next.length === rows.length) return false;
  writeAll(next);
  return true;
}

export function retryFailedRidesOfflineActions(scope?: string): number {
  const rows = readAll();
  let changed = 0;
  for (const row of rows) {
    if (row.status === 'failed' && (!scope || row.scope === scope)) {
      row.status = 'pending';
      row.lastError = undefined;
      row.updatedAt = nowIso();
      changed += 1;
    }
  }
  if (changed > 0) writeAll(rows);
  return changed;
}

export function discardFailedRidesOfflineActions(scope?: string): number {
  const rows = readAll();
  const next = rows.filter((row) => !(row.status === 'failed' && (!scope || row.scope === scope)));
  const removed = rows.length - next.length;
  if (removed > 0) writeAll(next);
  return removed;
}

export function clearRidesOfflineQueue(scope?: string): number {
  const rows = readAll();
  const next = scope ? rows.filter((row) => row.scope !== scope) : [];
  const removed = rows.length - next.length;
  if (removed > 0) {
    const store = storage();
    if (store && next.length === 0) {
      try {
        store.removeItem(RIDES_OFFLINE_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }
    if (next.length > 0) writeAll(next);
    else emitChange();
  }
  return removed;
}

export interface RidesOfflineFlushResult {
  scope?: string;
  online: boolean;
  attempted: number;
  synced: number;
  failed: number;
  pending: number;
  failedQueued: number;
  firstError?: string;
}

export interface RidesOfflineFlushOptions {
  scope?: string;
  isOnline?: () => boolean;
  execute: (action: RidesOfflineAction) => Promise<unknown>;
}

export function isRidesOfflineNetworkError(error: unknown): boolean {
  const source = (error ?? {}) as any;
  const rawStatus = source.status ?? source.statusCode;
  if (rawStatus !== undefined && rawStatus !== null && rawStatus !== '') {
    const status = Number(rawStatus);
    if (Number.isFinite(status)) {
      return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
    }
  }
  if (source.code === 'NETWORK_ERROR') return true;
  const message = String(source.message ?? source ?? '');
  return /failed to fetch|networkerror|network error|load failed|timeout|timed out|cannot reach/i.test(
    message,
  );
}

const activeScopes = new Set<string>();

/**
 * Replay pending queued actions in FIFO order. Success deletes the row; a
 * transient failure leaves it pending with attempts/lastError for automatic
 * retry; a permanent 4xx keeps it for review (never auto-replayed) until the
 * user retries or discards it. A per-scope lock prevents concurrent flush taps.
 */
export async function flushRidesOfflineQueue(
  options: RidesOfflineFlushOptions,
): Promise<RidesOfflineFlushResult> {
  const scope = options.scope ? String(options.scope).trim() : undefined;
  const online = options.isOnline
    ? options.isOnline()
    : typeof navigator === 'undefined'
      ? true
      : navigator.onLine !== false;
  const result: RidesOfflineFlushResult = {
    ...(scope ? { scope } : {}),
    online,
    attempted: 0,
    synced: 0,
    failed: 0,
    pending: 0,
    failedQueued: 0,
  };
  if (!online) {
    const counts = countRidesOfflineActions(scope);
    result.pending = counts.pending;
    result.failedQueued = counts.failed;
    return result;
  }
  const lockKey = scope ?? '*';
  if (activeScopes.has(lockKey)) {
    const counts = countRidesOfflineActions(scope);
    result.pending = counts.pending;
    result.failedQueued = counts.failed;
    return result;
  }
  activeScopes.add(lockKey);
  try {
    const rows = listRidesOfflineActions(scope).filter((row) => row.status === 'pending');
    for (const row of rows) {
      result.attempted += 1;
      const attemptAt = nowIso();
      try {
        await options.execute(row);
        removeRidesOfflineAction(row.id);
        result.synced += 1;
      } catch (error: any) {
        const status = Number(error?.status ?? error?.statusCode ?? 0) || undefined;
        const message = String(error?.message || 'Saved ride action could not sync.').slice(0, 400);
        const transient = isRidesOfflineNetworkError(error);
        const all = readAll();
        const current = all.find((entry) => entry.id === row.id);
        if (current) {
          current.attempts = (current.attempts || 0) + 1;
          current.lastAttemptAt = attemptAt;
          current.lastError = message;
          current.updatedAt = attemptAt;
          if (status) current.lastStatusCode = status;
          else delete current.lastStatusCode;
          if (!transient) current.status = 'failed';
          writeAll(all);
        }
        if (transient) {
          result.pending += 1;
          result.firstError = result.firstError || message;
        } else {
          result.failed += 1;
          result.failedQueued += 1;
          result.firstError = result.firstError || message;
        }
      }
    }
    const counts = countRidesOfflineActions(scope);
    result.pending = counts.pending;
    result.failedQueued = counts.failed;
    if (result.synced > 0 || result.attempted > 0) {
      try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent(RIDES_OFFLINE_SYNCED_EVENT, {
              detail: {
                ...(scope ? { scope } : {}),
                synced: result.synced,
                failed: result.failed,
              },
            }),
          );
        }
      } catch {
        /* ignore */
      }
    }
    return result;
  } finally {
    activeScopes.delete(lockKey);
  }
}

export function subscribeRidesOfflineQueue(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => undefined;
  }
  window.addEventListener(RIDES_OFFLINE_EVENT, listener);
  return () => window.removeEventListener(RIDES_OFFLINE_EVENT, listener);
}
