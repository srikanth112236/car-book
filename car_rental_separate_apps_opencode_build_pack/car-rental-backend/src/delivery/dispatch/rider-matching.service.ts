import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DELIVERY_ROUTING_PROVIDER } from '../providers/provider.tokens';
import type { RoutingProvider } from '../providers/provider.interfaces';
import { haversineKm } from '../providers/geo.util';
import {
  RiderEligibilityGateService,
  pickBestSubscription,
  pickVehicle,
  type RiderEligibilityMetrics,
} from '../riders/rider-eligibility.service';
import type {
  RiderEligibilityOptions,
  RiderEligibilityResult,
} from '../riders/rider-eligibility';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
} from '../riders/schemas/rider-availability.schema';
import { RiderVehicle, RiderVehicleDocument } from '../riders/schemas/rider-vehicle.schema';
import {
  RiderSubscription,
  RiderSubscriptionDocument,
} from '../riders/schemas/rider-subscription.schema';
import {
  buildCandidateBucketFilter,
  compareRiderMatchScores,
  extractLatLng,
  resolveJobPickupLocation,
  resolveMatchingPolicy,
  scoreRiderMatch,
  type MatchingJobContext,
  type ResolvedMatchingPolicy,
  type RiderMatchCandidateInput,
  type RiderMatchEtaInfo,
  type RiderMatchScore,
  type RiderMatchingOptions,
} from './rider-matching-score';

export interface RankRidersOptions extends RiderMatchingOptions, RiderEligibilityOptions {}

export interface RiderMatchRejection {
  riderId: string;
  reasonCodes: string[];
  blockingReasons?: Array<Record<string, any>>;
}

export interface RiderMatchRankingResult {
  jobId?: string;
  companyId: string;
  eligibleCount: number;
  rejectedCount: number;
  ranked: RiderMatchScore[];
  excluded: RiderMatchRejection[];
  routing: {
    provider: string | null;
    exactRouteTopN: number;
    exactRouteAttempted: string[];
    exactRouteSucceeded: string[];
    approximateRiderIds: string[];
    fallbackUsed: boolean;
    warnings: string[];
  };
  policy: ResolvedMatchingPolicy;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeIds(ids: string[]): string[] {
  if (!Array.isArray(ids)) throw new BadRequestException('riderIds must be an array');
  return [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))];
}

/**
 * Rider matching score service (Chunk 3.3).
 *
 * Pipeline (`rankRidersForJob`):
 *  1. Hard eligibility gate per rider (`RiderEligibilityGateService`) — any
 *     failure excludes the candidate; subscription priority can never bypass it.
 *  2. Load rider/availability/vehicle/subscription scoring inputs.
 *  3. Approximate Haversine ETA for all eligible riders (labelled approximate).
 *  4. Exact road ETA through the routing provider adapter for the top N only
 *     (deterministic order by preliminary ETA, riderId); route failures fall
 *     back to the labelled Haversine estimate.
 *  5. Weighted score + penalties (`scoreRiderMatch`) and deterministic sort
 *     (`compareRiderMatchScores`: score desc, ETA asc, rating desc, idle
 *     fairness desc, zone familiarity desc, remaining components desc, riderId asc).
 */
@Injectable()
export class RiderMatchingScoreService {
  constructor(
    private readonly gate: RiderEligibilityGateService,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(RiderVehicle.name) private readonly vehicles: Model<RiderVehicleDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
    @Optional()
    @Inject(DELIVERY_ROUTING_PROVIDER)
    private readonly routing?: RoutingProvider,
  ) {}

  /** Score one candidate without I/O (pure; caller should gate first). */
  scoreCandidate(
    input: RiderMatchCandidateInput,
    job: MatchingJobContext,
    options: RiderMatchingOptions = {},
  ): RiderMatchScore {
    return scoreRiderMatch(input, job, options);
  }

  /**
   * Rank rider IDs for a job: hard gate → approximate ETA → exact top-N ETA →
   * weighted score + penalties → deterministic ordering.
   */
  async rankRidersForJob(
    riderIds: string[],
    job: MatchingJobContext,
    options: RankRidersOptions = {},
    metricsById: Record<string, RiderEligibilityMetrics> = {},
  ): Promise<RiderMatchRankingResult> {
    if (!job || typeof job !== 'object') throw new BadRequestException('job context is required');
    const companyId = String(job.companyId || '').trim();
    if (!companyId) throw new BadRequestException('job.companyId is required');
    const policy = resolveMatchingPolicy(options);
    const now = options.now instanceof Date ? options.now : new Date();
    const evalOptions: RiderEligibilityOptions = { ...options, now };
    const uniqueIds = normalizeIds(riderIds);
    const baseRouting: RiderMatchRankingResult['routing'] = {
      provider: this.routing?.name ?? null,
      exactRouteTopN: policy.exactRouteTopN,
      exactRouteAttempted: [],
      exactRouteSucceeded: [],
      approximateRiderIds: [],
      fallbackUsed: false,
      warnings: [],
    };
    if (uniqueIds.length === 0) {
      return {
        ...(job.jobId ? { jobId: String(job.jobId) } : {}),
        companyId,
        eligibleCount: 0,
        rejectedCount: 0,
        ranked: [],
        excluded: [],
        routing: baseRouting,
        policy,
      };
    }

    // 1. Hard gate ------------------------------------------------------------
    const gateResults: RiderEligibilityResult[] = await Promise.all(
      uniqueIds.map((id, index) =>
        this.gate.checkRiderForOffer(id, job, evalOptions, metricsById?.[id] ?? {}),
      ),
    );
    const eligibleIds: string[] = [];
    const excluded: RiderMatchRejection[] = [];
    gateResults.forEach((result, index) => {
      const id = uniqueIds[index];
      if (result.eligible) eligibleIds.push(id);
      else {
        excluded.push({
          riderId: id,
          reasonCodes: result.reasonCodes,
          blockingReasons: result.blockingReasons,
        });
      }
    });
    excluded.sort((a, b) => (a.riderId < b.riderId ? -1 : a.riderId > b.riderId ? 1 : 0));
    if (eligibleIds.length === 0) {
      return {
        ...(job.jobId ? { jobId: String(job.jobId) } : {}),
        companyId,
        eligibleCount: 0,
        rejectedCount: excluded.length,
        ranked: [],
        excluded,
        routing: baseRouting,
        policy,
      };
    }

    // 2. Load scoring inputs --------------------------------------------------
    const loaded = await Promise.all(
      eligibleIds.map(async (id) => {
        const filter = { riderId: id, companyId };
        const [rider, availability, vehicleRows, subscriptionRows] = await Promise.all([
          this.riders.findOne(filter).lean(),
          this.availabilities.findOne(filter).lean(),
          this.vehicles.find(filter).lean(),
          this.subscriptions.find(filter).lean(),
        ]);
        const vehicle = pickVehicle(Array.isArray(vehicleRows) ? vehicleRows : [], rider, job);
        const subscription = pickBestSubscription(Array.isArray(subscriptionRows) ? subscriptionRows : []);
        const location =
          extractLatLng((availability as any)?.geo) ?? extractLatLng(availability as any) ?? null;
        return {
          riderId: id,
          rider: rider as any,
          availability: availability as any,
          vehicle: vehicle as any,
          subscription: subscription as any,
          location,
        };
      }),
    );

    // 3. Approximate Haversine ETA for all eligible candidates ----------------
    const pickup = resolveJobPickupLocation(job);
    const prelim = loaded.map((row) => {
      if (!row.location || !pickup) {
        return { ...row, haversineDistanceKm: null as number | null, haversineEtaMin: null as number | null };
      }
      const straightKm = haversineKm(row.location, pickup);
      const roadKm = Math.max(0, straightKm) * policy.haversineFactor;
      const etaMin = roadKm <= 0 ? 0 : (roadKm / policy.haversineSpeedKph) * 60;
      return { ...row, haversineDistanceKm: round2(roadKm), haversineEtaMin: round2(etaMin) };
    });
    const etaById = new Map<string, RiderMatchEtaInfo>();
    for (const row of prelim) {
      if (row.haversineEtaMin !== null) {
        etaById.set(row.riderId, {
          toPickupMin: row.haversineEtaMin,
          distanceKm: row.haversineDistanceKm,
          approximate: true,
          source: 'haversine-fallback',
        });
      } else {
        etaById.set(row.riderId, {
          toPickupMin: null,
          distanceKm: null,
          approximate: true,
          source: 'unavailable',
        });
      }
    }

    // 4. Exact road ETA for top N only (prelim ETA asc, riderId asc tie) ------
    const routing = { ...baseRouting, warnings: [...baseRouting.warnings] };
    const orderedForRouting = [...prelim].sort((a, b) => {
      const etaA = a.haversineEtaMin === null ? Number.POSITIVE_INFINITY : a.haversineEtaMin;
      const etaB = b.haversineEtaMin === null ? Number.POSITIVE_INFINITY : b.haversineEtaMin;
      if (etaA !== etaB) return etaA - etaB;
      return a.riderId < b.riderId ? -1 : a.riderId > b.riderId ? 1 : 0;
    });
    const topN = orderedForRouting.slice(0, policy.exactRouteTopN);
    if (pickup && this.routing && typeof this.routing.route === 'function') {
      const attempted: string[] = [];
      const succeeded: string[] = [];
      await Promise.all(
        topN.map(async (row) => {
          if (!row.location) return;
          attempted.push(row.riderId);
          try {
            const route = await this.routing!.route({
              origin: { lat: row.location.lat, lng: row.location.lng },
              destination: { lat: pickup.lat, lng: pickup.lng },
            });
            const durationMin = Number(route?.durationMin);
            const distanceKm = Number(route?.distanceKm);
            if (!Number.isFinite(durationMin) || durationMin < 0 || !Number.isFinite(distanceKm) || distanceKm < 0) {
              routing.warnings.push(`Routing returned an invalid route for ${row.riderId}; using approximate ETA`);
              return;
            }
            etaById.set(row.riderId, {
              toPickupMin: round2(durationMin),
              distanceKm: round2(distanceKm),
              approximate: Boolean(route.approximate),
              source: String(route.source || this.routing!.name || 'routing-provider'),
            });
            succeeded.push(row.riderId);
          } catch (err: any) {
            routing.warnings.push(
              `Routing unavailable for ${row.riderId} (${err?.message || 'error'}); using approximate ETA`,
            );
          }
        }),
      );
      routing.exactRouteAttempted = attempted.sort();
      routing.exactRouteSucceeded = succeeded.sort();
    }

    // 5. Score + deterministic sort ------------------------------------------
    const ranked: RiderMatchScore[] = prelim.map((row) => {
      const eta = etaById.get(row.riderId)!;
      const candidateInput: RiderMatchCandidateInput = {
        riderId: row.riderId,
        rider: row.rider ?? undefined,
        availability: row.availability ?? undefined,
        vehicle: row.vehicle ?? undefined,
        planPriorityWeight: row.subscription?.priorityDispatchWeight ?? row.rider?.priorityDispatchWeight ?? undefined,
        planActive: true,
        etaToPickupMin: eta.toPickupMin,
        distanceKm: eta.distanceKm,
        etaApproximate: eta.approximate,
        etaSource: eta.source,
        staleLocation: row.availability?.stale === true,
        recentCancellations: row.rider?.recentCancellations ?? 0,
        activeWarnings: row.rider?.activeWarnings ?? 0,
        eligibility: { eligible: true, reasonCodes: [], blockingReasons: [] },
      };
      return scoreRiderMatch(candidateInput, job, { ...options, now });
    });
    ranked.sort(compareRiderMatchScores);
    routing.approximateRiderIds = ranked
      .filter((row) => row.eta.approximate)
      .map((row) => row.riderId)
      .sort();
    routing.fallbackUsed = ranked.some(
      (row) => row.eta.source === 'haversine-fallback' || row.eta.source === 'unavailable',
    );

    return {
      ...(job.jobId ? { jobId: String(job.jobId) } : {}),
      companyId,
      eligibleCount: eligibleIds.length,
      rejectedCount: excluded.length,
      ranked,
      excluded,
      routing,
      policy,
    };
  }

  /**
   * H3 bucket candidate retrieval for a wave: queries online/idle accepting
   * riders whose r9 cell is in the pickup radius ring and heartbeat is fresh,
   * then returns rider IDs ordered by straight-line distance (deterministic
   * tie by riderId). Exact road ETA happens later only for the top N.
   */
  async findCandidateRiderIdsForBucket(
    job: MatchingJobContext,
    options: {
      radiusKm?: number;
      limit?: number;
      now?: Date;
      env?: NodeJS.ProcessEnv;
      heartbeatMaxAgeSec?: number;
      allowBatching?: boolean;
    } = {},
  ): Promise<{ riderIds: string[]; h3Cells: string[]; filter: Record<string, any> }> {
    if (!job || typeof job !== 'object') throw new BadRequestException('job context is required');
    const companyId = String(job.companyId || '').trim();
    if (!companyId) throw new BadRequestException('job.companyId is required');
    const pickup = resolveJobPickupLocation(job);
    if (!pickup) throw new BadRequestException('job pickupLocation with lat/lng is required');
    const radiusKm = Number(options.radiusKm ?? 2);
    const built = buildCandidateBucketFilter({
      companyId,
      pickupLocation: pickup,
      radiusKm,
      now: options.now,
      env: options.env,
      heartbeatMaxAgeSec: options.heartbeatMaxAgeSec,
      allowBatching: options.allowBatching,
    });
    const limit = Math.min(500, Math.max(1, Math.trunc(Number(options.limit ?? 100) || 100)));
    const rows: any[] =
      (await this.availabilities.find(built.filter).limit(limit).lean()) as any[];
    const withDistance = (Array.isArray(rows) ? rows : [])
      .map((row) => {
        const loc = extractLatLng(row?.geo) ?? extractLatLng(row);
        if (!loc) return null;
        return {
          riderId: String(row?.riderId ?? ''),
          distanceKm: haversineKm(loc, pickup),
        };
      })
      .filter((row): row is { riderId: string; distanceKm: number } => Boolean(row && row.riderId));
    withDistance.sort((a, b) =>
      a.distanceKm !== b.distanceKm ? a.distanceKm - b.distanceKm : a.riderId.localeCompare(b.riderId),
    );
    const riderIds = [...new Set(withDistance.map((row) => row.riderId))];
    return { riderIds, h3Cells: built.h3Cells, filter: built.filter };
  }
}
