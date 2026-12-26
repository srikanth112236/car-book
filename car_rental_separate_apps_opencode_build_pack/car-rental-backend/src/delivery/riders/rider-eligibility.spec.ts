import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  DEFAULT_CHAIN_MAX_DISTANCE_KM,
  DEFAULT_CHAIN_MAX_ETA_MIN,
  DEFAULT_HEARTBEAT_MAX_AGE_SECONDS,
  DEFAULT_LOCATION_MAX_ACCURACY_M,
  DEFAULT_WAVE_LIMITS,
  evaluateRiderEligibility,
  resolveChainMaxDistanceKm,
  resolveChainMaxEtaMin,
  resolveHeartbeatMaxAgeSeconds,
  resolveLocationMaxAccuracyM,
  resolveRiderEligibilityPolicy,
  type EligibilityDocumentInput,
  type EligibilityJobContext,
  type RiderEligibilityInput,
  type RiderEligibilityOptions,
  type RiderEligibilityResult,
} from './rider-eligibility';
import {
  RiderEligibilityGateService,
  type RiderEligibilityMetrics,
} from './rider-eligibility.service';
import { RiderVehicleSchema } from './schemas/rider-vehicle.schema';
import { RiderDocumentRecordSchema } from './schemas/rider-document.schema';
import { RiderSubscriptionSchema } from './schemas/rider-subscription.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const FUTURE = new Date('2027-06-01T00:00:00.000Z');
const PAST = new Date('2026-12-01T00:00:00.000Z');

const JOB: EligibilityJobContext = {
  jobId: 'job_1',
  companyId: 'comp_a',
  vehicleClass: '2W',
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  startAt: NOW,
  parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
  wave: 1,
  routeServiceable: true,
  serviceZoneActive: true,
};

function makeRider(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-11-01T00:00:00Z'),
    documentsVerified: true,
    documentsExpireAt: FUTURE,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    suspended: false,
    supportBlocked: false,
    cooldownUntil: null,
    penaltyHoldUntil: null,
    subscriptionStatus: 'active',
    subscriptionPlanCode: 'WEEKLY',
    subscriptionExpiresAt: new Date('2026-12-22T00:00:00Z'),
    subscriptionGraceEndsAt: null,
    jobQuotaFairUse: 50,
    jobsUsedInPeriod: 5,
    ...overrides,
  };
}

function makeAvailability(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
    lastLocationAt: new Date(NOW.getTime() - 10_000),
    lat: 12.9716,
    lng: 77.5946,
    geo: { type: 'Point', coordinates: [77.5946, 12.9716] },
    accuracyM: 12,
    stale: false,
    mockLocationFlagged: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Record<string, any> = {}) {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: 'KA01AB1234',
    capacityKg: 25,
    capacityCbm: 0.2,
    status: 'active',
    ...overrides,
  };
}

function makeDocuments(overrides: EligibilityDocumentInput[] = []): EligibilityDocumentInput[] {
  const base: EligibilityDocumentInput[] = [
    { documentId: 'd1', riderId: 'rider_1', companyId: 'comp_a', type: 'aadhaar', status: 'approved' },
    { documentId: 'd2', riderId: 'rider_1', companyId: 'comp_a', type: 'pan', status: 'approved' },
    {
      documentId: 'd3',
      riderId: 'rider_1',
      companyId: 'comp_a',
      type: 'driving_licence',
      status: 'approved',
      expiresAt: new Date('2028-01-01T00:00:00Z'),
    },
    { documentId: 'd4', riderId: 'rider_1', companyId: 'comp_a', type: 'selfie', status: 'approved' },
    {
      documentId: 'd5',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'rc',
      status: 'approved',
      expiresAt: new Date('2028-01-01T00:00:00Z'),
    },
    {
      documentId: 'd6',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'insurance',
      status: 'approved',
      expiresAt: FUTURE,
    },
    {
      documentId: 'd7',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'puc',
      status: 'verified',
      expiresAt: FUTURE,
    },
  ];
  return [...base, ...overrides];
}

function makeSubscription(overrides: Record<string, any> = {}) {
  return {
    subscriptionId: 'sub_1',
    riderId: 'rider_1',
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
    ...overrides,
  };
}

function baseCandidate(overrides: Partial<RiderEligibilityInput> = {}): RiderEligibilityInput {
  return {
    rider: makeRider(),
    availability: makeAvailability(),
    vehicle: makeVehicle(),
    documents: makeDocuments(),
    subscription: makeSubscription(),
    activeAssignments: [],
    ...overrides,
  };
}

function run(
  mutate?: (candidate: RiderEligibilityInput, job: EligibilityJobContext) => void,
  jobOverrides: Partial<EligibilityJobContext> = {},
  options: RiderEligibilityOptions = {},
  candidateOverrides: Partial<RiderEligibilityInput> = {},
): RiderEligibilityResult {
  const candidate = baseCandidate(candidateOverrides);
  const job = { ...JOB, ...jobOverrides };
  if (mutate) mutate(candidate, job);
  return evaluateRiderEligibility(candidate, job, { now: NOW, ...options });
}

describe('hard eligibility gate policy config (Chunk 3.2)', () => {
  it('resolves heartbeat/accuracy/batching/chain/wave policy defaults, env overrides and clamps', () => {
    expect(resolveHeartbeatMaxAgeSeconds({})).toBe(45);
    expect(resolveHeartbeatMaxAgeSeconds({ DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '30' })).toBe(30);
    expect(resolveHeartbeatMaxAgeSeconds({ DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '1' })).toBe(5);
    expect(resolveHeartbeatMaxAgeSeconds({ DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '9999' })).toBe(300);
    expect(resolveHeartbeatMaxAgeSeconds({ DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: 'abc' })).toBe(45);

    expect(resolveLocationMaxAccuracyM({})).toBe(150);
    expect(resolveLocationMaxAccuracyM({ DELIVERY_LOCATION_MAX_ACCURACY_M: '80' })).toBe(80);
    expect(resolveLocationMaxAccuracyM({ DELIVERY_LOCATION_MAX_ACCURACY_M: '1' })).toBe(10);
    expect(resolveLocationMaxAccuracyM({ DELIVERY_LOCATION_MAX_ACCURACY_M: '99999' })).toBe(5000);
    expect(resolveLocationMaxAccuracyM({ DELIVERY_LOCATION_MAX_ACCURACY_M: 'x' })).toBe(150);

    expect(resolveChainMaxDistanceKm({})).toBe(DEFAULT_CHAIN_MAX_DISTANCE_KM);
    expect(resolveChainMaxDistanceKm({ DELIVERY_CHAIN_MAX_DISTANCE_KM: '0.4' })).toBe(0.4);
    expect(resolveChainMaxDistanceKm({ DELIVERY_CHAIN_MAX_DISTANCE_KM: '99' })).toBe(5);
    expect(resolveChainMaxDistanceKm({ DELIVERY_CHAIN_MAX_DISTANCE_KM: 'x' })).toBe(0.5);
    expect(resolveChainMaxEtaMin({})).toBe(DEFAULT_CHAIN_MAX_ETA_MIN);
    expect(resolveChainMaxEtaMin({ DELIVERY_CHAIN_MAX_ETA_MIN: '1.5' })).toBe(1.5);
    expect(resolveChainMaxEtaMin({ DELIVERY_CHAIN_MAX_ETA_MIN: '99' })).toBe(30);

    const defaultPolicy = resolveRiderEligibilityPolicy({ env: {} });
    expect(defaultPolicy).toMatchObject({
      heartbeatMaxAgeSec: DEFAULT_HEARTBEAT_MAX_AGE_SECONDS,
      locationMaxAccuracyM: DEFAULT_LOCATION_MAX_ACCURACY_M,
      allowBatching: false,
      chainMaxDistanceKm: DEFAULT_CHAIN_MAX_DISTANCE_KM,
      chainMaxEtaMin: DEFAULT_CHAIN_MAX_ETA_MIN,
      requireDropZone: true,
      requireDocuments: true,
      allowGrace: true,
      allowCancelledAtPeriodEnd: true,
      requiredKycDocuments: ['aadhaar', 'pan', 'driving_licence', 'selfie'],
      requiredVehicleDocuments: ['rc', 'insurance', 'puc'],
      waveLimits: DEFAULT_WAVE_LIMITS,
    });
    expect(
      resolveRiderEligibilityPolicy({
        env: {
          DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '30',
          DELIVERY_LOCATION_MAX_ACCURACY_M: '100',
          DELIVERY_BATCHING_ENABLED: 'true',
          DELIVERY_CHAIN_MAX_DISTANCE_KM: '0.75',
          DELIVERY_CHAIN_MAX_ETA_MIN: '3',
        },
      }),
    ).toMatchObject({
      heartbeatMaxAgeSec: 30,
      locationMaxAccuracyM: 100,
      allowBatching: true,
      chainMaxDistanceKm: 0.75,
      chainMaxEtaMin: 3,
    });
    const custom = resolveRiderEligibilityPolicy({
      allowBatching: true,
      chainMaxDistanceKm: 0.2,
      chainMaxEtaMin: 1,
      requireDropZone: false,
      requiredKycDocuments: ['aadhaar'],
      requiredVehicleDocuments: ['rc'],
      requireDocuments: false,
      allowGrace: false,
      allowCancelledAtPeriodEnd: false,
      waveLimits: { 1: { maxDistanceKm: 1.5, maxEtaMin: 6 } },
    });
    expect(custom).toMatchObject({
      allowBatching: true,
      chainMaxDistanceKm: 0.2,
      chainMaxEtaMin: 1,
      requireDropZone: false,
      requiredKycDocuments: ['aadhaar'],
      requiredVehicleDocuments: ['rc'],
      requireDocuments: false,
      allowGrace: false,
      allowCancelledAtPeriodEnd: false,
    });
    expect(custom.waveLimits[1]).toEqual({ maxDistanceKm: 1.5, maxEtaMin: 6 });
    expect(custom.waveLimits[2]).toEqual(DEFAULT_WAVE_LIMITS[2]);
  });
});

describe('hard eligibility gate passing candidate + full failing-condition matrix (Chunk 3.2)', () => {
  it('marks a fully eligible candidate eligible with every category passing and no warnings', () => {
    const result = run(undefined, {}, {}, { distanceToPickupKm: 1.2, etaToPickupMin: 5 });
    expect(result).toMatchObject({
      eligible: true,
      riderId: 'rider_1',
      jobId: 'job_1',
      companyId: 'comp_a',
      evaluatedAt: NOW.toISOString(),
      reasonCodes: [],
      blockingReasons: [],
    });
    expect(result.warnings).toEqual([]);
    for (const category of Object.keys(result.checks)) {
      expect(result.checks[category as keyof typeof result.checks]).toEqual({ passed: true, codes: [] });
    }
    expect(result.policy).toMatchObject({
      heartbeatMaxAgeSec: 45,
      locationMaxAccuracyM: 150,
      allowBatching: false,
      chainMaxDistanceKm: 0.5,
      chainMaxEtaMin: 2,
      requireDropZone: true,
      wave: 1,
      waveMaxDistanceKm: 2,
      waveMaxEtaMin: 8,
    });

    // IDLE is also online; geo coords can replace lat/lng; boundaries pass.
    const boundary = run((c) => {
      (c.availability as any).status = 'IDLE';
      delete (c.availability as any).lat;
      delete (c.availability as any).lng;
      (c.availability as any).accuracyM = 150;
      (c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 45_000);
    }, { wave: 1 }, {}, { distanceToPickupKm: 2, etaToPickupMin: 8 });
    expect(boundary.eligible).toBe(true);
    expect(boundary.reasonCodes).toEqual([]);

    // Bounds job context validation.
    expect(() => evaluateRiderEligibility(baseCandidate(), { ...JOB, companyId: '' })).toThrow(BadRequestException);
    expect(() => evaluateRiderEligibility(baseCandidate(), { ...JOB, vehicleClass: '' })).toThrow(BadRequestException);
  });

  it('blocks missing/not-active/suspended/wrong-company/pending-KYC riders', () => {
    expect(run((c) => (c.rider = null as any))).toMatchObject({
      eligible: false,
      riderId: null,
      reasonCodes: ['RIDER_NOT_FOUND'],
    });
    const company = run((c) => (c.rider!.companyId = 'comp_b'));
    expect(company.eligible).toBe(false);
    expect(company.reasonCodes).toContain('RIDER_COMPANY_MISMATCH');
    expect(company.checks.profile.passed).toBe(false);

    for (const status of ['pending_kyc', 'inactive', 'blocked']) {
      const res = run((c) => (c.rider!.status = status));
      expect(res.eligible).toBe(false);
      expect(res.reasonCodes).toEqual(['RIDER_NOT_ACTIVE']);
    }
    const suspendedFlag = run((c) => (c.rider!.suspended = true));
    expect(suspendedFlag.reasonCodes).toEqual(['RIDER_SUSPENDED']);
    const suspendedStatus = run((c) => (c.rider!.status = 'suspended'));
    expect(suspendedStatus.reasonCodes).toEqual(['RIDER_SUSPENDED']);

    for (const kyc of ['pending', 'under_review', 'rejected', 'expired', undefined]) {
      const res = run((c) => (c.rider!.kycStatus = kyc));
      expect(res.reasonCodes).toContain('KYC_NOT_APPROVED');
    }
  });

  it('validates required KYC + vehicle documents (missing/not-approved/expired) with snapshot fallback', () => {
    const missingPan = run((c) => {
      c.documents = (c.documents as any[]).filter((d) => d.type !== 'pan');
    });
    expect(missingPan.eligible).toBe(false);
    expect(missingPan.reasonCodes).toEqual(['DOCUMENT_MISSING']);
    expect(missingPan.blockingReasons[0].detail).toMatchObject({ type: 'pan' });
    expect(missingPan.checks.documents.passed).toBe(false);

    for (const type of ['aadhaar', 'driving_licence', 'selfie', 'rc', 'insurance', 'puc']) {
      const res = run((c) => {
        c.documents = (c.documents as any[]).filter((d) => d.type !== type);
      });
      expect(res.reasonCodes).toContain('DOCUMENT_MISSING');
    }

    const pendingInsurance = run((c) => {
      (c.documents as any[]).find((d) => d.type === 'insurance').status = 'pending';
    });
    expect(pendingInsurance.reasonCodes).toEqual(['DOCUMENT_NOT_APPROVED']);
    expect(pendingInsurance.blockingReasons[0].detail).toMatchObject({ type: 'insurance', status: 'pending' });

    const expiredPuc = run((c) => {
      (c.documents as any[]).find((d) => d.type === 'puc').expiresAt = PAST;
    });
    expect(expiredPuc.reasonCodes).toEqual(['DOCUMENT_EXPIRED']);
    expect(expiredPuc.blockingReasons[0].detail).toMatchObject({ type: 'puc' });

    const rejectedStatus = run((c) => {
      (c.documents as any[]).find((d) => d.type === 'selfie').status = 'rejected';
    });
    expect(rejectedStatus.reasonCodes).toEqual(['DOCUMENT_NOT_APPROVED']);

    // A newer approved upload passes even when an older same-type copy is rejected.
    const superseded = run((c) => {
      (c.documents as any[]).push(
        { documentId: 'old', type: 'insurance', vehicleId: 'veh_1', status: 'rejected', expiresAt: FUTURE },
        { documentId: 'new', type: 'insurance', vehicleId: 'veh_1', status: 'approved', expiresAt: FUTURE },
      );
    });
    expect(superseded.eligible).toBe(true);

    // Wrong-vehicle document does not satisfy vehicle requirement.
    const wrongVehicleDoc = run((c) => {
      (c.documents as any[]).find((d) => d.type === 'rc').vehicleId = 'veh_other';
    });
    expect(wrongVehicleDoc.reasonCodes).toEqual(['DOCUMENT_MISSING']);

    // Snapshot fallback when no documents array is supplied.
    const snapshotOk = run((c) => {
      delete (c as any).documents;
      c.rider!.documentsVerified = true;
      c.rider!.documentsExpireAt = FUTURE;
    });
    expect(snapshotOk.eligible).toBe(true);
    const snapshotUnverified = run((c) => {
      delete (c as any).documents;
      c.rider!.documentsVerified = false;
    });
    expect(snapshotUnverified.reasonCodes).toEqual(['DOCUMENTS_NOT_VERIFIED']);
    const snapshotExpired = run((c) => {
      delete (c as any).documents;
      c.rider!.documentsVerified = true;
      c.rider!.documentsExpireAt = PAST;
    });
    expect(snapshotExpired.reasonCodes).toEqual(['DOCUMENTS_EXPIRED']);

    // Snapshot-only rider doesn't need docs array but can skip docs check explicitly.
    const skipped = run(
      (c) => {
        c.documents = [];
      },
      {},
      { requireDocuments: false },
    );
    expect(skipped.eligible).toBe(true);
  });

  it('validates subscription status/window/company/zone/class/quota and grace/cancelled-period-end variants', () => {
    const none = run((c) => {
      c.subscription = null as any;
    });
    expect(none.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);
    const snapNoneExplicit = run((c) => {
      c.subscription = undefined;
      c.rider = makeRider({ subscriptionStatus: 'none' });
    });
    expect(snapNoneExplicit.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);

    for (const status of ['none', 'scheduled', 'past_due', 'expired', 'admin_suspended']) {
      const res = run((c) => ((c.subscription as any).status = status));
      expect(res.eligible).toBe(false);
      expect(res.reasonCodes).toContain('SUBSCRIPTION_INACTIVE');
      expect(res.checks.subscription.passed).toBe(false);
    }

    const company = run((c) => ((c.subscription as any).companyId = 'comp_b'));
    expect(company.reasonCodes).toContain('SUBSCRIPTION_COMPANY_MISMATCH');

    const futureStart = run((c) => ((c.subscription as any).startsAt = new Date('2026-12-20T00:00:00Z')));
    expect(futureStart.reasonCodes).toEqual(['SUBSCRIPTION_NOT_STARTED']);
    const expiredEnd = run((c) => ((c.subscription as any).endsAt = new Date('2026-12-19T09:59:59Z')));
    expect(expiredEnd.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    // Chunk 5.7: plan ending exactly at job start is expired (strict coverage).
    const boundaryEnd = run(
      (c) => ((c.subscription as any).endsAt = new Date('2026-12-19T10:00:00.000Z')),
      { startAt: new Date('2026-12-19T10:00:00.000Z'), pickupSlotAt: null },
    );
    expect(boundaryEnd.eligible).toBe(false);
    expect(boundaryEnd.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    const futureJobStartExpired = run(
      (c) => {
        (c.subscription as any).status = 'active';
        (c.subscription as any).endsAt = new Date('2026-12-19T10:30:00.000Z');
      },
      { startAt: new Date('2026-12-19T11:00:00.000Z'), pickupSlotAt: null },
    );
    expect(futureJobStartExpired.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);

    const renewalDue = run((c) => ((c.subscription as any).status = 'renewal_due'));
    expect(renewalDue.eligible).toBe(true);
    expect(renewalDue.warnings.length).toBe(1);

    const graceOk = run((c) => {
      (c.subscription as any).status = 'grace';
      (c.subscription as any).endsAt = new Date('2026-12-19T09:00:00Z');
      (c.subscription as any).graceEndsAt = new Date('2026-12-19T12:00:00Z');
    });
    expect(graceOk.eligible).toBe(true);
    expect(graceOk.warnings.join(' ')).toContain('grace');
    const graceExpired = run((c) => {
      (c.subscription as any).status = 'grace';
      (c.subscription as any).endsAt = new Date('2026-12-19T09:00:00Z');
      (c.subscription as any).graceEndsAt = new Date('2026-12-19T09:30:00Z');
    });
    expect(graceExpired.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    const graceDisabled = run(
      (c) => {
        (c.subscription as any).status = 'grace';
        (c.subscription as any).graceEndsAt = new Date('2026-12-19T12:00:00Z');
      },
      {},
      { allowGrace: false },
    );
    expect(graceDisabled.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);

    const cancelOk = run((c) => ((c.subscription as any).status = 'cancelled_at_period_end'));
    expect(cancelOk.eligible).toBe(true);
    expect(cancelOk.warnings.join(' ')).toContain('cancelled_at_period_end');
    const cancelExpired = run((c) => {
      (c.subscription as any).status = 'cancelled_at_period_end';
      (c.subscription as any).endsAt = PAST;
    });
    expect(cancelExpired.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    const cancelDisabled = run(
      (c) => ((c.subscription as any).status = 'cancelled_at_period_end'),
      {},
      { allowCancelledAtPeriodEnd: false },
    );
    expect(cancelDisabled.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);

    const zone = run((c) => ((c.subscription as any).zoneIds = ['zone_other']));
    expect(zone.reasonCodes).toEqual(['SUBSCRIPTION_ZONE_NOT_COVERED']);
    const dropZone = run(
      (c) => {
        (c.subscription as any).zoneIds = ['zone_blr'];
        (c.rider as any).zoneIds = ['zone_blr', 'zone_drop_other'];
      },
      { dropZoneId: 'zone_drop_other' },
    );
    expect(dropZone.reasonCodes).toEqual(['SUBSCRIPTION_ZONE_NOT_COVERED']);
    expect(
      run(
        (c) => ((c.subscription as any).zoneIds = ['zone_blr']),
        { dropZoneId: 'zone_drop_other' },
        { requireDropZone: false },
      ).eligible,
    ).toBe(true);
    const allZones = run((c) => ((c.subscription as any).zoneIds = []));
    expect(allZones.eligible).toBe(true);

    const klass = run((c) => ((c.subscription as any).vehicleClasses = ['3W']));
    expect(klass.reasonCodes).toEqual(['SUBSCRIPTION_CLASS_NOT_COVERED']);
    const allClasses = run((c) => ((c.subscription as any).vehicleClasses = []));
    expect(allClasses.eligible).toBe(true);

    const quotaHit = run((c) => {
      (c.subscription as any).jobQuotaFairUse = 5;
      (c.subscription as any).jobsUsed = 5;
    });
    expect(quotaHit.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    expect(quotaHit.blockingReasons[0].detail).toEqual({ used: 5, quota: 5 });
    expect(run((c) => ((c.subscription as any).jobsUsed = 4)).eligible).toBe(true);
    // Chunk 5.7: quota 0 blocks all offers; one over quota stays blocked.
    const zeroQuota = run((c) => {
      (c.subscription as any).jobQuotaFairUse = 0;
      (c.subscription as any).jobsUsed = 0;
    });
    expect(zeroQuota.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    expect(zeroQuota.blockingReasons[0].detail).toEqual({ used: 0, quota: 0 });
    const overQuota = run((c) => {
      (c.subscription as any).jobQuotaFairUse = 3;
      (c.subscription as any).jobsUsed = 4;
    });
    expect(overQuota.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    expect(overQuota.blockingReasons[0].detail).toEqual({ used: 4, quota: 3 });
    const unlimited = run((c) => {
      delete (c.subscription as any).jobQuotaFairUse;
      (c.subscription as any).jobsUsed = 9999;
    });
    expect(unlimited.eligible).toBe(true);

    // Snapshot fallback when no subscription row exists (undefined, not null).
    const snapOk = run((c) => {
      c.subscription = undefined;
      c.rider = makeRider({
        subscriptionStatus: 'active',
        subscriptionExpiresAt: new Date('2026-12-22T00:00:00Z'),
        jobQuotaFairUse: 5,
        jobsUsedInPeriod: 2,
      });
    });
    expect(snapOk.eligible).toBe(true);
    const snapQuotaHit = run((c) => {
      c.subscription = undefined;
      c.rider = makeRider({
        subscriptionStatus: 'active',
        subscriptionExpiresAt: new Date('2026-12-22T00:00:00Z'),
        jobQuotaFairUse: 5,
        jobsUsedInPeriod: 5,
      });
    });
    expect(snapQuotaHit.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    const snapExpired = run((c) => {
      c.subscription = undefined;
      c.rider = makeRider({
        subscriptionStatus: 'active',
        subscriptionExpiresAt: PAST,
      });
    });
    expect(snapExpired.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    const snapNone = run((c) => {
      c.subscription = undefined;
      c.rider = makeRider({ subscriptionStatus: 'none' });
    });
    expect(snapNone.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);
  });

  it('validates active vehicle, class match, company and weight/volume capacity boundaries', () => {
    expect(run((c) => (c.vehicle = null)).reasonCodes).toEqual(['VEHICLE_MISSING']);
    expect(run((c) => (c.vehicle = undefined)).reasonCodes).toEqual(['VEHICLE_MISSING']);
    for (const status of ['inactive', 'suspended', 'expired']) {
      const res = run((c) => ((c.vehicle as any).status = status));
      expect(res.reasonCodes).toEqual(['VEHICLE_INACTIVE']);
      expect(res.checks.vehicle.passed).toBe(false);
    }
    expect(run((c) => ((c.vehicle as any).status = undefined)).reasonCodes).toEqual(['VEHICLE_INACTIVE']);
    expect(run((c) => ((c.vehicle as any).companyId = 'comp_b')).reasonCodes).toEqual(['VEHICLE_COMPANY_MISMATCH']);
    expect(run((c) => ((c.vehicle as any).vehicleClass = '3W')).reasonCodes).toEqual(['VEHICLE_CLASS_MISMATCH']);
    const riderClass = run((c) => ((c.rider as any).vehicleClasses = ['3W']));
    expect(riderClass.reasonCodes).toEqual(['RIDER_VEHICLE_CLASS_NOT_ENABLED']);

    expect(
      run((c) => ((c.vehicle as any).capacityKg = 1.99)).reasonCodes,
    ).toEqual(['VEHICLE_CAPACITY_WEIGHT_EXCEEDED']);
    expect(run((c) => ((c.vehicle as any).capacityKg = 2)).eligible).toBe(true);
    expect(run((c) => delete (c.vehicle as any).capacityKg).reasonCodes).toEqual([
      'VEHICLE_CAPACITY_WEIGHT_EXCEEDED',
    ]);

    expect(
      run((c) => ((c.vehicle as any).capacityCbm = 0.0029)).reasonCodes,
    ).toEqual(['VEHICLE_CAPACITY_VOLUME_EXCEEDED']);
    expect(run((c) => ((c.vehicle as any).capacityCbm = 0.003)).eligible).toBe(true);
    // Missing/invalid volume capacity has its own reason (distinct from a real shortfall).
    expect(run((c) => delete (c.vehicle as any).capacityCbm).reasonCodes).toEqual([
      'VEHICLE_CAPACITY_VOLUME_MISSING',
    ]);
    expect(run((c) => ((c.vehicle as any).capacityCbm = 0)).reasonCodes).toEqual([
      'VEHICLE_CAPACITY_VOLUME_MISSING',
    ]);
    // No parcel means capacity checks are skipped.
    expect(
      run((c) => {
        (c.vehicle as any).capacityKg = 1;
        (c.vehicle as any).capacityCbm = 0;
      }, { parcel: null }).eligible,
    ).toBe(true);
  });

  it('validates availability, acceptingJobs, heartbeat freshness and custom thresholds', () => {
    const missing = run((c) => (c.availability = null));
    expect(missing.reasonCodes).toEqual(expect.arrayContaining(['RIDER_OFFLINE', 'LOCATION_MISSING']));
    expect(missing.checks.availability.passed).toBe(false);
    expect(missing.checks.location.passed).toBe(false);

    for (const status of ['OFFLINE', 'PAUSED', 'BUSY']) {
      const res = run((c) => ((c.availability as any).status = status));
      expect(res.reasonCodes).toContain('RIDER_OFFLINE');
      expect(res.checks.availability.passed).toBe(false);
    }
    expect(run((c) => ((c.availability as any).status = 'IDLE')).eligible).toBe(true);
    expect(
      run((c) => ((c.availability as any).companyId = 'comp_b')).reasonCodes,
    ).toContain('AVAILABILITY_COMPANY_MISMATCH');
    expect(run((c) => ((c.availability as any).acceptingJobs = false)).reasonCodes).toEqual([
      'NOT_ACCEPTING_JOBS',
    ]);
    expect(run((c) => ((c.availability as any).acceptingJobs = undefined)).reasonCodes).toEqual([
      'NOT_ACCEPTING_JOBS',
    ]);

    const noHeartbeat = run((c) => delete (c.availability as any).lastHeartbeatAt);
    expect(noHeartbeat.reasonCodes).toEqual(['HEARTBEAT_STALE']);
    expect(
      run((c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 46_000))).reasonCodes,
    ).toEqual(['HEARTBEAT_STALE']);
    expect(
      run((c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() + 60_000))).reasonCodes,
    ).toEqual(['HEARTBEAT_STALE']);
    expect(
      run((c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 45_001))).reasonCodes,
    ).toEqual(['HEARTBEAT_STALE']);
    expect(
      run((c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 45_000))).eligible,
    ).toBe(true);
    // Custom threshold + env override.
    expect(
      run(
        (c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 31_000)),
        {},
        { heartbeatMaxAgeSec: 30 },
      ).reasonCodes,
    ).toEqual(['HEARTBEAT_STALE']);
    expect(
      run(
        (c) => ((c.availability as any).lastHeartbeatAt = new Date(NOW.getTime() - 31_000)),
        {},
        { env: { DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '60' } },
      ).eligible,
    ).toBe(true);
    expect(run(undefined, {}, { heartbeatMaxAgeSec: 2 }).policy.heartbeatMaxAgeSec).toBe(5);
  });

  it('validates location presence/accuracy/staleness/spoofing', () => {
    const noGeo = run((c) => {
      delete (c.availability as any).lat;
      delete (c.availability as any).lng;
      delete (c.availability as any).geo;
    });
    expect(noGeo.reasonCodes).toEqual(['LOCATION_MISSING']);
    const badGeo = run((c) => {
      (c.availability as any).lat = 91;
      (c.availability as any).lng = 77;
      delete (c.availability as any).geo;
    });
    expect(badGeo.reasonCodes).toEqual(['LOCATION_MISSING']);

    expect(run((c) => ((c.availability as any).accuracyM = 151)).reasonCodes).toEqual(['LOCATION_INACCURATE']);
    expect(run((c) => delete (c.availability as any).accuracyM).reasonCodes).toEqual(['LOCATION_INACCURATE']);
    expect(run((c) => ((c.availability as any).accuracyM = 150)).eligible).toBe(true);
    expect(
      run(
        (c) => ((c.availability as any).accuracyM = 120),
        {},
        { locationMaxAccuracyM: 100 },
      ).reasonCodes,
    ).toEqual(['LOCATION_INACCURATE']);

    expect(run((c) => ((c.availability as any).stale = true)).reasonCodes).toEqual(['LOCATION_STALE']);
    expect(
      run((c) => ((c.availability as any).lastLocationAt = new Date(NOW.getTime() - 46_000))).reasonCodes,
    ).toEqual(['LOCATION_STALE']);
    expect(
      run((c) => ((c.availability as any).lastLocationAt = new Date(NOW.getTime() - 45_000))).eligible,
    ).toBe(true);
    expect(
      run((c) => ((c.availability as any).mockLocationFlagged = true)).reasonCodes,
    ).toEqual(['LOCATION_SPOOFED']);
  });

  it('enforces zero active jobs, multiple-job block, explicit batching and chained-drop limits', () => {
    expect(
      run((c) => (c.activeAssignments = [{ status: 'arrived_pickup', isActive: true }])).reasonCodes,
    ).toEqual(['RIDER_ALREADY_ON_ACTIVE_JOB']);
    expect(
      run((c) => (c.activeJobCount = 1)).reasonCodes,
    ).toEqual(['RIDER_ALREADY_ON_ACTIVE_JOB']);

    const multiple = run((c) => {
      c.activeAssignments = [
        { status: 'arrived_drop', isActive: true },
        { status: 'accepted', isActive: true },
      ];
    });
    expect(multiple.reasonCodes).toEqual(['MULTIPLE_ACTIVE_JOBS']);
    expect(run((c) => (c.activeJobCount = 2)).reasonCodes).toEqual(['MULTIPLE_ACTIVE_JOBS']);
    // Inactive history rows are ignored.
    expect(
      run((c) => {
        c.activeAssignments = [
          { status: 'completed', isActive: false },
          { status: 'cancelled', isActive: false },
        ];
      }).eligible,
    ).toBe(true);

    const active = [{ status: 'arrived_drop', isActive: true }];
    const chainOk = run(
      (c) => {
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.4;
        c.chainEtaToDropMin = 1.5;
      },
      {},
      { allowBatching: true },
    );
    expect(chainOk.eligible).toBe(true);
    // BUSY status is accepted only when batching is explicitly allowed.
    const busyChain = run(
      (c) => {
        (c.availability as any).status = 'BUSY';
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.5;
        c.chainEtaToDropMin = 2;
      },
      {},
      { allowBatching: true },
    );
    expect(busyChain.eligible).toBe(true);
    expect(
      run((c) => {
        (c.availability as any).status = 'BUSY';
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.5;
        c.chainEtaToDropMin = 2;
      }).reasonCodes,
    ).toEqual(['RIDER_OFFLINE', 'RIDER_ALREADY_ON_ACTIVE_JOB']);

    const nearStatus = run(
      (c) => {
        c.activeAssignments = [{ status: 'assigned', isActive: true }];
        c.chainDistanceToDropKm = 0.2;
        c.chainEtaToDropMin = 1;
      },
      {},
      { allowBatching: true },
    );
    expect(nearStatus.reasonCodes).toEqual(['ACTIVE_JOB_NOT_NEAR_COMPLETION']);
    for (const status of ['in_transit', 'arrived_drop']) {
      expect(
        run(
          (c) => {
            c.activeAssignments = [{ status, isActive: true }];
            c.chainDistanceToDropKm = 0.2;
            c.chainEtaToDropMin = 1;
          },
          {},
          { allowBatching: true },
        ).eligible,
      ).toBe(true);
    }

    const far = run(
      (c) => {
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.51;
        c.chainEtaToDropMin = 1;
      },
      {},
      { allowBatching: true },
    );
    expect(far.reasonCodes).toEqual(['CHAIN_DISTANCE_TOO_FAR']);
    const slow = run(
      (c) => {
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.3;
        c.chainEtaToDropMin = 2.01;
      },
      {},
      { allowBatching: true },
    );
    expect(slow.reasonCodes).toEqual(['CHAIN_ETA_TOO_HIGH']);
    const missingMetrics = run(
      (c) => {
        c.activeAssignments = active;
      },
      {},
      { allowBatching: true },
    );
    expect(missingMetrics.reasonCodes).toEqual(['CHAIN_DISTANCE_TOO_FAR', 'CHAIN_ETA_TOO_HIGH']);
    const customLimits = run(
      (c) => {
        c.activeAssignments = active;
        c.chainDistanceToDropKm = 0.8;
        c.chainEtaToDropMin = 2.5;
      },
      {},
      { allowBatching: true, chainMaxDistanceKm: 1, chainMaxEtaMin: 3 },
    );
    expect(customLimits.eligible).toBe(true);
    // Env-driven batching/chain policy.
    expect(
      run(
        (c) => {
          c.activeAssignments = active;
          c.chainDistanceToDropKm = 0.8;
          c.chainEtaToDropMin = 2.5;
        },
        {},
        {
          env: {
            DELIVERY_BATCHING_ENABLED: 'true',
            DELIVERY_CHAIN_MAX_DISTANCE_KM: '1',
            DELIVERY_CHAIN_MAX_ETA_MIN: '3',
          },
        },
      ).eligible,
    ).toBe(true);
  });

  it('blocks active cooldown, penalty hold, support block, route/zone failures and rider zone gaps', () => {
    const future = new Date(NOW.getTime() + 60_000);
    expect(run((c) => ((c.rider as any).cooldownUntil = future)).reasonCodes).toEqual(['COOLDOWN_ACTIVE']);
    expect(run((c) => ((c.rider as any).cooldownUntil = PAST)).eligible).toBe(true);
    expect(run((c) => ((c.rider as any).penaltyHoldUntil = future)).reasonCodes).toEqual([
      'PENALTY_HOLD_ACTIVE',
    ]);
    expect(run((c) => ((c.rider as any).penaltyHoldUntil = PAST)).eligible).toBe(true);
    expect(run((c) => ((c.rider as any).supportBlocked = true)).reasonCodes).toEqual(['SUPPORT_BLOCKED']);
    expect(run(undefined, { parcel: undefined } as any).eligible).toBe(true);
    // Job context can omit dropZoneId / requireDropZone false.
    expect(
      run(
        (c) => ((c.rider as any).zoneIds = ['zone_blr']),
        { dropZoneId: 'zone_drop' },
        { requireDropZone: false },
      ).eligible,
    ).toBe(true);

    expect(run(undefined, { routeServiceable: false }).reasonCodes).toEqual(['ROUTE_NOT_SERVICEABLE']);
    expect(run(undefined, { serviceZoneActive: false }).reasonCodes).toEqual(['SERVICE_ZONE_INACTIVE']);
    expect(run((c) => ((c.rider as any).zoneIds = ['zone_other'])).reasonCodes).toEqual([
      'RIDER_ZONE_NOT_COVERED',
    ]);
    expect(run((c) => ((c.rider as any).zoneIds = [])).reasonCodes).toEqual(['RIDER_ZONE_NOT_COVERED']);
    expect(
      run(
        (c) => {
          (c.rider as any).zoneIds = ['zone_blr'];
          (c.subscription as any).zoneIds = ['zone_blr', 'zone_drop'];
        },
        { dropZoneId: 'zone_drop' },
      ).reasonCodes,
    ).toEqual(['RIDER_ZONE_NOT_COVERED']);
    expect(
      run(
        (c) => {
          (c.rider as any).zoneIds = ['zone_blr', 'zone_drop'];
          (c.subscription as any).zoneIds = ['zone_blr', 'zone_drop'];
        },
        { dropZoneId: 'zone_drop' },
      ).eligible,
    ).toBe(true);
    expect(run(undefined, { pickupZoneId: undefined, dropZoneId: undefined }).eligible).toBe(true);
  });

  it('enforces wave distance/ETA limits (wave 1/2/3, boundaries, overrides, omitted metrics)', () => {
    expect(run(undefined, {}, {}, { distanceToPickupKm: 2.01, etaToPickupMin: 5 }).reasonCodes).toEqual([
      'WAVE_DISTANCE_EXCEEDED',
    ]);
    expect(run(undefined, {}, {}, { distanceToPickupKm: 1, etaToPickupMin: 8.01 }).reasonCodes).toEqual([
      'WAVE_ETA_EXCEEDED',
    ]);
    expect(run(undefined, {}, {}, { distanceToPickupKm: 2, etaToPickupMin: 8 }).eligible).toBe(true);
    expect(run(undefined, {}, {}, { distanceToPickupKm: Number.NaN }).reasonCodes).toEqual([
      'WAVE_DISTANCE_EXCEEDED',
    ]);
    // Metrics omitted -> wave check skipped.
    expect(run(undefined, { wave: 1 }).eligible).toBe(true);

    // Wave 2: 5 km / 20 min.
    const wave2 = run(undefined, { wave: 2 }, {}, { distanceToPickupKm: 4.5, etaToPickupMin: 15 });
    expect(wave2.eligible).toBe(true);
    expect(wave2.policy).toMatchObject({ wave: 2, waveMaxDistanceKm: 5, waveMaxEtaMin: 20 });
    expect(run(undefined, { wave: 2 }, {}, { distanceToPickupKm: 5.1 }).reasonCodes).toEqual([
      'WAVE_DISTANCE_EXCEEDED',
    ]);
    // Wave 3: 10 km / 40 min; wave clamped to 3.
    const wave3 = run(undefined, { wave: 3 }, {}, { distanceToPickupKm: 10, etaToPickupMin: 40 });
    expect(wave3.eligible).toBe(true);
    expect(wave3.policy).toMatchObject({ wave: 3, waveMaxDistanceKm: 10, waveMaxEtaMin: 40 });
    expect(run(undefined, { wave: 9 }, {}, { distanceToPickupKm: 11 }).reasonCodes).toEqual([
      'WAVE_DISTANCE_EXCEEDED',
    ]);
    expect(run(undefined, { wave: 2 }, {}, { distanceToPickupKm: 4.8 }).policy.wave).toBe(2);

    const override = run(
      undefined,
      { wave: 1 },
      { waveLimits: { 1: { maxDistanceKm: 1, maxEtaMin: 4 } } },
      { distanceToPickupKm: 1.2, etaToPickupMin: 2 },
    );
    expect(override.reasonCodes).toEqual(['WAVE_DISTANCE_EXCEEDED']);
    expect(override.policy).toMatchObject({ waveMaxDistanceKm: 1, waveMaxEtaMin: 4 });
  });

  it('collects every failing condition at once with per-category check results', () => {
    const result = run((c, job) => {
      c.rider = makeRider({
        status: 'suspended',
        suspended: true,
        kycStatus: 'pending',
        documentsVerified: false,
        supportBlocked: true,
        cooldownUntil: new Date(NOW.getTime() + 60_000),
        penaltyHoldUntil: new Date(NOW.getTime() + 60_000),
      });
      delete (c as any).documents;
      c.vehicle = makeVehicle({ status: 'inactive', capacityKg: 1 });
      c.availability = makeAvailability({
        status: 'OFFLINE',
        acceptingJobs: false,
        lastHeartbeatAt: new Date(NOW.getTime() - 120_000),
        accuracyM: 300,
        stale: true,
        mockLocationFlagged: true,
      });
      c.activeAssignments = [{ status: 'accepted', isActive: true }];
      c.subscription = makeSubscription({ status: 'expired', endsAt: PAST, jobQuotaFairUse: 1, jobsUsed: 5 });
      job.routeServiceable = false;
      job.serviceZoneActive = false;
    }, { pickupZoneId: 'zone_other' });

    expect(result.eligible).toBe(false);
    expect(result.reasonCodes).toEqual(
      expect.arrayContaining([
        'RIDER_SUSPENDED',
        'KYC_NOT_APPROVED',
        'DOCUMENTS_NOT_VERIFIED',
        'SUPPORT_BLOCKED',
        'COOLDOWN_ACTIVE',
        'PENALTY_HOLD_ACTIVE',
        'VEHICLE_INACTIVE',
        'RIDER_OFFLINE',
        'NOT_ACCEPTING_JOBS',
        'HEARTBEAT_STALE',
        'LOCATION_INACCURATE',
        'LOCATION_STALE',
        'LOCATION_SPOOFED',
        'RIDER_ALREADY_ON_ACTIVE_JOB',
        'SUBSCRIPTION_INACTIVE',
        'ROUTE_NOT_SERVICEABLE',
        'SERVICE_ZONE_INACTIVE',
        'RIDER_ZONE_NOT_COVERED',
        'RIDER_ZONE_NOT_COVERED',
      ]),
    );
    for (const category of [
      'profile',
      'documents',
      'subscription',
      'vehicle',
      'availability',
      'location',
      'workload',
      'restrictions',
      'zone',
    ] as const) {
      expect(result.checks[category].passed).toBe(false);
      expect(result.checks[category].codes.length).toBeGreaterThan(0);
    }
    expect(result.checks.wave.passed).toBe(true);
    // No duplicate reason codes even when pickup+drop zone fail with the same code.
    expect(new Set(result.reasonCodes).size).toBe(result.reasonCodes.length);
  });
});

// ---------------------------------------------------------------------------
// Service wiring with in-memory model fakes
// ---------------------------------------------------------------------------

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (doc?.[key] !== expected) return false;
  }
  return true;
}

class FakeModel {
  docs: any[];
  findOneCalls: any[] = [];
  findCalls: any[] = [];

  constructor(docs: any[]) {
    this.docs = docs;
  }

  findOne(filter: Record<string, any>) {
    this.findOneCalls.push(filter);
    const doc = this.docs.find((row) => matchesFilter(row, filter)) ?? null;
    return { lean: async () => (doc ? { ...doc } : null) };
  }

  find(filter: Record<string, any>) {
    this.findCalls.push(filter);
    const rows = this.docs.filter((row) => matchesFilter(row, filter)).map((row) => ({ ...row }));
    return { lean: async () => rows };
  }
}

function makeServiceHarness(overrides: {
  riders?: any[];
  availability?: any[];
  vehicles?: any[];
  documents?: any[];
  subscriptions?: any[];
  assignments?: any[];
} = {}) {
  const riders = new FakeModel(overrides.riders ?? [makeRider()]);
  const availability = new FakeModel(overrides.availability ?? [makeAvailability()]);
  const vehicles = new FakeModel(overrides.vehicles ?? [makeVehicle()]);
  const documents = new FakeModel(overrides.documents ?? makeDocuments());
  const subscriptions = new FakeModel(overrides.subscriptions ?? [makeSubscription()]);
  const assignments = new FakeModel(overrides.assignments ?? []);
  const service = new RiderEligibilityGateService(
    riders as any,
    availability as any,
    assignments as any,
    vehicles as any,
    documents as any,
    subscriptions as any,
  );
  return { service, riders, availability, vehicles, documents, subscriptions, assignments };
}

describe('RiderEligibilityGateService DB-backed evaluation (Chunk 3.2)', () => {
  it('loads tenant-scoped data, selects the right vehicle/subscription and marks a valid rider eligible', async () => {
    const h = makeServiceHarness({
      subscriptions: [
        makeSubscription({ subscriptionId: 'old_expired', status: 'expired', endsAt: PAST }),
        makeSubscription({ subscriptionId: 'active_1', status: 'active', endsAt: new Date('2026-12-22T00:00:00Z') }),
        makeSubscription({ subscriptionId: 'grace_1', status: 'grace', endsAt: PAST, graceEndsAt: new Date('2026-12-20T00:00:00Z') }),
      ],
      vehicles: [
        makeVehicle({ vehicleId: 'inactive_2w', status: 'inactive' }),
        makeVehicle({ vehicleId: 'veh_1', status: 'active', vehicleClass: '2W' }),
        makeVehicle({ vehicleId: 'active_3w', status: 'active', vehicleClass: '3W' }),
      ],
    });
    const result = await h.service.checkRiderForOffer(
      'rider_1',
      JOB,
      { now: NOW },
      { distanceToPickupKm: 1.1, etaToPickupMin: 4 },
    );
    expect(result.eligible).toBe(true);
    expect(result.reasonCodes).toEqual([]);
    expect(h.riders.findOneCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a' }]);
    expect(h.availability.findOneCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a' }]);
    expect(h.vehicles.findCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a' }]);
    expect(h.documents.findCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a' }]);
    expect(h.subscriptions.findCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a' }]);
    expect(h.assignments.findCalls).toEqual([{ riderId: 'rider_1', companyId: 'comp_a', isActive: true }]);

    // Pure evaluate helper matches the service.
    const direct = h.service.evaluate(baseCandidate(), JOB, { now: NOW });
    expect(direct.eligible).toBe(true);
  });

  it('prefers pinned activeVehicleId (fails closed if pinned vehicle is inactive/missing) and picks best subscription', async () => {
    const inactivePinned = makeServiceHarness({
      riders: [makeRider({ activeVehicleId: 'veh_inactive' })],
      vehicles: [
        makeVehicle({ vehicleId: 'veh_active', status: 'active' }),
        makeVehicle({ vehicleId: 'veh_inactive', status: 'inactive' }),
      ],
    });
    const pinnedResult = await inactivePinned.service.checkRiderForOffer('rider_1', JOB, { now: NOW });
    expect(pinnedResult.eligible).toBe(false);
    expect(pinnedResult.reasonCodes).toContain('VEHICLE_INACTIVE');

    const missingPinned = makeServiceHarness({
      riders: [makeRider({ activeVehicleId: 'veh_deleted' })],
      vehicles: [makeVehicle({ vehicleId: 'veh_active', status: 'active' })],
    });
    expect((await missingPinned.service.checkRiderForOffer('rider_1', JOB, { now: NOW })).reasonCodes).toContain(
      'VEHICLE_MISSING',
    );

    // Only inactive/expired subscriptions exist -> selected best (expired) -> blocked with real status.
    const onlyInactive = makeServiceHarness({
      subscriptions: [
        makeSubscription({ subscriptionId: 's1', status: 'expired', endsAt: PAST }),
        makeSubscription({ subscriptionId: 's2', status: 'past_due', endsAt: new Date('2026-12-21T00:00:00Z') }),
      ],
    });
    const subResult = await onlyInactive.service.checkRiderForOffer('rider_1', JOB, { now: NOW });
    expect(subResult.eligible).toBe(false);
    expect(subResult.reasonCodes).toEqual(['SUBSCRIPTION_INACTIVE']);
    expect(subResult.blockingReasons[0].detail).toMatchObject({ status: 'past_due' });

    // No subscription rows -> snapshot fallback on rider.
    const snapshot = makeServiceHarness({
      riders: [makeRider({ subscriptionStatus: 'active', subscriptionExpiresAt: new Date('2026-12-24T00:00:00Z') })],
      subscriptions: [],
    });
    expect((await snapshot.service.checkRiderForOffer('rider_1', JOB, { now: NOW })).eligible).toBe(true);
    const none = makeServiceHarness({
      riders: [makeRider({ subscriptionStatus: 'none' })],
      subscriptions: [],
    });
    expect((await none.service.checkRiderForOffer('rider_1', JOB, { now: NOW })).reasonCodes).toEqual([
      'SUBSCRIPTION_INACTIVE',
    ]);
  });

  it('loads documents/active assignments from DB and surfaces every failure reason', async () => {
    const missingDocs = makeServiceHarness({ documents: [] });
    const docResult = await missingDocs.service.checkRiderForOffer('rider_1', JOB, { now: NOW });
    expect(docResult.eligible).toBe(false);
    expect(docResult.reasonCodes).toEqual(['DOCUMENT_MISSING']);

    const busy = makeServiceHarness({
      assignments: [
        {
          assignmentId: 'asg_1',
          riderId: 'rider_1',
          companyId: 'comp_a',
          isActive: true,
          status: 'arrived_drop',
        },
      ],
    });
    const busyResult = await busy.service.checkRiderForOffer('rider_1', JOB, { now: NOW });
    expect(busyResult.eligible).toBe(false);
    expect(busyResult.reasonCodes).toEqual(['RIDER_ALREADY_ON_ACTIVE_JOB']);

    // Explicit batching passes when metrics + near-complete active job are supplied.
    const batched = await busy.service.checkRiderForOffer(
      'rider_1',
      JOB,
      { now: NOW, allowBatching: true },
      { chainDistanceToDropKm: 0.3, chainEtaToDropMin: 1.2 },
    );
    expect(batched.eligible).toBe(true);
    const tooFar = await busy.service.checkRiderForOffer(
      'rider_1',
      JOB,
      { now: NOW, allowBatching: true },
      { chainDistanceToDropKm: 1.2, chainEtaToDropMin: 1.2 },
    );
    expect(tooFar.reasonCodes).toEqual(['CHAIN_DISTANCE_TOO_FAR']);
  });

  it('returns RIDER_NOT_FOUND without throwing and validates required inputs', async () => {
    const h = makeServiceHarness({ riders: [] });
    const missing = await h.service.checkRiderForOffer('rider_missing', JOB, { now: NOW });
    expect(missing).toMatchObject({ eligible: false, riderId: null, reasonCodes: ['RIDER_NOT_FOUND'] });
    await expect(h.service.checkRiderForOffer('', JOB)).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.checkRiderForOffer('rider_1', { ...JOB, companyId: '' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.service.checkRiderForOffer('rider_1', { ...JOB, vehicleClass: '' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.service.checkRiderForOffer('rider_1', null as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('assertRiderEligibleForOffer throws 409 RIDER_NOT_ELIGIBLE with reason codes, or returns the result when eligible', async () => {
    const ok = makeServiceHarness();
    await expect(
      ok.service.assertRiderEligibleForOffer('rider_1', JOB, { now: NOW }),
    ).resolves.toMatchObject({ eligible: true, riderId: 'rider_1' });

    const bad = makeServiceHarness({
      riders: [makeRider({ status: 'pending_kyc', kycStatus: 'pending' })],
      availability: [makeAvailability({ status: 'OFFLINE' })],
    });
    const err: any = await bad.service
      .assertRiderEligibleForOffer('rider_1', JOB, { now: NOW })
      .catch((error) => error);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({
      code: 'RIDER_NOT_ELIGIBLE',
      riderId: 'rider_1',
      jobId: 'job_1',
      reasonCodes: expect.arrayContaining(['RIDER_NOT_ACTIVE', 'KYC_NOT_APPROVED', 'RIDER_OFFLINE']),
      blockingReasons: expect.arrayContaining([
        expect.objectContaining({ code: 'KYC_NOT_APPROVED', category: 'profile' }),
        expect.objectContaining({ code: 'RIDER_OFFLINE', category: 'availability' }),
      ]),
      checks: expect.objectContaining({
        profile: expect.objectContaining({ passed: false }),
        availability: expect.objectContaining({ passed: false }),
      }),
    });
  });
});

describe('eligibility supporting schemas + manifest parity (Chunk 3.2)', () => {
  it('keeps ridervehicles, riderdocuments and ridersubscriptions schemas in sync with manifest indexes', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const checks: Array<[any, string]> = [
      [RiderVehicleSchema, 'ridervehicles'],
      [RiderDocumentRecordSchema, 'riderdocuments'],
      [RiderSubscriptionSchema, 'ridersubscriptions'],
    ];
    for (const [schema, collection] of checks) {
      const expected = specs.find((spec) => spec.name === collection)!;
      expect(expected).toBeTruthy();
      expect(schema.get('collection')).toBe(collection);
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) {
          actual.set(opts.name, {
            key,
            unique: Boolean(opts.unique),
            ...(opts.partialFilterExpression ? { partialFilterExpression: opts.partialFilterExpression } : {}),
          });
        }
      }
      for (const index of expected.indexes) {
        expect(actual.get(index.name)).toEqual({
          key: index.key,
          unique: Boolean(index.unique),
          ...(index.partialFilterExpression ? { partialFilterExpression: index.partialFilterExpression } : {}),
        });
      }
      expect(actual.size).toBe(expected.indexes.length);
    }
    const subs = new Map<string, any>();
    for (const [key, opts] of RiderSubscriptionSchema.indexes()) {
      if (opts?.name) subs.set(opts.name, { key, ...opts });
    }
    expect(subs.get('ux_ridersubscriptions_one_active_per_rider')).toMatchObject({
      unique: true,
      partialFilterExpression: { status: 'active' },
    });
  });
});
