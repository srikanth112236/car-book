import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import { relayApi } from '@/features/relay/api/relay.api';

describe('relay API client', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({ success: true });
  });

  it('builds hub and journey list query strings', async () => {
    await relayApi.listHubs({ active: true, search: 'nagpur' });
    expect(apiMock).toHaveBeenLastCalledWith('/relay-hubs?active=true&search=nagpur');

    await relayApi.listJourneys({ page: 2, limit: 25, status: 'Confirmed', branchId: 'b1' });
    expect(apiMock).toHaveBeenLastCalledWith('/relay-bookings?page=2&limit=25&status=Confirmed&branchId=b1');
  });

  it('uses explicit POST endpoints for leg lifecycle actions', async () => {
    await relayApi.assignLeg('leg1', { vehicleId: 'v1', driverId: 'd1' });
    expect(apiMock).toHaveBeenLastCalledWith('/relay-legs/leg1/assign', {
      method: 'POST',
      body: { vehicleId: 'v1', driverId: 'd1' },
    });

    await relayApi.transitionLeg('leg1', 'In Progress');
    expect(apiMock).toHaveBeenLastCalledWith('/relay-legs/leg1/transition', {
      method: 'POST',
      body: { to: 'In Progress', reason: undefined, note: undefined },
    });

    await relayApi.verifyQr('leg1', 'pickup', 'LRP-token');
    expect(apiMock).toHaveBeenLastCalledWith('/relay-legs/leg1/qr-verify', {
      method: 'POST',
      body: { type: 'pickup', token: 'LRP-token', note: undefined },
    });

    await relayApi.replaceLeg('leg1', { reason: 'Breakdown' });
    expect(apiMock).toHaveBeenLastCalledWith('/relay-legs/leg1/replace', {
      method: 'POST',
      body: { reason: 'Breakdown' },
    });

    await relayApi.cancelJourney('bk1', 'Customer request');
    expect(apiMock).toHaveBeenLastCalledWith('/relay-bookings/bk1/cancel', {
      method: 'POST',
      body: { reason: 'Customer request' },
    });
  });
});
