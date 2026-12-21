import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  newRidesComplianceIdempotencyKey,
  ridesComplianceApi,
  validateRideComplianceUpdatePayload,
  validateRideLedgerAdjustmentPayload,
} from './rides-compliance.api';

describe('rides admin compliance + ledger adjustment API (Phase 7.3)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('reads compliance/linked account and updates compliance with Idempotency-Key', async () => {
    await ridesComplianceApi.getCompliance('rider/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/riders/rider%2F1/compliance');

    await ridesComplianceApi.getLinkedAccount('rider/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/riders/rider%2F1/linked-account');

    const payload = {
      duesCaps: { softPaise: 2000, hardPaise: 4000 },
      clearDuesCaps: false,
      reason: 'Dues cap review',
    };
    await ridesComplianceApi.updateCompliance('rider_1', payload, 'rides-compliance-key-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/riders/rider_1/compliance', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'rides-compliance-key-1' },
      body: payload,
    });
  });

  it('posts ledger adjustments with Idempotency-Key and validates inputs', async () => {
    const payload = {
      type: 'adjustment' as const,
      amountPaise: -500,
      reason: 'Goodwill adjustment',
      referenceId: 'ticket_1',
    };
    await ridesComplianceApi.adjustLedger('rider_1', payload, 'rides-ledger-adjust-key-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/riders/rider_1/ledger-adjustments', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-ledger-adjust-key-1' },
      body: payload,
    });
    expect(newRidesComplianceIdempotencyKey()).toMatch(/^rides-compliance-.+/);
    expect(
      validateRideComplianceUpdatePayload({
        slabOverrideRateBps: 1500,
        onlineOnlyOverride: true,
        duesCaps: { softPaise: 1000 },
        reason: 'Abuse lock',
      }),
    ).toEqual({ ok: true });
    expect(
      validateRideComplianceUpdatePayload({ duesCaps: { softPaise: 4000, hardPaise: 3000 }, reason: 'Bad caps' }),
    ).toMatchObject({ ok: false });
    expect(
      validateRideLedgerAdjustmentPayload({ type: 'penalty', amountPaise: -250, reason: 'Confirm penalty' }),
    ).toEqual({ ok: true });
  });
});
