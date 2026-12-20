import { BadRequestException } from '@nestjs/common';
import {
  RIDE_LEDGER_ENTRY_TYPES,
} from '../contracts/ride-domain';
import {
  RIDE_MOBILITY_LEDGER_TYPES,
  applyLedgerDeltaToBalances,
  buildRideCompletionLedgerPostings,
  computeMobilityLedgerEntryId,
  isKnownMobilityLedgerType,
  ledgerDirectionForAmount,
  normalizeMobilityLedgerEntryInput,
  normalizeMobilityLedgerType,
  summarizeLedgerEntries,
  validateLedgerBalanceSnapshot,
  validateMobilityLedgerAmountPaise,
} from './mobility-ledger.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function baseInput(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    type: 'ride_fare',
    amountPaise: 7100,
    referenceType: 'ride',
    referenceId: 'rd_1',
    rideId: 'rd_1',
    ...overrides,
  };
}

function errorResponse(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return error?.getResponse?.() ?? {};
  }
  return null;
}

describe('mobility ledger rules (Phase 3.2)', () => {
  it('supports locked ledger types + roadmap aliases/memo types and validates amounts', () => {
    for (const locked of RIDE_LEDGER_ENTRY_TYPES) {
      expect(isKnownMobilityLedgerType(locked)).toBe(true);
      expect(RIDE_MOBILITY_LEDGER_TYPES).toContain(locked);
    }
    for (const alias of ['platform_fee', 'cash_dues', 'settlement', 'pass_fee_waiver']) {
      expect(isKnownMobilityLedgerType(alias)).toBe(true);
      expect(normalizeMobilityLedgerType(alias)).toBe(alias);
    }
    expect(() => normalizeMobilityLedgerType('bonus')).toThrow(BadRequestException);

    expect(validateMobilityLedgerAmountPaise(100, 'ride_fare')).toBe(100);
    expect(validateMobilityLedgerAmountPaise(-100, 'commission')).toBe(-100);
    expect(validateMobilityLedgerAmountPaise(0, 'pass_fee_waiver')).toBe(0);
    expect(validateMobilityLedgerAmountPaise(0, 'reversal')).toBe(0);
    expect(errorResponse(() => validateMobilityLedgerAmountPaise(0, 'ride_fare'))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });
    expect(errorResponse(() => validateMobilityLedgerAmountPaise(1.5, 'ride_fare'))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });
    expect(ledgerDirectionForAmount(100)).toBe('credit');
    expect(ledgerDirectionForAmount(-100)).toBe('debit');
    expect(ledgerDirectionForAmount(0)).toBe('memo');
  });

  it('normalizes entries with deterministic entry ids and reversal requirements', () => {
    const normalized = normalizeMobilityLedgerEntryInput(
      baseInput({
        description: '  Ride fare  ',
        metadata: { slab: 1 },
        occurredAt: '2026-12-20T06:00:00.000Z',
        createdBy: 'system',
      }),
      { now: NOW },
    );
    expect(normalized).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'ride_fare',
      amountPaise: 7100,
      referenceType: 'ride',
      referenceId: 'rd_1',
      rideId: 'rd_1',
      description: 'Ride fare',
      occurredAt: new Date('2026-12-20T06:00:00.000Z'),
      createdBy: 'system',
      metadata: { slab: 1 },
    });
    const id1 = computeMobilityLedgerEntryId({
      companyId: 'comp_a',
      riderId: 'rider_1',
      referenceType: 'ride',
      referenceId: 'rd_1',
      type: 'ride_fare',
    });
    const id2 = computeMobilityLedgerEntryId({
      companyId: 'comp_a',
      riderId: 'rider_1',
      referenceType: 'ride',
      referenceId: 'rd_1',
      type: 'commission',
    });
    expect(id1).toMatch(/^mle_[a-f0-9]{24}$/);
    expect(id1).not.toBe(id2);

    expect(
      errorResponse(() =>
        normalizeMobilityLedgerEntryInput(baseInput({ type: 'reversal', amountPaise: -100 })),
      ),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
    expect(
      normalizeMobilityLedgerEntryInput(
        baseInput({ type: 'reversal', amountPaise: -100, reversalOfEntryId: 'mle_orig' }),
      ).reversalOfEntryId,
    ).toBe('mle_orig');
    expect(
      errorResponse(() => normalizeMobilityLedgerEntryInput(baseInput({ companyId: '' }))),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
    expect(
      errorResponse(() => normalizeMobilityLedgerEntryInput(baseInput({ referenceId: '' }))),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
    expect(
      errorResponse(() => normalizeMobilityLedgerEntryInput(baseInput({ description: 'x'.repeat(501) }))),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
    expect(
      errorResponse(() =>
        normalizeMobilityLedgerEntryInput(baseInput({ occurredAt: 'not-a-date' })),
      ),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
  });

  it('applies deltas with automatic dues/payable offset and never leaves both positive', () => {
    expect(applyLedgerDeltaToBalances({ payablePaise: 0, duesPaise: 0 }, 7100)).toEqual({
      payablePaise: 7100,
      duesPaise: 0,
      signedBalancePaise: 7100,
    });
    expect(applyLedgerDeltaToBalances({ payablePaise: 7100, duesPaise: 0 }, -1065)).toEqual({
      payablePaise: 6035,
      duesPaise: 0,
      signedBalancePaise: 6035,
    });
    expect(applyLedgerDeltaToBalances({ payablePaise: 6035, duesPaise: 0 }, -7400)).toEqual({
      payablePaise: 0,
      duesPaise: 1365,
      signedBalancePaise: -1365,
    });
    // Credit first offsets dues, remainder becomes payable.
    expect(applyLedgerDeltaToBalances({ payablePaise: 0, duesPaise: 1365 }, 2000)).toEqual({
      payablePaise: 635,
      duesPaise: 0,
      signedBalancePaise: 635,
    });
    // Debit first consumes payable, remainder becomes dues.
    expect(applyLedgerDeltaToBalances({ payablePaise: 1000, duesPaise: 0 }, -1500)).toEqual({
      payablePaise: 0,
      duesPaise: 500,
      signedBalancePaise: -500,
    });
    expect(applyLedgerDeltaToBalances({ payablePaise: 500, duesPaise: 200 }, 0)).toEqual({
      payablePaise: 300,
      duesPaise: 0,
      signedBalancePaise: 300,
    });
    expect(errorResponse(() => validateLedgerBalanceSnapshot({ payablePaise: -1 }))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });
    expect(errorResponse(() => validateLedgerBalanceSnapshot({ duesPaise: 1.5 }))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });
  });

  it('summarizes entries and builds locked ADR-0005 completion postings', () => {
    expect(
      summarizeLedgerEntries([
        { amountPaise: 7100 },
        { amountPaise: -1065 },
        { amountPaise: -7400 },
        { amountPaise: 0 },
      ]),
    ).toEqual({
      entryCount: 4,
      totalCreditsPaise: 7100,
      totalDebitsPaise: 8465,
      netSignedPaise: -1365,
      payablePaise: 0,
      duesPaise: 1365,
    });
    expect(errorResponse(() => summarizeLedgerEntries([{ amountPaise: 1.2 }]))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });

    const baseFinancial = {
      rideId: 'rd_1',
      paymentMode: 'online',
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      totalChargePaise: 7400,
    };
    expect(buildRideCompletionLedgerPostings(baseFinancial)).toEqual([
      expect.objectContaining({ type: 'ride_fare', amountPaise: 7100, referenceType: 'ride', referenceId: 'rd_1', rideId: 'rd_1' }),
      expect.objectContaining({ type: 'commission', amountPaise: -1065, referenceType: 'ride', referenceId: 'rd_1', rideId: 'rd_1' }),
    ]);
    expect(buildRideCompletionLedgerPostings({ ...baseFinancial, paymentMode: 'company_qr' })).toHaveLength(2);
    expect(buildRideCompletionLedgerPostings({ ...baseFinancial, paymentMode: 'cash' })).toEqual([
      expect.objectContaining({ type: 'ride_fare', amountPaise: 7100 }),
      expect.objectContaining({ type: 'commission', amountPaise: -1065 }),
      expect.objectContaining({ type: 'cash_collected', amountPaise: -7400 }),
    ]);
    const zero = buildRideCompletionLedgerPostings({
      ...baseFinancial,
      commissionBasePaise: 0,
      commissionPaise: 0,
      totalChargePaise: 0,
    });
    expect(zero).toEqual([]);
    expect(
      errorResponse(() => buildRideCompletionLedgerPostings({ ...baseFinancial, paymentMode: 'bitcoin' })),
    ).toMatchObject({ code: 'RIDE_LEDGER_INVALID_ENTRY' });
    expect(errorResponse(() => buildRideCompletionLedgerPostings(null as any))).toMatchObject({
      code: 'RIDE_LEDGER_INVALID_ENTRY',
    });
  });
});
