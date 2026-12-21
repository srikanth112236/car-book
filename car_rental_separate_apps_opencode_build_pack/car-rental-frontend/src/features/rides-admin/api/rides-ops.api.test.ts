import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  formatRideOpsDuration,
  formatRidePaise,
  isRideReassignableStatus,
  newRidesOpsIdempotencyKey,
  ridesOpsApi,
  validateRideReassignInput,
} from './rides-ops.api';

describe('rides admin live ops API + helpers (Phase 2.6)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('loads live rides snapshot and ride detail from admin rides routes', async () => {
    await ridesOpsApi.live();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/live');

    await ridesOpsApi.getRide('rd/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rd%2F1');
  });

  it('posts manual reassign with Idempotency-Key header and body', async () => {
    const key = 'rides-reassign-abc12345';
    await ridesOpsApi.reassign(
      'rd_1',
      { riderId: 'rider_new', reason: 'Driver stalled', note: 'Ops approved' },
      key,
    );
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rd_1/reassign', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { riderId: 'rider_new', reason: 'Driver stalled', note: 'Ops approved' },
    });

    await ridesOpsApi.cancel('rd_1', { reasonCode: 'driver_no_show', note: 'Not reachable' }, 'rides-cancel-key-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rd_1/cancel', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-cancel-key-1' },
      body: { reasonCode: 'driver_no_show', note: 'Not reachable' },
    });
  });

  it('validates reassign input and statuses matching the backend contract', () => {
    expect(validateRideReassignInput({ riderId: 'rider_new', reason: 'Ops swap' })).toEqual({
      ok: true,
      errors: {},
    });
    expect(validateRideReassignInput({ reason: 'x' })).toEqual({
      ok: false,
      errors: { reason: 'Reason must be at least 2 characters' },
    });
    expect(validateRideReassignInput({ riderId: 'x', reason: 'ok', note: 'n'.repeat(501) })).toEqual({
      ok: false,
      errors: {
        riderId: 'Rider ID must be 2-80 characters when provided',
        note: 'Note must be at most 500 characters',
      },
    });
    expect(validateRideReassignInput({ reason: 'r'.repeat(201) })).toEqual({
      ok: false,
      errors: { reason: 'Reason must be at most 200 characters' },
    });
    for (const status of ['searching_driver', 'driver_assigned', 'en_route_pickup', 'arrived_pickup']) {
      expect(isRideReassignableStatus(status)).toBe(true);
    }
    for (const status of ['in_progress', 'arrived_drop', 'completed', 'cancelled_by_driver']) {
      expect(isRideReassignableStatus(status)).toBe(false);
    }
    expect(newRidesOpsIdempotencyKey()).toMatch(/^rides-reassign-.+/);
    expect(formatRideOpsDuration(95)).toBe('1m 35s');
    expect(formatRideOpsDuration(3_725)).toBe('1h 2m');
    expect(formatRidePaise(6900)).toContain('69.00');
  });
});
