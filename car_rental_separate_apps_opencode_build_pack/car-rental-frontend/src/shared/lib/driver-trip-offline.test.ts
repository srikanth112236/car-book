import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-client', () => ({ api: vi.fn() }));

// Minimal browser stubs: this suite runs in the node environment.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, String(value)),
  removeItem: (key: string) => void store.delete(key),
};
(globalThis as any).window = {
  dispatchEvent: () => true,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};
// navigator is read-only in Node, override the property instead.
const setNavigator = (online: boolean) =>
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: online }, configurable: true, writable: true });
setNavigator(true);

import { api } from '@/lib/api-client';
import {
  flushDriverActions,
  listDriverActions,
  queueDriverAction,
} from './driver-trip-offline';

const mockedApi = vi.mocked(api);
const COMPANY = 'comp_test';
const USER = 'user_test';

describe('driver trip offline queue', () => {
  beforeEach(() => {
    store.clear();
    mockedApi.mockReset();
    setNavigator(true);
  });

  it('coalesces repeated status updates for the same trip', () => {
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b1', nextStatus: 'Started', rideAction: 'Start' });
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b1', nextStatus: 'Started', rideAction: 'Start' });
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b2', nextStatus: 'Completed', rideAction: 'Complete' });
    const rows = listDriverActions(COMPANY, USER);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.idempotencyKey)).toBe(true);
  });

  it('flushes queued booking transitions with an idempotency key and empties the queue', async () => {
    mockedApi
      .mockResolvedValueOnce(null as any) // /rides/by-booking/:id -> no ride
      .mockResolvedValueOnce({ success: true } as any); // /bookings/:id/transition
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b1', nextStatus: 'Started', rideAction: 'Start' });

    const result = await flushDriverActions(COMPANY, USER);

    expect(result).toMatchObject({ synced: 1, failed: 0 });
    expect(listDriverActions(COMPANY, USER)).toHaveLength(0);
    const [transitionUrl, transitionInit] = mockedApi.mock.calls[1] as any[];
    expect(String(transitionUrl)).toBe('/bookings/b1/transition');
    expect(transitionInit.body.to).toBe('Started');
    expect(transitionInit.body.clientActionId).toBeTruthy();
  });

  it('marks permanent (4xx) failures as failed and keeps retryable ones pending', async () => {
    mockedApi.mockRejectedValueOnce(Object.assign(new Error('conflict'), { statusCode: 409 }));
    queueDriverAction(COMPANY, USER, { kind: 'return-inspection', tripId: 'b1', payload: { bookingId: 'b1' } });
    await flushDriverActions(COMPANY, USER);
    let [row] = listDriverActions(COMPANY, USER);
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(1);

    // Two rejections: the ride lookup swallows its own error, the transition surfaces it.
    mockedApi.mockRejectedValueOnce(new Error('Failed to fetch')).mockRejectedValueOnce(new Error('Failed to fetch'));
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b2', nextStatus: 'Started', rideAction: 'Start' });
    await flushDriverActions(COMPANY, USER);
    row = listDriverActions(COMPANY, USER).find((item) => item.tripId === 'b2')!;
    expect(row.status).toBe('pending');
    expect(row.lastError).toMatch(/Failed to fetch/);
  });

  it('does nothing while the browser reports offline', async () => {
    setNavigator(false);
    queueDriverAction(COMPANY, USER, { kind: 'trip-status', tripId: 'b1', nextStatus: 'Started', rideAction: 'Start' });
    const result = await flushDriverActions(COMPANY, USER);
    expect(result).toMatchObject({ synced: 0, failed: 0 });
    expect(mockedApi).not.toHaveBeenCalled();
    expect(listDriverActions(COMPANY, USER)).toHaveLength(1);
  });
});
