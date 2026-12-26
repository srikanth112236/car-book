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
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { RiderVehicle } from '../../delivery/riders/schemas/rider-vehicle.schema';
import { createAssignmentLease } from '../../mobility/dispatch/lease';
import type { RideReassignDto } from '../contracts/admin-ride.dto';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { RideRiderLockService } from '../dispatch/ride-lock.service';
import { RideAssignment, type RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { RideOffer, type RideOfferDocument } from '../dispatch/schemas/ride-offer.schema';
import { resolveRideAssignmentLeaseTtlSeconds } from '../dispatch/ride-accept.service';
import { toRideDto } from './ride-view';
import { buildRideTransitionSet, planRideTransition } from './ride-state';
import { evaluateRideWaitingCharge, extractRideGeoPoint } from '../trip/ride-trip.rules';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { toRiderLedgerEntryDto } from '../finance/ride-finance-summary.service';
import { Ride, type RideDocument } from './schemas/ride.schema';
import {
  asDate,
  createDoc,
  deleteOneModel,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateManyModel,
  updateOneModel,
} from './ride-store.utils';

export interface RideReassignOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export const RIDE_LIVE_OPS_ACTIVE_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
] as const;

const REASSIGNABLE_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function conflict(code: string, message: string, detail: Record<string, any> = {}): ConflictException {
  return new ConflictException({ code, message, ...detail });
}

function unprocessable(code: string, reasonCode: string, message: string, detail: Record<string, any> = {}) {
  return new UnprocessableEntityException({ code, reasonCode, message, ...detail });
}

function uniqueStrings(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.map((entry) => String(entry ?? '').trim()).filter(Boolean))];
}

/**
 * Local Rides ops service (Phase 2.4): manual reassign with lease revoke.
 *
 * Supports:
 *  - direct reassign to `dto.riderId` (new active assignment + fresh lease,
 *    old assignment ended as `reassigned`, old lease revoked, old rider freed,
 *    target rider availability claimed BUSY);
 *  - queue reassign (`riderId` omitted): old assignment ended/released, open
 *    offers cancelled and ride returned to `searching_driver` for re-wave.
 * Locked fare/payment snapshots are never modified. Allowed pre-pickup
 * statuses only; transitions stay inside the locked state machine.
 */
@Injectable()
export class RideOpsService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @Optional() private readonly dispatch?: RideDispatchService,
    @Optional() private readonly locks?: RideRiderLockService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() @InjectModel(RiderVehicle.name) private readonly vehicles?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly settlement?: RideSettlementTransferService,
    @Optional() private readonly ledger?: MobilityLedgerService,
    @Optional() private readonly presence?: RidesPresenceService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harnesses */
    }
  }

  private async releaseRiderAvailability(
    companyId: string,
    riderId: string,
    rideId: string,
    assignmentId?: string,
  ): Promise<void> {
    if (!this.availabilities || !riderId) return;
    const modified = await updateManyModel(
      this.availabilities,
      {
        companyId,
        riderId,
        $or: [
          { activeJobId: rideId },
          ...(assignmentId ? [{ activeAssignmentId: assignmentId }] : []),
        ],
      },
      {
        $set: { status: 'ONLINE' },
        $unset: { activeJobId: 1, activeAssignmentId: 1 },
        $inc: { version: 1 },
      },
    );
    if (modified > 0 && this.presence?.isReady?.()) {
      try {
        await this.presence.syncAvailability(companyId, riderId, {
          status: 'ONLINE',
          acceptingJobs: true,
          activeJobId: null,
          activeAssignmentId: null,
          stale: false,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        /* Redis presence is additive; Ops DB release remains authoritative */
      }
    }
  }

  private async cancelOpenOffers(companyId: string, rideId: string, reason: string, now: Date): Promise<number> {
    return updateManyModel(
      this.offers,
      { companyId, rideId, status: 'sent' },
      {
        $set: { status: 'cancelled', cancelledAt: now, cancelReason: reason },
        $inc: { version: 1 },
      },
    );
  }

  private mapAssignmentConflict(error: any): never {
    const keyPattern = error?.keyPattern ?? error?.keyValue ?? {};
    const keys = Object.keys(keyPattern || {});
    if (error?.code === 11000 || keys.length > 0) {
      if (keys.includes('vehicleId')) throw conflict('RIDE_VEHICLE_ALREADY_ASSIGNED', 'Vehicle already has an active ride');
      if (keys.includes('riderId')) throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Driver already has an active ride');
      if (keys.includes('rideId')) throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride already has an active assignment');
      throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Assignment conflict while reassigning ride');
    }
    throw error;
  }

  private buildResetDispatch(
    ride: any,
    now: Date,
    reason: string,
    actorId: string,
    excludeRiderIds: string[],
  ): Record<string, any> {
    const prev = ride.dispatch && typeof ride.dispatch === 'object' ? ride.dispatch : {};
    const excluded = uniqueStrings([
      ...(Array.isArray(prev.excludedRiderIds) ? prev.excludedRiderIds : []),
      ...excludeRiderIds,
    ]);
    return {
      ...prev,
      startedAt: now,
      lastTickAt: now,
      wave: 1,
      waveStartedAt: now,
      offersIssued: 0,
      redispatchCount: Math.max(0, Math.trunc(Number(prev.redispatchCount) || 0)) + 1,
      excludedRiderIds: excluded,
      zoneSnapshot: prev.zoneSnapshot,
      lastReassignAt: now,
      lastReassignReason: reason,
      lastReassignBy: actorId,
    };
  }

  private async acquireLocks(
    riderIds: string[],
    rideId: string,
    options: { env: NodeJS.ProcessEnv },
  ): Promise<Array<{ key: string; token: string; value: string; mode: 'redis' | 'memory' }>> {
    if (!this.locks) return [];
    const acquired: any[] = [];
    for (const riderId of [...new Set(riderIds.filter(Boolean))].sort()) {
      const handle = await this.locks.acquire(riderId, {
        jobId: `reassign:${rideId}`,
        waitMs: 300,
        env: options.env,
      });
      if (!handle) {
        for (const held of acquired) await this.locks.release(held);
        throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Rider is busy with another action', {
          riderId,
          reasonCode: 'REASSIGN_LOCK_BUSY',
        });
      }
      acquired.push(handle);
    }
    return acquired;
  }

  private companyId(user: AuthUser): string {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    return companyId;
  }

  private resolveStaleSeconds(env: NodeJS.ProcessEnv): number {
    const raw = Number(env?.RIDE_STALE_LOCATION_SECONDS);
    if (!Number.isFinite(raw)) return 60;
    return Math.min(600, Math.max(10, Math.trunc(raw)));
  }

  private safePointSummary(raw: any): Record<string, any> | undefined {
    const point = extractRideGeoPoint(raw);
    if (!point) return undefined;
    return {
      lat: point.lat,
      lng: point.lng,
      ...(raw?.pincode ? { pincode: String(raw.pincode) } : {}),
      ...(raw?.addressLabel ? { addressLabel: String(raw.addressLabel) } : {}),
      ...(raw?.locality ? { locality: String(raw.locality) } : {}),
    };
  }

  private liveWaiting(ride: any, now: Date): Record<string, any> | null {
    const arrivedAt = asDate(ride.arrivedPickupAt);
    const startedAt = asDate(ride.startedAt);
    if (arrivedAt && !startedAt) {
      const verified = ride.arrival?.pickup?.verified === true;
      if (!verified) return null;
      try {
        const live = evaluateRideWaitingCharge({
          arrivedAt,
          arrivalVerified: true,
          rateCard: ride.rateCardSnapshot,
          now,
        });
        return {
          running: true,
          arrivedAt: live.arrivedAt,
          waitedSeconds: live.waitedSeconds,
          waitedMinutes: live.waitedMinutes,
          freeMinutes: live.freeMinutes,
          billableMinutes: live.billableMinutes,
          perMinutePaise: live.perMinutePaise,
          billablePaise: live.billablePaise,
          graceEndsAt: live.graceEndsAt,
        };
      } catch {
        return null;
      }
    }
    if (ride.waiting && typeof ride.waiting === 'object') {
      const waiting = ride.waiting;
      return {
        running: waiting.running === true || waiting.status === 'running',
        ...(asDate(arrivedAt)
          ? { arrivedAt: asDate(arrivedAt)!.toISOString() }
          : waiting.arrivedAt
            ? { arrivedAt: waiting.arrivedAt }
            : {}),
        waitedSeconds: Number(waiting.waitedSeconds ?? 0),
        waitedMinutes: Number(waiting.waitedMinutes ?? 0),
        freeMinutes: Number(waiting.freeMinutes ?? waiting.waitingFreeMinutes ?? 0),
        billableMinutes: Number(waiting.billableMinutes ?? 0),
        perMinutePaise: Number(waiting.perMinutePaise ?? waiting.waitingPerMinPaise ?? 0),
        billablePaise: Number(waiting.billablePaise ?? 0),
        ...(waiting.graceEndsAt ? { graceEndsAt: waiting.graceEndsAt } : {}),
        ...(waiting.stoppedAt ? { stoppedAt: waiting.stoppedAt } : {}),
      };
    }
    return null;
  }

  /**
   * Admin live rides ops read model (Phase 2.6): tenant-scoped active rides,
   * counts, waiting timers and stale-GPS rider ids. Read-only (no audit/write).
   */
  async liveOps(
    user: AuthUser,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const rows = await findManyLean(
      this.rides,
      { companyId, status: { $in: [...RIDE_LIVE_OPS_ACTIVE_STATUSES] } },
      undefined,
      { sort: { updatedAt: -1 }, limit: 500 },
    );
    const activeRideIds = rows.map((ride) => String(ride.rideId));
    const activeRiderIds = [
      ...new Set(rows.map((ride) => String(ride.assignment?.riderId || '').trim()).filter(Boolean)),
    ];
    const openOffers = activeRideIds.length
      ? await findManyLean(this.offers, {
          companyId,
          status: 'sent',
          rideId: { $in: activeRideIds },
        })
      : [];
    const staleSeconds = this.resolveStaleSeconds(env);
    const staleLocationRiderIds: string[] = [];
    if (this.availabilities && activeRiderIds.length) {
      const availabilityRows = await findManyLean(this.availabilities, {
        companyId,
        riderId: { $in: activeRiderIds },
      });
      for (const row of availabilityRows) {
        const riderId = String(row.riderId || '').trim();
        if (!riderId) continue;
        const lastSeen =
          asDate(row.lastLocationAt) ?? asDate(row.lastHeartbeatAt) ?? null;
        const ageSec = lastSeen ? (now.getTime() - lastSeen.getTime()) / 1000 : Infinity;
        if (
          row.stale === true ||
          row.mockLocationFlagged === true ||
          !Number.isFinite(ageSec) ||
          ageSec > staleSeconds
        ) {
          staleLocationRiderIds.push(riderId);
        }
      }
    }
    staleLocationRiderIds.sort();

    const counts: Record<string, number> = {
      active: rows.length,
      searching_driver: 0,
      driver_assigned: 0,
      en_route_pickup: 0,
      arrived_pickup: 0,
      in_progress: 0,
      arrived_drop: 0,
      payment_pending: 0,
      waiting: 0,
      staleGps: staleLocationRiderIds.length,
      openOffers: openOffers.length,
    };
    const activeRides = rows.map((ride) => {
      const status = String(ride.status);
      if (status in counts) counts[status] += 1;
      const waiting = this.liveWaiting(ride, now);
      if (waiting?.running === true) counts.waiting += 1;
      return {
        rideId: String(ride.rideId),
        companyId: String(ride.companyId ?? companyId),
        customerId: ride.customerId ? String(ride.customerId) : undefined,
        zoneId: ride.zoneId ? String(ride.zoneId) : undefined,
        vehicleClass: ride.vehicleClass ? String(ride.vehicleClass) : undefined,
        paymentMode: ride.paymentMode ? String(ride.paymentMode) : undefined,
        status,
        statusSince: asDate(ride.updatedAt) ? asDate(ride.updatedAt)!.toISOString() : null,
        riderId: ride.assignment?.riderId ? String(ride.assignment.riderId) : undefined,
        vehicleId: ride.assignment?.vehicleId ? String(ride.assignment.vehicleId) : undefined,
        assignmentId: ride.assignment?.assignmentId ? String(ride.assignment.assignmentId) : undefined,
        pickup: this.safePointSummary(ride.pickup),
        drop: this.safePointSummary(ride.drop),
        createdAt: asDate(ride.createdAt)?.toISOString() ?? null,
        assignedAt: asDate(ride.assignedAt)?.toISOString() ?? null,
        arrivedPickupAt: asDate(ride.arrivedPickupAt)?.toISOString() ?? null,
        startedAt: asDate(ride.startedAt)?.toISOString() ?? null,
        arrivedDropAt: asDate(ride.arrivedDropAt)?.toISOString() ?? null,
        paymentPendingAt: asDate(ride.paymentPendingAt)?.toISOString() ?? null,
        waiting,
        dispatch: {
          ...(Number.isFinite(Number(ride.dispatch?.wave)) ? { wave: Number(ride.dispatch.wave) } : {}),
          redispatchCount: Math.max(0, Math.trunc(Number(ride.dispatch?.redispatchCount) || 0)),
          offersIssued: Math.max(0, Math.trunc(Number(ride.dispatch?.offersIssued) || 0)),
          silentRematchCount: Math.max(0, Math.trunc(Number(ride.dispatch?.silentRematchCount) || 0)),
          ...(asDate(ride.dispatch?.startedAt)
            ? { startedAt: asDate(ride.dispatch.startedAt)!.toISOString() }
            : {}),
        },
        approximate: ride.approximate === true,
        version: Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0,
      };
    });

    return {
      generatedAt: now.toISOString(),
      counts,
      activeRides,
      staleLocationRiderIds,
    };
  }

  /**
   * Admin ride detail read model: ride, immutable financial snapshot, offers,
   * assignment history (lease tokens omitted) and timeline/events.
   */
  async getRideDetail(
    user: AuthUser,
    rideIdInput: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    const offerRows = await findManyLean(
      this.offers,
      { companyId, rideId },
      undefined,
      { sort: { sentAt: -1 } },
    );
    const assignmentRows = await findManyLean(
      this.assignments,
      { companyId, rideId },
      undefined,
      { sort: { createdAt: -1 } },
    );
    const offers = offerRows.map((offer) => ({
      offerId: String(offer.offerId),
      rideId: String(offer.rideId),
      riderId: String(offer.riderId),
      ...(offer.vehicleId ? { vehicleId: String(offer.vehicleId) } : {}),
      wave: Number(offer.wave ?? 1),
      score: Number(offer.score ?? 0),
      status: String(offer.status ?? 'sent'),
      sentAt: asDate(offer.sentAt)?.toISOString() ?? null,
      expiresAt: asDate(offer.expiresAt)?.toISOString() ?? null,
      ...(asDate(offer.respondedAt) ? { respondedAt: asDate(offer.respondedAt)!.toISOString() } : {}),
      ...(asDate(offer.acceptedAt) ? { acceptedAt: asDate(offer.acceptedAt)!.toISOString() } : {}),
      ...(asDate(offer.declinedAt) ? { declinedAt: asDate(offer.declinedAt)!.toISOString() } : {}),
      ...(asDate(offer.expiredAt) ? { expiredAt: asDate(offer.expiredAt)!.toISOString() } : {}),
      ...(asDate(offer.cancelledAt) ? { cancelledAt: asDate(offer.cancelledAt)!.toISOString() } : {}),
      ...(offer.declineReason ? { declineReason: String(offer.declineReason) } : {}),
      ...(offer.cancelReason ? { cancelReason: String(offer.cancelReason) } : {}),
      version: Number.isFinite(Number(offer.version)) ? Number(offer.version) : 0,
      scoreBreakdown: offer.scoreBreakdown ?? {},
      offerSnapshot: offer.offerSnapshot ?? {},
    }));
    const assignments = assignmentRows.map((assignment) => ({
      assignmentId: String(assignment.assignmentId),
      rideId: String(assignment.rideId),
      riderId: String(assignment.riderId),
      vehicleId: String(assignment.vehicleId),
      ...(assignment.offerId ? { offerId: String(assignment.offerId) } : {}),
      status: String(assignment.status ?? ''),
      isActive: assignment.isActive === true,
      assignedAt: asDate(assignment.assignedAt)?.toISOString() ?? null,
      ...(asDate(assignment.acceptedAt) ? { acceptedAt: asDate(assignment.acceptedAt)!.toISOString() } : {}),
      ...(asDate(assignment.endedAt) ? { endedAt: asDate(assignment.endedAt)!.toISOString() } : {}),
      ...(asDate(assignment.leaseIssuedAt)
        ? { leaseIssuedAt: asDate(assignment.leaseIssuedAt)!.toISOString() }
        : {}),
      ...(asDate(assignment.leaseExpiresAt)
        ? { leaseExpiresAt: asDate(assignment.leaseExpiresAt)!.toISOString() }
        : {}),
      ...(asDate(assignment.leaseRevokedAt)
        ? { leaseRevokedAt: asDate(assignment.leaseRevokedAt)!.toISOString() }
        : {}),
      ...(assignment.leaseRevokeReason ? { leaseRevokeReason: String(assignment.leaseRevokeReason) } : {}),
      hasLease: Boolean(assignment.leaseToken),
      ...(assignment.assignedBy ? { assignedBy: String(assignment.assignedBy) } : {}),
      ...(assignment.reassignmentReason ? { reassignmentReason: String(assignment.reassignmentReason) } : {}),
      version: Number.isFinite(Number(assignment.version)) ? Number(assignment.version) : 0,
    }));
    const financial = {
      currency: String(ride.fareSnapshot?.currency ?? 'INR'),
      fareSnapshot: ride.fareSnapshot ?? {},
      appliedSnapshot: ride.appliedSnapshot ?? {},
      rateCardId: ride.rateCardId ?? null,
      rateCardVersion: ride.rateCardVersion ?? null,
      commissionBasePaise: Number(ride.commissionBasePaise ?? 0) || 0,
      amountDuePaise: Number(ride.amountDuePaise ?? 0) || 0,
      amountPaidPaise: Number(ride.amountPaidPaise ?? 0) || 0,
      paymentMode: ride.paymentMode ?? null,
      paymentStatus: ride.paymentStatus ?? null,
      payment: ride.payment ?? {},
      passApplied: ride.passApplied === true,
      platformFeeWaived: ride.platformFeeWaived === true,
      cancellation: ride.cancellation ?? {},
      ...(ride.refund && typeof ride.refund === 'object' ? { refund: ride.refund } : {}),
      ...(ride.dispute && typeof ride.dispute === 'object' ? { dispute: ride.dispute } : {}),
      waiting: ride.waiting ?? {},
    };
    let settlement: Record<string, any> | undefined;
    if (this.settlement) {
      try {
        const transfer = await this.settlement.getTransferForRide(companyId, rideId);
        if (transfer) settlement = this.settlement.toTransferDto(transfer);
      } catch {
        /* settlement read is additive; ride detail still succeeds */
      }
    }
    let ledgerEntries: Record<string, any>[] = [];
    if (this.ledger) {
      try {
        const rows = await this.ledger.listRideEntries(companyId, rideId);
        ledgerEntries = (rows ?? []).map((entry) => toRiderLedgerEntryDto(entry));
      } catch {
        /* ledger read is additive; ride detail still succeeds */
      }
    }
    return {
      ride: toRideDto(ride),
      financial,
      offers,
      assignments,
      timeline: Array.isArray(ride.timeline) ? ride.timeline : [],
      events: Array.isArray(ride.events) ? ride.events : [],
      ledgerEntries,
      ...(ride.safety && typeof ride.safety === 'object' ? { safety: ride.safety } : {}),
      ...(Array.isArray(ride.smoothDriverSignals)
        ? { smoothDriverSignals: ride.smoothDriverSignals }
        : {}),
      ...(ride.smoothDriverSummary && typeof ride.smoothDriverSummary === 'object'
        ? { smoothDriverSummary: ride.smoothDriverSummary }
        : {}),
      ...(settlement ? { settlement } : {}),
    };
  }

  async reassign(
    user: AuthUser,
    rideId: string,
    dto: RideReassignDto | Record<string, any>,
    options: RideReassignOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const actorId = String(user?.sub || user?.email || 'admin').trim();
    const id = clean(rideId, 'rideId');
    const reason = clean((dto as any)?.reason, 'reason');
    if (reason.length < 2) throw new BadRequestException('reason must be at least 2 characters');
    if (reason.length > 200) throw new BadRequestException('reason must be 200 characters or fewer');
    const note =
      (dto as any)?.note !== undefined && (dto as any)?.note !== null
        ? String((dto as any).note).trim() || undefined
        : undefined;
    const targetRiderId = String((dto as any)?.riderId ?? '').trim();
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;

    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    if (!(REASSIGNABLE_STATUSES as readonly string[]).includes(String(ride.status))) {
      throw conflict('RIDE_INVALID_TRANSITION', `Ride cannot be reassigned at status ${String(ride.status)}`, {
        rideId: id,
        status: String(ride.status),
      });
    }
    const oldAssignment = await findOneLean(this.assignments, { companyId, rideId: id, isActive: true });
    const oldRiderId = String(oldAssignment?.riderId ?? ride.assignment?.riderId ?? '').trim() || undefined;
    const oldAssignmentId =
      String(oldAssignment?.assignmentId ?? ride.assignment?.assignmentId ?? '').trim() || undefined;
    if (targetRiderId && targetRiderId === oldRiderId) {
      throw new BadRequestException('Target driver is already assigned to this ride');
    }

    const heldLocks = await this.acquireLocks(
      [oldRiderId ?? '', targetRiderId].filter(Boolean),
      id,
      { env },
    );
    try {
      if (targetRiderId) {
        return await this.reassignToRider({
          ride,
          companyId,
          rideId: id,
          targetRiderId,
          oldAssignment,
          oldRiderId,
          oldAssignmentId,
          reason,
          note,
          actorId,
          now,
          env,
        });
      }
      return await this.reassignToQueue({
        ride,
        companyId,
        rideId: id,
        oldAssignment,
        oldRiderId,
        oldAssignmentId,
        reason,
        note,
        actorId,
        now,
        env,
      });
    } finally {
      for (const handle of heldLocks) {
        await this.locks?.release(handle).catch(() => undefined);
      }
    }
  }

  private async reassignToRider(args: {
    ride: any;
    companyId: string;
    rideId: string;
    targetRiderId: string;
    oldAssignment: any;
    oldRiderId?: string;
    oldAssignmentId?: string;
    reason: string;
    note?: string;
    actorId: string;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<Record<string, any>> {
    const {
      ride,
      companyId,
      rideId,
      targetRiderId,
      oldAssignment,
      oldRiderId,
      oldAssignmentId,
      reason,
      note,
      actorId,
      now,
      env,
    } = args;

    const targetRider = this.riders
      ? await findOneLean(this.riders, { companyId, riderId: targetRiderId })
      : null;
    if (this.riders && !targetRider) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Target driver not found', riderId: targetRiderId });
    }
    if (targetRider) {
      const cooldownUntil = asDate(targetRider.cooldownUntil);
      const penaltyHoldUntil = asDate(targetRider.penaltyHoldUntil);
      if (targetRider.status !== 'active') {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'RIDER_NOT_ACTIVE', 'Target driver is not active');
      }
      if (targetRider.suspended === true) {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'RIDER_SUSPENDED', 'Target driver is suspended');
      }
      if (targetRider.kycStatus !== 'approved') {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'KYC_NOT_APPROVED', 'Target driver KYC is not approved');
      }
      if (targetRider.supportBlocked === true) {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'SUPPORT_BLOCKED', 'Target driver is blocked by support');
      }
      if (cooldownUntil && cooldownUntil.getTime() > now.getTime()) {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'COOLDOWN_ACTIVE', 'Target driver is on cooldown');
      }
      if (penaltyHoldUntil && penaltyHoldUntil.getTime() > now.getTime()) {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'PENALTY_HOLD_ACTIVE', 'Target driver is on penalty hold');
      }
    }

    const targetAvailability = this.availabilities
      ? await findOneLean(this.availabilities, { companyId, riderId: targetRiderId })
      : null;
    if (this.availabilities) {
      if (!targetAvailability) {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'AVAILABILITY_MISSING', 'Target driver availability is missing');
      }
      const status = String(targetAvailability.status || 'OFFLINE').toUpperCase();
      if (status === 'BUSY' || targetAvailability.activeJobId || targetAvailability.activeAssignmentId) {
        throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Target driver is busy on another ride', {
          riderId: targetRiderId,
        });
      }
      if (status !== 'ONLINE' && status !== 'IDLE') {
        throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'RIDER_OFFLINE', `Target driver must be ONLINE or IDLE (status ${status})`, {
          riderId: targetRiderId,
        });
      }
    }
    const targetActiveAssignment = await findOneLean(this.assignments, {
      companyId,
      riderId: targetRiderId,
      isActive: true,
    });
    if (targetActiveAssignment) {
      throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Target driver already has an active ride', {
        riderId: targetRiderId,
        activeAssignmentId: targetActiveAssignment.assignmentId,
      });
    }

    let vehicleId = String(targetRider?.activeVehicleId ?? '').trim();
    let vehicleRow: any = null;
    if (this.vehicles) {
      const rows = await findManyLean(this.vehicles, { companyId, riderId: targetRiderId });
      vehicleRow =
        rows.find((row: any) => String(row.vehicleId) === vehicleId) ??
        rows.find((row: any) => String(row.status ?? 'active') === 'active') ??
        rows[0] ??
        null;
      if (!vehicleId && vehicleRow?.vehicleId) vehicleId = String(vehicleRow.vehicleId);
    }
    if (!vehicleId) {
      throw unprocessable('RIDE_RIDER_NOT_ELIGIBLE', 'VEHICLE_REQUIRED', 'Target driver has no active vehicle', {
        riderId: targetRiderId,
      });
    }
    const vehicleBusy = await findOneLean(this.assignments, { companyId, vehicleId, isActive: true });
    if (vehicleBusy) {
      throw conflict('RIDE_VEHICLE_ALREADY_ASSIGNED', 'Target vehicle already has an active ride', { vehicleId });
    }

    const leaseTtlSeconds = resolveRideAssignmentLeaseTtlSeconds(env);
    const lease = createAssignmentLease({ ttlSeconds: leaseTtlSeconds, now, tokenPrefix: 'lease_', tokenBytes: 24 });
    const assignmentId = `asg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const newAssignmentDoc: Record<string, any> = {
      assignmentId,
      companyId,
      rideId,
      riderId: targetRiderId,
      vehicleId,
      status: 'driver_assigned',
      isActive: true,
      leaseToken: lease.token,
      leaseIssuedAt: lease.issuedAt,
      leaseExpiresAt: lease.expiresAt,
      assignedAt: now,
      acceptedAt: now,
      assignedBy: `admin:${actorId}`,
      reassignmentReason: reason,
      version: 0,
      ...(note ? { notes: note } : {}),
    };

    const undo: Array<() => Promise<void>> = [];
    try {
      // End the previous active assignment (if any) first so the unique active
      // ride partial index is free for the replacement assignment.
      if (oldAssignment) {
        await updateOneModel(
          this.assignments,
          { companyId, rideId, isActive: true, ...(oldAssignmentId ? { assignmentId: oldAssignmentId } : {}) },
          {
            $set: {
              status: 'reassigned',
              isActive: false,
              endedAt: now,
              reassignmentReason: reason,
              leaseRevokedAt: now,
              leaseRevokeReason: reason,
            },
            $inc: { version: 1 },
          },
        );
        undo.push(async () => {
          await updateOneModel(
            this.assignments,
            { companyId, assignmentId: oldAssignment.assignmentId },
            {
              $set: {
                status: oldAssignment.status,
                isActive: oldAssignment.isActive,
                ...(oldAssignment.endedAt ? { endedAt: oldAssignment.endedAt } : {}),
                ...(oldAssignment.leaseRevokedAt ? { leaseRevokedAt: oldAssignment.leaseRevokedAt } : {}),
                version: Number(oldAssignment.version ?? 0),
              },
              ...(!oldAssignment.endedAt ? { $unset: { endedAt: 1 } } : {}),
              ...(!oldAssignment.leaseRevokedAt ? { $unset: { leaseRevokedAt: 1, leaseRevokeReason: 1 } } : {}),
            },
          );
        });
      }

      try {
        await createDoc(this.assignments, newAssignmentDoc);
      } catch (error) {
        this.mapAssignmentConflict(error);
      }
      undo.push(async () => {
        await deleteOneModel(this.assignments, { companyId, assignmentId });
      });

      // Claim target driver availability conditionally (ONLINE/IDLE + no active job + version).
      if (this.availabilities && targetAvailability) {
        const targetVersion = Number.isFinite(Number(targetAvailability.version))
          ? Number(targetAvailability.version)
          : 0;
        const updated = await findOneAndUpdateLean(
          this.availabilities,
          {
            companyId,
            riderId: targetRiderId,
            status: { $in: ['ONLINE', 'IDLE'] },
            $and: [
              { $or: [{ activeJobId: { $exists: false } }, { activeJobId: null }, { activeJobId: '' }] },
              { $or: [{ version: targetVersion }, { version: { $exists: false } }] },
            ],
          },
          {
            $set: { status: 'BUSY', activeJobId: rideId, activeAssignmentId: assignmentId },
            $inc: { version: 1 },
          },
          { new: true },
        );
        if (!updated) {
          throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Target driver became busy before reassign completed', {
            riderId: targetRiderId,
          });
        }
        if (this.presence?.isReady?.()) {
          try {
            await this.presence.syncAvailability(companyId, targetRiderId, {
              status: 'BUSY',
              acceptingJobs: true,
              activeJobId: rideId,
              activeAssignmentId: assignmentId,
              stale: false,
              updatedAt: now.toISOString(),
            });
          } catch {
            /* Redis presence is additive; Ops DB claim remains authoritative */
          }
        }
        undo.push(async () => {
          await updateOneModel(
            this.availabilities,
            { companyId, riderId: targetRiderId },
            {
              $set: { status: targetAvailability.status ?? 'ONLINE', version: targetVersion },
              $unset: { activeJobId: 1, activeAssignmentId: 1 },
            },
          );
        });
      }

      // Release old driver availability (only when different from target).
      if (oldRiderId && oldRiderId !== targetRiderId) {
        await this.releaseRiderAvailability(companyId, oldRiderId, rideId, oldAssignmentId);
      }
      await this.cancelOpenOffers(companyId, rideId, 'ADMIN_REASSIGNED', now);

      const riderSnapshot =
        targetRider && vehicleRow && String(targetRider.fullName ?? targetRider.name ?? '').trim() && vehicleRow.registrationNumber
          ? {
              riderId: targetRiderId,
              displayName: String(targetRider.fullName ?? targetRider.name ?? '').trim(),
              vehicleClass: String(ride.vehicleClass ?? ''),
              vehicleNumber: String(vehicleRow.registrationNumber),
              ...(vehicleRow.model ? { vehicleModel: String(vehicleRow.model) } : {}),
              ...(Number.isFinite(Number(targetRider.rating)) ? { rating: Number(targetRider.rating) } : {}),
              identityVerified: targetRider?.identityVerified === true,
            }
          : undefined;
      const assignmentSnapshot: Record<string, any> = {
        assignmentId,
        riderId: targetRiderId,
        vehicleId,
        status: 'driver_assigned',
        isActive: true,
        leaseToken: lease.token,
        leaseIssuedAt: lease.issuedAt,
        leaseExpiresAt: lease.expiresAt,
        assignedAt: now,
        acceptedAt: now,
        assignedBy: `admin:${actorId}`,
        reassignmentReason: reason,
        ...(oldRiderId ? { reassignedFrom: { riderId: oldRiderId, assignmentId: oldAssignmentId ?? null } } : {}),
        ...(riderSnapshot ? { rider: riderSnapshot } : {}),
      };

      const actor = { type: 'admin', id: actorId };
      const reasonCode = 'ADMIN_REASSIGNED';
      const transitions: any[] = [];
      if (String(ride.status) === 'searching_driver') {
        transitions.push(
          planRideTransition({
            ride,
            to: 'driver_assigned',
            actor,
            reasonCode,
            reason,
            ...(note ? { note } : {}),
            patch: { assignment: assignmentSnapshot },
            now,
          }),
        );
      } else {
        const p1 = planRideTransition({
          ride,
          to: 'cancelled_by_driver',
          actor,
          reasonCode,
          reason,
          ...(note ? { note } : {}),
          now,
        });
        const p2 = planRideTransition({
          ride: p1.ride,
          to: 'searching_driver',
          actor,
          reasonCode,
          reason,
          ...(note ? { note } : {}),
          patch: { assignment: {} },
          now,
        });
        const p3 = planRideTransition({
          ride: p2.ride,
          to: 'driver_assigned',
          actor,
          reasonCode,
          reason,
          ...(note ? { note } : {}),
          patch: { assignment: assignmentSnapshot },
          now,
        });
        transitions.push(p1, p2, p3);
      }
      const finalPlan = transitions[transitions.length - 1];
      const nextDispatch = {
        ...ride.dispatch,
        ...(oldRiderId ? { excludedRiderIds: uniqueStrings([...(ride.dispatch?.excludedRiderIds ?? []), oldRiderId]) } : {}),
        lastReassignAt: now,
        lastReassignReason: reason,
        lastReassignBy: actorId,
      };
      const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
      const modified = await updateOneModel(
        this.rides,
        { companyId, rideId, status: ride.status, version: currentVersion },
        { $set: buildRideTransitionSet(finalPlan, { dispatch: nextDispatch }) },
      );
      if (modified === 0) {
        throw conflict('RIDE_INVALID_TRANSITION', 'Ride changed before reassign completed', {
          reasonCode: 'RIDE_CHANGED',
          rideId,
        });
      }
      for (const transition of transitions) await this.writeAudit(transition.audit);
      const updatedRide = {
        ...finalPlan.ride,
        dispatch: nextDispatch,
        assignment: assignmentSnapshot,
      };
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.ride.reassign',
        entity: 'rides.ride',
        entityId: rideId,
        before: {
          status: ride.status,
          riderId: oldRiderId ?? null,
          assignmentId: oldAssignmentId ?? null,
          version: currentVersion,
        },
        after: {
          status: 'driver_assigned',
          riderId: targetRiderId,
          assignmentId,
          vehicleId,
          leaseExpiresAt: lease.expiresAt.toISOString(),
          reason,
          note: note ?? null,
          oldLeaseRevoked: Boolean(oldAssignment),
          oldRiderId: oldRiderId ?? null,
          offersCancelled: true,
          fareLocked: true,
        },
      });
      return toRideDto(updatedRide);
    } catch (error) {
      for (const task of [...undo].reverse()) {
        try {
          await task();
        } catch {
          /* best-effort compensation */
        }
      }
      throw error;
    }
  }

  private async reassignToQueue(args: {
    ride: any;
    companyId: string;
    rideId: string;
    oldAssignment: any;
    oldRiderId?: string;
    oldAssignmentId?: string;
    reason: string;
    note?: string;
    actorId: string;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<Record<string, any>> {
    const { ride, companyId, rideId, oldAssignment, oldRiderId, oldAssignmentId, reason, note, actorId, now } = args;
    const actor = { type: 'admin', id: actorId };
    const reasonCode = 'ADMIN_REASSIGNED';
    const nextDispatch = this.buildResetDispatch(
      ride,
      now,
      reason,
      actorId,
      oldRiderId ? [oldRiderId] : [],
    );

    const undo: Array<() => Promise<void>> = [];
    try {
      if (oldAssignment) {
        await updateOneModel(
          this.assignments,
          { companyId, rideId, isActive: true, ...(oldAssignmentId ? { assignmentId: oldAssignmentId } : {}) },
          {
            $set: {
              status: 'reassigned',
              isActive: false,
              endedAt: now,
              reassignmentReason: reason,
              leaseRevokedAt: now,
              leaseRevokeReason: reason,
            },
            $inc: { version: 1 },
          },
        );
        undo.push(async () => {
          await updateOneModel(
            this.assignments,
            { companyId, assignmentId: oldAssignment.assignmentId },
            {
              $set: {
                status: oldAssignment.status,
                isActive: oldAssignment.isActive,
                version: Number(oldAssignment.version ?? 0),
              },
              $unset: { endedAt: 1, leaseRevokedAt: 1, leaseRevokeReason: 1, reassignmentReason: 1 },
            },
          );
        });
      }
      await this.cancelOpenOffers(companyId, rideId, reasonCode, now);
      if (oldRiderId) {
        await this.releaseRiderAvailability(companyId, oldRiderId, rideId, oldAssignmentId);
      }

      const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
      let updatedRide: Record<string, any>;
      let transitionAudits: any[] = [];

      if (String(ride.status) === 'searching_driver') {
        const seq = Math.max(
          Number(ride.eventSequence ?? 0) || 0,
          Array.isArray(ride.events) && ride.events.length
            ? Number(ride.events[ride.events.length - 1]?.seq ?? 0) || 0
            : 0,
        ) + 1;
        const nowIso = now.toISOString();
        const event = {
          seq,
          rideId,
          type: 'ride.state_changed',
          data: {
            from: 'searching_driver',
            to: 'searching_driver',
            status: 'searching_driver',
            reasonCode,
            reassigned: true,
          },
          sentAt: nowIso,
        };
        const timelineEntry = {
          status: 'searching_driver',
          at: nowIso,
          actor,
          reasonCode,
          ...(note ? { note } : {}),
        };
        const set = {
          dispatch: nextDispatch,
          assignment: {},
          events: [...(ride.events ?? []), event],
          timeline: [...(ride.timeline ?? []), timelineEntry],
          eventSequence: seq,
          version: currentVersion + 1,
        };
        const modified = await updateOneModel(
          this.rides,
          { companyId, rideId, status: 'searching_driver', version: currentVersion },
          { $set: set },
        );
        if (modified === 0) {
          throw conflict('RIDE_INVALID_TRANSITION', 'Ride changed before reassign completed', {
            reasonCode: 'RIDE_CHANGED',
            rideId,
          });
        }
        updatedRide = { ...ride, ...set };
      } else {
        const p1 = planRideTransition({
          ride,
          to: 'cancelled_by_driver',
          actor,
          reasonCode,
          reason,
          ...(note ? { note } : {}),
          now,
        });
        const p2 = planRideTransition({
          ride: p1.ride,
          to: 'searching_driver',
          actor,
          reasonCode,
          reason,
          ...(note ? { note } : {}),
          patch: { dispatch: nextDispatch, assignment: {}, assignedAt: undefined, cancelledAt: undefined },
          now,
        });
        const modified = await updateOneModel(
          this.rides,
          { companyId, rideId, status: ride.status, version: currentVersion },
          {
            $set: buildRideTransitionSet(p2, { dispatch: nextDispatch }),
            $unset: { assignedAt: 1, cancelledAt: 1 },
          },
        );
        if (modified === 0) {
          throw conflict('RIDE_INVALID_TRANSITION', 'Ride changed before reassign completed', {
            reasonCode: 'RIDE_CHANGED',
            rideId,
          });
        }
        transitionAudits = [p1.audit, p2.audit];
        updatedRide = { ...p2.ride, dispatch: nextDispatch, assignment: {} };
      }

      for (const entry of transitionAudits) await this.writeAudit(entry);
      await this.writeAudit({
        companyId,
        actorId,
        action: 'rides.ride.reassign',
        entity: 'rides.ride',
        entityId: rideId,
        before: {
          status: ride.status,
          riderId: oldRiderId ?? null,
          assignmentId: oldAssignmentId ?? null,
          version: currentVersion,
        },
        after: {
          status: 'searching_driver',
          riderId: null,
          assignmentId: null,
          reason,
          note: note ?? null,
          oldLeaseRevoked: Boolean(oldAssignment),
          oldRiderId: oldRiderId ?? null,
          offersCancelled: true,
          requeued: true,
          fareLocked: true,
        },
      });
      if (this.dispatch) {
        try {
          await this.dispatch.advanceDispatch({ companyId, rideId, now, env: args.env, actor });
        } catch {
          /* re-wave retries on the next tick */
        }
      }
      return toRideDto(updatedRide);
    } catch (error) {
      for (const task of [...undo].reverse()) {
        try {
          await task();
        } catch {
          /* best-effort compensation */
        }
      }
      throw error;
    }
  }
}
