import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DELIVERY_ARRIVAL_REASON_CODES,
  RiderArrivalService,
  resolveDeliveryArrivalPolicy,
  type DeliveryArrivalStage,
} from './rider-arrival.service';
import { RiderArrivalController } from './rider-arrival.controller';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const RUN = { companyId: 'comp_a', riderId: 'rider_1' };

const PICKUP = { lat: 12.9716, lng: 77.5946 };
const DROP = { lat: 12.935, lng: 77.624 };

function offsetNorth(point: { lat: number; lng: number }, meters: number) {
  return { lat: point.lat + meters / 111_195, lng: point.lng };
}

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

class FakeModel {
  rows: any[];
  lastUpdateOne: any = null;

  constructor(rows: any[] = []) {
    this.rows = rows.map(clone);
  }

  findOne(filter: Record<string, any> = {}) {
    const found = this.rows.find((row) =>
      Object.entries(filter).every(([key, value]) => String(row?.[key] ?? '') === String(value)),
    );
    return { lean: async () => (found ? clone(found) : null) };
  }

  async updateOne(filter: Record<string, any>, update: any) {
    this.lastUpdateOne = { filter, update };
    const found = this.rows.find((row) =>
      Object.entries(filter).every(([key, value]) => String(row?.[key] ?? '') === String(value)),
    );
    if (!found) return { matchedCount: 0, modifiedCount: 0 };
    Object.assign(found, clone(update?.$set ?? {}));
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function baseJob(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-1',
    companyId: 'comp_a',
    status: 'en_route_pickup',
    pickup: { locality: 'MG Road', city: 'Bengaluru', geo: PICKUP },
    drop: { locality: 'Koramangala', city: 'Bengaluru', geo: DROP },
    stops: [
      { type: 'pickup', sequence: 1, geo: PICKUP, status: 'pending' },
      { type: 'drop', sequence: 2, geo: DROP, status: 'pending' },
    ],
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      leaseToken: 'lease_1',
      leaseIssuedAt: new Date(NOW.getTime() - 60_000),
      leaseExpiresAt: new Date(NOW.getTime() + 3_600_000),
    },
    version: 2,
    eventSequence: 2,
    ...overrides,
  };
}

function baseAssignment(overrides: Record<string, any> = {}) {
  return {
    assignmentId: 'asg_1',
    companyId: 'comp_a',
    jobId: 'job_1',
    riderId: 'rider_1',
    status: 'accepted',
    isActive: true,
    leaseToken: 'lease_1',
    leaseIssuedAt: new Date(NOW.getTime() - 60_000),
    leaseExpiresAt: new Date(NOW.getTime() + 3_600_000),
    ...overrides,
  };
}

function baseAvailability(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'BUSY',
    activeJobId: 'job_1',
    lat: PICKUP.lat,
    lng: PICKUP.lng,
    accuracyM: 10,
    lastLocationAt: new Date(NOW.getTime() - 5_000),
    lastHeartbeatAt: new Date(NOW.getTime() - 5_000),
    stale: false,
    mockLocationFlagged: false,
    ...overrides,
  };
}

function makeHarness(
  options: {
    job?: any;
    assignment?: any | null;
    availability?: any | null;
  } = {},
) {
  const job = options.job ?? baseJob();
  const jobsModel = new FakeModel([job]);
  const assignmentsModel = new FakeModel(
    options.assignment === null ? [] : [options.assignment ?? baseAssignment()],
  );
  const availabilitiesModel = new FakeModel(
    options.availability === null ? [] : [options.availability ?? baseAvailability()],
  );
  const stopsModel = new FakeModel(job.stops ?? []);
  const transitionJob = jest.fn(async (input: any) => {
    const current = clone(job);
    return {
      ...current,
      status: input.to,
      version: Number(current.version ?? 0) + 1,
      eventSequence: Number(current.eventSequence ?? 0) + 1,
      ...(input.patch?.assignment ? { assignment: clone(input.patch.assignment) } : {}),
      ...(input.patch?.arrival ? { arrival: clone(input.patch.arrival) } : {}),
    };
  });
  const state = { transitionJob };
  const realtime = {
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
  };
  const audit = { write: jest.fn(async (..._args: any[]) => undefined) };
  const service = new RiderArrivalService(
    jobsModel as any,
    assignmentsModel as any,
    availabilitiesModel as any,
    stopsModel as any,
    state as any,
    realtime as any,
    audit as any,
  );
  return { service, jobsModel, assignmentsModel, availabilitiesModel, stopsModel, transitionJob, realtime, audit };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('arrival geofence policy (Chunk 4.4)', () => {
  it('defaults to <=100m, reuses 50m/45s location policy and clamps env/overrides', () => {
    expect(resolveDeliveryArrivalPolicy({})).toEqual({
      radiusM: 100,
      maxAccuracyM: 50,
      staleAfterSec: 45,
    });
    expect(resolveDeliveryArrivalPolicy({ DELIVERY_ARRIVAL_GEOFENCE_M: '10' }).radiusM).toBe(25);
    expect(resolveDeliveryArrivalPolicy({ DELIVERY_ARRIVAL_GEOFENCE_M: '75' }).radiusM).toBe(75);
    expect(resolveDeliveryArrivalPolicy({ DELIVERY_ARRIVAL_GEOFENCE_M: '500' }).radiusM).toBe(100);
    expect(resolveDeliveryArrivalPolicy({}, 40).radiusM).toBe(40);
    expect(resolveDeliveryArrivalPolicy({}, 999).radiusM).toBe(100);
    expect(
      resolveDeliveryArrivalPolicy({
        DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M: '60',
        DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '30',
      }),
    ).toEqual({ radiusM: 100, maxAccuracyM: 60, staleAfterSec: 30 });
  });
});

describe('RiderArrivalService geofenced pickup/drop arrival (Chunk 4.4)', () => {
  it('accepts a pickup arrival within 100m, transitions the job, records evidence/stop/audit and publishes once', async () => {
    const h = makeHarness();
    const requestGeo = offsetNorth(PICKUP, 50);
    const ack = await h.service.arrive(
      'job_1',
      'pickup',
      { geo: requestGeo, accuracyM: 8 },
      RUN,
      { now: NOW, env: ENV },
    );
    expect(ack).toEqual({
      ok: true,
      jobId: 'job_1',
      status: 'arrived_pickup',
      otpRequired: true,
      message: 'Arrived at pickup',
    });

    expect(h.transitionJob).toHaveBeenCalledTimes(1);
    const input = h.transitionJob.mock.calls[0][0];
    expect(input).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      from: 'en_route_pickup',
      to: 'arrived_pickup',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: 'lease_1',
      reason: 'arrival_geofence_verified',
      note: 'Arrived at pickup within geofence',
      now: NOW,
      payload: {
        stage: 'pickup',
        geofenceRadiusM: 100,
        accuracyM: 8,
        arrivalVerifiedAt: NOW.toISOString(),
      },
    });
    expect(input.patch.arrival.pickup).toMatchObject({
      stage: 'pickup',
      verified: true,
      verifiedAt: NOW.toISOString(),
      geo: requestGeo,
      serverGeo: PICKUP,
      accuracyM: 8,
      requestDistanceM: 50,
      serverDistanceM: 0,
      distanceM: 50,
      geofenceRadiusM: 100,
      source: 'rider_arrive_api',
    });
    expect(input.patch.assignment).toMatchObject({
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      arrivedPickupAt: NOW,
      arrivedPickupGeo: requestGeo,
      arrivedPickupDistanceM: 50,
    });

    expect(h.stopsModel.lastUpdateOne).toMatchObject({
      filter: { companyId: 'comp_a', jobId: 'job_1', type: 'pickup' },
      update: {
        $set: {
          status: 'arrived',
          arrivedAt: NOW,
          arrivalGeo: requestGeo,
          arrivalAccuracyM: 8,
          arrivalDistanceM: 50,
          arrivalGeofenceRadiusM: 100,
          arrivalVerifiedAt: NOW,
        },
      },
    });

    expect(h.audit.write).toHaveBeenCalledTimes(1);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'rider_1',
        action: 'delivery.job.arrival.pickup',
        entity: 'delivery.job',
        entityId: 'job_1',
        before: { status: 'en_route_pickup', version: 2 },
        after: expect.objectContaining({
          status: 'arrived_pickup',
          version: 3,
          assignmentId: 'asg_1',
          stage: 'pickup',
          verified: true,
          distanceM: 50,
          geofenceRadiusM: 100,
          geo: requestGeo,
        }),
      }),
    );

    expect(h.realtime.publishToJob).toHaveBeenCalledTimes(1);
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'job:state_changed',
      expect.objectContaining({
        jobId: 'job_1',
        prevState: 'en_route_pickup',
        nextState: 'arrived_pickup',
        status: 'arrived_pickup',
        otpRequired: true,
        seq: 3,
        version: 3,
        ts: NOW.toISOString(),
        arrival: { stage: 'pickup', distanceM: 50, radiusM: 100, verified: true },
      }),
    );
    expect(h.realtime.publishToRider).not.toHaveBeenCalled();
  });

  it('accepts a drop arrival from in_transit within geofence and supports idempotent already-arrived replay', async () => {
    const dropAvailability = baseAvailability({ lat: offsetNorth(DROP, 20).lat, lng: DROP.lng });
    const job = baseJob({ status: 'in_transit', version: 5, eventSequence: 5 });
    const h = makeHarness({ job, availability: dropAvailability });
    const requestGeo = offsetNorth(DROP, 80);
    const ack = await h.service.arrive(
      'job_1',
      'drop',
      { geo: requestGeo, accuracyM: 12 },
      RUN,
      { now: NOW, env: ENV },
    );
    expect(ack).toEqual({
      ok: true,
      jobId: 'job_1',
      status: 'arrived_drop',
      otpRequired: true,
      message: 'Arrived at drop',
    });
    expect(h.transitionJob.mock.calls[0][0]).toMatchObject({
      from: 'in_transit',
      to: 'arrived_drop',
      patch: {
        arrival: { drop: expect.objectContaining({ stage: 'drop', distanceM: 80 }) },
        assignment: expect.objectContaining({ arrivedDropDistanceM: 80 }),
      },
    });
    expect(h.stopsModel.lastUpdateOne.filter.type).toBe('drop');
    expect(h.audit.write.mock.calls[0][0].action).toBe('delivery.job.arrival.drop');
    expect(h.realtime.publishToJob.mock.calls[0][2]).toMatchObject({
      nextState: 'arrived_drop',
      seq: 6,
      version: 6,
    });

    // Idempotent replay when job is already in the arrived state writes nothing.
    const already = makeHarness({
      job: baseJob({ status: 'arrived_drop' }),
      availability: dropAvailability,
    });
    const replay = await already.service.arrive(
      'job_1',
      'drop',
      { geo: requestGeo, accuracyM: 12 },
      RUN,
      { now: NOW, env: ENV },
    );
    expect(replay).toEqual({
      ok: true,
      jobId: 'job_1',
      status: 'arrived_drop',
      otpRequired: true,
      message: 'Already arrived at drop',
    });
    expect(already.transitionJob).not.toHaveBeenCalled();
    expect(already.audit.write).not.toHaveBeenCalled();
    expect(already.realtime.publishToJob).not.toHaveBeenCalled();
  });

  it('rejects fake/outside-GPS arrival: request geo outside geofence or server location far away', async () => {
    const farRequest = offsetNorth(PICKUP, 150);
    const requestCase = makeHarness();
    const err = await captureError(() =>
      requestCase.service.arrive(
        'job_1',
        'pickup',
        { geo: farRequest, accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(err.getResponse()).toMatchObject({
      code: DELIVERY_ARRIVAL_REASON_CODES.outsideGeofence,
      jobId: 'job_1',
      stage: 'pickup',
      requestDistanceM: 150,
      serverDistanceM: 0,
      radiusM: 100,
      verifiedLocationRequired: true,
      supportOption: expect.any(String),
    });
    expect(requestCase.transitionJob).not.toHaveBeenCalled();
    expect(requestCase.audit.write).not.toHaveBeenCalled();
    expect(requestCase.realtime.publishToJob).not.toHaveBeenCalled();

    // Spoofed request claims to be near pickup, but the latest verified server location is 500m away.
    const serverFar = makeHarness({
      availability: baseAvailability({ lat: offsetNorth(PICKUP, 500).lat, lng: PICKUP.lng }),
    });
    const serverCaseError = await captureError(() =>
      serverFar.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(serverCaseError).toBeInstanceOf(UnprocessableEntityException);
    expect(serverCaseError.getResponse()).toMatchObject({
      code: 'OUTSIDE_ARRIVAL_GEOFENCE',
      distanceM: 500,
      requestDistanceM: 10,
      serverDistanceM: 500,
      radiusM: 100,
    });
    expect(serverFar.transitionJob).not.toHaveBeenCalled();

    // Boundary: just over 100m rejected, within 100m accepted.
    const justOver = makeHarness();
    const overErr = await captureError(() =>
      justOver.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 100.5), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(overErr).toBeInstanceOf(UnprocessableEntityException);
    expect(overErr.getResponse().code).toBe('OUTSIDE_ARRIVAL_GEOFENCE');

    const justInside = makeHarness();
    const ok = await justInside.service.arrive(
      'job_1',
      'pickup',
      { geo: offsetNorth(PICKUP, 99), accuracyM: 10 },
      RUN,
      { now: NOW, env: ENV },
    );
    expect(ok.status).toBe('arrived_pickup');
  });

  it('rejects low accuracy, stale/missing/mock location and missing target geo before transition', async () => {
    const lowAccuracy = makeHarness();
    const accuracyError = await captureError(() =>
      lowAccuracy.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 51 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(accuracyError).toBeInstanceOf(UnprocessableEntityException);
    expect(accuracyError.getResponse()).toMatchObject({
      code: DELIVERY_ARRIVAL_REASON_CODES.accuracyTooLow,
      accuracyM: 51,
      maxAccuracyM: 50,
    });
    expect(lowAccuracy.transitionJob).not.toHaveBeenCalled();

    const stale = makeHarness({
      availability: baseAvailability({ lastLocationAt: new Date(NOW.getTime() - 46_000) }),
    });
    const staleError = await captureError(() =>
      stale.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(staleError).toBeInstanceOf(UnprocessableEntityException);
    expect(staleError.getResponse()).toMatchObject({
      code: DELIVERY_ARRIVAL_REASON_CODES.locationStale,
      ageSec: 46,
      maxAgeSec: 45,
    });

    const missingLocation = makeHarness({ availability: null });
    const missingError = await captureError(() =>
      missingLocation.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(missingError).toBeInstanceOf(UnprocessableEntityException);
    expect(missingError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.locationRequired);

    const spoofed = makeHarness({
      availability: baseAvailability({ mockLocationFlagged: true }),
    });
    const spoofError = await captureError(() =>
      spoofed.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(spoofError).toBeInstanceOf(UnprocessableEntityException);
    expect(spoofError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.spoofed);

    const noTargetGeo = makeHarness({
      job: baseJob({ pickup: { locality: 'MG Road' }, stops: [] }),
    });
    const noGeoError = await captureError(() =>
      noTargetGeo.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(noGeoError).toBeInstanceOf(UnprocessableEntityException);
    expect(noGeoError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.geofenceUnavailable);
  });

  it('enforces active assignment, lease validity, job status, unknown job and payload validation', async () => {
    const noAssignment = makeHarness({ assignment: null });
    const assignmentError = await captureError(() =>
      noAssignment.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(assignmentError).toBeInstanceOf(ForbiddenException);
    expect(assignmentError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.assignmentNotActive);

    const wrongRider = makeHarness();
    const wrongRiderError = await captureError(() =>
      wrongRider.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        { companyId: 'comp_a', riderId: 'rider_2' },
        { now: NOW, env: ENV },
      ),
    );
    expect(wrongRiderError).toBeInstanceOf(ForbiddenException);

    const revoked = makeHarness({
      assignment: baseAssignment({ leaseRevokedAt: new Date(NOW.getTime() - 1000) }),
    });
    const revokedError = await captureError(() =>
      revoked.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(revokedError).toBeInstanceOf(ConflictException);
    expect(revokedError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.leaseRevoked);

    const expired = makeHarness({
      assignment: baseAssignment({ leaseExpiresAt: new Date(NOW.getTime() - 1) }),
    });
    const expiredError = await captureError(() =>
      expired.service.arrive(
        'job_1',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(expiredError).toBeInstanceOf(ConflictException);
    expect(expiredError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.leaseExpired);

    const wrongStatus = makeHarness({ job: baseJob({ status: 'arrived_pickup' }) });
    // arrived_pickup is the idempotent target for pickup; use drop stage to check invalid status.
    const wrongStatusError = await captureError(() =>
      wrongStatus.service.arrive(
        'job_1',
        'drop',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(wrongStatusError).toBeInstanceOf(ConflictException);
    expect(wrongStatusError.getResponse().code).toBe(DELIVERY_ARRIVAL_REASON_CODES.invalidJobStatus);

    const missingJob = makeHarness();
    const notFoundError = await captureError(() =>
      missingJob.service.arrive(
        'job_missing',
        'pickup',
        { geo: offsetNorth(PICKUP, 10), accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    );
    expect(notFoundError).toBeInstanceOf(NotFoundException);

    const invalid = makeHarness();
    await expect(
      invalid.service.arrive(
        'job_1',
        'pickup',
        { geo: { lat: 200, lng: 77 }, accuracyM: 10 },
        RUN,
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RiderArrivalController (Chunk 4.4)', () => {
  it('forwards pickup/drop routes with the authenticated rider principal', async () => {
    const response = { ok: true, jobId: 'job_1', status: 'arrived_pickup', otpRequired: true };
    const service = { arrive: jest.fn(async () => response) };
    const controller = new RiderArrivalController(service as any);
    const rider = { companyId: 'comp_a', riderId: 'rider_1' };
    const dto = { geo: PICKUP, accuracyM: 10 };
    await expect(controller.arrivePickup(rider, 'job_1', dto as any)).resolves.toEqual(response);
    expect(service.arrive).toHaveBeenCalledWith('job_1', 'pickup', dto, rider);
    await expect(controller.arriveDrop(rider, 'job_1', dto as any)).resolves.toEqual(response);
    expect(service.arrive).toHaveBeenCalledWith('job_1', 'drop', dto, rider);
  });
});
