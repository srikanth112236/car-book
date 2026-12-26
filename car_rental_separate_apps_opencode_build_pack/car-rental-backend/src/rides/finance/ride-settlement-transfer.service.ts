import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_SPEEDS,
  RIDE_SETTLEMENT_MODES,
  type RidePaymentMode,
  type RidePayoutSpeed,
  type RideSettlementMode,
} from '../contracts/ride-domain';
import type {
  RideSettlementQueryDto,
  RideSettlementReconcileRequestDto,
} from '../contracts/admin-ride.dto';
import { RideComplianceService } from '../compliance/ride-compliance.service';
import {
  evaluateRideRollingOnlinePolicy,
  resolveRideOnlinePolicyConfig,
} from '../compliance/rider-compliance.rules';
import { Ride } from '../rides/schemas/ride.schema';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RIDE_LEDGER_REFERENCE_TYPES } from './mobility-ledger.rules';
import { MobilityLedgerEntry } from './schemas/mobility-ledger-entry.schema';
import { RideLinkedAccountService } from './ride-linked-account.service';
import { RidesPayoutProviderService, payoutProviderUnavailable } from './ride-payout-provider';
import { resolveRideSettlementMode } from './ride-payment.rules';
import { resolveRideZoneLaunchConfigFromRide } from './ride-launch-gating.rules';
import {
  RIDE_PAYOUT_POLICY_INVALID,
  evaluateRidePayoutSpeedQuote,
  isRideFreeInstantConsumedStatus,
  normalizeRidePayoutSpeed,
  resolveRideIstDayBounds,
  resolveRideProviderTransferPaise,
  type RidePayoutSpeedQuote,
} from './ride-payout-policy.rules';
import {
  RIDE_SETTLEMENT_TRANSFER_INVALID,
  RIDE_SETTLEMENT_TRANSFER_NOT_FOUND,
  assertRideTransferSettlementGate,
  buildRideSettlementReconciliation,
  canApplyRideTransferProviderStatus,
  decideRideTransferReversal,
  deriveRideSettlementExceptions,
  evaluateRideTransferRetry,
  normalizeRideSettlementTransferStatus,
  normalizeRideTransferProviderStatus,
  planRideSettlementTransfer,
  resolveRideTransferReleaseEvidence,
  rideTransferStatusFromWebhookKind,
  type RideSettlementExceptionShape,
  type RideSettlementTransferLike,
  type RideTransferProviderStatus,
} from './ride-settlement-transfer.rules';
import { RideFinancial } from './schemas/ride-financial.schema';
import { resolveRidePilotSettlementGate } from './ride-nsf-settlement.rules';
import {
  RideSettlementTransfer,
  type RideSettlementTransferDocument,
} from './schemas/ride-settlement-transfer.schema';

/**
 * Local Rides settlement transfer service (Phase 5.3).
 *
 * - On online/company_qr capture, builds the deterministic split transfer from
 *   the immutable financial snapshot + prior dues (Phase 5.2 rules) and creates
 *   it `on_hold` at the payout/Route provider only after linked-account
 *   readiness + settlement gate pass (fail closed otherwise; the transfer row
 *   records the blocked reason for ops exceptions).
 * - Releases `on_hold` transfers only after verified drop OTP or completion
 *   evidence; failed/ambiguous releases are never retried blindly — the
 *   provider transfer status is queried first and reconciled.
 * - Verified transfer webhooks advance state idempotently (dedupe by event id)
 *   and post the `settlement_payout` ledger debit once when paid.
 * - Cancellation/refund/dispute paths cancel un-paid transfers and reverse
 *   paid transfers (provider reverse + ledger reversal); partial refunds after
 *   a paid transfer are surfaced as admin exceptions instead of guessed.
 */

export interface RideSettlementTransferOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSettlementCaptureInput {
  companyId: string;
  rideId: string;
  riderId?: string;
  financial: Record<string, any>;
  duesPaise?: number;
  paymentMode?: RidePaymentMode | string;
  paymentId?: string;
  /** Rider-selected payout speed (Phase 5.4); defaults to free `standard`. */
  payoutSpeed?: RidePayoutSpeed | string | null;
  ride?: Record<string, any> | null;
  completionVerified?: boolean;
  dropOtpVerifiedAt?: Date | string | null;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSettlementCaptureResult {
  status: 'created' | 'replayed' | 'not_required' | 'blocked' | 'failed';
  transfer?: any;
  reason?: string;
  released?: boolean;
  releaseStatus?: string;
  releaseReason?: string;
}

export interface RideSettlementReleaseInput {
  companyId?: string;
  transferId?: string;
  rideId?: string;
  completionVerified?: boolean;
  dropOtpVerifiedAt?: Date | string | null;
  ride?: Record<string, any> | null;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSettlementReverseInput {
  companyId: string;
  rideId: string;
  refundPaise?: number;
  paidPaise?: number;
  cancelled?: boolean;
  reason: string;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSettlementWebhookInput {
  companyId?: string;
  rideId?: string;
  transferId?: string;
  providerReference?: string;
  eventId?: string;
  eventType?: string;
  eventKind?: string;
  providerStatus?: string;
  amountPaise?: number;
  failureReason?: string;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSettlementWebhookResult {
  status: 'processed' | 'replayed' | 'ignored' | 'deferred';
  reason?: string;
  transfer?: any;
  companyId?: string;
  rideId?: string;
  result?: Record<string, any>;
}

const ONLINE_MODES = new Set(['online', 'company_qr']);

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isoOf(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function errorInfo(error: any): {
  code: string;
  reasonCode: string;
  message: string;
  providerStatus?: number;
} {
  const response = typeof error?.getResponse === 'function' ? error.getResponse() ?? {} : {};
  const code = clean(response?.code ?? error?.code);
  const rawReasonCode = clean(response?.reasonCode ?? response?.reason ?? code);
  const detailReason = clean(response?.reason && response.reason !== rawReasonCode ? response.reason : '');
  const reasonCode =
    rawReasonCode === 'INVALID_PROVIDER_RESPONSE' && detailReason ? detailReason : rawReasonCode;
  const message = clean(response?.message ?? error?.message ?? reasonCode);
  const providerStatus = Number(response?.providerStatus ?? 0) || undefined;
  return {
    code: code || 'SETTLEMENT_ERROR',
    reasonCode: reasonCode || code || 'SETTLEMENT_ERROR',
    message: message.slice(0, 300),
    ...(providerStatus ? { providerStatus } : {}),
  };
}

function mergeEventIds(existing: unknown, eventId: string): string[] {
  const list = Array.isArray(existing) ? existing.map((entry) => String(entry)) : [];
  if (!eventId || list.includes(eventId)) return list.slice(-100);
  return [...list, eventId].slice(-100);
}

function financialMatchesTransfer(transfer: any, financial: any): boolean {
  if (!financial) return true;
  return (
    String(financial.paymentStatus ?? '').toLowerCase() === 'paid' &&
    String(financial.paymentMode ?? '').toLowerCase() === String(transfer.paymentMode ?? '').toLowerCase() &&
    Number(financial.fareSubtotalPaise ?? 0) === Number(transfer.fareSubtotalPaise ?? 0) &&
    Number(financial.commissionPaise ?? 0) === Number(transfer.commissionPaise ?? 0) &&
    Number(financial.platformFeeChargePaise ?? 0) === Number(transfer.platformFeeChargePaise ?? 0) &&
    Number(financial.taxPaise ?? 0) === Number(transfer.taxPaise ?? 0) &&
    Number(financial.passThroughPaise ?? 0) === Number(transfer.passThroughPaise ?? 0) &&
    Number(financial.totalChargePaise ?? 0) === Number(transfer.grossChargePaise ?? 0)
  );
}

@Injectable()
export class RideSettlementTransferService {
  constructor(
    @InjectModel(RideSettlementTransfer.name)
    private readonly transfers: Model<RideSettlementTransferDocument>,
    @Optional() private readonly payoutProvider?: RidesPayoutProviderService,
    @Optional() private readonly linkedAccounts?: RideLinkedAccountService,
    @Optional() private readonly ledger?: MobilityLedgerService,
    @Optional() @InjectModel(RideFinancial.name) private readonly financials?: Model<any>,
    @Optional() @InjectModel(Ride.name) private readonly rides?: Model<any>,
    @Optional() @InjectModel(MobilityLedgerEntry.name) private readonly ledgerEntriesModel?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly compliance?: RideComplianceService,
  ) {}

  private providerService(): RidesPayoutProviderService {
    return this.payoutProvider ?? new RidesPayoutProviderService();
  }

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

  toTransferDto(row: any): Record<string, any> {
    const mode = clean(row?.paymentMode);
    const settlementMode = clean(row?.settlementMode);
    const payoutSpeedRaw = clean(row?.payoutSpeed).toLowerCase();
    const payoutSpeed = (RIDE_PAYOUT_SPEEDS as readonly string[]).includes(payoutSpeedRaw)
      ? payoutSpeedRaw
      : 'standard';
    return {
      transferId: String(row?.transferId ?? ''),
      rideId: String(row?.rideId ?? ''),
      riderId: String(row?.riderId ?? ''),
      ...(mode && (RIDE_PAYMENT_MODES as readonly string[]).includes(mode) ? { paymentMode: mode } : {}),
      grossChargePaise: Math.max(0, Math.trunc(Number(row?.grossChargePaise) || 0)),
      commissionPaise: Math.max(0, Math.trunc(Number(row?.commissionPaise) || 0)),
      platformFeePaise: Math.max(0, Math.trunc(Number(row?.platformFeeChargePaise) || 0)),
      duesOffsetPaise: Math.max(0, Math.trunc(Number(row?.duesOffsetPaise) || 0)),
      platformSharePaise: Math.max(0, Math.trunc(Number(row?.platformSharePaise) || 0)),
      riderTransferPaise: Math.max(0, Math.trunc(Number(row?.riderTransferPaise) || 0)),
      ...(settlementMode && (RIDE_SETTLEMENT_MODES as readonly string[]).includes(settlementMode)
        ? { settlementMode }
        : {}),
      payoutSpeed,
      payoutFeePaise: Math.max(0, Math.trunc(Number(row?.payoutFeePaise) || 0)),
      netPayoutPaise: resolveRideProviderTransferPaise(row),
      freeInstantApplied: row?.freeInstantApplied === true,
      status: String(row?.status ?? 'on_hold'),
      ...(row?.providerReference ? { providerReference: String(row.providerReference) } : {}),
      ...(isoOf(row?.createdAt) ? { createdAt: isoOf(row.createdAt) } : {}),
    };
  }

  async findTransferById(transferIdInput: string): Promise<any | null> {
    const transferId = clean(transferIdInput);
    if (!transferId) return null;
    return findOneLean(this.transfers, { transferId });
  }

  async getTransferForRide(companyIdInput: string, rideIdInput: string): Promise<any | null> {
    const companyId = clean(companyIdInput);
    const rideId = clean(rideIdInput);
    if (!companyId || !rideId) return null;
    return findOneLean(this.transfers, { companyId, rideId }, undefined, {
      sort: { createdAt: -1 },
    });
  }

  private async updateTransfer(
    transferId: string,
    set: Record<string, any>,
    unset?: Record<string, 1>,
  ): Promise<any | null> {
    const update: Record<string, any> = {
      $set: { ...set },
      $inc: { version: 1 },
    };
    if (unset && Object.keys(unset).length) update.$unset = unset;
    const updated = await findOneAndUpdateLean(this.transfers, { transferId }, update, { new: true });
    return updated ?? (await findOneLean(this.transfers, { transferId }));
  }

  private async resolveRideForTransfer(transfer: any): Promise<any | null> {
    if (!this.rides) return null;
    return findOneLean(this.rides, {
      companyId: String(transfer.companyId),
      rideId: String(transfer.rideId),
    });
  }

  private async resolveFinancialForTransfer(transfer: any): Promise<any | null> {
    if (!this.financials) return null;
    return findOneLean(this.financials, {
      companyId: String(transfer.companyId),
      rideId: String(transfer.rideId),
    });
  }

  private async resolveOnlineSharePct(
    companyId: string,
    riderId: string,
    env: NodeJS.ProcessEnv,
  ): Promise<number> {
    if (this.compliance) {
      try {
        const state = await this.compliance.getState(companyId, riderId);
        if (
          state &&
          (state.policyEvaluatedAt ||
            Number(state.rollingWindowRides ?? 0) > 0 ||
            Number(state.onlineSharePct ?? 0) > 0)
        ) {
          return Math.max(0, Math.min(100, Math.trunc(Number(state.onlineSharePct) || 0)));
        }
      } catch {
        /* fall back to computing from recent immutable financials */
      }
    }
    if (!this.financials || typeof this.financials.find !== 'function') return 0;
    const config = resolveRideOnlinePolicyConfig(env);
    const recent = await findManyLean(
      this.financials,
      { companyId, riderId },
      undefined,
      { sort: { completedAt: -1 }, limit: config.windowRides },
    );
    const evaluation = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: recent.map((row: any) => String(row?.paymentMode ?? '')),
      currentlyOnlineOnly: false,
      env,
      config,
    });
    return Math.max(0, Math.min(100, Math.trunc(Number(evaluation.onlineSharePct) || 0)));
  }

  private async countFreeInstantUsedToday(
    companyId: string,
    riderId: string,
    now: Date,
    excludeTransferId?: string,
  ): Promise<number> {
    if (!this.transfers || typeof this.transfers.find !== 'function') return 0;
    const { start, end } = resolveRideIstDayBounds(now);
    const rows = await findManyLean(
      this.transfers,
      {
        companyId,
        riderId,
        payoutSpeed: 'instant',
        freeInstantApplied: true,
        createdAt: { $gte: start, $lt: end },
      },
      undefined,
      { limit: 1000 },
    );
    return rows.filter(
      (row: any) =>
        (!excludeTransferId || String(row?.transferId) !== String(excludeTransferId)) &&
        isRideFreeInstantConsumedStatus(row?.status),
    ).length;
  }

  private payoutSnapshotFor(input: {
    quote: RidePayoutSpeedQuote;
    duesPaise: number;
    onlineSharePct: number;
    freeInstantUsedToday: number;
  }): Record<string, any> {
    return {
      ...input.quote.policy,
      freeInstantUsedToday: input.freeInstantUsedToday,
      freeInstantRemainingToday: input.quote.freeInstantRemainingToday,
      onlineSharePct: input.onlineSharePct,
      duesPaise: input.duesPaise,
      freeInstantBlockers: [...input.quote.freeInstantBlockers],
      feeReasonCode: input.quote.feeReasonCode,
      availabilityBlockers: [...input.quote.availability.blockers],
    };
  }

  private async evaluatePayoutQuoteForTransfer(args: {
    companyId: string;
    riderId: string;
    riderTransferPaise: number;
    duesPaise: number;
    payoutSpeedInput: RidePayoutSpeed | string | null | undefined;
    now: Date;
    env: NodeJS.ProcessEnv;
    excludeTransferId?: string;
    zoneGate?: { launchConfig?: unknown };
  }): Promise<{
    quote: RidePayoutSpeedQuote;
    freeInstantUsedToday: number;
    onlineSharePct: number;
  }> {
    const payoutSpeed = normalizeRidePayoutSpeed(args.payoutSpeedInput ?? 'standard');
    const freeInstantUsedToday =
      payoutSpeed === 'instant'
        ? await this.countFreeInstantUsedToday(
            args.companyId,
            args.riderId,
            args.now,
            args.excludeTransferId,
          )
        : 0;
    const onlineSharePct =
      payoutSpeed === 'standard'
        ? 0
        : await this.resolveOnlineSharePct(args.companyId, args.riderId, args.env);
    const quote = evaluateRidePayoutSpeedQuote({
      payoutSpeed,
      riderTransferPaise: args.riderTransferPaise,
      duesPaise: args.duesPaise,
      onlineSharePct,
      freeInstantUsedToday,
      env: args.env,
      ...(args.zoneGate ? { zoneGate: args.zoneGate } : {}),
    });
    return { quote, freeInstantUsedToday, onlineSharePct };
  }

  private async persistNewTransfer(
    doc: Record<string, any>,
    auditAction: string,
    auditAfter: Record<string, any>,
  ): Promise<RideSettlementCaptureResult> {
    const existing =
      (await findOneLean(this.transfers, { idempotencyKey: doc.idempotencyKey })) ??
      (await findOneLean(this.transfers, { transferId: doc.transferId }));
    if (existing) return { status: 'replayed', transfer: existing };
    try {
      const created = await createDoc(this.transfers, doc);
      await this.writeAudit({
        companyId: doc.companyId,
        actorId: doc.createdBy ?? 'settlement_service',
        action: auditAction,
        entity: 'rides.settlement_transfer',
        entityId: doc.transferId,
        after: {
          transferId: doc.transferId,
          rideId: doc.rideId,
          riderId: doc.riderId,
          status: doc.status,
          riderTransferPaise: doc.riderTransferPaise,
          platformSharePaise: doc.platformSharePaise,
          duesOffsetPaise: doc.duesOffsetPaise,
          settlementMode: doc.settlementMode,
          provider: doc.provider ?? null,
          providerReference: doc.providerReference ?? null,
          live: doc.live === true,
          devMode: doc.devMode === true,
          ...auditAfter,
        },
      });
      return {
        status: doc.status === 'failed' ? 'failed' : doc.releaseBlockedReason ? 'blocked' : 'created',
        transfer: created,
        ...(doc.failureReason && doc.status === 'failed'
          ? { reason: String(doc.failureReason) }
          : doc.releaseBlockedReason
            ? { reason: String(doc.releaseBlockedReason) }
            : {}),
      };
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced =
          (await findOneLean(this.transfers, { idempotencyKey: doc.idempotencyKey })) ??
          (await findOneLean(this.transfers, { transferId: doc.transferId }));
        if (raced) return { status: 'replayed', transfer: raced };
      }
      throw error;
    }
  }

  /**
   * Build + persist the deterministic held transfer for a captured online/QR
   * payment. Never throws for provider/gate/readiness failure: the row is
   * persisted as `on_hold` (blocked) or `failed` so ops exceptions can see it.
   */
  async createCapturedTransfer(
    input: RideSettlementCaptureInput,
  ): Promise<RideSettlementCaptureResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('settlement capture input is required');
    }
    const companyId = clean(input.companyId);
    const rideId = clean(input.rideId);
    if (!companyId || !rideId) {
      throw new BadRequestException('companyId and rideId are required');
    }
    if (!input.financial || typeof input.financial !== 'object') {
      throw new BadRequestException('financial snapshot is required');
    }
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const mode = clean(input.paymentMode ?? input.financial?.paymentMode).toLowerCase();
    if (!ONLINE_MODES.has(mode)) {
      return { status: 'not_required', reason: 'NON_ONLINE_PAYMENT_MODE' };
    }
    const actorId = clean(input.actorId) || 'settlement_service';
    const requestedPayoutSpeed = normalizeRidePayoutSpeed(input.payoutSpeed ?? 'standard');
    let plan: ReturnType<typeof planRideSettlementTransfer>;
    try {
      plan = planRideSettlementTransfer({
        financial: {
          ...input.financial,
          paymentStatus: 'paid',
          paymentMode: mode,
        },
        duesPaise: input.duesPaise ?? 0,
        paymentMode: mode,
        ...(clean(input.paymentId) ? { paymentId: clean(input.paymentId) } : {}),
        settlementMode: resolveRideSettlementMode(env),
        env,
      });
    } catch (error: any) {
      const info = errorInfo(error);
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.transfer_blocked',
        entity: 'rides.settlement_transfer',
        entityId: rideId,
        after: { rideId, reasonCode: info.reasonCode || info.code, reason: 'SPLIT_INSTRUCTION_INVALID' },
      });
      return { status: 'blocked', reason: info.reasonCode || info.code || 'SPLIT_INSTRUCTION_INVALID' };
    }
    if (!plan.required || !plan.draft) {
      return { status: 'not_required', reason: plan.reasonCode };
    }
    const draft = plan.draft;
    const existing =
      (await findOneLean(this.transfers, { idempotencyKey: draft.idempotencyKey })) ??
      (await findOneLean(this.transfers, { transferId: draft.transferId }));
    if (existing) return { status: 'replayed', transfer: existing };

    const riderId = clean(input.riderId || draft.riderId);
    const zoneRideRow = input.ride ?? (await this.resolveRideForTransfer({ companyId, rideId }));
    const zoneGate = { launchConfig: resolveRideZoneLaunchConfigFromRide(zoneRideRow) };
    const release = resolveRideTransferReleaseEvidence({
      ride: zoneRideRow ?? null,
      completionVerified: input.completionVerified === true,
      dropOtpVerifiedAt: input.dropOtpVerifiedAt,
    });
    const releaseFields: Record<string, any> = release.verified
      ? {
          releaseEvidence: release.evidence,
          releaseVerifiedAt: release.verifiedAt ?? now,
        }
      : {};
    const payoutEvaluation = await this.evaluatePayoutQuoteForTransfer({
      companyId,
      riderId,
      riderTransferPaise: draft.riderTransferPaise,
      duesPaise: draft.remainingDuesPaise,
      payoutSpeedInput: requestedPayoutSpeed,
      now,
      env,
      zoneGate,
    });
    const payoutQuote = payoutEvaluation.quote;
    const payoutSnapshot = this.payoutSnapshotFor({
      quote: payoutQuote,
      duesPaise: draft.remainingDuesPaise,
      onlineSharePct: payoutEvaluation.onlineSharePct,
      freeInstantUsedToday: payoutEvaluation.freeInstantUsedToday,
    });
    const payoutDocFields: Record<string, any> = {
      payoutSpeed: payoutQuote.payoutSpeed,
      payoutFeePaise: payoutQuote.allowed ? payoutQuote.feePaise : 0,
      netPayoutPaise: payoutQuote.allowed
        ? payoutQuote.netPayoutPaise
        : draft.riderTransferPaise,
      freeInstantApplied: payoutQuote.allowed && payoutQuote.freeInstantApplied,
      payoutPolicyApplied: payoutQuote.allowed,
      payoutPolicySnapshot: payoutSnapshot,
    };
    const baseDoc: Record<string, any> = {
      transferId: draft.transferId,
      idempotencyKey: draft.idempotencyKey,
      instructionId: draft.instructionId,
      companyId,
      rideId,
      riderId,
      paymentId: draft.paymentId,
      paymentMode: draft.paymentMode,
      currency: 'INR',
      fareSubtotalPaise: draft.fareSubtotalPaise,
      commissionPaise: draft.commissionPaise,
      platformFeeChargePaise: draft.platformFeeChargePaise,
      taxPaise: draft.taxPaise,
      passThroughPaise: draft.passThroughPaise,
      grossChargePaise: draft.grossChargePaise,
      riderSharePaise: draft.riderSharePaise,
      priorDuesPaise: draft.priorDuesPaise,
      duesOffsetPaise: draft.duesOffsetPaise,
      platformSharePaise: draft.platformSharePaise,
      riderTransferPaise: draft.riderTransferPaise,
      remainingDuesPaise: draft.remainingDuesPaise,
      settlementMode: draft.settlementMode,
      status: 'on_hold',
      ...payoutDocFields,
      live: false,
      devMode: true,
      disclosure: draft.disclosure,
      heldAt: now,
      releaseAttempts: 0,
      reversalAttempts: 0,
      appliedEventIds: [],
      version: 0,
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
      ...releaseFields,
    };

    if (!payoutQuote.allowed) {
      const blocker = payoutQuote.blockedReason || 'PAYOUT_SPEED_BLOCKED';
      return this.persistNewTransfer(
        {
          ...baseDoc,
          releaseBlockedReason: blocker,
          payoutSpeedBlockedReason: blocker,
          lastProviderError: blocker,
        },
        'rides.settlement.transfer_blocked',
        {
          reasonCode: blocker,
          payoutSpeed: payoutQuote.payoutSpeed,
          payoutBlockers: [...payoutQuote.blockers],
        },
      );
    }

    let readiness: any;
    try {
      assertRideTransferSettlementGate(env, draft.settlementMode, zoneGate);
      if (!this.linkedAccounts) {
        throw payoutProviderUnavailable('LINKED_ACCOUNT_SERVICE_UNAVAILABLE');
      }
      readiness = await this.linkedAccounts.assertPayoutReady(companyId, riderId, { env, now });
    } catch (error: any) {
      const info = errorInfo(error);
      const blockedReason = info.reasonCode || info.code || 'PAYOUT_PROVIDER_UNAVAILABLE';
      return this.persistNewTransfer(
        {
          ...baseDoc,
          releaseBlockedReason: blockedReason,
          lastProviderError: blockedReason,
        },
        'rides.settlement.transfer_blocked',
        {
          reasonCode: blockedReason,
          providerStatus: info.providerStatus ?? null,
        },
      );
    }

    const providerAccountId = clean(readiness?.providerAccountId) || undefined;
    let providerResult: Awaited<ReturnType<RidesPayoutProviderService['createTransfer']>>;
    try {
      providerResult = await this.providerService().createTransfer({
        companyId,
        riderId,
        transferId: draft.transferId,
        idempotencyKey: draft.idempotencyKey,
        ...(providerAccountId ? { providerAccountId } : {}),
        amountPaise: payoutQuote.netPayoutPaise,
        currency: 'INR',
        rideId,
        paymentId: draft.paymentId,
        payoutSpeed: payoutQuote.payoutSpeed,
        env,
        now,
      });
      if (providerResult.status !== 'on_hold') {
        throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
          reason: 'TRANSFER_NOT_HELD',
        });
      }
    } catch (error: any) {
      const info = errorInfo(error);
      const failureReason = info.reasonCode || info.code || 'PROVIDER_CREATE_FAILED';
      return this.persistNewTransfer(
        {
          ...baseDoc,
          status: 'failed',
          failedAt: now,
          failureReason,
          lastProviderError: failureReason,
          disclosure: draft.disclosure,
        },
        'rides.settlement.transfer_failed',
        {
          reasonCode: failureReason,
          providerStatus: info.providerStatus ?? null,
        },
      );
    }

    const doc: Record<string, any> = {
      ...baseDoc,
      provider: providerResult.provider,
      providerReference: providerResult.providerReference,
      ...(providerAccountId ? { providerAccountId } : {}),
      live: providerResult.live === true,
      devMode: providerResult.devMode === true || providerResult.live !== true,
      disclosure: providerResult.disclosure || draft.disclosure,
      lastProviderStatus: providerResult.status,
      lastProviderStatusCheckedAt: now,
    };
    return this.persistNewTransfer(doc, 'rides.settlement.transfer_created', {
      providerReference: providerResult.providerReference,
      payoutSpeed: payoutQuote.payoutSpeed,
      payoutFeePaise: payoutQuote.feePaise,
      netPayoutPaise: payoutQuote.netPayoutPaise,
      freeInstantApplied: payoutQuote.freeInstantApplied,
    });
  }

  /**
   * Capture + completion hook: create the held transfer and, when completion
   * or drop OTP verification is already established, release it immediately.
   */
  async settleCompletion(input: RideSettlementCaptureInput): Promise<RideSettlementCaptureResult> {
    const created = await this.createCapturedTransfer(input);
    if (!created.transfer) return { ...created, released: false };
    const evidence = resolveRideTransferReleaseEvidence({
      ride: input.ride ?? null,
      completionVerified: input.completionVerified === true,
      dropOtpVerifiedAt: input.dropOtpVerifiedAt,
    });
    if (!evidence.verified) return { ...created, released: false };
    const release = await this.releaseForRide({
      companyId: input.companyId,
      rideId: input.rideId,
      completionVerified: input.completionVerified,
      dropOtpVerifiedAt: input.dropOtpVerifiedAt,
      ride: input.ride,
      actorId: input.actorId,
      now: input.now,
      env: input.env,
    });
    const transfer = release.transfer ?? created.transfer;
    const released =
      release.status === 'released' ||
      release.status === 'replayed' ||
      ['processing', 'paid'].includes(String(transfer?.status ?? ''));
    return {
      ...created,
      transfer,
      released,
      releaseStatus: release.status,
      ...(release.reason ? { releaseReason: release.reason } : {}),
    };
  }

  /** Release hook used by payment/trip services; never throws. */
  async releaseForRide(input: {
    companyId: string;
    rideId: string;
    completionVerified?: boolean;
    dropOtpVerifiedAt?: Date | string | null;
    ride?: Record<string, any> | null;
    actorId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{
    status: 'released' | 'replayed' | 'not_found' | 'blocked' | 'failed';
    transfer?: any;
    reason?: string;
  }> {
    const companyId = clean(input?.companyId);
    const rideId = clean(input?.rideId);
    if (!companyId || !rideId) return { status: 'not_found', reason: 'MISSING_IDENTITY' };
    const transfer = await this.getTransferForRide(companyId, rideId);
    if (!transfer) return { status: 'not_found', reason: 'TRANSFER_NOT_FOUND' };
    try {
      const updated = await this.releaseTransfer({
        companyId,
        transferId: String(transfer.transferId),
        completionVerified: input.completionVerified,
        dropOtpVerifiedAt: input.dropOtpVerifiedAt,
        ride: input.ride,
        actorId: input.actorId,
        now: input.now,
        env: input.env,
      });
      const status = String(updated?.status ?? '');
      if (status === 'failed') {
        return { status: 'failed', transfer: updated, reason: updated?.failureReason };
      }
      if (status === 'on_hold' && updated?.releasedAt === undefined && updated?.releaseAttempts > 0) {
        return { status: 'blocked', transfer: updated, reason: updated?.releaseBlockedReason };
      }
      return { status: 'released', transfer: updated };
    } catch (error: any) {
      const info = errorInfo(error);
      const fresh = await findOneLean(this.transfers, { transferId: transfer.transferId });
      return {
        status: fresh?.status === 'failed' ? 'failed' : 'blocked',
        transfer: fresh ?? transfer,
        reason: info.reasonCode || info.code || 'RELEASE_FAILED',
      };
    }
  }

  private async resolveTransferForRelease(input: RideSettlementReleaseInput): Promise<any | null> {
    const transferId = clean(input?.transferId);
    if (transferId) {
      const row = await findOneLean(this.transfers, { transferId });
      if (row) return row;
    }
    const companyId = clean(input?.companyId);
    const rideId = clean(input?.rideId);
    if (companyId && rideId) {
      return findOneLean(this.transfers, { companyId, rideId }, undefined, {
        sort: { createdAt: -1 },
      });
    }
    return null;
  }

  /**
   * Release a held transfer. Requires verified drop OTP/completion evidence,
   * payout readiness + settlement gate, and a matching immutable financial
   * snapshot when one exists. Failed/previous attempts always query provider
   * status first; paid status is reconciled instead of re-released.
   */
  async releaseTransfer(input: RideSettlementReleaseInput): Promise<any> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('settlement release input is required');
    }
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const transfer = await this.resolveTransferForRelease(input);
    if (!transfer) {
      throw new NotFoundException({
        code: RIDE_SETTLEMENT_TRANSFER_NOT_FOUND,
        message: 'Settlement transfer not found',
        ...(clean(input.transferId) ? { transferId: clean(input.transferId) } : {}),
        ...(clean(input.rideId) ? { rideId: clean(input.rideId) } : {}),
      });
    }
    const companyId = String(transfer.companyId);
    const rideId = String(transfer.rideId);
    const actorId = clean(input.actorId) || 'settlement_service';
    const currentStatus = normalizeRideSettlementTransferStatus(transfer.status);
    if (currentStatus === 'paid') {
      await this.ensureSettlementLedger(transfer, { now, actorId });
      return (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer;
    }
    if (currentStatus === 'reversed' || currentStatus === 'cancelled') {
      return transfer;
    }
    if (currentStatus === 'processing') {
      return transfer;
    }

    const rideRow = input.ride ?? (await this.resolveRideForTransfer(transfer));
    const evidence = resolveRideTransferReleaseEvidence({
      ride: rideRow,
      completionVerified: input.completionVerified === true,
      dropOtpVerifiedAt: input.dropOtpVerifiedAt,
    });
    const storedEvidence =
      transfer.releaseEvidence === 'completion' || transfer.releaseEvidence === 'drop_otp';
    if (!evidence.verified && !storedEvidence) {
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.release_blocked',
        entity: 'rides.settlement_transfer',
        entityId: transfer.transferId,
        after: { reasonCode: 'RELEASE_EVIDENCE_REQUIRED', status: currentStatus, rideId },
      });
      throw new ConflictException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'RELEASE_EVIDENCE_REQUIRED',
        message: 'Transfer release requires verified drop OTP or ride completion',
        transferId: transfer.transferId,
        rideId,
      });
    }
    const releaseFields: Record<string, any> = {};
    if (evidence.verified) {
      releaseFields.releaseEvidence = transfer.releaseEvidence ?? evidence.evidence;
      releaseFields.releaseVerifiedAt = transfer.releaseVerifiedAt ?? (evidence.verifiedAt ?? now);
    }

    const financial = await this.resolveFinancialForTransfer(transfer);
    if (financial && !financialMatchesTransfer(transfer, financial)) {
      await this.updateTransfer(transfer.transferId, {
        ...releaseFields,
        releaseBlockedReason: 'FINANCIAL_MISMATCH',
      });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.release_blocked',
        entity: 'rides.settlement_transfer',
        entityId: transfer.transferId,
        after: { reasonCode: 'FINANCIAL_MISMATCH', status: currentStatus, rideId },
      });
      throw new ConflictException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'FINANCIAL_MISMATCH',
        message: 'Ride financial snapshot does not match the locked settlement transfer amounts',
        transferId: transfer.transferId,
        rideId,
      });
    }
    if (rideRow) {
      const ridePaymentStatus = String(rideRow.paymentStatus ?? rideRow.payment?.status ?? '').toLowerCase();
      const settlementGate = resolveRidePilotSettlementGate({
        paymentStatus: ridePaymentStatus,
        nsfHold:
          rideRow.payment?.nsfHold === true ||
          rideRow.payment?.nsfRecovery?.holdPilotSettlement === true,
        amountDuePaise: rideRow.amountDuePaise,
        amountPaidPaise: rideRow.amountPaidPaise,
      });
      if (ridePaymentStatus !== 'paid' || !settlementGate.allowRelease) {
        await this.updateTransfer(transfer.transferId, {
          ...releaseFields,
          releaseBlockedReason: 'PAYMENT_NOT_CAPTURED',
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.release_blocked',
          entity: 'rides.settlement_transfer',
          entityId: transfer.transferId,
          after: {
            reasonCode: 'PAYMENT_NOT_CAPTURED',
            ...(settlementGate.reason ? { holdReason: settlementGate.reason } : {}),
            status: currentStatus,
            rideId,
          },
        });
        throw new ConflictException({
          code: RIDE_SETTLEMENT_TRANSFER_INVALID,
          reasonCode: 'PAYMENT_NOT_CAPTURED',
          ...(settlementGate.reason ? { holdReason: settlementGate.reason } : {}),
          message: 'Ride payment is not captured; settlement transfer cannot be released',
          transferId: transfer.transferId,
          rideId,
        });
      }
    }

    const zoneGate = { launchConfig: resolveRideZoneLaunchConfigFromRide(rideRow) };
    let readiness: any;
    try {
      assertRideTransferSettlementGate(env, transfer.settlementMode, zoneGate);
      if (!this.linkedAccounts) {
        throw payoutProviderUnavailable('LINKED_ACCOUNT_SERVICE_UNAVAILABLE');
      }
      readiness = await this.linkedAccounts.assertPayoutReady(companyId, String(transfer.riderId), {
        env,
        now,
      });
      if (
        transfer.provider &&
        readiness?.provider &&
        String(transfer.provider) !== String(readiness.provider)
      ) {
        throw payoutProviderUnavailable('PAYOUT_PROVIDER_MISMATCH');
      }
    } catch (error: any) {
      const info = errorInfo(error);
      const blockedReason = info.reasonCode || info.code || 'PAYOUT_PROVIDER_UNAVAILABLE';
      await this.updateTransfer(transfer.transferId, {
        ...releaseFields,
        releaseBlockedReason: blockedReason,
      });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.release_blocked',
        entity: 'rides.settlement_transfer',
        entityId: transfer.transferId,
        after: { reasonCode: blockedReason, status: currentStatus, rideId },
      });
      throw error;
    }

    let current: any =
      (await this.updateTransfer(
        transfer.transferId,
        releaseFields,
        transfer.releaseBlockedReason ? { releaseBlockedReason: 1 } : undefined,
      )) ?? transfer;

    if (current.payoutPolicyApplied === false) {
      // A transfer blocked earlier by the payout speed/fee policy re-evaluates
      // the quote at release time (e.g. after the instant flag/fee gate is
      // enabled or a prior quota slot was released).
      const payoutEvaluation = await this.evaluatePayoutQuoteForTransfer({
        companyId,
        riderId: String(current.riderId),
        riderTransferPaise: Number(current.riderTransferPaise),
        duesPaise: Number(current.remainingDuesPaise ?? 0),
        payoutSpeedInput: current.payoutSpeed ?? 'standard',
        now,
        env,
        excludeTransferId: String(current.transferId),
        zoneGate,
      });
      const payoutQuote = payoutEvaluation.quote;
      const payoutSnapshot = this.payoutSnapshotFor({
        quote: payoutQuote,
        duesPaise: Number(current.remainingDuesPaise ?? 0),
        onlineSharePct: payoutEvaluation.onlineSharePct,
        freeInstantUsedToday: payoutEvaluation.freeInstantUsedToday,
      });
      if (!payoutQuote.allowed) {
        const blocker = payoutQuote.blockedReason || 'PAYOUT_SPEED_BLOCKED';
        await this.updateTransfer(current.transferId, {
          releaseBlockedReason: blocker,
          payoutSpeedBlockedReason: blocker,
          payoutPolicyApplied: false,
          payoutPolicySnapshot: payoutSnapshot,
          lastProviderError: blocker,
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.release_blocked',
          entity: 'rides.settlement_transfer',
          entityId: String(current.transferId),
          after: {
            reasonCode: blocker,
            payoutSpeed: payoutQuote.payoutSpeed,
            status: currentStatus,
            rideId,
          },
        });
        if (payoutQuote.availability.blockers.includes(blocker)) {
          throw new ServiceUnavailableException({
            code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
            reasonCode: blocker,
            message: `Payout speed ${payoutQuote.payoutSpeed} is not available: ${blocker}`,
            payoutSpeed: payoutQuote.payoutSpeed,
            transferId: String(current.transferId),
            rideId,
            blockers: payoutQuote.blockers,
          });
        }
        throw new ConflictException({
          code: RIDE_PAYOUT_POLICY_INVALID,
          reasonCode: blocker,
          message: `Payout speed ${payoutQuote.payoutSpeed} is not available: ${blocker}`,
          payoutSpeed: payoutQuote.payoutSpeed,
          transferId: String(current.transferId),
          rideId,
        });
      }
      current =
        (await this.updateTransfer(
          current.transferId,
          {
            payoutPolicyApplied: true,
            payoutFeePaise: payoutQuote.feePaise,
            netPayoutPaise: payoutQuote.netPayoutPaise,
            freeInstantApplied: payoutQuote.freeInstantApplied,
            payoutPolicySnapshot: payoutSnapshot,
          },
          {
            releaseBlockedReason: 1,
            payoutSpeedBlockedReason: 1,
            lastProviderError: 1,
          },
        )) ?? current;
    }
    const providerAmount = resolveRideProviderTransferPaise(current);
    const payoutSpeedForProvider = clean(current.payoutSpeed).toLowerCase() || 'standard';

    const priorAttempt =
      Number(transfer.releaseAttempts || 0) > 0 ||
      currentStatus === 'failed' ||
      Boolean(transfer.releaseRequestedAt) ||
      Boolean(transfer.lastProviderError) ||
      !clean(current.providerReference);
    if (priorAttempt) {
      // Never retry blindly: query provider transfer status before any retry.
      let query: Awaited<ReturnType<RidesPayoutProviderService['queryTransferStatus']>>;
      try {
        query = await this.providerService().queryTransferStatus({
          companyId,
          riderId: String(current.riderId),
          transferId: String(current.transferId),
          ...(current.providerReference ? { providerReference: String(current.providerReference) } : {}),
          amountPaise: providerAmount,
          env,
          now,
        });
      } catch (error: any) {
        const info = errorInfo(error);
        const reason = info.reasonCode || info.code || 'STATUS_QUERY_FAILED';
        await this.updateTransfer(current.transferId, { lastProviderError: reason });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.status_query_failed',
          entity: 'rides.settlement_transfer',
          entityId: current.transferId,
          after: { reasonCode: reason, status: current.status },
        });
        throw error;
      }
      const setAfterQuery: Record<string, any> = {
        lastProviderStatus: query.status,
        lastProviderStatusCheckedAt: now,
        ...(query.providerReference && query.providerReference !== current.providerReference
          ? { providerReference: query.providerReference }
          : {}),
      };
      current = (await this.updateTransfer(current.transferId, setAfterQuery)) ?? current;
      const decision = evaluateRideTransferRetry({
        status: normalizeRideSettlementTransferStatus(current.status),
        priorAttempt: true,
        providerStatusChecked: true,
        providerStatus: query.status,
      });
      if (decision.action === 'reconcile_paid') {
        return this.markTransferPaid(current, {
          now,
          env,
          actorId,
          providerReference: query.providerReference,
          source: 'status_query',
        });
      }
      if (decision.action === 'reconcile_processing') {
        return (
          (await this.updateTransfer(current.transferId, {
            status: 'processing',
            releasedAt: current.releasedAt ?? now,
            lastProviderStatus: 'processing',
          })) ?? current
        );
      }
      if (decision.action === 'reconcile_terminal') {
        const terminal = query.status === 'cancelled' ? 'cancelled' : 'reversed';
        const updated = await this.updateTransfer(current.transferId, {
          status: terminal,
          lastProviderStatus: query.status,
          ...(terminal === 'cancelled' ? { cancelledAt: now } : { reversedAt: now }),
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.transfer_terminal_reconciled',
          entity: 'rides.settlement_transfer',
          entityId: current.transferId,
          after: { status: terminal, providerStatus: query.status },
        });
        return updated ?? current;
      }
      if (
        decision.action === 'recreate_after_not_found' ||
        (!clean(current.providerReference) && decision.allowed)
      ) {
        const providerAccountId = clean(readiness?.providerAccountId) || undefined;
        let recreated: Awaited<ReturnType<RidesPayoutProviderService['createTransfer']>>;
        try {
          recreated = await this.providerService().createTransfer({
            companyId,
            riderId: String(current.riderId),
            transferId: String(current.transferId),
            idempotencyKey: String(current.idempotencyKey),
            ...(providerAccountId ? { providerAccountId } : {}),
            amountPaise: providerAmount,
            currency: 'INR',
            rideId,
            paymentId: String(current.paymentId ?? ''),
            payoutSpeed: payoutSpeedForProvider,
            env,
            now,
          });
          if (recreated.status !== 'on_hold') {
            throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
              reason: 'TRANSFER_NOT_HELD',
            });
          }
        } catch (error: any) {
          const info = errorInfo(error);
          const reason = info.reasonCode || info.code || 'PROVIDER_CREATE_FAILED';
          await this.updateTransfer(current.transferId, {
            status: 'failed',
            failedAt: now,
            failureReason: reason,
            lastProviderError: reason,
          });
          throw error;
        }
        current =
          (await this.updateTransfer(current.transferId, {
            provider: recreated.provider,
            providerReference: recreated.providerReference,
            live: recreated.live === true,
            devMode: recreated.devMode === true || recreated.live !== true,
            disclosure: recreated.disclosure,
            lastProviderStatus: 'on_hold',
          })) ?? current;
      } else if (!decision.allowed) {
        const reason = decision.reasonCode || 'TRANSFER_NOT_RELEASABLE';
        await this.updateTransfer(current.transferId, { releaseBlockedReason: reason });
        throw new ConflictException({
          code: RIDE_SETTLEMENT_TRANSFER_INVALID,
          reasonCode: reason,
          message: `Settlement transfer cannot be released: ${reason}`,
          transferId: current.transferId,
          rideId,
        });
      }
    }

    const attempts = Number(current.releaseAttempts || 0);
    current =
      (await this.updateTransfer(
        current.transferId,
        {
          releaseRequestedAt: now,
          releaseAttempts: attempts + 1,
          ...releaseFields,
        },
        current.releaseBlockedReason ? { releaseBlockedReason: 1 } : undefined,
      )) ?? current;
    const releaseKey = `${String(current.idempotencyKey)}:release:${attempts + 1}`;
    let result: Awaited<ReturnType<RidesPayoutProviderService['releaseTransfer']>>;
    try {
      result = await this.providerService().releaseTransfer({
        companyId,
        riderId: String(current.riderId),
        transferId: String(current.transferId),
        providerReference: String(current.providerReference ?? ''),
        idempotencyKey: releaseKey,
        amountPaise: providerAmount,
        payoutSpeed: payoutSpeedForProvider,
        env,
        now,
      });
    } catch (error: any) {
      const info = errorInfo(error);
      const reason = info.reasonCode || info.code || 'TRANSFER_RELEASE_FAILED';
      current =
        (await this.updateTransfer(current.transferId, {
          status: 'failed',
          failedAt: now,
          failureReason: reason,
          lastProviderError: reason,
        })) ?? current;
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.transfer_release_failed',
        entity: 'rides.settlement_transfer',
        entityId: current.transferId,
        after: {
          reasonCode: reason,
          attempts: attempts + 1,
          providerStatus: info.providerStatus ?? null,
        },
      });
      throw error;
    }
    const baseSet: Record<string, any> = {
      lastProviderStatus: result.status,
      lastProviderStatusCheckedAt: now,
      ...(result.providerReference && result.providerReference !== current.providerReference
        ? { providerReference: result.providerReference }
        : {}),
      live: result.live === true,
      devMode: result.devMode === true || result.live !== true,
      disclosure: result.disclosure || current.disclosure,
    };
    if (result.status === 'paid') {
      return this.markTransferPaid(current, {
        now,
        env,
        actorId,
        providerReference: result.providerReference,
        source: 'release_response',
      });
    }
    if (result.status === 'processing') {
      const updated = await this.updateTransfer(current.transferId, {
        ...baseSet,
        status: 'processing',
        releasedAt: now,
      });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.transfer_released',
        entity: 'rides.settlement_transfer',
        entityId: current.transferId,
        after: { status: 'processing', providerStatus: result.status, attempts: attempts + 1 },
      });
      return updated ?? current;
    }
    if (result.status === 'failed') {
      const failure = clean(result.failureReason).slice(0, 200) || 'PROVIDER_RELEASE_FAILED';
      const updated = await this.updateTransfer(current.transferId, {
        ...baseSet,
        status: 'failed',
        failedAt: now,
        failureReason: failure,
        lastProviderError: failure,
      });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.transfer_release_failed',
        entity: 'rides.settlement_transfer',
        entityId: current.transferId,
        after: { reasonCode: failure, attempts: attempts + 1, providerStatus: result.status },
      });
      return updated ?? current;
    }
    if (result.status === 'on_hold') {
      const updated = await this.updateTransfer(current.transferId, {
        ...baseSet,
        status: 'on_hold',
      });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.transfer_release_requested',
        entity: 'rides.settlement_transfer',
        entityId: current.transferId,
        after: { status: 'on_hold', providerStatus: result.status, attempts: attempts + 1 },
      });
      return updated ?? current;
    }
    if (result.status === 'reversed' || result.status === 'cancelled') {
      const updated = await this.updateTransfer(current.transferId, {
        ...baseSet,
        status: result.status,
        ...(result.status === 'cancelled' ? { cancelledAt: now } : { reversedAt: now }),
      });
      return updated ?? current;
    }
    throw payoutProviderUnavailable('INVALID_PROVIDER_RESPONSE', {
      reason: 'TRANSFER_STATUS_UNEXPECTED',
      providerStatus: result.status,
    });
  }

  private async ensureSettlementLedger(
    transfer: any,
    args: { now: Date; actorId?: string },
  ): Promise<{ ledgerEntryId?: string; payoutFeeLedgerEntryId?: string }> {
    const netPayoutPaise = resolveRideProviderTransferPaise(transfer);
    const feePaise = Math.max(0, Math.trunc(Number(transfer.payoutFeePaise) || 0));
    const result: { ledgerEntryId?: string; payoutFeeLedgerEntryId?: string } = {
      ...(transfer.ledgerEntryId ? { ledgerEntryId: String(transfer.ledgerEntryId) } : {}),
      ...(transfer.payoutFeeLedgerEntryId
        ? { payoutFeeLedgerEntryId: String(transfer.payoutFeeLedgerEntryId) }
        : {}),
    };
    if (!this.ledger || (netPayoutPaise <= 0 && feePaise <= 0)) return result;
    const metadata = {
      transferId: String(transfer.transferId),
      providerReference: transfer.providerReference ?? null,
      paymentMode: transfer.paymentMode ?? null,
      payoutSpeed: transfer.payoutSpeed ?? 'standard',
      platformSharePaise: Number(transfer.platformSharePaise) || 0,
      duesOffsetPaise: Number(transfer.duesOffsetPaise) || 0,
      riderTransferPaise: Number(transfer.riderTransferPaise) || 0,
      payoutFeePaise: feePaise,
      netPayoutPaise,
      freeInstantApplied: transfer.freeInstantApplied === true,
      settlementMode: transfer.settlementMode ?? null,
      live: transfer.live === true,
      devMode: transfer.devMode === true,
    };
    if (netPayoutPaise > 0) {
      const posted = await this.ledger.postEntry({
        companyId: String(transfer.companyId),
        riderId: String(transfer.riderId),
        type: 'settlement_payout',
        amountPaise: -netPayoutPaise,
        referenceType: RIDE_LEDGER_REFERENCE_TYPES.settlement,
        referenceId: String(transfer.transferId),
        rideId: String(transfer.rideId),
        description: 'Settlement transfer to rider (net split payout)',
        occurredAt: args.now,
        createdBy: args.actorId ?? 'settlement_service',
        metadata,
        now: args.now,
      });
      if (posted.entry?.entryId) result.ledgerEntryId = String(posted.entry.entryId);
    }
    if (feePaise > 0) {
      const feePosted = await this.ledger.postEntry({
        companyId: String(transfer.companyId),
        riderId: String(transfer.riderId),
        type: 'payout_fee',
        amountPaise: -feePaise,
        referenceType: RIDE_LEDGER_REFERENCE_TYPES.settlement,
        referenceId: String(transfer.transferId),
        rideId: String(transfer.rideId),
        description:
          String(transfer.payoutSpeed ?? '') === 'same_day'
            ? 'Same-day payout fee'
            : 'Instant payout fee',
        occurredAt: args.now,
        createdBy: args.actorId ?? 'settlement_service',
        metadata,
        now: args.now,
      });
      if (feePosted.entry?.entryId) {
        result.payoutFeeLedgerEntryId = String(feePosted.entry.entryId);
      }
    }
    return result;
  }

  private async markTransferPaid(
    transfer: any,
    args: {
      now: Date;
      env?: NodeJS.ProcessEnv;
      actorId?: string;
      providerReference?: string;
      source: string;
      paidAt?: Date;
    },
  ): Promise<any> {
    const paidAt = args.paidAt ?? args.now;
    let ledgerEntryId: string | undefined = transfer.ledgerEntryId
      ? String(transfer.ledgerEntryId)
      : undefined;
    let payoutFeeLedgerEntryId: string | undefined = transfer.payoutFeeLedgerEntryId
      ? String(transfer.payoutFeeLedgerEntryId)
      : undefined;
    let ledgerPostError: string | undefined;
    if (
      this.ledger &&
      (resolveRideProviderTransferPaise(transfer) > 0 ||
        Number(transfer.payoutFeePaise || 0) > 0)
    ) {
      try {
        const posted = await this.ensureSettlementLedger(transfer, {
          now: paidAt,
          actorId: args.actorId,
        });
        if (posted.ledgerEntryId) ledgerEntryId = posted.ledgerEntryId;
        if (posted.payoutFeeLedgerEntryId) {
          payoutFeeLedgerEntryId = posted.payoutFeeLedgerEntryId;
        }
      } catch (error: any) {
        const info = errorInfo(error);
        ledgerPostError = info.reasonCode || info.code || 'LEDGER_POST_FAILED';
      }
    }
    const set: Record<string, any> = {
      status: 'paid',
      paidAt,
      ...(transfer.releasedAt ? {} : { releasedAt: paidAt }),
      lastProviderStatus: 'paid',
      lastProviderStatusCheckedAt: args.now,
      ...(args.providerReference ? { providerReference: args.providerReference } : {}),
      ...(ledgerEntryId ? { ledgerEntryId } : {}),
      ...(payoutFeeLedgerEntryId ? { payoutFeeLedgerEntryId } : {}),
      ...(ledgerPostError ? { ledgerPostError } : {}),
    };
    const updated = await this.updateTransfer(transfer.transferId, set, {
      releaseBlockedReason: 1,
      lastProviderError: 1,
      failureReason: 1,
      ...(ledgerPostError ? {} : { ledgerPostError: 1 }),
    });
    await this.writeAudit({
      companyId: transfer.companyId,
      actorId: args.actorId ?? 'settlement_service',
      action: 'rides.settlement.transfer_paid',
      entity: 'rides.settlement_transfer',
      entityId: String(transfer.transferId),
      before: { status: String(transfer.status ?? '') },
      after: {
        status: 'paid',
        rideId: String(transfer.rideId),
        riderId: String(transfer.riderId),
        riderTransferPaise: Number(transfer.riderTransferPaise) || 0,
        payoutSpeed: transfer.payoutSpeed ?? 'standard',
        payoutFeePaise: Number(transfer.payoutFeePaise) || 0,
        netPayoutPaise: resolveRideProviderTransferPaise(transfer),
        freeInstantApplied: transfer.freeInstantApplied === true,
        platformSharePaise: Number(transfer.platformSharePaise) || 0,
        duesOffsetPaise: Number(transfer.duesOffsetPaise) || 0,
        providerReference: args.providerReference ?? transfer.providerReference ?? null,
        ledgerEntryId: ledgerEntryId ?? null,
        payoutFeeLedgerEntryId: payoutFeeLedgerEntryId ?? null,
        ledgerPostError: ledgerPostError ?? null,
        source: args.source,
        live: transfer.live === true,
        devMode: transfer.devMode === true,
      },
    });
    return updated ?? transfer;
  }

  private async markTransferReversed(
    transfer: any,
    args: { now: Date; actorId?: string; providerReference?: string; reason: string },
  ): Promise<any> {
    let reversalLedgerEntryId: string | undefined = transfer.reversalLedgerEntryId
      ? String(transfer.reversalLedgerEntryId)
      : undefined;
    let reversalPayoutFeeEntryId: string | undefined = transfer.reversalPayoutFeeEntryId
      ? String(transfer.reversalPayoutFeeEntryId)
      : undefined;
    let reversalError: string | undefined;
    if (this.ledger) {
      for (const entryType of ['settlement_payout', 'payout_fee'] as const) {
        try {
          const original = await this.ledger.findEntryByReference({
            companyId: String(transfer.companyId),
            riderId: String(transfer.riderId),
            referenceType: RIDE_LEDGER_REFERENCE_TYPES.settlement,
            referenceId: String(transfer.transferId),
            type: entryType,
          });
          if (!original?.entryId) continue;
          const reversed = await this.ledger.reverseEntry({
            companyId: String(transfer.companyId),
            entryId: String(original.entryId),
            riderId: String(transfer.riderId),
            reason: args.reason,
            ...(args.actorId ? { actorId: args.actorId } : {}),
            occurredAt: args.now,
            now: args.now,
          });
          const reversalId = reversed.entry?.entryId ? String(reversed.entry.entryId) : undefined;
          if (entryType === 'settlement_payout') {
            if (reversalId) reversalLedgerEntryId = reversalId;
          } else if (reversalId) {
            reversalPayoutFeeEntryId = reversalId;
          }
        } catch (error: any) {
          const info = errorInfo(error);
          reversalError = info.reasonCode || info.code || 'LEDGER_REVERSAL_FAILED';
        }
      }
    }
    const updated = await this.updateTransfer(
      transfer.transferId,
      {
        status: 'reversed',
        reversedAt: args.now,
        lastProviderStatus: 'reversed',
        lastProviderStatusCheckedAt: args.now,
        ...(args.providerReference ? { providerReference: args.providerReference } : {}),
        ...(reversalLedgerEntryId ? { reversalLedgerEntryId } : {}),
        ...(reversalPayoutFeeEntryId ? { reversalPayoutFeeEntryId } : {}),
        ...(reversalError ? { reversalError } : {}),
      },
      { releaseBlockedReason: 1, ...(reversalError ? {} : { reversalError: 1 }) },
    );
    await this.writeAudit({
      companyId: transfer.companyId,
      actorId: args.actorId ?? 'settlement_service',
      action: 'rides.settlement.transfer_reversed',
      entity: 'rides.settlement_transfer',
      entityId: String(transfer.transferId),
      before: { status: String(transfer.status ?? '') },
      after: {
        status: 'reversed',
        rideId: String(transfer.rideId),
        reason: args.reason,
        reversalLedgerEntryId: reversalLedgerEntryId ?? null,
        reversalPayoutFeeEntryId: reversalPayoutFeeEntryId ?? null,
        reversalError: reversalError ?? null,
      },
    });
    return updated ?? transfer;
  }

  /**
   * Apply a verified settlement/transfer webhook event idempotently.
   * Only verified webhook facts advance transfer state; duplicate event ids
   * are no-ops and stale events cannot downgrade paid/reversed/cancelled rows.
   */
  async applyTransferWebhook(
    input: RideSettlementWebhookInput,
  ): Promise<RideSettlementWebhookResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('settlement webhook input is required');
    }
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const actorId = clean(input.actorId) || 'settlement_webhook';
    const eventId = clean(input.eventId);
    const providerReference = clean(input.providerReference);
    const transferId = clean(input.transferId);
    let transfer: any = null;
    if (providerReference) {
      transfer = await findOneLean(this.transfers, { providerReference });
    }
    if (!transfer && transferId) {
      transfer = await findOneLean(this.transfers, { transferId });
    }
    if (!transfer && clean(input.companyId) && clean(input.rideId)) {
      transfer = await findOneLean(
        this.transfers,
        { companyId: clean(input.companyId), rideId: clean(input.rideId) },
        undefined,
        { sort: { createdAt: -1 } },
      );
    }
    if (!transfer) {
      return {
        status: 'deferred',
        reason: 'TRANSFER_NOT_FOUND',
        ...(clean(input.companyId) ? { companyId: clean(input.companyId) } : {}),
        ...(clean(input.rideId) ? { rideId: clean(input.rideId) } : {}),
      };
    }
    const companyId = String(transfer.companyId);
    const rideId = String(transfer.rideId);
    if (clean(input.companyId) && clean(input.companyId) !== companyId) {
      throw new ConflictException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'TRANSFER_COMPANY_MISMATCH',
        message: 'Settlement webhook company does not match the transfer tenant',
        transferId: String(transfer.transferId),
      });
    }
    if (
      eventId &&
      Array.isArray(transfer.appliedEventIds) &&
      transfer.appliedEventIds.map((entry: any) => String(entry)).includes(eventId)
    ) {
      return {
        status: 'replayed',
        reason: 'EVENT_ALREADY_APPLIED',
        transfer,
        companyId,
        rideId,
        result: { transferStatus: String(transfer.status) },
      };
    }
    const rawAmount = Number(input.amountPaise);
    const expectedProviderAmount = resolveRideProviderTransferPaise(transfer);
    if (
      Number.isFinite(rawAmount) &&
      Number.isSafeInteger(rawAmount) &&
      rawAmount > 0 &&
      rawAmount !== expectedProviderAmount
    ) {
      throw new UnprocessableEntityException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'TRANSFER_AMOUNT_MISMATCH',
        message: 'Settlement webhook amount does not match the locked net rider transfer amount',
        transferId: String(transfer.transferId),
        expectedAmountPaise: expectedProviderAmount,
        receivedAmountPaise: rawAmount,
      });
    }
    const kindStatus = rideTransferStatusFromWebhookKind(input.eventKind);
    const rawStatus = normalizeRideTransferProviderStatus(input.providerStatus);
    const nextStatus = kindStatus ?? rawStatus;
    if (!nextStatus) {
      return {
        status: 'ignored',
        reason: 'TRANSFER_STATUS_UNMAPPED',
        transfer,
        companyId,
        rideId,
      };
    }
    const currentStatus = normalizeRideSettlementTransferStatus(transfer.status);
    const recordEvent = async (set: Record<string, any>, unset?: Record<string, 1>) => {
      const merged = {
        ...set,
        ...(eventId ? { appliedEventIds: mergeEventIds(transfer.appliedEventIds, eventId) } : {}),
      };
      return this.updateTransfer(String(transfer.transferId), merged, unset);
    };
    const applied = async (set: Record<string, any>, unset?: Record<string, 1>) => {
      const updated = await recordEvent(set, unset);
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.webhook_applied',
        entity: 'rides.settlement_transfer',
        entityId: String(transfer.transferId),
        after: {
          eventId: eventId || null,
          eventType: input.eventType ?? null,
          eventKind: input.eventKind ?? null,
          beforeStatus: currentStatus,
          afterStatus: set.status ?? currentStatus,
          rideId,
        },
      });
      return updated;
    };

    if (nextStatus === 'paid') {
      if (currentStatus === 'reversed' || currentStatus === 'cancelled') {
        await recordEvent({ lastProviderStatus: 'paid', lastProviderStatusCheckedAt: now });
        return {
          status: 'ignored',
          reason: 'TRANSFER_ALREADY_FINAL',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
        };
      }
      if (currentStatus === 'paid') {
        await this.ensureSettlementLedger(transfer, { now, actorId });
        await recordEvent({ lastProviderStatus: 'paid', lastProviderStatusCheckedAt: now });
        return {
          status: 'replayed',
          reason: 'TRANSFER_ALREADY_PAID',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
          result: { transferStatus: 'paid' },
        };
      }
      const updated = await this.markTransferPaid(transfer, {
        now,
        env,
        actorId,
        ...(providerReference ? { providerReference } : {}),
        source: 'webhook',
        paidAt: now,
      });
      const final = await recordEvent(
        {
          lastProviderStatus: 'paid',
          lastProviderStatusCheckedAt: now,
          ...(providerReference ? { providerReference } : {}),
        },
      );
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.webhook_applied',
        entity: 'rides.settlement_transfer',
        entityId: String(transfer.transferId),
        after: {
          eventId: eventId || null,
          eventKind: input.eventKind ?? null,
          beforeStatus: currentStatus,
          afterStatus: 'paid',
          rideId,
        },
      });
      return {
        status: 'processed',
        transfer: final ?? updated,
        companyId,
        rideId,
        result: { transferStatus: 'paid', ledgerPosted: true },
      };
    }

    if (nextStatus === 'failed') {
      if (currentStatus === 'paid' || currentStatus === 'reversed' || currentStatus === 'cancelled') {
        await recordEvent({ lastProviderStatus: nextStatus, lastProviderStatusCheckedAt: now });
        return {
          status: 'ignored',
          reason: 'STALE_TRANSFER_FAILURE_IGNORED',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
        };
      }
      const failure = clean(input.failureReason).slice(0, 200) || 'PROVIDER_TRANSFER_FAILED';
      const updated = await applied(
        {
          status: 'failed',
          failedAt: now,
          failureReason: failure,
          lastProviderStatus: 'failed',
          lastProviderStatusCheckedAt: now,
          lastProviderError: failure,
          ...(providerReference && !transfer.providerReference ? { providerReference } : {}),
        },
      );
      return {
        status: 'processed',
        transfer: updated ?? transfer,
        companyId,
        rideId,
        result: { transferStatus: 'failed' },
      };
    }

    if (nextStatus === 'reversed') {
      if (currentStatus === 'reversed') {
        await recordEvent({ lastProviderStatus: 'reversed', lastProviderStatusCheckedAt: now });
        return {
          status: 'replayed',
          reason: 'TRANSFER_ALREADY_REVERSED',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
          result: { transferStatus: 'reversed' },
        };
      }
      if (currentStatus === 'cancelled') {
        return {
          status: 'ignored',
          reason: 'TRANSFER_ALREADY_CANCELLED',
          transfer,
          companyId,
          rideId,
        };
      }
      const updated = await this.markTransferReversed(transfer, {
        now,
        actorId,
        ...(providerReference ? { providerReference } : {}),
        reason: clean(input.failureReason) || 'Provider transfer reversed',
      });
      const final = await recordEvent({ lastProviderStatus: 'reversed', lastProviderStatusCheckedAt: now });
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.settlement.webhook_applied',
        entity: 'rides.settlement_transfer',
        entityId: String(transfer.transferId),
        after: {
          eventId: eventId || null,
          eventKind: input.eventKind ?? null,
          beforeStatus: currentStatus,
          afterStatus: 'reversed',
          rideId,
        },
      });
      return {
        status: 'processed',
        transfer: final ?? updated,
        companyId,
        rideId,
        result: { transferStatus: 'reversed' },
      };
    }

    if (nextStatus === 'cancelled') {
      if (currentStatus === 'cancelled') {
        await recordEvent({ lastProviderStatus: 'cancelled', lastProviderStatusCheckedAt: now });
        return {
          status: 'replayed',
          reason: 'TRANSFER_ALREADY_CANCELLED',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
          result: { transferStatus: 'cancelled' },
        };
      }
      if (currentStatus === 'paid' || currentStatus === 'reversed') {
        return {
          status: 'ignored',
          reason: 'PAID_TRANSFER_CANNOT_BE_CANCELLED',
          transfer,
          companyId,
          rideId,
        };
      }
      const updated = await applied(
        {
          status: 'cancelled',
          cancelledAt: now,
          lastProviderStatus: 'cancelled',
          lastProviderStatusCheckedAt: now,
        },
        { releaseBlockedReason: 1 },
      );
      return {
        status: 'processed',
        transfer: updated ?? transfer,
        companyId,
        rideId,
        result: { transferStatus: 'cancelled' },
      };
    }

    if (nextStatus === 'processing') {
      if (currentStatus === 'paid' || currentStatus === 'reversed' || currentStatus === 'cancelled') {
        await recordEvent({ lastProviderStatus: 'processing', lastProviderStatusCheckedAt: now });
        return {
          status: 'ignored',
          reason: 'TRANSFER_ALREADY_FINAL',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
        };
      }
      if (currentStatus === 'processing') {
        await recordEvent({ lastProviderStatus: 'processing', lastProviderStatusCheckedAt: now });
        return {
          status: 'replayed',
          reason: 'TRANSFER_ALREADY_PROCESSING',
          transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
          companyId,
          rideId,
          result: { transferStatus: 'processing' },
        };
      }
      if (!canApplyRideTransferProviderStatus(currentStatus, 'processing')) {
        return { status: 'ignored', reason: 'TRANSFER_STATUS_UNCHANGED', transfer, companyId, rideId };
      }
      const updated = await applied(
        {
          status: 'processing',
          releasedAt: transfer.releasedAt ?? now,
          lastProviderStatus: 'processing',
          lastProviderStatusCheckedAt: now,
          ...(providerReference && !transfer.providerReference ? { providerReference } : {}),
        },
        { releaseBlockedReason: 1 },
      );
      return {
        status: 'processed',
        transfer: updated ?? transfer,
        companyId,
        rideId,
        result: { transferStatus: 'processing' },
      };
    }

    // nextStatus === 'on_hold'
    if (currentStatus !== 'pending' && currentStatus !== 'on_hold') {
      await recordEvent({ lastProviderStatus: 'on_hold', lastProviderStatusCheckedAt: now });
      return {
        status: 'ignored',
        reason: 'TRANSFER_NO_DOWNGRADE',
        transfer: (await findOneLean(this.transfers, { transferId: transfer.transferId })) ?? transfer,
        companyId,
        rideId,
      };
    }
    const updatedOnHold = await applied(
      {
        status: 'on_hold',
        lastProviderStatus: 'on_hold',
        lastProviderStatusCheckedAt: now,
        ...(providerReference && !transfer.providerReference ? { providerReference } : {}),
      },
    );
    return {
      status: 'processed',
      transfer: updatedOnHold ?? transfer,
      companyId,
      rideId,
      result: { transferStatus: 'on_hold' },
    };
  }

  /**
   * Cancel/reverse handling for cancellation, refund and dispute flows.
   * Never throws: provider failures are recorded as `reversalError` and
   * surfaced through the admin exceptions queue.
   */
  async reverseForRide(input: RideSettlementReverseInput): Promise<{
    status: 'reversed' | 'cancelled' | 'replayed' | 'partial_exception' | 'failed' | 'not_found' | 'skipped';
    transfer?: any;
    reason?: string;
  }> {
    try {
      const companyId = clean(input?.companyId);
      const rideId = clean(input?.rideId);
      if (!companyId || !rideId) return { status: 'skipped', reason: 'MISSING_IDENTITY' };
      const now = normalizeNow(input.now);
      const env = input.env ?? process.env;
      const actorId = clean(input.actorId) || 'settlement_service';
      const transfer = await this.getTransferForRide(companyId, rideId);
      if (!transfer) return { status: 'not_found', reason: 'TRANSFER_NOT_FOUND' };
      let currentStatus = normalizeRideSettlementTransferStatus(transfer.status);
      const decision = decideRideTransferReversal({
        status: currentStatus,
        cancelled: input.cancelled === true,
        refundPaise: input.refundPaise,
        paidPaise: input.paidPaise,
      });
      if (decision.action === 'replay') {
        return { status: currentStatus === 'reversed' ? 'reversed' : 'cancelled', transfer, reason: 'ALREADY_TERMINAL' };
      }
      if (decision.action === 'none') return { status: 'skipped', transfer, reason: 'NOTHING_TO_REVERSE' };
      if (decision.action === 'partial_exception') {
        const reason = decision.reasonCode || 'PARTIAL_REFUND_AFTER_TRANSFER';
        const updated = await this.updateTransfer(transfer.transferId, { reversalError: reason });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.reversal_exception',
          entity: 'rides.settlement_transfer',
          entityId: String(transfer.transferId),
          after: { reasonCode: reason, status: currentStatus, rideId },
        });
        return { status: 'partial_exception', transfer: updated ?? transfer, reason };
      }

      let action = decision.action;
      if (action === 'query_then_cancel' || action === 'query_then_reverse') {
        let query: Awaited<ReturnType<RidesPayoutProviderService['queryTransferStatus']>>;
        try {
          query = await this.providerService().queryTransferStatus({
            companyId,
            riderId: String(transfer.riderId),
            transferId: String(transfer.transferId),
            ...(transfer.providerReference ? { providerReference: String(transfer.providerReference) } : {}),
            amountPaise: resolveRideProviderTransferPaise(transfer),
            env,
            now,
          });
        } catch (error: any) {
          const info = errorInfo(error);
          const reason = info.reasonCode || info.code || 'STATUS_QUERY_FAILED';
          const updated = await this.updateTransfer(transfer.transferId, { reversalError: reason });
          return { status: 'failed', transfer: updated ?? transfer, reason };
        }
        await this.updateTransfer(transfer.transferId, {
          lastProviderStatus: query.status,
          lastProviderStatusCheckedAt: now,
          ...(query.providerReference && query.providerReference !== transfer.providerReference
            ? { providerReference: query.providerReference }
            : {}),
        });
        if (query.status === 'paid') {
          currentStatus = currentStatus === 'processing' ? 'processing' : 'paid';
          action = 'reverse';
        } else if (query.status === 'reversed') {
          const updated = await this.updateTransfer(transfer.transferId, {
            status: 'reversed',
            reversedAt: now,
          });
          return { status: 'reversed', transfer: updated ?? transfer };
        } else if (query.status === 'cancelled') {
          const updated = await this.updateTransfer(transfer.transferId, {
            status: 'cancelled',
            cancelledAt: now,
          });
          return { status: 'cancelled', transfer: updated ?? transfer };
        } else if (query.status === 'processing') {
          action = decision.action === 'query_then_reverse' ? 'reverse' : 'cancel';
        } else {
          action = 'cancel';
        }
      }

      if (action === 'cancel') {
        const attempts = Number(transfer.reversalAttempts || 0);
        return this.cancelTransferInternal(transfer, {
          now,
          env,
          actorId,
          reason: input.reason || 'Ride cancelled/refunded before transfer release',
          attempts,
        });
      }

      // action === 'reverse' (paid transfer)
      const attempts = Number(transfer.reversalAttempts || 0);
      if (!transfer.providerReference) {
        const reason = 'PROVIDER_REFERENCE_MISSING';
        const updated = await this.updateTransfer(transfer.transferId, {
          reversalAttempts: attempts + 1,
          reversalError: reason,
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.reversal_failed',
          entity: 'rides.settlement_transfer',
          entityId: String(transfer.transferId),
          after: { reasonCode: reason, status: currentStatus, rideId },
        });
        return { status: 'failed', transfer: updated ?? transfer, reason };
      }
      let result: Awaited<ReturnType<RidesPayoutProviderService['reverseTransfer']>>;
      try {
        result = await this.providerService().reverseTransfer({
          companyId,
          riderId: String(transfer.riderId),
          transferId: String(transfer.transferId),
          providerReference: String(transfer.providerReference),
          idempotencyKey: `${String(transfer.idempotencyKey)}:reverse:${attempts + 1}`,
          amountPaise: resolveRideProviderTransferPaise(transfer),
          payoutSpeed: clean(transfer.payoutSpeed).toLowerCase() || 'standard',
          reason: input.reason || 'ride_settlement_reversal',
          env,
          now,
        });
      } catch (error: any) {
        const info = errorInfo(error);
        const reason = info.reasonCode || info.code || 'TRANSFER_REVERSE_FAILED';
        const updated = await this.updateTransfer(transfer.transferId, {
          reversalAttempts: attempts + 1,
          reversalError: reason,
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.reversal_failed',
          entity: 'rides.settlement_transfer',
          entityId: String(transfer.transferId),
          after: {
            reasonCode: reason,
            status: currentStatus,
            rideId,
            providerStatus: info.providerStatus ?? null,
          },
        });
        return { status: 'failed', transfer: updated ?? transfer, reason };
      }
      if (result.status !== 'reversed') {
        const reason =
          result.status === 'failed'
            ? clean(result.failureReason) || 'PROVIDER_REVERSE_FAILED'
            : `PROVIDER_REVERSE_NOT_CONFIRMED:${result.status}`;
        const updated = await this.updateTransfer(transfer.transferId, {
          reversalAttempts: attempts + 1,
          reversalError: reason,
          lastProviderStatus: result.status,
          lastProviderStatusCheckedAt: now,
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.settlement.reversal_failed',
          entity: 'rides.settlement_transfer',
          entityId: String(transfer.transferId),
          after: { reasonCode: reason, status: currentStatus, providerStatus: result.status, rideId },
        });
        return { status: 'failed', transfer: updated ?? transfer, reason };
      }
      const reversed = await this.markTransferReversed(transfer, {
        now,
        actorId,
        providerReference: result.providerReference || transfer.providerReference,
        reason: input.reason || 'Ride refund/cancellation after transfer',
      });
      const final =
        (await this.updateTransfer(
          transfer.transferId,
          { reversalAttempts: attempts + 1 },
          { reversalError: 1 },
        )) ?? reversed;
      return { status: 'reversed', transfer: final };
    } catch (error: any) {
      const info = errorInfo(error);
      return { status: 'failed', reason: info.reasonCode || info.code || 'REVERSAL_FAILED' };
    }
  }

  private async cancelTransferInternal(
    transfer: any,
    args: { now: Date; env: NodeJS.ProcessEnv; actorId: string; reason: string; attempts: number },
  ): Promise<{ status: 'cancelled' | 'failed'; transfer?: any; reason?: string }> {
    const companyId = String(transfer.companyId);
    const rideId = String(transfer.rideId);
    if (!transfer.providerReference) {
      const updated = await this.updateTransfer(
        transfer.transferId,
        {
          status: 'cancelled',
          cancelledAt: args.now,
          reversalAttempts: args.attempts + 1,
          lastProviderStatus: 'cancelled',
        },
        { releaseBlockedReason: 1, reversalError: 1 },
      );
      await this.writeAudit({
        companyId,
        actorId: args.actorId,
        action: 'rides.settlement.transfer_cancelled',
        entity: 'rides.settlement_transfer',
        entityId: String(transfer.transferId),
        after: { status: 'cancelled', rideId, reason: args.reason, providerCalled: false },
      });
      return { status: 'cancelled', transfer: updated ?? transfer };
    }
    let result: Awaited<ReturnType<RidesPayoutProviderService['cancelTransfer']>>;
    try {
      result = await this.providerService().cancelTransfer({
        companyId,
        riderId: String(transfer.riderId),
        transferId: String(transfer.transferId),
        providerReference: String(transfer.providerReference),
        idempotencyKey: `${String(transfer.idempotencyKey)}:cancel:${args.attempts + 1}`,
        reason: args.reason,
        env: args.env,
        now: args.now,
      });
    } catch (error: any) {
      const info = errorInfo(error);
      const reason = info.reasonCode || info.code || 'TRANSFER_CANCEL_FAILED';
      const updated = await this.updateTransfer(transfer.transferId, {
        reversalAttempts: args.attempts + 1,
        reversalError: reason,
      });
      await this.writeAudit({
        companyId,
        actorId: args.actorId,
        action: 'rides.settlement.reversal_failed',
        entity: 'rides.settlement_transfer',
        entityId: String(transfer.transferId),
        after: { reasonCode: reason, status: String(transfer.status), rideId, providerStatus: info.providerStatus ?? null },
      });
      return { status: 'failed', transfer: updated ?? transfer, reason };
    }
    if (result.status === 'paid') {
      // Provider reports it was already paid: mark paid and reverse it.
      const paid = await this.markTransferPaid(transfer, {
        now: args.now,
        env: args.env,
        actorId: args.actorId,
        providerReference: result.providerReference || transfer.providerReference,
        source: 'cancel_status_query',
      });
      return this.reverseForRide({
        companyId,
        rideId,
        refundPaise: Math.max(1, Number(transfer.riderTransferPaise) || 1),
        paidPaise: Math.max(1, Number(transfer.riderTransferPaise) || 1),
        reason: args.reason,
        actorId: args.actorId,
        now: args.now,
        env: args.env,
      }) as any;
    }
    if (result.status !== 'cancelled' && result.status !== 'reversed' && result.status !== 'failed') {
      const reason = `PROVIDER_CANCEL_NOT_CONFIRMED:${result.status}`;
      const updated = await this.updateTransfer(transfer.transferId, {
        reversalAttempts: args.attempts + 1,
        reversalError: reason,
        lastProviderStatus: result.status,
        lastProviderStatusCheckedAt: args.now,
      });
      return { status: 'failed', transfer: updated ?? transfer, reason };
    }
    if (result.status === 'failed') {
      const reason = clean(result.failureReason) || 'PROVIDER_CANCEL_FAILED';
      const updated = await this.updateTransfer(transfer.transferId, {
        reversalAttempts: args.attempts + 1,
        reversalError: reason,
        lastProviderStatus: 'failed',
        lastProviderStatusCheckedAt: args.now,
      });
      return { status: 'failed', transfer: updated ?? transfer, reason };
    }
    const updated = await this.updateTransfer(
      transfer.transferId,
      {
        status: 'cancelled',
        cancelledAt: args.now,
        reversalAttempts: args.attempts + 1,
        lastProviderStatus: result.status,
        lastProviderStatusCheckedAt: args.now,
        ...(result.providerReference ? { providerReference: result.providerReference } : {}),
      },
      { releaseBlockedReason: 1, reversalError: 1 },
    );
    await this.writeAudit({
      companyId,
      actorId: args.actorId,
      action: 'rides.settlement.transfer_cancelled',
      entity: 'rides.settlement_transfer',
      entityId: String(transfer.transferId),
      before: { status: String(transfer.status ?? '') },
      after: { status: 'cancelled', rideId, reason: args.reason, providerStatus: result.status },
    });
    return { status: 'cancelled', transfer: updated ?? transfer };
  }

  async listTransfers(
    user: AuthUser,
    query: RideSettlementQueryDto | Record<string, any> = {},
  ): Promise<Record<string, any>[]> {
    const companyId = this.adminCompanyId(user);
    const filter: Record<string, any> = { companyId };
    if (query?.status) {
      filter.status = normalizeRideSettlementTransferStatus(query.status, 'status');
    }
    if (clean(query?.riderId)) filter.riderId = clean(query.riderId);
    const from = query?.from ? new Date(String(query.from)) : null;
    const to = query?.to ? new Date(String(query.to)) : null;
    if (from && !Number.isFinite(from.getTime())) {
      throw new BadRequestException({ code: RIDE_SETTLEMENT_TRANSFER_INVALID, message: 'from must be a valid date' });
    }
    if (to && !Number.isFinite(to.getTime())) {
      throw new BadRequestException({ code: RIDE_SETTLEMENT_TRANSFER_INVALID, message: 'to must be a valid date' });
    }
    if (from || to) {
      filter.createdAt = {
        ...(from ? { $gte: from } : {}),
        ...(to ? { $lte: to } : {}),
      };
    }
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 50)));
    const rows = await findManyLean(this.transfers, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => this.toTransferDto(row));
  }

  private async loadFinancialMap(
    companyId: string,
    rideIds: string[],
  ): Promise<Map<string, Record<string, any>> | undefined> {
    if (!this.financials || !rideIds.length) return undefined;
    const rows = await findManyLean(
      this.financials,
      { companyId, rideId: { $in: rideIds } },
      undefined,
      { limit: 5000 },
    );
    const map = new Map<string, Record<string, any>>();
    for (const row of rows) {
      if (row?.rideId) map.set(String(row.rideId), row);
    }
    return map;
  }

  private async loadSettlementLedgerEntries(companyId: string): Promise<any[] | undefined> {
    const model = this.ledgerEntriesModel;
    if (!model || typeof model.find !== 'function') return undefined;
    return findManyLean(
      model,
      { companyId, type: { $in: ['settlement_payout', 'payout_fee'] } },
      undefined,
      { limit: 100_000 },
    );
  }

  async listExceptions(
    user: AuthUser,
    options: { now?: Date } = {},
  ): Promise<RideSettlementExceptionShape[]> {
    const companyId = this.adminCompanyId(user);
    const transfers = await findManyLean(this.transfers, { companyId }, undefined, {
      sort: { createdAt: -1 },
      limit: 5000,
    });
    const rideIds = [...new Set(transfers.map((row) => String(row.rideId ?? '')).filter(Boolean))];
    const financialMap = await this.loadFinancialMap(companyId, rideIds);
    const ledgerEntries = await this.loadSettlementLedgerEntries(companyId);
    return deriveRideSettlementExceptions({
      companyId,
      transfers: transfers as RideSettlementTransferLike[],
      ...(financialMap ? { financialByRide: financialMap } : {}),
      ...(ledgerEntries !== undefined ? { ledgerEntries } : {}),
      now: options.now,
    });
  }

  async reconcile(
    user: AuthUser,
    dto: RideSettlementReconcileRequestDto | Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.adminCompanyId(user);
    const periodFrom = new Date(String(dto?.periodFrom ?? ''));
    const periodTo = new Date(String(dto?.periodTo ?? ''));
    if (!Number.isFinite(periodFrom.getTime()) || !Number.isFinite(periodTo.getTime())) {
      throw new BadRequestException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'INVALID_PERIOD',
        message: 'periodFrom and periodTo must be valid dates',
      });
    }
    if (periodFrom.getTime() > periodTo.getTime()) {
      throw new BadRequestException({
        code: RIDE_SETTLEMENT_TRANSFER_INVALID,
        reasonCode: 'INVALID_PERIOD',
        message: 'periodFrom must be before or equal to periodTo',
      });
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const transfers = await findManyLean(
      this.transfers,
      {
        companyId,
        createdAt: { $gte: periodFrom, $lte: periodTo },
      },
      undefined,
      { sort: { createdAt: 1 }, limit: 100_000 },
    );
    const rideIds = [...new Set(transfers.map((row) => String(row.rideId ?? '')).filter(Boolean))];
    const financialMap = await this.loadFinancialMap(companyId, rideIds);
    const ledgerEntries = (await this.loadSettlementLedgerEntries(companyId)) ?? [];
    const result = buildRideSettlementReconciliation({
      companyId,
      periodFrom,
      periodTo,
      transfers: transfers as RideSettlementTransferLike[],
      ...(financialMap ? { financialByRide: financialMap } : {}),
      ledgerEntries,
      now: periodTo.getTime() < now.getTime() ? periodTo : now,
    });
    await this.writeAudit({
      companyId,
      actorId: clean((user as any)?.sub ?? (user as any)?.email) || 'admin',
      action: 'rides.settlement.reconciled',
      entity: 'rides.settlement',
      entityId: `reconcile_settlement_${periodFrom.toISOString()}_${periodTo.toISOString()}`,
      after: {
        periodFrom: result.periodFrom,
        periodTo: result.periodTo,
        matchedCount: result.matchedCount,
        exceptionCount: result.exceptionCount,
        totalRiderTransferPaise: result.totalRiderTransferPaise,
        ledgerDriftPaise: result.ledgerDriftPaise,
      },
    });
    return result;
  }
}
