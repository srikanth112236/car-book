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
import { evaluateRideRiderEligibility, type RideEligibilityCandidate, type RideEligibilityResult } from './ride-eligibility';
import type { RideVehicleClass } from '../contracts/ride-domain';
import { planRideTransition } from '../rides/ride-state';
import {
  buildRideOfferSnapshot,
  computeRideOfferExpiresAt,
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
}

export interface RideCandidatePreview {
  eligible: RideEligibleCandidate[];
  excluded: Array<{ riderId: string; reasonCodes: string[] }>;
  evaluatedCount: number;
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

    // Expire open offers whose TTL lapsed on the server clock.
    let expiredOffersCount = 0;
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
    const dispatchedOffers: any[] = [];
    for (const entry of selected) {
      const offerId = newId('ro', now);
      const offerSnapshot = buildRideOfferSnapshot({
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
        todayRideNumber: 1,
      });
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
      await this.writeAudit({
        companyId,
        action: 'rides.offer.sent',
        entity: 'rides.offer',
        entityId: offerId,
        after: { status: 'sent', rideId, riderId: entry.riderId, wave: waveDef.wave, expiresAt: offerDoc.expiresAt.toISOString() },
      });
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

  /**
   * Load H3 candidate availability buckets and evaluate the pure ride
   * eligibility gate for each candidate. Fails closed when availability model
   * is not wired.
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
    if (!this.availabilities) return { eligible: [], excluded: [], evaluatedCount: 0 };
    const companyId = String(ride.companyId || '').trim();
    const pickup = extractLatLngPoint(ride.pickup);
    if (!companyId || !pickup) return { eligible: [], excluded: [], evaluatedCount: 0 };
    const heartbeatMaxAgeSec = resolveRideHeartbeatMaxAgeSeconds(options.env);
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
    const zoneSnapshot = ride.dispatch?.zoneSnapshot && typeof ride.dispatch.zoneSnapshot === 'object'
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

    for (const availability of availabilityRows) {
      const riderId = String(availability.riderId || '').trim();
      if (!riderId) continue;
      const rider = this.riders
        ? await findOneLean(this.riders, { companyId, riderId })
        : null;
      if (!rider) {
        excluded.push({ riderId, reasonCodes: ['RIDER_NOT_FOUND'] });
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
          lastHeartbeatAt: availability.lastHeartbeatAt,
          stale: availability.stale === true,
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
          duesPaise: Number(complianceRow?.duesPaise ?? 0),
          blocked: complianceRow?.blocked === true,
          ...(complianceRow?.blockReason ? { blockReason: complianceRow.blockReason } : {}),
          ...(complianceRow?.duesCaps ? { caps: complianceRow.duesCaps } : {}),
        },
        activeRideCount:
          availability.activeJobId || availability.activeAssignmentId || String(availability.status) === 'BUSY'
            ? 1
            : 0,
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
      });
    }

    return { eligible, excluded, evaluatedCount: availabilityRows.length };
  }
}
