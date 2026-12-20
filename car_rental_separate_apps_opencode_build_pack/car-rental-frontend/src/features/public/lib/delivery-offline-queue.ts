export type DeliveryOfflineActionKind = 'status' | 'otp' | 'photo';

export interface DeliveryOfflineAttachment {
  name: string;
  type: string;
  blob: Blob;
}

export interface DeliveryOfflineActionInput {
  /** Rider/customer scope (for example riderId); isolates queues on shared devices. */
  scope: string;
  kind: DeliveryOfflineActionKind;
  /** API path relative to the delivery API base, e.g. `/rider/jobs/job_1/arrived-pickup`. */
  path: string;
  body?: Record<string, any>;
  attachments?: DeliveryOfflineAttachment[];
  /** Stable key supplied by caller; generated once at enqueue time otherwise. */
  idempotencyKey?: string;
  /** Pending actions with the same key coalesce; photo actions are unique by default. */
  coalesceKey?: string;
}

export interface DeliveryOfflineAction {
  id: string;
  scope: string;
  kind: DeliveryOfflineActionKind;
  path: string;
  body: Record<string, any>;
  attachments?: DeliveryOfflineAttachment[];
  idempotencyKey: string;
  coalesceKey?: string;
  status: 'pending' | 'failed';
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  lastAttemptAt?: string;
  lastStatusCode?: number;
}

export interface DeliveryOfflineQueueStore {
  put(action: DeliveryOfflineAction): Promise<void>;
  get(id: string): Promise<DeliveryOfflineAction | null>;
  list(scope?: string): Promise<DeliveryOfflineAction[]>;
  delete(id: string): Promise<void>;
  clear(scope?: string): Promise<void>;
}

function cloneAction(action: DeliveryOfflineAction): DeliveryOfflineAction {
  return {
    ...action,
    body: { ...(action.body ?? {}) },
    ...(action.attachments
      ? { attachments: action.attachments.map((file) => ({ ...file })) }
      : {}),
  };
}

function sortActions(rows: DeliveryOfflineAction[]): DeliveryOfflineAction[] {
  return rows.sort(
    (a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id),
  );
}

/** In-memory store used by tests/SSR and as the last-resort browser fallback. */
export function createMemoryDeliveryOfflineQueueStore(): DeliveryOfflineQueueStore {
  const rows = new Map<string, DeliveryOfflineAction>();
  return {
    async put(action) {
      rows.set(action.id, cloneAction(action));
    },
    async get(id) {
      const row = rows.get(id);
      return row ? cloneAction(row) : null;
    },
    async list(scope) {
      return sortActions(
        [...rows.values()].filter((row) => !scope || row.scope === scope).map(cloneAction),
      );
    },
    async delete(id) {
      rows.delete(id);
    },
    async clear(scope) {
      if (!scope) {
        rows.clear();
        return;
      }
      for (const [id, row] of rows) {
        if (row.scope === scope) rows.delete(id);
      }
    },
  };
}

const DELIVERY_OFFLINE_DB_NAME = 'WheelHouseDeliveryOfflineDB';
const DELIVERY_OFFLINE_DB_VERSION = 1;
const DELIVERY_OFFLINE_STORE = 'delivery_actions';

function openDeliveryOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const request = indexedDB.open(DELIVERY_OFFLINE_DB_NAME, DELIVERY_OFFLINE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DELIVERY_OFFLINE_STORE)) {
        const store = db.createObjectStore(DELIVERY_OFFLINE_STORE, { keyPath: 'id' });
        store.createIndex('scope', 'scope', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open delivery offline queue'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Durable IndexedDB queue for delivery status/OTP/photo actions (Chunk 4.7).
 * Blobs are stored directly (no base64 quota bloat). Uses a separate database
 * from the existing handover inspection queue so no schema version bump is needed.
 */
export function createIndexedDbDeliveryOfflineQueueStore(): DeliveryOfflineQueueStore {
  return {
    async put(action) {
      const db = await openDeliveryOfflineDb();
      try {
        const tx = db.transaction(DELIVERY_OFFLINE_STORE, 'readwrite');
        tx.objectStore(DELIVERY_OFFLINE_STORE).put(cloneAction(action));
        await transactionDone(tx);
      } finally {
        db.close();
      }
    },
    async get(id) {
      const db = await openDeliveryOfflineDb();
      try {
        const tx = db.transaction(DELIVERY_OFFLINE_STORE, 'readonly');
        const row = await requestResult(tx.objectStore(DELIVERY_OFFLINE_STORE).get(id));
        return row ? cloneAction(row) : null;
      } finally {
        db.close();
      }
    },
    async list(scope) {
      const db = await openDeliveryOfflineDb();
      try {
        const tx = db.transaction(DELIVERY_OFFLINE_STORE, 'readonly');
        const store = tx.objectStore(DELIVERY_OFFLINE_STORE);
        const rows = scope
          ? await requestResult(store.index('scope').getAll(scope))
          : await requestResult(store.getAll());
        return sortActions((rows as DeliveryOfflineAction[]).map(cloneAction));
      } finally {
        db.close();
      }
    },
    async delete(id) {
      const db = await openDeliveryOfflineDb();
      try {
        const tx = db.transaction(DELIVERY_OFFLINE_STORE, 'readwrite');
        tx.objectStore(DELIVERY_OFFLINE_STORE).delete(id);
        await transactionDone(tx);
      } finally {
        db.close();
      }
    },
    async clear(scope) {
      const db = await openDeliveryOfflineDb();
      try {
        const tx = db.transaction(DELIVERY_OFFLINE_STORE, 'readwrite');
        const store = tx.objectStore(DELIVERY_OFFLINE_STORE);
        if (!scope) {
          store.clear();
        } else {
          const keys = await requestResult(store.index('scope').getAllKeys(scope));
          for (const key of keys) store.delete(key);
        }
        await transactionDone(tx);
      } finally {
        db.close();
      }
    },
  };
}

function defaultStore(): DeliveryOfflineQueueStore {
  if (typeof indexedDB !== 'undefined') {
    try {
      return createIndexedDbDeliveryOfflineQueueStore();
    } catch {
      /* fall through to memory */
    }
  }
  return createMemoryDeliveryOfflineQueueStore();
}

let defaultQueue: DeliveryOfflineQueue | null = null;

export function getDefaultDeliveryOfflineQueue(): DeliveryOfflineQueue {
  if (!defaultQueue) defaultQueue = new DeliveryOfflineQueue({ store: defaultStore() });
  return defaultQueue;
}

export function buildDeliveryOfflineIdempotencyKey(
  nowMs: number = Date.now(),
  random: () => number = Math.random,
): string {
  const suffix = Math.floor(Math.max(0, Math.min(0.999999, random())) * 0xffffffff)
    .toString(36)
    .padStart(7, '0');
  return `delivery-offline-${nowMs.toString(36)}-${suffix}`;
}

export function isValidDeliveryOfflinePath(value: unknown): boolean {
  const path = typeof value === 'string' ? value.trim() : '';
  if (!path || path.length > 500) return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (path.includes('://') || path.includes('..')) return false;
  return /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/.test(path);
}

function validateInput(input: DeliveryOfflineActionInput): void {
  if (!input || typeof input !== 'object') throw new Error('Offline action input is required');
  if (!String(input.scope ?? '').trim()) throw new Error('Offline action scope is required');
  if (!['status', 'otp', 'photo'].includes(input.kind)) {
    throw new Error(`Unsupported offline action kind '${String((input as any).kind)}'`);
  }
  if (!isValidDeliveryOfflinePath(input.path)) {
    throw new Error('Offline action path must be an API-relative path without scheme or traversal');
  }
  if (input.body !== undefined && (typeof input.body !== 'object' || input.body === null || Array.isArray(input.body))) {
    throw new Error('Offline action body must be an object');
  }
  if (input.idempotencyKey !== undefined) {
    const key = String(input.idempotencyKey).trim();
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
      throw new Error('Offline action idempotencyKey must be 8-128 safe characters');
    }
  }
  if (input.attachments !== undefined) {
    if (!Array.isArray(input.attachments)) throw new Error('Offline attachments must be an array');
    for (const file of input.attachments) {
      if (!file || typeof file.name !== 'string' || !file.name.trim()) {
        throw new Error('Offline attachment name is required');
      }
      if (
        !file.blob ||
        typeof file.blob !== 'object' ||
        typeof (file.blob as any).size !== 'number'
      ) {
        throw new Error('Offline attachment blob is required');
      }
    }
  }
}

export interface DeliveryOfflineFlushHeadersContext {
  action: DeliveryOfflineAction;
}

export interface DeliveryOfflineFlushOptions {
  scope?: string;
  baseUrl?: string;
  headers?:
    | Record<string, string>
    | ((context: DeliveryOfflineFlushHeadersContext) =>
        | Record<string, string>
        | Promise<Record<string, string>>);
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  credentials?: RequestCredentials;
}

export interface DeliveryOfflineFlushResponse {
  actionId: string;
  idempotencyKey: string;
  statusCode: number;
  replayed?: boolean;
  body?: any;
  error?: string;
}

export interface DeliveryOfflineFlushResult {
  online: boolean;
  synced: number;
  failed: number;
  pending: number;
  failedQueued: number;
  skippedOffline?: boolean;
  inProgress?: boolean;
  firstError?: string;
  responses: DeliveryOfflineFlushResponse[];
}

const activeFlushes = new WeakMap<DeliveryOfflineQueue, Set<string>>();
const QUEUE_EVENT = 'wh-delivery-offline-queue-change';

export function resolveDefaultDeliveryApiBaseUrl(): string {
  try {
    const envUrl = String(
      (import.meta as any).env?.VITE_API_URL ||
        (import.meta as any).env?.VITE_API_BASE_URL ||
        '/api/v1',
    ).trim();
    return (envUrl || '/api/v1').replace(/\/+$/, '');
  } catch {
    return '/api/v1';
  }
}

function defaultIsOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function readResponseMessage(payload: any, fallback: string): string {
  const message = payload?.message;
  if (Array.isArray(message)) return message.filter(Boolean).map(String).join(', ') || fallback;
  if (typeof message === 'string' && message.trim()) return message;
  return fallback;
}

async function sendDeliveryOfflineAction(
  action: DeliveryOfflineAction,
  options: DeliveryOfflineFlushOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = String(options.baseUrl ?? resolveDefaultDeliveryApiBaseUrl()).replace(/\/+$/, '');
  const url = `${baseUrl}${action.path}`;
  const dynamicHeaders =
    typeof options.headers === 'function'
      ? await options.headers({ action })
      : options.headers ?? {};
  const headers: Record<string, string> = { ...dynamicHeaders, 'Idempotency-Key': action.idempotencyKey };

  let body: BodyInit;
  if (action.attachments && action.attachments.length > 0) {
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === 'content-type') delete headers[name];
    }
    const form = new FormData();
    if (action.body && Object.keys(action.body).length > 0) {
      form.append('payload', JSON.stringify(action.body));
    }
    for (const [index, file] of action.attachments.entries()) {
      form.append('files', file.blob, file.name || `file-${index + 1}`);
    }
    body = form;
  } else {
    if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    body = JSON.stringify(action.body ?? {});
  }

  return fetchImpl(url, {
    method: 'POST',
    headers,
    body,
    ...(options.credentials ? { credentials: options.credentials } : {}),
  });
}

/**
 * Offline action queue for delivery status taps, OTP verification and photo
 * uploads (Plan Section 8.4 / Chunk 4.7). Every action gets one stable
 * Idempotency-Key that is reused for all retries, and flush deletes an action
 * only after a 2xx response. Transient/network failures stay pending in FIFO
 * order; permanent 4xx responses are kept for review and never auto-replayed.
 */
export class DeliveryOfflineQueue {
  private readonly store: DeliveryOfflineQueueStore;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly listeners = new Set<() => void>();
  private sequence = 0;

  constructor(
    options: {
      store?: DeliveryOfflineQueueStore;
      now?: () => Date;
      random?: () => number;
    } = {},
  ) {
    this.store = options.store ?? createMemoryDeliveryOfflineQueueStore();
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* listener errors must not break queue persistence */
      }
    }
    try {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail: { queue: this } }));
      }
    } catch {
      /* ignore */
    }
  }

  async list(scope?: string): Promise<DeliveryOfflineAction[]> {
    return this.store.list(scope);
  }

  async get(id: string): Promise<DeliveryOfflineAction | null> {
    return this.store.get(id);
  }

  async enqueue(input: DeliveryOfflineActionInput): Promise<DeliveryOfflineAction> {
    validateInput(input);
    const scope = String(input.scope).trim();
    const path = String(input.path).trim();
    const coalesceKey =
      input.coalesceKey ?? (input.kind === 'photo' ? undefined : `${input.kind}:${path}`);

    if (coalesceKey) {
      const existing = (await this.list(scope)).find(
        (row) => row.coalesceKey === coalesceKey && row.status === 'pending',
      );
      if (existing) {
        // A never-attempted tap can be updated in place; once a request may have
        // reached the server (attempts > 0), keep the existing payload/key so a
        // repeated offline tap cannot create a second logical mutation.
        if (existing.attempts > 0) return existing;
        const updated: DeliveryOfflineAction = {
          ...existing,
          body: { ...(input.body ?? {}) },
          ...(input.attachments !== undefined
            ? { attachments: input.attachments.map((file) => ({ ...file })) }
            : {}),
          updatedAt: this.now().toISOString(),
          lastError: undefined,
          lastStatusCode: undefined,
        };
        await this.store.put(updated);
        this.emit();
        return cloneAction(updated);
      }
    }

    const now = this.now();
    this.sequence += 1;
    const randomPart = Math.floor(Math.max(0, Math.min(0.999999, this.random())) * 0xffffff)
      .toString(36)
      .padStart(5, '0');
    const id = `doa_${now.getTime().toString(36)}_${this.sequence.toString(36)}_${randomPart}`;
    const idempotencyKey = input.idempotencyKey
      ? String(input.idempotencyKey).trim()
      : buildDeliveryOfflineIdempotencyKey(now.getTime(), this.random);
    const action: DeliveryOfflineAction = {
      id,
      scope,
      kind: input.kind,
      path,
      body: { ...(input.body ?? {}) },
      ...(input.attachments !== undefined
        ? { attachments: input.attachments.map((file) => ({ ...file })) }
        : {}),
      idempotencyKey,
      ...(coalesceKey ? { coalesceKey } : {}),
      status: 'pending',
      attempts: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    await this.store.put(action);
    this.emit();
    return cloneAction(action);
  }

  async remove(id: string): Promise<void> {
    await this.store.delete(id);
    this.emit();
  }

  async clear(scope?: string): Promise<void> {
    await this.store.clear(scope);
    this.emit();
  }

  async retryFailed(id: string): Promise<DeliveryOfflineAction | null> {
    const existing = await this.store.get(id);
    if (!existing) return null;
    if (existing.status !== 'failed') return cloneAction(existing);
    const updated: DeliveryOfflineAction = {
      ...existing,
      status: 'pending',
      updatedAt: this.now().toISOString(),
      lastError: undefined,
      lastStatusCode: undefined,
    };
    await this.store.put(updated);
    this.emit();
    return cloneAction(updated);
  }

  private async recordAttempt(
    id: string,
    patch: Partial<Pick<DeliveryOfflineAction, 'status' | 'attempts' | 'lastError' | 'lastStatusCode' | 'lastAttemptAt'>>,
  ): Promise<void> {
    const existing = await this.store.get(id);
    if (!existing) return;
    await this.store.put({
      ...existing,
      ...patch,
      updatedAt: this.now().toISOString(),
    });
    this.emit();
  }

  /**
   * Replays pending actions FIFO with stable idempotency keys. A dropped
   * response after server commit is retried with the same key, so the backend
   * idempotency interceptor returns the cached response instead of mutating
   * the job/proof twice. Concurrent flushes for the same queue+scope are
   * skipped.
   */
  async flush(options: DeliveryOfflineFlushOptions = {}): Promise<DeliveryOfflineFlushResult> {
    const scope = options.scope;
    const isOnline = options.isOnline ?? defaultIsOnline;
    if (!isOnline()) {
      const rows = await this.list(scope);
      return {
        online: false,
        synced: 0,
        failed: 0,
        pending: rows.filter((row) => row.status === 'pending').length,
        failedQueued: rows.filter((row) => row.status === 'failed').length,
        skippedOffline: true,
        responses: [],
      };
    }

    const lockKey = scope || '*';
    const active = activeFlushes.get(this) ?? new Set<string>();
    if (active.has(lockKey)) {
      const rows = await this.list(scope);
      return {
        online: true,
        synced: 0,
        failed: 0,
        pending: rows.filter((row) => row.status === 'pending').length,
        failedQueued: rows.filter((row) => row.status === 'failed').length,
        inProgress: true,
        responses: [],
      };
    }
    active.add(lockKey);
    activeFlushes.set(this, active);

    let synced = 0;
    let failed = 0;
    let firstError: string | undefined;
    const responses: DeliveryOfflineFlushResponse[] = [];

    try {
      const rows = (await this.list(scope)).filter((row) => row.status === 'pending');
      for (const planned of rows) {
        const action = await this.store.get(planned.id);
        if (!action || action.status !== 'pending') continue;
        const attemptedAt = this.now().toISOString();
        try {
          const response = await sendDeliveryOfflineAction(action, options);
          let payload: any = null;
          try {
            payload = await response.json();
          } catch {
            payload = null;
          }
          if (response.ok) {
            await this.remove(action.id);
            synced += 1;
            responses.push({
              actionId: action.id,
              idempotencyKey: action.idempotencyKey,
              statusCode: response.status,
              replayed:
                String(response.headers?.get?.('Idempotency-Replayed') ?? '').toLowerCase() === 'true',
              body: payload,
            });
            continue;
          }

          const errorMessage = readResponseMessage(payload, `Offline sync failed (${response.status})`);
          firstError = firstError || errorMessage;
          if (response.status === 408 || response.status === 429 || response.status >= 500) {
            await this.recordAttempt(action.id, {
              status: 'pending',
              attempts: action.attempts + 1,
              lastError: errorMessage,
              lastStatusCode: response.status,
              lastAttemptAt: attemptedAt,
            });
            responses.push({
              actionId: action.id,
              idempotencyKey: action.idempotencyKey,
              statusCode: response.status,
              error: errorMessage,
            });
            // Stop on transient server failure to preserve action order.
            break;
          }

          // Permanent 4xx (validation/conflict/auth): keep for review, never auto-retry.
          await this.recordAttempt(action.id, {
            status: 'failed',
            attempts: action.attempts + 1,
            lastError: errorMessage,
            lastStatusCode: response.status,
            lastAttemptAt: attemptedAt,
          });
          failed += 1;
          responses.push({
            actionId: action.id,
            idempotencyKey: action.idempotencyKey,
            statusCode: response.status,
            error: errorMessage,
          });
        } catch (error: any) {
          const message = String(error?.message || error || 'Network error while replaying actions');
          firstError = firstError || message;
          await this.recordAttempt(action.id, {
            status: 'pending',
            attempts: action.attempts + 1,
            lastError: message,
            lastAttemptAt: attemptedAt,
          });
          responses.push({
            actionId: action.id,
            idempotencyKey: action.idempotencyKey,
            statusCode: 0,
            error: message,
          });
          // Network likely dropped: stop and keep remaining actions in order.
          break;
        }
      }

      const remaining = await this.list(scope);
      return {
        online: true,
        synced,
        failed,
        pending: remaining.filter((row) => row.status === 'pending').length,
        failedQueued: remaining.filter((row) => row.status === 'failed').length,
        ...(firstError ? { firstError } : {}),
        responses,
      };
    } finally {
      active.delete(lockKey);
      if (active.size === 0) activeFlushes.delete(this);
    }
  }
}

export interface DeliveryOfflineQueueSnapshot {
  online: boolean;
  pending: number;
  failed: number;
  syncing: boolean;
  lastSynced: number;
  lastError?: string;
  lastResult?: DeliveryOfflineFlushResult;
}

export interface DeliveryOfflineEventTargetLike {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface DeliveryOfflineQueueControllerOptions {
  queue?: DeliveryOfflineQueue;
  scope?: string;
  flushOptions?: Omit<DeliveryOfflineFlushOptions, 'scope'>;
  isOnline?: () => boolean;
  target?: DeliveryOfflineEventTargetLike | null;
  onSynced?: (result: DeliveryOfflineFlushResult) => void;
}

/**
 * Framework-agnostic reconnect controller for the delivery offline queue.
 * Listens to online/offline events, tracks queue counts, auto-replays on
 * reconnect and exposes an immutable snapshot for React's useSyncExternalStore.
 */
export class DeliveryOfflineQueueController {
  readonly queue: DeliveryOfflineQueue;
  private readonly scope?: string;
  private readonly flushOptions: DeliveryOfflineFlushOptions;
  private readonly isOnline: () => boolean;
  private readonly target: DeliveryOfflineEventTargetLike | null;
  private readonly onSynced?: (result: DeliveryOfflineFlushResult) => void;
  private readonly listeners = new Set<() => void>();
  private started = false;
  private unsubscribeQueue?: () => void;
  private flushing?: Promise<DeliveryOfflineFlushResult>;
  private snapshot: DeliveryOfflineQueueSnapshot;

  constructor(options: DeliveryOfflineQueueControllerOptions = {}) {
    this.queue = options.queue ?? getDefaultDeliveryOfflineQueue();
    this.scope = options.scope;
    this.flushOptions = { ...(options.flushOptions ?? {}), ...(options.scope ? { scope: options.scope } : {}) };
    this.isOnline = options.isOnline ?? defaultIsOnline;
    this.target =
      options.target !== undefined
        ? options.target
        : typeof window !== 'undefined'
          ? window
          : null;
    this.onSynced = options.onSynced;
    this.snapshot = {
      online: this.isOnline(),
      pending: 0,
      failed: 0,
      syncing: false,
      lastSynced: 0,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): DeliveryOfflineQueueSnapshot {
    return this.snapshot;
  }

  private update(patch: Partial<DeliveryOfflineQueueSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* ignore */
      }
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.target?.addEventListener('online', this.handleOnline);
    this.target?.addEventListener('offline', this.handleOffline);
    this.unsubscribeQueue = this.queue.subscribe(() => {
      void this.refresh();
    });
    this.update({ online: this.isOnline() });
    void this.refresh().then(() => {
      if (this.started && this.isOnline()) void this.flush();
    });
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.target?.removeEventListener('online', this.handleOnline);
    this.target?.removeEventListener('offline', this.handleOffline);
    this.unsubscribeQueue?.();
    this.unsubscribeQueue = undefined;
  }

  private readonly handleOnline = (): void => {
    this.update({ online: true });
    void this.flush();
  };

  private readonly handleOffline = (): void => {
    this.update({ online: false });
  };

  async refresh(): Promise<void> {
    try {
      const rows = await this.queue.list(this.scope);
      this.update({
        pending: rows.filter((row) => row.status === 'pending').length,
        failed: rows.filter((row) => row.status === 'failed').length,
      });
    } catch {
      /* storage may be unavailable in private mode; keep last snapshot */
    }
  }

  async enqueue(input: Omit<DeliveryOfflineActionInput, 'scope'> & { scope?: string }): Promise<DeliveryOfflineAction> {
    const action = await this.queue.enqueue({
      ...input,
      scope: input.scope ?? this.scope ?? '',
    });
    await this.refresh();
    if (this.started && this.isOnline()) void this.flush();
    return action;
  }

  async flush(): Promise<DeliveryOfflineFlushResult> {
    if (this.flushing) return this.flushing;
    if (!this.isOnline()) {
      const result = await this.queue.flush(this.flushOptions);
      await this.refresh();
      return result;
    }
    this.update({ syncing: true, lastError: undefined });
    this.flushing = this.queue
      .flush(this.flushOptions)
      .then(async (result) => {
        await this.refresh();
        this.update({
          syncing: false,
          ...(result.synced > 0 ? { lastSynced: this.snapshot.lastSynced + result.synced } : {}),
          ...(result.firstError ? { lastError: result.firstError } : {}),
          lastResult: result,
        });
        if (result.synced > 0) this.onSynced?.(result);
        return result;
      })
      .catch(async (error: any) => {
        const message = String(error?.message || error || 'Offline sync failed');
        await this.refresh();
        this.update({ syncing: false, lastError: message });
        return {
          online: this.isOnline(),
          synced: 0,
          failed: 0,
          pending: this.snapshot.pending,
          failedQueued: this.snapshot.failed,
          firstError: message,
          responses: [],
        } satisfies DeliveryOfflineFlushResult;
      })
      .finally(() => {
        this.flushing = undefined;
      });
    return this.flushing;
  }

  async retryFailed(id: string): Promise<DeliveryOfflineAction | null> {
    const action = await this.queue.retryFailed(id);
    await this.refresh();
    if (action && this.started && this.isOnline()) void this.flush();
    return action;
  }

  async discard(id: string): Promise<void> {
    await this.queue.remove(id);
    await this.refresh();
  }

  async clear(): Promise<void> {
    await this.queue.clear(this.scope);
    await this.refresh();
  }
}
