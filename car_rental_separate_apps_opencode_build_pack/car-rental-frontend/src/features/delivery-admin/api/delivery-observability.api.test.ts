import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  alertCounts,
  deliveryObservabilityApi,
  findRunbook,
  formatObsDuration,
  formatObsRatio,
  formatObsValue,
  observabilityTone,
  sloCounts,
} from '@/features/delivery-admin/api/delivery-observability.api';
import { ROUTE_PERMISSIONS } from '@/app/route-permissions';
import { ADMIN_NAV } from '@/app/nav';

describe('delivery observability API + helpers (Chunk 7.5)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('loads the tenant observability dashboard from the admin contract route', async () => {
    await deliveryObservabilityApi.get();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/delivery/observability');
  });

  it('maps statuses, durations, percentages and alert/SLO counts', () => {
    expect(observabilityTone('healthy')).toBe('ok');
    expect(observabilityTone('ok')).toBe('ok');
    expect(observabilityTone('warning')).toBe('warn');
    expect(observabilityTone('breached')).toBe('danger');
    expect(observabilityTone('critical')).toBe('danger');
    expect(observabilityTone('unknown')).toBe('neutral');

    expect(formatObsDuration(250)).toBe('250 ms');
    expect(formatObsDuration(1500)).toBe('1.5 s');
    expect(formatObsDuration(15_000)).toBe('15 s');
    expect(formatObsDuration(90_000)).toBe('1.5 m');
    expect(formatObsDuration(3_600_000)).toBe('1.0 h');
    expect(formatObsDuration(-1)).toBe('0 ms');
    expect(formatObsValue(99.8, 'pct')).toBe('99.8%');
    expect(formatObsValue(1500, 'ms')).toBe('1.5 s');
    expect(formatObsValue(3, 'count')).toBe('3');
    expect(formatObsRatio(0.074)).toBe('7.4%');
    expect(formatObsRatio(undefined)).toBe('0%');

    expect(
      alertCounts([
        { code: 'a', severity: 'critical' } as any,
        { code: 'b', severity: 'warning' } as any,
        { code: 'c', severity: 'warning' } as any,
      ]),
    ).toEqual({ total: 3, critical: 1, warning: 2 });
    expect(
      sloCounts([
        { key: 'a', status: 'healthy' } as any,
        { key: 'b', status: 'warning' } as any,
        { key: 'c', status: 'breached' } as any,
        { key: 'd', ok: true } as any,
      ]),
    ).toEqual({ total: 4, healthy: 2, warning: 1, breached: 1 });

    const runbooks = [
      { id: 'api-errors', title: 'API errors', summary: 's', steps: ['a', 'b', 'c'] },
      { id: 'outbox-dlq', title: 'Outbox', summary: 's', steps: ['a', 'b', 'c'] },
    ];
    expect(findRunbook(runbooks, 'outbox-dlq')?.title).toBe('Outbox');
    expect(findRunbook(runbooks, 'missing')).toBeUndefined();
    expect(findRunbook(undefined, 'api-errors')).toBeUndefined();
  });

  it('registers the observability route permission and admin nav entry', () => {
    expect(ROUTE_PERMISSIONS.deliveryObservability).toBe('settings.manage');
    expect(JSON.stringify(ADMIN_NAV)).toContain('/admin/delivery/observability');
    expect(JSON.stringify(ADMIN_NAV)).toContain('Delivery observability');
  });
});
