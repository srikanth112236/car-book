import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { createHash } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RideLedgerReconciliationService } from '../finance/ride-ledger-reconciliation.service';
import { RidePaymentReconciliationService } from '../finance/ride-payment-reconciliation.service';
import { buildRidePaymentReconciliationRow } from '../finance/ride-payment-reconciliation.rules';
import {
  buildRideSettlementDailyReport,
  resolveRideSettlementDayBounds,
  resolveRideSettlementReportDate,
} from '../finance/ride-settlement-daily-reconciliation.rules';
import { RideSettlementReconciliationService } from '../finance/ride-settlement-reconciliation.service';
import { summarizeRideLatencies } from '../hardening/rides-hardening.rules';
import {
  evaluateRidesObservability,
  resolveRidesObservabilityPolicy,
  type RidesObservabilityInput,
  type RidesObservabilityResult,
  type RidesSettlementMetrics,
  type RidesLedgerMetrics,
  type RidesAuditChainMetrics,
  type RidesWebhookMetrics,
  type RidesDispatchFunnelMetrics,
  type RidesPaymentMetrics,
  type RidesStaleGpsMetrics,
} from './rides-observability.rules';

const CANCELLED_RIDE_STATUSES = [
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_show_customer',
  'expired',
  'no_driver_found',
];

const PENDING_WEBHOOK_STATUSES = ['queued', 'processing', 'failed', 'deferred'];
const PAYMENT_ATTEMPT_STATUSES = ['pending', 'paid', 'failed'];

export interface RidesObservabilityOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  windowMinutes?: number;
  refresh?: boolean;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function collection(db: any, name: string): any {
  return db.collection(name);
}

@Injectable()
export class RidesObservabilityService {
  private readonly logger = new Logger(RidesObservabilityService.name);
  private readonly cache = new Map<string, { at: number; result: RidesObservabilityResult }>();

  constructor(
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly ledgerReconciliation?: RideLedgerReconciliationService,
    @Optional() private readonly settlementReconciliation?: RideSettlementReconciliationService,
    @Optional() private readonly paymentReconciliation?: RidePaymentReconciliationService,
  ) {}

  private getDb(): any | null {
    try {
      return this.connection?.db ?? null;
    } catch {
      return null;
    }
  }

  private async safeCount(col: any, filter: Record<string, any>): Promise<number> {
    try {
      return Math.max(0, Number(await col.countDocuments(filter)) || 0);
    } catch (error: any) {
      this.logger.warn(`rides observability count failed: ${error?.message || error}`);
      return 0;
    }
  }

  private async safeRows(
    col: any,
    filter: Record<string, any>,
    limit: number,
    sort?: Record<string, any>,
  ): Promise<any[]> {
    try {
      let query = col.find(filter);
      if (sort && typeof query.sort === 'function') query = query.sort(sort);
      if (typeof query.limit === 'function') query = query.limit(limit);
      const rows = typeof query.toArray === 'function' ? await query.toArray() : await query;
      return Array.isArray(rows) ? rows : [];
    } catch (error: any) {
      this.logger.warn(`rides observability query failed: ${error?.message || error}`);
      return [];
    }
  }

  private async safeFirst(
    col: any,
    filter: Record<string, any>,
    sort?: Record<string, any>,
  ): Promise<any | null> {
    try {
      if (typeof col.findOne !== 'function') return null;
      const options: Record<string, any> = {};
      if (sort) options.sort = sort;
      const row = await col.findOne(filter, options);
      return row ?? null;
    } catch {
      return null;
    }
  }

  async collectDispatch(
    db: any,
    companyId: string,
    from: Date,
    now: Date,
  ): Promise<RidesDispatchFunnelMetrics> {
    const range = { $gte: from, $lte: now };
    const rides = collection(db, 'rides');
    const offers = collection(db, 'ride_offers');
    const [
      ridesCreated,
      ridesAssigned,
      ridesCompleted,
      ridesCancelled,
      offersSent,
      offersAccepted,
      offersDeclined,
      offersExpired,
      offersCancelled,
      assignedSamples,
    ] = await Promise.all([
      this.safeCount(rides, { companyId, createdAt: range }),
      this.safeCount(rides, { companyId, assignedAt: range }),
      this.safeCount(rides, { companyId, completedAt: range }),
      this.safeCount(rides, {
        companyId,
        $or: [
          { cancelledAt: range },
          { expiredAt: range },
          { status: { $in: CANCELLED_RIDE_STATUSES }, updatedAt: range },
        ],
      }),
      this.safeCount(offers, { companyId, sentAt: range }),
      this.safeCount(offers, { companyId, acceptedAt: range }),
      this.safeCount(offers, { companyId, declinedAt: range }),
      this.safeCount(offers, { companyId, expiredAt: range }),
      this.safeCount(offers, { companyId, cancelledAt: range }),
      this.safeRows(
        rides,
        { companyId, assignedAt: range, createdAt: { $exists: true } },
        5_000,
        { assignedAt: -1 },
      ),
    ]);
    const times: number[] = [];
    for (const row of assignedSamples) {
      const created = asDate(row?.createdAt);
      const assigned = asDate(row?.assignedAt);
      if (!created || !assigned) continue;
      const delta = assigned.getTime() - created.getTime();
      if (Number.isFinite(delta) && delta >= 0) times.push(delta);
    }
    const latency = summarizeRideLatencies(times);
    return {
      ridesCreated,
      offersSent,
      offersAccepted,
      offersDeclined,
      offersExpired,
      offersCancelled,
      ridesAssigned,
      ridesCompleted,
      ridesCancelled,
      timeToAssignP95Ms: latency.p95Ms,
      timeToAssignCount: latency.count,
    };
  }

  async collectStaleGps(
    db: any,
    companyId: string,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<RidesStaleGpsMetrics> {
    const staleSeconds = clampInt(env?.RIDE_STALE_LOCATION_SECONDS, 60, 10, 600);
    const rows = await this.safeRows(
      collection(db, 'rideravailability'),
      { companyId, status: { $in: ['ONLINE', 'IDLE', 'BUSY'] } },
      10_000,
    );
    let stale = 0;
    for (const row of rows) {
      const lastSeen =
        asDate(row?.lastLocationAt) ?? asDate(row?.lastHeartbeatAt) ?? null;
      const ageSec = lastSeen ? (now.getTime() - lastSeen.getTime()) / 1000 : Infinity;
      if (
        row?.stale === true ||
        row?.mockLocationFlagged === true ||
        !Number.isFinite(ageSec) ||
        ageSec > staleSeconds
      ) {
        stale += 1;
      }
    }
    return { totalRiders: rows.length, staleRiders: stale };
  }

  async collectPayments(
    db: any,
    companyId: string,
    from: Date,
    now: Date,
  ): Promise<RidesPaymentMetrics> {
    const col = collection(db, 'ride_payment_intents');
    const range = { $gte: from, $lte: now };
    const [paid, failed, pending] = await Promise.all([
      this.safeCount(col, { companyId, status: 'paid', createdAt: range }),
      this.safeCount(col, { companyId, status: 'failed', createdAt: range }),
      this.safeCount(col, { companyId, status: 'pending', createdAt: range }),
    ]);
    return {
      attempts: paid + failed + pending,
      paid,
      failed,
      pending,
    };
  }

  async collectWebhook(
    db: any,
    companyId: string,
    now: Date,
  ): Promise<RidesWebhookMetrics> {
    const col = collection(db, 'ride_webhook_events');
    const [queued, processing, failed, deferred, dead, oldest, latestProcessed] =
      await Promise.all([
        this.safeCount(col, { companyId, status: 'queued' }),
        this.safeCount(col, { companyId, status: 'processing' }),
        this.safeCount(col, { companyId, status: 'failed' }),
        this.safeCount(col, { companyId, status: 'deferred' }),
        this.safeCount(col, { companyId, status: 'dead' }),
        this.safeFirst(
          col,
          { companyId, status: { $in: PENDING_WEBHOOK_STATUSES } },
          { receivedAt: 1, createdAt: 1 },
        ),
        this.safeFirst(
          col,
          { companyId, status: { $in: ['processed', 'ignored'] }, processedAt: { $exists: true } },
          { processedAt: -1 },
        ),
      ]);
    const oldestAt =
      asDate(oldest?.receivedAt) ?? asDate(oldest?.createdAt) ?? asDate(oldest?.nextAttemptAt);
    const ageSec = oldestAt ? Math.max(0, (now.getTime() - oldestAt.getTime()) / 1000) : null;
    const lastProcessedAt = asDate(latestProcessed?.processedAt);
    return {
      queued,
      processing,
      failed,
      deferred,
      dead,
      oldestPendingAgeSec: ageSec === null ? null : Math.round(ageSec * 100) / 100,
      lastProcessedAt: lastProcessedAt ? lastProcessedAt.toISOString() : null,
    };
  }

  private async rawSettlementMetrics(
    db: any,
    companyId: string,
    now: Date,
  ): Promise<RidesSettlementMetrics> {
    const date = resolveRideSettlementReportDate(undefined, now);
    const bounds = resolveRideSettlementDayBounds(date);
    const providerEntries = await this.safeRows(
      collection(db, 'settlement_provider_report_entries'),
      { companyId, reportDate: date },
      100_000,
    );
    const providerRefs = [
      ...new Set(providerEntries.map((row: any) => clean(row?.providerReference)).filter(Boolean)),
    ];
    const transferIds = [
      ...new Set(providerEntries.map((row: any) => clean(row?.transferId)).filter(Boolean)),
    ];
    const rideIdsFromEntries = [
      ...new Set(providerEntries.map((row: any) => clean(row?.rideId)).filter(Boolean)),
    ];
    const transferOrs: Array<Record<string, any>> = [];
    if (providerRefs.length) transferOrs.push({ providerReference: { $in: providerRefs } });
    if (transferIds.length) transferOrs.push({ transferId: { $in: transferIds } });
    if (rideIdsFromEntries.length) transferOrs.push({ rideId: { $in: rideIdsFromEntries } });
    transferOrs.push({
      status: { $in: ['paid', 'reversed'] },
      paidAt: { $gte: bounds.start, $lt: bounds.end },
    });
    const transfers = await this.safeRows(
      collection(db, 'settlement_transfers'),
      { companyId, $or: transferOrs },
      100_000,
    );
    const transferIdsAll = [
      ...new Set(transfers.map((row: any) => clean(row?.transferId)).filter(Boolean)),
    ];
    const rideIdsAll = [
      ...new Set(transfers.map((row: any) => clean(row?.rideId)).filter(Boolean)),
    ];
    const financialRows = rideIdsAll.length
      ? await this.safeRows(
          collection(db, 'ride_financials'),
          { companyId, rideId: { $in: rideIdsAll } },
          100_000,
        )
      : [];
    const financialByRide = new Map<string, any>();
    for (const row of financialRows) {
      if (clean(row?.rideId)) financialByRide.set(clean(row.rideId), row);
    }
    const ledgerEntries = transferIdsAll.length
      ? await this.safeRows(
          collection(db, 'mobility_ledger_entries'),
          {
            companyId,
            type: { $in: ['settlement_payout', 'payout_fee'] },
            referenceId: { $in: transferIdsAll },
          },
          100_000,
        )
      : [];
    const bankCredits = await this.safeRows(
      collection(db, 'settlement_bank_credits'),
      { companyId, creditDate: date },
      100_000,
    );
    const report = buildRideSettlementDailyReport({
      companyId,
      date,
      providerEntries,
      transfers,
      bankCredits,
      financialByRide,
      ledgerEntries,
      now,
    });
    return {
      available: true,
      unexplainedVariancePaise: Math.max(0, Number((report as any)?.unexplainedVariancePaise) || 0),
      exceptionCount: Array.isArray((report as any)?.exceptions)
        ? (report as any).exceptions.length
        : 0,
      date,
    };
  }

  async collectSettlement(
    db: any,
    companyId: string,
    now: Date,
  ): Promise<RidesSettlementMetrics> {
    if (!db) return { available: false, unexplainedVariancePaise: 0, exceptionCount: 0 };
    try {
      if (this.settlementReconciliation) {
        const report: any = await this.settlementReconciliation.buildDailyReport(
          companyId,
          undefined,
          { now },
        );
        return {
          available: true,
          unexplainedVariancePaise: Math.max(
            0,
            Number(report?.unexplainedVariancePaise) || 0,
          ),
          exceptionCount: Array.isArray(report?.exceptions) ? report.exceptions.length : 0,
          ...(report?.date ? { date: String(report.date) } : {}),
        };
      }
      return await this.rawSettlementMetrics(db, companyId, now);
    } catch (error: any) {
      this.logger.warn(`rides settlement observability failed: ${error?.message || error}`);
      return {
        available: false,
        unexplainedVariancePaise: 0,
        exceptionCount: 0,
        error: String(error?.message || error).slice(0, 200),
      };
    }
  }

  private async rawRiderLedgerDrift(
    db: any,
    companyId: string,
  ): Promise<{ checked: number; drift: number }> {
    const [stateRows, entryRows] = await Promise.all([
      this.safeRows(collection(db, 'rider_compliance_states'), { companyId }, 100_000),
      this.safeRows(collection(db, 'mobility_ledger_entries'), { companyId }, 500_000),
    ]);
    const stateByRider = new Map<string, any>();
    for (const row of stateRows) {
      const riderId = clean(row?.riderId);
      if (riderId) stateByRider.set(riderId, row);
    }
    const sums = new Map<string, number>();
    for (const entry of entryRows) {
      const riderId = clean(entry?.riderId);
      if (!riderId) continue;
      const amount = Number(entry?.amountPaise);
      sums.set(riderId, (sums.get(riderId) ?? 0) + (Number.isFinite(amount) ? Math.trunc(amount) : 0));
    }
    const riderIds = new Set<string>([...stateByRider.keys(), ...sums.keys()]);
    let drift = 0;
    for (const riderId of riderIds) {
      const state: any = stateByRider.get(riderId) ?? {};
      const payable = Math.max(0, Math.trunc(Number(state.payablePaise) || 0));
      const dues = Math.max(0, Math.trunc(Number(state.duesPaise) || 0));
      const materializedSigned =
        state.signedBalancePaise !== undefined && state.signedBalancePaise !== null
          ? Math.trunc(Number(state.signedBalancePaise) || 0)
          : payable - dues;
      const net = Math.trunc(sums.get(riderId) ?? 0);
      const ledgerPayable = net > 0 ? net : 0;
      const ledgerDues = net < 0 ? -net : 0;
      if (payable !== ledgerPayable || dues !== ledgerDues || materializedSigned !== net) {
        drift += 1;
      }
    }
    return { checked: riderIds.size, drift };
  }

  private async rawPaymentLedgerDrift(
    db: any,
    companyId: string,
  ): Promise<{ checked: number; drift: number }> {
    const [rideRows, financialRows, entryRows, intentRows] = await Promise.all([
      this.safeRows(collection(db, 'rides'), { companyId }, 100_000),
      this.safeRows(collection(db, 'ride_financials'), { companyId }, 100_000),
      this.safeRows(collection(db, 'mobility_ledger_entries'), { companyId }, 500_000),
      this.safeRows(collection(db, 'ride_payment_intents'), { companyId }, 100_000),
    ]);
    const key = (rideId: unknown) => clean(rideId);
    const financialByRide = new Map<string, any>();
    for (const row of financialRows) {
      if (key(row?.rideId)) financialByRide.set(key(row.rideId), row);
    }
    const entriesByRide = new Map<string, any[]>();
    for (const row of entryRows) {
      const rideId = key(row?.rideId);
      if (!rideId) continue;
      const list = entriesByRide.get(rideId) ?? [];
      list.push(row);
      entriesByRide.set(rideId, list);
    }
    const intentsByRide = new Map<string, any[]>();
    for (const row of intentRows) {
      const rideId = key(row?.rideId);
      if (!rideId) continue;
      const list = intentsByRide.get(rideId) ?? [];
      list.push(row);
      intentsByRide.set(rideId, list);
    }
    let checked = 0;
    let drift = 0;
    for (const ride of rideRows) {
      if (!clean(ride?.rideId)) continue;
      const financial = financialByRide.get(key(ride.rideId)) ?? null;
      const ledgerEntries = entriesByRide.get(key(ride.rideId)) ?? [];
      const intents = intentsByRide.get(key(ride.rideId)) ?? [];
      const paymentStatus = clean(
        financial?.paymentStatus ?? ride?.paymentStatus ?? ride?.payment?.status ?? 'pending',
      ).toLowerCase();
      const hasContext =
        Boolean(financial) ||
        paymentStatus !== 'pending' ||
        Boolean(ride?.payment?.mode) ||
        ledgerEntries.length > 0;
      if (!hasContext) continue;
      checked += 1;
      const row = buildRidePaymentReconciliationRow({
        ride,
        financial,
        intents,
        ledgerEntries,
      });
      if (!row.matches) drift += 1;
    }
    return { checked, drift };
  }

  async collectLedger(
    db: any,
    companyId: string,
    now: Date,
  ): Promise<RidesLedgerMetrics> {
    if (!db) {
      return {
        available: false,
        riderDriftCount: 0,
        paymentDriftCount: 0,
        checkedRiders: 0,
        checkedPayments: 0,
      };
    }
    try {
      let checkedRiders = 0;
      let riderDriftCount = 0;
      let checkedPayments = 0;
      let paymentDriftCount = 0;
      if (this.ledgerReconciliation) {
        const report = await this.ledgerReconciliation.reconcileAll({ companyId, now });
        checkedRiders = Math.max(0, Number(report.checkedRiders) || 0);
        riderDriftCount = Math.max(0, Number(report.driftCount) || 0);
      } else {
        const raw = await this.rawRiderLedgerDrift(db, companyId);
        checkedRiders = raw.checked;
        riderDriftCount = raw.drift;
      }
      if (this.paymentReconciliation) {
        const report = await this.paymentReconciliation.reconcileAll({ companyId, now });
        checkedPayments = Math.max(0, Number(report.checkedRides) || 0);
        paymentDriftCount = Math.max(0, Number(report.driftCount) || 0);
      } else {
        const raw = await this.rawPaymentLedgerDrift(db, companyId);
        checkedPayments = raw.checked;
        paymentDriftCount = raw.drift;
      }
      return {
        available: true,
        riderDriftCount,
        paymentDriftCount,
        checkedRiders,
        checkedPayments,
      };
    } catch (error: any) {
      this.logger.warn(`rides ledger observability failed: ${error?.message || error}`);
      return {
        available: false,
        riderDriftCount: 0,
        paymentDriftCount: 0,
        checkedRiders: 0,
        checkedPayments: 0,
        error: String(error?.message || error).slice(0, 200),
      };
    }
  }

  private async rawAuditChain(db: any, companyId: string): Promise<RidesAuditChainMetrics> {
    const rows = await this.safeRows(
      collection(db, 'auditlogs'),
      { companyId, hash: { $exists: true } },
      200_000,
      { createdAt: 1, _id: 1 },
    );
    let previousHash: string | null = rows.length ? rows[0].previousHash || null : null;
    let checked = 0;
    for (const row of rows) {
      const canonical = JSON.stringify({
        companyId: row.companyId,
        branchId: row.branchId,
        actorId: row.actorId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        before: row.before,
        after: row.after,
        at: new Date(row.at).toISOString(),
        previousHash: row.previousHash || null,
      });
      const expected = createHash('sha256').update(canonical).digest('hex');
      if (row.hash !== expected) {
        return {
          available: true,
          valid: false,
          checked,
          checkedAt: new Date().toISOString(),
          reason: `content-hash:${String(row._id)}`,
        };
      }
      if (checked > 0 && (row.previousHash || null) !== previousHash) {
        return {
          available: true,
          valid: false,
          checked,
          checkedAt: new Date().toISOString(),
          reason: `chain-link:${String(row._id)}`,
        };
      }
      previousHash = row.hash;
      checked += 1;
    }
    return {
      available: true,
      valid: true,
      checked,
      checkedAt: new Date().toISOString(),
    };
  }

  async collectAudit(db: any, companyId: string): Promise<RidesAuditChainMetrics> {
    if (!db) {
      return { available: false, valid: null, checked: 0, checkedAt: null };
    }
    try {
      if (this.audit?.verifyChainComplete) {
        const result: any = await this.audit.verifyChainComplete(companyId);
        return {
          available: true,
          valid: result?.valid === true,
          checked: Math.max(0, Number(result?.checked) || 0),
          checkedAt: new Date().toISOString(),
          ...(result?.valid === false
            ? {
                reason: `${String(result?.reason || 'invalid')}:${String(result?.brokenAt || '')}`,
              }
            : {}),
        };
      }
      return await this.rawAuditChain(db, companyId);
    } catch (error: any) {
      this.logger.warn(`rides audit chain observability failed: ${error?.message || error}`);
      return {
        available: false,
        valid: null,
        checked: 0,
        checkedAt: new Date().toISOString(),
        error: String(error?.message || error).slice(0, 200),
      };
    }
  }

  async buildInput(
    companyIdInput: string,
    options: RidesObservabilityOptions = {},
  ): Promise<RidesObservabilityInput> {
    const companyId = clean(companyIdInput);
    if (!companyId) throw new BadRequestException('companyId is required');
    const env = options.env ?? process.env;
    const policy = resolveRidesObservabilityPolicy(env);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const windowMinutes = Math.min(
      1_440,
      Math.max(
        5,
        Math.trunc(Number(options.windowMinutes ?? policy.windowMinutes) || policy.windowMinutes),
      ),
    );
    const from = new Date(now.getTime() - windowMinutes * 60_000);
    const db = this.getDb();
    if (!db) {
      return {
        generatedAt: now.toISOString(),
        companyId,
        windowMinutes,
        dispatch: {
          ridesCreated: 0,
          offersSent: 0,
          offersAccepted: 0,
          offersDeclined: 0,
          offersExpired: 0,
          offersCancelled: 0,
          ridesAssigned: 0,
          ridesCompleted: 0,
          ridesCancelled: 0,
          timeToAssignP95Ms: 0,
          timeToAssignCount: 0,
        },
        staleGps: { totalRiders: 0, staleRiders: 0 },
        payment: { attempts: 0, paid: 0, failed: 0, pending: 0 },
        webhook: {
          queued: 0,
          processing: 0,
          failed: 0,
          deferred: 0,
          dead: 0,
          oldestPendingAgeSec: null,
          lastProcessedAt: null,
        },
        settlement: { available: false, unexplainedVariancePaise: 0, exceptionCount: 0 },
        ledger: {
          available: false,
          riderDriftCount: 0,
          paymentDriftCount: 0,
          checkedRiders: 0,
          checkedPayments: 0,
        },
        audit: { available: false, valid: null, checked: 0, checkedAt: null },
      };
    }
    const [dispatch, staleGps, payment, webhook, settlement, ledger, audit] =
      await Promise.all([
        this.collectDispatch(db, companyId, from, now),
        this.collectStaleGps(db, companyId, now, env),
        this.collectPayments(db, companyId, from, now),
        this.collectWebhook(db, companyId, now),
        this.collectSettlement(db, companyId, now),
        this.collectLedger(db, companyId, now),
        this.collectAudit(db, companyId),
      ]);
    return {
      generatedAt: now.toISOString(),
      companyId,
      windowMinutes,
      dispatch,
      staleGps,
      payment,
      webhook,
      settlement,
      ledger,
      audit,
    };
  }

  async getCompanyDashboard(
    companyIdInput: string,
    options: RidesObservabilityOptions = {},
  ): Promise<RidesObservabilityResult> {
    const companyId = clean(companyIdInput);
    if (!companyId) throw new BadRequestException('companyId is required');
    const env = options.env ?? process.env;
    const policy = resolveRidesObservabilityPolicy(env);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const cacheKey = `${companyId}|${policy.windowMinutes}|${policy.minSamples}`;
    if (!options.refresh && policy.cacheMs > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached && now.getTime() - cached.at < policy.cacheMs) {
        return cached.result;
      }
    }
    const input = await this.buildInput(companyId, { ...options, env, now });
    const result = evaluateRidesObservability(input, { env, policy, now });
    if (policy.cacheMs > 0) {
      this.cache.set(cacheKey, { at: now.getTime(), result });
    }
    return result;
  }

  invalidate(companyId?: string): void {
    if (!companyId) {
      this.cache.clear();
      return;
    }
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${clean(companyId)}|`)) this.cache.delete(key);
    }
  }
}
