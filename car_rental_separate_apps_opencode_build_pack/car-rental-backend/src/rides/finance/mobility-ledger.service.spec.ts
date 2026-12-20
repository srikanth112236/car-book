import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MobilityLedgerService } from './mobility-ledger.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function buildHarness() {
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { name: 'ux_mobility_ledger_entries_entry_id', fields: ['entryId'] },
      {
        name: 'ux_mobility_ledger_entries_idempotency',
        fields: ['riderId', 'referenceType', 'referenceId', 'type'],
      },
    ],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ name: 'ux_rider_compliance_states_company_rider', fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new MobilityLedgerService(entries.model, states.model, audit as any);
  return { service, entries, states, audit };
}

function financial(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode: 'online',
    commissionBasePaise: 7100,
    commissionPaise: 1065,
    totalChargePaise: 7400,
    completedAt: NOW,
    rateBps: 1500,
    slabNumber: 1,
    ...overrides,
  };
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('MobilityLedgerService append-only ledger + materialized balances (Phase 3.2)', () => {
  it('posts signed entries once, updates materialized payable/dues with audit, and replays idempotently', async () => {
    const h = buildHarness();
    const credit = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      description: 'Ride fare credit',
      now: NOW,
    });
    expect(credit.replayed).toBe(false);
    expect(credit.entry).toMatchObject({
      entryId: expect.stringMatching(/^mle_[a-f0-9]{24}$/),
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
    });
    expect(credit.balance).toMatchObject({ payablePaise: 7100, duesPaise: 0, signedBalancePaise: 7100 });

    const debit = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'commission',
      amountPaise: -1065,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      now: NOW,
    });
    expect(debit.replayed).toBe(false);
    expect(debit.balance).toMatchObject({ payablePaise: 6035, duesPaise: 0, signedBalancePaise: 6035 });
    expect(await h.service.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 6035,
      duesPaise: 0,
      signedBalancePaise: 6035,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ledger.entry_posted',
        entity: 'rides.mobilityLedger',
        entityId: credit.entry.entryId,
        after: expect.objectContaining({ type: 'ride_fare', amountPaise: 7100, payablePaise: 7100 }),
      }),
    );
    expect(h.audit.write).toHaveBeenCalledTimes(2);

    // Replay of the same reference/type is idempotent (no second entry/balance change/audit).
    const replay = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 9999,
      referenceType: 'ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.entry.entryId).toBe(credit.entry.entryId);
    expect(replay.entry.amountPaise).toBe(7100);
    expect(h.entries.rows).toHaveLength(2);
    expect(h.audit.write).toHaveBeenCalledTimes(2);
    expect((await h.service.getBalance('comp_a', 'rider_1')).payablePaise).toBe(6035);

    // Same reference with another type/rider is allowed.
    await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'incentive',
      amountPaise: 100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_2',
      type: 'ride_fare',
      amountPaise: 500,
      referenceType: 'ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(h.entries.rows).toHaveLength(4);
    expect(await h.service.findEntryByReference({
      companyId: 'comp_a',
      riderId: 'rider_1',
      referenceType: 'ride',
      referenceId: 'rd_1',
      type: 'ride_fare',
    })).toMatchObject({ amountPaise: 7100 });
    expect((await h.service.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
    expect(await h.service.getBalance('comp_a', 'unknown')).toMatchObject({
      payablePaise: 0,
      duesPaise: 0,
      signedBalancePaise: 0,
    });
  });

  it('creates cash dues and offsets credits/debits in priority order while reconciling to entries', async () => {
    const h = buildHarness();
    await h.service.postRideCompletionEntries(financial({ paymentMode: 'cash', amountPaidPaise: 0 }), {
      actorId: 'rider_1',
      now: NOW,
    });
    expect(h.entries.rows.map((row) => [row.type, row.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
      ['cash_collected', -7400],
    ]);
    expect(await h.service.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 1365,
      signedBalancePaise: -1365,
    });

    // Credit clears dues first, remainder becomes payable.
    const incentive = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'incentive',
      amountPaise: 2000,
      referenceType: 'adjustment',
      referenceId: 'adj_1',
      now: NOW,
    });
    expect(incentive.balance).toMatchObject({ payablePaise: 635, duesPaise: 0, signedBalancePaise: 635 });
    // Debit consumes payable first, remainder becomes dues.
    const penalty = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'penalty',
      amountPaise: -1000,
      referenceType: 'adjustment',
      referenceId: 'pen_1',
      now: NOW,
    });
    expect(penalty.balance).toMatchObject({ payablePaise: 0, duesPaise: 365, signedBalancePaise: -365 });
    expect(h.states.rows[0]).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      payablePaise: 0,
      duesPaise: 365,
      signedBalancePaise: -365,
      version: 5,
    });

    const reconciliation = await h.service.reconcileRiderBalance('comp_a', 'rider_1');
    expect(reconciliation).toMatchObject({
      matches: true,
      balance: { payablePaise: 0, duesPaise: 365, signedBalancePaise: -365 },
      ledger: { entryCount: 5, netSignedPaise: -365, payablePaise: 0, duesPaise: 365 },
      driftPayablePaise: 0,
      driftDuesPaise: 0,
    });

    // Drift detection when materialized state diverges from entries.
    h.states.rows[0].payablePaise = 10;
    h.states.rows[0].duesPaise = 0;
    const drift = await h.service.reconcileRiderBalance('comp_a', 'rider_1');
    expect(drift.matches).toBe(false);
    expect(drift.driftPayablePaise).toBe(10);
    expect(drift.driftDuesPaise).toBe(-365);
  });

  it('accepts roadmap entry types + zero-amount pass_fee_waiver memo and rejects invalid entries', async () => {
    const h = buildHarness();
    for (const [type, amountPaise] of [
      ['platform_fee', -300],
      ['cash_dues', -500],
      ['settlement', 1000],
      ['settlement_payout', -1000],
      ['payout', -200],
      ['payout_fee', -5],
      ['adjustment', 50],
    ] as const) {
      const result = await h.service.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type,
        amountPaise,
        referenceType: 'reference',
        referenceId: `ref_${type}`,
        now: NOW,
      });
      expect(result.entry.type).toBe(type);
    }
    const before = await h.service.getBalance('comp_a', 'rider_1');
    const memo = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'pass_fee_waiver',
      amountPaise: 0,
      referenceType: 'pass',
      referenceId: 'ride_1_waiver',
      description: 'Pass fee waiver memo',
      now: NOW,
    });
    expect(memo.entry).toMatchObject({ type: 'pass_fee_waiver', amountPaise: 0 });
    expect(memo.balance).toEqual(before);

    await expect(
      h.service.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'ride_fare',
        amountPaise: 0,
        referenceType: 'ride',
        referenceId: 'zero_fare',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'unknown_type' as any,
        amountPaise: 100,
        referenceType: 'ride',
        referenceId: 'rd_x',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'reversal',
        amountPaise: -100,
        referenceType: 'reversal',
        referenceId: 'orig',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.postEntry(null as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('posts completion entries idempotently for online and cash financial snapshots', async () => {
    const h = buildHarness();
    const online = financial();
    const first = await h.service.postRideCompletionEntries(online, { now: NOW });
    expect(first.replayed).toBe(false);
    expect(first.entries.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
    ]);
    expect(first.balance).toMatchObject({ payablePaise: 6035, duesPaise: 0, signedBalancePaise: 6035 });
    const replay = await h.service.postRideCompletionEntries(online, { now: NOW });
    expect(replay.replayed).toBe(true);
    expect(h.entries.rows).toHaveLength(2);
    expect((await h.service.getBalance('comp_a', 'rider_1')).payablePaise).toBe(6035);

    const rideEntries = await h.service.listRideEntries('comp_a', 'rd_1');
    expect(rideEntries).toHaveLength(2);
    const listed = await h.service.listEntries('comp_a', 'rider_1', { page: 1, limit: 10, type: 'commission' });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ type: 'commission', amountPaise: -1065 });

    const cash = buildHarness();
    const cashResult = await cash.service.postRideCompletionEntries(
      financial({ rideId: 'rd_cash', paymentMode: 'cash', amountPaidPaise: 0 }),
      { now: NOW },
    );
    expect(cashResult.entries.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['ride_fare', 7100],
      ['commission', -1065],
      ['cash_collected', -7400],
    ]);
    expect(cashResult.balance).toMatchObject({ payablePaise: 0, duesPaise: 1365, signedBalancePaise: -1365 });
    await expect(cash.service.postRideCompletionEntries(null as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reverses entries only (opposite entry, idempotent, no edits) and enforces ownership/not-found', async () => {
    const h = buildHarness();
    const posted = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'commission',
      amountPaise: -1065,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      now: NOW,
    });
    expect((await h.service.getBalance('comp_a', 'rider_1')).duesPaise).toBe(1065);

    const reversal = await h.service.reverseEntry({
      companyId: 'comp_a',
      entryId: posted.entry.entryId,
      riderId: 'rider_1',
      reason: 'commission corrected',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(reversal.replayed).toBe(false);
    expect(reversal.entry).toMatchObject({
      type: 'reversal',
      amountPaise: 1065,
      referenceType: 'reversal',
      referenceId: posted.entry.entryId,
      reversalOfEntryId: posted.entry.entryId,
      rideId: 'rd_1',
      description: 'Reversal: commission corrected',
      createdBy: 'admin_1',
    });
    expect(reversal.entry.metadata).toMatchObject({
      originalType: 'commission',
      originalAmountPaise: -1065,
      reason: 'commission corrected',
    });
    expect(reversal.balance).toMatchObject({ payablePaise: 0, duesPaise: 0, signedBalancePaise: 0 });
    expect(h.entries.rows).toHaveLength(2);
    expect((await h.service.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    // Reversing again returns the same reversal (idempotent).
    const repeat = await h.service.reverseEntry({
      companyId: 'comp_a',
      entryId: posted.entry.entryId,
      now: new Date(NOW.getTime() + 1000),
    });
    expect(repeat.replayed).toBe(true);
    expect(repeat.entry.entryId).toBe(reversal.entry.entryId);
    expect(h.entries.rows).toHaveLength(2);

    // Reversing a zero memo works and stays zero.
    const memo = await h.service.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'pass_fee_waiver',
      amountPaise: 0,
      referenceType: 'pass',
      referenceId: 'p1',
      now: NOW,
    });
    const memoReversal = await h.service.reverseEntry({
      companyId: 'comp_a',
      entryId: memo.entry.entryId,
      now: NOW,
    });
    expect(memoReversal.entry).toMatchObject({ type: 'reversal', amountPaise: 0 });

    await expect(
      h.service.reverseEntry({ companyId: 'comp_a', entryId: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.reverseEntry({
        companyId: 'comp_a',
        entryId: posted.entry.entryId,
        riderId: 'rider_other',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.service.reverseEntry(null as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps balances and reconciliation exact under concurrent postings and duplicate storms', async () => {
    const h = buildHarness();
    const count = 20;
    const settled = await Promise.all(
      Array.from({ length: count }, (_, index) =>
        h.service.postEntry({
          companyId: 'comp_a',
          riderId: 'rider_1',
          type: 'incentive',
          amountPaise: 100,
          referenceType: 'adjustment',
          referenceId: `adj_${index}`,
          now: NOW,
        }),
      ),
    );
    expect(settled.every((result) => result.replayed === false)).toBe(true);
    expect(h.entries.rows).toHaveLength(count);
    expect(await h.service.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 2000,
      duesPaise: 0,
      signedBalancePaise: 2000,
    });
    expect((await h.service.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    const dupes = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.service.postEntry({
          companyId: 'comp_a',
          riderId: 'rider_1',
          type: 'ride_fare',
          amountPaise: 500,
          referenceType: 'ride',
          referenceId: 'rd_dup',
          now: NOW,
        }),
      ),
    );
    expect(dupes.filter((result) => result.replayed === false)).toHaveLength(1);
    expect(dupes.filter((result) => result.replayed === true)).toHaveLength(9);
    expect(new Set(dupes.map((result) => result.entry.entryId)).size).toBe(1);
    expect(h.entries.rows).toHaveLength(count + 1);
    expect(await h.service.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 2500,
      duesPaise: 0,
      signedBalancePaise: 2500,
    });
    expect((await h.service.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);
  });

  it('rejects invalid inputs and keeps tenant/rider isolation', async () => {
    const h = buildHarness();
    await expect(
      h.service.postEntry({
        companyId: '',
        riderId: 'rider_1',
        type: 'ride_fare',
        amountPaise: 100,
        referenceType: 'ride',
        referenceId: 'rd',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.postEntry({
        companyId: 'comp_a',
        riderId: '',
        type: 'ride_fare',
        amountPaise: 100,
        referenceType: 'ride',
        referenceId: 'rd',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.getBalance('', 'rider_1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.listEntries('comp_a', '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.postEntry({
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'ride_fare',
        amountPaise: 1.5,
        referenceType: 'ride',
        referenceId: 'rd',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
