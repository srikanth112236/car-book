import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  enqueueCustomerCancelRideAction,
  enqueueRiderRideAction,
  flushCustomerRideOfflineActions,
  isRideOfflineNetworkFailure,
  resolveCustomerOfflineScopeFromIdentity,
  resolveRiderOfflineScopeFromToken,
} from './rides-offline-actions';
import { clearRidesOfflineQueue, listRidesOfflineActions } from './rides-offline-queue';

function base64Url(value: string): string {
  return (globalThis as any).Buffer.from(value, 'utf8').toString('base64url');
}

function fakeJwt(payload: Record<string, any>): string {
  return `${base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64Url(
    JSON.stringify(payload),
  )}.signature`;
}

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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rides offline action scopes + enqueue helpers (Phase 7.4)', () => {
  it('derives stable rider scopes from JWT claims and fallback token fingerprints', () => {
    expect(resolveRiderOfflineScopeFromToken(fakeJwt({ riderId: 'rider_a' }))).toBe('rider:rider_a');
    expect(
      resolveRiderOfflineScopeFromToken(fakeJwt({ deliveryRiderId: 'rider_b' })),
    ).toBe('rider:rider_b');
    const fallback1 = resolveRiderOfflineScopeFromToken('rider-e2e-token');
    const fallback2 = resolveRiderOfflineScopeFromToken('rider-e2e-token');
    expect(fallback1).toMatch(/^rider:token:[0-9a-f]{8}$/);
    expect(fallback1).toBe(fallback2);
    expect(resolveRiderOfflineScopeFromToken('')).toBeNull();
  });

  it('derives customer scopes from identity and enqueues scoped cancel actions', () => {
    const store = new MemoryStorage();
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('window', {
      localStorage: store,
      dispatchEvent: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    vi.stubGlobal('navigator', { onLine: true });
    expect(
      resolveCustomerOfflineScopeFromIdentity({
        companyId: 'comp_a',
        customerId: 'cust_a',
      }),
    ).toBe('customer:comp_a:cust_a');
    store.setItem('wh-rider-access-token', fakeJwt({ riderId: 'rider_a' }));
    const riderAction = enqueueRiderRideAction(
      'rider-drop-verify',
      'rd_1',
      { otp: '1234' },
      { idempotencyKey: 'rides-drop-key-001' },
    );
    expect(riderAction).toMatchObject({
      scope: 'rider:rider_a',
      role: 'rider',
      kind: 'rider-drop-verify',
      rideId: 'rd_1',
      idempotencyKey: 'rides-drop-key-001',
      coalesceKey: 'rider-drop-verify:rd_1',
    });
    store.setItem(
      'wh-customer-identity',
      JSON.stringify({ companyId: 'comp_a', customerId: 'cust_a' }),
    );
    const cancelAction = enqueueCustomerCancelRideAction(
      'rd_1',
      { reasonCode: 'changed_plan' },
      'rides-cancel-key-001',
    );
    expect(cancelAction).toMatchObject({
      scope: 'customer:comp_a:cust_a',
      role: 'customer',
      kind: 'customer-cancel',
      idempotencyKey: 'rides-cancel-key-001',
    });
    expect(listRidesOfflineActions()).toHaveLength(2);
    expect(isRideOfflineNetworkFailure({ status: 0 })).toBe(true);
    expect(isRideOfflineNetworkFailure({ status: 409 })).toBe(false);

    // Offline browser state skips customer flush attempts.
    vi.stubGlobal('navigator', { onLine: false });
    return expect(flushCustomerRideOfflineActions()).resolves.toMatchObject({
      attempted: 0,
      synced: 0,
      online: false,
    });
  });

  it('clears scoped queues independently', () => {
    const store = new MemoryStorage();
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('window', {
      dispatchEvent: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    expect(clearRidesOfflineQueue('rider:unknown')).toBe(0);
  });
});
