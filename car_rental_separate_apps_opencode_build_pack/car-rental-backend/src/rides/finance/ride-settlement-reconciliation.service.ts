import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type {
  RideBankCreditImportDto,
  RideProviderSettlementReportImportDto,
  RideSettlementDailyExceptionQueryDto,
  RideSettlementDailyQueryDto,
} from '../contracts/admin-ride.dto';
import {
  createDoc,
  findManyLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { MobilityLedgerEntry } from './schemas/mobility-ledger-entry.schema';
import { RideFinancial } from './schemas/ride-financial.schema';
import { RideSettlementBankCredit } from './schemas/ride-settlement-bank-credit.schema';
import { RideSettlementProviderEntry } from './schemas/ride-settlement-provider-entry.schema';
import { RideSettlementTransfer } from './schemas/ride-settlement-transfer.schema';
import {
  RIDE_SETTLEMENT_RECONCILIATION_INVALID,
  buildRideSettlementDailyCsv,
  buildRideSettlementDailyReport,
  mergeRideSettlementDailyExceptionQueue,
  normalizeRideBankCreditImportInput,
  normalizeRideProviderSettlementReportImportInput,
  resolveRideSettlementDateRange,
  resolveRideSettlementDayBounds,
  resolveRideSettlementReportDate,
  type NormalizedBankCreditEntry,
  type NormalizedProviderReportEntry,
  type RideSettlementDailyCsvShape,
  type RideSettlementDailyReconciliationShape,
} from './ride-settlement-daily-reconciliation.rules';

/**
 * Local Rides daily settlement reconciliation service (Phase 5.5).
 *
 * - Imports normalized daily provider settlement report rows and bank credit
 *   statement lines idempotently (deterministic ids; conflicting replays fail
 *   closed without partial mutation; audited).
 * - Builds the daily variance report for one IST date by reconciling provider
 *   report rows vs internal settlement transfers + ride financials vs ledger
 *   settlement postings vs bank credits.
 * - Serves the derived exception queue for a day or a bounded date range and
 *   a line-level CSV export whose column sums equal the report totals.
 * - Read-only against transfers/financials/ledger; imports only write the two
 *   reconciliation source collections.
 */

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function actorIdOf(user: AuthUser): string {
  return (
    String(
      (user as any)?.sub ??
        (user as any)?.id ??
        (user as any)?._id ??
        (user as any)?.email ??
        'admin',
    ).trim() || 'admin'
  );
}

function providerEntryMatches(existing: any, entry: NormalizedProviderReportEntry): boolean {
  return (
    clean(existing.reportDate) === entry.reportDate &&
    clean(existing.provider) === entry.provider &&
    clean(existing.providerEntryId) === entry.providerEntryId &&
    clean(existing.providerReference) === entry.providerReference &&
    clean(existing.transferId) === clean(entry.transferId) &&
    clean(existing.rideId) === clean(entry.rideId) &&
    clean(existing.riderId) === clean(entry.riderId) &&
    Number(existing.grossPaise) === entry.grossPaise &&
    Number(existing.feePaise ?? 0) === entry.feePaise &&
    Number(existing.netPaise) === entry.netPaise &&
    clean(existing.currency || 'INR').toUpperCase() === entry.currency &&
    clean(existing.status) === entry.status &&
    clean(existing.utr) === clean(entry.utr)
  );
}

function bankCreditMatches(existing: any, entry: NormalizedBankCreditEntry): boolean {
  return (
    clean(existing.creditDate) === entry.creditDate &&
    clean(existing.bankReference) === entry.bankReference &&
    clean(existing.providerReference) === clean(entry.providerReference) &&
    Number(existing.amountPaise) === entry.amountPaise &&
    clean(existing.currency || 'INR').toUpperCase() === entry.currency
  );
}

@Injectable()
export class RideSettlementReconciliationService {
  constructor(
    @InjectModel(RideSettlementProviderEntry.name)
    private readonly providerEntries: Model<any>,
    @InjectModel(RideSettlementBankCredit.name)
    private readonly bankCredits: Model<any>,
    @InjectModel(RideSettlementTransfer.name)
    private readonly transfers: Model<any>,
    @InjectModel(RideFinancial.name)
    private readonly financials: Model<any>,
    @Optional() @InjectModel(MobilityLedgerEntry.name)
    private readonly ledgerEntries?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private adminCompanyId(user: AuthUser): string {
    const companyId = clean(user?.companyId);
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    return companyId;
  }

  /** Import normalized provider daily settlement report rows idempotently. */
  async importProviderReport(
    user: AuthUser,
    dto: RideProviderSettlementReportImportDto | Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const now = normalizeNow(options.now);
    const actorId = actorIdOf(user);
    const normalized = normalizeRideProviderSettlementReportImportInput({
      companyId,
      provider: (dto as any)?.provider,
      statementId: (dto as any)?.statementId,
      reportDate: (dto as any)?.reportDate,
      entries: (dto as any)?.entries,
      now,
    });

    // Detect duplicate/conflicting rows before inserting anything.
    const existingByEntry = new Map<string, any>();
    for (const entry of normalized.entries) {
      const existing =
        (await findOneLean(this.providerEntries, { reportEntryId: entry.reportEntryId })) ??
        (await findOneLean(this.providerEntries, {
          companyId,
          provider: entry.provider,
          providerEntryId: entry.providerEntryId,
        }));
      if (existing) {
        if (!providerEntryMatches(existing, entry)) {
          throw new ConflictException({
            code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
            reasonCode: 'PROVIDER_REPORT_ENTRY_CONFLICT',
            message: `Provider report row ${entry.providerEntryId} already exists with different content`,
            reportEntryId: entry.reportEntryId,
            providerEntryId: entry.providerEntryId,
            reportDate: normalized.reportDate,
          });
        }
        existingByEntry.set(entry.reportEntryId, existing);
      }
    }

    let importedCount = 0;
    let duplicateCount = 0;
    let totalGrossPaise = 0;
    let totalFeePaise = 0;
    let totalNetPaise = 0;
    for (const entry of normalized.entries) {
      totalGrossPaise += entry.grossPaise;
      totalFeePaise += entry.feePaise;
      totalNetPaise += entry.netPaise;
      if (existingByEntry.has(entry.reportEntryId)) {
        duplicateCount += 1;
        continue;
      }
      const doc: Record<string, any> = {
        ...entry,
        source: 'import',
        importedBy: actorId,
        version: 0,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await createDoc(this.providerEntries, doc);
        importedCount += 1;
      } catch (error: any) {
        if (error?.code === 11000 || error?.keyPattern) {
          const raced =
            (await findOneLean(this.providerEntries, { reportEntryId: entry.reportEntryId })) ??
            (await findOneLean(this.providerEntries, {
              companyId,
              provider: entry.provider,
              providerEntryId: entry.providerEntryId,
            }));
          if (raced && providerEntryMatches(raced, entry)) {
            duplicateCount += 1;
            continue;
          }
          throw new ConflictException({
            code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
            reasonCode: 'PROVIDER_REPORT_ENTRY_CONFLICT',
            message: `Provider report row ${entry.providerEntryId} conflicts with an existing row`,
            reportEntryId: entry.reportEntryId,
            providerEntryId: entry.providerEntryId,
          });
        }
        throw error;
      }
    }

    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.settlement.provider_report_imported',
      entity: 'rides.settlement_provider_report',
      entityId: `${normalized.provider}:${normalized.statementId ?? normalized.reportDate}`,
      after: {
        provider: normalized.provider,
        statementId: normalized.statementId ?? null,
        reportDate: normalized.reportDate,
        receivedCount: normalized.entries.length,
        importedCount,
        duplicateCount,
        totalGrossPaise,
        totalFeePaise,
        totalNetPaise,
      },
    });

    return {
      provider: normalized.provider,
      ...(normalized.statementId ? { statementId: normalized.statementId } : {}),
      reportDate: normalized.reportDate,
      receivedCount: normalized.entries.length,
      importedCount,
      duplicateCount,
      totalGrossPaise,
      totalFeePaise,
      totalNetPaise,
    };
  }

  /** Import bank credit statement rows idempotently. */
  async importBankCredits(
    user: AuthUser,
    dto: RideBankCreditImportDto | Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const now = normalizeNow(options.now);
    const actorId = actorIdOf(user);
    const normalized = normalizeRideBankCreditImportInput({
      companyId,
      statementId: (dto as any)?.statementId,
      creditDate: (dto as any)?.creditDate,
      entries: (dto as any)?.entries,
      now,
    });

    const existingByCredit = new Map<string, any>();
    for (const entry of normalized.entries) {
      const existing =
        (await findOneLean(this.bankCredits, { bankCreditId: entry.bankCreditId })) ??
        (await findOneLean(this.bankCredits, {
          companyId,
          bankReference: entry.bankReference,
        }));
      if (existing) {
        if (!bankCreditMatches(existing, entry)) {
          throw new ConflictException({
            code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
            reasonCode: 'BANK_CREDIT_CONFLICT',
            message: `Bank credit ${entry.bankReference} already exists with different content`,
            bankCreditId: entry.bankCreditId,
            bankReference: entry.bankReference,
            creditDate: normalized.creditDate,
          });
        }
        existingByCredit.set(entry.bankCreditId, existing);
      }
    }

    let importedCount = 0;
    let duplicateCount = 0;
    let totalAmountPaise = 0;
    for (const entry of normalized.entries) {
      totalAmountPaise += entry.amountPaise;
      if (existingByCredit.has(entry.bankCreditId)) {
        duplicateCount += 1;
        continue;
      }
      const doc: Record<string, any> = {
        ...entry,
        source: 'import',
        importedBy: actorId,
        version: 0,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await createDoc(this.bankCredits, doc);
        importedCount += 1;
      } catch (error: any) {
        if (error?.code === 11000 || error?.keyPattern) {
          const raced =
            (await findOneLean(this.bankCredits, { bankCreditId: entry.bankCreditId })) ??
            (await findOneLean(this.bankCredits, {
              companyId,
              bankReference: entry.bankReference,
            }));
          if (raced && bankCreditMatches(raced, entry)) {
            duplicateCount += 1;
            continue;
          }
          throw new ConflictException({
            code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
            reasonCode: 'BANK_CREDIT_CONFLICT',
            message: `Bank credit ${entry.bankReference} conflicts with an existing row`,
            bankCreditId: entry.bankCreditId,
            bankReference: entry.bankReference,
          });
        }
        throw error;
      }
    }

    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.settlement.bank_credits_imported',
      entity: 'rides.settlement_bank_credits',
      entityId: `${normalized.statementId ?? normalized.creditDate}`,
      after: {
        statementId: normalized.statementId ?? null,
        creditDate: normalized.creditDate,
        receivedCount: normalized.entries.length,
        importedCount,
        duplicateCount,
        totalAmountPaise,
      },
    });

    return {
      ...(normalized.statementId ? { statementId: normalized.statementId } : {}),
      creditDate: normalized.creditDate,
      receivedCount: normalized.entries.length,
      importedCount,
      duplicateCount,
      totalAmountPaise,
    };
  }

  /** Build the read-only daily reconciliation report for one tenant + IST date. */
  async buildDailyReport(
    companyIdInput: string,
    dateInput: string | undefined,
    options: { now?: Date } = {},
  ): Promise<RideSettlementDailyReconciliationShape> {
    const companyId = clean(companyIdInput);
    if (!companyId) throw new BadRequestException('companyId is required');
    const now = normalizeNow(options.now);
    const date = resolveRideSettlementReportDate(dateInput, now);
    const bounds = resolveRideSettlementDayBounds(date);

    const providerEntries = await findManyLean(
      this.providerEntries,
      { companyId, reportDate: date },
      undefined,
      { limit: 100_000 },
    );
    const providerRefs = [
      ...new Set(providerEntries.map((row: any) => clean(row.providerReference)).filter(Boolean)),
    ];
    const entryTransferIds = [
      ...new Set(providerEntries.map((row: any) => clean(row.transferId)).filter(Boolean)),
    ];
    const entryRideIds = [
      ...new Set(providerEntries.map((row: any) => clean(row.rideId)).filter(Boolean)),
    ];
    const transferOrs: Array<Record<string, any>> = [];
    if (providerRefs.length) transferOrs.push({ providerReference: { $in: providerRefs } });
    if (entryTransferIds.length) transferOrs.push({ transferId: { $in: entryTransferIds } });
    if (entryRideIds.length) transferOrs.push({ rideId: { $in: entryRideIds } });
    transferOrs.push({
      status: { $in: ['paid', 'reversed'] },
      paidAt: { $gte: bounds.start, $lt: bounds.end },
    });
    const transfers = await findManyLean(
      this.transfers,
      { companyId, $or: transferOrs },
      undefined,
      { limit: 100_000 },
    );

    const transferIds = [
      ...new Set(transfers.map((row: any) => clean(row.transferId)).filter(Boolean)),
    ];
    const rideIds = [...new Set(transfers.map((row: any) => clean(row.rideId)).filter(Boolean))];

    const financialRows = rideIds.length
      ? await findManyLean(
          this.financials,
          { companyId, rideId: { $in: rideIds } },
          undefined,
          { limit: 100_000 },
        )
      : [];
    const financialByRide = new Map<string, Record<string, any>>();
    for (const row of financialRows) {
      if (clean(row?.rideId)) financialByRide.set(clean(row.rideId), row);
    }

    const ledgerRows =
      this.ledgerEntries && transferIds.length
        ? await findManyLean(
            this.ledgerEntries,
            {
              companyId,
              type: { $in: ['settlement_payout', 'payout_fee'] },
              referenceId: { $in: transferIds },
            },
            undefined,
            { limit: 100_000 },
          )
        : [];
    const bankCredits = await findManyLean(
      this.bankCredits,
      { companyId, creditDate: date },
      undefined,
      { limit: 100_000 },
    );

    return buildRideSettlementDailyReport({
      companyId,
      date,
      providerEntries,
      transfers,
      bankCredits,
      financialByRide,
      ledgerEntries: ledgerRows,
      now,
    });
  }

  async getDailyReport(
    user: AuthUser,
    query: RideSettlementDailyQueryDto | Record<string, any> = {},
    options: { now?: Date } = {},
  ): Promise<RideSettlementDailyReconciliationShape> {
    const companyId = this.adminCompanyId(user);
    return this.buildDailyReport(companyId, (query as any)?.date, options);
  }

  async listDailyExceptions(
    user: AuthUser,
    query: RideSettlementDailyExceptionQueryDto | Record<string, any> = {},
    options: { now?: Date } = {},
  ): Promise<Record<string, any>[]> {
    const companyId = this.adminCompanyId(user);
    const now = normalizeNow(options.now);
    const range = resolveRideSettlementDateRange(query as any, now);
    const reports: RideSettlementDailyReconciliationShape[] = [];
    for (const date of range.dates) {
      reports.push(await this.buildDailyReport(companyId, date, { now }));
    }
    return mergeRideSettlementDailyExceptionQueue(reports) as unknown as Record<string, any>[];
  }

  async exportDailyCsv(
    user: AuthUser,
    query: RideSettlementDailyQueryDto | Record<string, any> = {},
    options: { now?: Date } = {},
  ): Promise<RideSettlementDailyCsvShape> {
    const companyId = this.adminCompanyId(user);
    const now = normalizeNow(options.now);
    const date = resolveRideSettlementReportDate((query as any)?.date, now);
    const report = await this.buildDailyReport(companyId, date, { now });
    const csv = buildRideSettlementDailyCsv(report);
    await this.writeAudit({
      companyId,
      actorId: actorIdOf(user),
      action: 'rides.settlement.daily_csv_exported',
      entity: 'rides.settlement_daily',
      entityId: date,
      after: {
        date,
        rowCount: csv.rowCount,
        matched: report.matched,
        exceptionCount: report.exceptionCount,
        unexplainedVariancePaise: report.unexplainedVariancePaise,
        totals: csv.totals,
      },
    });
    return csv;
  }
}
