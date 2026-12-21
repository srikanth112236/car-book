import { ConflictException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RideSettlementReconciliationService } from './ride-settlement-reconciliation.service';
import { RIDE_SETTLEMENT_RECONCILIATION_INVALID } from './ride-settlement-daily-reconciliation.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const DATE = '2026-12-21';
const NEXT_DATE = '2026-12-22';
const ADMIN = { companyId: 'comp_a', sub: 'admin_1' } as any;
const OTHER_ADMIN = { companyId: 'comp_b', sub: 'admin_2' } as any;

function setup() {
  const providerEntries = createInMemoryModel({
    name: 'settlement_provider_report_entries',
    unique: [
      { name: 'ux_settlement_provider_report_entries_entry', fields: ['reportEntryId'] },
      {
        name: 'ux_settlement_provider_report_entries_provider_row',
        fields: ['companyId', 'provider', 'providerEntryId'],
      },
    ],
  });
  const bankCredits = createInMemoryModel({
    name: 'settlement_bank_credits',
    unique: [
      { name: 'ux_settlement_bank_credits_credit_id', fields: ['bankCreditId'] },
      {
        name: 'ux_settlement_bank_credits_company_reference',
        fields: ['companyId', 'bankReference'],
      },
    ],
  });
  const transfers = createInMemoryModel({
    name: 'settlement_transfers',
    unique: [
      { name: 'ux_settlement_transfers_transfer_id', fields: ['transferId'] },
      { name: 'ux_settlement_transfers_idempotency', fields: ['idempotencyKey'] },
    ],
  });
  const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
  const ledgerEntries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { fields: ['entryId'] },
      { fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideSettlementReconciliationService(
    providerEntries.model,
    bankCredits.model,
    transfers.model,
    financials.model,
    ledgerEntries.model,
    audit as any,
  );
  return { providerEntries, bankCredits, transfers, financials, ledgerEntries, audit, service };
}

function seedSettledTransfer(
  h: ReturnType<typeof setup>,
  overrides: {
    transferId: string;
    rideId: string;
    riderId?: string;
    providerReference: string;
    riderTransferPaise: number;
    duesOffsetPaise?: number;
    commissionPaise: number;
    platformFeeChargePaise?: number;
    grossChargePaise: number;
    netPayoutPaise: number;
    payoutFeePaise?: number;
    ledgerPayout?: number | null;
    ledgerFee?: number | null;
    companyId?: string;
    paidAt?: Date;
  },
) {
  const companyId = overrides.companyId ?? 'comp_a';
  const riderId = overrides.riderId ?? 'rider_1';
  const duesOffsetPaise = overrides.duesOffsetPaise ?? 0;
  const platformFeeChargePaise = overrides.platformFeeChargePaise ?? 0;
  const payoutFeePaise = overrides.payoutFeePaise ?? 0;
  const paidAt = overrides.paidAt ?? NOW;
  h.transfers.rows.push({
    transferId: overrides.transferId,
    idempotencyKey: `rsplit_${overrides.transferId}`,
    companyId,
    rideId: overrides.rideId,
    riderId,
    paymentMode: 'online',
    status: 'paid',
    fareSubtotalPaise:
      overrides.grossChargePaise -
      platformFeeChargePaise -
      duesOffsetPaise * 0,
    commissionPaise: overrides.commissionPaise,
    platformFeeChargePaise,
    taxPaise: 0,
    passThroughPaise: 0,
    grossChargePaise: overrides.grossChargePaise,
    duesOffsetPaise,
    platformSharePaise: overrides.commissionPaise + platformFeeChargePaise + duesOffsetPaise,
    riderTransferPaise: overrides.riderTransferPaise,
    netPayoutPaise: overrides.netPayoutPaise,
    payoutFeePaise,
    payoutSpeed: payoutFeePaise > 0 ? 'instant' : 'standard',
    providerReference: overrides.providerReference,
    createdAt: paidAt,
    updatedAt: paidAt,
    paidAt,
  });
  h.financials.rows.push({
    rideId: overrides.rideId,
    companyId,
    riderId,
    paymentMode: 'online',
    paymentStatus: 'paid',
    completedAt: paidAt,
    fareSubtotalPaise: overrides.riderTransferPaise + overrides.commissionPaise + duesOffsetPaise,
    commissionBasePaise: overrides.riderTransferPaise + overrides.commissionPaise + duesOffsetPaise,
    commissionPaise: overrides.commissionPaise,
    riderFareNetPaise: overrides.riderTransferPaise + duesOffsetPaise,
    platformFeePaise: platformFeeChargePaise,
    platformFeeChargePaise,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: overrides.grossChargePaise,
  });
  const ledgerPayout =
    overrides.ledgerPayout === undefined ? overrides.netPayoutPaise : overrides.ledgerPayout;
  const ledgerFee = overrides.ledgerFee === undefined ? payoutFeePaise : overrides.ledgerFee;
  if (ledgerPayout !== null && ledgerPayout > 0) {
    h.ledgerEntries.rows.push({
      entryId: `mle_${overrides.transferId}_payout`,
      companyId,
      rideId: overrides.rideId,
      riderId,
      type: 'settlement_payout',
      amountPaise: -ledgerPayout,
      referenceType: 'settlement',
      referenceId: overrides.transferId,
    });
  }
  if (ledgerFee !== null && ledgerFee > 0) {
    h.ledgerEntries.rows.push({
      entryId: `mle_${overrides.transferId}_fee`,
      companyId,
      rideId: overrides.rideId,
      riderId,
      type: 'payout_fee',
      amountPaise: -ledgerFee,
      referenceType: 'settlement',
      referenceId: overrides.transferId,
    });
  }
}

describe('RideSettlementReconciliationService (Phase 5.5)', () => {
  it('imports provider report + bank credits idempotently, reconciles a matched day with zero variance and exports CSV totals', async () => {
    const h = setup();
    seedSettledTransfer(h, {
      transferId: 'stf_1',
      rideId: 'rd_1',
      providerReference: 'trf_1',
      riderTransferPaise: 34000,
      commissionPaise: 6000,
      platformFeeChargePaise: 300,
      grossChargePaise: 40300,
      netPayoutPaise: 33500,
      payoutFeePaise: 500,
    });

    const providerDto = {
      provider: 'razorpay_route',
      statementId: 'stmt_1',
      reportDate: DATE,
      entries: [
        {
          providerEntryId: 'row_1',
          providerReference: 'trf_1',
          transferId: 'stf_1',
          rideId: 'rd_1',
          riderId: 'rider_1',
          grossPaise: 33500,
          feePaise: 0,
          status: 'processed',
          utr: 'UTR_1',
        },
      ],
    };
    const firstImport = await h.service.importProviderReport(ADMIN, providerDto, { now: NOW });
    expect(firstImport).toEqual({
      provider: 'razorpay_route',
      statementId: 'stmt_1',
      reportDate: DATE,
      receivedCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      totalGrossPaise: 33500,
      totalFeePaise: 0,
      totalNetPaise: 33500,
    });
    expect(h.providerEntries.rows).toHaveLength(1);
    expect(h.providerEntries.rows[0]).toMatchObject({
      reportEntryId: expect.stringMatching(/^sre_[a-f0-9]{24}$/),
      companyId: 'comp_a',
      provider: 'razorpay_route',
      statementId: 'stmt_1',
      reportDate: DATE,
      providerEntryId: 'row_1',
      providerReference: 'trf_1',
      transferId: 'stf_1',
      status: 'settled',
      source: 'import',
      importedBy: 'admin_1',
    });
    const duplicateImport = await h.service.importProviderReport(ADMIN, providerDto, { now: NOW });
    expect(duplicateImport).toMatchObject({
      receivedCount: 1,
      importedCount: 0,
      duplicateCount: 1,
      totalNetPaise: 33500,
    });
    expect(h.providerEntries.rows).toHaveLength(1);

    // Conflicting replay is rejected fail-closed without changing the row.
    let conflict: any = null;
    try {
      await h.service.importProviderReport(
        ADMIN,
        {
          ...providerDto,
          entries: [{ ...providerDto.entries[0], grossPaise: 34000, netPaise: 34000 }],
        },
        { now: NOW },
      );
    } catch (error) {
      conflict = error;
    }
    expect(conflict).toBeInstanceOf(ConflictException);
    expect(conflict?.getResponse?.()).toMatchObject({
      code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
      reasonCode: 'PROVIDER_REPORT_ENTRY_CONFLICT',
    });
    expect(h.providerEntries.rows[0].grossPaise).toBe(33500);

    const bankDto = {
      statementId: 'bank_stmt_1',
      creditDate: DATE,
      entries: [
        { bankReference: 'UTR_1', amountPaise: 33500, providerReference: 'trf_1', narration: 'settlement credit' },
      ],
    };
    const bankImport = await h.service.importBankCredits(ADMIN, bankDto, { now: NOW });
    expect(bankImport).toEqual({
      statementId: 'bank_stmt_1',
      creditDate: DATE,
      receivedCount: 1,
      importedCount: 1,
      duplicateCount: 0,
      totalAmountPaise: 33500,
    });
    expect(h.bankCredits.rows[0]).toMatchObject({
      bankCreditId: expect.stringMatching(/^sbc_[a-f0-9]{24}$/),
      companyId: 'comp_a',
      bankReference: 'UTR_1',
      creditDate: DATE,
      amountPaise: 33500,
      importedBy: 'admin_1',
    });
    const bankDup = await h.service.importBankCredits(ADMIN, bankDto, { now: NOW });
    expect(bankDup).toMatchObject({ importedCount: 0, duplicateCount: 1, totalAmountPaise: 33500 });

    const auditActions = h.audit.write.mock.calls.map((call: any[]) => call[0]?.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        'rides.settlement.provider_report_imported',
        'rides.settlement.bank_credits_imported',
      ]),
    );

    const report = await h.service.getDailyReport(ADMIN, { date: DATE }, { now: NOW });
    expect(report).toMatchObject({
      date: DATE,
      currency: 'INR',
      matched: true,
      exceptionCount: 0,
      unexplainedVariancePaise: 0,
      providerReport: { rowCount: 1, grossPaise: 33500, netPaise: 33500 },
      transfers: { count: 1, riderTransferPaise: 34000, netPayoutPaise: 33500, payoutFeePaise: 500 },
      ledger: { settlementPayoutPaise: 33500, payoutFeePaise: 500, totalPayoutDebitsPaise: 34000 },
      bankCredits: { count: 1, totalPaise: 33500 },
      rideFinancials: { rideCount: 1, grossChargePaise: 40300, riderSharePaise: 34000 },
    });
    expect(report.exceptions).toEqual([]);
    expect(report.variances.every((v: any) => v.variancePaise === 0)).toBe(true);

    const defaultDateReport = await h.service.getDailyReport(ADMIN, {}, { now: NOW });
    expect(defaultDateReport.date).toBe(DATE);
    expect(defaultDateReport.matched).toBe(true);
    expect(await h.service.listDailyExceptions(ADMIN, { date: DATE }, { now: NOW })).toEqual([]);

    const csv = await h.service.exportDailyCsv(ADMIN, { date: DATE }, { now: NOW });
    expect(csv).toMatchObject({
      filename: `rides-settlement-reconciliation-${DATE}.csv`,
      contentType: 'text/csv; charset=utf-8',
      date: DATE,
      rowCount: report.rows.length,
    });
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
    expect(csv.csv.split('\r\n').length).toBeGreaterThanOrEqual(2);
    expect(csv.csv).toContain('stf_1');
    expect(csv.csv).toContain('UTR_1');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.settlement.daily_csv_exported',
        companyId: 'comp_a',
        entityId: DATE,
        after: expect.objectContaining({ date: DATE, rowCount: report.rows.length, matched: true }),
      }),
    );

    // Tenant isolation: another company sees an empty matched day and no leaked rows.
    const other = await h.service.getDailyReport(OTHER_ADMIN, { date: DATE }, { now: NOW });
    expect(other).toMatchObject({
      matched: true,
      exceptionCount: 0,
      providerReport: { rowCount: 0 },
      transfers: { count: 0 },
      bankCredits: { count: 0 },
    });
    expect(JSON.stringify(other)).not.toContain('stf_1');
    expect(JSON.stringify(other)).not.toContain('UTR_1');
  });

  it('does not partially insert conflicting imports and rejects cross-tenant/duplicate import conflicts', async () => {
    const h = setup();
    const first = await h.service.importProviderReport(
      ADMIN,
      {
        reportDate: DATE,
        entries: [
          { providerEntryId: 'row_a', providerReference: 'trf_a', grossPaise: 1000, netPaise: 1000 },
        ],
      },
      { now: NOW },
    );
    expect(first.importedCount).toBe(1);
    let providerConflict: any = null;
    try {
      await h.service.importProviderReport(
        ADMIN,
        {
          reportDate: DATE,
          entries: [
            { providerEntryId: 'row_new', providerReference: 'trf_new', grossPaise: 500, netPaise: 500 },
            { providerEntryId: 'row_a', providerReference: 'trf_a', grossPaise: 2000, netPaise: 2000 },
          ],
        },
        { now: NOW },
      );
    } catch (error) {
      providerConflict = error;
    }
    expect(providerConflict).toBeInstanceOf(ConflictException);
    expect(h.providerEntries.rows.map((row: any) => row.providerEntryId)).toEqual(['row_a']);

    const bankFirst = await h.service.importBankCredits(
      ADMIN,
      { creditDate: DATE, entries: [{ bankReference: 'UTR_A', amountPaise: 1000 }] },
      { now: NOW },
    );
    expect(bankFirst.importedCount).toBe(1);
    let bankConflict: any = null;
    try {
      await h.service.importBankCredits(
        ADMIN,
        {
          creditDate: DATE,
          entries: [
            { bankReference: 'UTR_NEW', amountPaise: 500 },
            { bankReference: 'UTR_A', amountPaise: 2000 },
          ],
        },
        { now: NOW },
      );
    } catch (error) {
      bankConflict = error;
    }
    expect(bankConflict).toBeInstanceOf(ConflictException);
    expect(bankConflict?.getResponse?.()).toMatchObject({
      code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
      reasonCode: 'BANK_CREDIT_CONFLICT',
    });
    expect(h.bankCredits.rows.map((row: any) => row.bankReference)).toEqual(['UTR_A']);

    // Same provider row id can exist independently for another tenant.
    const otherTenant = await h.service.importProviderReport(
      OTHER_ADMIN,
      {
        reportDate: DATE,
        entries: [{ providerEntryId: 'row_a', providerReference: 'trf_a', grossPaise: 500, netPaise: 500 }],
      },
      { now: NOW },
    );
    expect(otherTenant.importedCount).toBe(1);
    expect(h.providerEntries.rows).toHaveLength(2);
  });

  it('builds variance report + exception queue for missing provider rows, mismatched amounts, missing ledger and unmatched bank credits', async () => {
    const h = setup();
    seedSettledTransfer(h, {
      transferId: 'stf_paid',
      rideId: 'rd_paid',
      riderId: 'rider_1',
      providerReference: 'trf_paid',
      riderTransferPaise: 10000,
      commissionPaise: 1000,
      grossChargePaise: 11000,
      netPayoutPaise: 10000,
    });
    seedSettledTransfer(h, {
      transferId: 'stf_missing',
      rideId: 'rd_missing',
      riderId: 'rider_2',
      providerReference: 'trf_missing',
      riderTransferPaise: 5000,
      commissionPaise: 500,
      grossChargePaise: 5500,
      netPayoutPaise: 5000,
    });
    await h.service.importProviderReport(
      ADMIN,
      {
        reportDate: DATE,
        entries: [
          {
            providerEntryId: 'row_paid',
            providerReference: 'trf_paid',
            transferId: 'stf_paid',
            rideId: 'rd_paid',
            riderId: 'rider_1',
            grossPaise: 9500,
            netPaise: 9500,
            status: 'settled',
            utr: 'UTR_PAID',
          },
          {
            providerEntryId: 'row_unknown',
            providerReference: 'trf_unknown',
            grossPaise: 777,
            netPaise: 777,
            status: 'settled',
            utr: 'UTR_UNKNOWN',
          },
        ],
      },
      { now: NOW },
    );
    await h.service.importBankCredits(
      ADMIN,
      {
        creditDate: DATE,
        entries: [
          { bankReference: 'UTR_PAID', amountPaise: 9000, providerReference: 'trf_paid' },
          { bankReference: 'UTR_STRAY', amountPaise: 123, providerReference: 'trf_stray' },
        ],
      },
      { now: NOW },
    );

    const report = await h.service.getDailyReport(ADMIN, { date: DATE }, { now: NOW });
    expect(report.matched).toBe(false);
    const types = new Set(report.exceptions.map((e: any) => e.type));
    for (const expected of [
      'PROVIDER_AMOUNT_VARIANCE',
      'UNKNOWN_PROVIDER_TRANSFER',
      'MISSING_PROVIDER_REPORT_ROW',
      'BANK_CREDIT_AMOUNT_MISMATCH',
      'UNMATCHED_BANK_CREDIT',
      'BANK_CREDIT_MISSING',
    ]) {
      expect({ expected, present: types.has(expected) }).toEqual({ expected, present: true });
    }
    expect(report.exceptionCount).toBe(report.exceptions.length);
    expect(report.unexplainedVariancePaise).toBeGreaterThan(0);
    expect(report.rows.length).toBeGreaterThanOrEqual(4);
    const csv = await h.service.exportDailyCsv(ADMIN, { date: DATE }, { now: NOW });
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

    // Exception queue for the date matches the report exceptions (sorted high severity first).
    const queue = await h.service.listDailyExceptions(ADMIN, { date: DATE }, { now: NOW });
    expect(queue).toHaveLength(report.exceptions.length);
    expect(queue[0].severity).toBe('high');

    // Multi-day exception queue (next day has an unmatched provider row).
    await h.service.importProviderReport(
      ADMIN,
      {
        reportDate: NEXT_DATE,
        entries: [
          { providerEntryId: 'row_day2', providerReference: 'trf_day2', grossPaise: 100, netPaise: 100 },
        ],
      },
      { now: NOW },
    );
    const rangeQueue = await h.service.listDailyExceptions(
      ADMIN,
      { from: DATE, to: NEXT_DATE },
      { now: new Date('2026-12-22T07:00:00.000Z') },
    );
    expect(rangeQueue.some((e: any) => e.date === NEXT_DATE && e.type === 'UNKNOWN_PROVIDER_TRANSFER')).toBe(
      true,
    );
    expect(rangeQueue.some((e: any) => e.date === DATE)).toBe(true);
    expect(new Set(rangeQueue.map((e: any) => e.exceptionId)).size).toBe(rangeQueue.length);

    let rangeError: any = null;
    try {
      await h.service.listDailyExceptions(
        ADMIN,
        { from: '2026-11-01', to: '2026-12-21' },
        { now: NOW },
      );
    } catch (error) {
      rangeError = error;
    }
    expect(rangeError?.getStatus?.()).toBe(400);
    expect(rangeError?.getResponse?.()).toMatchObject({
      code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
      reasonCode: 'DATE_RANGE_TOO_LARGE',
    });
  });
});
