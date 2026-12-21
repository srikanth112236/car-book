import { describe, expect, it, vi } from 'vitest';
import {
  RIDES_OFFLINE_EVENT,
  RIDES_OFFLINE_STORAGE_KEY,
  clearRidesOfflineQueue,
  countRidesOfflineActions,
  discardFailedRidesOfflineActions,
  enqueueRidesOfflineAction,
  flushRidesOfflineQueue,
  isRidesOfflineNetworkError,
  listRidesOfflineActions,
  newRidesOfflineIdempotencyKey,
  removeRidesOfflineAction,
  retryFailedRidesOfflineActions,
  subscribeRidesOfflineQueue,
} from './rides-offline-queue';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

function withStorage() {
  const store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
  return store;
}

function enqueue(overrides: Record<string, any> = {}) {
  return enqueueRidesOfflineAction({
    scope: 'rider:rider_a',
    role: 'rider',
    kind: 'rider-arrive-pickup',
    rideId: 'rd_1',
    body: { lat: 17.44, lng: 78.39, accuracyM: 8 },
    coalesceKey: 'rider-arrive-pickup:rd_1',
    ...overrides,
  });
}

describe('rides offline queue (Phase 7.4)', () => {
  it('persists actions under scoped ids with stable idempotency keys and emits change events', () => {
    const store = withStorage();
    const events: string[] = [];
    const listener = () => events.push('change');
    vi.stubGlobal('window', {
      addEventListener: (name: string, handler: any) => {
        if (name === RIDES_OFFLINE_EVENT) (window as any).__handler = handler;
      },
      removeEventListener: vi.fn(),
      dispatchEvent: (event: Event) => {
        if (event.type === RIDES_OFFLINE_EVENT) (window as any).__handler?.();
        return true;
      },
    });
    const unsubscribe = subscribeRidesOfflineQueue(listener);
    const action = enqueue({ idempotencyKey: 'rides-arrive-key-01' });
    expect(action).toMatchObject({
      scope: 'rider:rider_a',
      role: 'rider',
      kind: 'rider-arrive-pickup',
      rideId: 'rd_1',
      idempotencyKey: 'rides-arrive-key-01',
      status: 'pending',
      attempts: 0,
    });
    expect(events).toEqual(['change']);
    expect(listRidesOfflineActions('rider:rider_a')).toHaveLength(1);
    expect(listRidesOfflineActions('rider:rider_b')).toHaveLength(0);
    const raw = JSON.parse(store.getItem(RIDES_OFFLINE_STORAGE_KEY)!);
    expect(raw[0].idempotencyKey).toBe('rides-arrive-key-01');
    unsubscribe();
  });

  it('coalesces un-attempted duplicate status actions but preserves an attempted stable key', () => {
    withStorage();
    const first = enqueue({ idempotencyKey: 'rides-ar-1-key-0001' });
    const merged = enqueue({
      idempotencyKey: 'rides-ar-1-key-0002',
      body: { lat: 17.45, lng: 78.4, accuracyM: 10 },
    });
    expect(merged.id).toBe(first.id);
    expect(merged.idempotencyKey).toBe('rides-ar-1-key-0002');
    expect(merged.body).toEqual({ lat: 17.45, lng: 78.4, accuracyM: 10 });
    const rows = listRidesOfflineActions('rider:rider_a');
    rows[0].attempts = 1;
    localStorage.setItem(RIDES_OFFLINE_STORAGE_KEY, JSON.stringify(rows));
    const attempted = enqueue({
      idempotencyKey: 'rides-ar-1-key-0003',
      body: { lat: 17.46, lng: 78.41 },
    });
    expect(attempted.idempotencyKey).toBe('rides-ar-1-key-0002');
    expect(listRidesOfflineActions()).toHaveLength(1);
  });

  it('validates action input and rejects role/kind mismatches', () => {
    withStorage();
    expect(() => enqueue({ scope: '' })).toThrow('scope is required');
    expect(() => enqueue({ kind: 'customer-cancel' })).toThrow('does not belong to role');
    expect(() => enqueue({ rideId: '' })).toThrow('rideId is required');
    expect(() => enqueue({ body: [] as any })).toThrow('body must be an object');
    expect(() => enqueue({ idempotencyKey: 'short' })).toThrow('idempotencyKey');
    expect(() => enqueue({ kind: 'bad-kind' as any })).toThrow('Unsupported offline action kind');
  });

  it('replays FIFO with the same key, removes successes, keeps transient pending and fails permanent 4xx', async () => {
    withStorage();
    const a = enqueue({ idempotencyKey: 'rides-key-arrive01', kind: 'rider-arrive-pickup', coalesceKey: 'a' });
    const b = enqueue({
      kind: 'rider-pickup-verify',
      body: { otp: '123456' },
      idempotencyKey: 'rides-key-verify02',
      coalesceKey: 'b',
    });
    const c = enqueue({
      kind: 'rider-cancel',
      body: { reasonCode: 'vehicle_issue' },
      idempotencyKey: 'rides-key-cancel03',
      coalesceKey: 'c',
    });
    const seen: Array<{ kind: string; key: string }> = [];
    const result = await flushRidesOfflineQueue({
      scope: 'rider:rider_a',
      isOnline: () => true,
      execute: async (action) => {
        seen.push({ kind: action.kind, key: action.idempotencyKey });
        if (action.kind === 'rider-pickup-verify') {
          const error: any = new Error('Network timeout');
          error.status = 0;
          throw error;
        }
        if (action.kind === 'rider-cancel') {
          const error: any = new Error('OTP expired');
          error.status = 409;
          throw error;
        }
        return { ok: true };
      },
    });
    expect(seen).toEqual([
      { kind: 'rider-arrive-pickup', key: 'rides-key-arrive01' },
      { kind: 'rider-pickup-verify', key: 'rides-key-verify02' },
      { kind: 'rider-cancel', key: 'rides-key-cancel03' },
    ]);
    expect(result).toMatchObject({
      attempted: 3,
      synced: 1,
      failed: 1,
      pending: 1,
      failedQueued: 1,
      online: true,
    });
    expect(listRidesOfflineActions().map((row) => row.kind)).toEqual([
      'rider-pickup-verify',
      'rider-cancel',
    ]);
    const pending = listRidesOfflineActions().find((row) => row.kind === 'rider-pickup-verify')!;
    expect(pending).toMatchObject({ status: 'pending', attempts: 1, lastError: 'Network timeout' });
    const failed = listRidesOfflineActions().find((row) => row.kind === 'rider-cancel')!;
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, lastStatusCode: 409 });

    // Failed rows are not auto-replayed until retried explicitly.
    const retried = retryFailedRidesOfflineActions('rider:rider_a');
    expect(retried).toBe(1);
    expect(countRidesOfflineActions()).toEqual({ pending: 2, failed: 0, total: 2 });
    expect(discardFailedRidesOfflineActions()).toBe(0);
    expect(clearRidesOfflineQueue('rider:rider_a')).toBe(2);
    expect(listRidesOfflineActions()).toHaveLength(0);
  });

  it('does not attempt when offline and classifies transient vs permanent errors', async () => {
    withStorage();
    enqueue({ idempotencyKey: 'rides-key-offline-1' });
    const execute = vi.fn();
    const offline = await flushRidesOfflineQueue({
      scope: 'rider:rider_a',
      isOnline: () => false,
      execute,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(offline).toMatchObject({ online: false, pending: 1, synced: 0 });
    expect(isRidesOfflineNetworkError({ status: 0 })).toBe(true);
    expect(isRidesOfflineNetworkError({ status: 503 })).toBe(true);
    expect(isRidesOfflineNetworkError({ status: 429 })).toBe(true);
    expect(isRidesOfflineNetworkError(new Error('Failed to fetch'))).toBe(true);
    expect(isRidesOfflineNetworkError({ status: 409, message: 'conflict' })).toBe(false);
    expect(isRidesOfflineNetworkError({ status: 422, message: 'invalid' })).toBe(false);
    expect(newRidesOfflineIdempotencyKey('rides-test')).toMatch(/^rides-test-/);
    const a = enqueue({ idempotencyKey: 'rides-remove-0001', coalesceKey: 'rm' });
    expect(removeRidesOfflineAction(a.id)).toBe(true);
    expect(listRidesOfflineActions()).toHaveLength(1);
  });
});
