import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { withTransaction } from '../../common/utils/transaction.util';
import { OutboxService } from '../../common/outbox/outbox.service';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { shouldRecordJobCompletionUsage } from '../riders/rider-fair-use.rules';
import { DeliveryUsageService } from '../usage/delivery-usage.service';
import { MilestoneOutboxService } from '../rewards/milestone-outbox.service';
import {
  MILESTONE_OUTBOX_TYPES,
  deterministicOutboxEventId,
} from '../rewards/milestone-engine.rules';
import { RiderLedgerService } from '../finance/rider-ledger.service';
import { RewardsRealtimePublisherService } from '../rewards/rewards-realtime-publisher.service';
import { HandoverOtpService } from '../otp/handover-otp.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DELIVERY_VEHICLE_CLASSES, DELIVERY_JOB_STATUSES, type DeliveryJobStatus } from '../contracts/common.dto';
import {
  generateDeliveryJobOtp,
  hashDeliveryJobOtp,
  resolveDeliveryJobOtpTtlSeconds,
  validateDeliveryJobOtpCode,
} from './delivery-job-otp';
import { DeliveryJob, DeliveryJobDocument } from './schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopDocument } from './schemas/delivery-stop.schema';
import { DeliveryParcel, DeliveryParcelDocument } from './schemas/delivery-parcel.schema';
import { DeliveryEvent, DeliveryEventDocument } from './schemas/delivery-event.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import {
  DELIVERY_JOB_EVENTS,
  assertValidDeliveryTransition,
  isDeliveryJobStatus,
} from './delivery-job-state';

export interface DeliveryJobActor {
  type: string;
  id?: string;
  role?: string;
  [key: string]: any;
}

export type DeliveryActorInput = string | DeliveryJobActor | null | undefined;

export interface CreateDeliveryJobInput {
  jobId?: string;
  jobNumber?: string;
  companyId: string;
  customerId?: string;
  customerUserId?: string;
  sellerId?: string;
  quoteId?: string;
  status?: DeliveryJobStatus;
  pickup: Record<string, any>;
  drop: Record<string, any>;
  parcel: Record<string, any>;
  vehicleClass: string;
  schedule?: Record<string, any>;
  pricingSnapshot?: Record<string, any>;
  payment?: Record<string, any>;
  assignment?: Record<string, any>;
  riskFlags?: string[];
  stops?: Array<Record<string, any>>;
  pickupSlotAt?: string | Date;
  customerContact?: Record<string, any>;
  tracking?: Record<string, any>;
  edgeCase?: Record<string, any>;
  /** Join a caller-owned MongoDB transaction instead of opening a new one. */
  session?: ClientSession;
  actor?: DeliveryActorInput;
  correlationId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  /** Optional explicit handover OTPs (hashed before persistence; tests/admin flows only). */
  pickupOtp?: string;
  dropOtp?: string;
}

export interface TransitionDeliveryJobInput {
  jobId: string;
  companyId?: string;
  expectedVersion?: number;
  from?: DeliveryJobStatus;
  to: DeliveryJobStatus;
  actor: DeliveryActorInput;
  leaseToken?: string;
  reason?: string;
  note?: string;
  patch?: Partial<Record<'assignment' | 'arrival' | 'payment' | 'proofOfPickup' | 'proofOfDrop' | 'riskFlags' | 'schedule' | 'pricingSnapshot' | 'edgeCase' | 'dispatch' | 'cancellation', any>>;
  payload?: Record<string, any>;
  correlationId?: string;
  now?: Date;
  /** Join a caller-owned MongoDB transaction (Chunk 3.5 atomic accept). */
  session?: ClientSession;
  /** Chunk 3.7 admin reassign override: allows resetting pre-pickup statuses to rider_assigned and skips old lease checks. */
  adminReassign?: boolean;
}

const VEHICLE_CLASS_SET = new Set<string>(DELIVERY_VEHICLE_CLASSES);
const STATUS_SET = new Set<string>(DELIVERY_JOB_STATUSES);
const PATCH_FIELDS = new Set([
  'assignment',
  'arrival',
  'payment',
  'proofOfPickup',
  'proofOfDrop',
  'riskFlags',
  'schedule',
  'pricingSnapshot',
  'edgeCase',
  'dispatch',
  'cancellation',
]);

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function normalizeActor(actor: DeliveryActorInput, options: { required?: boolean; fallback?: DeliveryJobActor } = {}): DeliveryJobActor {
  if (actor === undefined || actor === null || actor === '') {
    if (options.fallback) return { ...options.fallback };
    if (options.required) throw new BadRequestException('actor is required');
    return { type: 'system' };
  }
  if (typeof actor === 'string') {
    const type = actor.trim();
    if (!type) throw new BadRequestException('actor.type is required');
    return { type };
  }
  if (typeof actor !== 'object' || Array.isArray(actor)) {
    if (options.required) throw new BadRequestException('actor must be a string or { type, id? }');
    return { type: 'system' };
  }
  const type = String((actor as any).type || (actor as any).role || '').trim();
  if (!type) {
    if (options.required) throw new BadRequestException('actor.type is required');
    return { type: 'system' };
  }
  const { type: _type, ...rest } = actor as any;
  return { ...rest, type };
}

/**
 * Delivery job + stop + parcel models, optimistic state machine, append-only
 * event log and transactional outbox writes (Chunk 2.5).
 *
 * Every state transition:
 *  - validates state/transition/version/lease/actor,
 *  - atomically updates the job with optimistic version (409 on conflict),
 *  - writes a monotonic DeliveryEvent and an idempotent outbox event with the
 *    same DB session inside one transaction (when replica set is available),
 *  - rejects invalid transitions with 409 Conflict.
 */
@Injectable()
export class DeliveryJobStateMachineService {
  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryStop.name) private readonly stops: Model<DeliveryStopDocument>,
    @InjectModel(DeliveryParcel.name) private readonly parcels: Model<DeliveryParcelDocument>,
    @InjectModel(DeliveryEvent.name) private readonly events: Model<DeliveryEventDocument>,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly usage?: DeliveryUsageService,
    @Optional() private readonly riderLedger?: RiderLedgerService,
    @Optional() private readonly handoverOtp?: HandoverOtpService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly milestoneOutbox?: MilestoneOutboxService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  /** Single seam for tests; production uses MongoDB transaction when supported. */
  private async runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
    const db = (this.jobs as any)?.db;
    if (!db) return fn(undefined);
    return withTransaction(db, fn);
  }

  private createDoc(model: any, doc: any, session?: ClientSession) {
    // Mongoose Model.create accepts (docOrDocs, options?); session joins the tx.
    return session ? model.create(doc, { session }) : model.create(doc);
  }

  private async readJobRow(filter: Record<string, any>, session?: ClientSession): Promise<any> {
    let query: any = this.jobs.findOne(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async writeOutbox(
    event: { id: string; type: string; companyId: string; payload: Record<string, any> },
    session?: ClientSession,
  ): Promise<void> {
    if (!this.outbox) return;
    await this.outbox.enqueue(event, { session, strict: true });
  }

  private jobId(now: Date): string {
    return `job_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private jobNumber(now: Date): string {
    const day = now.toISOString().slice(0, 10).replace(/-/g, '');
    return `DEL-${day}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  }

  private stopSnapshotFromInput(
    type: 'pickup' | 'drop',
    sequence: number,
    address: Record<string, any>,
    jobId: string,
    companyId: string,
    override?: Record<string, any>,
  ) {
    const addr = override?.address ?? address ?? {};
    const geoCandidate = override?.geo ?? addr.geo ?? addr.geoJson;
    let geo: Record<string, any> = {};
    if (geoCandidate && typeof geoCandidate === 'object') {
      if (Array.isArray((geoCandidate as any).coordinates) && (geoCandidate as any).type === 'Point') {
        geo = { lng: Number((geoCandidate as any).coordinates[0]), lat: Number((geoCandidate as any).coordinates[1]) };
      } else if (Number.isFinite(Number((geoCandidate as any).lat)) && Number.isFinite(Number((geoCandidate as any).lng))) {
        geo = { lat: Number((geoCandidate as any).lat), lng: Number((geoCandidate as any).lng) };
      }
    }
    const contact =
      override?.contact && typeof override.contact === 'object'
        ? override.contact
        : {
            ...(addr.contactName ? { name: addr.contactName } : {}),
            ...(addr.contactPhone ? { phone: addr.contactPhone } : {}),
          };
    return {
      stopId: String(override?.stopId || `stop_${jobId}_${type}`),
      jobId,
      companyId,
      sequence,
      type,
      address: addr,
      geo,
      contact,
      ...(override?.otpHash ? { otpHash: String(override.otpHash) } : {}),
      status: ['pending', 'arrived', 'completed', 'skipped', 'failed'].includes(String(override?.status))
        ? override.status
        : 'pending',
      ...(override?.arrivedAt ? { arrivedAt: override.arrivedAt } : {}),
      ...(override?.completedAt ? { completedAt: override.completedAt } : {}),
      proofRefs: Array.isArray(override?.proofRefs) ? override.proofRefs.map(String) : [],
      ...(override?.notes !== undefined ? { notes: String(override.notes) } : {}),
    };
  }

  private normalizeStopInputs(input: CreateDeliveryJobInput, jobId: string, companyId: string) {
    if (input.stops !== undefined) {
      if (!Array.isArray(input.stops) || input.stops.length !== 2) {
        throw new BadRequestException('Phase 1 (D1) supports exactly one pickup stop and one drop stop');
      }
      const pickups = input.stops.filter((stop) => String(stop?.type) === 'pickup');
      const drops = input.stops.filter((stop) => String(stop?.type) === 'drop');
      if (pickups.length !== 1 || drops.length !== 1) {
        throw new BadRequestException('Phase 1 (D1) requires exactly one pickup and one drop stop');
      }
      return {
        pickup: this.stopSnapshotFromInput('pickup', 1, input.pickup, jobId, companyId, pickups[0]),
        drop: this.stopSnapshotFromInput('drop', 2, input.drop, jobId, companyId, drops[0]),
      };
    }
    return {
      pickup: this.stopSnapshotFromInput('pickup', 1, input.pickup, jobId, companyId),
      drop: this.stopSnapshotFromInput('drop', 2, input.drop, jobId, companyId),
    };
  }

  private parcelSnapshot(input: CreateDeliveryJobInput, jobId: string, companyId: string) {
    const raw = input.parcel;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('parcel is required');
    const weightKg = Number(raw.weightKg);
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 2000) {
      throw new BadRequestException('parcel.weightKg must be between 0.01 and 2000');
    }
    const dimensions = raw.dimensions ?? raw.dimensionsCm ?? {};
    const volumeCbm =
      raw.volumeCbm !== undefined && Number.isFinite(Number(raw.volumeCbm))
        ? Number(raw.volumeCbm)
        : Number(dimensions.lengthCm) > 0 && Number(dimensions.widthCm) > 0 && Number(dimensions.heightCm) > 0
          ? Number(
              (
                (Number(dimensions.lengthCm) * Number(dimensions.widthCm) * Number(dimensions.heightCm)) /
                1_000_000
              ).toFixed(4),
            )
          : undefined;
    const declaredRaw = raw.declaredValue;
    const declaredValue =
      declaredRaw !== undefined && declaredRaw !== null && Number.isFinite(Number(declaredRaw))
        ? Math.max(0, Number(declaredRaw))
        : null;
    const photos = Array.isArray(raw.photos)
      ? raw.photos.map(String)
      : Array.isArray(raw.photoIds)
        ? raw.photoIds.map(String)
        : [];
    return {
      parcelId: String(raw.parcelId || `prc_${jobId}`),
      jobId,
      companyId,
      ...(raw.category !== undefined ? { category: String(raw.category) } : {}),
      ...(raw.description !== undefined ? { description: String(raw.description) } : {}),
      weightKg,
      dimensions,
      ...(volumeCbm !== undefined ? { volumeCbm } : {}),
      declaredValue,
      fragile: raw.fragile === true,
      coldChain: raw.coldChain === true,
      loadingHelp: raw.loadingHelp === true,
      prohibitedAttestation: raw.prohibitedAttestation === true,
      photos,
    };
  }

  /**
   * Create a Phase-1 job (one pickup stop + one drop stop + one parcel) with
   * initial timeline/event/outbox writes in one transaction. Default status is
   * `booked`; pass `quoted` when creating from an accepted quote flow.
   */
  async createJob(input: CreateDeliveryJobInput): Promise<any> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Create job input is required');
    }
    const companyId = String(input.companyId || '').trim();
    if (!companyId) throw new BadRequestException('companyId is required');
    if (!input.pickup || typeof input.pickup !== 'object') throw new BadRequestException('pickup is required');
    if (!input.drop || typeof input.drop !== 'object') throw new BadRequestException('drop is required');
    const vehicleClass = String(input.vehicleClass || '').trim().toUpperCase();
    if (!VEHICLE_CLASS_SET.has(vehicleClass)) {
      throw new BadRequestException(`vehicleClass must be one of ${DELIVERY_VEHICLE_CLASSES.join(', ')}`);
    }
    const status = (input.status ?? 'booked') as DeliveryJobStatus;
    if (!STATUS_SET.has(status)) throw new BadRequestException(`Unknown delivery job status '${String(input.status)}'`);
    const now = input.now instanceof Date ? input.now : new Date();
    const actor = normalizeActor(input.actor, { fallback: { type: 'system' } });
    const jobId = String(input.jobId || '').trim() || this.jobId(now);
    const jobNumber = String(input.jobNumber || '').trim() || this.jobNumber(now);
    const stops = this.normalizeStopInputs(input, jobId, companyId);
    const env = input.env ?? process.env;
    const pickupOtp = input.pickupOtp !== undefined
      ? validateDeliveryJobOtpCode(input.pickupOtp)
      : generateDeliveryJobOtp(env);
    const dropOtp = input.dropOtp !== undefined
      ? validateDeliveryJobOtpCode(input.dropOtp)
      : generateDeliveryJobOtp(env);
    const pickupOtpHash = hashDeliveryJobOtp({ companyId, jobId, stage: 'pickup', otp: pickupOtp }, env);
    const dropOtpHash = hashDeliveryJobOtp({ companyId, jobId, stage: 'drop', otp: dropOtp }, env);
    const otpExpiresAt = new Date(now.getTime() + resolveDeliveryJobOtpTtlSeconds(env) * 1000);
    const stopDocs = [
      { ...stops.pickup, otpHash: pickupOtpHash },
      { ...stops.drop, otpHash: dropOtpHash },
    ];
    const parcelDoc = this.parcelSnapshot(input, jobId, companyId);
    const eventId = `evt_${jobId}_1`;
    const correlationId = String(input.correlationId || eventId);
    const initialTimeline = { status, at: now, actor, note: 'created' };
    const jobDoc: Record<string, any> = {
      jobId,
      jobNumber,
      companyId,
      ...(input.customerId !== undefined ? { customerId: String(input.customerId) } : {}),
      ...(input.customerUserId !== undefined ? { customerUserId: String(input.customerUserId) } : {}),
      ...(input.sellerId !== undefined ? { sellerId: String(input.sellerId) } : {}),
      ...(input.quoteId !== undefined ? { quoteId: String(input.quoteId) } : {}),
      status,
      pickup: input.pickup,
      drop: input.drop,
      stops: stopDocs.map((stop) => ({ ...stop })),
      parcel: { ...parcelDoc },
      vehicleClass,
      schedule: input.schedule ?? {},
      pricingSnapshot: input.pricingSnapshot ?? {},
      payment: { mode: 'prepaid', status: 'pending', ...(input.payment ?? {}) },
      assignment: input.assignment ?? {},
      proofOfPickup: {},
      proofOfDrop: {},
      ...(input.customerContact !== undefined ? { customerContact: input.customerContact } : {}),
      ...(input.tracking !== undefined ? { tracking: input.tracking } : {}),
      ...(input.edgeCase !== undefined ? { edgeCase: input.edgeCase } : {}),
      pickupOtpHash,
      dropOtpHash,
      pickupOtpExpiresAt: otpExpiresAt,
      dropOtpExpiresAt: otpExpiresAt,
      pickupOtpAttempts: 0,
      dropOtpAttempts: 0,
      timeline: [initialTimeline],
      riskFlags: Array.isArray(input.riskFlags) ? input.riskFlags.map(String) : [],
      version: 0,
      eventSequence: 1,
      createdAt: now,
      updatedAt: now,
    };
    const eventPayload = {
      eventId,
      jobId,
      jobNumber,
      companyId,
      status,
      vehicleClass,
      sequence: 1,
      version: 0,
      ...(input.quoteId !== undefined ? { quoteId: String(input.quoteId) } : {}),
      ...(input.pickupSlotAt !== undefined ? { pickupSlotAt: (input as any).pickupSlotAt } : {}),
    };
    const eventDoc = {
      eventId,
      jobId,
      companyId,
      type: DELIVERY_JOB_EVENTS.created,
      actor,
      at: now,
      sequence: 1,
      correlationId,
      payload: eventPayload,
    };
    const writeJob = async (session?: ClientSession) => {
      const jobResult = await this.createDoc(this.jobs, jobDoc, session);
      const stopResult = await this.createDoc(this.stops, stopDocs as any, session);
      const parcelResult = await this.createDoc(this.parcels, parcelDoc, session);
      const eventResult = await this.createDoc(this.events, eventDoc, session);
      await this.writeOutbox(
        {
          id: eventId,
          type: DELIVERY_JOB_EVENTS.created,
          companyId,
          payload: { ...eventPayload, at: now.toISOString(), ts: now.getTime() },
        },
        session,
      );
      return { jobResult, stopResult, parcelResult, eventResult };
    };
    // Booking (Chunk 2.7) passes its own transaction session so quote consume,
    // payment ledger stub and job/event/outbox commit atomically together.
    const created = input.session
      ? await writeJob(input.session)
      : await this.runInTransaction(writeJob);
    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: actor.id,
          action: 'delivery.job.create',
          entity: 'delivery.job',
          entityId: jobId,
          after: { jobId, jobNumber, status, vehicleClass },
        });
      } catch {
        /* audit is additive and must not undo an already committed job */
      }
    }
    const createdJob = plain(created.jobResult) ?? { ...jobDoc };
    // Chunk 6.1: best-effort initial handover OTP delivery through the
    // per-channel OTP adapter; raw OTPs stay in memory and are never stored.
    if (this.handoverOtp) {
      try {
        await this.handoverOtp.deliverInitialOtps({
          companyId,
          jobId,
          job: createdJob,
          pickupOtp,
          dropOtp,
          now,
          env,
        });
      } catch {
        /* delivery failures are audited by the OTP service and never fail job creation */
      }
    }
    this.deliveryMetrics?.inc('delivery_jobs_created_total');
    return createdJob;
  }

  /**
   * Atomically transition a delivery job. Invalid transitions/version/lease
   * failures throw ConflictException (409). Writes DeliveryEvent + outbox with
   * the same transaction session.
   */
  async transitionJob(input: TransitionDeliveryJobInput): Promise<any> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Transition input is required');
    }
    const jobId = String(input.jobId || '').trim();
    if (!jobId) throw new BadRequestException('jobId is required');
    const to = String(input.to || '') as DeliveryJobStatus;
    if (!isDeliveryJobStatus(to)) throw new BadRequestException(`Unknown delivery job status '${String(input.to)}'`);
    const actor = normalizeActor(input.actor, { required: true });
    const now = input.now instanceof Date ? input.now : new Date();
    const patch: Record<string, any> = {};
    if (input.patch !== undefined) {
      if (!input.patch || typeof input.patch !== 'object' || Array.isArray(input.patch)) {
        throw new BadRequestException('patch must be an object');
      }
      for (const [key, value] of Object.entries(input.patch)) {
        if (!PATCH_FIELDS.has(key)) throw new BadRequestException(`Unsupported job patch field '${key}'`);
        if (value !== undefined) patch[key] = value;
      }
    }
    const companyId = input.companyId !== undefined ? String(input.companyId) : undefined;
    const baseFilter: Record<string, any> = { jobId, ...(companyId ? { companyId } : {}) };

    let outcome: { job: any; event: any; before: any; companyId: string };
    const executeTransition = async (session?: ClientSession) => {
      const current: any = await this.readJobRow(baseFilter, session);
      if (!current) throw new NotFoundException('Delivery job not found');
      const from = String(current.status) as DeliveryJobStatus;
      if (!isDeliveryJobStatus(from)) throw new ConflictException(`Delivery job has unknown status '${String(current.status)}'`);
      if (input.from !== undefined && input.from !== from) {
        throw new ConflictException(`Invalid delivery job transition from ${from} to ${to} (expected from ${String(input.from)})`);
      }
      if (input.adminReassign === true) {
        const allowedReassignFrom = ['searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup'];
        if (to !== 'rider_assigned' || !allowedReassignFrom.includes(from)) {
          throw new ConflictException({
            code: 'JOB_NOT_REASSIGNABLE',
            message: `Admin reassign is not allowed from job status '${from}'`,
            statusCode: 409,
            status: from,
          });
        }
      } else {
        try {
          assertValidDeliveryTransition(from, to);
        } catch (error) {
          this.deliveryMetrics?.inc('delivery_invariants_total', {
            invariant: 'invalid_transition',
          });
          throw error;
        }
      }
      const currentVersion = Number(current.version ?? 0);
      if (input.expectedVersion !== undefined && Number(input.expectedVersion) !== currentVersion) {
        throw new ConflictException(
          `Delivery job version conflict for ${jobId}: expected ${input.expectedVersion}, current ${currentVersion}`,
        );
      }
      // Layer 3 lease guard (Chunk 3.5): revoked/expired leases never mutate jobs.
      // Admin reassign explicitly revokes the old lease and replaces the assignment, so it is exempt.
      if (input.adminReassign !== true) {
        if (current.assignment?.leaseRevokedAt) {
          throw new ConflictException({
            code: 'ASSIGNMENT_LEASE_REVOKED',
            message: 'Delivery assignment lease has been revoked',
            statusCode: 409,
          });
        }
        if (current.assignment?.leaseExpiresAt) {
          const leaseExpiresAt =
            current.assignment.leaseExpiresAt instanceof Date
              ? current.assignment.leaseExpiresAt
              : new Date(String(current.assignment.leaseExpiresAt));
          if (!Number.isFinite(leaseExpiresAt.getTime()) || leaseExpiresAt.getTime() <= now.getTime()) {
            throw new ConflictException({
              code: 'ASSIGNMENT_LEASE_EXPIRED',
              message: 'Delivery assignment lease has expired',
              statusCode: 409,
            });
          }
        }
        const configuredLease = current.assignment?.leaseToken;
        if (configuredLease !== undefined && configuredLease !== null && configuredLease !== '') {
          if (!input.leaseToken || String(input.leaseToken) !== String(configuredLease)) {
            throw new ConflictException('Invalid delivery assignment lease');
          }
        }
      }
      const timelineEntry = {
        status: to,
        at: now,
        actor,
        ...(input.note !== undefined ? { note: String(input.note) } : {}),
        ...(input.reason !== undefined ? { reason: String(input.reason) } : {}),
      };
      const transitionPatch: Record<string, any> = { ...patch };
      if (to === 'delivered' && transitionPatch.deliveredAt === undefined) {
        transitionPatch.deliveredAt = now;
      }
      const update = {
        $set: { ...transitionPatch, status: to, updatedAt: now },
        $inc: { version: 1, eventSequence: 1 },
        $push: { timeline: timelineEntry },
      };
      const updated: any = await this.jobs.findOneAndUpdate(
        { ...baseFilter, status: from, version: currentVersion },
        update,
        { new: true, ...(session ? { session } : {}) },
      );
      if (!updated) {
        throw new ConflictException(`Delivery job version conflict for ${jobId}: concurrent update`);
      }
      const sequence = Number(updated.eventSequence ?? Number(current.eventSequence ?? 0) + 1);
      const version = Number(updated.version ?? currentVersion + 1);
      const eventId = `evt_${jobId}_${sequence}`;
      const correlationId = String(input.correlationId || eventId);
      const eventPayload: Record<string, any> = {
        eventId,
        jobId,
        jobNumber: updated.jobNumber ?? current.jobNumber,
        companyId: updated.companyId ?? current.companyId ?? companyId,
        prevState: from,
        nextState: to,
        status: to,
        sequence,
        seq: sequence,
        version,
        actor,
        ...(input.reason !== undefined ? { reason: String(input.reason) } : {}),
        ...(input.note !== undefined ? { note: String(input.note) } : {}),
        ...(input.payload && typeof input.payload === 'object' ? input.payload : {}),
      };
      const eventDoc = {
        eventId,
        jobId,
        companyId: updated.companyId ?? current.companyId ?? companyId ?? '',
        type: DELIVERY_JOB_EVENTS.stateChanged,
        actor,
        at: now,
        sequence,
        correlationId,
        payload: eventPayload,
      };
      const createdEvent = await this.createDoc(this.events, eventDoc, session);
      await this.writeOutbox(
        {
          id: eventId,
          type: DELIVERY_JOB_EVENTS.stateChanged,
          companyId: eventDoc.companyId,
          payload: { ...eventPayload, at: now.toISOString(), ts: now.getTime(), correlationId },
        },
        session,
      );
      // Chunk 5.7: count fair-use usage once when the job reaches `delivered`.
      // Completion never re-checks subscription status/window/quota; an active
      // job may finish after plan expiry, while new offers stay blocked.
      if (
        this.usage &&
        shouldRecordJobCompletionUsage(from, to) &&
        eventDoc.companyId
      ) {
        const assignedRiderId =
          updated.assignment?.riderId ?? current.assignment?.riderId ?? null;
        if (assignedRiderId) {
          await this.usage.recordJobCompletionUsage({
            companyId: eventDoc.companyId,
            jobId,
            riderId: String(assignedRiderId),
            completedAt: now,
            session,
          });
        }
      }
      // Chunk 5.9: credit net rider earning once on `delivered` (append-only
      // ledger; duplicate delivered transitions are rejected by the state
      // machine and the ledger idempotency index prevents double credit).
      if (
        this.riderLedger &&
        shouldRecordJobCompletionUsage(from, to) &&
        eventDoc.companyId
      ) {
        const assignedRiderId =
          updated.assignment?.riderId ?? current.assignment?.riderId ?? null;
        if (assignedRiderId) {
          await this.riderLedger.recordJobEarning({
            companyId: eventDoc.companyId,
            job: plain(updated) ?? updated,
            riderId: String(assignedRiderId),
            completedAt: now,
            ...(actor.id ? { actorId: String(actor.id) } : {}),
            session,
          });
        }
      }
      if (
        this.milestoneOutbox &&
        shouldRecordJobCompletionUsage(from, to) &&
        eventDoc.companyId
      ) {
        const assignedRiderId =
          updated.assignment?.riderId ?? current.assignment?.riderId ?? null;
        if (assignedRiderId) {
          const pricing =
            updated.pricingSnapshot && typeof updated.pricingSnapshot === 'object'
              ? updated.pricingSnapshot
              : {};
          const parcelValuePaise = Math.round(
            (Number(pricing.total ?? pricing.subtotal ?? 0) || 0) * 100,
          );
          try {
            await this.milestoneOutbox.appendEvent({
              eventId: deterministicOutboxEventId({
                type: MILESTONE_OUTBOX_TYPES.tripCompleted,
                companyId: eventDoc.companyId,
                subjectKey: `job:${jobId}`,
              }),
              companyId: eventDoc.companyId,
              type: MILESTONE_OUTBOX_TYPES.tripCompleted,
              payload: {
                jobId,
                ...(updated.jobNumber ? { jobNumber: String(updated.jobNumber) } : {}),
                riderId: String(assignedRiderId),
                ...(updated.customerId ? { customerId: String(updated.customerId) } : {}),
                service: 'delivery',
                completedAt: now.toISOString(),
                parcelValuePaise,
                totalChargePaise: parcelValuePaise,
              },
              now,
              session,
            });
          } catch (error) {
            // Inside a transaction, abort so the job/outbox stay atomic.
            // Standalone writes are reconciled later from canonical collections.
            if (session) throw error;
          }
        }
      }
      if (
        this.rewardsRealtime &&
        shouldRecordJobCompletionUsage(from, to) &&
        eventDoc.companyId
      ) {
        const assignedRiderId =
          updated.assignment?.riderId ?? current.assignment?.riderId ?? null;
        if (assignedRiderId) {
          try {
            await this.rewardsRealtime.publishCaptain(
              eventDoc.companyId,
              String(assignedRiderId),
              'milestone.progress',
              {
                source: 'delivery_job_completed',
                jobId,
                completedAt: now.toISOString(),
                asOf: now.toISOString(),
              },
              now,
            );
          } catch {
            /* realtime hints are best-effort */
          }
        }
      }
      return { job: updated, event: createdEvent, before: current, companyId: eventDoc.companyId };
    };
    try {
      outcome = input.session ? await executeTransition(input.session) : await this.runInTransaction(executeTransition);
    } catch (error: any) {
      if (error && (error.status === 409 || error.status === 404 || error.status === 400)) throw error;
      if (error?.code === 11000) {
        throw new ConflictException('Delivery job concurrency conflict (duplicate version/event)');
      }
      throw error;
    }

    if (this.audit && outcome.companyId) {
      try {
        await this.audit.write({
          companyId: outcome.companyId,
          actorId: actor.id,
          action: 'delivery.job.transition',
          entity: 'delivery.job',
          entityId: jobId,
          before: { status: outcome.before.status, version: outcome.before.version },
          after: { status: to, version: outcome.job?.version },
        });
      } catch {
        /* audit is additive */
      }
    }
    this.deliveryMetrics?.inc('delivery_jobs_transitions_total', { to });
    const updatedJob = plain(outcome.job) ?? outcome.job;
    const eventByStatus: Record<string, string> = {
      rider_assigned: 'delivery.rider_assigned',
      picked_up: 'delivery.picked_up',
      delivered: 'delivery.delivered',
      rto_in_progress: 'delivery.rto_initiated',
      failed: 'delivery.failed',
    };
    const deliveryEvent = eventByStatus[to];
    const customerId = String(updatedJob?.customerId ?? '').trim();
    if (deliveryEvent && customerId) {
      const parcelId = String(
        updatedJob?.parcelId ??
          updatedJob?.parcel?.parcelId ??
          updatedJob?.combined?.parcelId ??
          jobId,
      ).trim();
      const dedupeSuffix =
        to === 'rider_assigned'
          ? 'rider_assigned'
          : to === 'picked_up'
            ? 'picked_up'
            : to === 'delivered'
              ? 'delivered'
              : to === 'rto_in_progress'
                ? 'rto_initiated'
                : 'failed';
      await dispatchNotificationBestEffort(this.notifications, {
        companyId: String(outcome.companyId ?? updatedJob?.companyId ?? ''),
        audience: 'customer',
        principalId: customerId,
        event: deliveryEvent,
        data: { parcelId, jobId, status: to },
        dedupeKey: `delivery:${parcelId}:${dedupeSuffix}`,
        now,
        env: process.env,
      });
    }
    return plain(outcome.job);
  }

  /** Alias for transitionJob. */
  async transition(input: TransitionDeliveryJobInput): Promise<any> {
    return this.transitionJob(input);
  }

  async getJob(jobId: string, companyId?: string): Promise<any> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    const filter: Record<string, any> = { jobId: id, ...(companyId ? { companyId: String(companyId) } : {}) };
    const job: any = await this.jobs.findOne(filter).lean();
    if (!job) throw new NotFoundException('Delivery job not found');
    return job;
  }

  /**
   * Guest booking lookup by job reference (jobNumber or jobId) + contact
   * phone. Returns 404 when any component does not match (no enumeration).
   */
  async findByIdentity(reference: string, phone: string): Promise<any> {
    const ref = String(reference || '').trim();
    const normalizedPhone = String(phone || '').replace(/\D/g, '');
    if (!ref) throw new BadRequestException('reference is required');
    if (!normalizedPhone) throw new BadRequestException('phone is required');
    const row: any = await this.jobs
      .findOne({
        $or: [{ jobNumber: ref }, { jobId: ref }],
        'customerContact.phone': normalizedPhone,
      })
      .lean();
    if (!row) throw new NotFoundException('Booking not found for the provided reference and phone');
    return row;
  }

  /**
   * Update only the edge-case policy blob (timers, flags, waivers, overrides)
   * without changing job status. Policy flow transitions still go through
   * `transitionJob` so state/event/outbox invariants hold.
   */
  async updateEdgeCase(input: {
    jobId: string;
    companyId?: string;
    edgeCase: Record<string, any>;
    now?: Date;
  }): Promise<any> {
    const id = String(input?.jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    if (!input.edgeCase || typeof input.edgeCase !== 'object' || Array.isArray(input.edgeCase)) {
      throw new BadRequestException('edgeCase must be an object');
    }
    const filter: Record<string, any> = { jobId: id, ...(input.companyId ? { companyId: String(input.companyId) } : {}) };
    const now = input.now instanceof Date ? input.now : new Date();
    const updated: any = await this.jobs.findOneAndUpdate(
      filter,
      { $set: { edgeCase: input.edgeCase, updatedAt: now } },
      { new: true },
    );
    if (!updated) throw new NotFoundException('Delivery job not found');
    return plain(updated);
  }

  /**
   * Update only wave-dispatch metadata (Chunk 3.4) without changing job
   * status/version. State transitions still go through `transitionJob`.
   */
  async updateDispatch(input: {
    jobId: string;
    companyId?: string;
    dispatch: Record<string, any>;
    now?: Date;
  }): Promise<any> {
    const id = String(input?.jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    if (!input.dispatch || typeof input.dispatch !== 'object' || Array.isArray(input.dispatch)) {
      throw new BadRequestException('dispatch must be an object');
    }
    const filter: Record<string, any> = { jobId: id, ...(input.companyId ? { companyId: String(input.companyId) } : {}) };
    const now = input.now instanceof Date ? input.now : new Date();
    const updated: any = await this.jobs.findOneAndUpdate(
      filter,
      { $set: { dispatch: input.dispatch, updatedAt: now } },
      { new: true },
    );
    if (!updated) throw new NotFoundException('Delivery job not found');
    return plain(updated);
  }

  /** Update stored tracking metadata (hash-only token + expiry/revocation). */
  async updateTracking(jobId: string, companyId: string | undefined, tracking: Record<string, any>): Promise<void> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    const filter: Record<string, any> = { jobId: id, ...(companyId ? { companyId: String(companyId) } : {}) };
    await this.jobs.updateOne(filter, { $set: { tracking, updatedAt: new Date() } });
  }

  async listEvents(jobId: string, companyId?: string): Promise<any[]> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    const filter: Record<string, any> = { jobId: id, ...(companyId ? { companyId: String(companyId) } : {}) };
    const rows = await this.events.find(filter).sort({ sequence: 1 }).lean();
    return rows ?? [];
  }

  async getStops(jobId: string, companyId?: string): Promise<any[]> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    const filter: Record<string, any> = { jobId: id, ...(companyId ? { companyId: String(companyId) } : {}) };
    const rows = await this.stops.find(filter).sort({ sequence: 1 }).lean();
    return rows ?? [];
  }

  async getParcel(jobId: string, companyId?: string): Promise<any> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    const filter: Record<string, any> = { jobId: id, ...(companyId ? { companyId: String(companyId) } : {}) };
    const parcel: any = await this.parcels.findOne(filter).lean();
    if (!parcel) throw new NotFoundException('Delivery parcel not found');
    return parcel;
  }
}
