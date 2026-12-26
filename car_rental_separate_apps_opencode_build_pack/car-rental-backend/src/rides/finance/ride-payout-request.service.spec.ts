import { ForbiddenException, HttpException, UnprocessableEntityException } from '@nestjs/common';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePayoutRequestService } from './ride-payout-request.service';
import { RideStatementService } from './ride-statement.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-23T07:00:00.000Z'); // 12:30 IST Dec 23
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const ENV = {
  RIDES_ENABLED: 'true',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDE_PAYOUT_MIN_AMOUNT_PAISE: '10000',
  RIDE_PAYOUT_MAX_AMOUNT_PAISE: '10000000',
  RIDE_PAYOUT_MAX_PER_DAY: '1',
  RIDE_PAYOUT_STALE_MINUTES: '30',
} as NodeJS.ProcessEnv;

function buildHarness(captainKyc?: any) {
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const requests = createInMemoryModel({
    name: 'rider_payout_requests',
    unique: [
      { fields: ['payoutId'] },
      { name: 'ux_rider_payout_requests_company_idem', fields: ['companyId', 'idempotencyKey'] },
    ],
  });
  const schedules = createInMemoryModel({
    name: 'rider_payout_schedules',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const financeSummary: any = {
    getFinanceSummary: jest.fn(async () => {
      const balance = await ledger.getBalance('comp_a', 'rider_1');
      return {
        currency: 'INR',
        payablePaise: balance.payablePaise,
        duesPaise: balance.duesPaise,
        todayEarningsPaise: 0,
        todayRideCount: 0,
        todayCommissionPaise: 0,
        slabNumber: 1,
        rateBps: 1500,
        nextSlabRidesRemaining: 10,
        onlineSharePct: 100,
        rollingWindowRides: 10,
        paymentPolicy: 'standard',
        instantPayout: { freeInstantUsedToday: 0 },
      };
    }),
  };
  const linkedAccounts: any = {
    getPayoutReadiness: jest.fn(async () => ({
      ready: true,
      kycStatus: 'verified',
      status: 'active',
      blockers: [],
      provider: 'http-payout',
      providerAccountId: 'acct_1',
    })),
  };
  const provider: any = {
    createTransfer: jest.fn(async () => ({
      provider: 'http-payout',
      providerReference: 'trf_1',
      status: 'on_hold',
      live: true,
      devMode: false,
      disclosure: 'live',
    })),
    releaseTransfer: jest.fn(async () => ({
      provider: 'http-payout',
      providerReference: 'trf_1',
      status: 'processing',
      live: true,
      devMode: false,
      disclosure: 'live',
    })),
    queryTransferStatus: jest.fn(async () => ({
      provider: 'http-payout',
      providerReference: 'trf_1',
      status: 'processing',
      live: true,
      devMode: false,
      disclosure: 'live',
    })),
  };
  const payouts = new RidePayoutRequestService(
    requests.model,
    schedules.model,
    ledger,
    financeSummary,
    linkedAccounts,
    provider,
    audit as any,
    undefined,
    captainKyc,
  );
  const statement = new RideStatementService(entries.model, financials.model, audit as any);
  return { payouts, statement, ledger, entries, states, financials, requests, schedules, audit, provider, linkedAccounts };
}

async function seedPayable(h: ReturnType<typeof buildHarness>, amountPaise: number) {
  await h.ledger.postEntry({
    companyId: 'comp_a',
    riderId: 'rider_1',
    type: 'incentive',
    amountPaise,
    referenceType: 'test',
    referenceId: `seed_${amountPaise}_${Math.random().toString(36).slice(2, 8)}`,
    occurredAt: new Date(NOW.getTime() - 3600_000),
    now: NOW,
  });
}

function auditActions(h: ReturnType<typeof buildHarness>) {
  return h.audit.write.mock.calls.map((call: any[]) => String(call[0]?.action ?? ''));
}

describe('RidePayoutRequestService instant payout (P1.1)', () => {
  it('creates a processing payout, reserves balance, and is idempotent per key', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);

    const first = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-1' },
    );
    expect(first).toMatchObject({
      status: 'processing',
      amountPaise: 200_000,
      providerReference: 'trf_1',
    });
    // 15-Minute Priority slab carries the configured flat fee (Rs 5 default).
    expect(first.speedSlab).toBe('instant_15m');
    expect(first.feePaise).toBe(500);
    expect(first.netPayoutPaise).toBe(199_500);
    expect(h.provider.createTransfer).toHaveBeenCalledTimes(1);
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);

    const replay = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-1' },
    );
    expect(replay.payoutId).toBe(first.payoutId);
    expect(h.provider.createTransfer).toHaveBeenCalledTimes(1);

    await expect(
      h.payouts.requestInstantPayout(RIDER, { amountPaise: 100_000 }, { now: NOW, env: ENV, idempotencyKey: 'idem-1' }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'IDEMPOTENCY_KEY_REUSED' }) });

    const list = await h.payouts.listPayouts(RIDER, {}, { now: NOW, env: ENV });
    expect(list.availablePaise).toBe(300_000);
    expect(list.pendingPaise).toBe(200_000);
    expect(list.items).toHaveLength(1);
    // No ledger debit until paid.
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(500_000);
    expect(auditActions(h)).toContain('rider.payout.requested');
    expect(auditActions(h)).toContain('rider.payout.processing');
  });

  it('blocks below-minimum and insufficient-balance payouts with failed rows and no ledger debit', async () => {
    const h = buildHarness();
    await seedPayable(h, 50_000);

    await expect(
      h.payouts.requestInstantPayout(RIDER, { amountPaise: 5000 }, { now: NOW, env: ENV, idempotencyKey: 'idem-small' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ reasonCode: 'BELOW_MINIMUM_AMOUNT' }),
    });
    await expect(
      h.payouts.requestInstantPayout(RIDER, { amountPaise: 400_000 }, { now: NOW, env: ENV, idempotencyKey: 'idem-big' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ reasonCode: 'INSUFFICIENT_AVAILABLE_BALANCE' }),
    });
    expect(h.provider.createTransfer).not.toHaveBeenCalled();
    expect(h.requests.rows).toHaveLength(2);
    expect(h.requests.rows.every((row: any) => row.status === 'failed')).toBe(true);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(50_000);
    expect(auditActions(h)).toContain('rider.payout.failed');
  });

  it('releases the reservation when the provider fails and allows a fresh retry', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    h.provider.createTransfer.mockRejectedValueOnce(new Error('provider down'));

    const failed = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-fail' },
    );
    expect(failed.status).toBe('failed');
    expect(failed.failureReason).toContain('provider down');

    const list = await h.payouts.listPayouts(RIDER, {}, { now: NOW, env: ENV });
    expect(list.availablePaise).toBe(500_000);
    expect(list.pendingPaise).toBe(0);

    const retry = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-retry' },
    );
    expect(retry.status).toBe('processing');
    expect(retry.payoutId).not.toBe(failed.payoutId);
  });

  it('posts payout + fee ledger debits exactly once when the provider reports paid', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    // Amount below the Rs 300 free-instant threshold (but above the Rs 100
    // payout minimum) pays the Rs 5 instant fee.
    h.provider.releaseTransfer.mockResolvedValue({
      provider: 'http-payout',
      providerReference: 'trf_paid',
      status: 'paid',
      live: true,
      devMode: false,
      disclosure: 'live',
    });

    const paid = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-paid' },
    );
    expect(paid.status).toBe('paid');
    expect(paid.feePaise).toBe(500);
    expect(paid.netPayoutPaise).toBe(19_500);
    expect(paid.settledAt).toBeDefined();
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(480_000);
    const ledgerRows = h.entries.rows.filter((row: any) => row.referenceId === paid.payoutId);
    expect(ledgerRows.map((row: any) => [row.type, row.amountPaise])).toEqual(
      expect.arrayContaining([
        ['payout', -19_500],
        ['payout_fee', -500],
      ]),
    );
    expect(auditActions(h)).toContain('rider.payout.paid');
  });

  it('applies verified webhooks idempotently and rejects amount mismatches', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    const created = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 100_000 },
      { now: NOW, env: ENV, idempotencyKey: 'idem-webhook' },
    );
    expect(created.status).toBe('processing');

    await expect(
      h.payouts.applyPayoutWebhook({
        transferId: created.payoutId,
        eventId: 'evt_bad',
        eventKind: 'transfer_processed',
        amountPaise: 1,
        now: NOW,
        env: ENV,
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'PAYOUT_AMOUNT_MISMATCH' }) });

    const applied = await h.payouts.applyPayoutWebhook({
      transferId: created.payoutId,
      eventId: 'evt_1',
      eventKind: 'transfer_processed',
      amountPaise: created.netPayoutPaise,
      now: NOW,
      env: ENV,
    });
    expect(applied.status).toBe('processed');
    expect(applied.payout.status).toBe('paid');
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(400_000);

    const replay = await h.payouts.applyPayoutWebhook({
      transferId: created.payoutId,
      eventId: 'evt_1',
      eventKind: 'transfer_processed',
      amountPaise: created.netPayoutPaise,
      now: NOW,
      env: ENV,
    });
    expect(replay.status).toBe('replayed');
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(400_000);
  });

  it('enforces per-day velocity and reconciles stale payouts via provider status', async () => {
    const h = buildHarness();
    await seedPayable(h, 900_000);
    const env1 = { ...ENV, RIDE_PAYOUT_MAX_PER_DAY: '1' } as NodeJS.ProcessEnv;
    await h.payouts.requestInstantPayout(RIDER, { amountPaise: 100_000 }, { now: NOW, env: env1, idempotencyKey: 'idem-v1' });
    await expect(
      h.payouts.requestInstantPayout(RIDER, { amountPaise: 100_000 }, { now: NOW, env: env1, idempotencyKey: 'idem-v2' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'PAYOUT_DAILY_LIMIT_REACHED',
        reasonCode: 'DAILY_REQUEST_LIMIT',
        nextAllowedAt: '2026-12-24T00:00:00.000+05:30',
      }),
    });

    // Age the processing row beyond the stale window and report paid upstream.
    const row = h.requests.rows.find((entry: any) => entry.status === 'processing');
    row.createdAt = new Date(NOW.getTime() - 2 * 3600_000);
    h.provider.queryTransferStatus.mockResolvedValue({
      provider: 'http-payout',
      providerReference: 'trf_1',
      status: 'paid',
      live: true,
      devMode: false,
      disclosure: 'live',
    });
    const result = await h.payouts.runScheduledAndReconcile(NOW, env1);
    expect(result).toMatchObject({ checked: 1, paid: 1 });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(800_000);
  });

  it('supports T+1/T+2 free slabs with scheduled release at eligibleAt', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);

    const t1 = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 100_000, speedSlab: 't_plus_1' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-t1' },
    );
    expect(t1).toMatchObject({
      status: 'requested',
      speedSlab: 't_plus_1',
      payoutSpeed: 'standard',
      amountPaise: 100_000,
      feePaise: 0,
      netPayoutPaise: 100_000,
      eligibleAt: '2026-12-23T18:30:00.000Z',
    });
    expect(h.provider.createTransfer).toHaveBeenCalledTimes(1);
    expect(h.provider.createTransfer.mock.calls[0][0]).toMatchObject({ payoutSpeed: 'standard' });
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();

    const list = await h.payouts.listPayouts(RIDER, {}, { now: NOW, env: ENV });
    expect(list).toMatchObject({
      payoutsToday: 1,
      maxPerDay: 1,
      availablePaise: 400_000,
      pendingPaise: 100_000,
      defaultSlab: 'instant_15m',
      nextAllowedAt: '2026-12-24T00:00:00.000+05:30',
    });
    expect(list.dailyQuota).toMatchObject({
      used: 1,
      max: 1,
      remaining: 0,
      limitReached: true,
      label: '1/1',
    });
    expect(list.speedSlabs.map((s: any) => [s.speedSlab, s.feePaise])).toEqual([
      ['instant_15m', 500],
      ['t_plus_1', 0],
      ['t_plus_2', 0],
    ]);
    expect(list.blockers).toContain('PAYOUT_DAILY_LIMIT_REACHED');

    const err: any = await h.payouts
      .requestInstantPayout(
        RIDER,
        { amountPaise: 50_000, speedSlab: 't_plus_2' },
        { now: NOW, env: ENV, idempotencyKey: 'idem-t2' },
      )
      .then(() => null)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toMatchObject({
      code: 'PAYOUT_DAILY_LIMIT_REACHED',
      reasonCode: 'DAILY_REQUEST_LIMIT',
      nextAllowedAt: '2026-12-24T00:00:00.000+05:30',
    });

    const early = await h.payouts.runScheduledAndReconcile(
      new Date('2026-12-23T18:29:59.000Z'),
      ENV,
    );
    expect(early.released).toBe(0);
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();

    const due = await h.payouts.runScheduledAndReconcile(
      new Date('2026-12-23T18:30:00.000Z'),
      ENV,
    );
    expect(due.released).toBe(1);
    expect(h.provider.releaseTransfer).toHaveBeenCalledTimes(1);
    expect(h.provider.releaseTransfer.mock.calls[0][0]).toMatchObject({ payoutSpeed: 'standard' });
    const after = await h.payouts.listPayouts(
      RIDER,
      {},
      { now: new Date('2026-12-23T18:31:00.000Z'), env: ENV },
    );
    expect(after.items[0]).toMatchObject({ status: 'processing', speedSlab: 't_plus_1' });
    expect(after.payoutsToday).toBe(0);
    expect(after.dailyQuota).toMatchObject({ used: 0, remaining: 1, limitReached: false });
  });

  it('sets T+2 eligibleAt two IST days out', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    const t2 = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 100_000, speedSlab: 't_plus_2' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-t2-slab' },
    );
    expect(t2).toMatchObject({
      status: 'requested',
      speedSlab: 't_plus_2',
      feePaise: 0,
      netPayoutPaise: 100_000,
      eligibleAt: '2026-12-24T18:30:00.000Z',
    });
    const nextDay = await h.payouts.runScheduledAndReconcile(
      new Date('2026-12-23T18:30:00.000Z'),
      ENV,
    );
    expect(nextDay.released).toBe(0);
  });

  it('frees the daily slot when a payout fails (provider failure or blocked validation)', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    h.provider.createTransfer.mockRejectedValueOnce(new Error('provider down'));
    const failed = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000, speedSlab: 'instant_15m' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-fail-slot' },
    );
    expect(failed.status).toBe('failed');

    const list = await h.payouts.listPayouts(RIDER, {}, { now: NOW, env: ENV });
    expect(list.payoutsToday).toBe(0);
    expect(list.dailyQuota).toMatchObject({ used: 0, max: 1, remaining: 1, limitReached: false });

    const retry = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 200_000, speedSlab: 'instant_15m' },
      { now: NOW, env: ENV, idempotencyKey: 'idem-retry-slot' },
    );
    expect(retry.status).toBe('processing');
    expect(retry.feePaise).toBe(500);
    expect(retry.netPayoutPaise).toBe(199_500);
  });

  it('honours INSTANT_PAYOUT_FEE_PAISE override and legacy payoutSpeed alias', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    const zeroFeeEnv = { ...ENV, INSTANT_PAYOUT_FEE_PAISE: '0' } as NodeJS.ProcessEnv;
    const zeroFee = await h.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 100_000 },
      { now: NOW, env: zeroFeeEnv, idempotencyKey: 'idem-zero-fee' },
    );
    expect(zeroFee).toMatchObject({
      speedSlab: 'instant_15m',
      feePaise: 0,
      netPayoutPaise: 100_000,
    });

    const h2 = buildHarness();
    await seedPayable(h2, 500_000);
    const legacyStandard = await h2.payouts.requestInstantPayout(
      RIDER,
      { amountPaise: 100_000, payoutSpeed: 'standard' },
      {
        now: NOW,
        env: { ...ENV, INSTANT_PAYOUT_FEE_PAISE: '750' } as NodeJS.ProcessEnv,
        idempotencyKey: 'idem-legacy-std',
      },
    );
    expect(legacyStandard).toMatchObject({
      speedSlab: 't_plus_1',
      payoutSpeed: 'standard',
      feePaise: 0,
      status: 'requested',
    });
  });

  it('rejects invalid speedSlab with RIDE_PAYOUT_INVALID', async () => {
    const h = buildHarness();
    await seedPayable(h, 500_000);
    await expect(
      h.payouts.requestInstantPayout(
        RIDER,
        { amountPaise: 100_000, speedSlab: 'daily' },
        { now: NOW, env: ENV, idempotencyKey: 'idem-bad-slab' },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'INVALID_PAYOUT_SLAB',
      }),
    });
  });

  it('stores daily/weekly schedules, validates weeklyDay, and surfaces them in the payouts snapshot', async () => {
    const h = buildHarness();
    const daily = await h.payouts.setSchedule(RIDER, { schedule: 'daily', enabled: true }, { now: NOW });
    expect(daily).toMatchObject({ schedule: 'daily', enabled: true });
    expect(daily.nextRunAt).toBeDefined();

    const weekly = await h.payouts.setSchedule(
      RIDER,
      { schedule: 'weekly', enabled: true, weeklyDay: 5, minAmountPaise: 50_000 },
      { now: NOW },
    );
    expect(weekly).toMatchObject({ schedule: 'weekly', enabled: true, weeklyDay: 5, minAmountPaise: 50_000 });

    await expect(
      h.payouts.setSchedule(RIDER, { schedule: 'weekly', weeklyDay: 9 }, { now: NOW }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'INVALID_WEEKLY_DAY' }) });

    const manual = await h.payouts.setSchedule(RIDER, { schedule: 'manual' }, { now: NOW });
    expect(manual).toMatchObject({ schedule: 'manual', enabled: false });
    expect(manual.nextRunAt).toBeUndefined();

    const list = await h.payouts.listPayouts(RIDER, {}, { now: NOW, env: ENV });
    expect(list.schedule).toMatchObject({ schedule: 'manual', enabled: false });
    expect(auditActions(h)).toContain('rider.payout.schedule_changed');
  });
});

describe('RideStatementService (P1.1)', () => {
  it('reconciles opening/closing balances and breakdown totals to the ledger', async () => {
    const h = buildHarness();
    const dec20 = new Date('2026-12-20T05:00:00.000Z');
    const dec23 = new Date('2026-12-23T05:00:00.000Z');
    await h.ledger.postEntry({
      companyId: 'comp_a', riderId: 'rider_1', type: 'ride_fare', amountPaise: 7100,
      referenceType: 'ride', referenceId: 'rd_before', occurredAt: dec20, now: dec20,
    });
    await h.ledger.postRideCompletionEntries(
      {
        rideId: 'rd_stmt', companyId: 'comp_a', riderId: 'rider_1', paymentMode: 'online',
        commissionBasePaise: 7100, commissionPaise: 1065, totalChargePaise: 7400, completedAt: dec23,
      },
      { now: dec23 },
    );
    await h.financials.model.create({
      rideId: 'rd_stmt',
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentMode: 'online',
      paymentStatus: 'paid',
      completedAt: dec23,
      istDayKey: '2026-12-23',
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
      totalChargePaise: 7400,
    });

    const statement = await h.statement.getStatement(RIDER, {
      from: '2026-12-22T18:30:00.000Z', // Dec 23 IST midnight
      to: '2026-12-23T18:30:00.000Z',
      format: 'json',
    }, { now: NOW });
    expect(statement.openingBalancePaise).toBe(7100);
    expect(statement.closingBalancePaise).toBe(6035 + 7100);
    expect(statement.ledgerNetChangePaise).toBe(6035);
    expect(statement.totals).toMatchObject({
      grossFarePaise: 7100,
      commissionPaise: 1065,
      netRideEarningsPaise: 6035,
      rideCount: 1,
    });
    expect(statement.entries).toHaveLength(2);
    expect(statement.entries[1].balanceAfterPaise).toBe(statement.closingBalancePaise);

    const csv = await h.statement.getStatement(RIDER, {
      from: '2026-12-22T18:30:00.000Z',
      to: '2026-12-23T18:30:00.000Z',
      format: 'csv',
    }, { now: NOW });
    expect(csv.filename).toMatch(/^wheelhouse-earnings-statement-/);
    expect(csv.csv).toContain('TOTAL');
    expect(auditActions(h)).toContain('rider.statement.exported');
  });

  it('rejects invalid ranges and formats', async () => {
    const h = buildHarness();
    await expect(
      h.statement.getStatement(RIDER, { from: '2026-12-23T00:00:00.000Z', to: '2026-12-22T00:00:00.000Z' }, { now: NOW }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'INVALID_RANGE' }) });
    await expect(
      h.statement.getStatement(RIDER, { format: 'pdf' }, { now: NOW }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'INVALID_FORMAT' }) });
    await expect(
      h.statement.getStatement(RIDER, { from: '2025-01-01T00:00:00.000Z', to: '2026-12-23T00:00:00.000Z' }, { now: NOW }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ reasonCode: 'RANGE_TOO_LARGE' }) });
  });
});

describe('RidePayoutRequestService KYC payout gate (C3.3)', () => {
  it('blocks instant payout with BANK_VERIFICATION_REQUIRED before provider/ledger movement', async () => {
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
    await seedPayable(h, 500_000);

    const error: any = await h.payouts
      .requestInstantPayout(
        RIDER,
        { amountPaise: 200_000 },
        { now: NOW, env: ENV, idempotencyKey: 'kyc-blocked-1' },
      )
      .then(() => null)
      .catch((err) => err);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(error.getResponse()).toMatchObject({
      code: 'RIDE_PAYOUT_BLOCKED',
      reasonCode: 'BANK_VERIFICATION_REQUIRED',
    });
    expect(error.getResponse().blockers).toContain('BANK_VERIFICATION_REQUIRED');
    expect(captainKyc.ensureBankVerifiedForPayout).toHaveBeenCalledWith(
      'rider_1',
      'comp_a',
      expect.objectContaining({ now: NOW }),
    );
    expect(h.provider.createTransfer).not.toHaveBeenCalled();
    expect(h.provider.releaseTransfer).not.toHaveBeenCalled();
    const row: any = await h.requests.model
      .findOne({ companyId: 'comp_a', idempotencyKey: 'kyc-blocked-1' })
      .lean();
    expect(row).toMatchObject({
      status: 'failed',
      failureReason: 'BANK_VERIFICATION_REQUIRED',
    });
  });
});
