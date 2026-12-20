import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  deliveryOpsApi,
  formatOpsDuration,
  isReassignableStatus,
  newOpsIdempotencyKey,
  slaTimerView,
  staleReasonLabel,
  validateReassignInput,
} from '@/features/delivery-admin/api/delivery-ops.api';

describe('delivery admin live ops API + helpers (Chunk 7.1)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('loads the live ops board and job list/detail from admin delivery routes', async () => {
    await deliveryOpsApi.live();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/delivery/ops/live');

    await deliveryOpsApi.listJobs({ status: 'searching_rider', zoneId: 'zone_blr', q: 'JOB01', page: 2, limit: 25 });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/delivery/jobs?status=searching_rider&zoneId=zone_blr&q=JOB01&page=2&limit=25',
    );
    await deliveryOpsApi.listJobs({ q: '  ' });
    expect(apiMock).toHaveBeenLastCalledWith('/admin/delivery/jobs');

    await deliveryOpsApi.getJob('job/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/delivery/jobs/job%2F1');
  });

  it('posts manual reassign with Idempotency-Key header and JSON body', async () => {
    const key = 'ops-reassign-abc12345';
    await deliveryOpsApi.reassignJob(
      'job_1',
      { riderId: 'rider_new', reason: 'Rider unreachable, customer waiting', revokeOldLease: true },
      key,
    );
    expect(apiMock).toHaveBeenLastCalledWith('/admin/delivery/jobs/job_1/reassign', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: {
        riderId: 'rider_new',
        reason: 'Rider unreachable, customer waiting',
        revokeOldLease: true,
      },
    });
  });

  it('validates reassign rider id and reason matching the backend contract', () => {
    expect(validateReassignInput({ riderId: 'rider_new', reason: 'Rider unreachable' })).toEqual({
      ok: true,
      errors: {},
    });
    expect(validateReassignInput({ riderId: ' r ', reason: ' tiny ' })).toEqual({
      ok: false,
      errors: {
        riderId: 'Rider ID must be 2-80 characters',
        reason: 'Reason must be at least 5 characters',
      },
    });
    expect(validateReassignInput({ riderId: 'x'.repeat(81), reason: 'y'.repeat(501) })).toEqual({
      ok: false,
      errors: {
        riderId: 'Rider ID must be 2-80 characters',
        reason: 'Reason must be at most 500 characters',
      },
    });
    expect(validateReassignInput({})).toMatchObject({ ok: false });
  });

  it('formats SLA countdowns from server deadline, including overdue timers', () => {
    const now = new Date('2026-12-19T10:00:00.000Z').getTime();
    const job = {
      slaStage: 'pickup' as const,
      slaDeadline: '2026-12-19T10:25:00.000Z',
      slaRemainingSec: 1500,
      slaOverdueSec: 0,
      slaBreached: false,
    };
    expect(slaTimerView(job, now)).toEqual({
      stage: 'pickup',
      breached: false,
      seconds: 1500,
      label: '25m 0s left',
    });
    expect(
      slaTimerView(
        {
          ...job,
          slaStage: 'dispatch',
          slaDeadline: '2026-12-19T09:55:00.000Z',
          slaRemainingSec: 0,
          slaOverdueSec: 300,
          slaBreached: true,
        },
        now,
      ),
    ).toEqual({ stage: 'dispatch', breached: true, seconds: 300, label: 'Overdue 5m 0s' });
    expect(
      slaTimerView(
        { ...job, slaDeadline: 'invalid', slaRemainingSec: 45, slaOverdueSec: 0, slaBreached: false },
        now,
      ),
    ).toMatchObject({ breached: false, seconds: 45, label: '45s left' });
    expect(formatOpsDuration(90_000)).toBe('1d 1h');
    expect(formatOpsDuration(3_725)).toBe('1h 2m');
    expect(formatOpsDuration(45)).toBe('45s');
  });

  it('knows reassignable statuses, stale-reason labels and idempotency key shape', () => {
    for (const status of ['searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup']) {
      expect(isReassignableStatus(status)).toBe(true);
    }
    for (const status of ['booked', 'picked_up', 'in_transit', 'delivered', 'cancelled', undefined]) {
      expect(isReassignableStatus(status as any)).toBe(false);
    }
    expect(staleReasonLabel('HEARTBEAT_STALE')).toBe('Heartbeat stale');
    expect(staleReasonLabel('LOCATION_SPOOFED')).toBe('Mock GPS flagged');
    expect(staleReasonLabel('CUSTOM_REASON')).toBe('custom reason');

    const key = newOpsIdempotencyKey();
    expect(key).toMatch(/^ops-reassign-[A-Za-z0-9._:-]{8,116}$/);
    expect(newOpsIdempotencyKey()).not.toBe(key);
  });
});
