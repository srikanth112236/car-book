import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { buildH3CandidateFilter, extractLatLngPoint, type LatLngPoint } from '../../mobility/dispatch/candidate-search';
import type { WaveDispatchPolicy, WaveDispatchPolicyOverrides, WaveDefinition } from '../../mobility/dispatch/wave-policy';
import { Rider, RiderDocument } from '../../delivery/riders/schemas/rider.schema';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { RiderVehicle } from '../../delivery/riders/schemas/rider-vehicle.schema';
import { RiderDocumentRecord } from '../../delivery/riders/schemas/rider-document.schema';
import { RiderSubscription } from '../../delivery/riders/schemas/rider-subscription.schema';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { normalizeSlabOverrideRateBps } from '../compliance/rider-compliance.rules';
import { CombinedAssignmentService } from '../combined/combined-assignment.service';
import {
  buildCombinedOfferSnapshot,
  combinedVehicleParcelCapacityKg,
} from '../combined/ride-combined.rules';
import { CommissionSlabService } from '../../delivery/rewards/commission-slab.service';
import { evaluateRideRiderEligibility, type RideEligibilityCandidate, type RideEligibilityDocumentInput, type RideEligibilityResult } from './ride-eligibility';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { buildRideEligibilityCandidateFromPresence } from '../presence/rides-presence.rules';
import { RidesBackboneService } from '../backbone/rides-backbone.service';
import { RidesMetricsService } from '../observability/rides-metrics.service';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';
import type { RideVehicleClass } from '../contracts/ride-domain';
import { buildRideTransitionSet, planRideTransition } from '../rides/ride-state';
import {
  evaluateRideDriverStall,
  resolveRideRewaveOnExpiry,
  resolveRideStallRematchPolicy,
  type RideStallRematchPolicy,
  type RideStallReason,
} from './ride-lifecycle.rules';
import {
  buildRideOfferSnapshot,
  computeRideOfferExpiresAt,
  normalizeRideDispatchActor,
  resolveRideDispatchPolicy,
  resolveRideHeartbeatMaxAgeSeconds,
  rideEffectiveDispatchBatchSize,
  rideWaveAtElapsed,
  scoreRideCandidate,
  type RideScoreResult,
} from './ride-dispatch.rules';
import { haversineKm } from '../zones/ride-zone.rules';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { RideOffer, type RideOfferDocument } from './schemas/ride-offer.schema';
import { RideAssignment, type RideAssignmentDocument } from './schemas/ride-assignment.schema';
import {
  asDate,
  cleanId,
  createDoc,
  findManyLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateManyModel,
  updateOneModel,
} from '../rides/ride-store.utils';

/**
 * Local Rides wave dispatch service (Phase 2.3).
 *
 * Issues upfront offers to eligible drivers using the shared mobility H3
 * candidate filter + wave policy and the Phase 2.1 ride eligibility gate.
 * Fails closed when no driver profile/availability/document data exists (no
 * fabricated supply, GPS or ETAs); pickup distance is straight-line and
 * explicitly flagged approximate.
 */

export interface RideDispatchActor {
  type?: string;
  id?: string;
  role?: string;
  [key: string]: any;
}

export interface RideDispatchOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  policy?: WaveDispatchPolicyOverrides;
  actor?: RideDispatchActor;
}

export interface RideDispatchInput extends RideDispatchOptions {
  rideId?: string;
  ride?: any;
  companyId?: string;
}

export interface RideEligibleCandidate {
  riderId: string;
  vehicleId?: string;
  pickupDistanceKm: number | null;
  score: number;
  scoreBreakdown: RideScoreResult;
  eligibility: RideEligibilityResult;
  candidate: RideEligibilityCandidate;
  /** Effective compliance slab/abuse override (bps) applied to offer preview. */
  commissionRateOverrideBps?: number;
}

export interface RideCandidatePreview {
  eligible: RideEligibleCandidate[];
  excluded: Array<{ riderId: string; reasonCodes: string[] }>;
  evaluatedCount: number;
}

interface RideDispatchCandidateSource {
  riderId: string;
  rider: Record<string, any> | null;
  availability: {
    status?: string;
    acceptingJobs?: boolean;
    acceptsHourlyRentals?: boolean;
    lastHeartbeatAt?: any;
    stale?: boolean;
    since?: any;
    activeJobId?: string;
    activeAssignmentId?: string;
  } | null;
  location: {
    lat?: number;
    lng?: number;
    accuracyM?: number;
    capturedAt?: any;
    mocked?: boolean;
    spoofed?: boolean;
  } | null;
  vehicle: Record<string, any> | null;
  documents?: RideEligibilityDocumentInput[];
  subscription?: Record<string, any> | null;
  earningsModel: string;
  commissionModeActive: boolean;
  compliance: Record<string, any>;
  activeRideCount: number;
  pickupDistanceKm: number | null;
  commissionRateOverrideBps?: number;
}

export interface RideDispatchResult {
  rideId: string;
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
  expiredOffersCount: number;
  excluded: Array<{ riderId: string; reasonCodes: string[] }>;
  alreadyOfferedRiderIds: string[];
  policy: WaveDispatchPolicy;
}

export interface RideExpireOffersInput {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyId?: string;
  rideId?: string;
  /** Default true: re-wave affected searching rides within the same tick. */
  triggerRewave?: boolean;
}

export interface RideExpiryRewaveSummary {
  rideId: string;
  companyId: string;
  status: string;
  wave: number | null;
  dispatchedCount: number;
  skipped: boolean;
  skipReason?: string;
  exhausted: boolean;
}

export interface RideExpireOffersResult {
  now: string;
  expiredCount: number;
  expiredOfferIds: string[];
  rideIds: string[];
  rewaves: RideExpiryRewaveSummary[];
}

export interface RideStalledAssignment {
  companyId: string;
  rideId: string;
  riderId: string;
  assignmentId?: string;
  elapsedSeconds: number;
  reason: RideStallReason;
  silentRematchCount: number;
}

export interface RideSilentRematchInput {
  rideId: string;
  companyId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  reasonCode?: string;
  note?: string;
  actor?: RideDispatchActor;
  /** Skip re-evaluating stall evidence (used by tick after scanning). */
  force?: boolean;
}

export interface RideSilentRematchResult {
  rematched: boolean;
  skipped: boolean;
  skipReason?: string;
  rideId: string;
  companyId?: string;
  previousRiderId?: string;
  previousAssignmentId?: string;
  ride?: any;
  dispatchedOffers: any[];
  dispatch?: RideDispatchResult | null;
}

export interface RideReopenForRematchInput {
  rideId: string;
  companyId: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  reasonCode?: string;
  note?: string;
  actor?: RideDispatchActor;
  excludeRiderIds?: string[];
}

export interface RideReopenForRematchResult {
  reopened: boolean;
  skipped: boolean;
  skipReason?: string;
  rideId: string;
  companyId: string;
  ride?: any;
  dispatchedOffers: any[];
  dispatch?: RideDispatchResult | null;
}

export interface RideDispatchTickInput {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  companyId?: string;
  limit?: number;
  expireOffers?: boolean;
  scanStalls?: boolean;
}

export interface RideDispatchTickResult {
  now: string;
  expiredOffersCount: number;
  rewavedExpiredRideCount: number;
  searchAdvances: Array<{
    rideId: string;
    companyId: string;
    status: string;
    wave: number | null;
    skipped: boolean;
    skipReason?: string;
    dispatchedCount: number;
    exhausted: boolean;
  }>;
  stalledRideIds: string[];
  silentRematches: Array<{
    rideId: string;
    rematched: boolean;
    skipped: boolean;
    skipReason?: string;
    dispatchedCount: number;
    previousRiderId?: string;
  }>;
  policy: WaveDispatchPolicy;
  stallPolicy: RideStallRematchPolicy;
}

interface ParsedDispatchState {
  startedAt: Date;
  lastTickAt: Date;
  wave: number;
  waveStartedAt: Date;
  offersIssued: number;
  redispatchCount: number;
  excludedRiderIds: string[];
  exhaustedAt?: Date;
}

function parseDispatchState(raw: any, now: Date): ParsedDispatchState {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const startedAt = asDate(src.startedAt) ?? now;
  const waveRaw = Number(src.wave);
  return {
    startedAt,
    lastTickAt: asDate(src.lastTickAt) ?? startedAt,
    wave: Number.isFinite(waveRaw) && waveRaw >= 1 ? Math.trunc(waveRaw) : 1,
    waveStartedAt: asDate(src.waveStartedAt) ?? startedAt,
    offersIssued: Math.max(0, Math.trunc(Number(src.offersIssued) || 0)),
    redispatchCount: Math.max(0, Math.trunc(Number(src.redispatchCount) || 0)),
    excludedRiderIds: Array.isArray(src.excludedRiderIds)
      ? [...new Set<string>(src.excludedRiderIds.map((id: any) => String(id || '').trim()).filter(Boolean))]
      : [],
    ...(asDate(src.exhaustedAt) ? { exhaustedAt: asDate(src.exhaustedAt)! } : {}),
  };
}

function serializeDispatchState(state: ParsedDispatchState): Record<string, any> {
  return {
    startedAt: state.startedAt,
    lastTickAt: state.lastTickAt,
    wave: state.wave,
    waveStartedAt: state.waveStartedAt,
    offersIssued: state.offersIssued,
    redispatchCount: state.redispatchCount,
    excludedRiderIds: state.excludedRiderIds,
    ...(state.exhaustedAt ? { exhaustedAt: state.exhaustedAt } : {}),
  };
}

function newId(prefix: string, now: Date): string {
  return `${prefix}_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
}

function coordinatesOf(row: any): LatLngPoint | null {
  if (!row) return null;
  if (row.geo?.type === 'Point' && Array.isArray(row.geo.coordinates) && row.geo.coordinates.length >= 2) {
    return extractLatLngPoint(row.geo);
  }
  return extractLatLngPoint({ lat: row.lat, lng: row.lng });
}

@Injectable()
export class RideDispatchService {
  private readonly logger = new Logger(RideDispatchService.name);

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<RiderDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() @InjectModel(RiderVehicle.name) private readonly vehicles?: Model<any>,
    @Optional() @InjectModel(RiderDocumentRecord.name) private readonly documents?: Model<any>,
    @Optional() @InjectModel(RiderSubscription.name) private readonly subscriptions?: Model<any>,
    @Optional() @InjectModel(RiderComplianceState.name) private readonly compliance?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly presence?: RidesPresenceService,
    @Optional() private readonly backbone?: RidesBackboneService,
    @Optional() private readonly metrics?: RidesMetricsService,
    @Optional() private readonly commissionSlabs?: CommissionSlabService,
    @Optional() private readonly combinedHooks?: CombinedAssignmentService,
    @Optional() private readonly notifications?: RidePushDispatcherService,
  ) {}

  private async loadRide(input: RideDispatchInput): Promise<any | null> {
    if (input.ride) return toPlain(input.ride);
    const rideId = String(input.rideId || '').trim();
    const companyId = String(input.companyId || '').trim();
    if (!rideId) throw new BadRequestException('rideId is required');
    if (!companyId) throw new BadRequestException('companyId is required');
    return findOneLean(this.rides, { companyId, rideId });
  }

  /** Start (or tick) wave dispatch for a searching ride; idempotent per wave window. */
  async startDispatch(input: RideDispatchInput): Promise<RideDispatchResult> {
    return this.dispatchWave(input);
  }

  async advanceDispatch(input: RideDispatchInput): Promise<RideDispatchResult> {
    return this.dispatchWave(input);
  }

  private async dispatchWave(input: RideDispatchInput): Promise<RideDispatchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('dispatch input is required');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveRideDispatchPolicy(env, input.policy ?? {});
    const ride = await this.loadRide(input);
    if (!ride) throw new BadRequestException('ride not found');
    const companyId = String(ride.companyId || input.companyId || '').trim();
    const rideId = String(ride.rideId || '').trim();
    if (!rideId || !companyId) throw new BadRequestException('rideId and companyId are required');

    const dispatchState = parseDispatchState(ride.dispatch, now);
    const elapsedSec = Math.max(0, Math.round(((now.getTime() - dispatchState.startedAt.getTime()) / 1000) * 1000) / 1000);

    if (String(ride.status) !== 'searching_driver') {
      const existingOffers = await findManyLean(this.offers, { companyId, rideId, status: 'sent' });
      return {
        rideId,
        companyId,
        status: String(ride.status),
        now: now.toISOString(),
        wave: null,
        elapsedSec,
        exhausted: false,
        skipped: true,
        skipReason: 'RIDE_NOT_SEARCHING',
        dispatchedOffers: [],
        activeOffers: existingOffers,
        expiredOffersCount: 0,
        excluded: [],
        alreadyOfferedRiderIds: [],
        policy,
      };
    }

    // P2.2: combined Ride + Parcel dispatch eligibility (vehicle boot capacity).
    const combinedContext = this.combinedHooks
      ? await this.combinedHooks.getOfferCombinedContext(companyId, rideId)
      : null;
    if (combinedContext) {
      const capacityKg = combinedVehicleParcelCapacityKg(ride.vehicleClass);
      const weightKg = Number(combinedContext.job?.parcel?.weightKg);
      if (
        !capacityKg ||
        (Number.isFinite(weightKg) && weightKg > capacityKg)
      ) {
        return {
          rideId,
          companyId,
          status: String(ride.status),
          now: now.toISOString(),
          wave: null,
          elapsedSec,
          exhausted: false,
          skipped: true,
          skipReason: 'COMBINED_PARCEL_NOT_ELIGIBLE',
          dispatchedOffers: [],
          activeOffers: [],
          expiredOffersCount: 0,
          excluded: [],
          alreadyOfferedRiderIds: [],
          policy,
        };
      }
    }

    // Expire open offers whose TTL lapsed on the server clock.
    let expiredOffersCount = 0;
    let lapsedOffers: any[] = [];
    try {
      if (typeof (this.offers as any).find === 'function') {
        lapsedOffers = await findManyLean(this.offers, {
          companyId,
          rideId,
          status: 'sent',
          expiresAt: { $lte: now },
        });
      }
    } catch {
      lapsedOffers = [];
    }
    try {
      if (typeof (this.offers as any).updateMany === 'function') {
        const expired = await (this.offers as any).updateMany(
          { companyId, rideId, status: 'sent', expiresAt: { $lte: now } },
          { $set: { status: 'expired', expiredAt: now }, $inc: { version: 1 } },
        );
        expiredOffersCount = Number(expired?.modifiedCount ?? expired?.nModified ?? 0);
      }
    } catch {
      /* expiry sweep is best effort; open check below still filters by date */
    }
    for (const offer of lapsedOffers) {
      await this.notifyOfferCancelled({
        companyId,
        rideId,
        offerId: String(offer.offerId ?? ''),
        riderId: String(offer.riderId ?? ''),
        now,
        env,
      });
    }
    const activeOffers = (await findManyLean(this.offers, { companyId, rideId, status: 'sent' })).filter((offer) => {
      const expires = asDate(offer.expiresAt);
      return !expires || expires.getTime() > now.getTime();
    });

    const waveResolution = rideWaveAtElapsed(elapsedSec, policy);
    if (!waveResolution.wave) {
      const exhaustedDispatch = { ...ride.dispatch, ...serializeDispatchState(dispatchState), exhaustedAt: now };
      let status = String(ride.status);
      if (activeOffers.length === 0) {
        const planned = planRideTransition({
          ride,
          to: 'no_driver_found',
          actor: { type: 'dispatch', role: 'system' },
          reasonCode: 'DISPATCH_EXHAUSTED',
          note: 'No driver accepted within all dispatch waves',
          patch: { dispatch: exhaustedDispatch },
          now,
        });
        const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
        const modified = await updateOneModel(
          this.rides,
          { companyId, rideId, status: 'searching_driver', version: currentVersion },
          {
            $set: {
              status: planned.ride.status,
              timeline: planned.ride.timeline,
              events: planned.ride.events,
              version: planned.ride.version,
              eventSequence: planned.ride.eventSequence,
              dispatch: exhaustedDispatch,
              ...(planned.ride.expiredAt ? { expiredAt: planned.ride.expiredAt } : {}),
            },
          },
        );
        if (modified > 0) {
          status = 'no_driver_found';
          await this.writeAudit(planned.audit);
          await this.notifyTransition(planned, companyId, rideId, now, env);
        }
      } else {
        await this.persistDispatch(ride, companyId, rideId, exhaustedDispatch);
      }
      return {
        rideId,
        companyId,
        status,
        now: now.toISOString(),
        wave: null,
        elapsedSec,
        exhausted: true,
        skipped: false,
        dispatchedOffers: [],
        activeOffers,
        expiredOffersCount,
        excluded: [],
        alreadyOfferedRiderIds: [],
        policy,
      };
    }

    const waveDef: WaveDefinition = waveResolution.wave;
    const batchSize = rideEffectiveDispatchBatchSize(policy);
    const remainingSlots = batchSize - activeOffers.length;
    if (remainingSlots <= 0) {
      const nextState: ParsedDispatchState = {
        ...dispatchState,
        wave: waveDef.wave,
        waveStartedAt: dispatchState.wave === waveDef.wave ? dispatchState.waveStartedAt : now,
        lastTickAt: now,
      };
      await this.persistDispatch(ride, companyId, rideId, { ...ride.dispatch, ...serializeDispatchState(nextState) });
      return {
        rideId,
        companyId,
        status: String(ride.status),
        now: now.toISOString(),
        wave: waveDef.wave,
        elapsedSec,
        exhausted: false,
        skipped: true,
        skipReason: 'WAVE_OFFER_ACTIVE',
        dispatchedOffers: [],
        activeOffers,
        expiredOffersCount,
        excluded: [],
        alreadyOfferedRiderIds: [],
        policy,
      };
    }

    const priorOffers = await findManyLean(this.offers, { companyId, rideId });
    const alreadyOfferedRiderIds = [
      ...new Set(priorOffers.map((offer) => String(offer.riderId || '')).filter(Boolean)),
    ];
    const preview = await this.findEligibleCandidates(ride, {
      waveDef,
      policy,
      now,
      env,
    });
    const excludedSet = new Set([
      ...dispatchState.excludedRiderIds,
      ...alreadyOfferedRiderIds,
    ]);
    const pool = preview.eligible.filter((entry) => !excludedSet.has(entry.riderId));
    const sorted = [...pool].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.riderId.localeCompare(b.riderId);
    });
    const selected = sorted.slice(0, remainingSlots);
    let slabTableSlabs: Array<{ fromRide: number; toRide: number | null; rateBps: number }> | undefined;
    if (this.commissionSlabs) {
      try {
        const table = await this.commissionSlabs.getSlabTable(
          companyId,
          now,
          ride.vehicleClass,
        );
        slabTableSlabs = table.slabs.map((tier) => ({
          fromRide: tier.fromRide,
          toRide: tier.toRide,
          rateBps: tier.rateBps,
        }));
      } catch {
        slabTableSlabs = undefined;
      }
    }
    const dispatchedOffers: any[] = [];
    for (const entry of selected) {
      const offerId = newId('ro', now);
      let todayRideNumber = 1;
      let commissionSlabConfig:
        | {
            configId?: string;
            configVersion?: number;
            slabNumber?: number;
            fromRide?: number;
            toRide?: number | null;
            rateBps: number;
            baseRateBps?: number;
            freeDayActive?: boolean;
            overrideReason?: string;
            slabs?: Array<{ fromRide: number; toRide: number | null; rateBps: number }>;
          }
        | undefined;
      if (this.commissionSlabs) {
        try {
          const resolved = await this.commissionSlabs.resolveNextTrip({
            companyId,
            riderId: entry.riderId,
            now,
            vehicleClass: ride.vehicleClass,
          });
          todayRideNumber = resolved.tripNumber;
          commissionSlabConfig = {
            ...(resolved.configId ? { configId: resolved.configId } : {}),
            ...(resolved.configVersion !== undefined ? { configVersion: resolved.configVersion } : {}),
            slabNumber: resolved.slabNumber,
            fromRide: resolved.slab.fromRide,
            toRide: resolved.slab.toRide,
            rateBps: resolved.rateBps,
            baseRateBps: resolved.baseRateBps,
            freeDayActive: resolved.freeDayActive,
            ...(resolved.overrideReason ? { overrideReason: resolved.overrideReason } : {}),
            ...(slabTableSlabs ? { slabs: slabTableSlabs } : {}),
          };
        } catch {
          commissionSlabConfig = undefined;
        }
      }
      const baseOfferSnapshot = buildRideOfferSnapshot({
        vehicleClass: String(ride.vehicleClass),
        pickup: ride.pickup,
        drop: ride.drop,
        pickupDistanceKm: entry.pickupDistanceKm,
        roadKm: Number(ride.distanceKm ?? 0),
        estimatedDurationMin: Number(ride.durationMin ?? 0),
        paymentMode: String(ride.paymentMode ?? 'online'),
        fareSubtotalPaise: Number(ride.fareSnapshot?.fareSubtotalPaise ?? 0),
        platformFeeChargePaise: Number(ride.fareSnapshot?.platformFeeChargePaise ?? 0),
        pickupCompensationPaise: Number(ride.fareSnapshot?.pickupCompensationPaise ?? 0),
        approximate: ride.approximate === true,
        todayRideNumber,
        ...(entry.commissionRateOverrideBps !== undefined
          ? { commissionRateOverrideBps: entry.commissionRateOverrideBps }
          : {}),
        ...(commissionSlabConfig ? { commissionSlabConfig } : {}),
        ...(ride.rideType === 'rental'
          ? {
              rideType: 'rental',
              ...(ride.rentalSnapshot ? { rentalSnapshot: ride.rentalSnapshot } : {}),
            }
          : {}),
      });
      const combinedOffer = combinedContext
        ? buildCombinedOfferSnapshot({
            combinedId: String(combinedContext.booking.combinedId),
            jobId: String(combinedContext.booking.jobId),
            rideId,
            status: String(combinedContext.booking.status ?? 'searching_captain'),
            parcel: combinedContext.job?.parcel,
            pricingSnapshot: combinedContext.job?.pricingSnapshot,
            rideNetEarningsPaise: Number(baseOfferSnapshot.netEarningsPaise ?? 0),
            dropAreaLabel:
              combinedContext.job?.drop?.line1 ??
              combinedContext.job?.drop?.addressLine1 ??
              baseOfferSnapshot.dropAreaLabel,
          })
        : null;
      const offerSnapshot = combinedOffer
        ? { ...baseOfferSnapshot, combined: combinedOffer }
        : baseOfferSnapshot;
      const offerDoc = {
        offerId,
        companyId,
        rideId,
        riderId: entry.riderId,
        ...(entry.vehicleId ? { vehicleId: entry.vehicleId } : {}),
        score: entry.score,
        scoreBreakdown: entry.scoreBreakdown,
        wave: waveDef.wave,
        expiresAt: computeRideOfferExpiresAt(now, policy),
        sentAt: now,
        status: 'sent',
        offerSnapshot,
        version: 0,
      };
      const created = await createDoc(this.offers, offerDoc);
      dispatchedOffers.push(created);
      if (this.backbone?.isReady?.()) {
        try {
          await this.backbone.scheduleOfferExpiry(ride, created, { now, env });
        } catch {
          /* delayed backbone is additive; existing expiry tick still covers offers */
        }
      }
      await this.writeAudit({
        companyId,
        action: 'rides.offer.sent',
        entity: 'rides.offer',
        entityId: offerId,
        after: { status: 'sent', rideId, riderId: entry.riderId, wave: waveDef.wave, expiresAt: offerDoc.expiresAt.toISOString() },
      });
      await this.notifyOfferSent({
        companyId,
        rideId,
        offerId,
        riderId: String(entry.riderId ?? ''),
        expiresAt: offerDoc.expiresAt,
        now,
        env,
      });
    }
    if (dispatchedOffers.length > 0) {
      try {
        this.metrics?.inc('rides_dispatch_offers_total', { event: 'sent' }, dispatchedOffers.length);
        const rideCreatedAt = ride.createdAt ? new Date(String(ride.createdAt)) : null;
        if (rideCreatedAt && Number.isFinite(rideCreatedAt.getTime())) {
          this.metrics?.observe(
            'rides_dispatch_time_to_first_offer_ms',
            Math.max(0, now.getTime() - rideCreatedAt.getTime()),
          );
        }
      } catch {
        /* metrics are best-effort and never block dispatch */
      }
    }

    const nextState: ParsedDispatchState = {
      ...dispatchState,
      wave: waveDef.wave,
      waveStartedAt: dispatchState.wave === waveDef.wave ? dispatchState.waveStartedAt : now,
      lastTickAt: now,
      offersIssued: dispatchState.offersIssued + dispatchedOffers.length,
    };
    const nextDispatch = {
      ...ride.dispatch,
      ...serializeDispatchState(nextState),
      zoneSnapshot: ride.dispatch?.zoneSnapshot,
    };
    await this.persistDispatch(ride, companyId, rideId, nextDispatch);

    return {
      rideId,
      companyId,
      status: String(ride.status),
      now: now.toISOString(),
      wave: waveDef.wave,
      elapsedSec,
      exhausted: false,
      skipped: dispatchedOffers.length === 0,
      ...(dispatchedOffers.length === 0 ? { skipReason: 'NO_ELIGIBLE_CANDIDATES' } : {}),
      dispatchedOffers,
      activeOffers: [...activeOffers, ...dispatchedOffers],
      expiredOffersCount,
      excluded: preview.excluded,
      alreadyOfferedRiderIds,
      policy,
    };
  }

  private async persistDispatch(
    ride: any,
    companyId: string,
    rideId: string,
    dispatch: Record<string, any>,
  ): Promise<void> {
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: 'searching_driver', version: currentVersion },
      { $set: { dispatch }, $inc: { version: 1 } },
    );
    if (modified === 0) {
      // Version changed concurrently (e.g. accept/cancel); do not overwrite.
      this.logger.debug(`dispatch metadata update skipped for ride ${rideId} (version conflict)`);
    }
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort in unit harnesses */
    }
  }

  // -------------------------------------------------------------------------
  // Phase 2.4 - offer expiry timer, re-wave, silent re-match
  // -------------------------------------------------------------------------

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
        /* Redis presence is additive; dispatch DB release remains authoritative */
      }
    }
  }

  private async cancelOpenOffers(
    companyId: string,
    rideId: string,
    reason: string,
    now: Date,
  ): Promise<number> {
    return updateManyModel(
      this.offers,
      { companyId, rideId, status: 'sent' },
      {
        $set: { status: 'cancelled', cancelledAt: now, cancelReason: reason },
        $inc: { version: 1 },
      },
    );
  }

  /** Expire sent offers whose server-clock TTL lapsed; optionally re-wave rides. */
  async expireDueOffers(input: RideExpireOffersInput = {}): Promise<RideExpireOffersResult> {
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const filter: Record<string, any> = {
      status: 'sent',
      expiresAt: { $lte: now },
      ...(input.companyId ? { companyId: String(input.companyId).trim() } : {}),
      ...(input.rideId ? { rideId: String(input.rideId).trim() } : {}),
    };
    const due = await findManyLean(this.offers, filter);
    if (due.length === 0) {
      return { now: now.toISOString(), expiredCount: 0, expiredOfferIds: [], rideIds: [], rewaves: [] };
    }
    const offerIds = due.map((offer) => String(offer.offerId)).filter(Boolean);
    const expiredCount = await updateManyModel(
      this.offers,
      { ...filter, offerId: { $in: offerIds } },
      { $set: { status: 'expired', expiredAt: now }, $inc: { version: 1 } },
    );
    if (expiredCount > 0) {
      this.metrics?.inc('rides_dispatch_offers_total', { event: 'expired' }, expiredCount);
    }
    for (const offer of due) {
      await this.writeAudit({
        companyId: offer.companyId,
        action: 'rides.offer.expired',
        entity: 'rides.offer',
        entityId: offer.offerId,
        before: { status: 'sent' },
        after: { status: 'expired', rideId: offer.rideId, riderId: offer.riderId, expiredAt: now.toISOString() },
      });
      await this.notifyOfferCancelled({
        companyId: String(offer.companyId ?? ''),
        rideId: String(offer.rideId ?? ''),
        offerId: String(offer.offerId ?? ''),
        riderId: String(offer.riderId ?? ''),
        now,
        env,
      });
    }
    const ridePairs = new Map<string, { companyId: string; rideId: string }>();
    for (const offer of due) {
      const companyId = String(offer.companyId || '').trim();
      const rideId = String(offer.rideId || '').trim();
      if (companyId && rideId) ridePairs.set(`${companyId}:${rideId}`, { companyId, rideId });
    }
    const rewaves: RideExpiryRewaveSummary[] = [];
    if (input.triggerRewave !== false && resolveRideRewaveOnExpiry(env)) {
      for (const pair of ridePairs.values()) {
        try {
          const result = await this.advanceDispatch({
            companyId: pair.companyId,
            rideId: pair.rideId,
            now,
            env,
            actor: { type: 'dispatch', role: 'system' },
          });
          rewaves.push({
            rideId: pair.rideId,
            companyId: pair.companyId,
            status: result.status,
            wave: result.wave,
            dispatchedCount: result.dispatchedOffers.length,
            skipped: result.skipped,
            ...(result.skipReason ? { skipReason: result.skipReason } : {}),
            exhausted: result.exhausted,
          });
        } catch {
          /* expired evidence is already persisted; re-wave retries on the next tick */
        }
      }
    }
    return {
      now: now.toISOString(),
      expiredCount: expiredCount || due.length,
      expiredOfferIds: offerIds,
      rideIds: [...ridePairs.values()].map((pair) => pair.rideId),
      rewaves,
    };
  }

  private async stallEvidenceForRide(
    ride: any,
    now: Date,
    policy: RideStallRematchPolicy,
  ): Promise<ReturnType<typeof evaluateRideDriverStall>> {
    const riderId = String(ride.assignment?.riderId || '').trim();
    let driverLocation: any = null;
    if (this.availabilities && riderId) {
      const row = await findOneLean(this.availabilities, {
        companyId: String(ride.companyId),
        riderId,
      });
      if (row) {
        const coords = coordinatesOf(row);
        driverLocation = {
          capturedAt: row.lastLocationAt ?? row.lastHeartbeatAt ?? null,
          ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
          stale: row.stale === true,
          movingTowardPickup:
            row.movingTowardPickup === true || ride.trip?.movingTowardPickup === true,
        };
      }
    }
    return evaluateRideDriverStall({
      status: String(ride.status),
      assignedAt: ride.assignedAt ?? ride.assignment?.acceptedAt ?? ride.assignment?.assignedAt,
      driverLocation,
      silentRematchCount: ride.dispatch?.silentRematchCount ?? 0,
      now,
      policy,
    });
  }

  /** Scan active pre-pickup rides for stalled assigned drivers. */
  async scanStalledAssignments(input: {
    now?: Date;
    env?: NodeJS.ProcessEnv;
    companyId?: string;
    limit?: number;
  } = {}): Promise<RideStalledAssignment[]> {
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveRideStallRematchPolicy(env);
    if (!policy.enabled) return [];
    const rows = await findManyLean(
      this.rides,
      {
        status: { $in: ['driver_assigned', 'en_route_pickup'] },
        ...(input.companyId ? { companyId: String(input.companyId).trim() } : {}),
      },
      undefined,
      { limit: Math.min(500, Math.max(1, Math.trunc(Number(input.limit) || 200))) },
    );
    const stalled: RideStalledAssignment[] = [];
    for (const ride of rows) {
      const riderId = String(ride.assignment?.riderId || '').trim();
      if (!riderId) continue;
      const evaluation = await this.stallEvidenceForRide(ride, now, policy);
      if (!evaluation.stalled) continue;
      stalled.push({
        companyId: String(ride.companyId),
        rideId: String(ride.rideId),
        riderId,
        ...(ride.assignment?.assignmentId ? { assignmentId: String(ride.assignment.assignmentId) } : {}),
        elapsedSeconds: evaluation.elapsedSeconds,
        reason: evaluation.reason,
        silentRematchCount: evaluation.silentRematchCount,
      });
    }
    return stalled;
  }

  /**
   * Silent re-match: an accepted driver stalls before pickup. Ends the active
   * assignment with lease revoke, keeps the locked fare immutable, excludes the
   * stalled driver and restarts dispatch (configurable + attempt-capped).
   */
  async silentRematch(input: RideSilentRematchInput): Promise<RideSilentRematchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('silent rematch input is required');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const rideId = String(input.rideId || '').trim();
    if (!rideId) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, {
      rideId,
      ...(input.companyId ? { companyId: String(input.companyId).trim() } : {}),
    });
    if (!ride) {
      return { rematched: false, skipped: true, skipReason: 'RIDE_NOT_FOUND', rideId, dispatchedOffers: [] };
    }
    const companyId = String(ride.companyId);
    if (!['driver_assigned', 'en_route_pickup'].includes(String(ride.status))) {
      return {
        rematched: false,
        skipped: true,
        skipReason: 'NOT_PRE_PICKUP',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }
    const policy = resolveRideStallRematchPolicy(env);
    if (!policy.enabled) {
      return {
        rematched: false,
        skipped: true,
        skipReason: 'STALL_REMATCH_DISABLED',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }
    const currentRematches = Math.max(0, Math.trunc(Number(ride.dispatch?.silentRematchCount) || 0));
    if (currentRematches >= policy.maxRematches) {
      return {
        rematched: false,
        skipped: true,
        skipReason: 'MAX_REMATCHES_REACHED',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }
    if (input.force !== true) {
      const evaluation = await this.stallEvidenceForRide(ride, now, policy);
      if (!evaluation.stalled) {
        return {
          rematched: false,
          skipped: true,
          skipReason: evaluation.reason,
          rideId,
          companyId,
          dispatchedOffers: [],
        };
      }
    }

    const activeAssignment = await findOneLean(this.assignments, { companyId, rideId, isActive: true });
    const previousRiderId = String(
      activeAssignment?.riderId ?? ride.assignment?.riderId ?? '',
    ).trim();
    const previousAssignmentId =
      String(activeAssignment?.assignmentId ?? ride.assignment?.assignmentId ?? '').trim() || undefined;
    const dispatchState = parseDispatchState(ride.dispatch, now);
    const nextDispatch = {
      ...ride.dispatch,
      ...serializeDispatchState({
        ...dispatchState,
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: 0,
        redispatchCount: dispatchState.redispatchCount + 1,
        excludedRiderIds: [
          ...new Set([
            ...dispatchState.excludedRiderIds,
            ...(previousRiderId ? [previousRiderId] : []),
          ]),
        ],
      }),
      zoneSnapshot: ride.dispatch?.zoneSnapshot,
      silentRematchCount: currentRematches + 1,
      lastSilentRematchAt: now,
      lastSilentRematchReason: input.reasonCode ?? 'DRIVER_STALLED',
    };
    const actor = normalizeRideDispatchActor(input.actor ?? { type: 'dispatch', role: 'system' });
    const reasonCode = input.reasonCode ?? 'DRIVER_STALLED';
    const note = input.note ?? 'Accepted driver stalled before pickup; silent re-match keeps locked fare';

    const first = planRideTransition({
      ride,
      to: 'cancelled_by_driver',
      actor,
      reasonCode,
      note,
      now,
    });
    const second = planRideTransition({
      ride: first.ride,
      to: 'searching_driver',
      actor,
      reasonCode,
      note,
      patch: { dispatch: nextDispatch, assignment: {}, assignedAt: undefined, cancelledAt: undefined },
      now,
    });
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: ride.status, version: currentVersion },
      {
        $set: buildRideTransitionSet(second, { dispatch: nextDispatch }),
        $unset: { assignedAt: 1, cancelledAt: 1 },
      },
    );
    if (modified === 0) {
      return {
        rematched: false,
        skipped: true,
        skipReason: 'RIDE_CHANGED',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }

    const ended = await updateManyModel(
      this.assignments,
      { companyId, rideId, isActive: true },
      {
        $set: {
          status: 'reassigned',
          isActive: false,
          endedAt: now,
          leaseRevokedAt: now,
          leaseRevokeReason: reasonCode,
          reassignmentReason: reasonCode,
        },
        $inc: { version: 1 },
      },
    );
    await this.cancelOpenOffers(companyId, rideId, reasonCode, now);
    await this.releaseRiderAvailability(companyId, previousRiderId, rideId, previousAssignmentId);
    await this.writeAudit(first.audit);
    await this.writeAudit(second.audit);
    await this.writeAudit({
      companyId,
      actorId: actor.id,
      action: 'rides.ride.silent_rematch',
      entity: 'rides.ride',
      entityId: rideId,
      before: {
        status: ride.status,
        riderId: previousRiderId || null,
        assignmentId: previousAssignmentId ?? null,
        version: currentVersion,
      },
      after: {
        status: 'searching_driver',
        version: second.ride.version,
        previousRiderId: previousRiderId || null,
        previousAssignmentId: previousAssignmentId ?? null,
        assignmentReleased: ended > 0,
        silentRematchCount: currentRematches + 1,
        reasonCode,
        fareLocked: true,
        totalChargePaise: Number(ride.fareSnapshot?.totalChargePaise ?? 0),
      },
    });

    let dispatchResult: RideDispatchResult | null = null;
    try {
      dispatchResult = await this.advanceDispatch({
        companyId,
        rideId,
        now,
        env,
        actor,
      });
    } catch {
      dispatchResult = null;
    }
    return {
      rematched: true,
      skipped: false,
      rideId,
      companyId,
      ...(previousRiderId ? { previousRiderId } : {}),
      ...(previousAssignmentId ? { previousAssignmentId } : {}),
      ride: second.ride,
      dispatchedOffers: dispatchResult?.dispatchedOffers ?? [],
      dispatch: dispatchResult,
    };
  }

  /**
   * Reopen a cancelled/no-driver ride for a fresh wave search (driver cancel
   * re-match). Keeps the locked fare; excludes previous drivers; resets waves.
   */
  async reopenForRematch(input: RideReopenForRematchInput): Promise<RideReopenForRematchResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('reopen input is required');
    const companyId = cleanId(String(input.companyId ?? ''), 'companyId');
    const rideId = cleanId(String(input.rideId ?? ''), 'rideId');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      return { reopened: false, skipped: true, skipReason: 'RIDE_NOT_FOUND', rideId, companyId, dispatchedOffers: [] };
    }
    if (!['cancelled_by_driver', 'no_driver_found'].includes(String(ride.status))) {
      return {
        reopened: false,
        skipped: true,
        skipReason: 'RIDE_NOT_REOPENABLE',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }
    const previousRiderId = String(ride.assignment?.riderId ?? '').trim();
    const dispatchState = parseDispatchState(ride.dispatch, now);
    const nextDispatch = {
      ...ride.dispatch,
      ...serializeDispatchState({
        ...dispatchState,
        startedAt: now,
        lastTickAt: now,
        wave: 1,
        waveStartedAt: now,
        offersIssued: 0,
        redispatchCount: dispatchState.redispatchCount + 1,
        excludedRiderIds: [
          ...new Set([
            ...dispatchState.excludedRiderIds,
            ...(input.excludeRiderIds ?? []).map(String).filter(Boolean),
            ...(previousRiderId ? [previousRiderId] : []),
          ]),
        ],
      }),
      zoneSnapshot: ride.dispatch?.zoneSnapshot,
      lastRematchAt: now,
      lastRematchReason: input.reasonCode ?? 'DRIVER_CANCELLED_REMATCH',
    };
    const actor = normalizeRideDispatchActor(input.actor ?? { type: 'dispatch', role: 'system' });
    const reasonCode = input.reasonCode ?? 'DRIVER_CANCELLED_REMATCH';
    const planned = planRideTransition({
      ride,
      to: 'searching_driver',
      actor,
      reasonCode,
      note: input.note ?? 'Re-opening ride search after driver cancellation',
      patch: { dispatch: nextDispatch, assignment: {}, assignedAt: undefined, cancelledAt: undefined },
      now,
    });
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: ride.status, version: currentVersion },
      {
        $set: buildRideTransitionSet(planned, { dispatch: nextDispatch }),
        $unset: { assignedAt: 1, cancelledAt: 1 },
      },
    );
    if (modified === 0) {
      return {
        reopened: false,
        skipped: true,
        skipReason: 'RIDE_CHANGED',
        rideId,
        companyId,
        dispatchedOffers: [],
      };
    }
    await this.cancelOpenOffers(companyId, rideId, reasonCode, now);
    if (previousRiderId) {
      await this.releaseRiderAvailability(companyId, previousRiderId, rideId);
    }
    await this.writeAudit(planned.audit);
    let dispatchResult: RideDispatchResult | null = null;
    try {
      dispatchResult = await this.advanceDispatch({ companyId, rideId, now, env, actor });
    } catch {
      dispatchResult = null;
    }
    return {
      reopened: true,
      skipped: false,
      rideId,
      companyId,
      ride: planned.ride,
      dispatchedOffers: dispatchResult?.dispatchedOffers ?? [],
      dispatch: dispatchResult,
    };
  }

  /**
   * One lifecycle tick: expire lapsed offers + re-wave, advance searching
   * rides through waves/exhaustion, and silently re-match stalled drivers.
   */
  async tick(input: RideDispatchTickInput = {}): Promise<RideDispatchTickResult> {
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveRideDispatchPolicy(env, {});
    const stallPolicy = resolveRideStallRematchPolicy(env);
    const companyFilter = input.companyId ? { companyId: String(input.companyId).trim() } : {};
    const expiration =
      input.expireOffers === false
        ? { expiredCount: 0, rewaves: [], rideIds: [] as string[] }
        : await this.expireDueOffers({ now, env, ...companyFilter });
    const handledRideIds = new Set(
      (expiration.rewaves ?? []).map((entry) => `${entry.companyId}:${entry.rideId}`),
    );

    const searchRows = await findManyLean(
      this.rides,
      { status: 'searching_driver', ...companyFilter },
      undefined,
      { limit: Math.min(500, Math.max(1, Math.trunc(Number(input.limit) || 100))) },
    );
    const searchAdvances: RideDispatchTickResult['searchAdvances'] = [];
    for (const ride of searchRows) {
      const key = `${ride.companyId}:${ride.rideId}`;
      if (handledRideIds.has(key)) continue;
      try {
        const result = await this.advanceDispatch({
          companyId: String(ride.companyId),
          rideId: String(ride.rideId),
          now,
          env,
        });
        searchAdvances.push({
          rideId: String(ride.rideId),
          companyId: String(ride.companyId),
          status: result.status,
          wave: result.wave,
          skipped: result.skipped,
          ...(result.skipReason ? { skipReason: result.skipReason } : {}),
          dispatchedCount: result.dispatchedOffers.length,
          exhausted: result.exhausted,
        });
      } catch {
        /* tick continues; next tick retries */
      }
    }

    const stalled = input.scanStalls === false
      ? []
      : await this.scanStalledAssignments({ now, env, ...companyFilter });
    const silentRematches: RideDispatchTickResult['silentRematches'] = [];
    for (const entry of stalled) {
      const result = await this.silentRematch({
        rideId: entry.rideId,
        companyId: entry.companyId,
        now,
        env,
        force: true,
      });
      silentRematches.push({
        rideId: entry.rideId,
        rematched: result.rematched,
        skipped: result.skipped,
        ...(result.skipReason ? { skipReason: result.skipReason } : {}),
        dispatchedCount: result.dispatchedOffers.length,
        ...(result.previousRiderId ? { previousRiderId: result.previousRiderId } : {}),
      });
    }

    return {
      now: now.toISOString(),
      expiredOffersCount: expiration.expiredCount,
      rewavedExpiredRideCount: expiration.rewaves?.length ?? 0,
      searchAdvances,
      stalledRideIds: stalled.map((entry) => entry.rideId),
      silentRematches,
      policy,
      stallPolicy,
    };
  }

  /**
   * Phase 8.1: load candidates from Redis GEO/H3 presence + cached eligibility
   * projections first. Falls back to the original Mongo H3 query when Redis is
   * unavailable/errors, has no hot presence rows (cold cache), or no presence
   * service is wired.
   */
  private async loadCandidateSources(
    ride: any,
    options: {
      waveDef: WaveDefinition;
      policy: WaveDispatchPolicy;
      now: Date;
      env: NodeJS.ProcessEnv;
    },
    companyId: string,
    pickup: LatLngPoint,
    heartbeatMaxAgeSec: number,
  ): Promise<RideDispatchCandidateSource[]> {
    // Rental rides require authoritative Mongo `acceptsHourlyRentals` opt-in.
    if (this.presence?.isReady?.() && String(ride?.rideType || 'standard') !== 'rental') {
      try {
        const hot = await this.presence.getCandidates(
          companyId,
          pickup,
          options.waveDef.radiusKm,
          options.now,
          { heartbeatMaxAgeSec, env: options.env },
        );
        if (hot && hot.length > 0) {
          const sources: RideDispatchCandidateSource[] = [];
          for (const entry of hot) {
            const presence = entry.presence;
            const riderId = String(presence.riderId || '').trim();
            if (!riderId) continue;
            let projection = entry.projection;
            if (!projection) {
              projection = await this.presence.ensureEligibilityProjection(companyId, riderId, {
                env: options.env,
                now: options.now,
              });
            }
            if (!projection) {
              sources.push({
                riderId,
                rider: null,
                availability: null,
                location: null,
                vehicle: null,
                earningsModel: 'commission',
                commissionModeActive: false,
                compliance: {},
                activeRideCount: 0,
                pickupDistanceKm: entry.distanceKm ?? null,
              });
              continue;
            }
            const candidate = buildRideEligibilityCandidateFromPresence(
              presence,
              projection,
              entry.distanceKm ?? null,
            );
            const compliance = projection.candidate.compliance ?? {};
            const overrideNormalized =
              compliance.slabOverrideRateBps !== undefined
                ? normalizeSlabOverrideRateBps(compliance.slabOverrideRateBps)
                : undefined;
            sources.push({
              riderId,
              rider: candidate.rider ?? null,
              availability: {
                ...(candidate.availability ?? {}),
                ...(presence.activeJobId ? { activeJobId: presence.activeJobId } : {}),
                ...(presence.activeAssignmentId
                  ? { activeAssignmentId: presence.activeAssignmentId }
                  : {}),
                ...(presence.since ? { since: presence.since } : {}),
              },
              location: candidate.location ?? null,
              vehicle: candidate.vehicle ?? null,
              documents: candidate.documents,
              subscription: candidate.subscription ?? null,
              earningsModel: String(candidate.earningsModel ?? 'commission'),
              commissionModeActive: candidate.commissionModeActive !== false,
              compliance,
              activeRideCount: Number(candidate.activeRideCount ?? 0),
              pickupDistanceKm: candidate.distanceToPickupKm ?? null,
              ...(overrideNormalized !== undefined
                ? { commissionRateOverrideBps: overrideNormalized }
                : {}),
            });
          }
          return sources;
        }
      } catch {
        /* hot path errors fall through to the Mongo query below */
      }
    }
    if (!this.availabilities) return [];
    const bucket = buildH3CandidateFilter({
      companyId,
      pickupLocation: pickup,
      radiusKm: options.waveDef.radiusKm,
      now: options.now,
      heartbeatMaxAgeSec,
      allowBatching: false,
      openStatuses: ['ONLINE', 'IDLE'],
      batchingStatuses: ['ONLINE', 'IDLE'],
      fields: {
        status: 'status',
        acceptingJobs: 'acceptingJobs',
        heartbeat: 'lastHeartbeatAt',
        h3: 'h3r9',
        acceptingJobsValue: true,
      },
      h3Resolution: 9,
    });
    const availabilityRows = await findManyLean(this.availabilities, bucket.filter);
    const sources: RideDispatchCandidateSource[] = [];
    for (const availability of availabilityRows) {
      const riderId = String(availability.riderId || '').trim();
      if (!riderId) continue;
      const rider = this.riders
        ? await findOneLean(this.riders, { companyId, riderId })
        : null;
      if (!rider) {
        sources.push({
          riderId,
          rider: null,
          availability: null,
          location: null,
          vehicle: null,
          earningsModel: 'commission',
          commissionModeActive: false,
          compliance: {},
          activeRideCount: 0,
          pickupDistanceKm: null,
        });
        continue;
      }
      const vehicleRows = this.vehicles
        ? await findManyLean(this.vehicles, { companyId, riderId })
        : [];
      const activeVehicle =
        vehicleRows.find((row) => String(row.vehicleId) === String(rider.activeVehicleId ?? '')) ??
        vehicleRows.find((row) => String(row.status ?? 'active') === 'active') ??
        vehicleRows[0] ??
        null;
      const documentRows = this.documents
        ? await findManyLean(this.documents, { companyId, riderId })
        : undefined;
      const subscription = this.subscriptions
        ? await findOneLean(this.subscriptions, { companyId, riderId })
        : null;
      const complianceRow = this.compliance
        ? await findOneLean(this.compliance, { companyId, riderId })
        : null;
      const location = coordinatesOf(availability);
      const pickupDistanceKm =
        location && pickup ? Math.round(haversineKm(location, pickup) * 100) / 100 : null;
      const earningsModel = String(
        rider.rideEarningsModel ?? rider.earningsModel ?? 'commission',
      ).toLowerCase();
      const vehicleClass = String(activeVehicle?.vehicleClass ?? '').trim().toUpperCase();
      const normalizedOverride = normalizeSlabOverrideRateBps(complianceRow?.slabOverrideRateBps);
      sources.push({
        riderId,
        rider: {
          riderId: String(rider.riderId ?? riderId),
          companyId: rider.companyId,
          status: rider.status,
          kycStatus: rider.kycStatus,
          documentsVerified: rider.documentsVerified === true,
          documentsExpireAt: rider.documentsExpireAt,
          suspended: rider.suspended === true,
          suspendedUntil: rider.suspendedUntil,
          suspensionReason: rider.suspensionReason,
          supportBlocked: rider.supportBlocked === true,
          cooldownUntil: rider.cooldownUntil,
          penaltyHoldUntil: rider.penaltyHoldUntil,
          rating: rider.rating,
          acceptanceRate: rider.acceptanceRate,
          completedJobs: rider.completedJobs,
          priorityDispatchWeight: rider.priorityDispatchWeight,
          lastJobCompletedAt: rider.lastJobCompletedAt,
          recentCancellations: rider.recentCancellations,
          activeWarnings: rider.activeWarnings,
        },
        availability: {
          status: String(availability.status ?? 'OFFLINE').toUpperCase(),
          acceptingJobs: availability.acceptingJobs === true,
          acceptsHourlyRentals: availability.acceptsHourlyRentals === true,
          lastHeartbeatAt: availability.lastHeartbeatAt,
          stale: availability.stale === true,
          ...(availability.since ? { since: availability.since } : {}),
          ...(availability.activeJobId
            ? { activeJobId: String(availability.activeJobId) }
            : {}),
          ...(availability.activeAssignmentId
            ? { activeAssignmentId: String(availability.activeAssignmentId) }
            : {}),
        },
        location: location
          ? {
              lat: location.lat,
              lng: location.lng,
              accuracyM: availability.accuracyM,
              capturedAt: availability.lastLocationAt ?? availability.lastHeartbeatAt,
              mocked: availability.mockLocationFlagged === true || availability.mocked === true,
              spoofed: availability.spoofed === true,
            }
          : null,
        vehicle: activeVehicle
          ? {
              vehicleId: activeVehicle.vehicleId,
              companyId: activeVehicle.companyId,
              active:
                activeVehicle.active !== false && String(activeVehicle.status ?? 'active') === 'active',
              vehicleClass,
              seats: activeVehicle.seats,
              isAC: activeVehicle.isAC === true || activeVehicle.ac === true,
              documentsVerified: activeVehicle.documentsVerified === true,
            }
          : null,
        documents: Array.isArray(documentRows)
          ? documentRows.map((doc) => ({
              documentId: doc.documentId,
              type: doc.type,
              status: doc.status,
              expiresAt: doc.expiresAt,
              vehicleId: doc.vehicleId,
              companyId: doc.companyId ?? companyId,
            }))
          : undefined,
        subscription: subscription
          ? {
              companyId: subscription.companyId,
              status: subscription.status,
              startsAt: subscription.startsAt,
              endsAt: subscription.endsAt,
              graceEndsAt: subscription.graceEndsAt,
              zoneIds: subscription.zoneIds,
              vehicleClasses: (subscription.vehicleClasses ?? []).map((entry: any) =>
                String(entry || '').trim().toUpperCase(),
              ),
            }
          : null,
        earningsModel,
        commissionModeActive: rider.commissionModeActive !== false,
        compliance: {
          paymentPolicy: complianceRow?.paymentPolicy ?? 'standard',
          ...(complianceRow?.rollingPaymentPolicy
            ? { rollingPaymentPolicy: complianceRow.rollingPaymentPolicy }
            : {}),
          onlineOnlyOverride: complianceRow?.onlineOnlyOverride === true,
          ...(normalizedOverride !== undefined
            ? { slabOverrideRateBps: normalizedOverride }
            : {}),
          onlineSharePct: Number(complianceRow?.onlineSharePct ?? 0),
          rollingWindowRides: Number(complianceRow?.rollingWindowRides ?? 0),
          duesPaise: Number(complianceRow?.duesPaise ?? 0),
          blocked: complianceRow?.blocked === true,
          ...(complianceRow?.blockReason ? { blockReason: complianceRow.blockReason } : {}),
          ...(complianceRow?.cooldownUntil ? { cooldownUntil: complianceRow.cooldownUntil } : {}),
          ...(complianceRow?.cooldownReason
            ? { cooldownReason: complianceRow.cooldownReason }
            : {}),
          ...(complianceRow?.duesCaps ? { caps: complianceRow.duesCaps } : {}),
        },
        activeRideCount:
          availability.activeJobId ||
          availability.activeAssignmentId ||
          String(availability.status) === 'BUSY'
            ? 1
            : 0,
        pickupDistanceKm,
        ...(normalizedOverride !== undefined
          ? { commissionRateOverrideBps: normalizedOverride }
          : {}),
      });
    }
    return sources;
  }

  /**
   * Load H3 candidate availability buckets (Redis hot path when ready, Mongo
   * fallback otherwise) and evaluate the pure ride eligibility gate for each
   * candidate. Fails closed when no availability/presence source is wired.
   */
  async findEligibleCandidates(
    ride: any,
    options: {
      waveDef: WaveDefinition;
      policy: WaveDispatchPolicy;
      now: Date;
      env: NodeJS.ProcessEnv;
    },
  ): Promise<RideCandidatePreview> {
    if (!this.availabilities && !this.presence?.isReady?.()) {
      return { eligible: [], excluded: [], evaluatedCount: 0 };
    }
    const companyId = String(ride.companyId || '').trim();
    const pickup = extractLatLngPoint(ride.pickup);
    if (!companyId || !pickup) return { eligible: [], excluded: [], evaluatedCount: 0 };
    const heartbeatMaxAgeSec = resolveRideHeartbeatMaxAgeSeconds(options.env);
    const zoneSnapshot =
      ride.dispatch?.zoneSnapshot && typeof ride.dispatch.zoneSnapshot === 'object'
        ? ride.dispatch.zoneSnapshot
        : {};
    const waveLimits = {
      [options.waveDef.wave]: {
        maxDistanceKm: options.waveDef.radiusKm,
        maxEtaMin: options.waveDef.maxEtaMin,
      },
    };
    const eligible: RideEligibleCandidate[] = [];
    const excluded: Array<{ riderId: string; reasonCodes: string[] }> = [];
    const sources = await this.loadCandidateSources(
      ride,
      options,
      companyId,
      pickup,
      heartbeatMaxAgeSec,
    );

    for (const source of sources) {
      const { riderId, rider } = source;
      if (!rider) {
        excluded.push({ riderId, reasonCodes: ['RIDER_NOT_FOUND'] });
        continue;
      }
      const availability = source.availability ?? {};
      if (String(ride?.rideType || 'standard') === 'rental' && availability.acceptsHourlyRentals !== true) {
        excluded.push({ riderId, reasonCodes: ['RENTAL_NOT_OPTED_IN'] });
        continue;
      }
      const location = source.location;
      const activeVehicle = source.vehicle;
      const pickupDistanceKm = source.pickupDistanceKm;
      const preferredRadiusKm = Number((availability as any).preferredPickupRadiusKm);
      if (
        Number.isFinite(preferredRadiusKm) &&
        preferredRadiusKm > 0 &&
        Number.isFinite(pickupDistanceKm) &&
        pickupDistanceKm > preferredRadiusKm
      ) {
        excluded.push({ riderId, reasonCodes: ['OUTSIDE_CAPTAIN_RADAR_RADIUS'] });
        continue;
      }
      const rideDistanceKm = Number(
        ride?.route?.distanceKm ?? ride?.estimatedDistanceKm ?? ride?.distanceKm ?? NaN,
      );
      const minTripKm = Number((availability as any).minTripKm);
      const maxTripKm = Number((availability as any).maxTripKm);
      if (Number.isFinite(rideDistanceKm) && rideDistanceKm > 0) {
        if (Number.isFinite(minTripKm) && minTripKm > 0 && rideDistanceKm < minTripKm) {
          excluded.push({ riderId, reasonCodes: ['OUTSIDE_TRIP_DISTANCE_PREF'] });
          continue;
        }
        if (Number.isFinite(maxTripKm) && maxTripKm > 0 && rideDistanceKm > maxTripKm) {
          excluded.push({ riderId, reasonCodes: ['OUTSIDE_TRIP_DISTANCE_PREF'] });
          continue;
        }
      }
      const candidate: RideEligibilityCandidate = {
        rider: {
          riderId: String(rider.riderId ?? riderId),
          companyId: rider.companyId,
          status: rider.status,
          kycStatus: rider.kycStatus,
          documentsVerified: rider.documentsVerified === true,
          documentsExpireAt: rider.documentsExpireAt,
          suspended: rider.suspended === true,
          suspendedUntil: rider.suspendedUntil,
          suspensionReason: rider.suspensionReason,
          supportBlocked: rider.supportBlocked === true,
          cooldownUntil: rider.cooldownUntil,
          penaltyHoldUntil: rider.penaltyHoldUntil,
        },
        availability: {
          status: String(availability.status ?? 'OFFLINE').toUpperCase(),
          acceptingJobs: availability.acceptingJobs === true,
          acceptsHourlyRentals: availability.acceptsHourlyRentals === true,
          lastHeartbeatAt: availability.lastHeartbeatAt,
          stale: availability.stale === true,
        },
        location: location
          ? {
              lat: location.lat,
              lng: location.lng,
              accuracyM: location.accuracyM,
              capturedAt: location.capturedAt,
              mocked: location.mocked === true,
              spoofed: location.spoofed === true,
            }
          : null,
        vehicle: activeVehicle ? { ...activeVehicle } : null,
        documents: source.documents,
        subscription: source.subscription ?? null,
        earningsModel: source.earningsModel,
        commissionModeActive: source.commissionModeActive,
        compliance: source.compliance,
        activeRideCount: source.activeRideCount,
        distanceToPickupKm: pickupDistanceKm,
        // No ETAs are fabricated; wave ETA limit only applies when routing provides real ETA.
        etaToPickupMin: null,
      };
      const eligibility = evaluateRideRiderEligibility(
        candidate,
        {
          rideId: String(ride.rideId),
          companyId,
          zoneId: String(ride.zoneId),
          vehicleClass: String(ride.vehicleClass) as RideVehicleClass,
          paymentMode: String(ride.paymentMode ?? 'online'),
          zoneActive: zoneSnapshot.active !== false,
          zoneEnabledVehicleClasses: Array.isArray(zoneSnapshot.enabledVehicleClasses)
            ? zoneSnapshot.enabledVehicleClasses
            : null,
          zonePermitFlags:
            zoneSnapshot.permitFlags && typeof zoneSnapshot.permitFlags === 'object'
              ? zoneSnapshot.permitFlags
              : {},
          requiresAc: ride.dispatch?.requiresAc === true,
          wave: options.waveDef.wave,
        },
        {
          now: options.now,
          heartbeatMaxAgeSec,
          waveLimits,
        },
      );
      if (!eligibility.eligible) {
        excluded.push({ riderId, reasonCodes: [...eligibility.reasonCodes] });
        continue;
      }
      const since = asDate(rider.lastJobCompletedAt) ?? asDate(availability.since);
      const idleMinutes = since ? Math.max(0, (options.now.getTime() - since.getTime()) / 60000) : 0;
      const scoreBreakdown = scoreRideCandidate({
        pickupDistanceKm,
        waveRadiusKm: options.waveDef.radiusKm,
        rating: rider.rating,
        acceptanceRate: rider.acceptanceRate,
        completedJobs: rider.completedJobs,
        priorityDispatchWeight: rider.priorityDispatchWeight,
        idleMinutes,
        recentCancellations: rider.recentCancellations,
        activeWarnings: rider.activeWarnings,
        staleLocation: availability.stale === true,
      });
      eligible.push({
        riderId,
        ...(activeVehicle?.vehicleId ? { vehicleId: String(activeVehicle.vehicleId) } : {}),
        pickupDistanceKm,
        score: scoreBreakdown.score,
        scoreBreakdown,
        eligibility,
        candidate,
        ...(source.commissionRateOverrideBps !== undefined
          ? { commissionRateOverrideBps: source.commissionRateOverrideBps }
          : {}),
      });
    }

    if (eligible.length === 0 && excluded.length > 0) {
      this.logger.warn(
        `Ride ${String(ride.rideId)} wave ${options.waveDef.wave} excluded ${excluded.length} candidate(s) (class=${String(ride.vehicleClass)} zone=${String(ride.zoneId)}): ${JSON.stringify(excluded.slice(0, 5))}`,
      );
    }

    return { eligible, excluded, evaluatedCount: sources.length };
  }

  private async notifyTransition(
    planned: any,
    companyId: string,
    rideId: string,
    now: Date,
    env?: NodeJS.ProcessEnv,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const toStatus = String(planned?.ride?.status ?? '').trim();
      const seq = Number(planned?.event?.seq ?? planned?.ride?.eventSequence ?? 0) || 1;
      if (!toStatus) return;
      await this.notifications.dispatchRideTransition({
        companyId,
        rideId,
        seq,
        toStatus,
        now,
        env,
      });
    } catch (error: any) {
      this.logger.warn(`ride transition notification skipped: ${error?.message || error}`);
    }
  }

  private async notifyOfferSent(input: {
    companyId: string;
    rideId: string;
    offerId: string;
    riderId: string;
    expiresAt?: Date | string;
    now: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<void> {
    if (!this.notifications) return;
    try {
      await this.notifications.dispatchCaptainOffer(input);
    } catch (error: any) {
      this.logger.warn(`ride offer push skipped: ${error?.message || error}`);
    }
  }

  private async notifyOfferCancelled(input: {
    companyId: string;
    rideId: string;
    offerId: string;
    riderId: string;
    now: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<void> {
    if (!this.notifications) return;
    if (!input.companyId || !input.rideId || !input.offerId || !input.riderId) return;
    try {
      await this.notifications.dispatchOfferCancelled(input);
    } catch (error: any) {
      this.logger.warn(`ride offer cancelled notice skipped: ${error?.message || error}`);
    }
  }
}
