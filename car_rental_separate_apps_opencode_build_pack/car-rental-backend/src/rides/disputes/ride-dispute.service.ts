import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type {
  RideDisputeRequestDto,
  RideDisputeResolveDto,
} from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { RideRefundService } from '../finance/ride-refund.service';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { CustomerCashbackService } from '../../delivery/rewards/customer-cashback.service';
import { CustomerDiscountService } from '../../delivery/rewards/customer-discount.service';
import { isCustomerDiscountEnabled } from '../../delivery/rewards/rewards-feature-flags';
import { MilestoneOutboxService } from '../../delivery/rewards/milestone-outbox.service';
import {
  MILESTONE_OUTBOX_TYPES,
  deterministicOutboxEventId,
} from '../../delivery/rewards/milestone-engine.rules';
import { buildRideRefundSnapshot } from '../finance/ride-refund.rules';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { buildRideTransitionSet, planRideTransition } from '../rides/ride-state';
import {
  createDoc,
  findManyLean,
  findOneLean,
  normalizeNow,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  buildRideDisputeEvidenceSnapshot,
  buildRideDisputeResolutionSnapshot,
  evaluateRideDisputeResolution,
  normalizeRideDisputeEvidenceRefs,
} from './ride-dispute.rules';
import {
  RideDispute,
  type RideDisputeDocument,
} from './schemas/ride-dispute.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

/**
 * Local Rides dispute + post-completion refund/reversal flow (Phase 3.5).
 *
 * Customer opens a dispute on a completed ride (`completed -> disputed`);
 * admins resolve it (`reject`, `refund`, `adjust`, `close`) with audited ride
 * transitions and append-only ledger reversals (full refunds mirror original
 * entries; partial refunds post deterministic pro-rata reversal entries).
 * Original financials/ledger entries are never edited.
 */

function clean(value: unknown, label: string, maxLength = 1000): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  if (text.length > maxLength) throw new BadRequestException(`${label} must be ${maxLength} characters or fewer`);
  return text;
}

function actorIdOf(user: AuthUser): string {
  return String((user as any)?.sub || (user as any)?.email || 'admin').trim() || 'admin';
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function newDisputeId(now: Date): string {
  return `rds_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
}

export function toRideDisputeDto(row: any): Record<string, any> {
  return {
    disputeId: String(row?.disputeId ?? ''),
    rideId: String(row?.rideId ?? ''),
    status: String(row?.status ?? 'open'),
    ...(row?.reasonCode ? { reasonCode: String(row.reasonCode) } : {}),
    ...(row?.resolution ? { resolution: String(row.resolution) } : {}),
    ...(row?.refundPaise !== undefined && row?.refundPaise !== null
      ? { refundPaise: Math.max(0, Math.trunc(Number(row.refundPaise) || 0)) }
      : {}),
    ...(row?.adjustmentPaise !== undefined && row?.adjustmentPaise !== null
      ? { adjustmentPaise: Math.trunc(Number(row.adjustmentPaise) || 0) }
      : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
    ...(iso(row?.resolvedAt) ? { resolvedAt: iso(row.resolvedAt) } : {}),
    ...(row?.customerId ? { customerId: String(row.customerId) } : {}),
    ...(row?.riderId ? { riderId: String(row.riderId) } : {}),
    ...(row?.description ? { description: String(row.description) } : {}),
    ...(Array.isArray(row?.evidenceRefs) ? { evidenceRefs: [...row.evidenceRefs] } : {}),
    ...(row?.evidenceSnapshot && typeof row.evidenceSnapshot === 'object'
      ? { evidenceSnapshot: row.evidenceSnapshot }
      : {}),
    ...(row?.evidenceSnapshotHash ? { evidenceSnapshotHash: String(row.evidenceSnapshotHash) } : {}),
    ...(row?.resolutionSnapshot && typeof row.resolutionSnapshot === 'object'
      ? { resolutionSnapshot: row.resolutionSnapshot }
      : {}),
    ...(row?.action ? { action: String(row.action) } : {}),
    ...(Array.isArray(row?.reversalEntryIds) && row.reversalEntryIds.length
      ? { reversalEntryIds: [...row.reversalEntryIds] } : {}),
    ...(row?.adjustmentEntryId ? { adjustmentEntryId: String(row.adjustmentEntryId) } : {}),
    ...(row?.refundSnapshot ? { refund: row.refundSnapshot } : {}),
  };
}

@Injectable()
export class RideDisputeService {
  constructor(
    @InjectModel(RideDispute.name) private readonly disputes: Model<RideDisputeDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    private readonly refunds: RideRefundService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly settlement?: RideSettlementTransferService,
    @Optional() private readonly milestoneOutbox?: MilestoneOutboxService,
    @Optional() private readonly cashback?: CustomerCashbackService,
    @Optional() private readonly discount?: CustomerDiscountService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  async openDispute(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RideDisputeRequestDto | Record<string, any>,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const rideId = clean(rideIdInput, 'rideId', 120);
    const reasonCode = clean((dto as any)?.reasonCode, 'reasonCode', 64);
    const description = clean((dto as any)?.description, 'description', 1000);
    const evidenceRefs = normalizeRideDisputeEvidenceRefs((dto as any)?.evidenceRefs);
    const now = normalizeNow(options.now);

    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride does not belong to this customer' });
    }

    const existing = await findOneLean(this.disputes, {
      companyId,
      rideId,
      status: { $in: ['open', 'under_review'] },
    });
    if (existing) {
      return {
        ok: true,
        rideId,
        status: 'disputed',
        disputeId: String(existing.disputeId),
        message: 'Dispute already open',
      };
    }
    if (String(ride.status) !== 'completed') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'DISPUTE_REQUIRES_COMPLETED_RIDE',
        message: `Dispute can only be opened on a completed ride (status ${String(ride.status)})`,
        rideId,
        status: String(ride.status),
      });
    }

    const disputeId = newDisputeId(now);
    const { snapshot: evidenceSnapshot, hash: evidenceSnapshotHash } = buildRideDisputeEvidenceSnapshot(
      ride,
      { disputeId, reasonCode, description, evidenceRefs, now },
    );
    const disputeSnapshot = {
      disputeId,
      status: 'open',
      reasonCode,
      description,
      evidenceRefs,
      evidenceSnapshot,
      evidenceSnapshotHash,
      openedAt: now.toISOString(),
    };
    const planned = planRideTransition({
      ride,
      to: 'disputed',
      actor: { type: 'customer', id: customerId },
      reasonCode,
      note: description,
      patch: { dispute: disputeSnapshot },
      now,
    });
    const fromVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: 'completed', version: fromVersion },
      { $set: buildRideTransitionSet(planned) },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed before dispute could be opened',
        rideId,
      });
    }
    const created = await createDoc(this.disputes, {
      disputeId,
      companyId,
      rideId,
      customerId,
      ...(ride.assignment?.riderId ? { riderId: String(ride.assignment.riderId) } : {}),
      status: 'open',
      reasonCode,
      description,
      evidenceRefs,
      evidenceSnapshot,
      evidenceSnapshotHash,
      reversalEntryIds: [],
      openedAt: now,
      version: 0,
    });
    await this.writeAudit(planned.audit);
    await this.writeAudit({
      companyId,
      actorId: customerId,
      action: 'rides.dispute.opened',
      entity: 'rides.dispute',
      entityId: disputeId,
      after: {
        disputeId,
        rideId,
        status: 'open',
        reasonCode,
        evidenceRefs: evidenceRefs.length,
        evidenceSnapshotHash,
      },
    });
    const assignedRiderId = String(
      created.riderId ?? ride.assignment?.riderId ?? '',
    ).trim();
    if (assignedRiderId) {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: assignedRiderId,
        event: 'dispute.opened',
        data: { disputeId, rideId, reasonCode },
        dedupeKey: `dispute:${disputeId}:opened`,
        now,
        env: options.env,
      });
    }
    return {
      ok: true,
      rideId,
      status: 'disputed',
      disputeId: String(created.disputeId),
      message: 'Dispute opened',
    };
  }

  async listDisputes(
    user: AuthUser,
    query: Record<string, any> = {},
  ): Promise<Record<string, any>[]> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    const filter: Record<string, any> = { companyId };
    if (query?.status !== undefined && String(query.status).trim() !== '') filter.status = String(query.status).trim();
    if (query?.rideId !== undefined && String(query.rideId).trim() !== '') filter.rideId = String(query.rideId).trim();
    if (query?.riderId !== undefined && String(query.riderId).trim() !== '') {
      filter.riderId = String(query.riderId).trim();
    }
    const rows = await findManyLean(this.disputes, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => toRideDisputeDto(row));
  }

  async resolveDispute(
    user: AuthUser,
    disputeIdInput: string,
    dto: RideDisputeResolveDto | Record<string, any>,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const actorId = actorIdOf(user);
    const disputeId = clean(disputeIdInput, 'disputeId', 120);
    const now = normalizeNow(options.now);
    const dispute = await findOneLean(this.disputes, { companyId, disputeId });
    if (!dispute) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Dispute not found', disputeId });
    }
    if (dispute.status === 'resolved' || dispute.status === 'rejected') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'DISPUTE_ALREADY_RESOLVED',
        message: `Dispute is already ${String(dispute.status)}`,
        disputeId,
      });
    }
    const rideId = String(dispute.rideId);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    const totalChargePaise = Math.max(
      0,
      Math.trunc(
        Number(ride.fareSnapshot?.totalChargePaise ?? ride.amountDuePaise ?? ride.amountPaidPaise ?? 0) || 0,
      ),
    );
    const evaluation = evaluateRideDisputeResolution({
      action: dto?.action,
      refundPaise: (dto as any)?.refundPaise,
      adjustmentPaise: (dto as any)?.adjustmentPaise,
      totalChargePaise,
      note: (dto as any)?.note,
    });
    if (String(ride.status) !== 'disputed') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_NOT_DISPUTED',
        message: `Ride status '${String(ride.status)}' cannot resolve a dispute; expected 'disputed'`,
        rideId,
        status: String(ride.status),
      });
    }

    const riderId = String(ride.assignment?.riderId ?? dispute.riderId ?? '').trim();
    const patch: Record<string, any> = {};
    let refundSnapshot: Record<string, any> | undefined;
    let reversalEntryIds: string[] = [];
    let adjustmentEntryId: string | undefined;

    if (evaluation.reverseLedgerEntries) {
      const reversed = await this.refunds.reverseRideLedgerEntries({
        companyId,
        rideId,
        ...(riderId ? { riderId } : {}),
        refundPaise: evaluation.refundPaise,
        totalChargePaise,
        reason: `Dispute ${String(dispute.reasonCode)}: ${evaluation.resolution}`,
        actorId,
        now,
      });
      reversalEntryIds = reversed.reversalEntryIds;
      if (riderId && this.milestoneOutbox) {
        const completedAtRaw = ride.completedAt ? new Date(ride.completedAt) : null;
        const completedAt =
          completedAtRaw && Number.isFinite(completedAtRaw.getTime())
            ? completedAtRaw.toISOString()
            : undefined;
        try {
          await this.milestoneOutbox.appendEvent({
            eventId: deterministicOutboxEventId({
              type: MILESTONE_OUTBOX_TYPES.tripReversed,
              companyId,
              subjectKey: rideId,
              suffix: disputeId,
            }),
            companyId,
            type: MILESTONE_OUTBOX_TYPES.tripReversed,
            payload: {
              rideId,
              riderId,
              ...(ride.customerId ? { customerId: String(ride.customerId) } : {}),
              service: 'ride',
              reversedAt: now.toISOString(),
              refundPaise: evaluation.refundPaise,
              reason: evaluation.resolution,
              ...(completedAt ? { completedAt } : {}),
            },
            now,
          });
        } catch {
          /* reversal is recorded; reconciler recomputes canonical progress */
        }
      }
      const amountPaidPaise = Math.max(0, Math.trunc(Number(ride.amountPaidPaise) || 0)) || totalChargePaise;
      refundSnapshot = buildRideRefundSnapshot({
        companyId,
        rideId,
        riderId: riderId || null,
        kind: 'dispute',
        paymentMode: ride.paymentMode ?? ride.payment?.mode ?? null,
        paymentStatusBefore: ride.paymentStatus ?? ride.payment?.status ?? null,
        amountPaidPaise,
        refundDuePaise: evaluation.refundPaise,
        feePaise: 0,
        reasonCode: String(dispute.reasonCode),
        actorId,
        now,
        reversalEntryIds: reversed.reversalEntryIds,
        reversedOriginalEntryIds: reversed.reversedOriginalEntryIds,
        partial: evaluation.refundPaise < totalChargePaise,
      });
      const nextPayment = {
        ...(ride.payment && typeof ride.payment === 'object' ? ride.payment : {}),
        refundId: refundSnapshot.refundId,
        refundAmountPaise: refundSnapshot.amountPaise,
        refundStatus: refundSnapshot.status,
        ...(refundSnapshot.providerRefund ? { providerRefund: refundSnapshot.providerRefund } : {}),
        refundedAt: refundSnapshot.processedAt,
      };
      patch.refund = refundSnapshot;
      patch.payment = nextPayment;
      patch.paymentStatus = refundSnapshot.paymentStatusAfter;
    } else if (evaluation.postAdjustment) {
      if (!riderId) {
        throw new UnprocessableEntityException({
          code: 'RIDE_REFUND_NOT_ALLOWED',
          message: 'Ride has no assigned rider for an adjustment',
          rideId,
        });
      }
      const adjustment = await this.refunds.postDisputeAdjustment({
        companyId,
        riderId,
        rideId,
        disputeId,
        adjustmentPaise: evaluation.adjustmentPaise,
        reason: evaluation.resolution,
        actorId,
        now,
      });
      adjustmentEntryId = String(adjustment.entryId);
    }

    const evidenceSnapshotHash = String(dispute.evidenceSnapshotHash ?? ride.dispute?.evidenceSnapshotHash ?? '').trim();
    const resolutionSnapshot = buildRideDisputeResolutionSnapshot({
      disputeId,
      action: evaluation.action,
      disputeStatus: evaluation.disputeStatus,
      nextRideStatus: evaluation.nextRideStatus,
      rideStatusBefore: String(ride.status),
      refundPaise: evaluation.refundPaise,
      adjustmentPaise: evaluation.adjustmentPaise,
      reversalEntryIds,
      adjustmentEntryId,
      resolution: evaluation.resolution,
      totalChargePaise,
      ...(evidenceSnapshotHash ? { evidenceSnapshotHash } : {}),
      now,
    });
    const disputeAfter = {
      ...(ride.dispute && typeof ride.dispute === 'object' ? ride.dispute : {}),
      disputeId,
      status: evaluation.disputeStatus,
      action: evaluation.action,
      resolution: evaluation.resolution,
      ...(evidenceSnapshotHash ? { evidenceSnapshotHash } : {}),
      resolutionSnapshot,
      ...(evaluation.refundPaise > 0 ? { refundPaise: evaluation.refundPaise } : {}),
      ...(evaluation.adjustmentPaise !== 0 ? { adjustmentPaise: evaluation.adjustmentPaise } : {}),
      resolvedAt: now.toISOString(),
      resolvedBy: actorId,
    };
    patch.dispute = disputeAfter;
    const planned = planRideTransition({
      ride,
      to: evaluation.nextRideStatus,
      actor: { type: 'admin', id: actorId },
      reasonCode: `DISPUTE_${evaluation.action.toUpperCase()}`,
      note: evaluation.resolution,
      patch,
      now,
    });
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: 'disputed', version: currentVersion },
      { $set: buildRideTransitionSet(planned) },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed before dispute resolution completed',
        rideId,
      });
    }

    const disputeSet: Record<string, any> = {
      status: evaluation.disputeStatus,
      action: evaluation.action,
      resolution: evaluation.resolution,
      resolutionSnapshot,
      ...(evidenceSnapshotHash ? { evidenceSnapshotHash } : {}),
      ...(evaluation.refundPaise > 0 ? { refundPaise: evaluation.refundPaise, amountPaise: evaluation.refundPaise } : {}),
      ...(evaluation.adjustmentPaise !== 0 ? { adjustmentPaise: evaluation.adjustmentPaise } : {}),
      ...(reversalEntryIds.length ? { reversalEntryIds } : {}),
      ...(adjustmentEntryId ? { adjustmentEntryId } : {}),
      ...(refundSnapshot ? { refundSnapshot } : {}),
      resolvedAt: now,
      resolvedBy: actorId,
    };
    await updateOneModel(
      this.disputes,
      { companyId, disputeId },
      { $set: disputeSet, $inc: { version: 1 } },
    );
    const updatedDispute =
      (await findOneLean(this.disputes, { companyId, disputeId })) ?? {
        ...dispute,
        ...disputeSet,
        version: Number(dispute.version ?? 0) + 1,
      };
    if (this.settlement && evaluation.reverseLedgerEntries && evaluation.refundPaise > 0) {
      // Phase 5.3: full refunds after transfer reverse the provider transfer;
      // partial refunds after a paid transfer are flagged as exceptions.
      try {
        await this.settlement.reverseForRide({
          companyId,
          rideId,
          refundPaise: evaluation.refundPaise,
          paidPaise:
            Math.max(0, Math.trunc(Number(ride.amountPaidPaise) || 0)) || totalChargePaise,
          cancelled: false,
          reason: `Dispute ${String(dispute.reasonCode)}: ${evaluation.resolution}`,
          actorId,
          now,
        });
      } catch {
        /* settlement reversal never blocks dispute resolution */
      }
    }
    if (
      (this.cashback || this.discount) &&
      ride.customerId &&
      (evaluation.refundPaise > 0 || evaluation.reverseLedgerEntries)
    ) {
      try {
        if (isCustomerDiscountEnabled() && this.discount) {
          await this.discount.reverseRideDiscount({
            companyId,
            customerId: String(ride.customerId),
            rideId,
            reason: `dispute_${evaluation.action}`,
            now,
          });
        } else if (this.cashback) {
          await this.cashback.reverseRideCashback({
            companyId,
            customerId: String(ride.customerId),
            rideId,
            reason: `dispute_${evaluation.action}`,
            now,
          });
        }
      } catch {
        /* reward reversal never blocks dispute resolution */
      }
    }
    await this.writeAudit(planned.audit);
    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.dispute.resolved',
      entity: 'rides.dispute',
      entityId: disputeId,
      before: { status: String(dispute.status), rideId },
      after: {
        status: evaluation.disputeStatus,
        action: evaluation.action,
        rideId,
        nextRideStatus: evaluation.nextRideStatus,
        refundPaise: evaluation.refundPaise,
        adjustmentPaise: evaluation.adjustmentPaise,
        reversalEntryIds,
        adjustmentEntryId: adjustmentEntryId ?? null,
        resolution: evaluation.resolution,
        evidenceSnapshotHash: evidenceSnapshotHash || null,
        resolutionSnapshotCapturedAt: resolutionSnapshot.capturedAt,
      },
    });
    const disputeCustomerId = String(ride.customerId ?? dispute.customerId ?? '').trim();
    if (disputeCustomerId) {
      if (evaluation.refundPaise > 0) {
        const refundId = String((refundSnapshot as any)?.refundId ?? disputeId);
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'customer',
          principalId: disputeCustomerId,
          event: 'payment.refund_initiated',
          data: { rideId, refundId, amountPaise: evaluation.refundPaise },
          dedupeKey: `payment:${rideId}:refund_initiated:${refundId}`,
          now,
          env: options.env,
        });
      }
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'customer',
        principalId: disputeCustomerId,
        event: 'dispute.resolved',
        data: {
          disputeId,
          rideId,
          action: evaluation.action,
          status: evaluation.disputeStatus,
        },
        dedupeKey: `dispute:${disputeId}:resolved`,
        now,
        env: options.env,
      });
    }
    return toRideDisputeDto(updatedDispute);
  }
}
