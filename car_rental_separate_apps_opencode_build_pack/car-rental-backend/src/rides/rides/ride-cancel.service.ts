import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import type { RideCancelRequestDto } from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { planRideTransition } from './ride-state';
import {
  applyRidePassFreeCancellation,
  buildRideCancellationSnapshot,
  evaluateRideCancellation,
  normalizeRideCancellationPolicy,
  type RideCancellationActor,
  type RideDriverMovementEvidence,
} from './ride-cancel.rules';
import { RidePassEntitlementService } from '../pass/ride-pass-entitlement.service';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { RidePenaltyService } from '../penalties/ride-penalty.service';
import { RIDE_DRIVER_NO_SHOW_REASON_CODE } from '../penalties/ride-penalty.rules';
import { buildRideDriverMovementEvidence } from './ride-charge-evidence.rules';
import { RideRefundService } from '../finance/ride-refund.service';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { CustomerCashbackService } from '../../delivery/rewards/customer-cashback.service';
import { CustomerDiscountService } from '../../delivery/rewards/customer-discount.service';
import { isCustomerDiscountEnabled } from '../../delivery/rewards/rewards-feature-flags';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { isRidePaymentProduction } from '../finance/ride-payment.rules';
import {
  applyRideProviderRefundResult,
  buildRideRefundSnapshot,
  RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE,
  type RideRefundSnapshot,
} from '../finance/ride-refund.rules';
import { Ride, type RideDocument } from './schemas/ride.schema';
import { RideAssignment, type RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { RideOffer, type RideOfferDocument } from '../dispatch/schemas/ride-offer.schema';
import {
  findManyLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateOneModel,
} from './ride-store.utils';
import { toRideCancellationResultDto, toRideDto } from './ride-view';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { resolveRideRematchOnDriverCancel } from '../dispatch/ride-lifecycle.rules';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

export interface RideCancelOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  driverMovement?: RideDriverMovementEvidence | null;
  /** Override driver-cancel re-match policy for this call. */
  rematch?: boolean;
}

async function updateManySafe(model: any, filter: Record<string, any>, update: Record<string, any>): Promise<number> {
  if (!model) return 0;
  try {
    if (typeof model.updateMany === 'function') {
      const result = await model.updateMany(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
    if (typeof model.updateOne === 'function') {
      const result = await model.updateOne(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
  } catch {
    /* best-effort release/cleanup */
  }
  return 0;
}

/**
 * Local Rides cancellation service v1 (Phase 2.3).
 *
 * Applies pure cancellation policy, validates the locked transition, updates
 * the ride with optimistic locking (realtime event + timeline + audit), frees
 * active assignments/leases, cancels open offers and restores driver
 * availability to ONLINE.
 */
@Injectable()
export class RideCancelService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly dispatch?: RideDispatchService,
    @Optional() private readonly refunds?: RideRefundService,
    @Optional() private readonly gateway?: RidesPaymentProviderService,
    @Optional() private readonly settlement?: RideSettlementTransferService,
    @Optional() private readonly passes?: RidePassEntitlementService,
    @Optional() private readonly penalties?: RidePenaltyService,
    @Optional() private readonly presence?: RidesPresenceService,
    @Optional() private readonly cashback?: CustomerCashbackService,
    @Optional() private readonly discount?: CustomerDiscountService,
    @Optional() private readonly notifications?: RidePushDispatcherService,
    @Optional() private readonly eventNotifications?: NotificationDispatchService,
  ) {}

  async cancelByCustomer(
    customer: RideCustomerPrincipal,
    rideId: string,
    dto: RideCancelRequestDto,
    options: RideCancelOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const ride = await this.loadRide(companyId, rideId);
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Not allowed to cancel this ride' });
    }
    return this.cancelRide({
      ride,
      companyId,
      cancelledBy: 'customer',
      actorId: customerId,
      dto,
      now: normalizeNow(options.now),
      env: options.env,
      driverMovement: options.driverMovement,
    });
  }

  /** Ops/staff cancel (POST /admin/rides/:id/cancel); audited with refund snapshot. */
  async cancelByOps(
    user: AuthUser,
    rideId: string,
    dto: RideCancelRequestDto,
    options: RideCancelOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    const actorId = String((user as any)?.sub || user?.email || 'ops').trim() || 'ops';
    const ride = await this.loadRide(companyId, rideId);
    return this.cancelRide({
      ride,
      companyId,
      cancelledBy: 'ops',
      actorId,
      dto,
      now: normalizeNow(options.now),
      env: options.env,
      driverMovement: options.driverMovement,
    });
  }

  async cancelByRider(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideCancelRequestDto,
    options: RideCancelOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    const ride = await this.loadRide(companyId, rideId);
    const assignedRiderId = String(ride.assignment?.riderId || '').trim();
    if (assignedRiderId !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const result = await this.cancelRide({
      ride,
      companyId,
      cancelledBy: 'driver',
      actorId: riderId,
      dto,
      now,
      env,
      driverMovement: options.driverMovement,
    });
    const shouldRematch = options.rematch === true || (options.rematch !== false && resolveRideRematchOnDriverCancel(env));
    if (shouldRematch && this.dispatch) {
      try {
        const reopened = await this.dispatch.reopenForRematch({
          companyId,
          rideId: String(ride.rideId),
          now,
          env,
          reasonCode: dto.reasonCode,
          excludeRiderIds: [riderId],
          actor: { type: 'driver', id: riderId },
        });
        if (reopened.reopened && reopened.ride) {
          return { ...result, ride: toRideDto(reopened.ride) };
        }
      } catch {
        /* keep the cancelled_by_driver outcome when re-match cannot start */
      }
    }
    return result;
  }

  private async executeProviderRefund(args: {
    companyId: string;
    ride: any;
    refundSnapshot: RideRefundSnapshot;
    reasonCode: string;
    env: NodeJS.ProcessEnv;
    now: Date;
  }): Promise<RideRefundSnapshot> {
    const { companyId, ride, refundSnapshot, reasonCode, env, now } = args;
    const payment = ride?.payment && typeof ride.payment === 'object' ? ride.payment : {};
    const paymentReference = String(
      payment.providerPaymentId ??
        payment.paymentReference ??
        payment.order?.providerPaymentId ??
        ride?.paymentReference ??
        '',
    ).trim();
    const gatewayProvider = String(env?.RIDES_GATEWAY_PROVIDER || '').trim() || 'rides-payment-gateway';
    if (!paymentReference) {
      return applyRideProviderRefundResult(refundSnapshot, {
        status: 'failed',
        provider: gatewayProvider,
        live: false,
        devMode: !isRidePaymentProduction(env),
        disclosure: RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE,
        reasonCode: 'PAYMENT_REFERENCE_MISSING',
        now,
      });
    }
    try {
      const result = await this.gateway!.createRefund({
        companyId,
        rideId: String(ride.rideId),
        refundId: refundSnapshot.refundId,
        paymentReference,
        amountPaise: refundSnapshot.amountPaise,
        reason: `Cancellation: ${reasonCode}`,
        env,
        now,
      });
      return applyRideProviderRefundResult(refundSnapshot, {
        status: result.status,
        provider: result.provider,
        providerRefundId: result.providerRefundId,
        live: result.live,
        devMode: result.devMode,
        disclosure: result.disclosure,
        now,
      });
    } catch (error: any) {
      const response = error?.getResponse?.() ?? {};
      const reason = String(
        response?.reasonCode || response?.reason || response?.code || 'PROVIDER_ERROR',
      )
        .trim()
        .slice(0, 100) || 'PROVIDER_ERROR';
      const provider = String(response?.provider || gatewayProvider).trim().slice(0, 100);
      return applyRideProviderRefundResult(refundSnapshot, {
        status: 'failed',
        provider,
        live: false,
        devMode: !isRidePaymentProduction(env),
        disclosure: RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE,
        reasonCode: reason,
        now,
      });
    }
  }

  private async loadRide(companyId: string, rideId: string): Promise<any> {
    const id = String(rideId || '').trim();
    if (!id) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    return ride;
  }

  private async cancelRide(args: {
    ride: any;
    companyId: string;
    cancelledBy: RideCancellationActor;
    actorId: string;
    dto: RideCancelRequestDto;
    now: Date;
    env?: NodeJS.ProcessEnv;
    driverMovement?: RideDriverMovementEvidence | null;
  }): Promise<Record<string, any>> {
    const { ride, companyId, cancelledBy, actorId, dto, now } = args;
    const reasonCode = String(dto?.reasonCode || '').trim();
    if (!reasonCode) throw new BadRequestException('reasonCode is required');
    const note = dto?.note !== undefined && dto?.note !== null ? String(dto.note).trim() : undefined;
    const env = args.env ?? process.env;
    const assignedRiderId = String(ride.assignment?.riderId ?? '').trim();
    const availability =
      assignedRiderId && this.availabilities
        ? await findOneLean(this.availabilities, { companyId, riderId: assignedRiderId })
        : null;
    const policy = normalizeRideCancellationPolicy(ride.cancellationPolicy);
    const isOpsDriverNoShow =
      cancelledBy === 'ops' &&
      String(reasonCode).trim().toLowerCase() === RIDE_DRIVER_NO_SHOW_REASON_CODE;
    const movementEvidence = buildRideDriverMovementEvidence({
      ride,
      availability,
      explicitMovement: args.driverMovement ?? null,
      wrongWayPolicy: {
        enabled: policy.wrongWayWaiverEnabled,
        headingThresholdDegrees: policy.wrongWayHeadingThresholdDegrees,
        minSpeedKmh: policy.wrongWayMinSpeedKmh,
      },
      now,
      env,
    });
    const requestLocation =
      Number.isFinite(Number(dto?.lat)) && Number.isFinite(Number(dto?.lng))
        ? { lat: Number(dto?.lat), lng: Number(dto?.lng) }
        : null;

    let evaluation = evaluateRideCancellation({
      ride: { ...ride, vehicleClass: ride.vehicleClass },
      cancelledBy,
      now,
      policy,
      reasonCode,
      driverMovement: movementEvidence as any,
      ...(isOpsDriverNoShow ? { forceOutcome: 'driver' as const, driverNoShow: true } : {}),
      ...(requestLocation ? { requestLocation } : {}),
    });
    const amountPaidPaise = Math.max(0, Math.trunc(Number(ride.amountPaidPaise) || 0));
    // Phase 6.2: customer cancellation fees can be waived by an active pass
    // (2 zero-penalty cancellations per IST calendar month). Only consume the
    // benefit when a fee would otherwise be charged; the ride id makes the
    // consumption idempotent across retries.
    let passCancellationWaiver: Record<string, any> | undefined;
    if (
      cancelledBy === 'customer' &&
      evaluation.feePaise > 0 &&
      !evaluation.waived &&
      this.passes &&
      String(ride.customerId || '').trim()
    ) {
      const consumed = await this.passes.consumeBenefit({
        companyId,
        customerId: String(ride.customerId),
        metric: 'free_cancellation',
        referenceId: String(ride.rideId),
        now,
        env,
        actorId,
      });
      if (consumed.allowed) {
        evaluation = applyRidePassFreeCancellation(evaluation, { amountPaidPaise });
        passCancellationWaiver = {
          metric: 'free_cancellation',
          applied: true,
          replayed: consumed.replayed,
          ...(consumed.evaluation?.passId ? { passId: consumed.evaluation.passId } : {}),
          istMonthKey: consumed.evaluation?.istMonthKey,
          used: consumed.usage?.freeCancellationsUsed,
          limit: consumed.evaluation?.limit,
          appliedAt: now.toISOString(),
        };
      } else if (consumed.evaluation?.active === true) {
        passCancellationWaiver = {
          metric: 'free_cancellation',
          applied: false,
          reasonCode: consumed.reasonCode,
          ...(consumed.evaluation?.passId ? { passId: consumed.evaluation.passId } : {}),
          istMonthKey: consumed.evaluation?.istMonthKey,
          used: consumed.usage?.freeCancellationsUsed,
          limit: consumed.evaluation?.limit,
          evaluatedAt: now.toISOString(),
        };
      }
    }
    const snapshot = buildRideCancellationSnapshot(evaluation, {
      reasonCode,
      ...(note ? { note } : {}),
      actorId,
      now,
    });
    if (passCancellationWaiver) snapshot.passWaiver = passCancellationWaiver;

    const totalChargePaise = Math.max(
      0,
      Math.trunc(
        Number(
          ride.fareSnapshot?.totalChargePaise ??
            ride.amountDuePaise ??
            ride.totalChargePaise ??
            0,
        ) || 0,
      ),
    );
    let reversalEntryIds: string[] = [];
    let reversedOriginalEntryIds: string[] = [];
    let partialRefund = false;
    if (this.refunds && evaluation.refundDuePaise > 0) {
      const reversed = await this.refunds.reverseRideLedgerEntries({
        companyId,
        rideId: String(ride.rideId),
        ...(assignedRiderId ? { riderId: assignedRiderId } : {}),
        refundPaise: evaluation.refundDuePaise,
        totalChargePaise,
        reason: `Cancellation: ${reasonCode}`,
        actorId,
        now,
      });
      reversalEntryIds = reversed.reversalEntryIds;
      reversedOriginalEntryIds = reversed.reversedOriginalEntryIds;
      partialRefund = reversed.partial;
    }
    if (evaluation.refundDuePaise > 0 && amountPaidPaise > 0 && evaluation.refundDuePaise < amountPaidPaise) {
      partialRefund = true;
    }
    let refundSnapshot: RideRefundSnapshot = buildRideRefundSnapshot({
      companyId,
      rideId: String(ride.rideId),
      riderId: assignedRiderId || null,
      kind: 'cancellation',
      paymentMode: ride.paymentMode ?? ride.payment?.mode ?? null,
      paymentStatusBefore: ride.paymentStatus ?? ride.payment?.status ?? null,
      amountPaidPaise,
      refundDuePaise: evaluation.refundDuePaise,
      feePaise: evaluation.feePaise,
      chargeBreakdown: evaluation.chargeBreakdown as any,
      reasonCode,
      actorId,
      now,
      reversalEntryIds,
      reversedOriginalEntryIds,
      partial: partialRefund,
    });
    snapshot.refund = refundSnapshot;
    snapshot.chargeBreakdown = evaluation.chargeBreakdown;
    snapshot.evidence = evaluation.evidence;
    const paymentStatusAfter = refundSnapshot.paymentStatusAfter;
    let nextPayment = {
      ...(ride.payment && typeof ride.payment === 'object' ? ride.payment : {}),
      ...(refundSnapshot.amountPaise > 0
        ? {
            refundId: refundSnapshot.refundId,
            refundAmountPaise: refundSnapshot.amountPaise,
            refundFeePaise: refundSnapshot.feePaise,
            refundStatus: refundSnapshot.status,
            ...(refundSnapshot.providerRefund ? { providerRefund: refundSnapshot.providerRefund } : {}),
            refundedAt: refundSnapshot.processedAt,
          }
        : {}),
    };

    const planned = planRideTransition({
      ride,
      to: evaluation.toStatus,
      actor: {
        type:
          cancelledBy === 'customer'
            ? 'customer'
            : cancelledBy === 'driver'
              ? 'rider'
              : cancelledBy,
        id: actorId,
      },
      reasonCode,
      ...(note ? { note } : {}),
      patch: { cancellation: snapshot, refund: refundSnapshot, payment: nextPayment },
      now,
    });
    const fromVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const updateSet: Record<string, any> = {
      status: planned.ride.status,
      timeline: planned.ride.timeline,
      events: planned.ride.events,
      version: planned.ride.version,
      eventSequence: planned.ride.eventSequence,
      cancellation: snapshot,
      refund: refundSnapshot,
      payment: nextPayment,
      ...(refundSnapshot.amountPaise > 0 && paymentStatusAfter !== String(ride.paymentStatus ?? '')
        ? { paymentStatus: paymentStatusAfter }
        : {}),
    };
    if (planned.ride.assignment !== undefined) updateSet.assignment = planned.ride.assignment;
    if (planned.ride.cancelledAt) updateSet.cancelledAt = planned.ride.cancelledAt;

    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: ride.rideId, status: evaluation.fromStatus, version: fromVersion },
      { $set: updateSet },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed before cancellation completed',
        rideId: ride.rideId,
      });
    }

    // Release active assignment + revoke lease, cancel open offers, free availability.
    const openOffersBeforeCancel = await findManyLean(this.offers, {
      companyId,
      rideId: ride.rideId,
      status: 'sent',
    });
    const assignmentId = String(ride.assignment?.assignmentId || '').trim() || undefined;
    await updateManySafe(
      this.assignments,
      { companyId, rideId: ride.rideId, isActive: true },
      {
        $set: {
          status: evaluation.toStatus,
          isActive: false,
          endedAt: now,
          leaseRevokedAt: now,
          leaseRevokeReason: reasonCode,
        },
        $inc: { version: 1 },
      },
    );
    await updateManySafe(
      this.offers,
      { companyId, rideId: ride.rideId, status: 'sent' },
      {
        $set: { status: 'cancelled', cancelledAt: now, cancelReason: reasonCode },
        $inc: { version: 1 },
      },
    );
    if (this.notifications) {
      const notifiedRideId = String(ride.rideId ?? '');
      const seq = Number(planned.event?.seq ?? planned.ride?.eventSequence ?? 0) || 1;
      try {
        await this.notifications.dispatchRideTransition({
          companyId,
          rideId: notifiedRideId,
          seq,
          toStatus: String(planned.ride?.status ?? evaluation.toStatus),
          now,
          env,
        });
      } catch {
        /* push notifications are best-effort; cancellation remains authoritative */
      }
      for (const offer of openOffersBeforeCancel) {
        if (!offer?.riderId) continue;
        try {
          await this.notifications.dispatchOfferCancelled({
            companyId,
            rideId: notifiedRideId,
            offerId: String(offer.offerId ?? ''),
            riderId: String(offer.riderId),
            now,
            env,
          });
        } catch {
          /* offer cancelled inbox notice is best-effort */
        }
      }
    }
    if (this.availabilities && ride.assignment?.riderId) {
      const riderId = String(ride.assignment.riderId);
      const released = await updateManySafe(
        this.availabilities,
        {
          companyId,
          riderId,
          $or: [
            { activeJobId: ride.rideId },
            ...(assignmentId ? [{ activeAssignmentId: assignmentId }] : []),
          ],
        },
        {
          $set: { status: 'ONLINE' },
          $unset: { activeJobId: 1, activeAssignmentId: 1 },
          $inc: { version: 1 },
        },
      );
      if (released > 0 && this.presence?.isReady?.()) {
        try {
          await this.presence.syncAvailability(companyId, riderId, {
            status: 'ONLINE',
            acceptingJobs: true,
            activeJobId: null,
            activeAssignmentId: null,
            stale: false,
            updatedAt: now.toISOString(),
          });
        } catch {
          /* Redis presence is additive; cancellation remains authoritative */
        }
      }
    }

    // Provider refund execution (Phase 4.5): only after the cancellation is
    // durably recorded and the ledger reversal is done. Provider failure is
    // recorded as a retryable failed snapshot and never blocks the cancellation.
    if (
      this.gateway &&
      refundSnapshot.status === 'provider_refund_pending' &&
      refundSnapshot.amountPaise > 0 &&
      refundSnapshot.providerRefund?.required
    ) {
      const finalSnapshot = await this.executeProviderRefund({
        companyId,
        ride,
        refundSnapshot,
        reasonCode,
        env,
        now,
      });
      if (finalSnapshot !== refundSnapshot) {
        refundSnapshot = finalSnapshot;
        nextPayment = {
          ...nextPayment,
          refundStatus: refundSnapshot.status,
          ...(refundSnapshot.providerRefund
            ? { providerRefund: refundSnapshot.providerRefund }
            : {}),
        };
        snapshot.refund = refundSnapshot;
        await updateOneModel(
          this.rides,
          { companyId, rideId: ride.rideId, 'refund.refundId': refundSnapshot.refundId },
          {
            $set: {
              refund: refundSnapshot,
              payment: nextPayment,
              cancellation: snapshot,
            },
          },
        );
      }
    }

    const refundCustomerId = String(ride.customerId ?? '').trim();
    if (refundSnapshot.amountPaise > 0 && refundCustomerId) {
      const cancelRideId = String(ride.rideId ?? '');
      await dispatchNotificationBestEffort(this.eventNotifications, {
        companyId,
        audience: 'customer',
        principalId: refundCustomerId,
        event: 'payment.refund_initiated',
        data: {
          rideId: cancelRideId,
          refundId: refundSnapshot.refundId,
          amountPaise: refundSnapshot.amountPaise,
        },
        dedupeKey: `payment:${cancelRideId}:refund_initiated:${refundSnapshot.refundId}`,
        now,
        env,
      });
      if (refundSnapshot.status === 'provider_refund_processed') {
        await dispatchNotificationBestEffort(this.eventNotifications, {
          companyId,
          audience: 'customer',
          principalId: refundCustomerId,
          event: 'ride.refund_processed',
          data: { rideId: cancelRideId, refundId: refundSnapshot.refundId },
          dedupeKey: `ride:${cancelRideId}:refund_processed`,
          now,
          env,
        });
      }
    }

    // Phase 5.3: cancel un-paid split transfers / reverse paid transfers after
    // a refund. Never blocks cancellation; failures surface as exceptions.
    if (this.settlement) {
      try {
        await this.settlement.reverseForRide({
          companyId,
          rideId: String(ride.rideId),
          cancelled: true,
          refundPaise: refundSnapshot.amountPaise,
          paidPaise: amountPaidPaise,
          reason: `Cancellation: ${reasonCode}`,
          actorId,
          now,
          env,
        });
      } catch {
        /* settlement reversal never blocks cancellation */
      }
    }

    // Phase 6.3: zone driver penalty policy (post-accept cancel / confirmed
    // driver no-show). Applied after the cancellation is durably recorded; a
    // penalty failure never rolls back the cancellation.
    let driverPenaltySummary: Record<string, any> | undefined;
    const penaltyType: 'post_accept_cancel' | 'no_show' | undefined =
      cancelledBy === 'driver' && evaluation.toStatus === 'cancelled_by_driver'
        ? 'post_accept_cancel'
        : isOpsDriverNoShow && evaluation.toStatus === 'cancelled_by_driver' && assignedRiderId
          ? 'no_show'
          : undefined;
    if (penaltyType && this.penalties && assignedRiderId) {
      try {
        const outcome = await this.penalties.applyForRideEvent({
          companyId,
          riderId: assignedRiderId,
          rideId: String(ride.rideId),
          type: penaltyType,
          reasonCode,
          rideStatus: evaluation.fromStatus,
          ridePolicy: ride.cancellationPolicy,
          actorId,
          now,
        });
        if (outcome.penalty) {
          const p = outcome.penalty as Record<string, any>;
          driverPenaltySummary = {
            penaltyId: p.penaltyId,
            riderId: p.riderId,
            rideId: p.rideId,
            type: p.type,
            status: p.status,
            amountPaise: p.amountPaise,
            currency: p.currency,
            applied: outcome.applied,
            replayed: outcome.replayed,
            ...(p.cooldownMinutes !== undefined ? { cooldownMinutes: p.cooldownMinutes } : {}),
            ...(p.cooldownUntil ? { cooldownUntil: p.cooldownUntil } : {}),
            ...(p.ledgerEntryId ? { ledgerEntryId: p.ledgerEntryId } : {}),
            ...(p.appealDeadlineAt ? { appealDeadlineAt: p.appealDeadlineAt } : {}),
          };
          snapshot.driverPenalty = driverPenaltySummary;
          await updateOneModel(
            this.rides,
            { companyId, rideId: ride.rideId },
            { $set: { cancellation: snapshot } },
          );
        }
      } catch {
        /* penalty failure never blocks the recorded cancellation */
      }
    }

    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId,
          action: 'rides.ride.cancel',
          entity: 'rides.ride',
          entityId: String(ride.rideId),
          before: { status: evaluation.fromStatus, version: fromVersion },
          after: {
            status: evaluation.toStatus,
            version: planned.ride.version,
            feePaise: evaluation.feePaise,
            refundDuePaise: evaluation.refundDuePaise,
            driverCompensationPaise: evaluation.driverCompensationPaise,
            waived: evaluation.waived,
            ...(evaluation.waiverReason ? { waiverReason: evaluation.waiverReason } : {}),
            ...(passCancellationWaiver ? { passWaiver: passCancellationWaiver } : {}),
            ...(driverPenaltySummary ? { driverPenalty: driverPenaltySummary } : {}),
            chargeBreakdown: evaluation.chargeBreakdown,
            ...(evaluation.evidence?.driverMovement
              ? {
                  evidence: {
                    driverMovement: evaluation.evidence.driverMovement,
                    pickupArrival: evaluation.evidence.pickupArrival,
                    waiting: evaluation.evidence.waiting,
                  },
                }
              : {}),
            refund: {
              refundId: refundSnapshot.refundId,
              amountPaise: refundSnapshot.amountPaise,
              status: refundSnapshot.status,
              paymentStatusAfter: refundSnapshot.paymentStatusAfter,
              reversalEntryIds: refundSnapshot.reversalEntryIds,
            },
            reasonCode,
          },
        });
      } catch {
        /* audit best-effort in unit harness */
      }
    }

    if ((this.cashback || this.discount) && ride.customerId) {
      try {
        if (isCustomerDiscountEnabled() && this.discount) {
          await this.discount.reverseRideDiscount({
            companyId,
            customerId: String(ride.customerId),
            rideId: String(ride.rideId),
            reason: `cancel:${reasonCode}`,
            now,
          });
        } else if (this.cashback) {
          await this.cashback.reverseRideCashback({
            companyId,
            customerId: String(ride.customerId),
            rideId: String(ride.rideId),
            reason: `cancel:${reasonCode}`,
            now,
          });
        }
      } catch {
        /* reward reversal never blocks cancellation */
      }
    }

    const updatedRide = {
      ...(toPlain(planned.ride) ?? planned.ride),
      payment: nextPayment,
      refund: refundSnapshot,
      ...(refundSnapshot.amountPaise > 0 ? { paymentStatus: paymentStatusAfter } : {}),
      cancellation: snapshot,
    };
    return toRideCancellationResultDto({
      ride: updatedRide,
      cancelledBy,
      feePaise: evaluation.feePaise,
      refundDuePaise: evaluation.refundDuePaise,
      driverCompensationPaise: evaluation.driverCompensationPaise,
      policySnapshot: {
        ...evaluation.policySnapshot,
        waived: evaluation.waived,
        ...(evaluation.waiverReason ? { waiverReason: evaluation.waiverReason } : {}),
        computedAt: evaluation.computedAt,
      },
      chargeBreakdown: evaluation.chargeBreakdown,
      evidenceSnapshot: evaluation.evidence,
      refund: refundSnapshot,
      ...(driverPenaltySummary ? { driverPenalty: driverPenaltySummary } : {}),
    });
  }
}
