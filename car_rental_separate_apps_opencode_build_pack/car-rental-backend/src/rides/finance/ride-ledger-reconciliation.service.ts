import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { findManyLean } from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { MobilityLedgerEntry } from './schemas/mobility-ledger-entry.schema';

/**
 * Local Rides ledger vs materialized balance reconciliation job (Phase 3.6).
 *
 * Compares the append-only `mobility_ledger_entries` sum per rider against the
 * materialized balances on `rider_compliance_states` (`payablePaise`,
 * `duesPaise`, `signedBalancePaise`). Read-only: reports drift, never mutates
 * materialized balances or ledger entries.
 */

export const RIDE_LEDGER_RECONCILIATION_AUDIT_ACTION = 'rides.ledger.reconciliation_completed';

export interface ReconcileAllInput {
  companyId?: string | null;
  now?: Date;
  includeMatched?: boolean;
}

export interface RiderLedgerReconciliationRow {
  companyId: string;
  riderId: string;
  materialized: { payablePaise: number; duesPaise: number; signedBalancePaise: number };
  ledger: {
    entryCount: number;
    totalCreditsPaise: number;
    totalDebitsPaise: number;
    netSignedPaise: number;
    payablePaise: number;
    duesPaise: number;
  };
  driftPayablePaise: number;
  driftDuesPaise: number;
  driftSignedBalancePaise: number;
  matches: boolean;
}

export interface ReconcileAllResult {
  generatedAt: string;
  companyId?: string;
  checkedRiders: number;
  matchedCount: number;
  driftCount: number;
  totalDriftPayablePaise: number;
  totalDriftDuesPaise: number;
  totalDriftSignedBalancePaise: number;
  matches: boolean;
  driftRiders: RiderLedgerReconciliationRow[];
  riders?: RiderLedgerReconciliationRow[];
}

function keyOf(companyId: string, riderId: string): string {
  return `${companyId}\u0000${riderId}`;
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : 0;
}

function signedInt(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

@Injectable()
export class RideLedgerReconciliationService {
  constructor(
    @InjectModel(MobilityLedgerEntry.name) private readonly entries: Model<any>,
    @InjectModel(RiderComplianceState.name) private readonly states: Model<any>,
    private readonly ledger: MobilityLedgerService,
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

  /** Compare one rider's materialized balances against the ledger sum. */
  async reconcileRider(
    companyIdInput: string,
    riderIdInput: string,
  ): Promise<RiderLedgerReconciliationRow> {
    const companyId = String(companyIdInput ?? '').trim();
    const riderId = String(riderIdInput ?? '').trim();
    if (!companyId) throw new BadRequestException('companyId is required');
    if (!riderId) throw new BadRequestException('riderId is required');
    const result = await this.ledger.reconcileRiderBalance(companyId, riderId);
    const materialized = {
      payablePaise: nonNegInt(result.balance.payablePaise),
      duesPaise: nonNegInt(result.balance.duesPaise),
      signedBalancePaise: signedInt(result.balance.signedBalancePaise),
    };
    const ledger = {
      entryCount: nonNegInt(result.ledger.entryCount),
      totalCreditsPaise: nonNegInt(result.ledger.totalCreditsPaise),
      totalDebitsPaise: nonNegInt(result.ledger.totalDebitsPaise),
      netSignedPaise: signedInt(result.ledger.netSignedPaise),
      payablePaise: nonNegInt(result.ledger.payablePaise),
      duesPaise: nonNegInt(result.ledger.duesPaise),
    };
    const driftPayablePaise = materialized.payablePaise - ledger.payablePaise;
    const driftDuesPaise = materialized.duesPaise - ledger.duesPaise;
    const driftSignedBalancePaise = materialized.signedBalancePaise - ledger.netSignedPaise;
    return {
      companyId,
      riderId,
      materialized,
      ledger,
      driftPayablePaise,
      driftDuesPaise,
      driftSignedBalancePaise,
      matches: driftPayablePaise === 0 && driftDuesPaise === 0 && driftSignedBalancePaise === 0,
    };
  }

  /** Reconcile all riders (optionally tenant-scoped); returns drift report + audit. */
  async reconcileAll(input: ReconcileAllInput = {}): Promise<ReconcileAllResult> {
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const companyId =
      input?.companyId !== undefined && input?.companyId !== null && String(input.companyId).trim()
        ? String(input.companyId).trim()
        : undefined;
    const filter: Record<string, any> = companyId ? { companyId } : {};
    const stateRows = await findManyLean(this.states, filter, undefined, { sort: { riderId: 1 }, limit: 100_000 });
    const entryRows = await findManyLean(this.entries, filter, undefined, { limit: 500_000 });

    const stateByKey = new Map<string, any>();
    for (const row of stateRows) {
      if (!row?.companyId || !row?.riderId) continue;
      stateByKey.set(keyOf(String(row.companyId), String(row.riderId)), row);
    }
    const sums = new Map<
      string,
      { companyId: string; riderId: string; entryCount: number; credits: number; debits: number; net: number }
    >();
    for (const entry of entryRows) {
      if (!entry?.companyId || !entry?.riderId) continue;
      const company = String(entry.companyId);
      const rider = String(entry.riderId);
      const key = keyOf(company, rider);
      const agg = sums.get(key) ?? { companyId: company, riderId: rider, entryCount: 0, credits: 0, debits: 0, net: 0 };
      const amount = signedInt(entry.amountPaise);
      agg.entryCount += 1;
      if (amount > 0) agg.credits += amount;
      else if (amount < 0) agg.debits += -amount;
      agg.net += amount;
      sums.set(key, agg);
    }

    const keys = new Set<string>([...stateByKey.keys(), ...sums.keys()]);
    const rows: RiderLedgerReconciliationRow[] = [];
    for (const key of keys) {
      const state = stateByKey.get(key);
      const agg = sums.get(key);
      const company = String(state?.companyId ?? agg?.companyId ?? '');
      const rider = String(state?.riderId ?? agg?.riderId ?? '');
      const materializedSignedRaw =
        state?.signedBalancePaise !== undefined && state?.signedBalancePaise !== null
          ? signedInt(state.signedBalancePaise)
          : nonNegInt(state?.payablePaise) - nonNegInt(state?.duesPaise);
      const materialized = {
        payablePaise: nonNegInt(state?.payablePaise),
        duesPaise: nonNegInt(state?.duesPaise),
        signedBalancePaise: materializedSignedRaw,
      };
      const net = signedInt(agg?.net ?? 0);
      const ledger = {
        entryCount: nonNegInt(agg?.entryCount ?? 0),
        totalCreditsPaise: nonNegInt(agg?.credits ?? 0),
        totalDebitsPaise: nonNegInt(agg?.debits ?? 0),
        netSignedPaise: net,
        payablePaise: net > 0 ? net : 0,
        duesPaise: net < 0 ? -net : 0,
      };
      const driftPayablePaise = materialized.payablePaise - ledger.payablePaise;
      const driftDuesPaise = materialized.duesPaise - ledger.duesPaise;
      const driftSignedBalancePaise = materialized.signedBalancePaise - ledger.netSignedPaise;
      rows.push({
        companyId: company,
        riderId: rider,
        materialized,
        ledger,
        driftPayablePaise,
        driftDuesPaise,
        driftSignedBalancePaise,
        matches: driftPayablePaise === 0 && driftDuesPaise === 0 && driftSignedBalancePaise === 0,
      });
    }
    rows.sort((a, b) => {
      if (a.matches !== b.matches) return a.matches ? 1 : -1;
      const left = a.companyId.localeCompare(b.companyId) || a.riderId.localeCompare(b.riderId);
      return left;
    });
    const driftRiders = rows.filter((row) => !row.matches);
    const matchedCount = rows.length - driftRiders.length;
    const totalDriftPayablePaise = driftRiders.reduce((sum, row) => sum + row.driftPayablePaise, 0);
    const totalDriftDuesPaise = driftRiders.reduce((sum, row) => sum + row.driftDuesPaise, 0);
    const totalDriftSignedBalancePaise = driftRiders.reduce(
      (sum, row) => sum + row.driftSignedBalancePaise,
      0,
    );
    const report: ReconcileAllResult = {
      generatedAt: now.toISOString(),
      ...(companyId ? { companyId } : {}),
      checkedRiders: rows.length,
      matchedCount,
      driftCount: driftRiders.length,
      totalDriftPayablePaise,
      totalDriftDuesPaise,
      totalDriftSignedBalancePaise,
      matches: driftRiders.length === 0,
      driftRiders,
      ...(input?.includeMatched === true ? { riders: rows } : {}),
    };
    await this.writeAudit({
      ...(companyId ? { companyId } : {}),
      actorId: 'reconciliation_job',
      action: RIDE_LEDGER_RECONCILIATION_AUDIT_ACTION,
      entity: 'rides.mobilityLedger',
      entityId: `reconcile_${now.getTime()}`,
      after: {
        checkedRiders: report.checkedRiders,
        matchedCount: report.matchedCount,
        driftCount: report.driftCount,
        totalDriftPayablePaise: report.totalDriftPayablePaise,
        totalDriftDuesPaise: report.totalDriftDuesPaise,
      },
    });
    return report;
  }

  /** Alias used by CLI/job runners. */
  runReconciliation(input: ReconcileAllInput = {}): Promise<ReconcileAllResult> {
    return this.reconcileAll(input);
  }
}
