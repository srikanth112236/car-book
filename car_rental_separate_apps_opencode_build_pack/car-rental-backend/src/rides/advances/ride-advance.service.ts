import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  updateManyModel,
} from '../rides/ride-store.utils';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  RIDE_ADVANCE_DISCLOSURE_VERSION,
  RIDE_ADVANCE_EARNINGS_LEDGER_TYPES,
  RIDE_ADVANCE_OPEN_STATUSES,
  RIDE_ADVANCE_REPAYABLE_STATUSES,
  normalizeRideAdvanceConsent,
  normalizeRideAdvanceRepaymentMethod,
  resolveRideAdvanceConfig,
  type RideAdvanceConfig,
  type RideAdvanceRepaymentMethod,
  type RideAdvanceStatus,
  buildRideAdvanceDisclosures,
  buildRideAdvanceQuote,
  buildRideAdvanceSchedule,
  deterministicRideAdvanceId,
  splitAdvanceInstallments,
  evaluateRideAdvanceEligibility,
  advanceNotEligible,
  computeAdvanceRepaymentId,
  isAdvanceOfferExpired,
  nextUnpaidAdvanceInstallment,
  reconcileAdvanceWithLedger,
} from './ride-advance.rules';
import { RidesAdvanceProviderService } from './ride-advance-provider';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import {
  RiderAdvance,
  type RiderAdvanceDocument,
} from './schemas/rider-advance.schema';

/**
 * Local Rides captain earnings-linked advances service (P2.3).
 *
 * Lifecycle: offered -> active -> repaid (or expired). Explicit consent is
 * required before any provider call or ledger entry. Disbursement posts a
 * net-zero (`advance_disbursement` + `payout`) ledger pair; each installment
 * repayment is an append-only `advance_repayment` debit keyed per installment
 * (UPI mandate collections add a neutral `adjustment` credit) and reconciles
 * deterministically against the advance schedule.
 */

export const RIDE_ADVANCE_AUDIT_ACTIONS = {
  offered: 'rides.advance.offered',
  accepted: 'rides.advance.accepted',
  repaid: 'rides.advance.repaid',
  installmentPaid: 'rides.advance.installment_paid',
  collectionFailed: 'rides.advance.collection_failed',
} as const;

export interface RideAdvanceOptions {
  env?: NodeJS.ProcessEnv;
  now?: Date;
  idempotencyKey?: string;
  actorId?: string;
}

export interface RideAdvanceRepaymentOutcome {
  ok: boolean;
  outcome: 'paid' | 'already_paid' | 'insufficient_balance' | 'provider_failed';
  row: any;
  failureReason?: string;
  availablePaise?: number;
  requiredPaise?: number;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function intOr0(value: unknown): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function timeOf(value: unknown, fallback = 0): number {
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(String(value));
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : fallback;
}

@Injectable()
export class RideAdvanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RideAdvanceService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectModel(RiderAdvance.name)
    private readonly advances: Model<RiderAdvanceDocument>,
    @InjectModel(Rider.name)
    private readonly riders: Model<any>,
    @InjectModel(RiderComplianceState.name)
    private readonly complianceStates: Model<any>,
    private readonly ledger: MobilityLedgerService,
    private readonly provider: RidesAdvanceProviderService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const intervalMs = resolveRideAdvanceConfig(process.env).tickIntervalMs;
    this.timer = setInterval(() => {
      void this.runDueCollection(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`advance collection tick failed: ${error?.message ?? error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private identity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = clean((rider as any)?.companyId);
    const riderId = clean((rider as any)?.riderId);
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit is best-effort and must not block money state */
    }
  }

  private notFound(advanceId?: string): NotFoundException {
    return new NotFoundException({
      code: 'RIDE_ADVANCE_NOT_FOUND',
      message: 'Advance not found',
      ...(advanceId ? { advanceId } : {}),
    });
  }

  private conflict(code: string, reasonCode: string, message: string, extra: Record<string, any> = {}) {
    return new ConflictException({ code, reasonCode, message, ...extra });
  }

  private async loadRider(companyId: string, riderId: string): Promise<any | null> {
    return findOneLean(this.riders, { companyId, riderId });
  }

  private async loadCompliance(companyId: string, riderId: string): Promise<any | null> {
    return findOneLean(this.complianceStates, { companyId, riderId });
  }

  private async lookbackEarningsPaise(
    companyId: string,
    riderId: string,
    now: Date,
    config: RideAdvanceConfig,
  ): Promise<number> {
    const from = new Date(now.getTime() - config.lookbackDays * 86_400_000);
    const total = await this.ledger.sumPositiveCreditsInWindow(companyId, riderId, {
      from,
      to: now,
      types: [...RIDE_ADVANCE_EARNINGS_LEDGER_TYPES],
    });
    return Math.max(0, intOr0(total));
  }

  private async advanceLedgerEntries(companyId: string, riderId: string): Promise<any[]> {
    return this.ledger.listEntriesByReferenceType(companyId, riderId, 'advance');
  }

  private async expireStaleOffersForRider(companyId: string, riderId: string, now: Date): Promise<number> {
    const stale = await findManyLean(this.advances, {
      companyId,
      riderId,
      status: 'offered',
      expiresAt: { $lte: now },
    });
    let expired = 0;
    for (const row of stale) {
      const updated = await findOneAndUpdateLean(
        this.advances,
        { advanceId: row.advanceId, companyId, riderId, status: 'offered' },
        {
          $set: { status: 'expired', open: false, expiredAt: now },
          $inc: { version: 1 },
        },
      );
      if (updated) expired += 1;
    }
    return expired;
  }

  private async releaseAcceptLock(advanceId: string, token: string): Promise<void> {
    await findOneAndUpdateLean(
      this.advances,
      { advanceId, acceptLockToken: token },
      { $unset: { acceptLockToken: 1, acceptLockExpiresAt: 1 } },
    ).catch(() => null);
  }

  /** Project a stored advance row into the public DTO, including ledger reconciliation. */
  toDto(row: any, entries: any[] = [], extra: { replayed?: boolean } = {}): Record<string, any> {
    if (!row) return null;
    const installments = (Array.isArray(row.installments) ? row.installments : [])
      .map((item: any) => ({
        installmentId: String(item.installmentId ?? ''),
        sequence: intOr0(item.sequence),
        dueAt: iso(item.dueAt) ?? '',
        amountPaise: Math.max(0, intOr0(item.amountPaise)),
        status: String(item.status ?? 'pending'),
        attempts: Math.max(0, intOr0(item.attempts)),
        ...(iso(item.paidAt) ? { paidAt: iso(item.paidAt) } : {}),
        ...(item.rail ? { rail: String(item.rail) } : {}),
        ...(item.providerReference ? { providerReference: String(item.providerReference) } : {}),
        ...(item.ledgerEntryId ? { ledgerEntryId: String(item.ledgerEntryId) } : {}),
        ...(item.failureReason ? { failureReason: String(item.failureReason) } : {}),
        ...(iso(item.lastAttemptAt) ? { lastAttemptAt: iso(item.lastAttemptAt) } : {}),
      }))
      .sort((a: any, b: any) => a.sequence - b.sequence);
    const repayments = (Array.isArray(row.repayments) ? row.repayments : [])
      .map((item: any) => ({
        repaymentId: String(item.repaymentId ?? ''),
        installmentId: String(item.installmentId ?? ''),
        amountPaise: Math.max(0, intOr0(item.amountPaise)),
        rail: String(item.rail ?? 'payout_deduction'),
        ...(item.providerReference ? { providerReference: String(item.providerReference) } : {}),
        ledgerEntryId: String(item.ledgerEntryId ?? ''),
        ...(item.ledgerOffsetEntryId ? { ledgerOffsetEntryId: String(item.ledgerOffsetEntryId) } : {}),
        paidAt: iso(item.paidAt) ?? '',
      }))
      .sort((a: any, b: any) => timeOf(a.paidAt) - timeOf(b.paidAt));
    const disclosures = (Array.isArray(row.disclosures) ? row.disclosures : []).map((item: any) => ({
      code: String(item.code ?? ''),
      title: String(item.title ?? ''),
      text: String(item.text ?? ''),
    }));
    const consent =
      row.consent?.granted === true
        ? {
            granted: true,
            disclosureVersion: String(row.consent.disclosureVersion ?? RIDE_ADVANCE_DISCLOSURE_VERSION),
            acceptedAt: iso(row.consent.acceptedAt) ?? iso(row.acceptedAt) ?? '',
          }
        : undefined;
    const reconciliation = reconcileAdvanceWithLedger({ advance: row, entries });
    const mandate = row.mandate && typeof row.mandate === 'object' ? row.mandate : undefined;
    const principalPaise = Math.max(0, intOr0(row.principalPaise));
    const feeBps = Math.max(0, intOr0(row.feeBps));
    const feePaise = Math.max(0, intOr0(row.feePaise));
    const totalRepayablePaise = Math.max(0, intOr0(row.totalRepayablePaise));
    const installmentCount = Math.max(1, intOr0(row.installmentCount));
    const intervalDays = Math.max(1, intOr0(row.intervalDays));
    const quote = {
      principalPaise,
      feeBps,
      feePaise,
      totalRepayablePaise,
      installmentCount,
      intervalDays,
      installmentAmountsPaise: splitAdvanceInstallments(totalRepayablePaise, installmentCount),
    };
    return {
      advanceId: String(row.advanceId ?? ''),
      riderId: String(row.riderId ?? ''),
      status: String(row.status ?? 'offered'),
      currency: String(row.currency ?? 'INR'),
      principalPaise,
      feeBps,
      feePaise,
      totalRepayablePaise,
      repaidPaise: Math.max(0, intOr0(row.repaidPaise)),
      outstandingPaise: Math.max(0, intOr0(row.outstandingPaise)),
      installmentCount,
      intervalDays,
      repaymentMethod: String(row.repaymentMethod ?? 'payout_deduction'),
      expiresAt: iso(row.expiresAt) ?? '',
      ...(iso(row.acceptedAt) ? { acceptedAt: iso(row.acceptedAt) } : {}),
      ...(iso(row.repaidAt) ? { repaidAt: iso(row.repaidAt) } : {}),
      ...(iso(row.expiredAt) ? { expiredAt: iso(row.expiredAt) } : {}),
      ...(iso(row.nextInstallmentDueAt) ? { nextInstallmentDueAt: iso(row.nextInstallmentDueAt) } : {}),
      installments,
      repayments,
      quote,
      ...(consent ? { consent } : {}),
      disclosures,
      ...(row.provider ? { provider: String(row.provider) } : {}),
      ...(row.providerReference ? { providerReference: String(row.providerReference) } : {}),
      ...(row.disbursementStatus ? { disbursementStatus: String(row.disbursementStatus) } : {}),
      ...(mandate ? { mandate } : {}),
      live: row.live === true,
      devMode: row.devMode === true,
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
      ...(row.eligibilitySnapshot && Object.keys(row.eligibilitySnapshot).length
        ? { eligibilitySnapshot: row.eligibilitySnapshot }
        : {}),
      ledgerEntryIds:
        row.ledgerEntryIds && typeof row.ledgerEntryIds === 'object' ? row.ledgerEntryIds : {},
      ledgerReconciled: reconciliation.reconciled,
      ...(extra.replayed === true ? { replayed: true } : {}),
      ...(iso(row.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  private providerInfo(env: NodeJS.ProcessEnv): Record<string, any> {
    const selection = this.provider.describe(env);
    return {
      name: selection.provider ?? (selection.selected || 'unconfigured'),
      available: selection.ok === true,
      live: selection.live === true,
      devMode: selection.devMode === true,
    };
  }

  /** GET /rider/rides/advances - eligibility/offer preview + active/history rows. */
  async getOverview(rider: RideRiderPrincipal, options: RideAdvanceOptions = {}): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideAdvanceConfig(env);
    await this.expireStaleOffersForRider(companyId, riderId, now);
    const [riderDoc, compliance, openRows, historyRows, entries, lookbackEarningsPaise] =
      await Promise.all([
        this.loadRider(companyId, riderId),
        this.loadCompliance(companyId, riderId),
        findManyLean(this.advances, { companyId, riderId, open: true }, undefined, {
          sort: { createdAt: -1 },
          limit: 5,
        }),
        findManyLean(this.advances, { companyId, riderId }, undefined, {
          sort: { createdAt: -1 },
          limit: 20,
        }),
        this.advanceLedgerEntries(companyId, riderId),
        this.lookbackEarningsPaise(companyId, riderId, now, config),
      ]);
    const eligibility = evaluateRideAdvanceEligibility({
      rider: riderDoc,
      compliance,
      hasOtherOpenAdvance: openRows.length > 0,
      lookbackEarningsPaise,
      config,
      now,
    });
    const activeRow =
      openRows.find((row: any) => RIDE_ADVANCE_REPAYABLE_STATUSES.includes(row.status)) ??
      openRows.find((row: any) => row.status === 'offered') ??
      null;
    const previewQuote = eligibility.eligible
      ? buildRideAdvanceQuote({ principalPaise: eligibility.maxEligiblePaise, config })
      : undefined;
    const disclosureQuote =
      previewQuote ?? buildRideAdvanceQuote({ principalPaise: config.minAmountPaise, config });
    const disclosures = buildRideAdvanceDisclosures({ quote: disclosureQuote, config });
    return {
      riderId,
      currency: 'INR',
      eligible: eligibility.eligible,
      blockers: eligibility.blockers,
      maxEligiblePaise: eligibility.maxEligiblePaise,
      minAmountPaise: config.minAmountPaise,
      maxAmountPaise: config.maxAmountPaise,
      lookbackEarningsPaise,
      lookbackDays: config.lookbackDays,
      earningsBps: config.earningsBps,
      feeBps: config.feeBps,
      installmentCount: config.installments,
      intervalDays: config.intervalDays,
      offerTtlSeconds: config.offerTtlSeconds,
      disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
      disclosures,
      ...(previewQuote
        ? {
            previewQuote: {
              ...previewQuote,
              intervalDays: config.intervalDays,
            },
          }
        : {}),
      ...(activeRow ? { activeAdvance: this.toDto(activeRow, entries) } : {}),
      advances: historyRows.map((row: any) => this.toDto(row, entries)),
      provider: this.providerInfo(env),
      asOf: now.toISOString(),
    };
  }

  /** GET /rider/rides/advances/:advanceId - single advance with ledger reconciliation. */
  async getAdvance(
    rider: RideRiderPrincipal,
    advanceIdInput: string,
    options: RideAdvanceOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const advanceId = clean(advanceIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    if (!advanceId) throw this.notFound();
    await this.expireStaleOffersForRider(companyId, riderId, now);
    const row = await findOneLean(this.advances, { advanceId, companyId, riderId });
    if (!row) throw this.notFound(advanceId);
    const entries = await this.advanceLedgerEntries(companyId, riderId);
    void env;
    return this.toDto(row, entries);
  }

  /** POST /rider/rides/advances/offer - create (or replay) an offer with locked terms. */
  async createOffer(
    rider: RideRiderPrincipal,
    dto: Record<string, any> = {},
    options: RideAdvanceOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideAdvanceConfig(env);
    const idempotencyKey = clean(options.idempotencyKey);
    if (!idempotencyKey) {
      throw new BadRequestException({
        code: 'RIDE_ADVANCE_INVALID',
        reasonCode: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key is required to create an advance offer',
      });
    }
    const requested = (dto as any)?.amountPaise;
    if (requested !== undefined && requested !== null) {
      const parsed = Number(requested);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException({
          code: 'RIDE_ADVANCE_INVALID',
          reasonCode: 'INVALID_AMOUNT',
          message: 'amountPaise must be a positive integer paise amount',
        });
      }
    }
    await this.expireStaleOffersForRider(companyId, riderId, now);
    const [riderDoc, compliance, openRows, lookbackEarningsPaise] = await Promise.all([
      this.loadRider(companyId, riderId),
      this.loadCompliance(companyId, riderId),
      findManyLean(this.advances, { companyId, riderId, open: true }, undefined, {
        sort: { createdAt: -1 },
        limit: 5,
      }),
      this.lookbackEarningsPaise(companyId, riderId, now, config),
    ]);
    const existingOffer = openRows.find(
      (row: any) => row.status === 'offered' && !isAdvanceOfferExpired(row, now),
    );
    if (existingOffer) {
      const entries = await this.advanceLedgerEntries(companyId, riderId);
      return this.toDto(existingOffer, entries, { replayed: true });
    }
    const blockingOpen = openRows.find((row: any) =>
      RIDE_ADVANCE_REPAYABLE_STATUSES.includes(row.status),
    );
    if (blockingOpen) {
      throw this.conflict(
        'RIDE_ADVANCE_ALREADY_OPEN',
        'ADVANCE_ALREADY_OPEN',
        'An active advance is already open for this pilot',
        { advanceId: blockingOpen.advanceId, status: blockingOpen.status },
      );
    }
    const eligibility = evaluateRideAdvanceEligibility({
      rider: riderDoc,
      compliance,
      hasOtherOpenAdvance: openRows.length > 0,
      lookbackEarningsPaise,
      config,
      now,
    });
    if (!eligibility.eligible) throw advanceNotEligible(eligibility.blockers);
    const principalPaise =
      requested === undefined || requested === null ? eligibility.maxEligiblePaise : Number(requested);
    if (principalPaise > eligibility.maxEligiblePaise) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ADVANCE_AMOUNT_EXCEEDS_ELIGIBILITY',
        reasonCode: 'AMOUNT_EXCEEDS_ELIGIBILITY',
        message: 'Requested amount exceeds your eligible advance limit',
        maxEligiblePaise: eligibility.maxEligiblePaise,
        requestedPaise: principalPaise,
      });
    }
    if (principalPaise < config.minAmountPaise) {
      throw new UnprocessableEntityException({
        code: 'RIDE_ADVANCE_AMOUNT_BELOW_MIN',
        reasonCode: 'AMOUNT_BELOW_MIN',
        message: 'Requested amount is below the minimum advance amount',
        minAmountPaise: config.minAmountPaise,
        requestedPaise: principalPaise,
      });
    }
    const quote = buildRideAdvanceQuote({ principalPaise, config });
    const disclosures = buildRideAdvanceDisclosures({ quote, config });
    const expiresAt = new Date(now.getTime() + config.offerTtlSeconds * 1000);
    const advanceId = deterministicRideAdvanceId({ companyId, riderId, idempotencyKey });
    const doc: Record<string, any> = {
      advanceId,
      companyId,
      riderId,
      status: 'offered',
      open: true,
      currency: 'INR',
      principalPaise: quote.principalPaise,
      feeBps: quote.feeBps,
      feePaise: quote.feePaise,
      totalRepayablePaise: quote.totalRepayablePaise,
      repaidPaise: 0,
      outstandingPaise: quote.totalRepayablePaise,
      installmentCount: quote.installmentCount,
      intervalDays: config.intervalDays,
      repaymentMethod: 'payout_deduction',
      expiresAt,
      installments: [],
      repayments: [],
      consent: {},
      disclosures,
      eligibilitySnapshot: {
        ...eligibility,
        offeredAt: now.toISOString(),
        requestedAmountPaise: requested === undefined || requested === null ? null : principalPaise,
        lookbackDays: config.lookbackDays,
        installmentAmountsPaise: quote.installmentAmountsPaise,
      },
      ledgerEntryIds: {},
      live: false,
      devMode: false,
      version: 0,
    };
    let row: any;
    try {
      row = await createDoc(this.advances, doc);
    } catch (error: any) {
      if (error?.code === 11000) {
        const duplicate = await findOneLean(this.advances, { advanceId, companyId, riderId });
        if (duplicate) return this.toDto(duplicate, [], { replayed: true });
        throw this.conflict(
          'RIDE_ADVANCE_ALREADY_OPEN',
          'ADVANCE_ALREADY_OPEN',
          'An advance offer or active advance is already open',
        );
      }
      throw error;
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: RIDE_ADVANCE_AUDIT_ACTIONS.offered,
      entity: 'rides.riderAdvance',
      entityId: advanceId,
      after: {
        advanceId,
        riderId,
        principalPaise: quote.principalPaise,
        feePaise: quote.feePaise,
        totalRepayablePaise: quote.totalRepayablePaise,
        expiresAt: expiresAt.toISOString(),
        disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
      },
    });
    await dispatchNotificationBestEffort(this.notifications, {
      companyId,
      audience: 'captain',
      principalId: riderId,
      event: 'advance.offer',
      data: {
        advanceId,
        principalPaise: quote.principalPaise,
        feePaise: quote.feePaise,
        totalRepayablePaise: quote.totalRepayablePaise,
        expiresAt: expiresAt.toISOString(),
      },
      dedupeKey: `advance:${advanceId}:offer`,
      now,
      env,
    });
    return this.toDto(row, []);
  }

  /**
   * POST /rider/rides/advances/:advanceId/accept.
   * Consent is validated before claiming. The provider disburses only after
   * an atomic claim lock succeeds; ledger entries, schedule and activation are
   * persisted together on success. Failure releases the lock with no state
   * change or ledger entry.
   */
  async acceptOffer(
    rider: RideRiderPrincipal,
    advanceIdInput: string,
    dto: Record<string, any> = {},
    options: RideAdvanceOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideAdvanceConfig(env);
    const advanceId = clean(advanceIdInput);
    if (!advanceId) throw this.notFound();
    const row = await findOneLean(this.advances, { advanceId, companyId, riderId });
    if (!row) throw this.notFound(advanceId);
    if (row.status === 'offered' && isAdvanceOfferExpired(row, now)) {
      await this.expireStaleOffersForRider(companyId, riderId, now);
      throw new GoneException({
        code: 'RIDE_ADVANCE_OFFER_EXPIRED',
        reasonCode: 'OFFER_EXPIRED',
        message: 'This advance offer has expired; request a new offer',
        advanceId,
      });
    }
    if (row.status === 'expired') {
      throw new GoneException({
        code: 'RIDE_ADVANCE_OFFER_EXPIRED',
        reasonCode: 'OFFER_EXPIRED',
        message: 'This advance offer has expired; request a new offer',
        advanceId,
      });
    }
    if (row.status === 'active' || row.status === 'overdue' || row.status === 'repaid') {
      throw this.conflict(
        'RIDE_ADVANCE_ALREADY_ACCEPTED',
        'ALREADY_ACCEPTED',
        'This advance has already been accepted',
        { advanceId },
      );
    }
    if (row.status !== 'offered') {
      throw this.conflict(
        'RIDE_ADVANCE_NOT_OFFERED',
        'NOT_OFFERED',
        'Advance is not in an offered state',
        { advanceId },
      );
    }
    const consent = normalizeRideAdvanceConsent(dto, now);
    if (
      clean((dto as any)?.disclosureVersion) &&
      clean((dto as any).disclosureVersion) !== RIDE_ADVANCE_DISCLOSURE_VERSION
    ) {
      throw this.conflict(
        'RIDE_ADVANCE_DISCLOSURE_VERSION_MISMATCH',
        'DISCLOSURE_VERSION_MISMATCH',
        'Disclosure version is outdated; review the current terms before accepting',
        { currentVersion: RIDE_ADVANCE_DISCLOSURE_VERSION },
      );
    }
    const repaymentMethod = normalizeRideAdvanceRepaymentMethod((dto as any)?.repaymentMethod);
    const acceptToken = createHash('sha256')
      .update(`${advanceId}|${riderId}|${now.getTime()}|${row.version ?? 0}`)
      .digest('hex')
      .slice(0, 24);
    const claimed = await findOneAndUpdateLean(
      this.advances,
      {
        advanceId,
        companyId,
        riderId,
        status: 'offered',
        expiresAt: { $gt: now },
        $or: [
          { acceptLockExpiresAt: { $exists: false } },
          { acceptLockExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          acceptLockToken: acceptToken,
          acceptLockExpiresAt: new Date(now.getTime() + 60_000),
        },
        $inc: { version: 1 },
      },
    );
    if (!claimed) {
      const latest = await findOneLean(this.advances, { advanceId, companyId, riderId });
      if (latest && (latest.status === 'active' || latest.status === 'overdue' || latest.status === 'repaid')) {
        throw this.conflict(
          'RIDE_ADVANCE_ALREADY_ACCEPTED',
          'ALREADY_ACCEPTED',
          'This advance has already been accepted',
          { advanceId },
        );
      }
      if (latest?.acceptLockExpiresAt && timeOf(latest.acceptLockExpiresAt, 0) > now.getTime()) {
        throw this.conflict(
          'RIDE_ADVANCE_ACCEPT_IN_PROGRESS',
          'ACCEPT_IN_PROGRESS',
          'This advance offer is already being accepted',
          { advanceId },
        );
      }
      throw new GoneException({
        code: 'RIDE_ADVANCE_OFFER_EXPIRED',
        reasonCode: 'OFFER_EXPIRED',
        message: 'This advance offer has expired; request a new offer',
        advanceId,
      });
    }

    let activation: {
      mandate?: Record<string, any>;
      disbursement: any;
      disbursementEntryId: string;
      payoutEntryId: string;
    };
    try {
      const [riderDoc, compliance, otherOpen, lookbackEarningsPaise] = await Promise.all([
        this.loadRider(companyId, riderId),
        this.loadCompliance(companyId, riderId),
        findManyLean(this.advances, {
          companyId,
          riderId,
          open: true,
          advanceId: { $ne: advanceId },
        }),
        this.lookbackEarningsPaise(companyId, riderId, now, config),
      ]);
      const eligibility = evaluateRideAdvanceEligibility({
        rider: riderDoc,
        compliance,
        hasOtherOpenAdvance: otherOpen.length > 0,
        lookbackEarningsPaise,
        config,
        now,
      });
      if (!eligibility.eligible) {
        throw advanceNotEligible(eligibility.blockers);
      }
      if (intOr0(row.principalPaise) > eligibility.maxEligiblePaise) {
        throw new UnprocessableEntityException({
          code: 'RIDE_ADVANCE_AMOUNT_EXCEEDS_ELIGIBILITY',
          reasonCode: 'AMOUNT_EXCEEDS_CURRENT_ELIGIBILITY',
          message: 'Your current earnings make this advance amount ineligible; request a new offer',
          maxEligiblePaise: eligibility.maxEligiblePaise,
          requestedPaise: intOr0(row.principalPaise),
        });
      }

      let mandate: Record<string, any> | undefined;
      if (repaymentMethod === 'upi_mandate') {
        const setup = await this.provider.setupMandate({
          companyId,
          riderId,
          advanceId,
          maxAmountPaise: intOr0(row.totalRepayablePaise),
          idempotencyKey: `advance_mandate:${advanceId}:${riderId}`,
          env,
          now,
        });
        mandate = {
          provider: setup.provider,
          providerReference: setup.providerReference,
          status: setup.status,
          live: setup.live === true,
          devMode: setup.devMode === true,
          createdAt: now.toISOString(),
        };
      }
      const disbursement = await this.provider.disburseAdvance({
        companyId,
        riderId,
        advanceId,
        principalPaise: intOr0(row.principalPaise),
        repaymentMethod,
        idempotencyKey: `advance_disburse:${advanceId}:${riderId}`,
        env,
        now,
      });
      if (disbursement.status !== 'disbursed') {
        throw new UnprocessableEntityException({
          code: 'RIDE_ADVANCE_DISBURSEMENT_FAILED',
          reasonCode: 'DISBURSEMENT_NOT_CONFIRMED',
          message: 'Lending partner did not confirm disbursement',
        });
      }
      const disbursementPosting = await this.ledger.postEntry({
        companyId,
        riderId,
        type: 'advance_disbursement',
        amountPaise: intOr0(row.principalPaise),
        referenceType: 'advance',
        referenceId: advanceId,
        description: `Advance principal credited (${disbursement.provider})`,
        occurredAt: now,
        createdBy: riderId,
        metadata: {
          advanceId,
          provider: disbursement.provider,
          providerReference: disbursement.providerReference,
          repaymentMethod,
        },
        now,
      });
      const payoutPosting = await this.ledger.postEntry({
        companyId,
        riderId,
        type: 'payout',
        amountPaise: -intOr0(row.principalPaise),
        referenceType: 'advance',
        referenceId: advanceId,
        description: 'Advance principal disbursed to pilot account',
        occurredAt: now,
        createdBy: riderId,
        metadata: {
          advanceId,
          purpose: 'advance_disbursement',
          provider: disbursement.provider,
          providerReference: disbursement.providerReference,
        },
        now,
      });
      activation = {
        ...(mandate ? { mandate } : {}),
        disbursement,
        disbursementEntryId: String(disbursementPosting.entry?.entryId ?? ''),
        payoutEntryId: String(payoutPosting.entry?.entryId ?? ''),
      };
    } catch (error) {
      await this.releaseAcceptLock(advanceId, acceptToken);
      throw error;
    }

    const schedule = buildRideAdvanceSchedule({
      advanceId,
      quote: {
        totalRepayablePaise: intOr0(row.totalRepayablePaise),
        installmentCount: Math.max(1, intOr0(row.installmentCount)),
      },
      acceptedAt: now,
      intervalDays: Math.max(1, intOr0(row.intervalDays) || config.intervalDays),
    });
    const firstDueAt = schedule[0]?.dueAt as Date | undefined;
    const set: Record<string, any> = {
      status: 'active',
      open: true,
      acceptedAt: now,
      repaymentMethod,
      consent: {
        granted: true,
        disclosureVersion: consent.disclosureVersion,
        acceptedAt: consent.acceptedAt,
      },
      installments: schedule,
      ...(firstDueAt ? { nextInstallmentDueAt: firstDueAt } : {}),
      provider: activation.disbursement.provider,
      providerReference: activation.disbursement.providerReference,
      disbursementStatus: activation.disbursement.status,
      live: activation.disbursement.live === true,
      devMode: activation.disbursement.devMode === true,
      disclosure: activation.disbursement.disclosure,
      ledgerEntryIds: {
        disbursementEntryId: activation.disbursementEntryId,
        payoutEntryId: activation.payoutEntryId,
      },
      ...(activation.mandate ? { mandate: activation.mandate } : {}),
    };
    const updated = await findOneAndUpdateLean(
      this.advances,
      { advanceId, companyId, riderId, acceptLockToken: acceptToken },
      {
        $set: set,
        $unset: { acceptLockToken: 1, acceptLockExpiresAt: 1 },
        $inc: { version: 1 },
      },
    );
    const finalRow =
      updated ?? (await findOneLean(this.advances, { advanceId, companyId, riderId }));
    const entries = await this.advanceLedgerEntries(companyId, riderId);
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: RIDE_ADVANCE_AUDIT_ACTIONS.accepted,
      entity: 'rides.riderAdvance',
      entityId: advanceId,
      after: {
        advanceId,
        riderId,
        status: 'active',
        principalPaise: intOr0(row.principalPaise),
        totalRepayablePaise: intOr0(row.totalRepayablePaise),
        repaymentMethod,
        provider: activation.disbursement.provider,
        providerReference: activation.disbursement.providerReference,
        disclosureVersion: consent.disclosureVersion,
        ledgerEntryIds: set.ledgerEntryIds,
      },
    });
    return this.toDto(finalRow, entries);
  }

  /**
   * Attempt one installment collection on the selected rail.
   * - payout_deduction requires sufficient settled payable; posts an
   *   `advance_repayment` debit.
   * - upi_mandate calls the partner collection endpoint; on success posts the
   *   `advance_repayment` debit plus a neutral `adjustment` credit so the
   *   rider's earnings payable balance is unchanged.
   */
  async attemptRepayment(
    rowInput: any,
    installment: Record<string, any>,
    rail: RideAdvanceRepaymentMethod,
    now: Date,
    env: NodeJS.ProcessEnv,
    config: RideAdvanceConfig,
    options: { auto?: boolean } = {},
  ): Promise<RideAdvanceRepaymentOutcome> {
    const companyId = clean(rowInput.companyId);
    const riderId = clean(rowInput.riderId);
    const advanceId = clean(rowInput.advanceId);
    const installmentId = clean(installment?.installmentId);
    const amountPaise = intOr0(installment?.amountPaise);
    if (!companyId || !riderId || !advanceId || !installmentId) {
      throw new BadRequestException({
        code: 'RIDE_ADVANCE_INVALID',
        reasonCode: 'INSTALLMENT_INVALID',
        message: 'Installment is incomplete',
      });
    }
    if (amountPaise <= 0) {
      throw new BadRequestException({
        code: 'RIDE_ADVANCE_INVALID',
        reasonCode: 'INSTALLMENT_AMOUNT_INVALID',
        message: 'Installment amount must be a positive paise amount',
      });
    }
    let row = rowInput;
    if (rail === 'payout_deduction') {
      const balance = await this.ledger.getBalance(companyId, riderId);
      const availablePaise = Math.max(0, intOr0(balance?.payablePaise));
      if (availablePaise < amountPaise) {
        if (options.auto) {
          const updated = await this.recordInstallmentFailure(
            row,
            installmentId,
            rail,
            'INSUFFICIENT_PAYABLE_BALANCE',
            now,
            config.maxCollectionAttempts,
          );
          row = updated;
        }
        return {
          ok: false,
          outcome: 'insufficient_balance',
          row,
          availablePaise,
          requiredPaise: amountPaise,
          failureReason: 'INSUFFICIENT_PAYABLE_BALANCE',
        };
      }
      const posted = await this.ledger.postEntry({
        companyId,
        riderId,
        type: 'advance_repayment',
        amountPaise: -amountPaise,
        referenceType: 'advance',
        referenceId: `${advanceId}:${installmentId}`,
        description: `Advance installment ${intOr0(installment.sequence)}/${intOr0(row.installmentCount)} repaid from earnings balance`,
        occurredAt: now,
        createdBy: riderId,
        metadata: {
          advanceId,
          installmentId,
          rail: 'payout_deduction',
          source: options.auto ? 'auto_collection' : 'captain_repayment',
        },
        now,
      });
      const ledgerEntryId = String(posted.entry?.entryId ?? '');
      const recorded = await this.recordInstallmentPayment({
        row,
        installmentId,
        rail: 'payout_deduction',
        ledgerEntryId,
        now,
      });
      return {
        ok: true,
        outcome: recorded.replayed ? 'already_paid' : 'paid',
        row: recorded.row,
      };
    }

    // UPI mandate collection.
    let mandate: Record<string, any> | undefined =
      row?.mandate && row.mandate.status === 'active' && row.mandate.providerReference
        ? row.mandate
        : undefined;
    if (!mandate) {
      const setup = await this.provider.setupMandate({
        companyId,
        riderId,
        advanceId,
        maxAmountPaise: Math.max(amountPaise, intOr0(row.totalRepayablePaise)),
        idempotencyKey: `advance_mandate:${advanceId}:${riderId}`,
        env,
        now,
      });
      mandate = {
        provider: setup.provider,
        providerReference: setup.providerReference,
        status: setup.status,
        live: setup.live === true,
        devMode: setup.devMode === true,
        createdAt: now.toISOString(),
      };
      await findOneAndUpdateLean(
        this.advances,
        { advanceId, companyId, riderId },
        { $set: { mandate }, $inc: { version: 1 } },
      );
      row = (await findOneLean(this.advances, { advanceId, companyId, riderId })) ?? {
        ...row,
        mandate,
      };
    }
    const collection = await this.provider.collectRepayment({
      companyId,
      riderId,
      advanceId,
      installmentId,
      amountPaise,
      repaymentMethod: 'upi_mandate',
      mandateReference: String(mandate.providerReference),
      idempotencyKey: `advance_repay:${advanceId}:${installmentId}`,
      env,
      now,
    });
    if (collection.status !== 'collected') {
      const failureReason = clean(collection.failureReason) || 'MANDATE_COLLECTION_FAILED';
      const updated = await this.recordInstallmentFailure(
        row,
        installmentId,
        'upi_mandate',
        failureReason,
        now,
        config.maxCollectionAttempts,
      );
      return {
        ok: false,
        outcome: 'provider_failed',
        row: updated,
        failureReason,
      };
    }
    const referenceId = `${advanceId}:${installmentId}`;
    const posted = await this.ledger.postEntry({
      companyId,
      riderId,
      type: 'advance_repayment',
      amountPaise: -amountPaise,
      referenceType: 'advance',
      referenceId,
      description: `Advance installment ${intOr0(installment.sequence)}/${intOr0(row.installmentCount)} collected via UPI mandate`,
      occurredAt: now,
      createdBy: riderId,
      metadata: {
        advanceId,
        installmentId,
        rail: 'upi_mandate',
        provider: collection.provider,
        providerReference: collection.providerReference,
        source: options.auto ? 'auto_collection' : 'captain_repayment',
      },
      now,
    });
    let offsetEntryId: string | undefined;
    const offset = await this.ledger.postEntry({
      companyId,
      riderId,
      type: 'adjustment',
      amountPaise: amountPaise,
      referenceType: 'advance',
      referenceId,
      description: 'External UPI mandate repayment received; earnings balance neutral',
      occurredAt: now,
      createdBy: riderId,
      metadata: {
        advanceId,
        installmentId,
        rail: 'upi_mandate',
        offsetFor: 'advance_repayment',
      },
      now,
    });
    offsetEntryId = String(offset.entry?.entryId ?? '');
    const recorded = await this.recordInstallmentPayment({
      row,
      installmentId,
      rail: 'upi_mandate',
      providerReference: collection.providerReference,
      ledgerEntryId: String(posted.entry?.entryId ?? ''),
      ledgerOffsetEntryId: offsetEntryId,
      now,
    });
    return {
      ok: true,
      outcome: recorded.replayed ? 'already_paid' : 'paid',
      row: recorded.row,
    };
  }

  private async recordInstallmentPayment(input: {
    row: any;
    installmentId: string;
    rail: RideAdvanceRepaymentMethod;
    providerReference?: string;
    ledgerEntryId: string;
    ledgerOffsetEntryId?: string;
    now: Date;
  }): Promise<{ row: any; replayed: boolean }> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const fresh = await findOneLean(this.advances, {
        advanceId: input.row.advanceId,
        companyId: input.row.companyId,
        riderId: input.row.riderId,
      });
      if (!fresh) throw this.notFound(String(input.row.advanceId));
      const installments = (Array.isArray(fresh.installments) ? fresh.installments : []).map(
        (item: any) => ({ ...item }),
      );
      const target = installments.find((item: any) => item.installmentId === input.installmentId);
      if (!target) {
        throw new NotFoundException({
          code: 'RIDE_ADVANCE_INSTALLMENT_NOT_FOUND',
          message: 'Advance installment not found',
          installmentId: input.installmentId,
        });
      }
      if (target.status === 'paid') return { row: fresh, replayed: true };
      target.status = 'paid';
      target.paidAt = input.now;
      target.rail = input.rail;
      target.attempts = Math.max(0, intOr0(target.attempts)) + 1;
      target.lastAttemptAt = input.now;
      target.ledgerEntryId = input.ledgerEntryId;
      if (input.providerReference) target.providerReference = input.providerReference;
      delete target.failureReason;
      const sorted = [...installments].sort((a: any, b: any) => intOr0(a.sequence) - intOr0(b.sequence));
      const total = Math.max(0, intOr0(fresh.totalRepayablePaise));
      const paidSum = sorted
        .filter((item: any) => item.status === 'paid')
        .reduce((sum: number, item: any) => sum + Math.max(0, intOr0(item.amountPaise)), 0);
      const repaidPaise = Math.min(total, paidSum);
      const outstandingPaise = Math.max(0, total - repaidPaise);
      const repayments = (Array.isArray(fresh.repayments) ? fresh.repayments : []).map((item: any) => ({
        ...item,
      }));
      const repaymentId = computeAdvanceRepaymentId(fresh.advanceId, target.installmentId);
      if (!repayments.some((item: any) => item.repaymentId === repaymentId)) {
        repayments.push({
          repaymentId,
          installmentId: target.installmentId,
          amountPaise: Math.max(0, intOr0(target.amountPaise)),
          rail: input.rail,
          ...(input.providerReference ? { providerReference: input.providerReference } : {}),
          ledgerEntryId: input.ledgerEntryId,
          ...(input.ledgerOffsetEntryId ? { ledgerOffsetEntryId: input.ledgerOffsetEntryId } : {}),
          paidAt: input.now,
        });
      }
      const next = nextUnpaidAdvanceInstallment({ installments: sorted });
      const anyOverdue = sorted.some((item: any) => {
        if (item.status === 'paid') return false;
        return (
          item.status === 'overdue' ||
          item.status === 'failed' ||
          timeOf(item.dueAt, Number.MAX_SAFE_INTEGER) <= input.now.getTime()
        );
      });
      let status = String(fresh.status);
      if (outstandingPaise <= 0) status = 'repaid';
      else if (fresh.status === 'active' || fresh.status === 'overdue') {
        status = anyOverdue ? 'overdue' : 'active';
      }
      const set: Record<string, any> = {
        installments: sorted,
        repayments,
        repaidPaise,
        outstandingPaise,
        status,
        open: outstandingPaise > 0,
      };
      const unset: Record<string, 1> = {};
      if (next) set.nextInstallmentDueAt = next.dueAt;
      else unset.nextInstallmentDueAt = 1;
      if (outstandingPaise <= 0) set.repaidAt = input.now;
      const update: Record<string, any> = {
        $set: set,
        $inc: { version: 1 },
      };
      if (Object.keys(unset).length) update.$unset = unset;
      const updated = await findOneAndUpdateLean(
        this.advances,
        {
          advanceId: fresh.advanceId,
          companyId: fresh.companyId,
          riderId: fresh.riderId,
          version: intOr0(fresh.version),
        },
        update,
      );
      if (updated) {
        await this.writeAudit({
          companyId: fresh.companyId,
          actorId: fresh.riderId,
          action:
            outstandingPaise <= 0
              ? RIDE_ADVANCE_AUDIT_ACTIONS.repaid
              : RIDE_ADVANCE_AUDIT_ACTIONS.installmentPaid,
          entity: 'rides.riderAdvance',
          entityId: fresh.advanceId,
          after: {
            advanceId: fresh.advanceId,
            installmentId: target.installmentId,
            amountPaise: intOr0(target.amountPaise),
            rail: input.rail,
            ledgerEntryId: input.ledgerEntryId,
            repaidPaise,
            outstandingPaise,
            status,
            open: outstandingPaise > 0,
          },
        });
        return { row: updated, replayed: false };
      }
    }
    throw this.conflict(
      'RIDE_ADVANCE_CONCURRENT_UPDATE',
      'CONCURRENT_UPDATE',
      'Advance was updated concurrently; retry the repayment',
    );
  }

  private async recordInstallmentFailure(
    rowInput: any,
    installmentId: string,
    rail: RideAdvanceRepaymentMethod,
    failureReason: string,
    now: Date,
    maxAttempts: number,
  ): Promise<any> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const fresh = await findOneLean(this.advances, {
        advanceId: rowInput.advanceId,
        companyId: rowInput.companyId,
        riderId: rowInput.riderId,
      });
      if (!fresh) return rowInput;
      const installments = (Array.isArray(fresh.installments) ? fresh.installments : []).map(
        (item: any) => ({ ...item }),
      );
      const target = installments.find((item: any) => item.installmentId === installmentId);
      if (!target || target.status === 'paid') return fresh;
      const attempts = Math.max(0, intOr0(target.attempts)) + 1;
      target.attempts = attempts;
      target.lastAttemptAt = now;
      target.failureReason = failureReason.slice(0, 200);
      const due = timeOf(target.dueAt, Number.MAX_SAFE_INTEGER) <= now.getTime();
      if (rail === 'upi_mandate' && attempts >= maxAttempts) target.status = 'failed';
      else if (due || target.status === 'overdue') target.status = 'overdue';
      const sorted = [...installments].sort((a: any, b: any) => intOr0(a.sequence) - intOr0(b.sequence));
      const anyOverdue = sorted.some((item: any) => {
        if (item.status === 'paid') return false;
        return (
          item.status === 'overdue' ||
          item.status === 'failed' ||
          timeOf(item.dueAt, Number.MAX_SAFE_INTEGER) <= now.getTime()
        );
      });
      const status =
        fresh.status === 'active' || fresh.status === 'overdue'
          ? anyOverdue
            ? 'overdue'
            : 'active'
          : String(fresh.status);
      const updated = await findOneAndUpdateLean(
        this.advances,
        {
          advanceId: fresh.advanceId,
          companyId: fresh.companyId,
          riderId: fresh.riderId,
          version: intOr0(fresh.version),
        },
        {
          $set: {
            installments: sorted,
            status,
            ...(fresh.nextInstallmentDueAt ? {} : { nextInstallmentDueAt: target.dueAt }),
          },
          $inc: { version: 1 },
        },
      );
      if (updated) {
        await this.writeAudit({
          companyId: fresh.companyId,
          actorId: fresh.riderId,
          action: RIDE_ADVANCE_AUDIT_ACTIONS.collectionFailed,
          entity: 'rides.riderAdvance',
          entityId: fresh.advanceId,
          after: {
            advanceId: fresh.advanceId,
            installmentId,
            rail,
            attempts,
            failureReason: target.failureReason,
            installmentStatus: target.status,
            status,
          },
        });
        return updated;
      }
    }
    return rowInput;
  }

  /**
   * POST /rider/rides/advances/:advanceId/repay.
   * Manually repays the next unpaid installment (or a specific unpaid
   * installment) using the stored rail or an explicit rail override.
   */
  async repayInstallment(
    rider: RideRiderPrincipal,
    advanceIdInput: string,
    dto: Record<string, any> = {},
    options: RideAdvanceOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideAdvanceConfig(env);
    const advanceId = clean(advanceIdInput);
    if (!advanceId) throw this.notFound();
    const row = await findOneLean(this.advances, { advanceId, companyId, riderId });
    if (!row) throw this.notFound(advanceId);
    if (row.status === 'offered' || row.status === 'expired') {
      throw this.conflict(
        'RIDE_ADVANCE_NOT_ACTIVE',
        'ADVANCE_NOT_ACTIVE',
        'Accept the advance offer before repaying',
        { advanceId, status: row.status },
      );
    }
    if (row.status === 'repaid') {
      throw this.conflict(
        'RIDE_ADVANCE_ALREADY_REPAID',
        'ALREADY_REPAID',
        'This advance is already fully repaid',
        { advanceId },
      );
    }
    if (!RIDE_ADVANCE_REPAYABLE_STATUSES.includes(row.status as RideAdvanceStatus)) {
      throw this.conflict(
        'RIDE_ADVANCE_NOT_REPAYABLE',
        'NOT_REPAYABLE',
        'Advance is not repayable in its current state',
        { advanceId, status: row.status },
      );
    }
    const installments = [...(Array.isArray(row.installments) ? row.installments : [])].sort(
      (a: any, b: any) => intOr0(a.sequence) - intOr0(b.sequence),
    );
    const requestedId = clean((dto as any)?.installmentId);
    let target: any;
    if (requestedId) {
      target = installments.find((item: any) => item.installmentId === requestedId);
      if (!target) {
        throw new NotFoundException({
          code: 'RIDE_ADVANCE_INSTALLMENT_NOT_FOUND',
          message: 'Advance installment not found',
          installmentId: requestedId,
        });
      }
    } else {
      target = nextUnpaidAdvanceInstallment({ installments });
    }
    if (!target) {
      throw this.conflict(
        'RIDE_ADVANCE_ALREADY_REPAID',
        'NO_UNPAID_INSTALLMENT',
        'No unpaid installment remains on this advance',
        { advanceId },
      );
    }
    if (target.status === 'paid') {
      throw this.conflict(
        'RIDE_ADVANCE_INSTALLMENT_ALREADY_PAID',
        'INSTALLMENT_ALREADY_PAID',
        'This installment is already paid',
        { advanceId, installmentId: target.installmentId },
      );
    }
    const rail = normalizeRideAdvanceRepaymentMethod(
      (dto as any)?.rail,
      (row.repaymentMethod as RideAdvanceRepaymentMethod) || 'payout_deduction',
    );
    const result = await this.attemptRepayment(row, target, rail, now, env, config, {
      auto: false,
    });
    if (!result.ok) {
      if (result.outcome === 'insufficient_balance') {
        throw new UnprocessableEntityException({
          code: 'RIDE_ADVANCE_INSUFFICIENT_BALANCE',
          reasonCode: 'INSUFFICIENT_PAYABLE_BALANCE',
          message:
            'Settled earnings balance is insufficient for this installment; use UPI mandate or retry after more earnings settle.',
          advanceId,
          installmentId: target.installmentId,
          availablePaise: result.availablePaise ?? 0,
          requiredPaise: result.requiredPaise ?? intOr0(target.amountPaise),
        });
      }
      throw new UnprocessableEntityException({
        code: 'RIDE_ADVANCE_REPAYMENT_FAILED',
        reasonCode: result.failureReason || 'COLLECTION_FAILED',
        message: 'Repayment collection failed; no money moved and the installment remains due',
        advanceId,
        installmentId: target.installmentId,
      });
    }
    const entries = await this.advanceLedgerEntries(companyId, riderId);
    return {
      ...this.toDto(result.row, entries),
      ...(result.outcome === 'already_paid' ? { replayed: true } : {}),
    };
  }

  /**
   * Background ticker: expire stale offers, then attempt due installments for
   * active/overdue advances using their chosen repayment rail. Failures are
   * recorded with bounded UPI-mandate retries; payout deduction keeps retrying
   * as settled earnings become available. Never throws.
   */
  async runDueCollection(
    nowInput: Date = new Date(),
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{ expiredOffers: number; checked: number; collected: number; failed: number }> {
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime()) ? nowInput : new Date();
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.advances, env)) {
      return { expiredOffers: 0, checked: 0, collected: 0, failed: 0 };
    }
    const config = resolveRideAdvanceConfig(env);
    let expiredOffers = 0;
    try {
      expiredOffers = await updateManyModel(
        this.advances,
        { status: 'offered', expiresAt: { $lte: now } },
        { $set: { status: 'expired', open: false, expiredAt: now }, $inc: { version: 1 } },
      );
    } catch {
      expiredOffers = 0;
    }
    const dueRows = await findManyLean(
      this.advances,
      {
        status: { $in: ['active', 'overdue'] },
        nextInstallmentDueAt: { $lte: now },
      },
      undefined,
      { limit: 100 },
    );
    let checked = 0;
    let collected = 0;
    let failed = 0;
    for (const row of dueRows) {
      const installment = nextUnpaidAdvanceInstallment(row);
      if (!installment) continue;
      if (installment.status === 'failed') continue;
      if (timeOf(installment.dueAt, Number.MAX_SAFE_INTEGER) > now.getTime()) continue;
      checked += 1;
      const installmentNumber = intOr0(installment.sequence) || 1;
      await dispatchNotificationBestEffort(this.notifications, {
        companyId: String(row.companyId ?? ''),
        audience: 'captain',
        principalId: String(row.riderId ?? ''),
        event: 'advance.repayment_due',
        data: {
          advanceId: String(row.advanceId ?? ''),
          installmentNumber,
          amountPaise: intOr0(installment.amountPaise),
        },
        dedupeKey: `advance:${String(row.advanceId ?? '')}:repayment_due:${installmentNumber}`,
        now,
        env,
      });
      try {
        const rail = normalizeRideAdvanceRepaymentMethod(
          row.repaymentMethod,
          'payout_deduction',
        );
        const result = await this.attemptRepayment(row, installment, rail, now, env, config, {
          auto: true,
        });
        if (result.ok) collected += 1;
        else failed += 1;
      } catch (error: any) {
        failed += 1;
        this.logger.warn(
          `advance ${row.advanceId} installment ${installment.installmentId} collection error: ${
            error?.message ?? error
          }`,
        );
      }
    }
    return { expiredOffers, checked, collected, failed };
  }
}

export function advanceOpenStatuses(): RideAdvanceStatus[] {
  return [...RIDE_ADVANCE_OPEN_STATUSES];
}
