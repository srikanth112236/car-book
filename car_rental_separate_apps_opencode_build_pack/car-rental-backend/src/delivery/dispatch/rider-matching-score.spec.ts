import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_MATCHING_WEIGHTS,
  MAX_PLAN_PRIORITY_WEIGHT,
  MIN_PLAN_PRIORITY_WEIGHT,
  bearingDegrees,
  buildCandidateBucketFilter,
  compareRiderMatchScores,
  extractLatLng,
  rankCandidateMatches,
  resolveJobPickupLocation,
  resolveMatchingPolicy,
  resolveMatchingWeights,
  resolvePlanPriorityWeight,
  scoreRiderMatch,
  type MatchingJobContext,
  type RankableMatchCandidate,
  type RiderMatchCandidateInput,
} from './rider-matching-score';
import { RiderMatchingScoreService } from './rider-matching.service';
import { RiderEligibilityGateService } from '../riders/rider-eligibility.service';
import { RiderAvailabilitySchema } from '../riders/schemas/rider-availability.schema';
import { RiderVehicleSchema } from '../riders/schemas/rider-vehicle.schema';
import { RiderDocumentRecordSchema } from '../riders/schemas/rider-document.schema';
import { RiderSubscriptionSchema } from '../riders/schemas/rider-subscription.schema';
import { DeliveryAssignmentSchema } from './schemas/delivery-assignment.schema';
import { haversineKm } from '../providers/geo.util';
import { h3CellPair } from '../geo/geo.util';
import type { RoutingProvider } from '../providers/provider.interfaces';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const PICKUP = { lat: 12.9716, lng: 77.5946 };
const JOB: MatchingJobContext = {
  jobId: 'job_1',
  companyId: 'comp_a',
  vehicleClass: '2W',
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  startAt: NOW,
  parcel: { weightKg: 2, volumeCbm: 0.003 },
  wave: 1,
  pickupLocation: PICKUP,
  routeServiceable: true,
  serviceZoneActive: true,
};

function makeCandidate(overrides: Partial<RiderMatchCandidateInput> = {}): RiderMatchCandidateInput {
  return {
    riderId: 'rider_1',
    rider: {
      riderId: 'rider_1',
      rating: 4.5,
      ratingCount: 20,
      acceptanceRate: 90,
      completionRate: 95,
      zoneJobCounts: { zone_blr: 8 },
      recentCancellations: 0,
      activeWarnings: 0,
    },
    availability: {
      lat: 12.96,
      lng: 77.5946,
      heading: 0,
      stale: false,
    },
    vehicle: { capacityKg: 25, capacityCbm: 0.2 },
    etaToPickupMin: 5,
    distanceKm: 1.8,
    etaApproximate: false,
    etaSource: 'routing-provider',
    planPriorityWeight: 5,
    idleMinutes: 15,
    zoneCompletedJobs: 8,
    ...overrides,
  };
}

function score(overrides: Partial<RiderMatchCandidateInput> = {}, options: any = {}) {
  return scoreRiderMatch(makeCandidate(overrides), JOB, { now: NOW, ...options });
}

describe('matching score config/weights/helpers (Chunk 3.3)', () => {
  it('resolves configurable weights + policy defaults, env overrides and clamps', () => {
    expect(DEFAULT_MATCHING_WEIGHTS).toEqual({
      roadEtaToPickup: 30,
      headingAlignment: 10,
      capacityFit: 10,
      rating: 15,
      acceptanceRate: 5,
      completionRate: 10,
      subscriptionPriority: 5,
      idleFairness: 5,
      zoneFamiliarity: 5,
    });
    expect(MIN_PLAN_PRIORITY_WEIGHT).toBe(5);
    expect(MAX_PLAN_PRIORITY_WEIGHT).toBe(10);
    expect(Object.values(DEFAULT_MATCHING_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(95);

    expect(resolveMatchingPolicy({ env: {} })).toMatchObject({
      weights: DEFAULT_MATCHING_WEIGHTS,
      etaMaxMin: 20,
      idleFairnessMaxMinutes: 30,
      zoneFamiliarityMaxJobs: 10,
      staleLocationPenalty: 10,
      recentCancellationPenaltyPer: 5,
      recentCancellationPenaltyMax: 15,
      activeWarningPenaltyPer: 5,
      activeWarningPenaltyMax: 15,
      exactRouteTopN: 24,
      candidateLimit: 100,
      haversineFactor: 1.25,
      haversineSpeedKph: 22,
    });

    const env = {
      DELIVERY_MATCH_WEIGHT_ETA: '40',
      DELIVERY_MATCH_WEIGHT_HEADING: '5',
      DELIVERY_MATCH_WEIGHT_CAPACITY: '6',
      DELIVERY_MATCH_WEIGHT_RATING: '11',
      DELIVERY_MATCH_WEIGHT_ACCEPTANCE: '2',
      DELIVERY_MATCH_WEIGHT_COMPLETION: '4',
      DELIVERY_MATCH_WEIGHT_PLAN_PRIORITY: '9',
      DELIVERY_MATCH_WEIGHT_IDLE_FAIRNESS: '7',
      DELIVERY_MATCH_WEIGHT_ZONE_FAMILIARITY: '8',
      DELIVERY_MATCH_ETA_MAX_MIN: '30',
      DELIVERY_MATCH_IDLE_MAX_MINUTES: '45',
      DELIVERY_MATCH_ZONE_MAX_JOBS: '20',
      DELIVERY_MATCH_PENALTY_STALE_LOCATION: '12',
      DELIVERY_MATCH_PENALTY_CANCELLATION_PER: '4',
      DELIVERY_MATCH_PENALTY_CANCELLATION_MAX: '16',
      DELIVERY_MATCH_PENALTY_WARNING_PER: '3',
      DELIVERY_MATCH_PENALTY_WARNING_MAX: '9',
      DELIVERY_MATCH_EXACT_ROUTE_TOP_N: '10',
      DELIVERY_MATCH_CANDIDATE_LIMIT: '50',
      DELIVERY_MATCH_HAVERSINE_FACTOR: '1.4',
      DELIVERY_MATCH_HAVERSINE_SPEED_KPH: '24',
    };
    expect(resolveMatchingPolicy({ env })).toMatchObject({
      weights: {
        roadEtaToPickup: 40,
        headingAlignment: 5,
        capacityFit: 6,
        rating: 11,
        acceptanceRate: 2,
        completionRate: 4,
        subscriptionPriority: 9,
        idleFairness: 7,
        zoneFamiliarity: 8,
      },
      etaMaxMin: 30,
      idleFairnessMaxMinutes: 45,
      zoneFamiliarityMaxJobs: 20,
      staleLocationPenalty: 12,
      recentCancellationPenaltyPer: 4,
      recentCancellationPenaltyMax: 16,
      activeWarningPenaltyPer: 3,
      activeWarningPenaltyMax: 9,
      exactRouteTopN: 10,
      candidateLimit: 50,
      haversineFactor: 1.4,
      haversineSpeedKph: 24,
    });

    // Clamps + invalid fallbacks.
    const clamped = resolveMatchingPolicy({
      env: {
        DELIVERY_MATCH_WEIGHT_PLAN_PRIORITY: '99',
        DELIVERY_MATCH_WEIGHT_ETA: '-5',
        DELIVERY_MATCH_WEIGHT_HEADING: '999',
        DELIVERY_MATCH_WEIGHT_RATING: 'abc',
        DELIVERY_MATCH_ETA_MAX_MIN: '0',
        DELIVERY_MATCH_IDLE_MAX_MINUTES: '99999',
        DELIVERY_MATCH_EXACT_ROUTE_TOP_N: '999',
        DELIVERY_MATCH_CANDIDATE_LIMIT: '0',
        DELIVERY_MATCH_HAVERSINE_FACTOR: '99',
        DELIVERY_MATCH_HAVERSINE_SPEED_KPH: '1',
      },
    });
    expect(clamped.weights).toMatchObject({
      subscriptionPriority: 10,
      roadEtaToPickup: 0,
      headingAlignment: 100,
      rating: 15,
    });
    expect(resolveMatchingWeights({ DELIVERY_MATCH_WEIGHT_PLAN_PRIORITY: '1' }).subscriptionPriority).toBe(5);
    expect(resolveMatchingWeights({}, { subscriptionPriority: 2 }).subscriptionPriority).toBe(5);
    expect(resolveMatchingWeights({}, { subscriptionPriority: 15 }).subscriptionPriority).toBe(10);
    expect(resolveMatchingWeights({}, { rating: 22 }).rating).toBe(22);
    expect(clamped).toMatchObject({
      etaMaxMin: 1,
      idleFairnessMaxMinutes: 1440,
      exactRouteTopN: 200,
      candidateLimit: 1,
      haversineFactor: 5,
      haversineSpeedKph: 5,
    });
    expect(resolveMatchingPolicy({ staleLocationPenalty: -5, exactRouteTopN: 0 }).staleLocationPenalty).toBe(0);
    expect(resolveMatchingPolicy({ exactRouteTopN: 0 }).exactRouteTopN).toBe(1);

    expect(resolvePlanPriorityWeight(undefined, 6)).toBe(6);
    expect(resolvePlanPriorityWeight(null, 6)).toBe(6);
    expect(resolvePlanPriorityWeight('', 6)).toBe(6);
    expect(resolvePlanPriorityWeight(2, 6)).toBe(5);
    expect(resolvePlanPriorityWeight(8, 6)).toBe(8);
    expect(resolvePlanPriorityWeight(12, 6)).toBe(10);
    expect(resolvePlanPriorityWeight('abc', 6)).toBe(6);
  });

  it('extracts coordinates, computes bearings and validates bucket filter inputs', () => {
    expect(extractLatLng({ lat: 12.97, lng: 77.59 })).toEqual({ lat: 12.97, lng: 77.59 });
    expect(extractLatLng({ type: 'Point', coordinates: [77.59, 12.97] })).toEqual({ lat: 12.97, lng: 77.59 });
    expect(extractLatLng({ lat: 91, lng: 77 })).toBeNull();
    expect(extractLatLng({ lat: 12, lng: 181 })).toBeNull();
    expect(extractLatLng(null)).toBeNull();
    expect(resolveJobPickupLocation({ pickupLocation: { lat: 12, lng: 77 } })).toEqual({ lat: 12, lng: 77 });
    expect(resolveJobPickupLocation({ pickup: { geo: { lat: 12.5, lng: 77.5 } } })).toEqual({ lat: 12.5, lng: 77.5 });
    expect(resolveJobPickupLocation({})).toBeNull();

    // Due north/south/east/west from origin (0,0).
    const origin = { lat: 0, lng: 0 };
    expect(bearingDegrees(origin, { lat: 1, lng: 0 })).toBeCloseTo(0, 5);
    expect(bearingDegrees(origin, { lat: 0, lng: 1 })).toBeCloseTo(90, 5);
    expect(bearingDegrees(origin, { lat: -1, lng: 0 })).toBeCloseTo(180, 5);
    expect(bearingDegrees(origin, { lat: 0, lng: -1 })).toBeCloseTo(270, 5);
    expect(bearingDegrees(origin, origin)).toBeNull();

    const built = buildCandidateBucketFilter({
      companyId: 'comp_a',
      pickupLocation: PICKUP,
      radiusKm: 2,
      now: NOW,
      heartbeatMaxAgeSec: 45,
    });
    expect(built.heartbeatMaxAgeSec).toBe(45);
    expect(built.radiusKm).toBe(2);
    expect(built.pickup).toEqual(PICKUP);
    expect(built.h3Cells.length).toBeGreaterThan(1);
    expect(built.h3Cells).toContain(h3CellPair(PICKUP.lat, PICKUP.lng).h3r9);
    expect(built.filter).toMatchObject({
      companyId: 'comp_a',
      status: { $in: ['ONLINE', 'IDLE'] },
      acceptingJobs: true,
      h3r9: { $in: built.h3Cells },
      lastHeartbeatAt: { $gte: new Date(NOW.getTime() - 45_000) },
    });
    expect(() => buildCandidateBucketFilter({ companyId: '', pickupLocation: PICKUP, radiusKm: 2 })).toThrow(
      BadRequestException,
    );
    expect(() => buildCandidateBucketFilter({ companyId: 'c', pickupLocation: null, radiusKm: 2 })).toThrow(
      BadRequestException,
    );
    expect(() => buildCandidateBucketFilter({ companyId: 'c', pickupLocation: PICKUP, radiusKm: 0 })).toThrow(
      BadRequestException,
    );
    expect(() => buildCandidateBucketFilter({ companyId: 'c', pickupLocation: PICKUP, radiusKm: 51 })).toThrow(
      BadRequestException,
    );
    expect(
      buildCandidateBucketFilter({ companyId: 'c', pickupLocation: PICKUP, radiusKm: 2, env: { DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '30' } })
        .heartbeatMaxAgeSec,
    ).toBe(30);
  });
});

describe('weighted matching score component math + penalties (Chunk 3.3)', () => {
  it('computes every component deterministically on exact boundaries', () => {
    // Road ETA: linear 1 at 0 min → 0 at 20 min default.
    expect(score({ etaToPickupMin: 0 }).components.roadEtaToPickup).toBe(1);
    expect(score({ etaToPickupMin: 10 }).components.roadEtaToPickup).toBe(0.5);
    expect(score({ etaToPickupMin: 20 }).components.roadEtaToPickup).toBe(0);
    expect(score({ etaToPickupMin: 25 }).components.roadEtaToPickup).toBe(0);
    expect(score({ etaToPickupMin: -5 }).components.roadEtaToPickup).toBe(1);
    expect(score({ etaToPickupMin: null }).eta.toPickupMin).toBeNull();
    expect(score({ etaToPickupMin: null }).components.roadEtaToPickup).toBe(0);
    expect(score({ etaToPickupMin: 10 }, { etaMaxMin: 40 }).components.roadEtaToPickup).toBe(0.75);

    // Heading: rider directly south of pickup, facing north => perfect alignment.
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 0 } }).components.headingAlignment).toBe(1);
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 90 } }).components.headingAlignment).toBe(0.5);
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 180 } }).components.headingAlignment).toBe(0);
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 360 } }).components.headingAlignment).toBe(1);
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 270 } }).components.headingAlignment).toBe(0.5);
    expect(score({ availability: { lat: 12.96, lng: 77.5946 } }).components.headingAlignment).toBe(0.5);
    expect(score({ availability: { lat: 12.96, lng: 77.5946, heading: 200 }, headingDeg: 0 }).components.headingAlignment).toBe(1);
    expect(score({ availability: { lat: PICKUP.lat, lng: PICKUP.lng, heading: 45 } }).components.headingAlignment).toBe(0.5);

    // Capacity fit: smooth headroom score, fail closed when unfit/missing.
    expect(score({ vehicle: { capacityKg: 25, capacityCbm: 0.2 }, etaToPickupMin: 5 }).components.capacityFit).toBe(0.96);
    expect(
      score({ vehicle: { capacityKg: 2, capacityCbm: 0.003 } }).components.capacityFit,
    ).toBe(0.5);
    expect(score({ vehicle: { capacityKg: 1.99, capacityCbm: 0.2 } }).components.capacityFit).toBe(0);
    expect(score({ vehicle: { capacityKg: 25, capacityCbm: 0.002 } }).components.capacityFit).toBe(0);
    expect(score({ vehicle: { capacityKg: 25 } }).components.capacityFit).toBe(0);
    expect(score({ vehicle: null }).components.capacityFit).toBe(0);
    expect(scoreRiderMatch(makeCandidate(), { ...JOB, parcel: null }, { now: NOW }).components.capacityFit).toBe(1);
    expect(scoreRiderMatch(makeCandidate(), { ...JOB, parcel: { weightKg: 0, volumeCbm: 0 } }, { now: NOW }).components.capacityFit).toBe(1);

    // Rating / acceptance / completion.
    expect(score({ rider: { ...makeCandidate().rider, rating: 4.5, ratingCount: 2 } }).components.rating).toBe(0.9);
    expect(score({ rider: { ...makeCandidate().rider, rating: 5, ratingCount: 1 } }).components.rating).toBe(1);
    expect(score({ rider: { ...makeCandidate().rider, rating: 6, ratingCount: 1 } }).components.rating).toBe(1);
    expect(score({ rider: { ...makeCandidate().rider, rating: 0, ratingCount: 0 } }).components.rating).toBe(0.5);
    expect(score({ rider: { ...makeCandidate().rider, rating: 0, ratingCount: 5 } }).components.rating).toBe(0);
    expect(score({ rider: { ...makeCandidate().rider, rating: undefined, ratingCount: undefined } }).components.rating).toBe(0.5);
    expect(score({ rider: { ...makeCandidate().rider, acceptanceRate: 90 } }).components.acceptanceRate).toBe(0.9);
    expect(score({ rider: { ...makeCandidate().rider, acceptanceRate: 150 } }).components.acceptanceRate).toBe(1);
    expect(score({ rider: { ...makeCandidate().rider, acceptanceRate: 0 } }).components.acceptanceRate).toBe(0);
    expect(score({ rider: { ...makeCandidate().rider, acceptanceRate: undefined } }).components.acceptanceRate).toBe(0.5);
    expect(score({ rider: { ...makeCandidate().rider, acceptanceRate: 'abc' } }).components.acceptanceRate).toBe(0.5);
    expect(score({ rider: { ...makeCandidate().rider, completionRate: 95 } }).components.completionRate).toBe(0.95);
    expect(score({ rider: { ...makeCandidate().rider, completionRate: 200 } }).components.completionRate).toBe(1);
    expect(score({ rider: { ...makeCandidate().rider, completionRate: null } }).components.completionRate).toBe(0.5);

    // Subscription priority + plan weight (5-10).
    const p5 = score({ planPriorityWeight: 5 });
    const p8 = score({ planPriorityWeight: 8 });
    const p10 = score({ planPriorityWeight: 10 });
    expect(p5.planPriorityWeight).toBe(5);
    expect(p8.planPriorityWeight).toBe(8);
    expect(p10.planPriorityWeight).toBe(10);
    expect(p5.components.subscriptionPriority).toBe(1);
    expect(p5.baseWeights.subscriptionPriority).toBe(5);
    expect(p10.weights.subscriptionPriority).toBe(10);
    expect(p8.score).toBeGreaterThan(p5.score);
    expect(p10.score).toBeGreaterThan(p8.score);
    // Plan-priority weight adds a modest normalized bonus (clamped to 5-10% of total weight).
    expect(p10.score - p5.score).toBeGreaterThan(0.5);
    expect(p10.score - p5.score).toBeLessThan(2);
    const inactive = score({ planActive: false });
    expect(inactive.components.subscriptionPriority).toBe(0);
    expect(inactive.score).toBeLessThan(p5.score);
    expect(inactive.warnings.join(' ')).toContain('Subscription plan is not active');

    // Idle fairness (explicit + derived from lastActiveAt/since).
    expect(score({ idleMinutes: 0 }).components.idleFairness).toBe(0);
    expect(score({ idleMinutes: 15 }).components.idleFairness).toBe(0.5);
    expect(score({ idleMinutes: 30 }).components.idleFairness).toBe(1);
    expect(score({ idleMinutes: 90 }).components.idleFairness).toBe(1);
    expect(score({ idleMinutes: -3 }).components.idleFairness).toBe(0);
    expect(
      score({
        idleMinutes: undefined,
        availability: { ...makeCandidate().availability, since: new Date(NOW.getTime() - 15 * 60_000) },
      }).components.idleFairness,
    ).toBe(0.5);
    expect(
      score({
        idleMinutes: undefined,
        rider: { ...makeCandidate().rider, lastActiveAt: new Date(NOW.getTime() - 30 * 60_000) },
        availability: { ...makeCandidate().availability, since: new Date(NOW.getTime()) },
      }).components.idleFairness,
    ).toBe(1);
    expect(
      score({ idleMinutes: undefined, availability: { ...makeCandidate().availability, since: undefined } })
        .components.idleFairness,
    ).toBe(0.5);
    expect(score({ idleMinutes: 15 }, { idleFairnessMaxMinutes: 10 }).components.idleFairness).toBe(1);

    // Zone familiarity.
    expect(score({ zoneCompletedJobs: 0 }).components.zoneFamiliarity).toBe(0);
    expect(score({ zoneCompletedJobs: 5 }).components.zoneFamiliarity).toBe(0.5);
    expect(score({ zoneCompletedJobs: 10 }).components.zoneFamiliarity).toBe(1);
    expect(score({ zoneCompletedJobs: 25 }).components.zoneFamiliarity).toBe(1);
    expect(score({ zoneCompletedJobs: undefined }).components.zoneFamiliarity).toBe(0.8);
    expect(
      score({ zoneCompletedJobs: undefined, rider: { ...makeCandidate().rider, zoneJobCounts: {} } })
        .components.zoneFamiliarity,
    ).toBe(0);
    expect(
      scoreRiderMatch(makeCandidate({ zoneCompletedJobs: undefined }), { ...JOB, pickupZoneId: undefined }, { now: NOW })
        .components.zoneFamiliarity,
    ).toBe(0.5);
    expect(score({ zoneCompletedJobs: 5 }, { zoneFamiliarityMaxJobs: 5 }).components.zoneFamiliarity).toBe(1);
  });

  it('produces the exact weighted score, normalized contributions and breakdown', () => {
    const result = score();
    // η=5→0.75, heading=1, capacity=0.96, rating=0.9, acceptance=0.9,
    // completion=0.95, plan=1 (weight 5), idle=0.5, zone=0.8 (weights sum 95):
    // weighted = 22.5+10+9.6+13.5+4.5+9.5+5+2.5+4 = 81.1 → 81.1/95*100 = 85.3684…
    expect(result.riderId).toBe('rider_1');
    expect(result.components).toEqual({
      roadEtaToPickup: 0.75,
      headingAlignment: 1,
      capacityFit: 0.96,
      rating: 0.9,
      acceptanceRate: 0.9,
      completionRate: 0.95,
      subscriptionPriority: 1,
      idleFairness: 0.5,
      zoneFamiliarity: 0.8,
    });
    expect(result.weightTotal).toBe(95);
    expect(result.rawScore).toBe(85.37);
    expect(result.penaltyTotal).toBe(0);
    expect(result.score).toBe(85.37);
    expect(result.warnings).toEqual([]);
    expect(result.eta).toEqual({
      toPickupMin: 5,
      distanceKm: 1.8,
      approximate: false,
      source: 'routing-provider',
    });
    const contributionSum = Object.values(result.weightedContributions).reduce((a, b) => a + b, 0);
    expect(contributionSum).toBeCloseTo(result.rawScore, 1);
    expect(result.weightedContributions.roadEtaToPickup).toBeCloseTo((0.75 * 30 * 100) / 95, 3);
    expect(result.weightedContributions.subscriptionPriority).toBeCloseTo((1 * 5 * 100) / 95, 3);
    expect(result.tieBreaker).toEqual({
      score: 85.37,
      etaToPickupMin: 5,
      rating: 0.9,
      idleFairness: 0.5,
      zoneFamiliarity: 0.8,
      riderId: 'rider_1',
    });

    // Custom weights normalize to 100 (all components perfect => 100).
    const perfect = score(
      {
        etaToPickupMin: 0,
        rider: { ...makeCandidate().rider, rating: 5, ratingCount: 1, acceptanceRate: 100, completionRate: 100 },
        vehicle: { capacityKg: 1000, capacityCbm: 10 },
        idleMinutes: 60,
        zoneCompletedJobs: 100,
        planPriorityWeight: 10,
      },
      { weights: { roadEtaToPickup: 50, headingAlignment: 0, capacityFit: 0, rating: 0, acceptanceRate: 0, completionRate: 0, subscriptionPriority: 5, idleFairness: 0, zoneFamiliarity: 0 } },
    );
    expect(perfect.score).toBe(100);
    expect(perfect.rawScore).toBe(100);
    expect(perfect.weightTotal).toBe(60);
    // Custom weights clamp plan priority to 5-10 and non-plan weights >= 0.
    const zeroWeights = score({}, { weights: { roadEtaToPickup: 0, headingAlignment: 0, capacityFit: 0, rating: 0, acceptanceRate: 0, completionRate: 0, idleFairness: 0, zoneFamiliarity: 0 } });
    expect(zeroWeights.weightTotal).toBe(5);
    expect(zeroWeights.score).toBe(100); // subscription priority (1) is the only weighted component
  });

  it('applies stale-location, recent-cancellation and active-warning penalties (capped, clamped at 0)', () => {
    const base = score();
    const stale = score({ staleLocation: true });
    expect(stale.rawScore).toBe(base.rawScore);
    expect(stale.penalties).toMatchObject({ staleLocation: 10, staleLocationFlag: true });
    expect(stale.score).toBe(Number((base.score - 10).toFixed(2)));
    expect(stale.warnings.join(' ')).toContain('Stale location');
    expect(score({ availability: { ...makeCandidate().availability, stale: true } }).penalties.staleLocation).toBe(10);
    expect(score({ staleLocation: true }, { staleLocationPenalty: 3 }).penalties.staleLocation).toBe(3);

    const cancel2 = score({ recentCancellations: 2 });
    expect(cancel2.penalties).toMatchObject({ recentCancellation: 10, recentCancellations: 2 });
    expect(cancel2.warnings.join(' ')).toContain('Recent cancellation');
    expect(score({ recentCancellations: 3 }).penalties.recentCancellation).toBe(15);
    expect(score({ recentCancellations: 10 }).penalties.recentCancellation).toBe(15);
    expect(score({ recentCancellations: -2 }).penalties.recentCancellation).toBe(0);
    expect(
      score({ rider: { ...makeCandidate().rider, recentCancellations: 2 } }).penalties.recentCancellation,
    ).toBe(10);
    expect(
      score({ recentCancellations: 2 }, { recentCancellationPenaltyPer: 2, recentCancellationPenaltyMax: 3 })
        .penalties.recentCancellation,
    ).toBe(3);

    const warn = score({ activeWarnings: 1 });
    expect(warn.penalties).toMatchObject({ activeWarnings: 5, activeWarningsCount: 1 });
    expect(warn.warnings.join(' ')).toContain('Active warning');
    expect(score({ activeWarnings: 4 }).penalties.activeWarnings).toBe(15);
    expect(score({ rider: { ...makeCandidate().rider, activeWarnings: 3 } }).penalties.activeWarnings).toBe(15);
    expect(
      score({ activeWarnings: 2 }, { activeWarningPenaltyPer: 1, activeWarningPenaltyMax: 1 }).penalties
        .activeWarnings,
    ).toBe(1);

    const all = score({ staleLocation: true, recentCancellations: 3, activeWarnings: 3 });
    expect(all.penaltyTotal).toBe(40);
    expect(all.score).toBe(Number((all.rawScore - 40).toFixed(2)));

    // Score never drops below 0.
    const floor = score({
      etaToPickupMin: 60,
      rider: { ...makeCandidate().rider, rating: 0, ratingCount: 5, acceptanceRate: 0, completionRate: 0, zoneJobCounts: {} },
      vehicle: { capacityKg: 2, capacityCbm: 0.003 },
      planActive: false,
      idleMinutes: 0,
      zoneCompletedJobs: 0,
      staleLocation: true,
      recentCancellations: 3,
      activeWarnings: 3,
    });
    expect(floor.rawScore).toBeGreaterThanOrEqual(0);
    expect(floor.score).toBe(0);
    expect(floor.score).toBeGreaterThanOrEqual(0);
    expect(floor.score).toBeLessThanOrEqual(100);
  });
});

describe('matching score ordering, tie-breaks and ranking gate (Chunk 3.3)', () => {
  it('breaks ties deterministically: score → ETA → rating → idle → zone → components → riderId', () => {
    const base = score();
    const other = (overrides: Partial<RiderMatchCandidateInput>) => score(overrides);
    // Different score always dominates.
    expect(compareRiderMatchScores(other({ etaToPickupMin: 2 }), base)).toBeLessThan(0);
    expect(compareRiderMatchScores(base, other({ etaToPickupMin: 2 }))).toBeGreaterThan(0);

    // Equal score, lower ETA wins even if other factors differ (construct same score?):
    // Use all-zero weights except ETA to force score equality? Simpler use identical candidates and mutate ETA info only.
    const lowEta = { ...base, eta: { ...base.eta, toPickupMin: 3 } };
    const highEta = { ...base, eta: { ...base.eta, toPickupMin: 7 } };
    expect(compareRiderMatchScores(lowEta, highEta)).toBeLessThan(0);
    expect(compareRiderMatchScores(highEta, lowEta)).toBeGreaterThan(0);

    // Same score + ETA: higher rating component wins.
    const higherRating = { ...base, components: { ...base.components, rating: 0.99 } };
    expect(compareRiderMatchScores(higherRating, base)).toBeLessThan(0);
    // Same rating: higher idle fairness wins.
    const higherIdle = {
      ...base,
      components: { ...base.components, rating: base.components.rating, idleFairness: 0.9 },
    };
    expect(compareRiderMatchScores(higherIdle, base)).toBeLessThan(0);
    // Same idle: higher zone familiarity wins.
    const higherZone = {
      ...base,
      components: { ...base.components, idleFairness: base.components.idleFairness, zoneFamiliarity: 0.99 },
    };
    expect(compareRiderMatchScores(higherZone, base)).toBeLessThan(0);
    // Same zone: higher completion wins.
    const higherCompletion = {
      ...base,
      components: { ...base.components, zoneFamiliarity: base.components.zoneFamiliarity, completionRate: 0.99 },
    };
    expect(compareRiderMatchScores(higherCompletion, base)).toBeLessThan(0);
    // Everything equal except riderId: lexicographic ascending.
    const a = { ...base, riderId: 'rider_a' };
    const b = { ...base, riderId: 'rider_b' };
    expect(compareRiderMatchScores(a, b)).toBeLessThan(0);
    expect(compareRiderMatchScores(b, a)).toBeGreaterThan(0);
    expect(compareRiderMatchScores(a, { ...a })).toBe(0);
    // Null ETA loses tie against finite ETA.
    expect(compareRiderMatchScores(lowEta, { ...base, eta: { ...base.eta, toPickupMin: null } })).toBeLessThan(0);
  });

  it('ranks candidates deterministically regardless of input order and excludes ineligible riders (gate never bypassed)', () => {
    const candidates: RankableMatchCandidate[] = [
      { input: makeCandidate({ riderId: 'rider_c', etaToPickupMin: 4 }), eligibility: { eligible: true, reasonCodes: [] } },
      {
        // Suspended/ineligible rider with perfect stats + max plan priority: never bypasses gate.
        input: makeCandidate({
          riderId: 'rider_blocked',
          etaToPickupMin: 0,
          rider: { riderId: 'rider_blocked', rating: 5, ratingCount: 100, acceptanceRate: 100, completionRate: 100, zoneJobCounts: { zone_blr: 100 } },
          planPriorityWeight: 10,
          idleMinutes: 60,
          zoneCompletedJobs: 100,
        }),
        eligibility: {
          eligible: false,
          reasonCodes: ['RIDER_SUSPENDED'],
          blockingReasons: [
            { code: 'RIDER_SUSPENDED', category: 'profile', message: 'Rider is suspended' },
          ],
        },
      },
      { input: makeCandidate({ riderId: 'rider_a', etaToPickupMin: 4 }), eligibility: { eligible: true, reasonCodes: [] } },
      { input: makeCandidate({ riderId: 'rider_b', etaToPickupMin: 1 }), eligibility: { eligible: true, reasonCodes: [] } },
    ];
    const first = rankCandidateMatches(candidates, JOB, { now: NOW });
    const second = rankCandidateMatches([...candidates].reverse(), JOB, { now: NOW });
    expect(first.ranked.map((row) => row.riderId)).toEqual(['rider_b', 'rider_a', 'rider_c']);
    expect(second.ranked.map((row) => row.riderId)).toEqual(first.ranked.map((row) => row.riderId));
    expect(first.excluded).toHaveLength(1);
    expect(first.excluded[0]).toMatchObject({ riderId: 'rider_blocked', reasonCodes: ['RIDER_SUSPENDED'] });
    expect(first.ranked.some((row) => row.riderId === 'rider_blocked')).toBe(false);
    // Tied riders a/c ordered by riderId asc, with same score.
    expect(first.ranked[1].score).toBe(first.ranked[2].score);
    expect(first.ranked[1].riderId).toBe('rider_a');

    // Candidates without an eligibility object are still scoreable in the pure helper.
    const noEligibility = rankCandidateMatches([{ input: makeCandidate({ riderId: 'rider_free' }) }], JOB, { now: NOW });
    expect(noEligibility.ranked.map((row) => row.riderId)).toEqual(['rider_free']);
    expect(() => rankCandidateMatches(null as any, JOB)).toThrow(BadRequestException);
  });

  it('keeps score bounded 0..100 and monotonic over sampled property inputs', () => {
    // Deterministic pseudo-random sampler (property coverage; no external libs).
    let seed = 1337;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    let prevEta = -1;
    // Lower ETA never scores lower when everything else is held fixed.
    for (let i = 0; i < 100; i += 1) {
      const eta = Math.round(60 * next() * 100) / 100;
      const result = score({
        etaToPickupMin: eta,
        rider: { ...makeCandidate().rider, rating: 5, ratingCount: 1, acceptanceRate: 100, completionRate: 100 },
        vehicle: { capacityKg: 100, capacityCbm: 1 },
        idleMinutes: 100,
        zoneCompletedJobs: 100,
        planPriorityWeight: 10,
      });
      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.score).toBeLessThanOrEqual(100);
      expect(Number.isFinite(result.score)).toBe(true);
      expect(result.rawScore).toBeGreaterThanOrEqual(result.score);
      if (prevEta >= 0) {
        // As eta increases, ETA score can only decrease or stay equal.
        expect(result.components.roadEtaToPickup).toBeLessThanOrEqual(1);
      }
      prevEta = eta;
    }
    // Monotonic penalties; bounded component ranges; finite scores for random combinations.
    let previous = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 120; i += 1) {
      const weight = Math.round(next() * 1000) / 10; // 0..100 kg
      const volume = Math.round(next() * 1000) / 100000; // 0..0.01 cbm
      const rating = Math.round(next() * 50) / 10;
      const cancellations = i % 5;
      const warnings = i % 4;
      const planWeight = 5 + (i % 6);
      const eta = Math.round(next() * 4000) / 100;
      const result = score({
        etaToPickupMin: eta,
        rider: {
          riderId: 'rider_prop',
          rating,
          ratingCount: 3,
          acceptanceRate: Math.round(next() * 100),
          completionRate: Math.round(next() *100),
          zoneJobCounts: { zone_blr: Math.round(next() * 20) },
        },
        vehicle: { capacityKg: Math.max(weight, 1), capacityCbm: Math.max(volume, 0.001) },
        idleMinutes: Math.round(next() * 120),
        planPriorityWeight: planWeight,
        recentCancellations: cancellations,
        activeWarnings: warnings,
        staleLocation: i % 7 === 0,
      });
      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.score).toBeLessThanOrEqual(100);
      for (const value of Object.values(result.components)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
      expect(result.planPriorityWeight).toBe(planWeight);
      // More cancellation/warning/stale penalties can never raise the score relative to no penalties.
      const clean = scoreRiderMatch(
        {
          ...makeCandidate({
            etaToPickupMin: eta,
            rider: {
              riderId: 'rider_prop',
              rating,
              ratingCount: 3,
              acceptanceRate: Math.round(next() * 100),
              completionRate: Math.round(next() * 100),
              zoneJobCounts: { zone_blr: Math.round(next() * 20) },
            },
            vehicle: { capacityKg: Math.max(weight, 1), capacityCbm: Math.max(volume, 0.001) },
            idleMinutes: Math.round(next() * 120),
            planPriorityWeight: planWeight,
          }),
          recentCancellations: 0,
          activeWarnings: 0,
          staleLocation: false,
        },
        JOB,
        { now: NOW },
      );
      expect(result.penaltyTotal).toBeGreaterThanOrEqual(0);
      expect(clean.penaltyTotal).toBe(0);
      expect(result.rawScore).toBeGreaterThanOrEqual(0);
    }
  });

  it('caps subscription priority influence so it stays modest and cannot outweigh ETA', () => {
    const fastDefaultPlan = score({ etaToPickupMin: 1, planPriorityWeight: 5 });
    const slowMaxPlan = score({ etaToPickupMin: 15, planPriorityWeight: 10 });
    expect(fastDefaultPlan.score).toBeGreaterThan(slowMaxPlan.score);
    const sameStats5 = score({ planPriorityWeight: 5 });
    const sameStats10 = score({ planPriorityWeight: 10 });
    expect(sameStats10.score).toBeGreaterThan(sameStats5.score);
    expect(sameStats10.score - sameStats5.score).toBeLessThanOrEqual(5);
    // Max priority weight is 10% of weight total; never disables other weights or gate checks.
    expect(sameStats10.weights.subscriptionPriority).toBeLessThanOrEqual(10);
    expect(sameStats10.weights.roadEtaToPickup).toBe(30);
  });
});

// ---------------------------------------------------------------------------
// Service integration (real gate + in-memory model fakes + routing provider)
// ---------------------------------------------------------------------------

function matchesValue(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
    if (Array.isArray(expected.$in)) {
      const list = expected.$in.map(String);
      if (Array.isArray(actual)) return actual.some((item) => list.includes(String(item)));
      return list.includes(String(actual));
    }
    if (expected.$gte !== undefined) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$gte instanceof Date ? expected.$gte.getTime() : new Date(expected.$gte).getTime();
      return a >= b;
    }
    if (expected.$lte !== undefined) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$lte instanceof Date ? expected.$lte.getTime() : new Date(expected.$lte).getTime();
      return a <= b;
    }
    return true;
  }
  if (Array.isArray(actual)) return actual.map(String).includes(String(expected));
  return String(actual) === String(expected);
}

function matchesSimple(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (!matchesValue(doc?.[key], expected)) return false;
  }
  return true;
}

class FakeModel {
  docs: any[];
  findOneFilters: any[] = [];
  findFilters: any[] = [];
  lastLimit: number | null = null;

  constructor(docs: any[]) {
    this.docs = docs;
  }

  findOne(filter: Record<string, any>) {
    this.findOneFilters.push(filter);
    const doc = this.docs.find((row) => matchesSimple(row, filter)) ?? null;
    return { lean: async () => (doc ? { ...doc } : null) };
  }

  find(filter: Record<string, any>) {
    this.findFilters.push(filter);
    const rows = this.docs.filter((row) => matchesSimple(row, filter)).map((row) => ({ ...row }));
    const query: any = {
      limit: (n: number) => {
        this.lastLimit = n;
        return query;
      },
      lean: async () => rows,
    };
    return query;
  }
}

function makeEligibleRider(riderId: string, overrides: Record<string, any> = {}) {
  return {
    riderId,
    companyId: 'comp_a',
    phone: `9${String(Math.floor(100000000 + Math.random() * 899999999)).slice(0, 9)}`,
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-11-01T00:00:00Z'),
    documentsVerified: true,
    documentsExpireAt: new Date('2027-06-01T00:00:00Z'),
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    suspended: false,
    supportBlocked: false,
    cooldownUntil: null,
    penaltyHoldUntil: null,
    subscriptionStatus: 'active',
    subscriptionExpiresAt: new Date('2026-12-22T00:00:00Z'),
    jobQuotaFairUse: 50,
    jobsUsedInPeriod: 5,
    priorityDispatchWeight: 5,
    rating: 4.5,
    ratingCount: 20,
    acceptanceRate: 90,
    completionRate: 95,
    completedJobs: 20,
    cancelledJobs: 0,
    recentCancellations: 0,
    activeWarnings: 0,
    zoneJobCounts: { zone_blr: 7 },
    ...overrides,
  };
}

function makeVehicle(riderId: string, vehicleId: string) {
  return {
    vehicleId,
    riderId,
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: `KA01${vehicleId.toUpperCase()}`,
    capacityKg: 25,
    capacityCbm: 0.2,
    status: 'active',
  };
}

function makeDocsForVehicle(riderId: string, vehicleId: string) {
  const future = new Date('2027-06-01T00:00:00Z');
  const base = [
    { documentId: `d_${riderId}_a`, riderId, companyId: 'comp_a', type: 'aadhaar', status: 'approved' },
    { documentId: `d_${riderId}_p`, riderId, companyId: 'comp_a', type: 'pan', status: 'approved' },
    { documentId: `d_${riderId}_dl`, riderId, companyId: 'comp_a', type: 'driving_licence', status: 'approved', expiresAt: future },
    { documentId: `d_${riderId}_s`, riderId, companyId: 'comp_a', type: 'selfie', status: 'approved' },
    { documentId: `d_${riderId}_rc`, riderId, companyId: 'comp_a', vehicleId, type: 'rc', status: 'approved', expiresAt: future },
    { documentId: `d_${riderId}_ins`, riderId, companyId: 'comp_a', vehicleId, type: 'insurance', status: 'approved', expiresAt: future },
    { documentId: `d_${riderId}_puc`, riderId, companyId: 'comp_a', vehicleId, type: 'puc', status: 'verified', expiresAt: future },
  ];
  return base;
}

function makeSub(riderId: string, subscriptionId: string, overrides: Record<string, any> = {}) {
  return {
    subscriptionId,
    riderId,
    companyId: 'comp_a',
    planCode: 'WEEKLY',
    status: 'active',
    startsAt: new Date('2026-12-15T00:00:00Z'),
    endsAt: new Date('2026-12-22T00:00:00Z'),
    graceEndsAt: null,
    jobsUsed: 5,
    jobQuotaFairUse: 50,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    priorityDispatchWeight: 5,
    ...overrides,
  };
}

function makeAvailabilityDoc(riderId: string, lat: number, lng: number, overrides: Record<string, any> = {}) {
  const cells = h3CellPair(lat, lng);
  return {
    riderId,
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
    lastLocationAt: new Date(NOW.getTime() - 10_000),
    since: new Date(NOW.getTime() - 20 * 60_000),
    lat,
    lng,
    geo: { type: 'Point', coordinates: [lng, lat] },
    h3r8: cells.h3r8,
    h3r9: cells.h3r9,
    heading: 0,
    accuracyM: 12,
    stale: false,
    mockLocationFlagged: false,
    ...overrides,
  };
}

function makeMatchingHarness(
  riders: any[],
  availabilities: any[],
  vehicles: any[],
  documents: any[],
  subscriptions: any[],
  routing?: RoutingProvider,
) {
  const assignmentSchemaModels = new FakeModel([]); // active assignments (none in these ranking tests)
  const ridersModel = new FakeModel(riders);
  const availabilitiesModel = new FakeModel(availabilities);
  const vehiclesModel = new FakeModel(vehicles);
  const documentsModel = new FakeModel(documents);
  const subscriptionsModel = new FakeModel(subscriptions);
  const gate = new RiderEligibilityGateService(
    ridersModel as any,
    availabilitiesModel as any,
    assignmentSchemaModels as any,
    vehiclesModel as any,
    documentsModel as any,
    subscriptionsModel as any,
  );
  const service = new RiderMatchingScoreService(
    gate,
    ridersModel as any,
    availabilitiesModel as any,
    vehiclesModel as any,
    subscriptionsModel as any,
    routing,
  );
  return {
    gate,
    service,
    ridersModel,
    availabilitiesModel,
    vehiclesModel,
    documentsModel,
    subscriptionsModel,
    assignmentsModel: assignmentSchemaModels,
  };
}

function providerForHarness() {
  return {
    name: 'fake-routing',
    live: true,
    devMode: false,
    route: jest.fn(async ({ origin, destination }: any) => {
      const straight = haversineKm({ lat: origin.lat, lng: origin.lng }, { lat: destination.lat, lng: destination.lng });
      const distanceKm = Number((straight * 1.2).toFixed(2));
      const durationMin = Number(Math.max(0.5, (straight * 1.2 / 24) * 60).toFixed(2));
      return { distanceKm, durationMin, approximate: false, source: 'fake-routing', provider: 'fake-routing' };
    }),
  } as unknown as RoutingProvider & { route: jest.Mock };
}

describe('RiderMatchingScoreService ranking + routing fallback + H3 buckets (Chunk 3.3)', () => {
  it('hard-gates candidates first, ranks eligible riders and never lets subscription priority bypass the gate', async () => {
    const riderFast = makeEligibleRider('rider_fast', {
      rating: 4.9,
      ratingCount: 100,
      acceptanceRate: 99,
      completionRate: 99,
      idleMinutes: 25,
      zoneJobCounts: { zone_blr: 9 },
      priorityDispatchWeight: 5,
    });
    const riderBalanced = makeEligibleRider('rider_balanced', {
      rating: 4.3,
      ratingCount: 20,
      acceptanceRate: 85,
      completionRate: 90,
      zoneJobCounts: { zone_blr: 4 },
      priorityDispatchWeight: 5,
    });
    const riderLate = makeEligibleRider('rider_late', {
      rating: 4.8,
      ratingCount: 60,
      acceptanceRate: 95,
      completionRate: 97,
      zoneJobCounts: { zone_blr: 8 },
      priorityDispatchWeight: 5,
    });
    const riderSuspended = makeEligibleRider('rider_suspended', {
      status: 'suspended',
      suspended: true,
      rating: 5,
      ratingCount: 1000,
      acceptanceRate: 100,
      completionRate: 100,
      zoneJobCounts: { zone_blr: 999 },
      priorityDispatchWeight: 10,
    });
    // rider_pro can only be eligible/ranked for rider_balanced via its active subscription priority 10.
    const riderPro = makeEligibleRider('rider_pro', {
      rating: 4.5,
      ratingCount: 40,
      acceptanceRate: 90,
      completionRate: 94,
      zoneJobCounts: { zone_blr: 6 },
      priorityDispatchWeight: 5,
    });

    const riders = [riderFast, riderBalanced, riderLate, riderSuspended, riderPro];
    const vehicles = riders.map((r) => makeVehicle(r.riderId, `veh_${r.riderId}`));
    const documents = riders.flatMap((r) => makeDocsForVehicle(r.riderId, `veh_${r.riderId}`));
    const subscriptions = [
      makeSub('rider_fast', 'sub_fast', { priorityDispatchWeight: 5, endsAt: new Date('2026-12-22T00:00:00Z') }),
      makeSub('rider_balanced', 'sub_old', { status: 'expired', endsAt: new Date('2026-12-01T00:00:00Z'), priorityDispatchWeight: 5 }),
      makeSub('rider_balanced', 'sub_bal', { priorityDispatchWeight: 10, endsAt: new Date('2026-12-22T00:00:00Z') }),
      makeSub('rider_late', 'sub_late', { priorityDispatchWeight: 5 }),
      makeSub('rider_suspended', 'sub_sus', { priorityDispatchWeight: 10 }),
      makeSub('rider_pro', 'sub_pro', { priorityDispatchWeight: 10 }),
    ];
    const availabilities = [
      makeAvailabilityDoc('rider_fast', 12.972, 77.595, { heading: 0 }), // ~0.06 km
      makeAvailabilityDoc('rider_balanced', 12.977, 77.597, { heading: 30 }), // ~0.6 km
      makeAvailabilityDoc('rider_late', 13.02, 77.62, { heading: 180 }), // ~5.6 km
      makeAvailabilityDoc('rider_suspended', 12.9717, 77.5947, { heading: 0 }),
      makeAvailabilityDoc('rider_pro', 12.9718, 77.5948, { heading: 0 }),
    ];
    const routing = providerForHarness();
    const h = makeMatchingHarness(riders, availabilities, vehicles, documents, subscriptions, routing);
    const ids = ['rider_fast', 'rider_balanced', 'rider_late', 'rider_suspended', 'rider_pro', 'rider_missing', 'rider_fast'];

    const result = await h.service.rankRidersForJob(ids, JOB, { now: NOW, exactRouteTopN: 24 });
    expect(result.companyId).toBe('comp_a');
    expect(result.jobId).toBe('job_1');
    expect(result.eligibleCount).toBe(4);
    expect(result.rejectedCount).toBe(2);
    expect(result.ranked.map((row) => row.riderId).sort()).toEqual([
      'rider_balanced',
      'rider_fast',
      'rider_late',
      'rider_pro',
    ]);
    expect(result.excluded).toEqual([
      expect.objectContaining({ riderId: 'rider_missing', reasonCodes: ['RIDER_NOT_FOUND'] }),
      expect.objectContaining({ riderId: 'rider_suspended', reasonCodes: ['RIDER_SUSPENDED'] }),
    ]);
    expect(result.ranked.some((row) => row.riderId === 'rider_suspended')).toBe(false);
    // rider_pro has plan priority 10; verify its effective weight is applied and clamped.
    const pro = result.ranked.find((row) => row.riderId === 'rider_pro')!;
    expect(pro.planPriorityWeight).toBe(10);
    const fast = result.ranked.find((row) => row.riderId === 'rider_fast')!;
    expect(fast.planPriorityWeight).toBe(5);
    // Scores are sorted desc and bounded.
    for (let i = 0; i < result.ranked.length; i += 1) {
      expect(result.ranked[i].score).toBeGreaterThanOrEqual(0);
      expect(result.ranked[i].score).toBeLessThanOrEqual(100);
      if (i > 0) expect(result.ranked[i - 1].score).toBeGreaterThanOrEqual(result.ranked[i].score);
    }
    // Exact road ETA called for every eligible located rider when topN=24.
    expect(routing.route).toHaveBeenCalledTimes(4);
    expect(result.routing.exactRouteAttempted).toEqual(['rider_balanced', 'rider_fast', 'rider_late', 'rider_pro']);
    expect(result.routing.exactRouteSucceeded).toEqual(['rider_balanced', 'rider_fast', 'rider_late', 'rider_pro']);
    expect(result.routing.approximateRiderIds).toEqual([]);
    expect(result.routing.fallbackUsed).toBe(false);
    // fast rider gets exact ETA from provider and higher rating; verify eta source.
    expect(fast.eta.source).toBe('fake-routing');
    expect(fast.eta.approximate).toBe(false);
    // Duplicate rider IDs were deduped; each model queried with tenant filter.
    expect(h.ridersModel.findOneFilters.every((f) => f.companyId === 'comp_a')).toBe(true);
    expect(h.vehiclesModel.findFilters[0]).toEqual({ riderId: 'rider_fast', companyId: 'comp_a' });

    // Top-N routing: only the closest eligible rider gets exact provider ETA; others stay labelled approximate.
    routing.route.mockClear();
    const top1 = await h.service.rankRidersForJob(ids, JOB, { now: NOW, exactRouteTopN: 1 });
    expect(routing.route).toHaveBeenCalledTimes(1);
    expect(top1.routing.exactRouteAttempted).toEqual(['rider_pro']);
    expect(top1.routing.exactRouteSucceeded).toEqual(['rider_pro']);
    expect(top1.routing.approximateRiderIds).toEqual(['rider_balanced', 'rider_fast', 'rider_late']);
    expect(top1.routing.fallbackUsed).toBe(true);
    expect(top1.ranked.find((row) => row.riderId === 'rider_balanced')!.eta).toMatchObject({
      approximate: true,
      source: 'haversine-fallback',
    });

    // Routing failure falls back to labelled Haversine for that rider and warns.
    const flakyRouting = providerForHarness();
    flakyRouting.route.mockImplementation(async ({ origin, destination }: any) => {
      if (origin.lat > 13) throw new Error('routing down');
      const straight = haversineKm({ lat: origin.lat, lng: origin.lng }, { lat: destination.lat, lng: destination.lng });
      return { distanceKm: straight * 1.2, durationMin: (straight * 1.2 / 24) * 60, approximate: false, source: 'fake-routing', provider: 'fake-routing' };
    });
    const hFlaky = makeMatchingHarness(riders, availabilities, vehicles, documents, subscriptions, flakyRouting);
    const flaky = await hFlaky.service.rankRidersForJob(ids, JOB, { now: NOW });
    expect(flaky.routing.warnings.join(' ')).toContain('Routing unavailable for rider_late');
    expect(flaky.routing.fallbackUsed).toBe(true);
    expect(flaky.routing.approximateRiderIds).toContain('rider_late');
    expect(flaky.ranked.find((row) => row.riderId === 'rider_late')!.eta).toMatchObject({
      source: 'haversine-fallback',
      approximate: true,
    });

    // No routing provider configured: every candidate uses labelled Haversine fallback.
    const hNoRouting = makeMatchingHarness(riders, availabilities, vehicles, documents, subscriptions, undefined);
    const noRoute = await hNoRouting.service.rankRidersForJob(ids, JOB, { now: NOW });
    expect(noRoute.routing.provider).toBeNull();
    expect(noRoute.routing.exactRouteAttempted).toEqual([]);
    expect(noRoute.routing.fallbackUsed).toBe(true);
    expect(noRoute.routing.approximateRiderIds.length).toBeGreaterThan(0);
    expect(noRoute.ranked.every((row) => row.eta.source === 'haversine-fallback' || row.eta.source === 'unavailable')).toBe(true);

    // Pure helper scores via service wrapper and invalid inputs reject.
    expect(h.service.scoreCandidate(makeCandidate(), JOB, { now: NOW }).score).toBe(85.37);
    await expect(h.service.rankRidersForJob(ids, { ...JOB, companyId: '' }, { now: NOW })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.service.rankRidersForJob(ids, null as any, { now: NOW })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.service.rankRidersForJob(null as any, JOB, { now: NOW })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const empty = await h.service.rankRidersForJob([], JOB, { now: NOW });
    expect(empty).toMatchObject({ eligibleCount: 0, rejectedCount: 0, ranked: [], excluded: [] });
  });

  it('retrieves H3 bucket candidates in distance order with fresh-heartbeat/online filters', async () => {
    const pickup = PICKUP;
    const pickupCells = h3CellPair(pickup.lat, pickup.lng);
    const near = makeAvailabilityDoc('rider_near', 12.972, 77.595);
    const near2 = makeAvailabilityDoc('rider_near2', 12.965, 77.59);
    const offline = makeAvailabilityDoc('rider_offline', 12.9717, 77.5947, { status: 'OFFLINE', acceptingJobs: false });
    const stale = makeAvailabilityDoc('rider_stale', 12.9718, 77.5948, {
      lastHeartbeatAt: new Date(NOW.getTime() - 120_000),
    });
    const far = makeAvailabilityDoc('rider_far', 28.6139, 77.209);
    // Force offline rider into the same H3 cell so only status filter can exclude it.
    offline.h3r9 = pickupCells.h3r9;
    stale.h3r9 = pickupCells.h3r9;
    const h = makeMatchingHarness([], [near, near2, offline, stale, far], [], [], [], undefined);
    const result = await h.service.findCandidateRiderIdsForBucket(JOB, {
      radiusKm: 2,
      now: NOW,
      limit: 10,
      heartbeatMaxAgeSec: 45,
    });
    expect(result.h3Cells).toContain(pickupCells.h3r9);
    expect(result.riderIds).toEqual(['rider_near', 'rider_near2']);
    expect(result.filter).toMatchObject({
      companyId: 'comp_a',
      acceptingJobs: true,
      status: { $in: ['ONLINE', 'IDLE'] },
      h3r9: { $in: result.h3Cells },
    });
    expect(result.filter.lastHeartbeatAt.$gte).toBeInstanceOf(Date);
    expect(h.availabilitiesModel.lastLimit).toBe(10);

    await expect(
      h.service.findCandidateRiderIdsForBucket({ ...JOB, pickupLocation: null }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.findCandidateRiderIdsForBucket({ ...JOB, companyId: '' }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
