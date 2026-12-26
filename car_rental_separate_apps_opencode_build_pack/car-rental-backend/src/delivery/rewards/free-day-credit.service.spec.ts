import { ConflictException, ForbiddenException } from '@nestjs/common';
import { FreeDayCreditService } from './free-day-credit.service';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // 11:30 IST, 2026-12-22
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;

function buildHarness(captainKyc?: any) {
  const credits = new RewardFakeModel();
  const activations = new RewardFakeModel();
  const rideFinancials = new RewardFakeModel();
  const deliveryJobs = new RewardFakeModel();
  const mobilityLedger = {
    postEntry: jest.fn(async (input: any) => ({
      entry: { entryId: `mle_${input.referenceId}`, ...input },
      replayed: false,
      balance: { payablePaise: input.amountPaise, duesPaise: 0, signedBalancePaise: input.amountPaise },
    })),
    listEntries: jest.fn(async () => []),
  };
  const riderLedger = {
    appendEntry: jest.fn(async (input: any) => ({
      entry: { entryId: `rle_${input.referenceId}`, ...input },
      duplicate: false,
      created: true,
    })),
    getEntriesRaw: jest.fn(async () => []),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const rewardsRealtime = {
    publishCaptain: jest.fn(async () => ({ published: true })),
    publishCustomer: jest.fn(async () => ({ published: true })),
  };
  const rewardsPush = {
    sendToCaptain: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
    sendToCustomer: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
  };
  const rewardNotifications = {
    sendOnce: jest.fn(async () => ({ sent: true, deduped: false, devices: 1 })),
  };
  const service = new FreeDayCreditService(
    credits as any,
    activations as any,
    rideFinancials as any,
    deliveryJobs as any,
    mobilityLedger as any,
    riderLedger as any,
    audit as any,
    rewardsRealtime as any,
    rewardsPush as any,
    rewardNotifications as any,
    captainKyc,
  );
  return {
    service,
    credits,
    activations,
    rideFinancials,
    deliveryJobs,
    mobilityLedger,
    riderLedger,
    audit,
    rewardsRealtime,
    rewardsPush,
    rewardNotifications,
  };
}

describe('FreeDayCreditService (Phase 2 wallet + activation + reconciliation)', () => {
  it('issues credits idempotently for a rule+period source', async () => {
    const h = buildHarness();
    const first = await h.service.issueCredit({
      companyId: 'comp_a',
      riderId: 'rider_1',
      sourceRuleId: 'rule_monthly_700',
      sourcePeriodKey: '2026-12',
      now: NOW,
    });
    expect(first.created).toBe(true);
    expect(first.credit).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      sourceRuleId: 'rule_monthly_700',
      sourcePeriodKey: '2026-12',
      status: 'available',
    });
    const second = await h.service.issueCredit({
      companyId: 'comp_a',
      riderId: 'rider_1',
      sourceRuleId: 'rule_monthly_700',
      sourcePeriodKey: '2026-12',
      now: NOW,
    });
    expect(second.created).toBe(false);
    expect(second.credit.creditId).toBe(first.credit.creditId);
    expect(h.credits.rows).toHaveLength(1);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.freeDayCredit.issue', entityId: first.credit.creditId }),
    );
  });

  it('activates today, consumes the oldest credit and posts idempotent same-day retro refunds', async () => {
    const h = buildHarness();
    await h.credits.create({
      creditId: 'fdc_old',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 86_400_000),
      version: 0,
    });
    await h.credits.create({
      creditId: 'fdc_new',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 3600_000),
      version: 0,
    });
    await h.rideFinancials.create({
      rideId: 'ride_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      completedAt: new Date(NOW.getTime() - 3600_000),
      commissionBasePaise: 10000,
      commissionPaise: 1500,
    });
    await h.deliveryJobs.create({
      jobId: 'job_1',
      jobNumber: 'DEL-1',
      companyId: 'comp_a',
      status: 'delivered',
      updatedAt: new Date(NOW.getTime() - 7200_000),
      assignment: { riderId: 'rider_1' },
      pricingSnapshot: {
        subtotal: 100,
        total: 112,
        payoutPreview: 88,
        pricingRuleSnapshot: { commissionPct: 12 },
      },
    });

    const result = await h.service.activate(RIDER, NOW);
    expect(result.ok).toBe(true);
    expect(result.replayed).toBe(false);
    expect(result.retroRefundPaise).toBe(1500 + 1200);
    expect(result.activation).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-22',
      creditId: 'fdc_old',
      status: 'active',
      commissionSavedPaise: 2700,
      coveredRideIds: ['ride_1'],
      coveredJobIds: ['job_1'],
    });
    expect(result.credit).toMatchObject({
      creditId: 'fdc_old',
      status: 'used',
      usedIstDate: '2026-12-22',
      commissionSavedPaise: 2700,
    });
    expect(h.mobilityLedger.postEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'adjustment',
        amountPaise: 1500,
        referenceType: 'free_day_refund',
        referenceId: '2026-12-22:ride_1',
        rideId: 'ride_1',
      }),
    );
    expect(h.riderLedger.appendEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'adjustment',
        amount: 12,
        referenceType: 'free_day_refund',
        referenceId: '2026-12-22:job_1',
        jobId: 'job_1',
      }),
    );
    expect(result.wallet).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-22',
      availableCount: 1,
      totalCommissionSavedPaise: 2700,
    });
    expect(result.wallet.availableCredits.map((credit) => credit.creditId)).toEqual(['fdc_new']);
    expect(result.wallet.activeToday?.activationId).toBe(result.activation.activationId);
    expect(result.wallet.history).toHaveLength(1);
    expect(h.rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      'commission.free_day_activated',
      expect.objectContaining({
        activationId: result.activation.activationId,
        istDate: '2026-12-22',
        freeDayActive: true,
        retroRefundPaise: 2700,
      }),
      NOW,
    );
    expect(h.rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      'commission.slab_changed',
      expect.objectContaining({ freeDayActive: true, rateBps: 0 }),
      NOW,
    );
    expect(h.rewardsPush.sendToCaptain).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        event: 'commission.free_day_activated',
        notificationId: `free_day_activated:${result.activation.activationId}`,
        deepLink: 'wheelhouse-captain://rewards',
      }),
    );

    const callsBefore = h.mobilityLedger.postEntry.mock.calls.length;
    const ledgerCallsBefore = h.riderLedger.appendEntry.mock.calls.length;
    const replay = await h.service.activate(RIDER, NOW);
    expect(replay).toMatchObject({ ok: true, replayed: true });
    expect(replay.activation.activationId).toBe(result.activation.activationId);
    expect(h.mobilityLedger.postEntry).toHaveBeenCalledTimes(callsBefore);
    expect(h.riderLedger.appendEntry).toHaveBeenCalledTimes(ledgerCallsBefore);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.rewardFreeDay.activate' }),
    );
  });

  it('rejects activation when no unexpired credit is available', async () => {
    const h = buildHarness();
    await expect(h.service.activate(RIDER, NOW)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NO_FREE_DAY_CREDITS' }),
    });

    await h.credits.create({
      creditId: 'fdc_expired',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 86_400_000),
      expiresAt: new Date(NOW.getTime() - 60_000),
      version: 0,
    });
    await expect(h.service.activate(RIDER, NOW)).rejects.toBeInstanceOf(ConflictException);
    const expired = h.credits.rows.find((row) => row.creditId === 'fdc_expired');
    expect(expired?.status).toBe('expired');
  });

  it('closes previous-day activations, finalizes saved commission and expires stale credits', async () => {
    const h = buildHarness();
    await h.credits.create({
      creditId: 'fdc_yesterday',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'used',
      usedIstDate: '2026-12-21',
      commissionSavedPaise: 0,
      grantedAt: new Date(NOW.getTime() - 2 * 86_400_000),
      version: 1,
    });
    await h.credits.create({
      creditId: 'fdc_stale',
      companyId: 'comp_a',
      riderId: 'rider_2',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 10 * 86_400_000),
      expiresAt: new Date(NOW.getTime() - 3600_000),
      version: 0,
    });
    await h.activations.create({
      activationId: 'fda_yesterday',
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-21',
      creditId: 'fdc_yesterday',
      status: 'active',
      activatedAt: new Date('2026-12-21T04:00:00.000Z'),
      commissionSavedPaise: 0,
      version: 0,
    });
    await h.rideFinancials.create({
      rideId: 'ride_yesterday_free',
      companyId: 'comp_a',
      riderId: 'rider_1',
      completedAt: new Date('2026-12-21T10:00:00.000Z'),
      commissionBasePaise: 10000,
      commissionPaise: 0,
      commissionSlab: { freeDayActive: true, baseRateBps: 1500, rateBps: 0 },
    });
    h.mobilityLedger.listEntries.mockResolvedValue([
      {
        referenceType: 'free_day_refund',
        referenceId: '2026-12-21:ride_retro',
        amountPaise: 500,
      },
      {
        referenceType: 'free_day_refund',
        referenceId: '2026-12-20:ride_other_day',
        amountPaise: 999,
      },
    ]);
    h.riderLedger.getEntriesRaw.mockResolvedValue([
      {
        type: 'adjustment',
        referenceType: 'free_day_refund',
        referenceId: '2026-12-21:job_retro',
        amount: 10,
      },
      {
        type: 'job_earning',
        snapshot: { subtotal: 100, commissionSlab: { freeDayActive: true, baseRateBps: 1500 } },
      },
    ]);

    const result = await h.service.runReconciliation(NOW);
    expect(result).toMatchObject({ closedActivations: 1, expiredCredits: 1 });
    const activation = h.activations.rows.find((row) => row.activationId === 'fda_yesterday');
    expect(activation).toMatchObject({
      status: 'closed',
      commissionSavedPaise: 1500 + 500 + 1000 + 1500,
    });
    expect(activation?.closedAt).toBeInstanceOf(Date);
    const credit = h.credits.rows.find((row) => row.creditId === 'fdc_yesterday');
    expect(credit?.commissionSavedPaise).toBe(4500);
    const stale = h.credits.rows.find((row) => row.creditId === 'fdc_stale');
    expect(stale?.status).toBe('expired');

    // Re-running is idempotent.
    const second = await h.service.runReconciliation(NOW);
    expect(second).toMatchObject({ closedActivations: 0, expiredCredits: 0 });
  });

  it('sends a deduped 7-day expiry reminder for available credits expiring soon', async () => {
    const h = buildHarness();
    await h.credits.create({
      creditId: 'fdc_expiring',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 83 * 86_400_000),
      expiresAt: new Date(NOW.getTime() + 5 * 86_400_000),
      version: 0,
    });
    await h.credits.create({
      creditId: 'fdc_far',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 10 * 86_400_000),
      expiresAt: new Date(NOW.getTime() + 30 * 86_400_000),
      version: 0,
    });

    const result = await h.service.runReconciliation(NOW);
    expect(result).toMatchObject({ expiryRemindersSent: 1 });
    expect(h.rewardNotifications.sendOnce).toHaveBeenCalledTimes(1);
    expect(h.rewardNotifications.sendOnce).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'captain',
        subjectId: 'rider_1',
        eventType: 'free_day.expiry_reminder',
        dedupeKey: 'fdc_expiring:7d',
        title: 'Free-day credit expiring soon',
        body: 'Your commission-free day credit expires in 5 days. Activate it before it expires.',
        deepLink: 'wheelhouse-captain://rewards/free-day',
      }),
    );
  });

  it('blocks Free-Day credit issue/activation with BANK_VERIFICATION_REQUIRED when KYC gate fails', async () => {
    const captainKyc = {
      ensureBankVerifiedForPayout: jest.fn(async () => {
        throw new ForbiddenException({
          code: 'BANK_VERIFICATION_REQUIRED',
          reasonCode: 'BANK_DETAILS_MISSING',
          message: 'Bank verification required',
        });
      }),
    };
    const h = buildHarness(captainKyc);
    await h.credits.create({
      creditId: 'fdc_gated',
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'available',
      grantedAt: new Date(NOW.getTime() - 3600_000),
      version: 0,
    });

    const activateErr: any = await h.service
      .activate(RIDER, NOW)
      .then(() => null)
      .catch((err) => err);
    expect(activateErr).toBeInstanceOf(ForbiddenException);
    expect(activateErr.getResponse()).toMatchObject({ code: 'BANK_VERIFICATION_REQUIRED' });
    expect(captainKyc.ensureBankVerifiedForPayout).toHaveBeenCalledWith(
      'rider_1',
      'comp_a',
      expect.objectContaining({ now: NOW }),
    );
    expect(h.credits.rows.find((row: any) => row.creditId === 'fdc_gated')?.status).toBe('available');
    expect(h.activations.rows).toHaveLength(0);

    const issueErr: any = await h.service
      .issueCredit({
        companyId: 'comp_a',
        riderId: 'rider_1',
        sourceRuleId: 'rule_monthly',
        sourcePeriodKey: '2026-12',
        now: NOW,
      })
      .then(() => null)
      .catch((err) => err);
    expect(issueErr).toBeInstanceOf(ForbiddenException);
    expect(issueErr.getResponse()).toMatchObject({ code: 'BANK_VERIFICATION_REQUIRED' });
    expect(h.credits.rows).toHaveLength(1);
  });
});
