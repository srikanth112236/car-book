import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { createHash } from 'node:crypto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DevKycProvider } from '../providers/dev-kyc.provider';
import { ManualKycProvider } from '../providers/manual-kyc.provider';
import { UnavailableKycProvider } from '../providers/unavailable.providers';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { evaluateRiderOnboardingReadiness } from '../riders/rider-profile.rules';
import { RiderSafetyController } from './rider-safety.controller';
import {
  evaluateShiftSelfieState,
  resolveSelfieChallengeTtlSec,
  resolveShiftSelfieTtlSec,
  resolveSosLocationShareMinutes,
} from './rider-safety.rules';
import { RiderSafetyService } from './rider-safety.service';
import { SafetyEventSchema } from './schemas/safety-event.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const FUTURE = new Date('2028-01-01T00:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function comparable(value: any): any {
  return value instanceof Date ? value.getTime() : value;
}

function matches(doc: any, filter: any): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, condition] of Object.entries(filter)) {
    const actual = doc?.[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      if ('$in' in (condition as any)) {
        if (!(condition as any).$in.some((entry: any) => comparable(entry) === comparable(actual))) {
          return false;
        }
        continue;
      }
    }
    if (comparable(actual) !== comparable(condition)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
}

class FakeModel {
  rows: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matches(entry, filter));
    return {
      lean: async () => (row ? clone(row) : null),
    };
  }

  async create(doc: any) {
    const row = {
      ...clone(doc),
      _id: doc._id || `doc_${++this.seq}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.rows.push(row);
    return clone(row);
  }

  async updateOne(filter: any, update: any) {
    let matchedCount = 0;
    for (const row of this.rows) {
      if (!matches(row, filter)) continue;
      matchedCount += 1;
      applyUpdate(row, update);
    }
    return { matchedCount, modifiedCount: matchedCount };
  }

  async findOneAndUpdate(filter: any, update: any, options: any = {}) {
    let row = this.rows.find((entry) => matches(entry, filter));
    if (!row) {
      if (!options?.upsert) return null;
      row = { _id: `doc_${++this.seq}`, ...clone(filter), ...clone(update?.$setOnInsert ?? {}) };
      this.rows.push(row);
    }
    applyUpdate(row, update);
    return clone(row);
  }
}

function riderRow(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    fullName: 'Ravi Kumar',
    email: 'ravi@example.test',
    city: 'Bengaluru',
    emergencyContact: { name: 'Asha', phone: '9000000000' },
    zoneIds: ['zone_blr', 'zone_whitefield'],
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    documentsVerified: true,
    documentsExpireAt: FUTURE,
    shiftSelfieVerifiedAt: new Date(NOW.getTime() - 60_000),
    shiftSelfieExpiresAt: new Date(NOW.getTime() + 2 * 3_600_000),
    shiftSelfieLastStatus: 'verified',
    vehicleClasses: ['2W'],
    activeVehicleId: 'veh_1',
    ...overrides,
  };
}

function availabilityRow(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'ONLINE',
    acceptingJobs: true,
    lat: 12.9716,
    lng: 77.5946,
    accuracyM: 12,
    lastLocationAt: new Date(NOW.getTime() - 5_000),
    ...overrides,
  };
}

function jobRow(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    companyId: 'comp_a',
    status: 'in_transit',
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1' },
    ...overrides,
  };
}

function makeVerifySelfieMock() {
  return jest.fn(async (input: any) => {
    const ref = String(input?.selfieReference ?? '').toUpperCase();
    if (ref.includes('FAIL')) {
      return {
        verified: false,
        status: 'rejected',
        provider: 'dev-kyc',
        reasonCode: 'DEV_SELFIE_REJECTED',
        checkedAt: NOW.toISOString(),
        devMode: true,
      };
    }
    if (ref.includes('MANUAL') || ref.endsWith('0')) {
      return {
        verified: false,
        status: 'manual_review',
        provider: 'dev-kyc',
        reasonCode: 'DEV_SELFIE_MANUAL_REVIEW',
        checkedAt: NOW.toISOString(),
        devMode: true,
        manualReview: true,
      };
    }
    return {
      verified: true,
      status: 'verified',
      provider: 'dev-kyc',
      reasonCode: 'DEV_SELFIE_VERIFIED',
      checkedAt: NOW.toISOString(),
      devMode: true,
    };
  });
}

function makeHarness(
  options: {
    riders?: any[];
    availability?: any[];
    jobs?: any[];
    verifySelfie?: jest.Mock;
    actorDeviceId?: string | null;
  } = {},
) {
  const riders = new FakeModel(options.riders ?? [riderRow()]);
  const availabilities = new FakeModel(
    options.availability === undefined ? [availabilityRow()] : options.availability,
  );
  const jobs = new FakeModel(options.jobs ?? []);
  const safetyEvents = new FakeModel();
  const verifySelfie = options.verifySelfie ?? makeVerifySelfieMock();
  const providers: any = {
    kyc: { name: 'dev-kyc', live: false, devMode: true, verifySelfie },
  };
  const realtime = {
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
    publishToZone: jest.fn(async (..._args: any[]) => ({})),
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RiderSafetyService(
    riders as any,
    availabilities as any,
    jobs as any,
    safetyEvents as any,
    providers,
    realtime as any,
    audit as any,
  );
  const actor: any = {
    companyId: 'comp_a',
    riderId: 'rider_1',
    ...(options.actorDeviceId === null ? {} : { deviceId: options.actorDeviceId ?? 'dev_rider_1' }),
  };
  return {
    riders,
    availabilities,
    jobs,
    safetyEvents,
    verifySelfie,
    providers,
    realtime,
    audit,
    service,
    actor,
  };
}

function validDocuments() {
  return [
    { documentId: 'd_aadhaar', type: 'aadhaar', status: 'approved' },
    { documentId: 'd_pan', type: 'pan', status: 'approved' },
    { documentId: 'd_dl', type: 'driving_licence', status: 'approved', expiresAt: FUTURE },
    { documentId: 'd_selfie', type: 'selfie', status: 'approved' },
    { documentId: 'd_rc', type: 'rc', vehicleId: 'veh_1', status: 'approved', expiresAt: FUTURE },
    { documentId: 'd_ins', type: 'insurance', vehicleId: 'veh_1', status: 'verified', expiresAt: FUTURE },
    { documentId: 'd_puc', type: 'puc', vehicleId: 'veh_1', status: 'verified', expiresAt: FUTURE },
  ];
}

function validVehicle() {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    status: 'active',
    capacityKg: 25,
    capacityCbm: 0.5,
  };
}

describe('rider shift selfie + SOS safety (Chunk 5.3)', () => {
  it('resolves selfie/SOS policy env defaults + clamps and evaluates selfie state boundaries', () => {
    expect(resolveShiftSelfieTtlSec({})).toBe(8 * 3600);
    expect(resolveShiftSelfieTtlSec({ DELIVERY_SHIFT_SELFIE_TTL_SEC: '10' })).toBe(3600);
    expect(resolveShiftSelfieTtlSec({ DELIVERY_SHIFT_SELFIE_TTL_SEC: '999999' })).toBe(86400);
    expect(resolveSelfieChallengeTtlSec({})).toBe(120);
    expect(resolveSelfieChallengeTtlSec({ DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC: '1' })).toBe(30);
    expect(resolveSelfieChallengeTtlSec({ DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC: '9999' })).toBe(600);
    expect(resolveSosLocationShareMinutes({})).toBe(30);
    expect(resolveSosLocationShareMinutes({ DELIVERY_SOS_LOCATION_SHARE_MINUTES: '1' })).toBe(5);
    expect(resolveSosLocationShareMinutes({ DELIVERY_SOS_LOCATION_SHARE_MINUTES: '999' })).toBe(120);

    expect(evaluateShiftSelfieState({}, NOW, ENV)).toMatchObject({
      verified: false,
      blockerCode: 'SELFIE_VERIFICATION_REQUIRED',
    });
    expect(
      evaluateShiftSelfieState({ shiftSelfieLastStatus: 'failed' }, NOW, ENV),
    ).toMatchObject({ verified: false, blockerCode: 'SELFIE_VERIFICATION_FAILED' });
    expect(
      evaluateShiftSelfieState(
        {
          shiftSelfieVerifiedAt: new Date(NOW.getTime() - 1000),
          shiftSelfieExpiresAt: new Date(NOW.getTime()),
        },
        NOW,
        ENV,
      ),
    ).toMatchObject({ verified: false, blockerCode: 'SELFIE_VERIFICATION_EXPIRED' });
    expect(
      evaluateShiftSelfieState(
        {
          shiftSelfieVerifiedAt: new Date(NOW.getTime() - 1000),
          shiftSelfieExpiresAt: new Date(NOW.getTime() + 1),
        },
        NOW,
        ENV,
      ),
    ).toMatchObject({ verified: true });
    // Missing explicit expiry derives verifiedAt + TTL.
    expect(
      evaluateShiftSelfieState(
        {
          shiftSelfieVerifiedAt: new Date(NOW.getTime() - 1000),
        },
        NOW,
        ENV,
      ),
    ).toMatchObject({
      verified: true,
      expiresAt: new Date(NOW.getTime() - 1000 + 8 * 3600 * 1000).toISOString(),
    });
  });

  it('issues a single-use device-bound challenge and verifies the selfie, storing only hashes/masked data', async () => {
    const h = makeHarness();
    const selfieReference = 's3://rider-selfie/good-capture.jpg';

    const issue = await h.service.verifySelfie(
      h.actor,
      { selfieReference, deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    expect(issue.verified).toBe(false);
    expect(issue.reasonCode).toBe('SELFIE_CHALLENGE_REQUIRED');
    expect(issue.challengeNonce).toMatch(/^slf_[a-f0-9]{36}$/);
    expect(h.verifySelfie).not.toHaveBeenCalled();
    const nonceHash = createHash('sha256').update(issue.challengeNonce!).digest('hex');
    const riderAfterChallenge = h.riders.rows[0];
    expect(riderAfterChallenge.shiftSelfieChallengeHash).toBe(nonceHash);
    expect(riderAfterChallenge.shiftSelfieChallengeHash).not.toBe(issue.challengeNonce);
    expect(riderAfterChallenge.shiftSelfieChallengeDeviceId).toBe('dev_rider_1');
    expect(riderAfterChallenge.shiftSelfieChallengeExpiresAt).toEqual(
      new Date(NOW.getTime() + 120_000),
    );
    expect(JSON.stringify(riderAfterChallenge)).not.toContain(issue.challengeNonce!);
    expect(h.safetyEvents.rows).toHaveLength(0);

    const verified = await h.service.verifySelfie(
      h.actor,
      {
        selfieReference,
        challengeNonce: issue.challengeNonce,
        deviceId: 'dev_rider_1',
      },
      { now: NOW, env: ENV },
    );
    expect(verified).toEqual({ verified: true, reasonCode: 'DEV_SELFIE_VERIFIED' });
    expect(h.verifySelfie).toHaveBeenCalledWith(
      expect.objectContaining({
        riderId: 'rider_1',
        selfieReference,
        challengeNonce: issue.challengeNonce,
        deviceId: 'dev_rider_1',
      }),
    );
    const rider = h.riders.rows[0];
    expect(rider.shiftSelfieVerifiedAt).toEqual(NOW);
    expect(rider.shiftSelfieExpiresAt).toEqual(new Date(NOW.getTime() + 8 * 3600 * 1000));
    expect(rider.shiftSelfieLastStatus).toBe('verified');
    expect(rider.shiftSelfieFailedAt).toBeUndefined();
    expect(rider.shiftSelfieChallengeHash).toBeUndefined();
    expect(rider.shiftSelfieChallengeExpiresAt).toBeUndefined();
    expect(rider.shiftSelfieLastReferenceHash).toBe(
      createHash('sha256').update(selfieReference).digest('hex'),
    );
    expect(JSON.stringify(rider)).not.toContain(selfieReference);
    expect(JSON.stringify(h.safetyEvents.rows)).not.toContain(selfieReference);
    expect(JSON.stringify(h.safetyEvents.rows)).not.toContain(issue.challengeNonce!);
    expect(h.safetyEvents.rows[0]).toMatchObject({
      type: 'selfie_verification',
      status: 'verified',
      priority: 'normal',
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(h.safetyEvents.rows[0].evidence).toMatchObject({
      reasonCode: 'DEV_SELFIE_VERIFIED',
      provider: 'dev-kyc',
      devMode: true,
      deviceId: 'dev_rider_1',
      challengeNonceHash: nonceHash,
      selfieReferenceHash: createHash('sha256').update(selfieReference).digest('hex'),
      verifiedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 8 * 3600 * 1000).toISOString(),
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.selfie.verified',
        actorId: 'rider_1',
        entity: 'delivery.safety_event',
        after: expect.objectContaining({
          status: 'verified',
          deviceId: 'dev_rider_1',
          challengeNonceHash: nonceHash,
          expiresInSec: 8 * 3600,
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain(selfieReference);
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain(issue.challengeNonce!);

    // The same nonce cannot be replayed; replay clears the shift selfie.
    const replay = await h.service.verifySelfie(
      h.actor,
      { selfieReference, challengeNonce: issue.challengeNonce, deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    expect(replay).toMatchObject({ verified: false, reasonCode: 'SELFIE_CHALLENGE_INVALID' });
    expect(h.riders.rows[0].shiftSelfieVerifiedAt).toBeUndefined();
    expect(h.riders.rows[0].shiftSelfieExpiresAt).toBeUndefined();
    expect(h.riders.rows[0].shiftSelfieLastStatus).toBe('failed');
    expect(h.safetyEvents.rows[1]).toMatchObject({ status: 'failed' });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.rider.selfie.failed' }),
    );

    const readiness = evaluateRiderOnboardingReadiness({
      rider: h.riders.rows[0],
      vehicles: [validVehicle()],
      documents: validDocuments(),
      now: NOW,
      env: ENV,
    });
    expect(readiness.canGoOnline).toBe(false);
    expect(readiness.shiftSelfieVerified).toBe(false);
    expect(readiness.blockingReasons).toContain('SELFIE_VERIFICATION_FAILED');
  });

  it('blocks the shift on provider rejection/manual review/expiry/outage and rejects device mismatch', async () => {
    // Provider rejection.
    const rejected = makeHarness();
    const rejectionChallenge = await rejected.service.verifySelfie(
      rejected.actor,
      { selfieReference: 's3://selfie/FAIL-capture.jpg', deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    const rejectedResult = await rejected.service.verifySelfie(
      rejected.actor,
      {
        selfieReference: 's3://selfie/FAIL-capture.jpg',
        challengeNonce: rejectionChallenge.challengeNonce,
        deviceId: 'dev_rider_1',
      },
      { now: NOW, env: ENV },
    );
    expect(rejectedResult).toMatchObject({
      verified: false,
      reasonCode: 'DEV_SELFIE_REJECTED',
    });
    expect(rejected.riders.rows[0]).toMatchObject({
      shiftSelfieLastStatus: 'failed',
      shiftSelfieLastReason: 'DEV_SELFIE_REJECTED',
      shiftSelfieLastDeviceId: 'dev_rider_1',
    });
    expect(rejected.riders.rows[0].shiftSelfieVerifiedAt).toBeUndefined();
    expect(rejected.safetyEvents.rows[0]).toMatchObject({ status: 'failed' });
    const rejectedReadiness = evaluateRiderOnboardingReadiness({
      rider: rejected.riders.rows[0],
      vehicles: [validVehicle()],
      documents: validDocuments(),
      now: NOW,
      env: ENV,
    });
    expect(rejectedReadiness.canGoOnline).toBe(false);
    expect(rejectedReadiness.blockingReasons).toContain('SELFIE_VERIFICATION_FAILED');

    // Manual review never auto-approves.
    const manual = makeHarness();
    const manualChallenge = await manual.service.verifySelfie(
      manual.actor,
      { selfieReference: 's3://selfie/MANUAL-capture.jpg', deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    const manualResult = await manual.service.verifySelfie(
      manual.actor,
      {
        selfieReference: 's3://selfie/MANUAL-capture.jpg',
        challengeNonce: manualChallenge.challengeNonce,
        deviceId: 'dev_rider_1',
      },
      { now: NOW, env: ENV },
    );
    expect(manualResult).toMatchObject({
      verified: false,
      reasonCode: 'DEV_SELFIE_MANUAL_REVIEW',
    });
    expect(manual.riders.rows[0].shiftSelfieVerifiedAt).toBeUndefined();
    expect(manual.safetyEvents.rows[0].evidence).toMatchObject({ manualReview: true });

    // Expired challenge.
    const expired = makeHarness();
    const expiredChallenge = await expired.service.verifySelfie(
      expired.actor,
      { selfieReference: 's3://selfie/good.jpg', deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    expired.riders.rows[0].shiftSelfieChallengeExpiresAt = new Date(NOW.getTime() - 1);
    const expiredResult = await expired.service.verifySelfie(
      expired.actor,
      {
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: expiredChallenge.challengeNonce,
        deviceId: 'dev_rider_1',
      },
      { now: NOW, env: ENV },
    );
    expect(expiredResult).toMatchObject({
      verified: false,
      reasonCode: 'SELFIE_CHALLENGE_EXPIRED',
    });
    expect(expired.riders.rows[0].shiftSelfieLastStatus).toBe('failed');

    // Provider outage fails closed: request rejects 503, selfie stays cleared, failure recorded.
    const unavailable = makeHarness({
      verifySelfie: jest.fn(async () => {
        throw new ServiceUnavailableException({ code: 'PROVIDER_NOT_CONFIGURED' });
      }),
    });
    const outageChallenge = await unavailable.service.verifySelfie(
      unavailable.actor,
      { selfieReference: 's3://selfie/good.jpg', deviceId: 'dev_rider_1' },
      { now: NOW, env: ENV },
    );
    await expect(
      unavailable.service.verifySelfie(
        unavailable.actor,
        {
          selfieReference: 's3://selfie/good.jpg',
          challengeNonce: outageChallenge.challengeNonce,
          deviceId: 'dev_rider_1',
        },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(unavailable.riders.rows[0].shiftSelfieVerifiedAt).toBeUndefined();
    expect(unavailable.riders.rows[0].shiftSelfieLastReason).toBe('SELFIE_PROVIDER_UNAVAILABLE');
    expect(unavailable.safetyEvents.rows[0]).toMatchObject({ status: 'failed' });
    expect(unavailable.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.rider.selfie.failed' }),
    );

    // Device mismatch, non-active rider and missing rider are rejected honestly.
    const mismatch = makeHarness({ actorDeviceId: 'dev_other' });
    await expect(
      mismatch.service.verifySelfie(
        mismatch.actor,
        { selfieReference: 's3://selfie/good.jpg', deviceId: 'dev_rider_1' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const notActive = makeHarness({ riders: [riderRow({ status: 'pending_kyc' })] });
    await expect(
      notActive.service.verifySelfie(
        notActive.actor,
        { selfieReference: 's3://selfie/good.jpg', deviceId: 'dev_rider_1' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const missing = makeHarness({ riders: [] });
    await expect(
      missing.service.verifySelfie(
        missing.actor,
        { selfieReference: 's3://selfie/good.jpg', deviceId: 'dev_rider_1' },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('KYC provider adapters expose deterministic selfie fixtures and production fail-closed/manual behavior', async () => {
    const dev = new DevKycProvider();
    expect(
      await dev.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: 'slf_1',
      }),
    ).toMatchObject({ verified: true, status: 'verified', devMode: true });
    expect(
      await dev.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/FAIL.jpg',
        challengeNonce: 'slf_1',
      }),
    ).toMatchObject({ verified: false, status: 'rejected', reasonCode: 'DEV_SELFIE_REJECTED' });
    expect(
      await dev.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/MANUAL.jpg',
        challengeNonce: 'slf_1',
      }),
    ).toMatchObject({
      verified: false,
      status: 'manual_review',
      manualReview: true,
    });

    const manual = new ManualKycProvider();
    expect(
      await manual.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: 'slf_1',
      }),
    ).toMatchObject({ verified: false, status: 'manual_review', manualReview: true, devMode: false });

    const unavailable = new UnavailableKycProvider('NOT_CONFIGURED');
    await expect(
      unavailable.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: 'slf_1',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('raises SOS with alert evidence, live location share, zone alerts and PII-safe audit', async () => {
    const h = makeHarness({
      riders: [riderRow({ zoneIds: ['zone_blr', 'zone_whitefield'] })],
      jobs: [jobRow()],
    });
    const note = 'Need help near the junction';
    const ack = await h.service.raiseSos(
      h.actor,
      {
        geo: { lat: 12.9716, lng: 77.5946 },
        accuracyM: 10,
        jobId: 'job_1',
        note,
      },
      { now: NOW, env: ENV },
    );
    expect(ack).toEqual({
      ok: true,
      id: expect.stringMatching(/^sos_/),
      status: 'open',
      message: 'SOS raised; live location sharing is active and support has been alerted',
    });
    const eventId = ack.id!;
    expect(h.safetyEvents.rows).toHaveLength(1);
    const event = h.safetyEvents.rows[0];
    const shareUntil = new Date(NOW.getTime() + 30 * 60_000);
    expect(event).toMatchObject({
      eventId,
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'sos',
      status: 'open',
      priority: 'critical',
      jobId: 'job_1',
      jobLinked: true,
      zoneIds: ['zone_blr', 'zone_whitefield'],
      geo: { lat: 12.9716, lng: 77.5946 },
      accuracyM: 10,
      at: NOW,
    });
    expect(event.locationShareUntil).toEqual(shareUntil);
    expect(event.evidence).toMatchObject({
      source: 'rider_sos_api',
      reportedGeo: { lat: 12.9716, lng: 77.5946 },
      reportedJobId: 'job_1',
      linkedJobId: 'job_1',
      jobLinked: true,
      zoneIds: ['zone_blr', 'zone_whitefield'],
      locationShareUntil: shareUntil.toISOString(),
      hasNote: true,
      note,
      riderPhoneMasked: '98******10',
      availabilityGeo: { lat: 12.9716, lng: 77.5946 },
      deviceId: 'dev_rider_1',
    });
    expect(JSON.stringify(event)).not.toContain('9876543210');

    const availability = h.availabilities.rows[0];
    expect(availability).toMatchObject({
      riderId: 'rider_1',
      companyId: 'comp_a',
      sosEventId: eventId,
      sosJobId: 'job_1',
      sosZoneIds: ['zone_blr', 'zone_whitefield'],
      sosRaisedAt: NOW,
    });
    expect(availability.sosActiveUntil).toEqual(shareUntil);

    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'rider:sos',
      expect.objectContaining({
        eventId,
        type: 'sos',
        riderId: 'rider_1',
        jobId: 'job_1',
        geo: { lat: 12.9716, lng: 77.5946 },
        accuracyM: 10,
        zoneIds: ['zone_blr', 'zone_whitefield'],
        locationShareUntil: shareUntil.toISOString(),
      }),
    );
    expect(h.realtime.publishToZone).toHaveBeenCalledWith(
      'zone_blr',
      'rider:sos',
      expect.objectContaining({ eventId, type: 'sos', riderId: 'rider_1' }),
    );
    expect(h.realtime.publishToZone).toHaveBeenCalledWith(
      'zone_whitefield',
      'rider:sos',
      expect.objectContaining({ eventId, type: 'sos', riderId: 'rider_1' }),
    );
    // Ops-only alert: never leaked into the customer/job room.
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();
    expect(JSON.stringify(h.realtime.publishToZone.mock.calls)).not.toContain(note);
    expect(JSON.stringify(h.realtime.publishToZone.mock.calls)).not.toContain('9876543210');

    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.sos.raised',
        actorId: 'rider_1',
        entity: 'delivery.safety_event',
        entityId: eventId,
        after: expect.objectContaining({
          eventId,
          type: 'sos',
          status: 'open',
          priority: 'critical',
          jobId: 'job_1',
          jobLinked: true,
          zoneIds: ['zone_blr', 'zone_whitefield'],
          geo: { lat: 12.9716, lng: 77.5946 },
          accuracyM: 10,
          locationShareUntil: shareUntil.toISOString(),
          hasNote: true,
          riderPhoneMasked: '98******10',
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain(note);
  });

  it('keeps SOS safety-first for unlinked jobs/missing profile/availability and validates coordinates', async () => {
    // Job belongs to another rider: alert still raised, job not linked.
    const otherJob = makeHarness({
      jobs: [jobRow({ assignment: { assignmentId: 'asg_x', riderId: 'rider_2' } })],
    });
    const unlinked = await otherJob.service.raiseSos(
      otherJob.actor,
      { geo: { lat: 12.97, lng: 77.59 }, jobId: 'job_1' },
      { now: NOW, env: ENV },
    );
    expect(unlinked.ok).toBe(true);
    expect(otherJob.safetyEvents.rows[0]).toMatchObject({
      type: 'sos',
      status: 'open',
      jobLinked: false,
    });
    expect(otherJob.safetyEvents.rows[0].jobId).toBeUndefined();
    expect(otherJob.safetyEvents.rows[0].evidence).toMatchObject({
      reportedJobId: 'job_1',
      jobLinked: false,
    });
    expect(otherJob.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'rider:sos',
      expect.not.objectContaining({ jobId: expect.anything() }),
    );

    // Missing rider profile and missing availability row still completes: alert
    // evidence row is created and availability upserted with SOS fields.
    const noRider = makeHarness({ riders: [], availability: [] });
    const rescue = await noRider.service.raiseSos(
      noRider.actor,
      { geo: { lat: 12.97, lng: 77.59 } },
      { now: NOW, env: ENV },
    );
    expect(rescue.ok).toBe(true);
    expect(noRider.safetyEvents.rows[0]).toMatchObject({ type: 'sos', status: 'open' });
    expect(JSON.stringify(noRider.safetyEvents.rows[0])).not.toContain('9876543210');
    expect(noRider.availabilities.rows).toHaveLength(1);
    expect(noRider.availabilities.rows[0]).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'OFFLINE',
      sosEventId: rescue.id,
    });
    expect(noRider.realtime.publishToZone).not.toHaveBeenCalled();

    // Validation.
    await expect(
      noRider.service.raiseSos(
        noRider.actor,
        { geo: { lat: 999, lng: 77.59 } },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      noRider.service.raiseSos(
        noRider.actor,
        { geo: { lat: 12.97, lng: 77.59 }, accuracyM: 9999 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(noRider.safetyEvents.rows).toHaveLength(1);
  });

  it('wires controller contracts, guards/idempotency and safetyevents schema indexes to the manifest', () => {
    const proto = RiderSafetyController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, proto.verifySelfie)).toBe('shift/selfie-verify');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.verifySelfie)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.verifySelfie)).toBe(200);
    expect(Reflect.getMetadata(PATH_METADATA, proto.raiseSos)).toBe('sos');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.raiseSos)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.raiseSos)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.verifySelfie) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.raiseSos) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderSafetyController) ?? []).toContain(
      RiderBearerGuard,
    );

    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'safetyevents');
    expect(expected).toBeTruthy();
    expect(SafetyEventSchema.get('collection')).toBe('safetyevents');
    const actual = new Map<string, any>();
    for (const [key, opts] of SafetyEventSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const index of expected!.indexes) {
      expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
    }
    expect(actual.size).toBe(expected!.indexes.length);
  });
});
