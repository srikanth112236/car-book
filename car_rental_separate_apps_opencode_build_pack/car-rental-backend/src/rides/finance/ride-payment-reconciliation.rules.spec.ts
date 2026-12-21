import {
  buildRidePaymentReconciliationReport,
  buildRidePaymentReconciliationRow,
} from './ride-payment-reconciliation.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');

function buildRide(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    rideId: 'rd_1',
    status: 'completed',
    paymentStatus: 'paid',
    paymentMode: 'online',
    amountDuePaise: 7400,
    amountPaidPaise: 7400,
    fareSnapshot: { totalChargePaise: 7400 },
    payment: {
      mode: 'online',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      providerOrderId: 'order_1',
      providerPaymentId: 'pay_1',
      paymentReference: 'pay_1',
    },
    ...overrides,
  };
}

function buildFinancial(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentMode: 'online',
    paymentStatus: 'paid',
    commissionBasePaise: 7100,
    fareSubtotalPaise: 7100,
    commissionPaise: 1065,
    platformFeeChargePaise: 300,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 7400,
    amountDuePaise: 7400,
    amountPaidPaise: 7400,
    paymentReference: 'pay_1',
    ...overrides,
  };
}

function ledgerEntry(type: string, amountPaise: number, overrides: Record<string, any> = {}) {
  return {
    entryId: `mle_${type}_${amountPaise}`,
    companyId: 'comp_a',
    riderId: 'rider_1',
    rideId: 'rd_1',
    type,
    amountPaise,
    referenceType: type === 'reversal' ? 'reversal' : 'ride',
    referenceId: 'rd_1',
    ...overrides,
  };
}

const ONLINE_ENTRIES = [
  ledgerEntry('ride_fare', 7100),
  ledgerEntry('commission', -1065),
];
const CASH_ENTRIES = [...ONLINE_ENTRIES, ledgerEntry('cash_collected', -7400)];

describe('ride payment vs ledger reconciliation rules (Phase 4.6)', () => {
  it('matches a settled online ride whose provider amount equals locked fare, financial and ledger postings', () => {
    const row = buildRidePaymentReconciliationRow({
      ride: buildRide(),
      financial: buildFinancial(),
      intents: [
        { companyId: 'comp_a', rideId: 'rd_1', mode: 'online', providerOrderId: 'order_1', status: 'paid' },
      ],
      ledgerEntries: ONLINE_ENTRIES,
    });
    expect(row).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_1',
      mode: 'online',
      paymentStatus: 'paid',
      financialStatus: 'paid',
      providerOrderId: 'order_1',
      providerPaymentId: 'pay_1',
      providerAmountPaise: 7400,
      lockedChargePaise: 7400,
      financialTotalChargePaise: 7400,
      expectedLedgerNetPaise: 6035,
      completionLedgerNetPaise: 6035,
      reversalEntryCount: 0,
      ledgerEntryCount: 2,
      completionEntryTypes: ['ride_fare', 'commission'],
      driftProviderVsLockedPaise: 0,
      driftProviderVsFinancialPaise: 0,
      driftLedgerVsExpectedPaise: 0,
      mismatchReasons: [],
      matches: true,
    });
  });

  it('matches a confirmed cash ride including the cash_collected dues posting', () => {
    const row = buildRidePaymentReconciliationRow({
      ride: buildRide({
        paymentMode: 'cash',
        paymentStatus: 'paid',
        amountPaidPaise: 7400,
        payment: {
          mode: 'cash',
          status: 'paid',
          amountDuePaise: 7400,
          amountPaidPaise: 7400,
          confirmedCashReceived: true,
          cashCollectedPaise: 7400,
        },
      }),
      financial: buildFinancial({ paymentMode: 'cash', paymentReference: undefined }),
      ledgerEntries: CASH_ENTRIES,
    });
    expect(row).toMatchObject({
      mode: 'cash',
      providerAmountPaise: 7400,
      providerPaymentId: null,
      expectedLedgerNetPaise: -1365,
      completionLedgerNetPaise: -1365,
      completionEntryTypes: ['ride_fare', 'commission', 'cash_collected'],
      mismatchReasons: [],
      matches: true,
    });
  });

  it('flags provider amount mismatches against locked fare and financial snapshot', () => {
    const row = buildRidePaymentReconciliationRow({
      ride: buildRide({
        amountPaidPaise: 7300,
        payment: { ...buildRide().payment, amountPaidPaise: 7300 },
      }),
      financial: buildFinancial(),
      ledgerEntries: ONLINE_ENTRIES,
    });
    expect(row.matches).toBe(false);
    expect(row.driftProviderVsLockedPaise).toBe(-100);
    expect(row.driftProviderVsFinancialPaise).toBe(-100);
    expect(row.mismatchReasons).toEqual([
      'PROVIDER_AMOUNT_VS_LOCKED_MISMATCH',
      'PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH',
    ]);
  });

  it('flags paid rides with no financial snapshot, missing provider reference or intent status drift', () => {
    const row = buildRidePaymentReconciliationRow({
      ride: buildRide({
        payment: {
          mode: 'online',
          status: 'paid',
          amountDuePaise: 7400,
          amountPaidPaise: 7400,
          providerOrderId: 'order_1',
        },
        amountPaidPaise: 7400,
      }),
      financial: null,
      intents: [
        { companyId: 'comp_a', rideId: 'rd_1', mode: 'online', providerOrderId: 'order_1', status: 'pending' },
      ],
      ledgerEntries: ONLINE_ENTRIES,
    });
    expect(row.matches).toBe(false);
    expect(row.mismatchReasons).toEqual([
      'PAYMENT_PAID_WITHOUT_FINANCIAL',
      'MISSING_PROVIDER_REFERENCE',
      'INTENT_STATUS_MISMATCH',
    ]);
  });

  it('flags missing, duplicate and drifted completion ledger postings', () => {
    const missing = buildRidePaymentReconciliationRow({
      ride: buildRide(),
      financial: buildFinancial(),
      ledgerEntries: [ledgerEntry('ride_fare', 7100)],
    });
    expect(missing.mismatchReasons).toEqual(['MISSING_LEDGER_ENTRIES', 'LEDGER_NET_MISMATCH']);
    expect(missing.driftLedgerVsExpectedPaise).toBe(1065);

    const duplicate = buildRidePaymentReconciliationRow({
      ride: buildRide(),
      financial: buildFinancial(),
      ledgerEntries: [
        ...ONLINE_ENTRIES,
        ledgerEntry('ride_fare', 7100, { entryId: 'mle_dup_fare' }),
      ],
    });
    expect(duplicate.mismatchReasons).toEqual(['DUPLICATE_LEDGER_ENTRIES', 'LEDGER_NET_MISMATCH']);
    expect(duplicate.driftLedgerVsExpectedPaise).toBe(7100);

    const drifted = buildRidePaymentReconciliationRow({
      ride: buildRide(),
      financial: buildFinancial(),
      intents: [
        { companyId: 'comp_a', rideId: 'rd_1', mode: 'online', providerOrderId: 'order_1', status: 'failed' },
      ],
      ledgerEntries: [
        ledgerEntry('ride_fare', 7200),
        ledgerEntry('commission', -1065),
      ],
    });
    expect(drifted.mismatchReasons).toEqual(['LEDGER_NET_MISMATCH', 'INTENT_STATUS_MISMATCH']);
    expect(drifted.driftLedgerVsExpectedPaise).toBe(100);
  });

  it('excludes refund reversal entries from the completion net while reporting them separately', () => {
    const row = buildRidePaymentReconciliationRow({
      ride: buildRide({ paymentStatus: 'refunded' }),
      financial: buildFinancial({ paymentStatus: 'refunded' }),
      intents: [
        { companyId: 'comp_a', rideId: 'rd_1', mode: 'online', providerOrderId: 'order_1', status: 'refunded' },
      ],
      ledgerEntries: [
        ...ONLINE_ENTRIES,
        ledgerEntry('reversal', -7100, { entryId: 'mle_rev_fare', referenceType: 'reversal', referenceId: 'mle_fare' }),
        ledgerEntry('reversal', 1065, { entryId: 'mle_rev_comm', referenceType: 'reversal', referenceId: 'mle_comm' }),
      ],
    });
    expect(row).toMatchObject({
      paymentStatus: 'refunded',
      completionLedgerNetPaise: 6035,
      expectedLedgerNetPaise: 6035,
      reversalEntryCount: 2,
      ledgerEntryCount: 4,
      matches: true,
    });
  });

  it('treats unsettled rides without ledger postings as matched and flags orphan ledger entries', () => {
    const pending = buildRidePaymentReconciliationRow({
      ride: buildRide({
        status: 'payment_pending',
        paymentStatus: 'pending',
        amountPaidPaise: 0,
        payment: { mode: 'online', status: 'pending', amountDuePaise: 7400, amountPaidPaise: 0 },
      }),
      financial: null,
      ledgerEntries: [],
    });
    expect(pending).toMatchObject({ paymentStatus: 'pending', matches: true, mismatchReasons: [] });

    const orphan = buildRidePaymentReconciliationRow({
      ride: {
        companyId: 'comp_a',
        rideId: 'rd_orphan',
        status: 'payment_pending',
        paymentStatus: 'pending',
        amountDuePaise: 7400,
      },
      ledgerEntries: [
        { entryId: 'mle_orphan', rideId: 'rd_orphan', type: 'ride_fare', amountPaise: 7100 },
      ],
    });
    expect(orphan.matches).toBe(false);
    expect(orphan.mismatchReasons).toEqual(['LEDGER_WITHOUT_FINANCIAL']);
  });

  it('aggregates drift totals and orders unmatched rides first', () => {
    const matched = buildRidePaymentReconciliationRow({
      ride: buildRide({ rideId: 'rd_ok' }),
      financial: buildFinancial({ rideId: 'rd_ok' }),
      ledgerEntries: [
        ledgerEntry('ride_fare', 7100, { rideId: 'rd_ok' }),
        ledgerEntry('commission', -1065, { rideId: 'rd_ok' }),
      ],
    });
    const drift = buildRidePaymentReconciliationRow({
      ride: buildRide({
        rideId: 'rd_bad',
        amountPaidPaise: 7000,
        payment: { ...buildRide().payment, amountPaidPaise: 7000, paymentReference: 'pay_bad' },
      }),
      financial: buildFinancial({ rideId: 'rd_bad', totalChargePaise: 7400, paymentReference: 'pay_bad' }),
      ledgerEntries: [
        ledgerEntry('ride_fare', 7100, { rideId: 'rd_bad' }),
        ledgerEntry('commission', -1065, { rideId: 'rd_bad' }),
      ],
    });
    const report = buildRidePaymentReconciliationReport([matched, drift], {
      now: NOW,
      companyId: 'comp_a',
      includeMatched: true,
    });
    expect(report).toMatchObject({
      generatedAt: NOW.toISOString(),
      companyId: 'comp_a',
      checkedRides: 2,
      matchedCount: 1,
      driftCount: 1,
      totalDriftProviderVsLockedPaise: 7000 - 7400,
      totalDriftProviderVsFinancialPaise: 7000 - 7400,
      totalDriftLedgerVsExpectedPaise: 0,
      matches: false,
    });
    expect(report.driftRides.map((row) => row.rideId)).toEqual(['rd_bad']);
    expect(report.rides?.map((row) => row.rideId)).toEqual(['rd_bad', 'rd_ok']);
    expect(buildRidePaymentReconciliationReport([matched], { now: NOW })).toMatchObject({
      matches: true,
      driftCount: 0,
    });
  });
});
