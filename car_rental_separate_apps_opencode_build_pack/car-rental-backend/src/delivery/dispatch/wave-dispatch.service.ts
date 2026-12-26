import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { haversineKm } from '../providers/geo.util';
import type { RiderEligibilityMetrics } from '../riders/rider-eligibility.service';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
} from '../riders/schemas/rider-availability.schema';
import { RiderMatchingScoreService } from './rider-matching.service';
import {
  extractLatLng,
  resolveJobPickupLocation,
  resolveMatchingPolicy,
  type LatLngPoint,
  type MatchingJobContext,
} from './rider-matching-score';
import {
  DeliveryAssignment,
  DeliveryAssignmentDocument,
} from './schemas/delivery-assignment.schema';
import {
  DeliveryOffer,
  DeliveryOfferDocument,
  OFFER_DECLINE_REASONS,
  type OfferDeclineReason,
} from './schemas/delivery-offer.schema';
import { DeliveryNotificationService } from '../notifications/delivery-notification.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import {
  buildOfferSnapshot,
  effectiveDispatchBatchSize,
  evaluateBackhaulEligibility,
  getWaveDefinition,
  resolveBackhaulCustomerConfirmation,
  resolveWaveAtElapsed,
  resolveWaveDispatchPolicy,
  type WaveDefinition,
  type WaveDispatchPolicy,
  type WaveDispatchPolicyOverrides,
} from './wave-dispatch-policy';

export interface DispatchActor {
  type?: string;
  id?: string;
  role?: string;
  [key: string]: any;
}

export interface WaveDispatchOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  policy?: WaveDispatchPolicyOverrides;
  actor?: DispatchActor;
}

export interface StartDispatchInput extends WaveDispatchOptions {
  companyId: string;
  jobId: string;
}

export interface AdvanceDispatchInput extends WaveDispatchOptions {
  companyId: string;
  jobId: string;
}

export interface DeclineOfferInput extends WaveDispatchOptions {
  offerId: string;
  riderId: string;
  companyId?: string;
  reason: OfferDeclineReason;
  note?: string;
  autoRedispatch?: boolean;
}

export interface CancelOfferInput extends WaveDispatchOptions {
  offerId: string;
  companyId?: string;
  reason?: string;
  autoRedispatch?: boolean;
}

export interface CancelOpenOffersInput {
  companyId: string;
  jobId: string;
  reason: string;
  now?: Date;
  actor?: DispatchActor;
}

export interface ExpireOffersInput {
  now?: Date;
  companyId?: string;
}

export interface RedispatchJobInput extends WaveDispatchOptions {
  companyId: string;
  jobId: string;
  reason: string;
  excludeRiderIds?: string[];
  cancelOpenOffers?: boolean;
  resetWave?: boolean;
}

export interface CandidatePreviewInput extends WaveDispatchOptions {
  companyId: string;
  jobId: string;
  wave?: number;
  limit?: number;
}

export interface CandidatePreviewResult {
  jobId: string;
  companyId: string;
  wave: number;
  radiusKm: number;
  maxEtaMin: number;
  generatedAt: number;
  eligible: Array<Record<string, any>>;
  waveFiltered: Array<Record<string, any>>;
  excluded: Array<Record<string, any>>;
  priorOffers: Array<Record<string, any>>;
  manuallyExcluded: string[];
  routing: Record<string, any> | null;
}

export interface AlreadyOfferedInfo {
  riderId: string;
  offerId: string;
  status: string;
  reasonCode: string;
}

export interface WaveDispatchResult {
  jobId: string;
  companyId: string;
  status: string;
  now: string;
  wave: number | null;
  elapsedSec: number;
  exhausted: boolean;
  skipped: boolean;
  skipReason?: string;
  dispatchedOffers: any[];
  activeOffers: any[];
  expiredOffers: any[];
  cancelledOffers: any[];
  alreadyOffered: AlreadyOfferedInfo[];
  adminExcluded: Array<{ riderId: string; reasonCode: string }>;
  waveFiltered: Array<{ riderId: string; reasonCodes: string[] }>;
  excluded: Array<{ riderId: string; reasonCodes: string[] }>;
  backhaulExcluded: Array<{ riderId: string; reasonCodes: string[] }>;
  policy: WaveDispatchPolicy;
  routing?: Record<string, any> | null;
}

interface DispatchState {
  startedAt: Date;
  lastTickAt: Date;
  wave: number | null;
  waveStartedAt: Date;
  offersIssued: number;
  redispatchCount: number;
  backhaulOffersIssued: number;
  excludedRiderIds: string[];
  exhaustedAt?: Date;
  lastReason?: string;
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

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function normalizeNow(now: unknown): Date {
  if (now === undefined || now === null) return new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new BadRequestException('now must be a valid Date');
  }
  return now;
}

function normalizeActor(actor?: DispatchActor): { type: string; [key: string]: any } {
  if (!actor || typeof actor !== 'object') return { type: 'dispatch', role: 'system' };
  const type = String(actor.type || actor.role || 'dispatch').trim() || 'dispatch';
  return { ...actor, type };
}

function parseDispatchState(raw: any): DispatchState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const startedAt = asDate(raw.startedAt);
  if (!startedAt) return null;
  const waveRaw = Number(raw.wave);
  return {
    startedAt,
    lastTickAt: asDate(raw.lastTickAt) ?? startedAt,
    wave: Number.isFinite(waveRaw) && waveRaw >= 1 ? Math.trunc(waveRaw) : 1,
    waveStartedAt: asDate(raw.waveStartedAt) ?? startedAt,
    offersIssued: Math.max(0, Math.trunc(Number(raw.offersIssued) || 0)),
    redispatchCount: Math.max(0, Math.trunc(Number(raw.redispatchCount) || 0)),
    backhaulOffersIssued: Math.max(0, Math.trunc(Number(raw.backhaulOffersIssued) || 0)),
    excludedRiderIds: Array.isArray(raw.excludedRiderIds)
      ? [
          ...new Set<string>(
            raw.excludedRiderIds
              .map((id: any) => String(id || '').trim())
              .filter((id: string) => Boolean(id)),
          ),
        ]
      : [],
    ...(asDate(raw.exhaustedAt) ? { exhaustedAt: asDate(raw.exhaustedAt)! } : {}),
    ...(raw.lastReason ? { lastReason: String(raw.lastReason) } : {}),
  };
}

function serializeDispatchState(state: DispatchState): Record<string, any> {
  return {
    startedAt: state.startedAt,
    lastTickAt: state.lastTickAt,
    wave: state.wave,
    waveStartedAt: state.waveStartedAt,
    offersIssued: state.offersIssued,
    redispatchCount: state.redispatchCount,
    backhaulOffersIssued: state.backhaulOffersIssued,
    excludedRiderIds: [...(state.excludedRiderIds ?? [])],
    ...(state.exhaustedAt ? { exhaustedAt: state.exhaustedAt } : {}),
    ...(state.lastReason ? { lastReason: state.lastReason } : {}),
  };
}

function storedLocation(container: any): LatLngPoint | null {
  if (!container || typeof container !== 'object') return null;
  return extractLatLng(container.geo) ?? extractLatLng(container.geoJson) ?? extractLatLng(container);
}

function resolveJobLocation(job: any, kind: 'pickup' | 'drop'): LatLngPoint | null {
  if (!job || typeof job !== 'object') return null;
  const direct =
    kind === 'pickup'
      ? resolveJobPickupLocation(job) ?? storedLocation(job.pickup)
      : storedLocation(job.drop) ?? extractLatLng(job.dropLocation);
  if (direct) return direct;
  const stop = Array.isArray(job.stops)
    ? job.stops.find((entry: any) => String(entry?.type) === kind)
    : null;
  if (stop) return storedLocation(stop.geo) ?? storedLocation(stop.address);
  return null;
}

function resolvePickupZoneId(job: any): string | undefined {
  const pricing = job?.pricingSnapshot ?? {};
  const value =
    job?.pickupZoneId ?? job?.pickup?.zoneId ?? pricing.pickupZoneId ?? pricing.pricingRuleSnapshot?.zoneId;
  return value ? String(value) : undefined;
}

function resolveDropZoneId(job: any): string | undefined {
  const pricing = job?.pricingSnapshot ?? {};
  const value = job?.dropZoneId ?? job?.drop?.zoneId ?? pricing.dropZoneId;
  return value ? String(value) : undefined;
}

function sameDayCycleOffer(offer: any, startedAt: Date): boolean {
  const sentAt = asDate(offer?.sentAt);
  return Boolean(sentAt && sentAt.getTime() >= startedAt.getTime());
}

function alreadyOfferedReason(status: string): string {
  if (status === 'declined') return 'DECLINED_SAME_JOB_COOLDOWN';
  if (status === 'expired') return 'EXPIRED_SAME_JOB_COOLDOWN';
  if (status === 'accepted') return 'ALREADY_ACCEPTED';
  return 'ALREADY_OFFERED_SAME_JOB';
}

/**
 * Wave-based dispatch + offer lifecycle service (Chunk 3.4, Plan Section 7.3).
 *
 * - `startDispatch` / `advanceDispatch` move a booked job into
 *   `searching_rider`, issue upfront offers per wave (sequential top-1 by
 *   default or micro-batch 2-3), enforce wave radius/ETA windows and caps,
 *   expire offers by server clock and transition exhausted jobs to
 *   `no_rider_found`.
 * - Offers are never duplicated for the same job/rider (prior declines or
 *   expiries keep that rider in same-job cooldown; no re-offer).
 * - `declineOffer` / `cancelOffer` mutate open offers and can immediately
 *   auto re-dispatch the next candidate. `cancelOpenOffersForJob` is the seam
 *   for Chunk 3.5 atomic accept to cancel sibling offers.
 * - Backhaul/chained candidates are included only when explicit batching is
 *   enabled and pass customer-confirmation, lease, active-job and proximity
 *   rules; vehicle capacity remains enforced by the hard eligibility gate.
 */
@Injectable()
export class WaveDispatchService {
  private readonly logger = new Logger(WaveDispatchService.name);
  private readonly firstOfferTracked = new Set<string>();

  constructor(
    private readonly matching: RiderMatchingScoreService,
    private readonly jobs: DeliveryJobStateMachineService,
    @InjectModel(DeliveryOffer.name) private readonly offers: Model<DeliveryOfferDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly fraud?: FraudAbuseService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly notifications?: DeliveryNotificationService,
    @Optional() private readonly eventNotifications?: NotificationDispatchService,
  ) {}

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
      /* audit is additive and must not undo committed dispatch state */
    }
  }

  private async loadJob(companyId: string, jobId: string): Promise<any> {
    return plain(await this.jobs.getJob(jobId, companyId));
  }

  private async listJobOffers(companyId: string, jobId: string): Promise<any[]> {
    const rows = await this.offers.find({ companyId, jobId }).lean();
    return (Array.isArray(rows) ? rows : [])
      .map((row) => plain(row))
      .sort((a, b) => {
        const ta = asDate(a.sentAt)?.getTime() ?? 0;
        const tb = asDate(b.sentAt)?.getTime() ?? 0;
        if (ta !== tb) return ta - tb;
        return String(a.offerId).localeCompare(String(b.offerId));
      });
  }

  private async expireSingleOffer(offer: any, now: Date): Promise<any | null> {
    const updated = await this.offers.findOneAndUpdate(
      {
        offerId: offer.offerId,
        companyId: offer.companyId,
        status: 'sent',
        expiresAt: { $lte: now },
      },
      {
        $set: { status: 'expired', expiredAt: now },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) return null;
    const result = plain(updated);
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
    this.deliveryMetrics?.inc('delivery_dispatch_offers_total', { event: 'expired' });
    return result;
  }

  private async expireJobOffers(job: any, now: Date): Promise<any[]> {
    const all = await this.listJobOffers(job.companyId, job.jobId);
    const expired: any[] = [];
    for (const offer of all) {
      if (String(offer.status) !== 'sent') continue;
      const expiresAt = asDate(offer.expiresAt);
      if (!expiresAt || expiresAt.getTime() > now.getTime()) continue;
      const updated = await this.expireSingleOffer(offer, now);
      if (updated) expired.push(updated);
    }
    return expired;
  }

  private async cancelSingleOffer(offer: any, reason: string, now: Date, actor?: DispatchActor): Promise<any | null> {
    const updated = await this.offers.findOneAndUpdate(
      { offerId: offer.offerId, companyId: offer.companyId, status: 'sent' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: String(reason || 'cancelled').slice(0, 300),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) return null;
    const result = plain(updated);
    await this.writeAudit({
      companyId: offer.companyId,
      actorId: actor?.id,
      action: 'delivery.offer.cancelled',
      entity: 'delivery.offer',
      entityId: String(offer.offerId),
      before: { status: 'sent' },
      after: {
        status: 'cancelled',
        jobId: offer.jobId,
        riderId: offer.riderId,
        wave: offer.wave,
        reason: String(reason || 'cancelled'),
      },
    });
    this.deliveryMetrics?.inc('delivery_dispatch_offers_total', { event: 'cancelled' });
    return result;
  }

  private async cancelOpenOffersInternal(
    job: any,
    reason: string,
    now: Date,
    actor?: DispatchActor,
  ): Promise<{ cancelled: any[]; expired: any[] }> {
    const all = await this.listJobOffers(job.companyId, job.jobId);
    const cancelled: any[] = [];
    const expired: any[] = [];
    for (const offer of all) {
      if (String(offer.status) !== 'sent') continue;
      const expiresAt = asDate(offer.expiresAt);
      if (expiresAt && expiresAt.getTime() <= now.getTime()) {
        const updated = await this.expireSingleOffer(offer, now);
        if (updated) expired.push(updated);
      } else {
        const updated = await this.cancelSingleOffer(offer, reason, now, actor);
        if (updated) cancelled.push(updated);
      }
    }
    return { cancelled, expired };
  }

  private buildMatchingJob(job: any, wave: WaveDefinition, now: Date): MatchingJobContext {
    const pickupSlotAt = job?.schedule?.pickupSlotAt ?? job?.pickupSlotAt ?? null;
    const pickupLocation = resolveJobLocation(job, 'pickup');
    if (!pickupLocation) {
      throw new BadRequestException('Job pickup coordinates are required for dispatch');
    }
    const routeServiceable =
      job?.routeServiceable !== undefined
        ? job.routeServiceable
        : job?.edgeCase?.routeServiceable !== undefined
          ? job.edgeCase.routeServiceable
          : undefined;
    const serviceZoneActive =
      job?.serviceZoneActive !== undefined
        ? job.serviceZoneActive
        : job?.edgeCase?.serviceZoneActive !== undefined
          ? job.edgeCase.serviceZoneActive
          : undefined;
    return {
      jobId: String(job.jobId),
      companyId: String(job.companyId),
      vehicleClass: String(job.vehicleClass),
      ...(resolvePickupZoneId(job) ? { pickupZoneId: resolvePickupZoneId(job) } : {}),
      ...(resolveDropZoneId(job) ? { dropZoneId: resolveDropZoneId(job) } : {}),
      startAt: pickupSlotAt ?? now,
      pickupSlotAt,
      parcel: {
        weightKg: job?.parcel?.weightKg ?? null,
        volumeCbm: job?.parcel?.volumeCbm ?? null,
        category: job?.parcel?.category,
      },
      wave: wave.wave,
      pickupLocation,
      ...(routeServiceable !== undefined ? { routeServiceable } : {}),
      ...(serviceZoneActive !== undefined ? { serviceZoneActive } : {}),
    };
  }

  private baseResult(
    job: any,
    policy: WaveDispatchPolicy,
    now: Date,
  ): WaveDispatchResult {
    return {
      jobId: String(job.jobId),
      companyId: String(job.companyId),
      status: String(job.status),
      now: now.toISOString(),
      wave: null,
      elapsedSec: 0,
      exhausted: false,
      skipped: false,
      dispatchedOffers: [],
      activeOffers: [],
      expiredOffers: [],
      cancelledOffers: [],
      alreadyOffered: [],
      adminExcluded: [],
      waveFiltered: [],
      excluded: [],
      backhaulExcluded: [],
      policy,
      routing: null,
    };
  }

  private async prepareBackhaulCandidates(
    job: any,
    candidateIds: string[],
    policy: WaveDispatchPolicy,
    now: Date,
    env: NodeJS.ProcessEnv | undefined,
  ): Promise<{
    eligibleIds: string[];
    excluded: Array<{ riderId: string; reasonCodes: string[] }>;
    metricsById: Record<string, RiderEligibilityMetrics>;
    backhaulRiderIds: string[];
  }> {
    if (!policy.allowBackhaul || candidateIds.length === 0 || !this.availabilities) {
      return { eligibleIds: candidateIds, excluded: [], metricsById: {}, backhaulRiderIds: [] };
    }
    const companyId = String(job.companyId);
    const [availabilityRowsRaw, assignmentRowsRaw] = await Promise.all([
      this.availabilities.find({ companyId, riderId: { $in: candidateIds } }).lean(),
      this.assignments
        ? this.assignments.find({ companyId, riderId: { $in: candidateIds }, isActive: true }).lean()
        : Promise.resolve([]),
    ]);
    const availabilityByRider = new Map<string, any>();
    for (const row of (Array.isArray(availabilityRowsRaw) ? availabilityRowsRaw : []).map(plain)) {
      if (row?.riderId) availabilityByRider.set(String(row.riderId), row);
    }
    const assignmentByRider = new Map<string, any>();
    for (const row of (Array.isArray(assignmentRowsRaw) ? assignmentRowsRaw : []).map(plain)) {
      if (row?.riderId && row?.isActive !== false) assignmentByRider.set(String(row.riderId), row);
    }

    const speedKph = resolveMatchingPolicy({ env }).haversineSpeedKph;
    const eligibleIds: string[] = [];
    const excluded: Array<{ riderId: string; reasonCodes: string[] }> = [];
    const metricsById: Record<string, RiderEligibilityMetrics> = {};
    const backhaulRiderIds: string[] = [];
    const customerConfirmed = resolveBackhaulCustomerConfirmation(job);

    for (const riderId of candidateIds) {
      const availability = availabilityByRider.get(riderId) ?? null;
      const status = String(availability?.status ?? '').toUpperCase();
      const assignment = assignmentByRider.get(riderId) ?? null;
      const isBusy = status === 'BUSY';
      if (!isBusy && !assignment) {
        eligibleIds.push(riderId);
        continue;
      }

      let distanceToDropKm: number | null = null;
      let etaToDropMin: number | null = null;
      if (assignment && availability) {
        try {
          const activeJob = await this.jobs.getJob(String(assignment.jobId), companyId);
          const riderLoc =
            extractLatLng(availability.geo) ?? extractLatLng(availability) ?? null;
          const dropLoc = resolveJobLocation(plain(activeJob), 'drop');
          if (riderLoc && dropLoc) {
            distanceToDropKm = Math.round(haversineKm(riderLoc, dropLoc) * 1000) / 1000;
            etaToDropMin = Math.round((distanceToDropKm / speedKph) * 60 * 100) / 100;
          }
        } catch {
          distanceToDropKm = null;
          etaToDropMin = null;
        }
      }

      const backhaul = evaluateBackhaulEligibility(
        {
          activeAssignment: assignment,
          distanceToDropKm,
          etaToDropMin,
          customerConfirmed,
          now,
        },
        {
          enabled: true,
          maxDistanceKm: policy.backhaulMaxDistanceKm,
          maxEtaMin: policy.backhaulMaxEtaMin,
          requireCustomerConfirmation: policy.backhaulRequireCustomerConfirmation,
          // Vehicle capacity is checked by the hard eligibility gate below.
          checkCapacity: false,
          now,
        },
      );
      if (!backhaul.eligible) {
        excluded.push({ riderId, reasonCodes: backhaul.reasonCodes });
        continue;
      }
      eligibleIds.push(riderId);
      backhaulRiderIds.push(riderId);
      metricsById[riderId] = {
        chainDistanceToDropKm: distanceToDropKm,
        chainEtaToDropMin: etaToDropMin,
      };
    }
    return { eligibleIds, excluded, metricsById, backhaulRiderIds };
  }

  private async advanceWithJob(
    job: any,
    state: DispatchState,
    policy: WaveDispatchPolicy,
    now: Date,
    options: WaveDispatchOptions,
  ): Promise<WaveDispatchResult> {
    const companyId = String(job.companyId);
    const jobId = String(job.jobId);
    const actor = normalizeActor(options.actor);
    const result = this.baseResult(job, policy, now);

    // 1. Server-clock TTL expiry before any decision.
    const expiredOffers = await this.expireJobOffers(job, now);
    result.expiredOffers = expiredOffers;
    let allOffers = await this.listJobOffers(companyId, jobId);
    const activeOffers = allOffers
      .filter((offer) => String(offer.status) === 'sent')
      .sort((a, b) => {
        const ta = asDate(a.sentAt)?.getTime() ?? 0;
        const tb = asDate(b.sentAt)?.getTime() ?? 0;
        if (ta !== tb) return ta - tb;
        return String(a.riderId).localeCompare(String(b.riderId));
      });
    result.activeOffers = activeOffers;

    // 2. Active wave window from dispatch start.
    const elapsedSec = Math.max(0, (now.getTime() - state.startedAt.getTime()) / 1000);
    const waveInfo = resolveWaveAtElapsed(elapsedSec, policy);
    const waveDef = waveInfo.wave;
    result.elapsedSec = waveInfo.elapsedSec;

    if (waveDef) {
      result.wave = waveDef.wave;
      if (state.wave !== null && state.wave !== waveDef.wave) {
        const fromWave = state.wave;
        state.wave = waveDef.wave;
        state.waveStartedAt = new Date(state.startedAt.getTime() + waveDef.startSec * 1000);
        await this.writeAudit({
          companyId,
          actorId: actor.id,
          action: 'delivery.dispatch.wave_escalated',
          entity: 'delivery.job',
          entityId: jobId,
          before: { wave: fromWave },
          after: {
            wave: waveDef.wave,
            radiusKm: waveDef.radiusKm,
            maxEtaMin: waveDef.maxEtaMin,
            elapsedSec: waveInfo.elapsedSec,
          },
        });
      } else if (state.wave !== waveDef.wave) {
        state.wave = waveDef.wave;
        state.waveStartedAt = new Date(state.startedAt.getTime() + waveDef.startSec * 1000);
      }
    }

    if (!waveDef) {
      // Beyond wave 3: wait for any still-open offer TTL to finish, then end.
      if (activeOffers.length > 0) {
        state.lastTickAt = now;
        await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });
        return result;
      }
      if (String(job.status) === 'searching_rider') {
        try {
          const updated = await this.jobs.transitionJob({
            jobId,
            companyId,
            from: 'searching_rider',
            to: 'no_rider_found',
            actor,
            reason: 'WAVE_EXHAUSTED',
            note: 'All dispatch waves exhausted without an accepted offer',
            now,
          });
          if (updated) job = { ...job, ...(plain(updated) ?? {}) };
          else job = { ...job, status: 'no_rider_found' };
        } catch (error) {
          // A concurrent transition (accept/cancel) wins; report current state.
          if (error instanceof ConflictException || error instanceof NotFoundException) {
            const fresh = await this.loadJob(companyId, jobId).catch(() => null);
            if (fresh) job = fresh;
            result.status = String(job.status);
            result.skipped = true;
            result.skipReason = 'JOB_STATUS_CHANGED';
            state.lastTickAt = now;
            await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });
            return result;
          }
          throw error;
        }
      }
      state.lastTickAt = now;
      state.exhaustedAt = now;
      state.lastReason = 'WAVE_EXHAUSTED';
      if (state.wave === null) state.wave = 3;
      await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });
      await this.writeAudit({
        companyId,
        actorId: actor.id,
        action: 'delivery.dispatch.exhausted',
        entity: 'delivery.job',
        entityId: jobId,
        before: { status: 'searching_rider' },
        after: { status: 'no_rider_found', reason: 'WAVE_EXHAUSTED', elapsedSec: waveInfo.elapsedSec },
      });
      result.status = String(job.status);
      result.exhausted = true;
      result.wave = null;
      result.dispatchedOffers = [];
      result.activeOffers = [];
      return result;
    }

    // 3. Offer slots: sequential top-1 / micro-batch 2-3, per-wave cap.
    const targetBatch = effectiveDispatchBatchSize(policy);
    const waveOffers = allOffers.filter(
      (offer) => Number(offer.wave) === waveDef.wave && sameDayCycleOffer(offer, state.startedAt),
    );
    const waveCapacity = Math.max(0, waveDef.maxOffers - waveOffers.length);
    const batchCapacity = Math.max(0, targetBatch - activeOffers.length);
    const slots = Math.min(waveCapacity, batchCapacity);
    if (slots <= 0) {
      state.lastTickAt = now;
      await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });
      return result;
    }

    // 4. Candidate bucket + same-job cooldown exclusion (never re-offer).
    const matchingJob = this.buildMatchingJob(job, waveDef, now);
    const bucket = await this.matching.findCandidateRiderIdsForBucket(matchingJob, {
      radiusKm: waveDef.radiusKm,
      limit: policy.maxCandidates,
      now,
      env: options.env,
      allowBatching: policy.allowBackhaul,
    });
    const priorByRider = new Map<string, any>();
    for (const offer of allOffers) {
      const riderId = String(offer.riderId || '');
      if (!riderId) continue;
      if (!priorByRider.has(riderId)) priorByRider.set(riderId, offer);
    }
    const alreadyOffered = result.alreadyOffered;
    const manuallyExcluded = new Set((state.excludedRiderIds ?? []).map(String));
    const candidateIds: string[] = [];
    for (const riderId of bucket.riderIds ?? []) {
      const id = String(riderId || '').trim();
      if (!id) continue;
      if (manuallyExcluded.has(id)) {
        result.adminExcluded.push({ riderId: id, reasonCode: 'ADMIN_EXCLUDED' });
        continue;
      }
      const prior = priorByRider.get(id);
      if (prior) {
        alreadyOffered.push({
          riderId: id,
          offerId: String(prior.offerId),
          status: String(prior.status),
          reasonCode: alreadyOfferedReason(String(prior.status)),
        });
        continue;
      }
      candidateIds.push(id);
    }

    // 5. Optional backhaul/chained candidates (explicit batching only).
    const backhaul = await this.prepareBackhaulCandidates(
      job,
      candidateIds,
      policy,
      now,
      options.env,
    );
    result.backhaulExcluded = backhaul.excluded;
    const eligibleCandidateIds = backhaul.eligibleIds;
    if (eligibleCandidateIds.length === 0) {
      state.lastTickAt = now;
      await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });
      return result;
    }

    // 6. Hard gate + scoring/ranking (Chunk 3.2/3.3), deterministic order.
    const ranking = await this.matching.rankRidersForJob(
      eligibleCandidateIds,
      { ...matchingJob, wave: waveDef.wave },
      {
        now,
        env: options.env,
        allowBatching: policy.allowBackhaul,
        chainMaxDistanceKm: policy.backhaulMaxDistanceKm,
        chainMaxEtaMin: policy.backhaulMaxEtaMin,
      },
      backhaul.metricsById,
    );
    result.excluded = Array.isArray(ranking.excluded) ? ranking.excluded : [];
    result.routing = ranking.routing ?? null;

    const passing: any[] = [];
    for (const row of ranking.ranked ?? []) {
      const distanceKm = Number(row?.eta?.distanceKm);
      const etaMin = Number(row?.eta?.toPickupMin);
      const reasons: string[] = [];
      if (!Number.isFinite(distanceKm) || distanceKm > waveDef.radiusKm) {
        reasons.push('WAVE_DISTANCE_EXCEEDED');
      }
      if (!Number.isFinite(etaMin) || etaMin > waveDef.maxEtaMin) {
        reasons.push('WAVE_ETA_EXCEEDED');
      }
      if (reasons.length > 0) {
        result.waveFiltered.push({ riderId: String(row.riderId), reasonCodes: reasons });
      } else {
        passing.push(row);
      }
    }

    const selected = passing.slice(0, slots);
    const expiresAt = new Date(now.getTime() + policy.offerTtlSeconds * 1000);
    const dispatchedOffers: any[] = [];
    for (const row of selected) {
      const riderId = String(row.riderId);
      if (priorByRider.has(riderId)) {
        const prior = priorByRider.get(riderId);
        alreadyOffered.push({
          riderId,
          offerId: String(prior.offerId),
          status: String(prior.status),
          reasonCode: alreadyOfferedReason(String(prior.status)),
        });
        continue;
      }
      const existingRiderOffer = await this.offers
        .findOne({ companyId, jobId, riderId })
        .lean();
      if (existingRiderOffer) {
        const prior = plain(existingRiderOffer);
        alreadyOffered.push({
          riderId,
          offerId: String(prior.offerId),
          status: String(prior.status),
          reasonCode: alreadyOfferedReason(String(prior.status)),
        });
        continue;
      }
      const isBackhaul =
        backhaul.backhaulRiderIds.includes(riderId) &&
        backhaul.metricsById[riderId]?.chainDistanceToDropKm !== undefined;
      const offerSnapshot = buildOfferSnapshot(job, {
        expiresAt,
        wave: waveDef.wave,
        offerTtlSeconds: policy.offerTtlSeconds,
        eta: row.eta,
        backhaul: isBackhaul,
      });
      const offerDoc = {
        offerId: `off_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`,
        companyId,
        jobId,
        riderId,
        score: Number(row.score) || 0,
        scoreBreakdown: {
          score: row.score,
          rawScore: row.rawScore,
          components: row.components,
          weightedContributions: row.weightedContributions,
          penalties: row.penalties,
          planPriorityWeight: row.planPriorityWeight,
          weightTotal: row.weightTotal,
          eta: row.eta,
          warnings: row.warnings,
        },
        wave: waveDef.wave,
        expiresAt,
        sentAt: now,
        status: 'sent',
        offerSnapshot,
        version: 0,
      };
      const created = plain(await this.offers.create(offerDoc));
      dispatchedOffers.push(created);
      state.offersIssued += 1;
      if (isBackhaul) state.backhaulOffersIssued += 1;
      await this.writeAudit({
        companyId,
        actorId: actor.id,
        action: 'delivery.offer.sent',
        entity: 'delivery.offer',
        entityId: String(created?.offerId ?? offerDoc.offerId),
        after: {
          jobId,
          riderId,
          wave: waveDef.wave,
          score: offerDoc.score,
          expiresAt: expiresAt.toISOString(),
          backhaul: isBackhaul,
        },
      });
    }

    state.lastTickAt = now;
    state.wave = waveDef.wave;
    state.waveStartedAt = new Date(state.startedAt.getTime() + waveDef.startSec * 1000);
    await this.jobs.updateDispatch({ jobId, companyId, dispatch: serializeDispatchState(state), now });

    result.dispatchedOffers = dispatchedOffers;
    result.activeOffers = [...activeOffers, ...dispatchedOffers];
    result.alreadyOffered = alreadyOffered;
    // Durable offer notification: rider inbox + realtime + Web Push (when a
    // device with an active push subscription is registered). Failures are
    // logged and never block dispatch/offer creation.
    if (this.notifications && dispatchedOffers.length > 0) {
      for (const offer of dispatchedOffers) {
        try {
          const snapshot = offer?.offerSnapshot ?? {};
          const pickupArea = snapshot?.pickupArea?.locality
            ? `${snapshot.pickupArea.locality}${snapshot.pickupArea.city ? `, ${snapshot.pickupArea.city}` : ''}`
            : 'Pickup';
          const dropArea = snapshot?.dropArea?.locality
            ? `${snapshot.dropArea.locality}${snapshot.dropArea.city ? `, ${snapshot.dropArea.city}` : ''}`
            : 'Drop';
          await this.notifications.dispatch({
            companyId,
            event: 'delivery.offer.received',
            notificationId: `offer:${String(offer.offerId)}`,
            eventSeq: 0,
            title: 'New delivery offer',
            body: `${pickupArea} → ${dropArea}${snapshot?.earnings !== undefined ? ` · ₹${Number(snapshot.earnings).toFixed(2)}` : ''}`,
            recipient: { audience: 'rider', riderId: String(offer.riderId) },
            data: {
              offerId: String(offer.offerId),
              jobId,
              wave: waveDef.wave,
              earnings: snapshot?.earnings,
              fare: snapshot?.fare,
              expiresAt: expiresAt.toISOString(),
              deepLink: `/rider/jobs?offer=${encodeURIComponent(String(offer.offerId))}`,
            },
            expiresAt,
            now,
          });
        } catch (error: any) {
          this.logger.warn(
            `offer notification failed for ${companyId}/${jobId}/${offer?.offerId}: ${error?.message || error}`,
          );
        }
      }
    }
    if (dispatchedOffers.length > 0) {
      for (const offer of dispatchedOffers) {
        await dispatchNotificationBestEffort(this.eventNotifications ?? null, {
          companyId,
          audience: 'captain',
          principalId: String(offer.riderId ?? ''),
          event: 'delivery.offer_received',
          data: {
            offerId: String(offer.offerId ?? ''),
            jobId,
            wave: waveDef.wave,
            expiresAt: expiresAt.toISOString(),
          },
          dedupeKey: `delivery_offer:${String(offer.offerId ?? '')}`,
          now,
          env: process.env,
        });
      }
    }
    if (dispatchedOffers.length > 0) {
      try {
        this.deliveryMetrics?.inc(
          'delivery_dispatch_offers_total',
          { event: 'sent' },
          dispatchedOffers.length,
        );
        const trackedKey = `${companyId}:${jobId}`;
        const createdAt = asDate(job?.createdAt);
        if (!this.firstOfferTracked.has(trackedKey) && createdAt) {
          this.firstOfferTracked.add(trackedKey);
          if (this.firstOfferTracked.size > 5000) {
            const oldest = this.firstOfferTracked.values().next().value;
            if (oldest) this.firstOfferTracked.delete(oldest);
          }
          this.deliveryMetrics?.observe(
            'delivery_dispatch_time_to_first_offer_ms',
            Math.max(0, now.getTime() - createdAt.getTime()),
          );
        }
      } catch {
        /* metrics are additive */
      }
    }
    return result;
  }

  /**
   * Start wave dispatch for a `booked` job, idempotently resume an active
   * `searching_rider` job, or restart from `no_rider_found` /
   * `cancelled_by_rider` (incrementing redispatchCount and excluding riders
   * already offered the same job).
   */
  async startDispatch(input: StartDispatchInput): Promise<WaveDispatchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Dispatch input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const now = normalizeNow(input.now);
    const policy = resolveWaveDispatchPolicy(input.env ?? process.env, input.policy ?? {});
    const actor = normalizeActor(input.actor);
    let job = await this.loadJob(companyId, jobId);
    const previous = parseDispatchState(job.dispatch);
    const status = String(job.status);
    let state: DispatchState;

    if (status === 'booked') {
      const updated = await this.jobs.transitionJob({
        jobId,
        companyId,
        from: 'booked',
        to: 'searching_rider',
        actor,
        reason: 'dispatch_started',
        now,
      });
      job = { ...job, ...(plain(updated) ?? {}), status: 'searching_rider' };
      state = {
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: 0,
        redispatchCount: previous?.redispatchCount ?? 0,
        backhaulOffersIssued: 0,
        excludedRiderIds: [],
      };
      await this.writeAudit({
        companyId,
        actorId: actor.id,
        action: 'delivery.dispatch.started',
        entity: 'delivery.job',
        entityId: jobId,
        after: { status: 'searching_rider', wave: 1, mode: policy.mode },
      });
    } else if (status === 'searching_rider') {
      if (previous) {
        state = previous;
      } else {
        state = {
          startedAt: now,
          lastTickAt: now,
          wave: 1,
          waveStartedAt: now,
          offersIssued: 0,
          redispatchCount: 0,
          backhaulOffersIssued: 0,
          excludedRiderIds: [],
        };
        await this.writeAudit({
          companyId,
          actorId: actor.id,
          action: 'delivery.dispatch.started',
          entity: 'delivery.job',
          entityId: jobId,
          after: { status: 'searching_rider', wave: 1, mode: policy.mode },
        });
      }
    } else if (status === 'no_rider_found' || status === 'cancelled_by_rider') {
      const updated = await this.jobs.transitionJob({
        jobId,
        companyId,
        from: status as any,
        to: 'searching_rider',
        actor,
        reason: 'redispatch_started',
        now,
      });
      job = { ...job, ...(plain(updated) ?? {}), status: 'searching_rider' };
      await this.cancelOpenOffersInternal(job, 'redispatch_started', now, actor);
      state = {
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: 0,
        redispatchCount: (previous?.redispatchCount ?? 0) + 1,
        backhaulOffersIssued: 0,
        excludedRiderIds: previous?.excludedRiderIds ?? [],
      };
      await this.writeAudit({
        companyId,
        actorId: actor.id,
        action: 'delivery.dispatch.redispatch_started',
        entity: 'delivery.job',
        entityId: jobId,
        before: { status },
        after: {
          status: 'searching_rider',
          wave: 1,
          redispatchCount: state.redispatchCount,
          mode: policy.mode,
        },
      });
    } else {
      throw new ConflictException({
        code: 'JOB_NOT_DISPATCHABLE',
        message: `Delivery job in status '${status}' cannot start dispatch`,
        statusCode: 409,
        jobId,
        status,
      });
    }

    await this.jobs.updateDispatch({
      jobId,
      companyId,
      dispatch: serializeDispatchState(state),
      now,
    });
    job = { ...job, dispatch: serializeDispatchState(state) };
    return this.advanceWithJob(job, state, policy, now, input);
  }

  /**
   * Timer/event tick: expire lapsed offers, escalate waves by elapsed time,
   * dispatch next ranked candidates if slots are free, and end exhausted jobs
   * with `no_rider_found`. Safe to call repeatedly / idempotently.
   */
  async advanceDispatch(input: AdvanceDispatchInput): Promise<WaveDispatchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Dispatch input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const now = normalizeNow(input.now);
    const policy = resolveWaveDispatchPolicy(input.env ?? process.env, input.policy ?? {});
    const job = await this.loadJob(companyId, jobId);
    const status = String(job.status);

    if (status === 'booked') return this.startDispatch(input);
    if (status !== 'searching_rider') {
      const skipped = this.baseResult(job, policy, now);
      skipped.skipped = true;
      skipped.skipReason = 'JOB_NOT_SEARCHING';
      const state = parseDispatchState(job.dispatch);
      if (state) skipped.wave = state.wave;
      return skipped;
    }

    let state = parseDispatchState(job.dispatch);
    if (!state) {
      const actor = normalizeActor(input.actor);
      state = {
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: 0,
        redispatchCount: 0,
        backhaulOffersIssued: 0,
        excludedRiderIds: [],
      };
      await this.jobs.updateDispatch({
        jobId,
        companyId,
        dispatch: serializeDispatchState(state),
        now,
      });
      await this.writeAudit({
        companyId,
        actorId: actor.id,
        action: 'delivery.dispatch.started',
        entity: 'delivery.job',
        entityId: jobId,
        after: { status: 'searching_rider', wave: 1, mode: policy.mode },
      });
    }
    return this.advanceWithJob({ ...job, dispatch: serializeDispatchState(state) }, state, policy, now, input);
  }

  /**
   * Chunk 3.7 candidate re-dispatch control (admin/support):
   *  - persist `excludeRiderIds` on the job dispatch state so they are never
   *    offered this job in this or future cycles;
   *  - cancel currently open offers (all by default, or only excluded riders'
   *    offers when `cancelOpenOffers=false`);
   *  - reset wave schedule (default) and increment redispatchCount;
   *  - audit the admin reason, then run normal wave dispatch accepting no gate
   *    bypass (the same hard gate/score/wave filter applies).
   */
  async redispatchJob(input: RedispatchJobInput): Promise<WaveDispatchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Redispatch input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const reason = String(input.reason ?? '').trim().slice(0, 500);
    if (reason.length < 5) throw new BadRequestException('reason must be at least 5 characters');
    if (input.excludeRiderIds !== undefined && !Array.isArray(input.excludeRiderIds)) {
      throw new BadRequestException('excludeRiderIds must be an array');
    }
    const newExclusions = [
      ...new Set(
        (input.excludeRiderIds ?? [])
          .map((id) => String(id || '').trim())
          .filter(Boolean),
      ),
    ];
    if (newExclusions.length > 20) {
      throw new BadRequestException('excludeRiderIds supports at most 20 riders');
    }
    const now = normalizeNow(input.now);
    const policy = resolveWaveDispatchPolicy(input.env ?? process.env, input.policy ?? {});
    const actor = normalizeActor(input.actor);
    let job = await this.loadJob(companyId, jobId);
    const status = String(job.status);
    const dispatchable = ['booked', 'searching_rider', 'no_rider_found', 'cancelled_by_rider'];
    if (!dispatchable.includes(status)) {
      if (['rider_assigned', 'en_route_pickup', 'arrived_pickup', 'picked_up', 'in_transit', 'arrived_drop'].includes(status)) {
        throw new ConflictException({
          code: 'JOB_ALREADY_ASSIGNED',
          message: `Job status '${status}' already has an assigned rider; use manual reassign instead`,
          statusCode: 409,
          jobId,
          status,
        });
      }
      throw new ConflictException({
        code: 'JOB_NOT_DISPATCHABLE',
        message: `Delivery job in status '${status}' cannot be re-dispatched`,
        statusCode: 409,
        jobId,
        status,
      });
    }

    const existing = parseDispatchState(job.dispatch);
    const combinedExclusions = [
      ...new Set([...(existing?.excludedRiderIds ?? []), ...newExclusions].map(String)),
    ];
    const exclusionSet = new Set(combinedExclusions);
    const cancelAll = input.cancelOpenOffers !== false;
    const expired = await this.expireJobOffers(job, now);
    const openOffers = (await this.listJobOffers(companyId, jobId)).filter(
      (offer) => String(offer.status) === 'sent',
    );
    const cancelled: any[] = [];
    for (const offer of openOffers) {
      const riderId = String(offer.riderId || '');
      if (!cancelAll && !exclusionSet.has(riderId)) continue;
      const updated = await this.cancelSingleOffer(
        offer,
        cancelAll ? 'admin_redispatch' : 'admin_candidate_excluded',
        now,
        actor,
      );
      if (updated) cancelled.push(updated);
    }

    if (status === 'booked' || status === 'no_rider_found' || status === 'cancelled_by_rider') {
      const updated = await this.jobs.transitionJob({
        jobId,
        companyId,
        from: status as any,
        to: 'searching_rider',
        actor,
        reason: 'admin_redispatch',
        note: reason,
        now,
      });
      job = { ...job, ...(plain(updated) ?? {}), status: 'searching_rider' };
    }

    const shouldReset = input.resetWave !== false || !existing || status !== 'searching_rider';
    let state: DispatchState;
    if (shouldReset || !existing) {
      state = {
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: existing?.offersIssued ?? 0,
        redispatchCount: (existing?.redispatchCount ?? 0) + 1,
        backhaulOffersIssued: existing?.backhaulOffersIssued ?? 0,
        excludedRiderIds: combinedExclusions,
      };
    } else {
      state = {
        ...existing,
        lastTickAt: now,
        excludedRiderIds: combinedExclusions,
      };
      delete state.exhaustedAt;
      delete state.lastReason;
    }
    await this.jobs.updateDispatch({
      jobId,
      companyId,
      dispatch: serializeDispatchState(state),
      now,
    });
    job = { ...job, dispatch: serializeDispatchState(state) };
    await this.writeAudit({
      companyId,
      actorId: actor.id,
      action: 'delivery.dispatch.redispatch_requested',
      entity: 'delivery.job',
      entityId: jobId,
      before: {
        status,
        wave: existing?.wave ?? null,
        exhaustedAt: existing?.exhaustedAt ?? null,
        excludedRiderIds: existing?.excludedRiderIds ?? [],
      },
      after: {
        status: String(job.status),
        reason,
        resetWave: shouldReset,
        cancelOpenOffers: cancelAll,
        excludeRiderIds: combinedExclusions,
        cancelledOpenOffers: cancelled.length,
        expiredOffers: expired.length,
      },
    });

    const result = await this.advanceWithJob(job, state, policy, now, input);
    const existingExpiredIds = new Set(expired.map((offer) => String(offer.offerId)));
    result.expiredOffers = [
      ...expired,
      ...result.expiredOffers.filter((offer) => !existingExpiredIds.has(String(offer.offerId))),
    ];
    result.cancelledOffers = cancelled;
    return result;
  }

  /**
   * Chunk 3.7 candidate preview (admin/support): finite ranked candidate list
   * for selecting a manual reassign target or tuning re-dispatch exclusions.
   * Read-only; no offers are created or cancelled.
   */
  async previewCandidates(input: CandidatePreviewInput): Promise<CandidatePreviewResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Candidate preview input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const now = normalizeNow(input.now);
    const policy = resolveWaveDispatchPolicy(input.env ?? process.env, input.policy ?? {});
    const waveNum = Math.min(3, Math.max(1, Math.trunc(Number(input.wave ?? 3) || 3)));
    const waveDef = getWaveDefinition(policy, waveNum);
    if (!waveDef) throw new BadRequestException(`Unknown wave '${waveNum}'`);
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(input.limit ?? policy.maxCandidates) || policy.maxCandidates)));
    const job = await this.loadJob(companyId, jobId);
    const matchingJob = this.buildMatchingJob(job, waveDef, now);
    const state = parseDispatchState(job.dispatch);
    const manuallyExcludedSet = new Set((state?.excludedRiderIds ?? []).map(String));
    const priorOffers = await this.listJobOffers(companyId, jobId);
    const priorByRider = new Map<string, any>();
    for (const offer of priorOffers) {
      const riderId = String(offer.riderId || '');
      if (!riderId || priorByRider.has(riderId)) continue;
      priorByRider.set(riderId, offer);
    }
    const bucket = await this.matching.findCandidateRiderIdsForBucket(matchingJob, {
      radiusKm: waveDef.radiusKm,
      limit,
      now,
      env: input.env,
      allowBatching: policy.allowBackhaul,
    });
    const candidateIds: string[] = [];
    for (const rawId of bucket.riderIds ?? []) {
      const id = String(rawId || '').trim();
      if (!id || manuallyExcludedSet.has(id) || candidateIds.includes(id)) continue;
      candidateIds.push(id);
    }
    let ranked: any[] = [];
    let excluded: any[] = [];
    let routing: Record<string, any> | null = null;
    if (candidateIds.length > 0) {
      const ranking = await this.matching.rankRidersForJob(
        candidateIds,
        { ...matchingJob, wave: waveNum },
        {
          now,
          env: input.env,
          allowBatching: policy.allowBackhaul,
          chainMaxDistanceKm: policy.backhaulMaxDistanceKm,
          chainMaxEtaMin: policy.backhaulMaxEtaMin,
        },
        {},
      );
      ranked = Array.isArray(ranking.ranked) ? ranking.ranked : [];
      excluded = Array.isArray(ranking.excluded) ? ranking.excluded : [];
      routing = ranking.routing ?? null;
    }
    const eligible: Array<Record<string, any>> = [];
    const waveFiltered: Array<Record<string, any>> = [];
    for (const row of ranked) {
      const riderId = String(row.riderId);
      const distanceKm = Number(row.eta?.distanceKm);
      const etaMin = Number(row.eta?.toPickupMin);
      const reasons: string[] = [];
      if (!Number.isFinite(distanceKm) || distanceKm > waveDef.radiusKm) {
        reasons.push('WAVE_DISTANCE_EXCEEDED');
      }
      if (!Number.isFinite(etaMin) || etaMin > waveDef.maxEtaMin) {
        reasons.push('WAVE_ETA_EXCEEDED');
      }
      if (reasons.length > 0) {
        waveFiltered.push({
          riderId,
          reasonCodes: reasons,
          distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
          etaToPickupMin: Number.isFinite(etaMin) ? etaMin : null,
        });
        continue;
      }
      if (eligible.length >= limit) continue;
      const prior = priorByRider.get(riderId);
      eligible.push({
        riderId,
        score: row.score,
        etaToPickupMin: Number.isFinite(etaMin) ? etaMin : null,
        distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
        etaApproximate: Boolean(row.eta?.approximate),
        etaSource: row.eta?.source ?? null,
        planPriorityWeight: row.planPriorityWeight ?? null,
        previousOffer: prior
          ? {
              offerId: String(prior.offerId),
              status: String(prior.status),
              wave: prior.wave ?? null,
            }
          : null,
      });
    }
    return {
      jobId,
      companyId,
      wave: waveNum,
      radiusKm: waveDef.radiusKm,
      maxEtaMin: waveDef.maxEtaMin,
      generatedAt: now.getTime(),
      eligible,
      waveFiltered,
      excluded,
      priorOffers: priorOffers.map((offer) => ({
        offerId: String(offer.offerId),
        riderId: String(offer.riderId),
        status: String(offer.status),
        wave: offer.wave ?? null,
        score: offer.score ?? null,
        expiresAt: asDate(offer.expiresAt)?.toISOString() ?? null,
      })),
      manuallyExcluded: [...manuallyExcludedSet].sort(),
      routing,
    };
  }

  /**
   * Decline an open offer. Server clock decides expiry: at `expiresAt` or later
   * the offer is marked expired and 409 `OFFER_EXPIRED` is thrown. On a valid
   * decline the rider enters same-job cooldown (never re-offered this job) and
   * auto re-dispatch runs by default.
   */
  async declineOffer(input: DeclineOfferInput): Promise<{ offer: any; redispatch: WaveDispatchResult | null }> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Decline input is required');
    const offerId = cleanId(input.offerId, 'offerId');
    const riderId = cleanId(input.riderId, 'riderId');
    const reason = String(input.reason ?? '') as OfferDeclineReason;
    if (!(OFFER_DECLINE_REASONS as readonly string[]).includes(reason)) {
      throw new BadRequestException(`reason must be one of ${OFFER_DECLINE_REASONS.join(', ')}`);
    }
    const now = normalizeNow(input.now);
    const filter: Record<string, any> = { offerId };
    if (input.companyId) filter.companyId = String(input.companyId).trim();
    const rawOffer = await this.offers.findOne(filter).lean();
    if (!rawOffer) {
      throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Delivery offer not found', offerId });
    }
    const offer = plain(rawOffer);
    if (String(offer.riderId) !== riderId) {
      throw new ForbiddenException({
        code: 'OFFER_RIDER_MISMATCH',
        message: 'Offer does not belong to this rider',
        statusCode: 403,
        offerId,
      });
    }
    if (String(offer.status) !== 'sent') {
      throw new ConflictException({
        code: 'OFFER_NOT_OPEN',
        message: `Offer is not open (status ${String(offer.status)})`,
        statusCode: 409,
        offerId,
        status: String(offer.status),
      });
    }
    const expiresAt = asDate(offer.expiresAt);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      await this.expireSingleOffer(offer, now);
      throw new ConflictException({
        code: 'OFFER_EXPIRED',
        message: 'Offer has expired',
        statusCode: 409,
        offerId,
        expiresAt: expiresAt.toISOString(),
      });
    }
    const note = input.note !== undefined ? String(input.note).trim().slice(0, 500) : undefined;
    const updatedRaw = await this.offers.findOneAndUpdate(
      { offerId, companyId: offer.companyId, status: 'sent', expiresAt: { $gt: now } },
      {
        $set: {
          status: 'declined',
          respondedAt: now,
          declineReason: reason,
          ...(note ? { declineNote: note } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updatedRaw) {
      const freshRaw = await this.offers.findOne({ offerId, companyId: offer.companyId }).lean();
      const fresh = plain(freshRaw);
      if (fresh && String(fresh.status) === 'expired') {
        throw new ConflictException({
          code: 'OFFER_EXPIRED',
          message: 'Offer has expired',
          statusCode: 409,
          offerId,
        });
      }
      throw new ConflictException({
        code: 'OFFER_NOT_OPEN',
        message: 'Offer is no longer open',
        statusCode: 409,
        offerId,
        status: fresh ? String(fresh.status) : 'unknown',
      });
    }
    const updated = plain(updatedRaw);
    this.deliveryMetrics?.inc('delivery_dispatch_offers_total', { event: 'declined' });
    await this.writeAudit({
      companyId: offer.companyId,
      actorId: riderId,
      action: 'delivery.offer.declined',
      entity: 'delivery.offer',
      entityId: offerId,
      before: { status: 'sent' },
      after: {
        status: 'declined',
        jobId: offer.jobId,
        riderId,
        wave: offer.wave,
        reason,
        ...(note ? { note } : {}),
        sameJobCooldown: true,
      },
    });

    if (this.fraud) {
      try {
        await this.fraud.recordOfferDecline({
          companyId: String(offer.companyId),
          riderId,
          offerId,
          jobId: String(offer.jobId),
          reason: String(reason),
          now,
          env: input.env ?? process.env,
        });
      } catch (error: any) {
        this.logger.warn(`fraud offer decline record failed: ${error?.message || error}`);
      }
    }

    let redispatch: WaveDispatchResult | null = null;
    if (input.autoRedispatch !== false) {
      redispatch = await this.advanceDispatch({
        companyId: offer.companyId,
        jobId: offer.jobId,
        now,
        env: input.env,
        policy: input.policy,
        actor: input.actor ?? { type: 'rider', id: riderId },
      });
    }
    return { offer: updated, redispatch };
  }

  /**
   * Cancel an open offer (rider cancel before accept / support action). Auto
   * re-dispatch is enabled by default so another candidate receives the job.
   */
  async cancelOffer(input: CancelOfferInput): Promise<{ offer: any; redispatch: WaveDispatchResult | null }> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Cancel input is required');
    const offerId = cleanId(input.offerId, 'offerId');
    const now = normalizeNow(input.now);
    const filter: Record<string, any> = { offerId };
    if (input.companyId) filter.companyId = String(input.companyId).trim();
    const rawOffer = await this.offers.findOne(filter).lean();
    if (!rawOffer) {
      throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Delivery offer not found', offerId });
    }
    const offer = plain(rawOffer);
    if (String(offer.status) !== 'sent') {
      throw new ConflictException({
        code: 'OFFER_NOT_OPEN',
        message: `Offer is not open (status ${String(offer.status)})`,
        statusCode: 409,
        offerId,
      });
    }
    const expiresAt = asDate(offer.expiresAt);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      await this.expireSingleOffer(offer, now);
      throw new ConflictException({
        code: 'OFFER_EXPIRED',
        message: 'Offer has expired',
        statusCode: 409,
        offerId,
      });
    }
    const reason = String(input.reason ?? 'cancelled').trim().slice(0, 300) || 'cancelled';
    const updatedRaw = await this.cancelSingleOffer(offer, reason, now, input.actor);
    if (!updatedRaw) {
      throw new ConflictException({
        code: 'OFFER_NOT_OPEN',
        message: 'Offer is no longer open',
        statusCode: 409,
        offerId,
      });
    }
    const updated = plain(updatedRaw);
    let redispatch: WaveDispatchResult | null = null;
    if (input.autoRedispatch !== false) {
      redispatch = await this.advanceDispatch({
        companyId: offer.companyId,
        jobId: offer.jobId,
        now,
        env: input.env,
        policy: input.policy,
        actor: input.actor,
      });
    }
    return { offer: updated, redispatch };
  }

  /**
   * Cancel/expire every open offer for a job without re-dispatching (Chunk 3.5
   * atomic accept uses this for sibling offers; expiry obeys server clock).
   */
  async cancelOpenOffersForJob(
    input: CancelOpenOffersInput,
  ): Promise<{ cancelled: any[]; expired: any[] }> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Cancel input is required');
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const now = normalizeNow(input.now);
    const reason = String(input.reason || 'cancelled').trim().slice(0, 300) || 'cancelled';
    return this.cancelOpenOffersInternal({ companyId, jobId }, reason, now, input.actor);
  }

  /**
   * Sweep all open offers whose server-clock TTL has elapsed (cron/worker
   * seam). Does not dispatch; call `advanceDispatch` per affected job for the
   * next wave.
   */
  async expireOffers(
    input: ExpireOffersInput = {},
  ): Promise<{ now: string; count: number; expired: any[]; jobIds: string[] }> {
    const now = normalizeNow(input?.now);
    const filter: Record<string, any> = { status: 'sent', expiresAt: { $lte: now } };
    if (input?.companyId) filter.companyId = cleanId(input.companyId, 'companyId');
    const rows = await this.offers.find(filter).lean();
    const expired: any[] = [];
    for (const row of (Array.isArray(rows) ? rows : []).map(plain)) {
      if (String(row.status) !== 'sent') continue;
      const updated = await this.expireSingleOffer(row, now);
      if (updated) expired.push(updated);
    }
    const jobIds = [...new Set(expired.map((offer) => String(offer.jobId)).filter(Boolean))].sort();
    return { now: now.toISOString(), count: expired.length, expired, jobIds };
  }
}
