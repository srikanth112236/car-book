import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { ClientSession, Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { withTransaction } from '../../common/utils/transaction.util';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { NotificationsService } from '../../notifications/notifications.service';
import { AdminListQueryDto, DeliveryCandidatesQueryDto, ReassignJobDto, RedispatchJobDto } from '../contracts/admin.dto';
import { DELIVERY_VEHICLE_CLASSES, type DeliveryVehicleClass } from '../contracts/common.dto';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { maskRiderPhone } from '../riders/rider-profile.rules';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { buildTrackingRealtimePatch } from '../tracking/delivery-tracking.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import { RiderAvailability, RiderAvailabilityDocument } from '../riders/schemas/rider-availability.schema';
import { ServiceZone, ServiceZoneDocument } from '../admin/schemas/service-zone.schema';
import { resolveAssignmentLeaseTtlSeconds } from './dispatch-accept.service';
import { OPS_PENDING_JOB_STATUSES, buildOpsLiveBoard } from './ops-live.rules';
import { DeliveryAssignment, DeliveryAssignmentDocument } from './schemas/delivery-assignment.schema';
import { DeliveryOffer, DeliveryOfferDocument } from './schemas/delivery-offer.schema';
import { RiderLockService, type RiderLockHandle } from './rider-lock.service';
import { WaveDispatchService, type CandidatePreviewResult, type RedispatchJobInput } from './wave-dispatch.service';

/**
 * Dispatch ops support hooks (Chunk 3.7).
 *
 * - Admin job list/detail with tenant scoping, timeline, offers, assignment
 *   history and proof summary.
 * - Manual reassign: locks both riders, revokes/deactivates the old assignment,
 *   releases old rider availability, creates a fresh active assignment + lease
 *   for the target rider under the unique partial indexes, transitions the job
 *   to rider_assigned (admin override), cancels open offers, writes reason-rich
 *   audit before/after, and notifies both rider parties + customer.
 * - Candidate controls: read-only ranked candidate preview via the normal hard
 *   gate/score engine, and admin re-dispatch with excludeRiderIds / resetWave /
 *   cancelOpenOffers through WaveDispatchService.
 */

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function normalizeNow(now: unknown): Date {
  if (now === undefined || now === null) return new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new BadRequestException('now must be a valid Date');
  }
  return now;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function isoOrNull(value: unknown): string | null {
  const date = asDate(value);
  return date ? date.toISOString() : null;
}

function escapeRegex(value: string): string {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeArea(address: any): Record<string, any> | null {
  if (!address || typeof address !== 'object') return null;
  const out: Record<string, any> = {};
  for (const key of ['locality', 'city', 'pincode']) {
    if (typeof address[key] === 'string' && address[key].trim()) out[key] = address[key].trim();
  }
  return Object.keys(out).length ? out : null;
}

export interface ReassignOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  leaseTtlSeconds?: number;
  lockTtlMs?: number;
  lockWaitMs?: number;
}

export interface OpsOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

interface ReassignLockedOutcome {
  updatedJob: any;
  oldAssignment: any | null;
  newAssignment: any;
  fromRiderId: string | null;
  toRiderId: string;
  leaseExpiresAt: string;
  leaseTtlSeconds: number;
  offersCancelled: number;
}

@Injectable()
export class DeliveryDispatchOpsService {
  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(DeliveryOffer.name) private readonly offers: Model<DeliveryOfferDocument>,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    private readonly jobs: DeliveryJobStateMachineService,
    private readonly wave: WaveDispatchService,
    private readonly locks: RiderLockService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional()
    @InjectModel(ServiceZone.name)
    private readonly zones?: Model<ServiceZoneDocument>,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId || '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private actorId(user: AuthUser): string | undefined {
    const id = (user as any)?.sub ?? (user as any)?.id ?? (user as any)?._id;
    return id ? String(id) : undefined;
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is additive and must not undo committed ops action */
    }
  }

  private async findLean(model: any, filter: Record<string, any>, session?: ClientSession): Promise<any> {
    let query: any = model.findOne(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async findMany(model: any, filter: Record<string, any>, session?: ClientSession): Promise<any[]> {
    let query: any = model.find(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    const rows = await query;
    return Array.isArray(rows) ? rows : [];
  }

  private async createDoc(model: any, doc: Record<string, any>, session?: ClientSession): Promise<any> {
    return session ? model.create(doc, { session }) : model.create(doc);
  }

  private async updateOne(model: any, filter: Record<string, any>, update: Record<string, any>, session?: ClientSession): Promise<any> {
    return session ? model.updateOne(filter, update, { session }) : model.updateOne(filter, update);
  }

  private async updateMany(model: any, filter: Record<string, any>, update: Record<string, any>, session?: ClientSession): Promise<any> {
    return session ? model.updateMany(filter, update, { session }) : model.updateMany(filter, update);
  }

  private async deleteOne(model: any, filter: Record<string, any>, session?: ClientSession): Promise<any> {
    return session ? model.deleteOne(filter, { session }) : model.deleteOne(filter);
  }

  private runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
    const db = (this.jobsModel as any)?.db;
    if (!db || typeof db.admin !== 'function') return fn(undefined);
    return withTransaction(db as any, fn);
  }

  private async buildTrackingRiderSnapshot(
    companyId: string,
    riderId: string,
    jobVehicleClass: unknown,
    session?: ClientSession,
  ): Promise<Record<string, any> | undefined> {
    try {
      const rider = plain(await this.findLean(this.riders, { companyId, riderId }, session));
      if (!rider) return undefined;
      const classes = Array.isArray(rider.vehicleClasses)
        ? rider.vehicleClasses.map((value: any) => String(value))
        : [];
      const rawClass = String(jobVehicleClass ?? '').trim();
      const vehicleClass = (DELIVERY_VEHICLE_CLASSES as readonly string[]).includes(rawClass)
        ? rawClass
        : classes.find((entry: string) =>
            (DELIVERY_VEHICLE_CLASSES as readonly string[]).includes(entry),
          );
      if (!vehicleClass) return undefined;
      const rating = Number(rider.rating);
      const phoneMasked = rider.phone ? maskRiderPhone(rider.phone) : undefined;
      return {
        name: String(rider.fullName ?? rider.name ?? '').trim() || riderId,
        vehicleClass: vehicleClass as DeliveryVehicleClass,
        ...(Number.isFinite(rating) ? { rating } : {}),
        ...(phoneMasked ? { phoneMasked } : {}),
      };
    } catch {
      return undefined;
    }
  }

  private jobFilterForRef(companyId: string, ref: string): Record<string, any> {
    return { companyId, $or: [{ jobId: ref }, { jobNumber: ref }] };
  }

  private summarizeAssignment(row: any): Record<string, any> {
    return {
      assignmentId: String(row.assignmentId),
      riderId: String(row.riderId),
      offerId: row.offerId ?? null,
      status: String(row.status),
      isActive: row.isActive === true,
      leaseIssuedAt: isoOrNull(row.leaseIssuedAt),
      leaseExpiresAt: isoOrNull(row.leaseExpiresAt),
      leaseRevokedAt: isoOrNull(row.leaseRevokedAt),
      assignedAt: isoOrNull(row.assignedAt),
      acceptedAt: isoOrNull(row.acceptedAt),
      endedAt: isoOrNull(row.endedAt),
      assignedBy: row.assignedBy ?? null,
      reassignmentReason: row.reassignmentReason ?? null,
      version: Number(row.version ?? 0),
    };
  }

  private summarizeOffer(row: any): Record<string, any> {
    return {
      offerId: String(row.offerId),
      riderId: String(row.riderId),
      status: String(row.status),
      wave: Number(row.wave ?? 1),
      score: Number(row.score ?? 0),
      sentAt: isoOrNull(row.sentAt),
      expiresAt: isoOrNull(row.expiresAt),
      respondedAt: isoOrNull(row.respondedAt),
      acceptedAt: isoOrNull(row.acceptedAt),
      cancelledAt: isoOrNull(row.cancelledAt),
      expiredAt: isoOrNull(row.expiredAt),
      declineReason: row.declineReason ?? null,
      declineNote: row.declineNote ?? null,
      cancelReason: row.cancelReason ?? null,
      offerSnapshot: row.offerSnapshot ?? {},
      version: Number(row.version ?? 0),
    };
  }

  private detailFrom(jobRow: any, offerRows: any[], assignmentRows: any[]): Record<string, any> {
    const activeAssignment = assignmentRows.find((row) => row.isActive === true) ?? null;
    const assignment = jobRow.assignment ?? {};
    const proof: Array<Record<string, any>> = [];
    if (jobRow.proofOfPickup && Object.keys(jobRow.proofOfPickup).length > 0) {
      proof.push({ stage: 'pickup', ...jobRow.proofOfPickup });
    }
    if (jobRow.proofOfDrop && Object.keys(jobRow.proofOfDrop).length > 0) {
      proof.push({ stage: 'drop', ...jobRow.proofOfDrop });
    }
    return {
      jobId: String(jobRow.jobId),
      jobNumber: String(jobRow.jobNumber),
      status: String(jobRow.status),
      version: Number(jobRow.version ?? 0),
      vehicleClass: String(jobRow.vehicleClass),
      riderId: assignment.riderId ?? activeAssignment?.riderId,
      assignmentId: assignment.assignmentId ?? activeAssignment?.assignmentId,
      timeline: Array.isArray(jobRow.timeline) ? jobRow.timeline : [],
      offers: offerRows.map((row) => this.summarizeOffer(row)),
      proof,
      assignments: assignmentRows.map((row) => this.summarizeAssignment(row)),
      dispatch: jobRow.dispatch ?? {},
      pickup: jobRow.pickup ?? {},
      drop: jobRow.drop ?? {},
      parcel: jobRow.parcel ?? {},
      pricingSnapshot: jobRow.pricingSnapshot ?? {},
      lease: activeAssignment
        ? {
            leaseIssuedAt: isoOrNull(activeAssignment.leaseIssuedAt),
            leaseExpiresAt: isoOrNull(activeAssignment.leaseExpiresAt),
            leaseRevokedAt: isoOrNull(activeAssignment.leaseRevokedAt),
          }
        : jobRow.assignment?.leaseToken
          ? {
              leaseIssuedAt: isoOrNull(jobRow.assignment.leaseIssuedAt),
              leaseExpiresAt: isoOrNull(jobRow.assignment.leaseExpiresAt),
              leaseRevokedAt: isoOrNull(jobRow.assignment.leaseRevokedAt),
            }
          : null,
    };
  }

  // ---- live ops board (Chunk 7.1) ------------------------------------------

  /**
   * Tenant-scoped live ops projection: online/idle/busy/paused riders,
   * pending jobs with dispatch/pickup/delivery SLA timers, stale-GPS alerts
   * and a zone demand heatmap. Read-only; raw phone numbers, full addresses,
   * contact numbers and lease tokens are never emitted.
   */
  async opsLive(user: AuthUser, options: OpsOptions = {}): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const [jobs, availabilities, zones] = await Promise.all([
      this.findMany(this.jobsModel, {
        companyId,
        status: { $in: [...OPS_PENDING_JOB_STATUSES] },
      }),
      this.findMany(this.availabilities, { companyId }),
      this.zones ? this.findMany(this.zones, { companyId }) : Promise.resolve([]),
    ]);
    const riderIds = new Set<string>();
    for (const availability of availabilities) {
      const riderId = String(availability?.riderId ?? '').trim();
      if (riderId) riderIds.add(riderId);
    }
    for (const job of jobs) {
      const riderId = String(job?.assignment?.riderId ?? '').trim();
      if (riderId) riderIds.add(riderId);
    }
    const riders = riderIds.size
      ? await this.findMany(this.riders, { companyId, riderId: { $in: [...riderIds] } })
      : [];
    return buildOpsLiveBoard({ now, env, jobs, availabilities, riders, zones });
  }

  // ---- job list / detail ---------------------------------------------------

  async listJobs(user: AuthUser, query: AdminListQueryDto = {}): Promise<Array<Record<string, any>>> {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query.status) filter.status = String(query.status).trim();
    if (query.zoneId) {
      const zone = String(query.zoneId).trim();
      filter.$and = [
        {
          $or: [
            { 'pickup.zoneId': zone },
            { 'pricingSnapshot.pricingRuleSnapshot.zoneId': zone },
          ],
        },
      ];
    }
    if (query.q) {
      const rx = { $regex: escapeRegex(String(query.q).trim().slice(0, 80)), $options: 'i' };
      filter.$or = [{ jobId: rx }, { jobNumber: rx }, { 'assignment.riderId': rx }];
    }
    if (query.from || query.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.createdAt = range;
    }
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const rows = await this.jobsModel
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return (Array.isArray(rows) ? rows : []).map((row: any) => ({
      jobId: String(row.jobId),
      jobNumber: String(row.jobNumber),
      status: String(row.status),
      vehicleClass: String(row.vehicleClass),
      total: Number(row.pricingSnapshot?.total ?? row.payment?.amount ?? 0),
      riderId: row.assignment?.riderId ?? undefined,
      createdAt: isoOrNull(row.createdAt) ?? undefined,
    }));
  }

  async getJobDetail(user: AuthUser, id: string): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const ref = cleanId(id, 'jobId');
    const jobRow = plain(await this.findLean(this.jobsModel, this.jobFilterForRef(companyId, ref)));
    if (!jobRow) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId: ref });
    const jobId = String(jobRow.jobId);
    const [offerRows, assignmentRows] = await Promise.all([
      this.findMany(this.offers, { companyId, jobId }),
      this.findMany(this.assignments, { companyId, jobId }),
    ]);
    offerRows.sort((a, b) => {
      const ta = asDate(a.sentAt)?.getTime() ?? 0;
      const tb = asDate(b.sentAt)?.getTime() ?? 0;
      if (ta !== tb) return tb - ta;
      return String(a.offerId).localeCompare(String(b.offerId));
    });
    assignmentRows.sort((a, b) => {
      const ta = asDate(a.assignedAt)?.getTime() ?? 0;
      const tb = asDate(b.assignedAt)?.getTime() ?? 0;
      if (ta !== tb) return tb - ta;
      return String(a.assignmentId).localeCompare(String(b.assignmentId));
    });
    return this.detailFrom(jobRow, offerRows, assignmentRows);
  }

  // ---- candidate controls --------------------------------------------------

  async previewCandidates(
    user: AuthUser,
    id: string,
    query: DeliveryCandidatesQueryDto = {},
    options: OpsOptions = {},
  ): Promise<CandidatePreviewResult> {
    const companyId = this.companyId(user);
    const jobId = cleanId(id, 'jobId');
    return this.wave.previewCandidates({
      companyId,
      jobId,
      wave: query.wave,
      limit: query.limit,
      now: options.now,
      env: options.env,
    });
  }

  async redispatchJob(
    user: AuthUser,
    id: string,
    dto: RedispatchJobDto,
    options: OpsOptions = {},
  ): Promise<Record<string, any>> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Redispatch payload is required');
    const companyId = this.companyId(user);
    const jobId = cleanId(id, 'jobId');
    const reason = String(dto.reason ?? '').trim();
    if (reason.length < 5) throw new BadRequestException('reason must be at least 5 characters');
    if (reason.length > 500) throw new BadRequestException('reason must be at most 500 characters');
    if (dto.excludeRiderIds !== undefined && !Array.isArray(dto.excludeRiderIds)) {
      throw new BadRequestException('excludeRiderIds must be an array');
    }
    const jobBefore = plain(await this.findLean(this.jobsModel, { companyId, jobId }));
    if (!jobBefore) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });

    const input: RedispatchJobInput = {
      companyId,
      jobId,
      reason,
      excludeRiderIds: dto.excludeRiderIds,
      cancelOpenOffers: dto.cancelOpenOffers !== false,
      resetWave: dto.resetWave !== false,
      now: options.now,
      env: options.env,
      actor: { type: 'admin', id: this.actorId(user), role: (user as any)?.role },
    };
    const result = await this.wave.redispatchJob(input);
    const notifications = await this.notifyCustomerOfRedispatch(companyId, jobBefore, reason, result);

    await this.writeAudit({
      companyId,
      actorId: this.actorId(user),
      action: 'delivery.job.redispatch',
      entity: 'delivery.job',
      entityId: jobId,
      before: {
        status: String(jobBefore.status),
        dispatchWave: jobBefore.dispatch?.wave ?? null,
        excludedRiderIds: jobBefore.dispatch?.excludedRiderIds ?? [],
      },
      after: {
        status: result.status,
        reason,
        resetWave: dto.resetWave !== false,
        cancelOpenOffers: dto.cancelOpenOffers !== false,
        excludeRiderIds: dto.excludeRiderIds ?? [],
        wave: result.wave,
        exhausted: result.exhausted,
        dispatchedOfferIds: result.dispatchedOffers.map((offer) => offer.offerId),
        activeOfferIds: result.activeOffers.map((offer) => offer.offerId),
        cancelledOfferIds: result.cancelledOffers.map((offer) => offer.offerId),
        expiredOfferIds: result.expiredOffers.map((offer) => offer.offerId),
        adminExcluded: result.adminExcluded,
        notifications,
      },
    });

    return {
      jobId,
      status: result.status,
      reason,
      resetWave: dto.resetWave !== false,
      cancelOpenOffers: dto.cancelOpenOffers !== false,
      wave: result.wave,
      exhausted: result.exhausted,
      dispatchedOffers: result.dispatchedOffers,
      activeOffers: result.activeOffers,
      expiredOffers: result.expiredOffers,
      cancelledOffers: result.cancelledOffers,
      alreadyOffered: result.alreadyOffered,
      adminExcluded: result.adminExcluded,
      excluded: result.excluded,
      backhaulExcluded: result.backhaulExcluded,
      policy: result.policy,
      notifications,
    };
  }

  // ---- manual reassign -----------------------------------------------------

  private async notifyReassignParties(
    companyId: string,
    job: any,
    ctx: {
      fromRiderId: string | null;
      toRiderId: string;
      reason: string;
      assignmentId: string;
      version: number;
    },
  ): Promise<Array<Record<string, any>>> {
    if (!this.notifications || typeof this.notifications.notify !== 'function') return [];
    const jobId = String(job.jobId);
    const jobNumber = String(job.jobNumber || jobId);
    const baseKey = `delivery-reassign:${jobId}:${ctx.version}:${ctx.assignmentId}`;
    const targets: Array<{ party: string; payload: Record<string, any> }> = [];

    if (ctx.fromRiderId) {
      targets.push({
        party: 'old_rider',
        payload: {
          event: 'delivery.job.reassigned',
          channel: 'in-app',
          title: 'Delivery job reassigned',
          body: `Job ${jobNumber} was reassigned by dispatch support. Reason: ${ctx.reason}`,
          data: {
            jobId,
            jobNumber,
            recipientType: 'rider',
            recipientRiderId: ctx.fromRiderId,
            riderRole: 'former_rider',
            role: 'former_rider',
            newRiderId: ctx.toRiderId,
            reason: ctx.reason,
          },
          idempotencyKey: `${baseKey}:old_rider:${ctx.fromRiderId}`,
        },
      });
    }

    targets.push({
      party: 'new_rider',
      payload: {
        event: 'delivery.job.reassigned',
        channel: 'in-app',
        title: 'New delivery job assigned',
        body: `Job ${jobNumber} has been assigned to you by dispatch support.`,
        data: {
          jobId,
          jobNumber,
          recipientType: 'rider',
          recipientRiderId: ctx.toRiderId,
          riderRole: 'assigned_rider',
          role: 'assigned_rider',
          assignmentId: ctx.assignmentId,
          pickupArea: safeArea(job.pickup),
          dropArea: safeArea(job.drop),
          reason: ctx.reason,
        },
        idempotencyKey: `${baseKey}:new_rider:${ctx.toRiderId}`,
      },
    });

    const customerId = job.customerId ? String(job.customerId) : undefined;
    const customerUserId = job.customerUserId ? String(job.customerUserId) : undefined;
    const customerPhone = job.customerContact?.phone ? String(job.customerContact.phone) : undefined;
    if (customerId || customerUserId || customerPhone) {
      targets.push({
        party: 'customer',
        payload: {
          event: 'delivery.job.reassigned',
          channel: 'in-app',
          title: 'Delivery rider updated',
          body: `A new rider has been assigned to delivery ${jobNumber}.`,
          ...(customerId ? { customerId } : {}),
          ...(customerUserId ? { userId: customerUserId } : {}),
          ...(customerPhone ? { to: customerPhone } : {}),
          data: {
            jobId,
            jobNumber,
            recipientType: 'customer',
            role: 'customer',
            replacementRiderAssigned: true,
          },
          idempotencyKey: `${baseKey}:customer`,
        },
      });
    }

    const results: Array<Record<string, any>> = [];
    for (const target of targets) {
      try {
        const notification = await this.notifications.notify(companyId, target.payload as any);
        results.push({
          party: target.party,
          ok: true,
          notificationId: notification ? String((notification as any)._id ?? (notification as any).id ?? '') : null,
        });
      } catch (error: any) {
        results.push({
          party: target.party,
          ok: false,
          error: String(error?.message || error).slice(0, 300),
        });
      }
    }
    return results;
  }

  private async notifyCustomerOfRedispatch(
    companyId: string,
    job: any,
    reason: string,
    result: any,
  ): Promise<Array<Record<string, any>>> {
    if (!this.notifications || typeof this.notifications.notify !== 'function') return [];
    const jobId = String(job.jobId);
    const jobNumber = String(job.jobNumber || jobId);
    const customerId = job.customerId ? String(job.customerId) : undefined;
    const customerUserId = job.customerUserId ? String(job.customerUserId) : undefined;
    const customerPhone = job.customerContact?.phone ? String(job.customerContact.phone) : undefined;
    if (!customerId && !customerUserId && !customerPhone) return [];
    try {
      const notification = await this.notifications.notify(companyId, {
        event: 'delivery.job.redispatched',
        channel: 'in-app',
        title: 'Finding a new rider',
        body: `We are re-dispatching delivery ${jobNumber} to find an available rider.`,
        ...(customerId ? { customerId } : {}),
        ...(customerUserId ? { userId: customerUserId } : {}),
        ...(customerPhone ? { to: customerPhone } : {}),
        data: {
          jobId,
          jobNumber,
          recipientType: 'customer',
          role: 'customer',
          reason,
          wave: result.wave ?? null,
          dispatchedOfferCount: Array.isArray(result.dispatchedOffers) ? result.dispatchedOffers.length : 0,
        },
        idempotencyKey: `delivery-redispatch:${jobId}:${result.now || ''}:${result.wave ?? ''}`,
      });
      return [
        {
          party: 'customer',
          ok: true,
          notificationId: notification ? String((notification as any)._id ?? (notification as any).id ?? '') : null,
        },
      ];
    } catch (error: any) {
      return [{ party: 'customer', ok: false, error: String(error?.message || error).slice(0, 300) }];
    }
  }

  async reassignJob(
    user: AuthUser,
    id: string,
    dto: ReassignJobDto,
    options: ReassignOptions = {},
  ): Promise<Record<string, any>> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Reassign payload is required');
    const companyId = this.companyId(user);
    const jobId = cleanId(id, 'jobId');
    const targetRiderId = String(dto.riderId ?? '').trim();
    if (targetRiderId.length < 2 || targetRiderId.length > 80) {
      throw new BadRequestException('riderId must be 2-80 characters');
    }
    const reason = String(dto.reason ?? '').trim();
    if (reason.length < 5) throw new BadRequestException('reason must be at least 5 characters');
    if (reason.length > 500) throw new BadRequestException('reason must be at most 500 characters');
    const revokeOldLease = dto.revokeOldLease !== false;
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const leaseTtlSeconds = resolveAssignmentLeaseTtlSeconds(env, options.leaseTtlSeconds);

    let job = plain(await this.findLean(this.jobsModel, { companyId, jobId }));
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    const allowed = ['searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup'];
    if (!allowed.includes(String(job.status))) {
      throw new ConflictException({
        code: 'JOB_NOT_REASSIGNABLE',
        message: `Delivery job in status '${String(job.status)}' cannot be reassigned`,
        statusCode: 409,
        jobId,
        status: String(job.status),
      });
    }

    const targetRider = plain(await this.findLean(this.riders, { companyId, riderId: targetRiderId }));
    if (!targetRider) {
      throw new NotFoundException({
        code: 'RIDER_NOT_FOUND',
        message: 'Target rider not found',
        riderId: targetRiderId,
      });
    }
    const cooldownUntil = asDate(targetRider.cooldownUntil);
    const penaltyHoldUntil = asDate(targetRider.penaltyHoldUntil);
    const riderBlocked =
      String(targetRider.status ?? '') !== 'active' ||
      targetRider.suspended === true ||
      targetRider.supportBlocked === true ||
      String(targetRider.kycStatus ?? '') !== 'approved' ||
      (cooldownUntil !== null && cooldownUntil.getTime() > now.getTime()) ||
      (penaltyHoldUntil !== null && penaltyHoldUntil.getTime() > now.getTime());
    if (riderBlocked) {
      throw new ConflictException({
        code: 'RIDER_NOT_ELIGIBLE',
        message: 'Target rider is not active/approved or is under a hold',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }

    const oldActiveRaw = await this.findLean(this.assignments, { companyId, jobId, isActive: true });
    const oldActive = plain(oldActiveRaw);
    const oldRiderId = oldActive?.riderId
      ? String(oldActive.riderId)
      : job.assignment?.riderId
        ? String(job.assignment.riderId)
        : null;
    if (oldRiderId && oldRiderId === targetRiderId) {
      throw new ConflictException({
        code: 'SAME_RIDER_ALREADY_ASSIGNED',
        message: 'Target rider is already assigned to this job',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }
    const targetExistingActive = await this.findLean(this.assignments, {
      companyId,
      riderId: targetRiderId,
      isActive: true,
    });
    if (targetExistingActive) {
      throw new ConflictException({
        code: 'RIDER_ALREADY_ON_ACTIVE_JOB',
        message: 'Target rider already has an active assignment',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
        activeAssignmentId: targetExistingActive.assignmentId,
      });
    }

    // Serialise with concurrent accepts/transitions for both old and target riders.
    const lockRiderIds = [...new Set([oldRiderId, targetRiderId].filter(Boolean) as string[])].sort();
    const acquiredLocks: RiderLockHandle[] = [];
    try {
      for (const riderId of lockRiderIds) {
        const handle = await this.locks.acquire(riderId, {
          jobId,
          ttlMs: options.lockTtlMs,
          waitMs: options.lockWaitMs ?? 2000,
          env,
        });
        if (!handle) {
          throw new ConflictException({
            code: 'REASSIGN_LOCK_BUSY',
            message: `Could not acquire rider lock for ${riderId}`,
            statusCode: 409,
            jobId,
            riderId,
          });
        }
        acquiredLocks.push(handle);
      }

      const undo: Array<() => Promise<void>> = [];
      let txSession: ClientSession | undefined;
      let outcome: ReassignLockedOutcome;
      try {
        outcome = await this.runInTransaction(async (session) => {
          txSession = session;
          undo.length = 0;
          return this.reassignLocked({
            companyId,
            jobId,
            targetRiderId,
            reason,
            revokeOldLease,
            user,
            now,
            env,
            leaseTtlSeconds,
            session,
            undo: session ? null : undo,
          });
        });
      } catch (error) {
        if (!txSession && undo.length > 0) {
          for (const task of [...undo].reverse()) {
            try {
              await task();
            } catch {
              /* best-effort compensation on standalone Mongo */
            }
          }
        }
        throw error;
      }

      const notifications = await this.notifyReassignParties(companyId, outcome.updatedJob, {
        fromRiderId: outcome.fromRiderId,
        toRiderId: outcome.toRiderId,
        reason,
        assignmentId: outcome.newAssignment.assignmentId,
        version: Number(outcome.updatedJob.version ?? 0),
      });

      if (this.realtime) {
        try {
          const tracking = buildTrackingRealtimePatch(
            { ...outcome.updatedJob, status: 'rider_assigned' },
            now,
          );
          await this.realtime.publishToJob(jobId, 'tracking:updated', {
            jobId,
            prevState: String(job.status),
            status: 'rider_assigned',
            assignmentId: outcome.newAssignment.assignmentId,
            ts: now.toISOString(),
            tracking,
            ...(tracking.rider ? { rider: tracking.rider } : {}),
          });
        } catch (error: any) {
          /* realtime publish is additive; customer refresh remains available */
        }
      }

      await this.writeAudit({
        companyId,
        actorId: this.actorId(user),
        action: 'delivery.job.reassign',
        entity: 'delivery.job',
        entityId: jobId,
        before: {
          status: String(job.status),
          riderId: outcome.fromRiderId,
          assignmentId: outcome.oldAssignment?.assignmentId ?? job.assignment?.assignmentId ?? null,
        },
        after: {
          status: String(outcome.updatedJob.status),
          riderId: outcome.toRiderId,
          assignmentId: outcome.newAssignment.assignmentId,
          leaseExpiresAt: outcome.leaseExpiresAt,
          reason,
          revokeOldLease,
          oldLeaseRevoked: revokeOldLease,
          offersCancelled: outcome.offersCancelled,
          previousRiderId: outcome.fromRiderId,
          notifications,
        },
      });

      const detail = await this.getJobDetail(user, jobId);
      return {
        ...detail,
        reassign: {
          jobId,
          fromRiderId: outcome.fromRiderId,
          toRiderId: outcome.toRiderId,
          previousAssignmentId: outcome.oldAssignment?.assignmentId ?? null,
          assignmentId: outcome.newAssignment.assignmentId,
          leaseTtlSeconds: outcome.leaseTtlSeconds,
          leaseExpiresAt: outcome.leaseExpiresAt,
          oldLeaseRevoked: revokeOldLease,
          reason,
          offersCancelled: outcome.offersCancelled,
          notifications,
        },
      };
    } finally {
      for (const handle of [...acquiredLocks].reverse()) {
        try {
          await this.locks.release(handle);
        } catch {
          /* best effort */
        }
      }
    }
  }

  private mapNewAssignmentDuplicate(error: any, jobId: string, targetRiderId: string): any {
    if (error?.code !== 11000) return error;
    const message = `${error?.message ?? ''} ${error?.keyPattern ? JSON.stringify(error.keyPattern) : ''}`;
    if (/active_rider/i.test(message) || /riderId/.test(message)) {
      return new ConflictException({
        code: 'RIDER_ALREADY_ON_ACTIVE_JOB',
        message: 'Target rider already has an active assignment',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }
    return new ConflictException({
      code: 'JOB_ALREADY_ASSIGNED',
      message: 'Delivery job already has an active assignment',
      statusCode: 409,
      jobId,
      riderId: targetRiderId,
    });
  }

  private async reassignLocked(args: {
    companyId: string;
    jobId: string;
    targetRiderId: string;
    reason: string;
    revokeOldLease: boolean;
    user: AuthUser;
    now: Date;
    env: NodeJS.ProcessEnv;
    leaseTtlSeconds: number;
    session?: ClientSession;
    undo: Array<() => Promise<void>> | null;
  }): Promise<ReassignLockedOutcome> {
    const { companyId, jobId, targetRiderId, reason, revokeOldLease, user, now, leaseTtlSeconds, session, undo } = args;
    const currentJobRaw = await this.findLean(this.jobsModel, { companyId, jobId }, session);
    if (!currentJobRaw) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    const currentJob = plain(currentJobRaw);
    const allowed = ['searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup'];
    if (!allowed.includes(String(currentJob.status))) {
      throw new ConflictException({
        code: 'JOB_NOT_REASSIGNABLE',
        message: `Delivery job in status '${String(currentJob.status)}' cannot be reassigned`,
        statusCode: 409,
        jobId,
        status: String(currentJob.status),
      });
    }

    // Re-check target availability + active assignments inside the lock/transaction.
    const targetActiveRaw = await this.findLean(
      this.assignments,
      { companyId, riderId: targetRiderId, isActive: true },
      session,
    );
    if (targetActiveRaw) {
      throw new ConflictException({
        code: 'RIDER_ALREADY_ON_ACTIVE_JOB',
        message: 'Target rider already has an active assignment',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
        activeAssignmentId: targetActiveRaw.assignmentId,
      });
    }
    const targetAvailRaw = await this.findLean(this.availabilities, { companyId, riderId: targetRiderId }, session);
    if (!targetAvailRaw) {
      throw new ConflictException({
        code: 'RIDER_NOT_AVAILABLE',
        message: 'Target rider availability row is missing',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }
    const targetAvail = plain(targetAvailRaw);
    const targetStatus = String(targetAvail.status || 'OFFLINE').toUpperCase();
    if (targetStatus === 'BUSY' || targetAvail.activeJobId || targetAvail.activeAssignmentId) {
      throw new ConflictException({
        code: 'RIDER_ALREADY_ON_ACTIVE_JOB',
        message: 'Target rider is busy on another job',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }
    if ((targetStatus !== 'ONLINE' && targetStatus !== 'IDLE') || targetAvail.acceptingJobs !== true) {
      throw new ConflictException({
        code: 'RIDER_NOT_AVAILABLE',
        message: `Target rider must be ONLINE/IDLE with acceptingJobs=true (status ${targetStatus})`,
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
        status: targetStatus,
      });
    }

    const oldActiveRaw = await this.findLean(this.assignments, { companyId, jobId, isActive: true }, session);
    const oldActive = plain(oldActiveRaw);
    const fromRiderId = oldActive?.riderId ? String(oldActive.riderId) : null;
    if (fromRiderId && fromRiderId === targetRiderId) {
      throw new ConflictException({
        code: 'SAME_RIDER_ALREADY_ASSIGNED',
        message: 'Target rider is already assigned to this job',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }

    if (oldActive) {
      const updatedOldRaw = await this.assignments.findOneAndUpdate(
        { companyId, assignmentId: oldActive.assignmentId, isActive: true },
        {
          $set: {
            status: 'reassigned',
            isActive: false,
            endedAt: now,
            reassignmentReason: reason,
            ...(revokeOldLease ? { leaseRevokedAt: now } : {}),
          },
          $inc: { version: 1 },
        },
        { new: true, ...(session ? { session } : {}) },
      );
      if (!updatedOldRaw) {
        throw new ConflictException({
          code: 'ASSIGNMENT_REASSIGN_CONFLICT',
          message: 'Old assignment changed during reassign',
          statusCode: 409,
          jobId,
          assignmentId: oldActive.assignmentId,
        });
      }
      undo?.push(async () => {
        const restoreSet: Record<string, any> = {
          status: oldActive.status,
          isActive: oldActive.isActive === true,
          version: Number(oldActive.version ?? 0),
        };
        const restoreUnset: Record<string, any> = {};
        for (const field of ['endedAt', 'reassignmentReason', 'leaseRevokedAt']) {
          if (oldActive[field] !== undefined) restoreSet[field] = oldActive[field];
          else restoreUnset[field] = 1;
        }
        await this.updateOne(
          this.assignments,
          { companyId, assignmentId: oldActive.assignmentId },
          { $set: restoreSet, ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}) },
          undefined,
        );
      });

      // Release old rider availability (only if it still points at this job/assignment).
      const oldAvailRaw = await this.findLean(
        this.availabilities,
        { companyId, riderId: fromRiderId },
        session,
      );
      const oldAvail = plain(oldAvailRaw);
      if (oldAvail) {
        const releaseTransition = oldAvail.acceptingJobs === false ? 'OFFLINE' : 'IDLE';
        const releasedRaw = await this.availabilities.findOneAndUpdate(
          {
            companyId,
            riderId: fromRiderId,
            $or: [{ activeJobId: jobId }, { activeAssignmentId: oldActive.assignmentId }],
          },
          {
            $set: { status: releaseTransition },
            $unset: { activeJobId: 1, activeAssignmentId: 1 },
            $inc: { version: 1 },
          },
          { new: true, ...(session ? { session } : {}) },
        );
        if (releasedRaw) {
          undo?.push(async () => {
            const restoreSet: Record<string, any> = {
              status: oldAvail.status,
              version: Number(oldAvail.version ?? 0),
            };
            const restoreUnset: Record<string, any> = {};
            if (oldAvail.activeJobId !== undefined) restoreSet.activeJobId = oldAvail.activeJobId;
            else restoreUnset.activeJobId = 1;
            if (oldAvail.activeAssignmentId !== undefined) {
              restoreSet.activeAssignmentId = oldAvail.activeAssignmentId;
            } else {
              restoreUnset.activeAssignmentId = 1;
            }
            await this.updateOne(
              this.availabilities,
              { companyId, riderId: fromRiderId },
              { $set: restoreSet, ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}) },
              undefined,
            );
          });
        }
      }
    }

    const assignmentId = `asg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const leaseToken = `lease_${randomBytes(24).toString('hex')}`;
    const leaseIssuedAt = now;
    const leaseExpiresAt = new Date(now.getTime() + leaseTtlSeconds * 1000);
    const newAssignmentDoc: Record<string, any> = {
      assignmentId,
      companyId,
      jobId,
      riderId: targetRiderId,
      status: 'assigned',
      isActive: true,
      leaseToken,
      leaseIssuedAt,
      leaseExpiresAt,
      assignedAt: now,
      assignedBy: `admin:${this.actorId(user) ?? 'support'}`,
      reassignmentReason: reason,
      version: 0,
    };
    let createdNewAssignment: any;
    try {
      createdNewAssignment = plain(await this.createDoc(this.assignments, newAssignmentDoc, session));
    } catch (error) {
      throw this.mapNewAssignmentDuplicate(error, jobId, targetRiderId);
    }
    undo?.push(async () => {
      await this.deleteOne(this.assignments, { companyId, assignmentId }, undefined);
    });

    // Conditional target rider availability -> BUSY.
    const targetVersion = Number.isFinite(Number(targetAvail.version)) ? Number(targetAvail.version) : 0;
    const targetHasVersion = targetAvail.version !== undefined && targetAvail.version !== null;
    const versionCond = targetHasVersion
      ? { version: targetVersion }
      : { $or: [{ version: 0 }, { version: { $exists: false } }] };
    const targetAvailUpdatedRaw = await this.availabilities.findOneAndUpdate(
      {
        companyId,
        riderId: targetRiderId,
        status: { $in: ['ONLINE', 'IDLE'] },
        acceptingJobs: true,
        $and: [
          {
            $or: [
              { activeJobId: { $exists: false } },
              { activeJobId: null },
              { activeJobId: '' },
            ],
          },
          versionCond,
        ],
      },
      {
        $set: { status: 'BUSY', activeJobId: jobId, activeAssignmentId: assignmentId },
        $inc: { version: 1 },
      },
      { new: true, ...(session ? { session } : {}) },
    );
    if (!targetAvailUpdatedRaw) {
      throw new ConflictException({
        code: 'RIDER_NOT_AVAILABLE',
        message: 'Target rider availability changed during reassign',
        statusCode: 409,
        jobId,
        riderId: targetRiderId,
      });
    }
    undo?.push(async () => {
      const restoreSet: Record<string, any> = {
        status: targetAvail.status,
        version: targetVersion,
      };
      const restoreUnset: Record<string, any> = {};
      if (targetAvail.activeJobId !== undefined) restoreSet.activeJobId = targetAvail.activeJobId;
      else restoreUnset.activeJobId = 1;
      if (targetAvail.activeAssignmentId !== undefined) {
        restoreSet.activeAssignmentId = targetAvail.activeAssignmentId;
      } else {
        restoreUnset.activeAssignmentId = 1;
      }
      await this.updateOne(
        this.availabilities,
        { companyId, riderId: targetRiderId },
        { $set: restoreSet, ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}) },
        undefined,
      );
    });

    // Cancel open offers for the job (no stale offers remain after manual assign).
    const openOffers = await this.findMany(this.offers, { companyId, jobId, status: 'sent' }, session);
    let offersCancelled = 0;
    if (openOffers.length > 0) {
      const result: any = await this.updateMany(
        this.offers,
        { companyId, jobId, status: 'sent' },
        {
          $set: { status: 'cancelled', cancelledAt: now, cancelReason: 'ADMIN_REASSIGNED' },
          $inc: { version: 1 },
        },
        session,
      );
      offersCancelled = Number(result?.modifiedCount ?? result?.matchedCount ?? openOffers.length);
      for (const offer of openOffers) {
        undo?.push(async () => {
          const restoreSet: Record<string, any> = {
            status: offer.status,
            version: Number(offer.version ?? 0),
          };
          const restoreUnset: Record<string, any> = {};
          if (offer.cancelledAt !== undefined) restoreSet.cancelledAt = offer.cancelledAt;
          else restoreUnset.cancelledAt = 1;
          if (offer.cancelReason !== undefined) restoreSet.cancelReason = offer.cancelReason;
          else restoreUnset.cancelReason = 1;
          await this.updateOne(
            this.offers,
            { companyId, offerId: offer.offerId },
            { $set: restoreSet, ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}) },
            undefined,
          );
        });
      }
    }

    const trackingRiderSnapshot = await this.buildTrackingRiderSnapshot(
      companyId,
      targetRiderId,
      currentJob.vehicleClass,
      session,
    );
    const assignmentSnapshot = {
      assignmentId,
      riderId: targetRiderId,
      status: 'assigned',
      leaseToken,
      leaseIssuedAt,
      leaseExpiresAt,
      assignedAt: now,
      assignedBy: `admin:${this.actorId(user) ?? 'support'}`,
      ...(trackingRiderSnapshot ? { rider: trackingRiderSnapshot } : {}),
      ...(fromRiderId
        ? {
            reassignedFrom: {
              riderId: fromRiderId,
              assignmentId: oldActive?.assignmentId ?? null,
              reason,
            },
          }
        : {}),
      reason,
    };
    const updatedJobRaw = await this.jobs.transitionJob({
      jobId,
      companyId,
      from: String(currentJob.status) as any,
      expectedVersion: Number(currentJob.version ?? 0),
      to: 'rider_assigned',
      adminReassign: true,
      actor: { type: 'admin', id: this.actorId(user), role: (user as any)?.role },
      reason: 'admin_reassign',
      note: `Reassigned by support: ${reason}`,
      patch: { assignment: assignmentSnapshot },
      payload: {
        reassigned: true,
        reason,
        previousRiderId: fromRiderId,
        newRiderId: targetRiderId,
        previousAssignmentId: oldActive?.assignmentId ?? null,
        assignmentId,
        leaseExpiresAt: leaseExpiresAt.toISOString(),
        revokedOldLease: revokeOldLease,
        offersCancelled,
      },
      now,
      session,
    });
    const updatedJob = plain(updatedJobRaw);

    return {
      updatedJob,
      oldAssignment: oldActive ?? null,
      newAssignment: createdNewAssignment,
      fromRiderId,
      toRiderId: targetRiderId,
      leaseExpiresAt: leaseExpiresAt.toISOString(),
      leaseTtlSeconds: leaseTtlSeconds,
      offersCancelled,
    };
  }
}
