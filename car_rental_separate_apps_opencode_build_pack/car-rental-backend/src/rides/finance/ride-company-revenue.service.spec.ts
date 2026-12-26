import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  RideCompanyRevenueService,
  deterministicCompanyRevenueId,
} from './ride-company-revenue.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-23T07:00:00.000Z');

function buildHarness() {
  const entries = createInMemoryModel({
    name: 'ride_company_revenue_entries',
    unique: [{ fields: ['revenueId'] }, { fields: ['rideId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideCompanyRevenueService(entries.model, audit as any);
  return { service, entries, audit };
}

function financial(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_split_1',
    companyId: 'comp_a',
    riderId: 'rider_1',
    bookingPaymentMode: 'split_70_30',
    paymentMode: 'online',
    paymentStatus: 'paid',
    completedAt: NOW,
    paidAt: NOW,
    totalChargePaise: 10_300,
    commissionBasePaise: 10_000,
    commissionPaise: 1_500,
    platformFeeChargePaise: 300,
    taxPaise: 0,
    companyCollectPaise: 3_090,
    pilotDirectPaise: 7_210,
    pilotWalletCreditPaise: 1_290,
    companyRetainedPaise: 1_800,
    companyShareStatus: 'confirmed',
    ...overrides,
  };
}

describe('RideCompanyRevenueService (company revenue ledger)', () => {
  it('records one company revenue row per ride with deterministic id and idempotent replay', async () => {
    const h = buildHarness();
    const first = await h.service.recordRideRevenue(financial(), { actorId: 'payment_webhook' });
    expect(first.replayed).toBe(false);
    expect(first.entry).toMatchObject({
      revenueId: deterministicCompanyRevenueId({ companyId: 'comp_a', rideId: 'rd_split_1' }),
      rideId: 'rd_split_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      bookingPaymentMode: 'split_70_30',
      paymentMode: 'online',
      paymentStatus: 'paid',
      collectionStatus: 'collected_online',
      companyShareStatus: 'confirmed',
      totalChargePaise: 10_300,
      commissionBasePaise: 10_000,
      commissionPaise: 1_500,
      platformFeePaise: 300,
      taxPaise: 0,
      companyCollectPaise: 3_090,
      companyRetainedPaise: 1_800,
      pilotDirectPaise: 7_210,
      pilotWalletCreditPaise: 1_290,
    });
    expect(first.entry.revenueId).toMatch(/^crev_[0-9a-f]{24}$/);

    // Webhook/retry replay never duplicates the company revenue row.
    const replay = await h.service.recordRideRevenue(financial(), { actorId: 'release_response' });
    expect(replay.replayed).toBe(true);
    expect(replay.entry.revenueId).toBe(first.entry.revenueId);
    expect(h.entries.rows).toHaveLength(1);
    expect(h.audit.write).toHaveBeenCalledTimes(1);
  });

  it('derives companyRetainedPaise from companyCollect - walletCredit when omitted (online_100 + tax)', async () => {
    const h = buildHarness();
    const recorded = await h.service.recordRideRevenue(
      financial({
        rideId: 'rd_online_tax',
        bookingPaymentMode: 'online_100',
        totalChargePaise: 10_800,
        taxPaise: 500,
        companyCollectPaise: 10_800,
        pilotDirectPaise: 0,
        pilotWalletCreditPaise: 8_500,
        companyRetainedPaise: undefined,
      }),
    );
    expect(recorded.entry).toMatchObject({
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10_800,
      companyRetainedPaise: 2_300,
      taxPaise: 500,
      pilotWalletCreditPaise: 8_500,
    });
  });

  it('cash-rail completions accrue company revenue as dues owed by the pilot', async () => {
    const h = buildHarness();
    const recorded = await h.service.recordRideRevenue(
      financial({
        rideId: 'rd_cash_split',
        paymentMode: 'cash',
        companyShareStatus: 'confirmed',
      }),
    );
    expect(recorded.entry).toMatchObject({
      rideId: 'rd_cash_split',
      paymentMode: 'cash',
      collectionStatus: 'dues_accrued',
      companyCollectPaise: 3_090,
      companyRetainedPaise: 1_800,
    });
  });

  it('skips legacy rides without a booking payment mode and rejects invalid snapshots', async () => {
    const h = buildHarness();
    const legacy = await h.service.recordRideRevenue(
      financial({ bookingPaymentMode: undefined }),
    );
    expect(legacy).toEqual({ entry: null, replayed: false, skipped: true });
    expect(h.entries.rows).toHaveLength(0);

    await expect(h.service.recordRideRevenue(null as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.service.recordRideRevenue(financial({ riderId: '' })),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_COMPANY_REVENUE_INVALID' }),
    });
  });

  it('answers tenant-scoped admin listings and period summaries', async () => {
    const h = buildHarness();
    await h.service.recordRideRevenue(financial());
    await h.service.recordRideRevenue(
      financial({
        rideId: 'rd_online_2',
        riderId: 'rider_2',
        bookingPaymentMode: 'online_100',
        totalChargePaise: 10_300,
        companyCollectPaise: 10_300,
        pilotDirectPaise: 0,
        pilotWalletCreditPaise: 8_500,
        companyRetainedPaise: 1_800,
        completedAt: new Date('2026-12-24T07:00:00.000Z'),
        paidAt: new Date('2026-12-24T07:00:00.000Z'),
      }),
    );
    await h.service.recordRideRevenue(
      financial({
        rideId: 'rd_cash_3',
        companyId: 'comp_b',
        paymentMode: 'cash',
      }),
    );

    const adminA = { userId: 'admin_1', companyId: 'comp_a' } as any;
    const list = await h.service.listRevenue(adminA, {});
    expect(list.items).toHaveLength(2);
    expect(list.summary).toEqual({
      entryCount: 2,
      totals: {
        totalChargePaise: 20_600,
        commissionPaise: 3_000,
        platformFeePaise: 600,
        taxPaise: 0,
        companyCollectPaise: 13_390,
        companyRetainedPaise: 3_600,
        pilotDirectPaise: 7_210,
        pilotWalletCreditPaise: 9_790,
        collectedOnlinePaise: 3_600,
        duesAccruedPaise: 0,
        splitCount: 1,
        online100Count: 1,
      },
    });

    const dayTwo = await h.service.listRevenue(adminA, {
      from: '2026-12-24T00:00:00.000Z',
      to: '2026-12-24T23:59:59.000Z',
    });
    expect(dayTwo.items).toHaveLength(1);
    expect(dayTwo.items[0]).toMatchObject({ rideId: 'rd_online_2' });
    expect(dayTwo.summary.entryCount).toBe(1);

    const summary = await h.service.getRevenueSummary(adminA);
    expect(summary).toMatchObject({
      companyId: 'comp_a',
      entryCount: 2,
      totals: expect.objectContaining({ companyRetainedPaise: 3_600 }),
    });

    const single = await h.service.getEntryForCompany(adminA, 'rd_split_1');
    expect(single).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_split_1',
      companyRetainedPaise: 1_800,
    });

    // Tenant isolation: comp_a cannot read comp_b's entry; empty scope is forbidden.
    await expect(
      h.service.getEntryForCompany(adminA, 'rd_cash_3'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.listRevenue({ userId: 'admin_no_company' } as any, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.listRevenue(adminA, { from: 'not-a-date' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDE_COMPANY_REVENUE_INVALID' }),
    });
  });
});
