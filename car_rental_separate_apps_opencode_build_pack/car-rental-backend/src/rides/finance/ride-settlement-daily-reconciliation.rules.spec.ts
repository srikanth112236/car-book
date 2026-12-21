import {
  RIDE_SETTLEMENT_RECONCILIATION_INVALID,
  buildRideSettlementDailyCsv,
  buildRideSettlementDailyReport,
  deterministicRideBankCreditId,
  deterministicRideProviderReportEntryId,
  mergeRideSettlementDailyExceptionQueue,
  normalizeRideBankCreditImportInput,
  normalizeRideProviderReportStatus,
  normalizeRideProviderSettlementReportImportInput,
  normalizeRideSettlementReportDate,
  resolveRideSettlementDateRange,
  resolveRideSettlementDayBounds,
  resolveRideSettlementReportDate,
} from './ride-settlement-daily-reconciliation.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const DATE = '2026-12-21';

function responseOf(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  return null;
}

function happyFixtures() {
  const transfer = {
    transferId: 'stf_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    paymentMode: 'online',
    status: 'paid',
    fareSubtotalPaise: 40000,
    commissionPaise: 6000,
    platformFeeChargePaise: 300,
    taxPaise: 0,
    passThroughPaise: 0,
    grossChargePaise: 40300,
    duesOffsetPaise: 0,
    platformSharePaise: 6300,
    riderTransferPaise: 34000,
    payoutFeePaise: 500,
    netPayoutPaise: 33500,
    providerReference: 'trf_provider_1',
    payoutSpeed: 'instant',
    createdAt: NOW,
    updatedAt: NOW,
  };
  const providerEntry = {
    reportEntryId: deterministicRideProviderReportEntryId({
      companyId: 'comp_a',
      provider: 'razorpay_route',
      providerEntryId: 'row_1',
    }),
    provider: 'razorpay_route',
    reportDate: DATE,
    providerEntryId: 'row_1',
    providerReference: 'trf_provider_1',
    transferId: 'stf_1',
    rideId: 'rd_1',
    riderId: 'rider_1',
    grossPaise: 33500,
    feePaise: 0,
    netPaise: 33500,
    currency: 'INR',
    status: 'settled',
    utr: 'UTR_1',
  };
  const financial = {
    rideId: 'rd_1',
    companyId: 'comp_a',
    paymentMode: 'online',
    paymentStatus: 'paid',
    fareSubtotalPaise: 40000,
    commissionPaise: 6000,
    platformFeeChargePaise: 300,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 40300,
    riderFareNetPaise: 34000,
  };
  const ledgerEntries = [
    {
      entryId: 'mle_1',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      type: 'settlement_payout',
      amountPaise: -33500,
      referenceType: 'settlement',
      referenceId: 'stf_1',
    },
    {
      entryId: 'mle_2',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      type: 'payout_fee',
      amountPaise: -500,
      referenceType: 'settlement',
      referenceId: 'stf_1',
    },
  ];
  const bankCredit = {
    bankCreditId: 'sbc_1',
    creditDate: DATE,
    bankReference: 'UTR_1',
    providerReference: 'trf_provider_1',
    amountPaise: 33500,
    currency: 'INR',
  };
  return {
    transfer,
    providerEntry,
    financial,
    ledgerEntries,
    bankCredit,
    financialByRide: { rd_1: financial },
  };
}

describe('ride settlement daily reconciliation rules (Phase 5.5)', () => {
  it('normalizes IST report dates, day bounds and bounded date ranges', () => {
    expect(normalizeRideSettlementReportDate('2026-12-21')).toBe('2026-12-21');
    expect(normalizeRideSettlementReportDate('2026-12-21T19:00:00.000Z')).toBe('2026-12-22');
    expect(resolveRideSettlementReportDate(undefined, NOW)).toBe('2026-12-21');
    expect(resolveRideSettlementReportDate('', NOW)).toBe('2026-12-21');
    expect(responseOf(() => normalizeRideSettlementReportDate('2026-02-30'))).toMatchObject({
      status: 400,
      body: { code: RIDE_SETTLEMENT_RECONCILIATION_INVALID, reasonCode: 'INVALID_REPORT_DATE' },
    });
    const bounds = resolveRideSettlementDayBounds('2026-12-21');
    expect(bounds.start.toISOString()).toBe('2026-12-20T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-21T18:30:00.000Z');

    expect(resolveRideSettlementDateRange({}, NOW)).toEqual({
      dates: ['2026-12-21'],
      from: '2026-12-21',
      to: '2026-12-21',
    });
    expect(resolveRideSettlementDateRange({ date: '2026-12-20' }, NOW).dates).toEqual(['2026-12-20']);
    expect(resolveRideSettlementDateRange({ from: '2026-12-20', to: '2026-12-22' }, NOW)).toEqual({
      dates: ['2026-12-20', '2026-12-21', '2026-12-22'],
      from: '2026-12-20',
      to: '2026-12-22',
    });
    expect(responseOf(() => resolveRideSettlementDateRange({ from: '2026-12-20' }, NOW))).toMatchObject({
      status: 400,
      body: { reasonCode: 'INVALID_DATE_RANGE' },
    });
    expect(
      responseOf(() => resolveRideSettlementDateRange({ from: '2026-12-22', to: '2026-12-20' }, NOW)),
    ).toMatchObject({ status: 400, body: { reasonCode: 'INVALID_DATE_RANGE' } });
    expect(
      responseOf(() => resolveRideSettlementDateRange({ from: '2026-11-01', to: '2026-12-21' }, NOW)),
    ).toMatchObject({ status: 400, body: { reasonCode: 'DATE_RANGE_TOO_LARGE' } });
  });

  it('normalizes provider settlement report import rows and validates net/fee/status/ids', () => {
    expect(normalizeRideProviderReportStatus('processed')).toBe('settled');
    expect(normalizeRideProviderReportStatus('FAILED')).toBe('failed');
    expect(normalizeRideProviderReportStatus('refunded')).toBe('reversed');
    expect(normalizeRideProviderReportStatus('mystery')).toBeUndefined();

    const normalized = normalizeRideProviderSettlementReportImportInput({
      companyId: 'comp_a',
      provider: 'Razorpay_Route',
      statementId: 'stmt_1',
      reportDate: '2026-12-21',
      entries: [
        {
          providerEntryId: 'row_1',
          providerReference: 'trf_1',
          transferId: 'stf_1',
          rideId: 'rd_1',
          grossPaise: 10000,
          feePaise: 250,
          status: 'processed',
          utr: 'UTR1',
          settledAt: '2026-12-21T06:00:00.000Z',
        },
        {
          providerEntryId: 'row_2',
          providerReference: 'trf_2',
          grossPaise: 5000,
          netPaise: 5000,
        },
      ],
      now: NOW,
    });
    expect(normalized).toMatchObject({
      companyId: 'comp_a',
      provider: 'razorpay_route',
      statementId: 'stmt_1',
      reportDate: '2026-12-21',
    });
    expect(normalized.entries[0]).toMatchObject({
      provider: 'razorpay_route',
      providerEntryId: 'row_1',
      providerReference: 'trf_1',
      transferId: 'stf_1',
      rideId: 'rd_1',
      grossPaise: 10000,
      feePaise: 250,
      netPaise: 9750,
      currency: 'INR',
      status: 'settled',
      utr: 'UTR1',
    });
    expect(normalized.entries[0].reportEntryId).toBe(
      deterministicRideProviderReportEntryId({
        companyId: 'comp_a',
        provider: 'razorpay_route',
        providerEntryId: 'row_1',
      }),
    );
    expect(normalized.entries[0].reportEntryId).toMatch(/^sre_[a-f0-9]{24}$/);
    expect(normalized.entries[1]).toMatchObject({
      feePaise: 0,
      netPaise: 5000,
      status: 'settled',
    });

    const cases: Array<[Record<string, any>, string]> = [
      [{ entries: [] }, 'ENTRIES_REQUIRED'],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: 1000, feePaise: 200, netPaise: 900 },
          ],
        },
        'PROVIDER_NET_MISMATCH',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: 1000, netPaise: 1000 },
            { providerEntryId: 'r1', providerReference: 't2', grossPaise: 1000, netPaise: 1000 },
          ],
        },
        'DUPLICATE_PROVIDER_ENTRY_ID',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: 1000, netPaise: 1000, status: 'weird' },
          ],
        },
        'INVALID_PROVIDER_STATUS',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't 1', grossPaise: 1000, netPaise: 1000 },
          ],
        },
        'INVALID_REFERENCE',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: 1000, netPaise: 1000, currency: 'USD' },
          ],
        },
        'UNSUPPORTED_CURRENCY',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: 1000, feePaise: 1001 },
          ],
        },
        'PROVIDER_NET_MISMATCH',
      ],
      [
        {
          entries: [
            { providerEntryId: 'r1', providerReference: 't1', grossPaise: -1, netPaise: 0 },
          ],
        },
        'INVALID_AMOUNT',
      ],
    ];
    for (const [override, reasonCode] of cases) {
      const response = responseOf(() =>
        normalizeRideProviderSettlementReportImportInput({
          companyId: 'comp_a',
          reportDate: '2026-12-21',
          ...override,
        } as any),
      );
      expect({ reasonCode, response: response?.body?.reasonCode }).toEqual({ reasonCode, response: reasonCode });
      expect(response?.body?.code).toBe(RIDE_SETTLEMENT_RECONCILIATION_INVALID);
    }
  });

  it('normalizes bank credit import rows with deterministic ids and validation', () => {
    const normalized = normalizeRideBankCreditImportInput({
      companyId: 'comp_a',
      statementId: 'bank_stmt_1',
      creditDate: '2026-12-21',
      entries: [
        { bankReference: 'UTR_1', amountPaise: 33500, providerReference: 'trf_1', narration: 'settlement credit' },
        { bankReference: 'UTR_2', amountPaise: 1000, creditedAt: '2026-12-21T05:00:00.000Z' },
      ],
    });
    expect(normalized).toMatchObject({
      companyId: 'comp_a',
      statementId: 'bank_stmt_1',
      creditDate: '2026-12-21',
    });
    expect(normalized.entries[0]).toMatchObject({
      bankCreditId: deterministicRideBankCreditId({ companyId: 'comp_a', bankReference: 'UTR_1' }),
      creditDate: '2026-12-21',
      bankReference: 'UTR_1',
      providerReference: 'trf_1',
      amountPaise: 33500,
      currency: 'INR',
      narration: 'settlement credit',
    });
    expect(normalized.entries[0].bankCreditId).toMatch(/^sbc_[a-f0-9]{24}$/);
    expect(normalized.entries[1].creditedAt).toBeInstanceOf(Date);

    expect(
      responseOf(() =>
        normalizeRideBankCreditImportInput({
          companyId: 'comp_a',
          creditDate: '2026-12-21',
          entries: [
            { bankReference: 'UTR_1', amountPaise: 100 },
            { bankReference: 'UTR_1', amountPaise: 200 },
          ],
        }),
      )?.body?.reasonCode,
    ).toBe('DUPLICATE_BANK_REFERENCE');
    expect(
      responseOf(() =>
        normalizeRideBankCreditImportInput({
          companyId: 'comp_a',
          creditDate: '2026-12-21',
          entries: [{ bankReference: 'UTR_1', amountPaise: 0 }],
        }),
      )?.body?.reasonCode,
    ).toBe('INVALID_AMOUNT');
    expect(
      responseOf(() =>
        normalizeRideBankCreditImportInput({ companyId: 'comp_a', creditDate: '2026-12-21', entries: [] }),
      )?.body?.reasonCode,
    ).toBe('ENTRIES_REQUIRED');
  });

  it('reconciles a matched daily dataset with zero unexplained variance and CSV totals equal to report totals', () => {
    const f = happyFixtures();
    const report = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [f.providerEntry],
      transfers: [f.transfer],
      bankCredits: [f.bankCredit],
      financialByRide: f.financialByRide,
      ledgerEntries: f.ledgerEntries,
      now: NOW,
    });
    expect(report).toMatchObject({
      date: DATE,
      currency: 'INR',
      matched: true,
      exceptionCount: 0,
      unexplainedVariancePaise: 0,
      providerReport: {
        rowCount: 1,
        settledCount: 1,
        grossPaise: 33500,
        feePaise: 0,
        netPaise: 33500,
      },
      rideFinancials: {
        rideCount: 1,
        grossChargePaise: 40300,
        commissionPaise: 6000,
        platformFeeChargePaise: 300,
        riderSharePaise: 34000,
      },
      transfers: {
        count: 1,
        paidCount: 1,
        grossChargePaise: 40300,
        commissionPaise: 6000,
        platformFeeChargePaise: 300,
        riderTransferPaise: 34000,
        duesOffsetPaise: 0,
        platformSharePaise: 6300,
        netPayoutPaise: 33500,
        payoutFeePaise: 500,
      },
      ledger: {
        entryCount: 2,
        settlementPayoutPaise: 33500,
        payoutFeePaise: 500,
        totalPayoutDebitsPaise: 34000,
      },
      bankCredits: { count: 1, totalPaise: 33500 },
    });
    expect(report.exceptions).toEqual([]);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      rowType: 'transfer',
      providerReference: 'trf_provider_1',
      transferId: 'stf_1',
      rideId: 'rd_1',
      providerGrossPaise: 33500,
      providerNetPaise: 33500,
      riderTransferPaise: 34000,
      netPayoutPaise: 33500,
      payoutFeePaise: 500,
      ledgerSettlementPayoutPaise: 33500,
      ledgerPayoutFeePaise: 500,
      bankCreditPaise: 33500,
      bankReference: 'UTR_1',
      providerStatus: 'settled',
      transferStatus: 'paid',
      exceptionTypes: [],
    });
    for (const item of report.variances) {
      expect({ code: item.code, variance: item.variancePaise }).toEqual({ code: item.code, variance: 0 });
    }
    expect(report.variances.map((item) => item.code)).toEqual([
      'PROVIDER_GROSS_VS_TRANSFER_NET',
      'PROVIDER_NET_VS_BANK_CREDITS',
      'LEDGER_PAYOUT_VS_TRANSFERS',
      'LEDGER_FEE_VS_TRANSFERS',
      'FINANCIAL_GROSS_VS_TRANSFERS',
      'FINANCIAL_COMMISSION_VS_TRANSFERS',
      'FINANCIAL_PLATFORM_FEE_VS_TRANSFERS',
      'FINANCIAL_RIDER_SHARE_VS_TRANSFERS',
    ]);

    const csv = buildRideSettlementDailyCsv(report);
    expect(csv).toMatchObject({
      filename: `rides-settlement-reconciliation-${DATE}.csv`,
      contentType: 'text/csv; charset=utf-8',
      date: DATE,
      rowCount: 1,
    });
    expect(csv.csv.split('\r\n')[0]).toBe(
      'date,rowType,providerReference,providerEntryIds,transferId,rideId,riderId,providerGrossPaise,providerFeePaise,providerNetPaise,riderTransferPaise,duesOffsetPaise,platformSharePaise,grossChargePaise,commissionPaise,platformFeeChargePaise,netPayoutPaise,payoutFeePaise,ledgerSettlementPayoutPaise,ledgerPayoutFeePaise,bankCreditPaise,bankReference,providerStatus,transferStatus,exceptionTypes',
    );
    expect(csv.csv).toContain('comp_a'.length ? 'trf_provider_1' : '');
    expect(csv.csv).toContain(',33500,0,33500,34000,0,6300,40300,6000,300,33500,500,33500,500,33500,UTR_1,settled,paid,');
    expect(csv.totals).toEqual({
      providerGrossPaise: report.providerReport.grossPaise,
      providerFeePaise: report.providerReport.feePaise,
      providerNetPaise: report.providerReport.netPaise,
      riderTransferPaise: report.transfers.riderTransferPaise,
      netPayoutPaise: report.transfers.netPayoutPaise,
      payoutFeePaise: report.transfers.payoutFeePaise,
      ledgerSettlementPayoutPaise: report.ledger.settlementPayoutPaise,
      ledgerPayoutFeePaise: report.ledger.payoutFeePaise,
      bankCreditPaise: report.bankCredits.totalPaise,
    });
  });

  it('reconciles dues-offset transfers, standard free payouts, failed/reversed provider rows and provider fee rows', () => {
    // Partial dues offset: gross rider share 8500 = rider transfer 6500 + dues offset 2000.
    const transfer = {
      transferId: 'stf_2',
      companyId: 'comp_a',
      rideId: 'rd_2',
      riderId: 'rider_2',
      paymentMode: 'online',
      status: 'paid',
      grossChargePaise: 10300,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      riderTransferPaise: 6500,
      duesOffsetPaise: 2000,
      platformSharePaise: 3800,
      payoutFeePaise: 0,
      netPayoutPaise: 6500,
      providerReference: 'trf_provider_2',
    };
    const report = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [
        {
          reportDate: DATE,
          providerEntryId: 'row_2',
          providerReference: 'trf_provider_2',
          grossPaise: 6500,
          feePaise: 100,
          netPaise: 6400,
          status: 'settled',
          utr: 'UTR_2',
        },
      ],
      transfers: [transfer],
      bankCredits: [{ creditDate: DATE, bankReference: 'UTR_2', amountPaise: 6400 }],
      financialByRide: {
        rd_2: {
          rideId: 'rd_2',
          paymentMode: 'online',
          paymentStatus: 'paid',
          totalChargePaise: 10300,
          commissionPaise: 1500,
          platformFeeChargePaise: 300,
          riderFareNetPaise: 8500,
        },
      },
      ledgerEntries: [
        { type: 'settlement_payout', referenceId: 'stf_2', amountPaise: -6500 },
      ],
      now: NOW,
    });
    expect(report.exceptions).toEqual([]);
    expect(report).toMatchObject({
      matched: true,
      exceptionCount: 0,
      unexplainedVariancePaise: 0,
      providerReport: { grossPaise: 6500, feePaise: 100, netPaise: 6400 },
      ledger: { settlementPayoutPaise: 6500, payoutFeePaise: 0 },
      bankCredits: { totalPaise: 6400 },
    });
    expect(report.variances.find((v) => v.code === 'PROVIDER_GROSS_VS_TRANSFER_NET')).toMatchObject({
      expectedPaise: 6500,
      actualPaise: 6500,
      variancePaise: 0,
    });
    expect(report.variances.find((v) => v.code === 'PROVIDER_NET_VS_BANK_CREDITS')).toMatchObject({
      expectedPaise: 6400,
      actualPaise: 6400,
      variancePaise: 0,
    });
    expect(report.variances.find((v) => v.code === 'FINANCIAL_RIDER_SHARE_VS_TRANSFERS')).toMatchObject({
      expectedPaise: 8500,
      actualPaise: 8500,
      variancePaise: 0,
    });

    // Reversed transfer + reversed provider row without bank credit is matched.
    const reversed = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [
        {
          reportDate: DATE,
          providerEntryId: 'row_rev',
          providerReference: 'trf_rev',
          grossPaise: 6500,
          netPaise: 0,
          feePaise: 6500,
          status: 'reversed',
        },
      ],
      transfers: [{ ...transfer, transferId: 'stf_rev', status: 'reversed', providerReference: 'trf_rev' }],
      bankCredits: [],
      financialByRide: {
        rd_2: {
          rideId: 'rd_2',
          paymentMode: 'online',
          paymentStatus: 'paid',
          totalChargePaise: 10300,
          commissionPaise: 1500,
          platformFeeChargePaise: 300,
          riderFareNetPaise: 8500,
        },
      },
      ledgerEntries: [
        { type: 'settlement_payout', referenceId: 'stf_rev', amountPaise: -6500 },
      ],
      now: NOW,
    });
    expect(reversed).toMatchObject({
      matched: true,
      exceptionCount: 0,
      unexplainedVariancePaise: 0,
    });
    expect(reversed.exceptions.some((e) => e.type === 'PROVIDER_TRANSFER_STATUS_MISMATCH')).toBe(false);
  });

  it('detects cross-source variances, unmatched provider/bank rows, status mismatches and missing financials', () => {
    const f = happyFixtures();
    const report = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [
        // Amount mismatch vs internal paid transfer.
        { ...f.providerEntry, grossPaise: 33000, netPaise: 33000, feePaise: 0, status: 'settled', utr: 'UTR_1' },
        // Provider-only row (unknown internal transfer).
        {
          reportEntryId: 'sre_unknown',
          providerEntryId: 'row_unknown',
          reportDate: DATE,
          providerReference: 'trf_unknown',
          grossPaise: 1000,
          feePaise: 0,
          netPaise: 1000,
          status: 'settled',
          utr: 'UTR_UNKNOWN',
        },
      ],
      transfers: [
        f.transfer,
        // Internal paid transfer missing from provider report.
        {
          ...f.transfer,
          transferId: 'stf_missing',
          rideId: 'rd_2',
          providerReference: 'trf_missing',
          riderTransferPaise: 1000,
          netPayoutPaise: 1000,
          payoutFeePaise: 0,
          grossChargePaise: 1300,
          commissionPaise: 300,
          platformFeeChargePaise: 0,
          duesOffsetPaise: 0,
          platformSharePaise: 300,
        },
      ],
      bankCredits: [
        // Bank credit for UTR_1 has wrong amount.
        { bankCreditId: 'sbc_1', creditDate: DATE, bankReference: 'UTR_1', amountPaise: 30000 },
        // Unmatched bank credit.
        { bankCreditId: 'sbc_2', creditDate: DATE, bankReference: 'UTR_STRAY', amountPaise: 777 },
      ],
      financialByRide: {
        rd_1: f.financial,
        // rd_2 financial missing.
      },
      // Ledger has only the settlement_payout for stf_1; payout_fee + stf_missing missing.
      ledgerEntries: [f.ledgerEntries[0]],
      now: NOW,
    });
    expect(report.matched).toBe(false);
    const types = new Set(report.exceptions.map((e) => e.type));
    for (const expected of [
      'PROVIDER_AMOUNT_VARIANCE',
      'UNKNOWN_PROVIDER_TRANSFER',
      'MISSING_PROVIDER_REPORT_ROW',
      'BANK_CREDIT_AMOUNT_MISMATCH',
      'UNMATCHED_BANK_CREDIT',
      'MISSING_RIDE_FINANCIAL',
    ]) {
      expect({ expected, present: types.has(expected) }).toEqual({ expected, present: true });
    }
    expect(report.exceptions.some((e) => e.type === 'LEDGER_PAYOUT_FEE_MISSING')).toBe(true);
    expect(report.exceptions.some((e) => e.date === DATE)).toBe(true);
    expect(report.exceptions.every((e) => Boolean(e.exceptionId && e.message))).toBe(true);
    // Sorted high severity first.
    const firstSeverity = report.exceptions[0].severity;
    const lastSeverity = report.exceptions[report.exceptions.length - 1].severity;
    expect(['high', 'medium', 'low']).toContain(firstSeverity);
    expect(['high', 'medium', 'low']).toContain(lastSeverity);
    expect(
      report.exceptions.findIndex((e) => e.severity === 'medium' || e.severity === 'low'),
    ).toBeGreaterThan(
      report.exceptions.filter((e) => e.severity === 'high').length - 1,
    );

    const varianceByCode = Object.fromEntries(
      report.variances.map((v) => [v.code, v.variancePaise]),
    );
    expect(varianceByCode.PROVIDER_GROSS_VS_TRANSFER_NET).toBe(33000 + 1000 - (33500 + 1000));
    expect(varianceByCode.PROVIDER_NET_VS_BANK_CREDITS).toBe(30000 + 777 - (33000 + 1000));
    expect(varianceByCode.LEDGER_PAYOUT_VS_TRANSFERS).toBe(33500 - (33500 + 1000));
    expect(varianceByCode.LEDGER_FEE_VS_TRANSFERS).toBe(0 - 500);
    expect(varianceByCode.FINANCIAL_GROSS_VS_TRANSFERS).toBe(40300 - (40300 + 1300));
    expect(report.unexplainedVariancePaise).toBe(
      report.variances.reduce((sum, v) => sum + Math.abs(v.variancePaise), 0),
    );
    expect(report.unexplainedVariancePaise).toBeGreaterThan(0);

    // CSV still has one row per obligation/bank credit and totals match the report.
    const csv = buildRideSettlementDailyCsv(report);
    expect(csv.rowCount).toBe(report.rows.length);
    expect(csv.rowCount).toBeGreaterThanOrEqual(4);
    expect(csv.totals).toEqual({
      providerGrossPaise: report.providerReport.grossPaise,
      providerFeePaise: report.providerReport.feePaise,
      providerNetPaise: report.providerReport.netPaise,
      riderTransferPaise: report.transfers.riderTransferPaise,
      netPayoutPaise: report.transfers.netPayoutPaise,
      payoutFeePaise: report.transfers.payoutFeePaise,
      ledgerSettlementPayoutPaise: report.ledger.settlementPayoutPaise,
      ledgerPayoutFeePaise: report.ledger.payoutFeePaise,
      bankCreditPaise: report.bankCredits.totalPaise,
    });
    expect(csv.csv).toContain('UNKNOWN_PROVIDER_TRANSFER');
    expect(csv.csv).toContain('MISSING_PROVIDER_REPORT_ROW');
    expect(csv.csv).toContain('UNMATCHED_BANK_CREDIT');

    const statusMismatch = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [{ ...f.providerEntry, status: 'failed', grossPaise: 33500, netPaise: 33500, feePaise: 0 }],
      transfers: [f.transfer],
      bankCredits: [],
      financialByRide: f.financialByRide,
      ledgerEntries: f.ledgerEntries,
      now: NOW,
    });
    expect(statusMismatch.exceptions.map((e) => e.type)).toContain(
      'PROVIDER_TRANSFER_STATUS_MISMATCH',
    );

    // Exception queue merge dedupes across days and sorts high severity first.
    const otherDay = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: '2026-12-22',
      providerEntries: [
        {
          providerEntryId: 'row_other',
          reportDate: '2026-12-22',
          providerReference: 'trf_other',
          grossPaise: 100,
          netPaise: 100,
          feePaise: 0,
          status: 'settled',
        },
      ],
      transfers: [],
      bankCredits: [],
      financialByRide: {},
      ledgerEntries: [],
      now: NOW,
    });
    const merged = mergeRideSettlementDailyExceptionQueue([report, report, otherDay]);
    expect(new Set(merged.map((e) => e.exceptionId)).size).toBe(merged.length);
    expect(merged.length).toBe(report.exceptions.length + otherDay.exceptions.length);
    expect(merged[0].severity).toBe('high');
    expect(merged.some((e) => e.date === '2026-12-22' && e.type === 'UNKNOWN_PROVIDER_TRANSFER')).toBe(true);
  });

  it('escapes CSV cells and includes unmatched bank credit totals in rows', () => {
    const report = buildRideSettlementDailyReport({
      companyId: 'comp_a',
      date: DATE,
      providerEntries: [],
      transfers: [],
      bankCredits: [
        {
          bankCreditId: 'sbc_stray',
          creditDate: DATE,
          bankReference: 'UTR,"stray"',
          amountPaise: 1234,
        },
      ],
      financialByRide: {},
      ledgerEntries: [],
      now: NOW,
    });
    expect(report.matched).toBe(false);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      rowType: 'bank_credit',
      bankCreditPaise: 1234,
      bankReference: 'UTR,"stray"',
      exceptionTypes: ['UNMATCHED_BANK_CREDIT'],
    });
    const csv = buildRideSettlementDailyCsv(report);
    expect(csv.csv).toContain('"UTR,""stray"""');
    expect(csv.totals.bankCreditPaise).toBe(1234);
    expect(csv.totals.providerGrossPaise).toBe(0);
  });
});
