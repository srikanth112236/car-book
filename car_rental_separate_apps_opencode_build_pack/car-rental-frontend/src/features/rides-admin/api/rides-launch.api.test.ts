import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  newRidesLaunchIdempotencyKey,
  parseRiderIdsInput,
  ridesLaunchApi,
} from './rides-launch.api';

describe('rides admin launch gates + manual payout API (Phase 5.6)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('loads launch gate readiness and manual payout batches', async () => {
    await ridesLaunchApi.launchGates();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/launch-gates');

    await ridesLaunchApi.manualPayoutBatches();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/manual-payout-batches');
  });

  it('creates manual payout batches with Idempotency-Key header', async () => {
    const payload = {
      zoneId: 'zone_a',
      method: 'bank' as const,
      riderIds: ['rider_1', 'rider_2'],
      notes: 'pilot batch',
    };
    await ridesLaunchApi.createManualPayoutBatch(payload, 'rides-manual-payout-abc');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/manual-payout-batches', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-manual-payout-abc' },
      body: payload,
    });
  });

  it('parses rider id input safely and builds idempotency keys', () => {
    expect(parseRiderIdsInput('rider_1, rider_2\nrider_3')).toEqual({
      ok: true,
      riderIds: ['rider_1', 'rider_2', 'rider_3'],
    });
    expect(parseRiderIdsInput('  ')).toEqual({
      ok: false,
      error: 'Enter at least one rider id (comma or newline separated)',
    });
    expect(parseRiderIdsInput('a,a')).toEqual({
      ok: false,
      error: 'Duplicate rider id: a',
    });
    expect(parseRiderIdsInput('x'.repeat(121))).toEqual({
      ok: false,
      error: 'Rider ids must be 120 characters or fewer',
    });
    expect(newRidesLaunchIdempotencyKey()).toMatch(/^rides-manual-payout-.+/);
    expect(newRidesLaunchIdempotencyKey('rides-manual-payout-test')).toMatch(
      /^rides-manual-payout-test-.+/,
    );
  });
});
