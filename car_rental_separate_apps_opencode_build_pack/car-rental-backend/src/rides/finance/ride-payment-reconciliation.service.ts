import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { Ride } from '../rides/schemas/ride.schema';
import { findManyLean, findOneLean } from '../rides/ride-store.utils';
import { MobilityLedgerEntry } from './schemas/mobility-ledger-entry.schema';
import { RideFinancial } from './schemas/ride-financial.schema';
import { RidePaymentIntent } from './schemas/ride-payment-intent.schema';
import {
  buildRidePaymentReconciliationReport,
  buildRidePaymentReconciliationRow,
  RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION,
  type RidePaymentReconciliationReport,
  type RidePaymentReconciliationRow,
} from './ride-payment-reconciliation.rules';

/**
 * Local Rides provider payment vs ledger reconciliation job (Phase 4.6).
 *
 * Read-only: compares each ride's settled payment facts (provider captured
 * amount/reference, or confirmed cash collection), immutable ride financial
 * snapshot, payment intents and completion ledger postings. Reports drift and
 * writes an audit summary; never mutates payments, financials or ledger rows.
 */

export interface ReconcileRidePaymentsInput {
  companyId?: string | null;
  includeMatched?: boolean;
  now?: Date;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

@Injectable()
export class RidePaymentReconciliationService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<any>,
    @InjectModel(RideFinancial.name) private readonly financials: Model<any>,
    @InjectModel(MobilityLedgerEntry.name) private readonly entries: Model<any>,
    @Optional() @InjectModel(RidePaymentIntent.name) private readonly intents?: Model<any> | null,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  /** Reconcile one ride by tenant + ride id. */
  async reconcileRide(companyIdInput: string, rideIdInput: string): Promise<RidePaymentReconciliationRow> {
    const companyId = clean(companyIdInput);
    const rideId = clean(rideIdInput);
    if (!companyId) throw new BadRequestException('companyId is required');
    if (!rideId) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const [financial, ledgerEntries, intents] = await Promise.all([
      findOneLean(this.financials, { companyId, rideId }),
      findManyLean(this.entries, { companyId, rideId }, undefined, { limit: 5000 }),
      this.intents
        ? findManyLean(this.intents, { companyId, rideId }, undefined, { limit: 50 })
        : Promise.resolve([]),
    ]);
    return buildRidePaymentReconciliationRow({
      ride,
      financial,
      intents,
      ledgerEntries,
    });
  }

  /** Reconcile all rides (optionally tenant-scoped); returns drift report + audit. */
  async reconcileAll(input: ReconcileRidePaymentsInput = {}): Promise<RidePaymentReconciliationReport> {
    const now =
      input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const companyId = clean(input?.companyId) || undefined;
    const filter: Record<string, any> = companyId ? { companyId } : {};
    const [rideRows, financialRows, entryRows, intentRows] = await Promise.all([
      findManyLean(this.rides, filter, undefined, { limit: 100_000 }),
      findManyLean(this.financials, filter, undefined, { limit: 100_000 }),
      findManyLean(this.entries, filter, undefined, { limit: 500_000 }),
      this.intents
        ? findManyLean(this.intents, filter, undefined, { limit: 100_000 })
        : Promise.resolve([]),
    ]);

    const keyOf = (company: unknown, ride: unknown) => `${clean(company)}\u0000${clean(ride)}`;
    const financialByKey = new Map<string, any>();
    for (const row of financialRows) {
      if (!row?.companyId || !row?.rideId) continue;
      financialByKey.set(keyOf(row.companyId, row.rideId), row);
    }
    const entriesByKey = new Map<string, any[]>();
    for (const row of entryRows) {
      if (!row?.companyId || !row?.rideId) continue;
      const key = keyOf(row.companyId, row.rideId);
      const list = entriesByKey.get(key) ?? [];
      list.push(row);
      entriesByKey.set(key, list);
    }
    const intentsByKey = new Map<string, any[]>();
    for (const row of intentRows) {
      if (!row?.companyId || !row?.rideId) continue;
      const key = keyOf(row.companyId, row.rideId);
      const list = intentsByKey.get(key) ?? [];
      list.push(row);
      intentsByKey.set(key, list);
    }

    const rows: RidePaymentReconciliationRow[] = [];
    for (const ride of rideRows) {
      if (!ride?.companyId || !ride?.rideId) continue;
      const key = keyOf(ride.companyId, ride.rideId);
      const financial = financialByKey.get(key) ?? null;
      const ledgerEntries = entriesByKey.get(key) ?? [];
      const intents = intentsByKey.get(key) ?? [];
      const paymentStatus = clean(
        financial?.paymentStatus ?? ride?.paymentStatus ?? ride?.payment?.status ?? 'pending',
      ).toLowerCase();
      const hasSettlementContext =
        Boolean(financial) ||
        paymentStatus !== 'pending' ||
        Boolean(ride?.payment?.mode) ||
        ledgerEntries.length > 0;
      if (!hasSettlementContext) continue;
      rows.push(
        buildRidePaymentReconciliationRow({
          ride,
          financial,
          intents,
          ledgerEntries,
        }),
      );
    }

    const report = buildRidePaymentReconciliationReport(rows, {
      now,
      ...(companyId ? { companyId } : {}),
      includeMatched: input?.includeMatched === true,
    });
    await this.writeAudit({
      ...(companyId ? { companyId } : {}),
      actorId: 'payment_reconciliation_job',
      action: RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION,
      entity: 'rides.payment',
      entityId: `reconcile_payments_${now.getTime()}`,
      after: {
        checkedRides: report.checkedRides,
        matchedCount: report.matchedCount,
        driftCount: report.driftCount,
        totalDriftProviderVsLockedPaise: report.totalDriftProviderVsLockedPaise,
        totalDriftProviderVsFinancialPaise: report.totalDriftProviderVsFinancialPaise,
        totalDriftLedgerVsExpectedPaise: report.totalDriftLedgerVsExpectedPaise,
      },
    });
    return report;
  }

  /** Alias used by CLI/job runners. */
  runReconciliation(input: ReconcileRidePaymentsInput = {}): Promise<RidePaymentReconciliationReport> {
    return this.reconcileAll(input);
  }
}
