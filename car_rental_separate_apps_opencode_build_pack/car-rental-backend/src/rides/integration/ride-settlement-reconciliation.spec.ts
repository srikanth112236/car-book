import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { RideSettlementReconciliationService } from '../finance/ride-settlement-reconciliation.service';

/**
 * Local Rides Phase 5.5 settlement reconciliation integration:
 * real settlement transfer service + real append-only ledger + real daily
 * reconciliation service with in-memory models and a simulated provider that
 * reports the paid transfer. Verifies zero unexplained variance and CSV totals
 * matching the variance report.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const DATE = '2026-12-21';
const ADMIN = { companyId: 'comp_a', sub: 'admin_1' } as any;
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_INSTANT_PAYOUT_ENABLED: 'true',
  RIDES_SETTLEMENT_MODE: 'route_split_instant',
};

function financial(rideId = 'rd_int'): Record<string, any> {
  return {
    companyId: 'comp_a',
    rideId,
    riderId: 'rider_1',
    currency: 'INR',
    paymentMode: 'online',
    paymentStatus: 'paid',
    paymentReference: `pay_${rideId}`,
    fareSubtotalPaise: 40000,
    commissionBasePaise: 40000,
    commissionPaise: 6000,
    riderFareNetPaise: 34000,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    platformFeeWaived: false,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 40300,
  };
}

function providerResult(overrides: Record<string, any> = {}) {
  return {
    provider: 'fake-live',
    providerReference: 'ptr_int_1',
    status: 'on_hold',
    live: true,
    devMode: false,
    disclosure: 'live transfer disclosure',
    ...overrides,
  };
}

describe('rides settlement daily reconciliation sandbox integration (Phase 5.5)', () => {
  it('reconciles a real settled instant transfer across provider report, financials, ledger and bank credits with zero variance and matching CSV totals', async () => {
    const transfers = createInMemoryModel({
      name: 'settlement_transfers',
      unique: [
        { name: 'ux_settlement_transfers_transfer_id', fields: ['transferId'] },
        { name: 'ux_settlement_transfers_idempotency', fields: ['idempotencyKey'] },
      ],
    });
    const financials = createInMemoryModel({ name: 'ride_financials', unique: [{ fields: ['rideId'] }] });
    const entries = createInMemoryModel({
      name: 'mobility_ledger_entries',
      unique: [
        { fields: ['entryId'] },
        { fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
      ],
    });
    const states = createInMemoryModel({
      name: 'rider_compliance_states',
      unique: [{ fields: ['companyId', 'riderId'] }],
    });
    const riders = createInMemoryModel({ name: 'riders' });
    const providerEntries = createInMemoryModel({
      name: 'settlement_provider_report_entries',
      unique: [
        { fields: ['reportEntryId'] },
        { fields: ['companyId', 'provider', 'providerEntryId'] },
      ],
    });
    const bankCredits = createInMemoryModel({
      name: 'settlement_bank_credits',
      unique: [
        { fields: ['bankCreditId'] },
        { fields: ['companyId', 'bankReference'] },
      ],
    });
    const audit = { write: jest.fn(async (_entry?: any) => undefined) };
    const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
    const rows = financial('rd_int');
    financials.rows.push({ ...rows });

    const provider = {
      createTransfer: jest.fn(async () => providerResult({ status: 'on_hold' })),
      queryTransferStatus: jest.fn(async () => providerResult({ status: 'paid' })),
      releaseTransfer: jest.fn(async () => providerResult({ status: 'paid' })),
      reverseTransfer: jest.fn(async () => providerResult({ status: 'reversed' })),
      cancelTransfer: jest.fn(async () => providerResult({ status: 'cancelled' })),
    };
    const linkedAccounts = {
      assertPayoutReady: jest.fn(async () => ({
        ready: true,
        provider: 'fake-live',
        providerAccountId: 'acc_int_1',
        blockers: [],
      })),
    };
    const settlementService = new RideSettlementTransferService(
      transfers.model,
      provider as any,
      linkedAccounts as any,
      ledger,
      financials.model,
      undefined,
      entries.model,
      audit as any,
    );
    const reconciliationService = new RideSettlementReconciliationService(
      providerEntries.model,
      bankCredits.model,
      transfers.model,
      financials.model,
      entries.model,
      audit as any,
    );

    // Completion ledger postings + a paid instant transfer (fee Rs 5 -> net Rs 335).
    await ledger.postRideCompletionEntries(rows, { now: NOW, actorId: 'tester' });
    const settled = await settlementService.settleCompletion({
      companyId: 'comp_a',
      rideId: 'rd_int',
      riderId: 'rider_1',
      financial: rows,
      duesPaise: 0,
      paymentMode: 'online',
      paymentId: 'pay_rd_int',
      payoutSpeed: 'instant',
      ride: { status: 'completed', completedAt: NOW, paymentStatus: 'paid', assignment: { riderId: 'rider_1' } },
      completionVerified: true,
      actorId: 'tester',
      now: NOW,
      env: ENV,
    });
    expect(settled).toMatchObject({ status: 'created', released: true });
    const transfer = settled.transfer;
    expect(transfer).toMatchObject({
      status: 'paid',
      payoutSpeed: 'instant',
      riderTransferPaise: 34000,
      payoutFeePaise: 0,
      netPayoutPaise: 34000,
      freeInstantApplied: true,
    });
    expect(provider.createTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 34000, payoutSpeed: 'instant' }),
    );

    // Import the provider daily report row + matching bank credit.
    await reconciliationService.importProviderReport(
      ADMIN,
      {
        provider: 'razorpay_route',
        statementId: 'stmt_int_1',
        reportDate: DATE,
        entries: [
          {
            providerEntryId: 'row_int_1',
            providerReference: transfer.providerReference,
            transferId: transfer.transferId,
            rideId: 'rd_int',
            riderId: 'rider_1',
            grossPaise: 34000,
            feePaise: 0,
            status: 'settled',
            utr: 'UTR_INT_1',
          },
        ],
      },
      { now: NOW },
    );
    await reconciliationService.importBankCredits(
      ADMIN,
      {
        statementId: 'bank_stmt_int_1',
        creditDate: DATE,
        entries: [
          {
            bankReference: 'UTR_INT_1',
            amountPaise: 34000,
            providerReference: transfer.providerReference,
          },
        ],
      },
      { now: NOW },
    );

    const report = await reconciliationService.getDailyReport(ADMIN, { date: DATE }, { now: NOW });
    expect(report).toMatchObject({
      date: DATE,
      matched: true,
      exceptionCount: 0,
      unexplainedVariancePaise: 0,
      providerReport: { rowCount: 1, grossPaise: 34000, netPaise: 34000 },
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
        netPayoutPaise: 34000,
        payoutFeePaise: 0,
      },
      ledger: {
        entryCount: 1,
        settlementPayoutPaise: 34000,
        payoutFeePaise: 0,
        totalPayoutDebitsPaise: 34000,
      },
      bankCredits: { count: 1, totalPaise: 34000 },
    });
    expect(report.exceptions).toEqual([]);
    expect(report.variances.every((item: any) => item.variancePaise === 0)).toBe(true);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      rowType: 'transfer',
      transferId: transfer.transferId,
      providerReference: 'ptr_int_1',
      netPayoutPaise: 34000,
      payoutFeePaise: 0,
      ledgerSettlementPayoutPaise: 34000,
      ledgerPayoutFeePaise: 0,
      bankCreditPaise: 34000,
      exceptionTypes: [],
    });

    const csv = await reconciliationService.exportDailyCsv(ADMIN, { date: DATE }, { now: NOW });
    expect(csv.rowCount).toBe(report.rows.length);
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
    expect(csv.csv).toContain('ptr_int_1');
    expect(csv.csv).toContain(transfer.transferId);
    expect(csv.csv).toContain('UTR_INT_1');
    expect(await reconciliationService.listDailyExceptions(ADMIN, { date: DATE }, { now: NOW })).toEqual([]);
  });
});
