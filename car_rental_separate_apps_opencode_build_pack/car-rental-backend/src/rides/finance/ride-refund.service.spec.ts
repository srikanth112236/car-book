import { BadRequestException } from '@nestjs/common';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideRefundService } from './ride-refund.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function buildHarness() {
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [{ fields: ['entryId'] }, { fields: ['riderId', 'referenceType', 'referenceId', 'type'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const refunds = new RideRefundService(ledger);
  return { ledger, refunds, entries, states, audit };
}

function onlineFinancial(rideId = 'rd_1') {
  return {
    rideId,
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode: 'online',
    paymentStatus: 'paid',
    commissionBasePaise: 7100,
    commissionPaise: 1065,
    totalChargePaise: 7400,
    completedAt: NOW,
  };
}

describe('RideRefundService append-only refund/reversal flow (Phase 3.5)', () => {
  it('reverses all ride ledger entries for a full refund and replays idempotently', async () => {
    const h = buildHarness();
    await h.ledger.postRideCompletionEntries(onlineFinancial(), { now: NOW });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 6035, duesPaise: 0 });
    expect(h.entries.rows).toHaveLength(2);

    const first = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      refundPaise: 7400,
      totalChargePaise: 7400,
      reason: 'Full dispute refund',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(first.partial).toBe(false);
    expect(first.reversalEntryIds).toHaveLength(2);
    expect(first.reversedOriginalEntryIds).toHaveLength(2);
    expect(first.reversalEntries.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['reversal', -7100],
      ['reversal', 1065],
    ]);
    expect(h.entries.rows).toHaveLength(4);
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 0,
      signedBalancePaise: 0,
    });
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    const replay = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 7400,
      totalChargePaise: 7400,
      reason: 'Full dispute refund',
      actorId: 'admin_1',
      now: new Date(NOW.getTime() + 5000),
    });
    expect(replay.reversalEntryIds).toEqual(first.reversalEntryIds);
    expect(h.entries.rows).toHaveLength(4);
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    // No ledger entries -> no-op.
    const empty = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_missing',
      reason: 'nothing to reverse',
    });
    expect(empty.reversalEntryIds).toEqual([]);
    // Validation.
    await expect(h.refunds.reverseRideLedgerEntries(null as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.refunds.reverseRideLedgerEntries({ companyId: '', rideId: 'rd_1', reason: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('posts deterministic pro-rata partial reversal entries once and keeps reconciliation exact', async () => {
    const h = buildHarness();
    await h.ledger.postRideCompletionEntries(onlineFinancial(), { now: NOW });
    const result = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 3700,
      totalChargePaise: 7400,
      reason: 'Partial dispute refund',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(result.partial).toBe(true);
    expect(result.reversalEntries.map((entry) => [entry.type, entry.amountPaise])).toEqual([
      ['reversal', -3550],
      ['reversal', 533],
    ]);
    expect(result.reversalEntries[0].metadata).toMatchObject({
      partial: true,
      refundPaise: 3700,
      totalChargePaise: 7400,
    });
    expect(result.reversalEntries[0].reversalOfEntryId).toBeDefined();
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 3018,
      duesPaise: 0,
    });
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    const replay = await h.refunds.reverseRideLedgerEntries({
      companyId: 'comp_a',
      rideId: 'rd_1',
      refundPaise: 3700,
      totalChargePaise: 7400,
      reason: 'Partial dispute refund',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(replay.reversalEntryIds).toEqual(result.reversalEntryIds);
    expect(h.entries.rows).toHaveLength(4);
  });

  it('posts an idempotent signed dispute adjustment entry', async () => {
    const h = buildHarness();
    await h.ledger.postRideCompletionEntries(onlineFinancial(), { now: NOW });
    const first = await h.refunds.postDisputeAdjustment({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      disputeId: 'rds_1',
      adjustmentPaise: -500,
      reason: 'Partial fare adjustment',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(first).toMatchObject({
      type: 'adjustment',
      amountPaise: -500,
      referenceType: 'adjustment',
      referenceId: 'rds_1',
      rideId: 'rd_1',
    });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 5535, duesPaise: 0 });
    const replay = await h.refunds.postDisputeAdjustment({
      companyId: 'comp_a',
      riderId: 'rider_1',
      rideId: 'rd_1',
      disputeId: 'rds_1',
      adjustmentPaise: -500,
      reason: 'Partial fare adjustment',
      actorId: 'admin_1',
      now: NOW,
    });
    expect(replay.entryId).toBe(first.entryId);
    expect(h.entries.rows).toHaveLength(3);
    expect((await h.ledger.reconcileRiderBalance('comp_a', 'rider_1')).matches).toBe(true);

    await expect(
      h.refunds.postDisputeAdjustment({
        companyId: 'comp_a',
        riderId: 'rider_1',
        rideId: 'rd_1',
        disputeId: 'rds_2',
        adjustmentPaise: 0,
        reason: 'zero not allowed',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
