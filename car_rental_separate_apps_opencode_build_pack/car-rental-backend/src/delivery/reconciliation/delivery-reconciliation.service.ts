import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { OutboxService } from '../../common/outbox/outbox.service';
import { DeliveryCodService } from '../cod/delivery-cod.service';
import { isDeliveryCodEnabled } from '../cod/cod.rules';
import { RiderPayoutService } from '../finance/rider-payout.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import {
  outboxReplayCutoff,
  resolveOutboxReplayPolicy,
  summarizeCodVarianceReport,
  summarizePayoutReconciliations,
  type CodReconciliationSummary,
  type OutboxReplaySummary,
  type PayoutReconciliationSummary,
} from './reconciliation.rules';

export interface ReconciliationRunOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyIds?: string[];
  pageLimit?: number;
}

const MAX_RECONCILIATION_PAGES = 100;

function validNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime()) : new Date();
}

function schedulerUser(companyId: string): AuthUser {
  return {
    sub: 'scheduler',
    email: 'scheduler@system.local',
    companyId,
    branchIds: [],
    allBranches: true,
    roleIds: [],
    permissions: [],
  };
}

/**
 * Delivery load/chaos reconciliation jobs (Chunk 7.6).
 *
 * Scheduled tenant-scoped checks that:
 *  - replay dead outbox rows only after a cooldown (prevents webhook loops);
 *  - reconcile rider payout batches against the append-only ledger;
 *  - reconcile COD collection/remittance variance when COD is enabled (D7
 *    default off => explicit skipped result, never an error).
 *
 * Jobs return structured summaries for scheduler evidence/tests and never
 * throw for one tenant's failure so remaining tenants still reconcile.
 */
@Injectable()
export class DeliveryReconciliationService {
  private readonly logger = new Logger(DeliveryReconciliationService.name);

  constructor(
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly payouts?: RiderPayoutService,
    @Optional() private readonly cod?: DeliveryCodService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() @InjectConnection() private readonly conn?: Connection,
  ) {}

  private async tenantIds(override?: string[]): Promise<string[]> {
    if (Array.isArray(override)) {
      return [...new Set(override.map((id) => String(id || '').trim()).filter(Boolean))].sort();
    }
    if (!this.conn) return [];
    try {
      const ids: any[] = await this.conn.db.collection('tenants').distinct('companyId');
      return [...new Set((ids ?? []).map((id) => String(id || '').trim()).filter(Boolean))].sort();
    } catch (error: any) {
      this.logger.warn(`reconciliation tenant lookup failed: ${error?.message || error}`);
      return [];
    }
  }

  private async writeAudit(
    entry: Parameters<AuditLogService['write']>[0],
  ): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`reconciliation audit write failed: ${error?.message || error}`);
    }
  }

  async runOutboxReplay(options: ReconciliationRunOptions = {}): Promise<OutboxReplaySummary> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const policy = resolveOutboxReplayPolicy(env);
    const cutoff = outboxReplayCutoff(now, policy);
    const base: OutboxReplaySummary = {
      job: 'delivery-outbox-replay',
      cutoff: cutoff.toISOString(),
      cooldownMinutes: policy.cooldownMinutes,
      limitPerCompany: policy.limit,
      companies: 0,
      replayed: 0,
      errors: 0,
      checkedAt: now.toISOString(),
    };
    if (!this.outbox) {
      this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
        job: 'outbox',
        result: 'skipped',
      });
      return base;
    }
    let companies: string[] = [];
    try {
      companies = options.companyIds?.length
        ? [...new Set(options.companyIds.map((id) => String(id || '').trim()).filter(Boolean))].sort()
        : await this.outbox.deadCompanyIds(cutoff);
    } catch (error: any) {
      base.errors += 1;
      this.logger.warn(`outbox dead-company lookup failed: ${error?.message || error}`);
      this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
        job: 'outbox',
        result: 'error',
      });
      return base;
    }
    let replayed = 0;
    let errors = 0;
    for (const companyId of companies) {
      try {
        const result = await this.outbox.replayDeadBefore(companyId, cutoff, policy.limit);
        const companyReplayed = Math.max(0, Number(result?.replayed) || 0);
        replayed += companyReplayed;
        if (companyReplayed > 0) {
          await this.writeAudit({
            companyId,
            actorId: 'scheduler',
            action: 'delivery.outbox.replay_job',
            entity: 'outbox',
            entityId: `outbox_replay_${now.getTime()}_${companyId}`,
            after: {
              replayed: companyReplayed,
              cooldownMinutes: policy.cooldownMinutes,
              cutoff: cutoff.toISOString(),
            },
          });
        }
      } catch (error: any) {
        errors += 1;
        this.logger.warn(`outbox replay failed for ${companyId}: ${error?.message || error}`);
      }
    }
    const summary: OutboxReplaySummary = {
      ...base,
      companies: companies.length,
      replayed,
      errors,
    };
    this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
      job: 'outbox',
      result: errors > 0 ? 'error' : replayed > 0 ? 'recovered' : 'ok',
    });
    return summary;
  }

  async runPayoutReconciliation(
    options: ReconciliationRunOptions = {},
  ): Promise<PayoutReconciliationSummary> {
    const now = validNow(options.now);
    const pageLimit = Math.min(100, Math.max(1, Math.trunc(Number(options.pageLimit) || 100)));
    const base: PayoutReconciliationSummary = {
      job: 'delivery-payout-reconcile',
      companies: 0,
      batches: 0,
      mismatchBatches: 0,
      matchedBatches: 0,
      mismatchCount: 0,
      errors: 0,
      checkedAt: now.toISOString(),
    };
    if (!this.payouts) {
      this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
        job: 'payout',
        result: 'skipped',
      });
      return base;
    }
    const companies = await this.tenantIds(options.companyIds);
    let batches = 0;
    let mismatchBatches = 0;
    let matchedBatches = 0;
    let mismatchCount = 0;
    let errors = 0;
    for (const companyId of companies) {
      try {
        const user = schedulerUser(companyId);
        let companyBatches = 0;
        let companyMismatchCount = 0;
        for (let page = 1; page <= MAX_RECONCILIATION_PAGES; page += 1) {
          const rows = await this.payouts.reconcileAll(user, { page, limit: pageLimit } as any);
          const list = Array.isArray(rows) ? rows : [];
          if (list.length === 0) break;
          const summary = summarizePayoutReconciliations(list, now);
          batches += summary.batches;
          companyBatches += summary.batches;
          mismatchBatches += summary.mismatchBatches;
          matchedBatches += summary.matchedBatches;
          mismatchCount += summary.mismatchCount;
          companyMismatchCount += summary.mismatchCount;
          if (list.length < pageLimit) break;
          if (page === MAX_RECONCILIATION_PAGES) {
            errors += 1;
            this.logger.warn(`payout reconciliation page cap reached for ${companyId}`);
          }
        }
        if (companyMismatchCount > 0 && companyBatches > 0) {
          this.logger.warn(
            `delivery payout reconciliation found mismatches for ${companyId} (batches checked: ${companyBatches})`,
          );
          await this.writeAudit({
            companyId,
            actorId: 'scheduler',
            action: 'delivery.payout.reconcile_mismatch',
            entity: 'rider.payoutBatch',
            entityId: `payout_reconcile_${now.getTime()}_${companyId}`,
            after: {
              batches: companyBatches,
              mismatchCount: companyMismatchCount,
            },
          });
        }
      } catch (error: any) {
        errors += 1;
        this.logger.warn(`payout reconciliation failed for ${companyId}: ${error?.message || error}`);
      }
    }
    const summary: PayoutReconciliationSummary = {
      ...base,
      companies: companies.length,
      batches,
      mismatchBatches,
      matchedBatches,
      mismatchCount,
      errors,
    };
    this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
      job: 'payout',
      result: mismatchCount > 0 ? 'mismatch' : errors > 0 ? 'error' : 'ok',
    });
    if (mismatchCount > 0) {
      this.deliveryMetrics?.inc(
        'delivery_reconciliation_mismatches_total',
        { domain: 'payout' },
        mismatchCount,
      );
    }
    return summary;
  }

  async runCodReconciliation(
    options: ReconciliationRunOptions = {},
  ): Promise<CodReconciliationSummary> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const enabled = isDeliveryCodEnabled(env);
    const base: CodReconciliationSummary = {
      job: 'delivery-cod-reconcile',
      enabled,
      skipped: !enabled,
      companies: 0,
      collectionsChecked: 0,
      remittancesChecked: 0,
      collectionMismatches: 0,
      remittanceMismatches: 0,
      mismatchCount: 0,
      amountCollected: 0,
      remittedAmount: 0,
      unremittedAmount: 0,
      errors: 0,
      checkedAt: now.toISOString(),
    };
    if (!enabled || !this.cod) {
      this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
        job: 'cod',
        result: 'skipped',
      });
      return base;
    }
    const companies = await this.tenantIds(options.companyIds);
    let collectionsChecked = 0;
    let remittancesChecked = 0;
    let collectionMismatches = 0;
    let remittanceMismatches = 0;
    let mismatchCount = 0;
    let amountCollected = 0;
    let remittedAmount = 0;
    let unremittedAmount = 0;
    let errors = 0;
    for (const companyId of companies) {
      try {
        let companyMismatchCount = 0;
        const report = await this.cod.getVarianceReport(schedulerUser(companyId), {}, { env, now });
        const summary = summarizeCodVarianceReport(report, now);
        collectionsChecked += summary.collectionsChecked;
        remittancesChecked += summary.remittancesChecked;
        collectionMismatches += summary.collectionMismatches;
        remittanceMismatches += summary.remittanceMismatches;
        mismatchCount += summary.mismatchCount;
        companyMismatchCount += summary.mismatchCount;
        amountCollected = Math.round((amountCollected + summary.amountCollected) * 100) / 100;
        remittedAmount = Math.round((remittedAmount + summary.remittedAmount) * 100) / 100;
        unremittedAmount = Math.round((unremittedAmount + summary.unremittedAmount) * 100) / 100;
        if (companyMismatchCount > 0) {
          this.logger.warn(
            `delivery COD reconciliation found mismatches for ${companyId} (count: ${companyMismatchCount})`,
          );
          await this.writeAudit({
            companyId,
            actorId: 'scheduler',
            action: 'delivery.cod.reconcile_mismatch',
            entity: 'cod.remittance',
            entityId: `cod_reconcile_${now.getTime()}_${companyId}`,
            after: {
              collectionsChecked: summary.collectionsChecked,
              remittancesChecked: summary.remittancesChecked,
              collectionMismatches: summary.collectionMismatches,
              remittanceMismatches: summary.remittanceMismatches,
              mismatchCount: companyMismatchCount,
            },
          });
        }
      } catch (error: any) {
        errors += 1;
        this.logger.warn(`COD reconciliation failed for ${companyId}: ${error?.message || error}`);
      }
    }
    const summary: CodReconciliationSummary = {
      ...base,
      companies: companies.length,
      collectionsChecked,
      remittancesChecked,
      collectionMismatches,
      remittanceMismatches,
      mismatchCount,
      amountCollected,
      remittedAmount,
      unremittedAmount,
      errors,
    };
    this.deliveryMetrics?.inc('delivery_reconciliation_runs_total', {
      job: 'cod',
      result: mismatchCount > 0 ? 'mismatch' : errors > 0 ? 'error' : 'ok',
    });
    if (mismatchCount > 0) {
      this.deliveryMetrics?.inc(
        'delivery_reconciliation_mismatches_total',
        { domain: 'cod' },
        mismatchCount,
      );
    }
    return summary;
  }
}
