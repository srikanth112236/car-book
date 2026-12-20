import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  newRiderAdminKey,
  normalizePlanCode,
  parseRiderIdList,
  riderAdminApi,
  riderPayoutAdminApi,
  riderPlanAdminApi,
  validateKycReviewInput,
  validatePayoutBatchInput,
  validateRiderPlanInput,
  validateSuspendInput,
} from '@/features/delivery-admin/api/delivery-riders-admin.api';
import { ROUTE_PERMISSIONS } from '@/app/route-permissions';
import { ADMIN_NAV } from '@/app/nav';

describe('delivery rider admin API + helpers (Chunk 7.2)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('lists riders/detail and posts KYC/suspension with Idempotency-Key headers', async () => {
    await riderAdminApi.listRiders({ status: 'active', zoneId: 'zone_blr', q: 'Asha', page: 2, limit: 25 });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/riders?status=active&zoneId=zone_blr&q=Asha&page=2&limit=25',
    );
    await riderAdminApi.listRiders({});
    expect(apiMock).toHaveBeenLastCalledWith('/admin/riders');

    await riderAdminApi.getRider('rider/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/riders/rider%2F1');

    await riderAdminApi.verifyRider(
      'rider_2',
      { decision: 'approve', note: 'Documents verified' },
      'rider-kyc-key-0001',
    );
    expect(apiMock).toHaveBeenLastCalledWith('/admin/riders/rider_2/verify', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rider-kyc-key-0001' },
      body: { decision: 'approve', note: 'Documents verified' },
    });

    await riderAdminApi.suspendRider(
      'rider_2',
      { suspended: true, reason: 'Safety review', until: '2026-12-31T00:00:00.000Z' },
      'rider-suspend-key-0001',
    );
    expect(apiMock).toHaveBeenLastCalledWith('/admin/riders/rider_2/suspend', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rider-suspend-key-0001' },
      body: { suspended: true, reason: 'Safety review', until: '2026-12-31T00:00:00.000Z' },
    });
  });

  it('manages rider plans through list/create/update routes', async () => {
    await riderPlanAdminApi.list();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-plans');

    const input = {
      code: 'DAILY_SAVER',
      name: 'Daily Saver',
      durationType: 'daily' as const,
      price: 399,
      gstPct: 18,
      vehicleClasses: ['2W'],
      zoneIds: ['zone_blr'],
      jobQuotaFairUse: 50,
    };
    await riderPlanAdminApi.create(input, 'rider-plan-key-0001');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-plans', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rider-plan-key-0001' },
      body: input,
    });

    await riderPlanAdminApi.update('plan/1', { name: 'Updated plan' });
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-plans/plan%2F1', {
      method: 'PATCH',
      body: { name: 'Updated plan' },
    });
  });

  it('manages payout batches, reconciliation and CSV export routes', async () => {
    await riderPayoutAdminApi.list({ status: 'pending', page: 2, limit: 10 });
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-payouts?status=pending&page=2&limit=10');
    await riderPayoutAdminApi.list();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-payouts');

    const input = {
      riderIds: ['rider_1', 'rider_2'],
      periodFrom: '2026-12-19T00:00:00.000Z',
      periodTo: '2026-12-20T00:00:00.000Z',
      method: 'bank' as const,
    };
    await riderPayoutAdminApi.create(input, 'rider-payout-key-0001');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-payouts', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rider-payout-key-0001' },
      body: input,
    });

    await riderPayoutAdminApi.reconciliation({ status: 'paid', page: 1, limit: 50 });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rider-payouts/reconciliation?status=paid&page=1&limit=50',
    );
    await riderPayoutAdminApi.csv('batch/1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rider-payouts/batch%2F1/csv');
  });

  it('validates KYC review and suspension form inputs', () => {
    expect(validateKycReviewInput({ decision: 'approve', note: 'Documents verified' })).toEqual({
      ok: true,
      errors: {},
    });
    expect(validateKycReviewInput({ decision: 'bogus', note: 'x' })).toMatchObject({ ok: false });
    expect(validateKycReviewInput({ decision: 'reject', note: 'a'.repeat(1001) })).toEqual({
      ok: false,
      errors: { note: 'Review note must be at most 1000 characters' },
    });

    const now = new Date('2026-12-20T10:00:00.000Z').getTime();
    expect(
      validateSuspendInput(
        { suspended: true, reason: 'Safety review', until: '2026-12-21T00:00:00.000Z' },
        now,
      ),
    ).toEqual({ ok: true, errors: {} });
    expect(validateSuspendInput({ suspended: true, reason: 'x', until: 'bad' }, now)).toEqual({
      ok: false,
      errors: {
        reason: 'Reason must be at least 3 characters',
        until: 'Suspension end must be a valid ISO date',
      },
    });
    expect(
      validateSuspendInput({ suspended: true, reason: 'Safety review', until: '2026-12-19T00:00:00.000Z' }, now),
    ).toEqual({
      ok: false,
      errors: { until: 'Suspension end must be in the future' },
    });
    expect(validateSuspendInput({ suspended: false, reason: 'Cleared' }, now)).toEqual({ ok: true, errors: {} });
  });

  it('normalises plan codes, rider id lists and validates plan/payout payloads', () => {
    expect(normalizePlanCode(' daily_saver ')).toBe('DAILY_SAVER');
    expect(parseRiderIdList('rider_1, rider_2\nrider_1; rider_3')).toEqual(['rider_1', 'rider_2', 'rider_3']);

    expect(
      validateRiderPlanInput({
        code: 'daily_saver',
        name: 'Daily Saver',
        durationType: 'daily',
        price: 399,
        gstPct: 18,
        vehicleClasses: ['2w', '3W'],
        zoneIds: ['zone_blr', 'zone_blr'],
        jobQuotaFairUse: 50,
        commissionRate: 12,
        priorityDispatchWeight: 6,
        gracePeriodHours: 2,
        autoRenewAllowed: true,
        active: true,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        code: 'DAILY_SAVER',
        vehicleClasses: ['2W', '3W'],
        zoneIds: ['zone_blr'],
        jobQuotaFairUse: 50,
        commissionRate: 12,
        priorityDispatchWeight: 6,
        gracePeriodHours: 2,
        autoRenewAllowed: true,
        active: true,
      },
    });
    expect(
      validateRiderPlanInput({
        code: 'bad code!',
        name: 'x',
        durationType: 'yearly' as any,
        price: -1,
        gstPct: 101,
        gracePeriodHours: 1.5,
        jobQuotaFairUse: -1,
        commissionRate: 101,
        priorityDispatchWeight: 11,
        vehicleClasses: ['ROCKET'],
        activeFrom: 'not-date',
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateRiderPlanInput({
        code: 'M',
        name: 'Monthly Pro',
        durationType: 'monthly',
        price: 999,
        gstPct: 18,
        activeFrom: '2026-12-20T00:00:00.000Z',
        activeTo: '2026-12-19T00:00:00.000Z',
      }).errors.activeTo,
    ).toBe('Active to must be after active from');

    expect(
      validatePayoutBatchInput({
        riderIds: 'rider_1, rider_2',
        periodFrom: '2026-12-19T00:00:00.000Z',
        periodTo: '2026-12-20T00:00:00.000Z',
        method: 'bank',
        notes: 'Weekly settlement',
      }),
    ).toMatchObject({
      ok: true,
      value: {
        riderIds: ['rider_1', 'rider_2'],
        method: 'bank',
        notes: 'Weekly settlement',
      },
    });
    expect(
      validatePayoutBatchInput({
        riderIds: '',
        periodFrom: 'bad',
        periodTo: 'bad',
        method: 'cash',
      }),
    ).toMatchObject({ ok: false });
    expect(
      validatePayoutBatchInput({
        riderIds: ['rider_1'],
        periodFrom: '2026-12-20T00:00:00.000Z',
        periodTo: '2026-12-20T00:00:00.000Z',
        method: 'upi',
      }).errors.periodTo,
    ).toBe('Period end must be after period start');

    const key = newRiderAdminKey();
    expect(key).toMatch(/^rider-admin-[A-Za-z0-9._:-]{8,116}$/);
    expect(newRiderAdminKey()).not.toBe(key);
  });

  it('guards rider directory/plans/payouts routes with settings.manage and adds nav entries', () => {
    expect(ROUTE_PERMISSIONS.riderDirectory).toBe('settings.manage');
    expect(ROUTE_PERMISSIONS.riderPlans).toBe('settings.manage');
    expect(ROUTE_PERMISSIONS.riderPayouts).toBe('settings.manage');
    const flat = ADMIN_NAV.flatMap((item) => [item, ...(item.children ?? [])]);
    for (const path of ['/admin/riders', '/admin/rider-plans', '/admin/rider-payouts']) {
      const entry = flat.find((item) => item.to === path);
      expect(entry).toBeDefined();
      expect(entry?.permission).toBe('settings.manage');
    }
  });
});
