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
import { resolveLeaseTtlSeconds } from '../../mobility/dispatch/lease';
import { ClientSession, Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { withTransaction } from '../../common/utils/transaction.util';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { RiderAvailability, RiderAvailabilityDocument } from '../riders/schemas/rider-availability.schema';
import { Rider } from '../riders/schemas/rider.schema';
import { RiderVehicle } from '../riders/schemas/rider-vehicle.schema';
import { maskRiderPhone } from '../riders/rider-profile.rules';
import { RiderLockService } from './rider-lock.service';
import { resolveAcceptLockPollMs } from './rider-lock.service';
import {
  DeliveryAssignment,
  DeliveryAssignmentDocument,
  isActiveAssignmentStatus,
} from './schemas/delivery-assignment.schema';
import { DeliveryOffer, DeliveryOfferDocument } from './schemas/delivery-offer.schema';

/**
 * Atomic offer acceptance + assignment lease tokens (Chunk 3.5, Plan 7.4).
 *
 * Three layers of zero-double-booking protection:
 *  1. Application invariants: server-clock expiry, offer state conditional
 *     claim, idempotent replay of an already-accepted offer, job state machine.
 *  2. Atomic DB guards: Redis `SET lock:rider:{riderId} ... NX PX` (in-process
 *     fallback when Redis is unavailable), conditional `rideravailability`
 *     update (`ONLINE|IDLE`, no active job, matching version -> BUSY`), active
 *     assignment insert guarded by unique partial indexes on `{jobId}` and
 *     `{riderId}`, job transition to `rider_assigned`, sibling offer cancel,
 *     outbox event — all in one MongoDB transaction where supported. Losers
 *     receive clean 409 `OFFER_ALREADY_TAKEN` (same job) or
 *     `RIDER_ALREADY_ON_ACTIVE_JOB` (same rider, other job).
 *  3. Assignment lease: random lease token + issuedAt/expiresAt stored on the
 *     assignment and job assignment snapshot. `assertAssignmentLease` validates
 *     active status/token/revocation/expiry; `revokeAssignmentLease` revokes
 *     without ending the job (support reassign uses this seam in Chunk 3.7).
 */

export const DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS = 3600;
export const MIN_ASSIGNMENT_LEASE_TTL_SECONDS = 60;
export const MAX_ASSIGNMENT_LEASE_TTL_SECONDS = 86400;

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveAssignmentLeaseTtlSeconds(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  return resolveLeaseTtlSeconds(env, override, {
    envKey: 'DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS',
    defaultSeconds: DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS,
    minSeconds: MIN_ASSIGNMENT_LEASE_TTL_SECONDS,
    maxSeconds: MAX_ASSIGNMENT_LEASE_TTL_SECONDS,
  });
}

export interface AcceptOfferInput {
  companyId: string;
  offerId: string;
  riderId: string;
  /** Optional endpoint idempotency key (Chunk 2.6 interceptor); replay is keyed by accepted offer. */
  idempotencyKey?: string;
  deviceId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  leaseTtlSeconds?: number;
  lockTtlMs?: number;
  lockWaitMs?: number;
  lockPollMs?: number;
}

export interface AcceptOfferResult {
  accepted: true;
  replayed: boolean;
  offer: any;
  assignment: any;
  job: any;
  lease: {
    token: string;
    issuedAt: string;
    expiresAt: string;
    ttlSeconds: number;
  };
}

export interface AssertLeaseInput {
  companyId: string;
  assignmentId?: string;
  jobId?: string;
  riderId?: string;
  leaseToken: string;
  now?: Date;
}

export interface RevokeLeaseInput {
  companyId: string;
  assignmentId?: string;
  jobId?: string;
  riderId?: string;
  reason?: string;
  now?: Date;
  actor?: { type?: string; id?: string; [key: string]: any };
}

interface InternalAcceptOutcome {
  result: AcceptOfferResult;
  siblingsCancelled: number;
}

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

@Injectable()
export class DispatchAcceptService {
  constructor(
    @InjectModel(DeliveryOffer.name) private readonly offers: Model<DeliveryOfferDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    private readonly jobs: DeliveryJobStateMachineService,
    private readonly locks: RiderLockService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly fraud?: FraudAbuseService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    // Optional so direct unit-test construction stays unchanged; Nest DI
    // supplies these via DeliveryRidersModule's exported Mongoose models.
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() @InjectModel(RiderVehicle.name) private readonly vehicles?: Model<any>,
  ) {}

  /**
   * Safe rider snapshot for the public tracking read model (name, vehicle
   * class, masked phone/registration). Never includes raw phone or address PII.
   */
  private async buildRiderSnapshot(
    companyId: string,
    riderId: string,
    session?: ClientSession,
  ): Promise<Record<string, any> | undefined> {
    if (!this.riders) return undefined;
    try {
      const rider = await this.findLean(this.riders, { companyId, riderId }, session);
      if (!rider) return undefined;
      let vehicleRows: any[] = [];
      if (this.vehicles) {
        let query: any = this.vehicles.find({ companyId, riderId });
        if (session && query && typeof query.session === 'function') query = query.session(session);
        if (query && typeof query.lean === 'function') query = query.lean();
        const rows = await query;
        vehicleRows = Array.isArray(rows) ? rows : [];
      }
      const activeVehicle =
        vehicleRows.find(
          (vehicle) =>
            vehicle?.vehicleId && String(vehicle.vehicleId) === String(rider.activeVehicleId ?? ''),
        ) ??
        vehicleRows.find((vehicle) => String(vehicle?.status ?? '') === 'active') ??
        vehicleRows[0];
      const rawClass = String(activeVehicle?.vehicleClass ?? '').trim();
      const vehicleClass = ['2W', '3W'].includes(rawClass) ? rawClass : undefined;
      const name = String(rider.fullName ?? rider.name ?? '').trim() || riderId;
      const phoneMasked = maskRiderPhone(rider.phone);
      const registration = String(activeVehicle?.registrationNumber ?? '').trim();
      const maskedRegistration =
        registration.length > 4
          ? `${registration.slice(0, 4)}${'*'.repeat(Math.max(2, registration.length - 7))}${registration.slice(-3)}`
          : undefined;
      const rating = Number(rider.rating);
      return {
        name,
        ...(vehicleClass ? { vehicleClass } : {}),
        ...(Number.isFinite(rating) ? { rating } : {}),
        ...(maskedRegistration ? { vehicleNumberMasked: maskedRegistration } : {}),
        ...(phoneMasked ? { phoneMasked } : {}),
      };
    } catch {
      return undefined;
    }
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
      /* audit is additive and must not undo committed accept */
    }
  }

  private runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
    const db = (this.jobsModel as any)?.db;
    if (!db || typeof db.admin !== 'function') return fn(undefined);
    return withTransaction(db as any, fn);
  }

  private async findLean(model: any, filter: Record<string, any>, session?: ClientSession): Promise<any> {
    let query: any = model.findOne(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async createDoc(model: any, doc: Record<string, any>, session?: ClientSession): Promise<any> {
    return session ? model.create(doc, { session }) : model.create(doc);
  }

  private async updateOne(
    model: any,
    filter: Record<string, any>,
    update: Record<string, any>,
    session?: ClientSession,
  ): Promise<any> {
    return session ? model.updateOne(filter, update, { session }) : model.updateOne(filter, update);
  }

  private async deleteOne(
    model: any,
    filter: Record<string, any>,
    session?: ClientSession,
  ): Promise<any> {
    return session ? model.deleteOne(filter, { session }) : model.deleteOne(filter);
  }

  private conflict(code: string, message: string, extra: Record<string, any> = {}): ConflictException {
    try {
      this.deliveryMetrics?.inc('delivery_dispatch_conflicts_total', { code });
      if (code === 'OFFER_ALREADY_TAKEN' || code === 'RIDER_ALREADY_ON_ACTIVE_JOB') {
        this.deliveryMetrics?.inc('delivery_invariants_total', { invariant: 'lease_conflict' });
      }
    } catch {
      /* metrics are additive */
    }
    return new ConflictException({ code, message, statusCode: 409, ...extra });
  }

  private offerExpired(offer: any, now: Date): ConflictException {
    const expiresAt = asDate(offer?.expiresAt);
    return this.conflict('OFFER_EXPIRED', 'Offer has expired', {
      offerId: offer?.offerId ?? null,
      jobId: offer?.jobId ?? null,
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
      now: now.toISOString(),
    });
  }

  private offerTaken(offer: any): ConflictException {
    return this.conflict('OFFER_ALREADY_TAKEN', 'Offer is no longer available — the job has already been taken', {
      offerId: offer?.offerId ?? null,
      jobId: offer?.jobId ?? null,
      riderId: offer?.riderId ?? null,
    });
  }

  private offerNotFound(offerId: string): NotFoundException {
    return new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Delivery offer not found', offerId });
  }

  private riderMismatch(offerId: string): ForbiddenException {
    return new ForbiddenException({
      code: 'OFFER_RIDER_MISMATCH',
      message: 'Offer does not belong to this rider',
      statusCode: 403,
      offerId,
    });
  }

  private async expireOfferIfDue(offer: any, now: Date): Promise<any | null> {
    const updatedRaw = await this.offers.findOneAndUpdate(
      {
        companyId: offer.companyId,
        offerId: offer.offerId,
        status: 'sent',
        expiresAt: { $lte: now },
      },
      {
        $set: { status: 'expired', expiredAt: now },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updatedRaw) return null;
    const updated = plain(updatedRaw);
    await this.writeAudit({
      companyId: offer.companyId,
      action: 'delivery.offer.expired',
      entity: 'delivery.offer',
      entityId: String(offer.offerId),
      before: { status: 'sent' },
      after: {
        status: 'expired',
        jobId: offer.jobId,
        riderId: offer.riderId,
        wave: offer.wave,
        expiresAt: asDate(offer.expiresAt)?.toISOString() ?? null,
      },
    });
    return updated;
  }

  private async throwTerminalOfferConflict(offer: any, companyId: string, now: Date): Promise<never> {
    const status = String(offer?.status ?? '');
    if (status === 'expired') {
      throw this.offerExpired(offer, now);
    }
    if (status === 'cancelled') {
      if (String(offer.cancelReason || '') === 'OFFER_ALREADY_TAKEN') {
        throw this.offerTaken(offer);
      }
      const active = await this.findLean(
        this.assignments,
        { companyId, jobId: String(offer.jobId), isActive: true },
        undefined,
      );
      if (active) throw this.offerTaken(offer);
      throw this.conflict('OFFER_NOT_OPEN', 'Offer was cancelled', {
        offerId: offer.offerId,
        jobId: offer.jobId,
        cancelReason: offer.cancelReason ?? null,
      });
    }
    if (status === 'declined') {
      throw this.conflict('OFFER_NOT_OPEN', 'Offer was declined', {
        offerId: offer.offerId,
        jobId: offer.jobId,
        declineReason: offer.declineReason ?? null,
      });
    }
    if (status === 'accepted') {
      throw this.offerTaken(offer);
    }
    const expiresAt = asDate(offer?.expiresAt);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw this.offerExpired(offer, now);
    }
    const job = plain(
      await this.findLean(this.jobsModel, { companyId, jobId: String(offer.jobId) }, undefined),
    );
    if (job) {
      const jobStatus = String(job.status);
      if (jobStatus === 'rider_assigned') throw this.offerTaken(offer);
      if (jobStatus !== 'searching_rider') {
        throw this.conflict('OFFER_NOT_OPEN', `Job is not dispatching (status ${jobStatus})`, {
          offerId: offer.offerId,
          jobId: offer.jobId,
          jobStatus,
        });
      }
    }
    throw this.conflict('OFFER_NOT_OPEN', 'Offer is not open', {
      offerId: offer.offerId,
      status,
    });
  }

  private async buildReplayResult(
    offer: any,
    companyId: string,
    riderId: string,
  ): Promise<AcceptOfferResult> {
    const assignmentRaw =
      (await this.findLean(this.assignments, { companyId, offerId: offer.offerId }, undefined)) ??
      (await this.findLean(this.assignments, { companyId, jobId: offer.jobId, riderId }, undefined));
    if (!assignmentRaw) throw this.offerTaken(offer);
    const assignment = plain(assignmentRaw);
    if (String(assignment.riderId) !== riderId) throw this.offerTaken(offer);
    if (assignment.isActive === false || assignment.leaseRevokedAt) throw this.offerTaken(offer);
    const jobRaw = await this.findLean(this.jobsModel, { companyId, jobId: offer.jobId }, undefined);
    const issuedAt = asDate(assignment.leaseIssuedAt);
    const expiresAt = asDate(assignment.leaseExpiresAt);
    const ttlSeconds =
      issuedAt && expiresAt ? Math.max(0, Math.round((expiresAt.getTime() - issuedAt.getTime()) / 1000)) : 0;
    return {
      accepted: true,
      replayed: true,
      offer,
      assignment,
      job: plain(jobRaw) ?? null,
      lease: {
        token: String(assignment.leaseToken ?? ''),
        issuedAt: issuedAt ? issuedAt.toISOString() : '',
        expiresAt: expiresAt ? expiresAt.toISOString() : '',
        ttlSeconds,
      },
    };
  }

  private mapAssignmentConflict(error: any, offer: any): any {
    if (error?.code !== 11000) return error;
    const message = `${error?.message ?? ''} ${error?.keyPattern ? JSON.stringify(error.keyPattern) : ''} ${
      error?.keyValue ? JSON.stringify(error.keyValue) : ''
    }`;
    if (/active_job/i.test(message)) {
      return this.offerTaken(offer);
    }
    if (/active_rider/i.test(message)) {
      return this.conflict('RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider already has an active assignment', {
        offerId: offer.offerId,
        jobId: offer.jobId,
        riderId: offer.riderId,
      });
    }
    if (/jobId/.test(message)) return this.offerTaken(offer);
    if (/riderId/.test(message)) {
      return this.conflict('RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider already has an active assignment', {
        offerId: offer.offerId,
        jobId: offer.jobId,
        riderId: offer.riderId,
      });
    }
    return this.offerTaken(offer);
  }

  /**
   * Accept an open offer atomically. Server clock decides expiry (`expiresAt <= now`
   * -> 409 `OFFER_EXPIRED`). Duplicate retry on an already accepted offer returns
   * the same assignment + lease with `replayed: true` and writes nothing.
   */
  async acceptOffer(input: AcceptOfferInput): Promise<AcceptOfferResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Accept input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const offerId = cleanId(input.offerId, 'offerId');
    const riderId = cleanId(input.riderId, 'riderId');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const leaseTtlSeconds = resolveAssignmentLeaseTtlSeconds(env, input.leaseTtlSeconds);
    const lockTtlMs = input.lockTtlMs;
    const lockWaitMs = input.lockWaitMs;
    const lockPollMs = input.lockPollMs;

    // 1. Fast pre-checks outside the lock (idempotent replay / terminal states).
    const initialRaw = await this.findLean(this.offers, { companyId, offerId }, undefined);
    if (!initialRaw) throw this.offerNotFound(offerId);
    const initial = plain(initialRaw);
    if (String(initial.riderId) !== riderId) throw this.riderMismatch(offerId);
    if (String(initial.status) === 'accepted') {
      return this.buildReplayResult(initial, companyId, riderId);
    }
    if (String(initial.status) === 'sent') {
      const expiresAt = asDate(initial.expiresAt);
      if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
        await this.expireOfferIfDue(initial, now);
        throw this.offerExpired(initial, now);
      }
    } else {
      await this.throwTerminalOfferConflict(initial, companyId, now);
    }

    // 2. Redis rider lock (in-process fallback when Redis unavailable).
    const lock = await this.locks.acquire(riderId, {
      jobId: String(initial.jobId),
      ttlMs: lockTtlMs,
      waitMs: lockWaitMs,
      pollMs: lockPollMs,
      env,
    });
    if (!lock) {
      const fresh = plain(await this.findLean(this.offers, { companyId, offerId }, undefined));
      if (!fresh) throw this.offerNotFound(offerId);
      if (String(fresh.riderId) !== riderId) throw this.riderMismatch(offerId);
      if (String(fresh.status) === 'accepted') return this.buildReplayResult(fresh, companyId, riderId);
      if (String(fresh.status) === 'sent') {
        const expiresAt = asDate(fresh.expiresAt);
        if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
          await this.expireOfferIfDue(fresh, now);
          throw this.offerExpired(fresh, now);
        }
      }
      throw this.conflict('RIDER_ACCEPT_IN_PROGRESS', 'Another accept for this rider is already in progress', {
        offerId,
        riderId,
      });
    }

    try {
      // 3. Re-check after acquiring the lock (another accept may have completed).
      const currentRaw = await this.findLean(this.offers, { companyId, offerId }, undefined);
      if (!currentRaw) throw this.offerNotFound(offerId);
      const current = plain(currentRaw);
      if (String(current.riderId) !== riderId) throw this.riderMismatch(offerId);
      if (String(current.status) === 'accepted') {
        return this.buildReplayResult(current, companyId, riderId);
      }
      if (String(current.status) === 'sent') {
        const expiresAt = asDate(current.expiresAt);
        if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
          await this.expireOfferIfDue(current, now);
          throw this.offerExpired(current, now);
        }
      } else {
        await this.throwTerminalOfferConflict(current, companyId, now);
      }

      // Chunk 7.4: rider/device blacklist gate before any assignment mutation.
      if (this.fraud) {
        await this.fraud.assertRiderAllowed({
          companyId,
          riderId,
          ...(input.deviceId ? { deviceId: String(input.deviceId) } : {}),
          action: 'offer_accept',
          offerId,
          jobId: String(current.jobId),
          now,
          env,
          actorId: riderId,
        });
      }

      // 4. Atomic transaction (direct with compensating undo on standalone Mongo).
      const undo: Array<() => Promise<void>> = [];
      let txSession: ClientSession | undefined;
      let outcome: InternalAcceptOutcome;
      try {
        outcome = await this.runInTransaction(async (session) => {
          txSession = session;
          undo.length = 0;
          return this.acceptLocked({
            offer: current,
            input,
            companyId,
            riderId,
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

      if (!outcome.result.replayed) {
        const result = outcome.result;
        try {
          this.deliveryMetrics?.inc('delivery_dispatch_offers_total', { event: 'accepted' });
          const createdRaw = result.job?.createdAt;
          const createdMs = createdRaw ? new Date(String(createdRaw)).getTime() : NaN;
          if (Number.isFinite(createdMs) && createdMs <= now.getTime()) {
            this.deliveryMetrics?.observe(
              'delivery_dispatch_time_to_assign_ms',
              now.getTime() - createdMs,
            );
          }
        } catch {
          /* metrics are additive */
        }
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'delivery.offer.accepted',
          entity: 'delivery.offer',
          entityId: offerId,
          before: { status: 'sent' },
          after: {
            status: 'accepted',
            jobId: result.offer.jobId,
            riderId,
            assignmentId: result.assignment.assignmentId,
            wave: result.offer.wave,
            acceptedAt: now.toISOString(),
          },
        });
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'delivery.assignment.accepted',
          entity: 'delivery.assignment',
          entityId: String(result.assignment.assignmentId),
          after: {
            status: 'accepted',
            jobId: result.assignment.jobId,
            riderId,
            offerId: result.offer.offerId,
            leaseExpiresAt: result.lease.expiresAt,
          },
        });
        if (outcome.siblingsCancelled > 0) {
          await this.writeAudit({
            companyId,
            actorId: riderId,
            action: 'delivery.offers.siblings_cancelled',
            entity: 'delivery.job',
            entityId: String(result.offer.jobId),
            after: {
              jobId: result.offer.jobId,
              winningOfferId: result.offer.offerId,
              cancelledCount: outcome.siblingsCancelled,
              reason: 'OFFER_ALREADY_TAKEN',
            },
          });
        }
      }
      return outcome.result;
    } finally {
      await this.locks.release(lock);
    }
  }

  private async acceptLocked(args: {
    offer: any;
    input: AcceptOfferInput;
    companyId: string;
    riderId: string;
    now: Date;
    env: NodeJS.ProcessEnv;
    leaseTtlSeconds: number;
    session?: ClientSession;
    undo: Array<() => Promise<void>> | null;
  }): Promise<InternalAcceptOutcome> {
    const { offer, input, companyId, riderId, now, leaseTtlSeconds, session, undo } = args;

    // Re-read offer inside the transaction to close race windows.
    const freshOfferRaw = await this.findLean(
      this.offers,
      { companyId, offerId: offer.offerId },
      session,
    );
    if (!freshOfferRaw) throw this.offerNotFound(offer.offerId);
    const offerDoc = plain(freshOfferRaw);
    if (String(offerDoc.riderId) !== riderId) throw this.riderMismatch(offer.offerId);
    if (String(offerDoc.status) === 'accepted') {
      const replay = await this.buildReplayResult(offerDoc, companyId, riderId);
      return { result: replay, siblingsCancelled: 0 };
    }
    if (String(offerDoc.status) !== 'sent') {
      await this.throwTerminalOfferConflict(offerDoc, companyId, now);
    }

    const jobId = String(offerDoc.jobId);
    const jobRaw = await this.findLean(this.jobsModel, { companyId, jobId }, session);
    if (!jobRaw) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    const job = plain(jobRaw);

    // Any active assignment for the job means another offer already won.
    const activeJobAssignment = await this.findLean(
      this.assignments,
      { companyId, jobId, isActive: true },
      session,
    );
    if (activeJobAssignment) throw this.offerTaken(offerDoc);

    if (String(job.status) !== 'searching_rider') {
      if (String(job.status) === 'rider_assigned' || job.assignment?.riderId) {
        throw this.offerTaken(offerDoc);
      }
      throw this.conflict('OFFER_NOT_OPEN', `Job is not dispatching (status ${String(job.status)})`, {
        offerId: offerDoc.offerId,
        jobId,
        jobStatus: String(job.status),
      });
    }

    // Same rider cannot hold a second active assignment (Chunk 3.5 invariant).
    const activeRiderAssignment = await this.findLean(
      this.assignments,
      { companyId, riderId, isActive: true },
      session,
    );
    if (activeRiderAssignment) {
      throw this.conflict('RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider already has an active assignment', {
        offerId: offerDoc.offerId,
        jobId,
        riderId,
        activeAssignmentId: activeRiderAssignment.assignmentId,
      });
    }

    const availabilityRaw = await this.findLean(
      this.availabilities,
      { companyId, riderId },
      session,
    );
    if (!availabilityRaw) {
      throw this.conflict('RIDER_NOT_AVAILABLE', 'Rider availability state is unavailable', {
        offerId: offerDoc.offerId,
        riderId,
      });
    }
    const availability = plain(availabilityRaw);
    const availabilityStatus = String(availability.status || 'OFFLINE').toUpperCase();
    if (
      availabilityStatus === 'BUSY' ||
      availability.activeJobId ||
      availability.activeAssignmentId
    ) {
      throw this.conflict('RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider is currently busy on another job', {
        offerId: offerDoc.offerId,
        riderId,
        activeJobId: availability.activeJobId ?? null,
      });
    }
    if (availabilityStatus !== 'ONLINE' && availabilityStatus !== 'IDLE') {
      throw this.conflict(
        'RIDER_NOT_AVAILABLE',
        `Rider must be ONLINE or IDLE to accept an offer (status ${availabilityStatus})`,
        { offerId: offerDoc.offerId, riderId, status: availabilityStatus },
      );
    }

    const assignmentId = `asg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const leaseToken = `lease_${randomBytes(24).toString('hex')}`;
    const leaseIssuedAt = now;
    const leaseExpiresAt = new Date(now.getTime() + leaseTtlSeconds * 1000);
    const assignmentDoc: Record<string, any> = {
      assignmentId,
      companyId,
      jobId,
      riderId,
      offerId: offerDoc.offerId,
      status: 'accepted',
      isActive: true,
      leaseToken,
      leaseIssuedAt,
      leaseExpiresAt,
      assignedAt: now,
      acceptedAt: now,
      assignedBy: 'rider_accept',
      ...(input.deviceId ? { deviceId: String(input.deviceId) } : {}),
      version: 0,
    };

    // 1) Insert active assignment. Unique partial indexes on {jobId}/{riderId}
    //    are the DB-level double-booking guard; losers fail here before any
    //    other document mutation (safe even on standalone Mongo).
    let createdAssignment: any;
    try {
      createdAssignment = plain(await this.createDoc(this.assignments, assignmentDoc, session));
    } catch (error) {
      throw this.mapAssignmentConflict(error, offerDoc);
    }
    undo?.push(async () => {
      await this.deleteOne(this.assignments, { companyId, assignmentId }, undefined);
    });

    // 2) Claim the offer with server-clock expiry condition.
    const previousOfferVersion = Number(offerDoc.version ?? 0);
    const claimedRaw = await this.offers.findOneAndUpdate(
      {
        companyId,
        offerId: offerDoc.offerId,
        riderId,
        status: 'sent',
        expiresAt: { $gt: now },
      },
      {
        $set: {
          status: 'accepted',
          acceptedAt: now,
          respondedAt: now,
          ...(input.deviceId ? { deviceId: String(input.deviceId) } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true, ...(session ? { session } : {}) },
    );
    if (!claimedRaw) {
      const refreshed = plain(
        await this.findLean(this.offers, { companyId, offerId: offerDoc.offerId }, session),
      );
      if (refreshed) await this.throwTerminalOfferConflict(refreshed, companyId, now);
      throw this.offerTaken(offerDoc);
    }
    const claimedOffer = plain(claimedRaw);
    undo?.push(async () => {
      await this.updateOne(
        this.offers,
        { companyId, offerId: offerDoc.offerId, status: 'accepted' },
        {
          $set: { status: 'sent', version: previousOfferVersion },
          $unset: {
            acceptedAt: 1,
            respondedAt: 1,
            ...(input.deviceId ? { deviceId: 1 } : {}),
          },
        },
        undefined,
      );
    });

    // 3) Conditional rider availability update (ONLINE/IDLE + no active job + version).
    const availabilityVersion = Number.isFinite(Number(availability.version))
      ? Number(availability.version)
      : 0;
    const hasVersionField = availability.version !== undefined && availability.version !== null;
    const versionCondition = hasVersionField
      ? { version: availabilityVersion }
      : { $or: [{ version: 0 }, { version: { $exists: false } }] };
    const availabilityFilter = {
      companyId,
      riderId,
      status: { $in: ['ONLINE', 'IDLE'] },
      $and: [
        {
          $or: [
            { activeJobId: { $exists: false } },
            { activeJobId: null },
            { activeJobId: '' },
          ],
        },
        versionCondition,
      ],
    };
    const availabilityUpdatedRaw = await this.availabilities.findOneAndUpdate(
      availabilityFilter,
      {
        $set: {
          status: 'BUSY',
          activeJobId: jobId,
          activeAssignmentId: assignmentId,
        },
        $inc: { version: 1 },
      },
      { new: true, ...(session ? { session } : {}) },
    );
    if (!availabilityUpdatedRaw) {
      const freshAvailability = plain(
        await this.findLean(this.availabilities, { companyId, riderId }, session),
      );
      if (
        freshAvailability &&
        (String(freshAvailability.status).toUpperCase() === 'BUSY' ||
          freshAvailability.activeJobId ||
          freshAvailability.activeAssignmentId)
      ) {
        throw this.conflict('RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider became busy before accept completed', {
          offerId: offerDoc.offerId,
          riderId,
        });
      }
      throw this.conflict('RIDER_NOT_AVAILABLE', 'Rider availability changed before accept completed', {
        offerId: offerDoc.offerId,
        riderId,
      });
    }
    undo?.push(async () => {
      const restoreSet: Record<string, any> = {
        status: availability.status ?? 'ONLINE',
        version: availabilityVersion,
      };
      const restoreUnset: Record<string, any> = {};
      if (availability.activeJobId !== undefined) restoreSet.activeJobId = availability.activeJobId;
      else restoreUnset.activeJobId = 1;
      if (availability.activeAssignmentId !== undefined) {
        restoreSet.activeAssignmentId = availability.activeAssignmentId;
      } else {
        restoreUnset.activeAssignmentId = 1;
      }
      await this.updateOne(
        this.availabilities,
        { companyId, riderId },
        {
          $set: restoreSet,
          ...(Object.keys(restoreUnset).length > 0 ? { $unset: restoreUnset } : {}),
        },
        undefined,
      );
    });

    // 4) Transition job to rider_assigned with assignment/lease snapshot.
    const riderSnapshot = await this.buildRiderSnapshot(companyId, riderId, session);
    const assignmentSnapshot = {
      assignmentId,
      riderId,
      offerId: offerDoc.offerId,
      status: 'accepted',
      leaseToken,
      leaseIssuedAt,
      leaseExpiresAt,
      assignedAt: now,
      acceptedAt: now,
      ...(input.deviceId ? { deviceId: String(input.deviceId) } : {}),
      ...(riderSnapshot ? { rider: riderSnapshot } : {}),
    };
    const updatedJobRaw = await this.jobs.transitionJob({
      jobId,
      companyId,
      from: 'searching_rider',
      to: 'rider_assigned',
      actor: { type: 'rider', id: riderId },
      reason: 'offer_accepted',
      note: 'Rider accepted dispatch offer',
      patch: { assignment: assignmentSnapshot },
      payload: {
        offerId: offerDoc.offerId,
        assignmentId,
        riderId,
        leaseExpiresAt: leaseExpiresAt.toISOString(),
        wave: offerDoc.wave ?? null,
      },
      now,
      session,
    });
    const updatedJob = plain(updatedJobRaw);

    // 5) Cancel sibling open offers for the job.
    const siblingResult: any = session
      ? await this.offers.updateMany(
          {
            companyId,
            jobId,
            status: 'sent',
            offerId: { $ne: offerDoc.offerId },
          },
          {
            $set: {
              status: 'cancelled',
              cancelledAt: now,
              cancelReason: 'OFFER_ALREADY_TAKEN',
            },
            $inc: { version: 1 },
          },
          { session },
        )
      : await this.offers.updateMany(
          {
            companyId,
            jobId,
            status: 'sent',
            offerId: { $ne: offerDoc.offerId },
          },
          {
            $set: {
              status: 'cancelled',
              cancelledAt: now,
              cancelReason: 'OFFER_ALREADY_TAKEN',
            },
            $inc: { version: 1 },
          },
        );
    const siblingsCancelled = Number(siblingResult?.modifiedCount ?? siblingResult?.matchedCount ?? 0);

    // 6) Outbox assignment accepted event (same transaction when supported).
    if (this.outbox) {
      const eventId = `evt_accept_${assignmentId}`;
      await this.outbox.enqueue(
        {
          id: eventId,
          type: 'delivery.assignment.accepted',
          companyId,
          payload: {
            eventId,
            assignmentId,
            jobId,
            offerId: offerDoc.offerId,
            riderId,
            wave: offerDoc.wave ?? null,
            acceptedAt: now.toISOString(),
            leaseExpiresAt: leaseExpiresAt.toISOString(),
          },
        },
        { session, strict: Boolean(session) },
      );
    }

    return {
      result: {
        accepted: true,
        replayed: false,
        offer: claimedOffer,
        assignment: createdAssignment,
        job: updatedJob,
        lease: {
          token: leaseToken,
          issuedAt: leaseIssuedAt.toISOString(),
          expiresAt: leaseExpiresAt.toISOString(),
          ttlSeconds: leaseTtlSeconds,
        },
      },
      siblingsCancelled,
    };
  }

  /**
   * Validate an assignment lease token for rider-driven mutations. Rejects
   * missing/mismatched tokens, revoked leases, expired leases (at `now` or
   * later) and inactive assignments with 409 conflict codes.
   */
  async assertAssignmentLease(input: AssertLeaseInput): Promise<any> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Lease input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const leaseToken = String(input.leaseToken ?? '').trim();
    if (!leaseToken) throw new BadRequestException('leaseToken is required');
    const assignmentId = input.assignmentId ? String(input.assignmentId).trim() : undefined;
    const jobId = input.jobId ? String(input.jobId).trim() : undefined;
    const riderId = input.riderId ? String(input.riderId).trim() : undefined;
    if (!assignmentId && !jobId) {
      throw new BadRequestException('assignmentId or jobId is required');
    }
    const now = normalizeNow(input.now);
    const baseFilter: Record<string, any> = {
      companyId,
      ...(assignmentId ? { assignmentId } : {}),
      ...(jobId ? { jobId } : {}),
      ...(riderId ? { riderId } : {}),
    };
    let assignmentRaw = await this.findLean(
      this.assignments,
      { ...baseFilter, leaseToken },
      undefined,
    );
    if (!assignmentRaw) {
      assignmentRaw = await this.findLean(
        this.assignments,
        { ...baseFilter, isActive: true },
        undefined,
      );
    }
    if (!assignmentRaw) {
      throw this.conflict('ASSIGNMENT_LEASE_INVALID', 'No delivery assignment matches the provided lease', {
        jobId: jobId ?? null,
        assignmentId: assignmentId ?? null,
      });
    }
    const assignment = plain(assignmentRaw);
    if (!assignment.leaseToken || String(assignment.leaseToken) !== leaseToken) {
      throw this.conflict('ASSIGNMENT_LEASE_INVALID', 'Invalid delivery assignment lease', {
        jobId: assignment.jobId ?? null,
        assignmentId: assignment.assignmentId ?? null,
      });
    }
    if (assignment.leaseRevokedAt) {
      throw this.conflict('ASSIGNMENT_LEASE_REVOKED', 'Delivery assignment lease has been revoked', {
        jobId: assignment.jobId ?? null,
        assignmentId: assignment.assignmentId ?? null,
        revokedAt: asDate(assignment.leaseRevokedAt)?.toISOString() ?? null,
      });
    }
    const expiresAt = asDate(assignment.leaseExpiresAt);
    if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
      throw this.conflict('ASSIGNMENT_LEASE_EXPIRED', 'Delivery assignment lease has expired', {
        jobId: assignment.jobId ?? null,
        assignmentId: assignment.assignmentId ?? null,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
      });
    }
    if (
      assignment.isActive === false ||
      !isActiveAssignmentStatus(String(assignment.status ?? ''))
    ) {
      throw this.conflict('ASSIGNMENT_NOT_ACTIVE', 'Delivery assignment is no longer active', {
        jobId: assignment.jobId ?? null,
        assignmentId: assignment.assignmentId ?? null,
        status: assignment.status ?? null,
      });
    }
    return assignment;
  }

  /**
   * Revoke the lease token on an active assignment (support reassign seam).
   * The old token is rejected immediately by `assertAssignmentLease` and job
   * transitions while the assignment remains active until explicitly ended.
   */
  async revokeAssignmentLease(input: RevokeLeaseInput): Promise<any> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Revoke input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const assignmentId = input.assignmentId ? String(input.assignmentId).trim() : undefined;
    const jobId = input.jobId ? String(input.jobId).trim() : undefined;
    const riderId = input.riderId ? String(input.riderId).trim() : undefined;
    if (!assignmentId && !jobId && !riderId) {
      throw new BadRequestException('assignmentId, jobId or riderId is required');
    }
    const now = normalizeNow(input.now);
    const filter: Record<string, any> = {
      companyId,
      isActive: true,
      ...(assignmentId ? { assignmentId } : {}),
      ...(jobId ? { jobId } : {}),
      ...(riderId ? { riderId } : {}),
    };
    const assignmentRaw = await this.findLean(this.assignments, filter, undefined);
    if (!assignmentRaw) {
      throw new NotFoundException({
        code: 'ASSIGNMENT_NOT_FOUND',
        message: 'Active delivery assignment not found',
        companyId,
        assignmentId: assignmentId ?? null,
        jobId: jobId ?? null,
      });
    }
    const assignment = plain(assignmentRaw);
    const reason = input.reason !== undefined ? String(input.reason).trim().slice(0, 300) : undefined;
    const updatedRaw = await this.assignments.findOneAndUpdate(
      { companyId, assignmentId: assignment.assignmentId, isActive: true },
      {
        $set: {
          leaseRevokedAt: now,
          ...(reason ? { reassignmentReason: reason } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updatedRaw) {
      throw this.conflict('ASSIGNMENT_NOT_ACTIVE', 'Delivery assignment is no longer active', {
        assignmentId: assignment.assignmentId,
      });
    }
    const updated = plain(updatedRaw);
    await this.updateOne(
      this.jobsModel,
      { companyId, jobId: assignment.jobId },
      { $set: { 'assignment.leaseRevokedAt': now, updatedAt: now } },
      undefined,
    );
    await this.writeAudit({
      companyId,
      actorId: input.actor?.id,
      action: 'delivery.assignment.lease_revoked',
      entity: 'delivery.assignment',
      entityId: String(assignment.assignmentId),
      before: { leaseRevokedAt: assignment.leaseRevokedAt ?? null },
      after: {
        leaseRevokedAt: now.toISOString(),
        jobId: assignment.jobId,
        riderId: assignment.riderId,
        reason: reason ?? null,
      },
    });
    return updated;
  }
}
