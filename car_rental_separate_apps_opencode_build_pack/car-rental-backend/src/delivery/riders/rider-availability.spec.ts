import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderAvailabilityController } from './rider-availability.controller';
import {
  AVAILABILITY_ERROR_CODES,
  isRiderAcceptingOffers,
  resolveAvailabilityTransition,
} from './rider-availability.rules';
import { RiderAvailabilityService } from './rider-availability.service';
import { RiderBearerGuard } from './rider-bearer.guard';
import { RiderLocationService } from './rider-location.service';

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
    if (key === '$or' && Array.isArray(condition)) {
      if (!condition.some((entry) => matches(doc, entry))) return false;
      continue;
    }
    const actual = doc?.[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      if ('$in' in (condition as any)) {
        if (!(condition as any).$in.some((entry: any) => comparable(entry) === comparable(actual))) {
          return false;
        }
        continue;
      }
      if ('$lt' in (condition as any)) {
        const actualMs = comparable(actual);
        if (actualMs === null || actualMs === undefined || !(actualMs < comparable((condition as any).$lt))) {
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
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
}

class FakeModel {
  rows: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: any = {}) {
    const rows = this.rows.filter((row) => matches(row, filter));
    return {
      lean: async () => rows.map(clone),
      limit: () => ({ lean: async () => rows.slice(0, 100).map(clone) }),
    };
  }

  findOne(filter: any = {}) {
    const row = this.rows.find((entry) => matches(entry, filter));
    return {
      lean: async () => (row ? clone(row) : null),
    };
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
      row = {
        _id: `doc_${++this.seq}`,
        ...clone(filter),
        ...clone(update?.$setOnInsert ?? {}),
      };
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
    zoneIds: ['zone_blr'],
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

function vehicleRow(overrides: Record<string, any> = {}) {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: 'KA01AB1234',
    capacityKg: 25,
    capacityCbm: 0.5,
    status: 'active',
    ...overrides,
  };
}

function documentRows(overrides: Record<string, any> = {}) {
  const base = [
    { documentId: 'd_aadhaar', type: 'aadhaar', status: 'approved' },
    { documentId: 'd_pan', type: 'pan', status: 'approved' },
    { documentId: 'd_dl', type: 'driving_licence', status: 'approved', expiresAt: FUTURE },
    { documentId: 'd_selfie', type: 'selfie', status: 'approved' },
    { documentId: 'd_rc', type: 'rc', vehicleId: 'veh_1', status: 'approved', expiresAt: FUTURE },
    { documentId: 'd_ins', type: 'insurance', vehicleId: 'veh_1', status: 'verified', expiresAt: FUTURE },
    { documentId: 'd_puc', type: 'puc', vehicleId: 'veh_1', status: 'verified', expiresAt: FUTURE },
  ];
  return base.map((row) => ({
    riderId: 'rider_1',
    companyId: 'comp_a',
    ...row,
    ...(overrides[row.documentId] ?? {}),
  }));
}

function availabilityRow(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'ONLINE',
    acceptingJobs: true,
    since: new Date(NOW.getTime() - 600_000),
    lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
    lastLocationAt: new Date(NOW.getTime() - 10_000),
    lat: 12.9716,
    lng: 77.5946,
    accuracyM: 10,
    stale: false,
    lastSeq: 10,
    version: 2,
    ...overrides,
  };
}

function makeHarness(
  options: {
    riders?: any[];
    availability?: any[] | null;
    vehicles?: any[];
    documents?: any[];
    assignments?: any[];
    presence?: any;
  } = {},
) {
  const riders = new FakeModel(options.riders ?? [riderRow()]);
  const availabilities = new FakeModel(
    options.availability === undefined
      ? []
      : options.availability === null
        ? []
        : options.availability,
  );
  const vehicles = new FakeModel(
    options.vehicles === undefined ? [vehicleRow()] : options.vehicles,
  );
  const documents = new FakeModel(
    options.documents === undefined ? documentRows() : options.documents,
  );
  const assignments = new FakeModel(options.assignments ?? []);
  const realtime = {
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
    publishToZone: jest.fn(async (..._args: any[]) => ({})),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RiderAvailabilityService(
    riders as any,
    availabilities as any,
    vehicles as any,
    documents as any,
    assignments as any,
    realtime as any,
    audit as any,
    options.presence as any,
  );
  const actor: any = { companyId: 'comp_a', riderId: 'rider_1' };
  return { riders, availabilities, vehicles, documents, assignments, realtime, audit, service, actor };
}

describe('rider availability state machine rules (Chunk 5.4)', () => {
  it('resolves online/offline/pause transitions and error codes deterministically', () => {
    expect(
      resolveAvailabilityTransition({
        action: 'online',
        currentStatus: 'OFFLINE',
        acceptingJobs: false,
        checklistPassed: false,
      }),
    ).toMatchObject({
      allowed: false,
      errorCode: AVAILABILITY_ERROR_CODES.checklistFailed,
      httpStatus: 409,
    });

    expect(
      resolveAvailabilityTransition({
        action: 'online',
        currentStatus: 'OFFLINE',
        acceptingJobs: false,
        checklistPassed: true,
      }),
    ).toMatchObject({
      allowed: true,
      nextStatus: 'ONLINE',
      nextAcceptingJobs: true,
      changed: true,
    });
    expect(
      resolveAvailabilityTransition({
        action: 'online',
        currentStatus: 'PAUSED',
        acceptingJobs: false,
        hasActiveJob: true,
        checklistPassed: true,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'BUSY', nextAcceptingJobs: true });
    expect(
      resolveAvailabilityTransition({
        action: 'online',
        currentStatus: 'ONLINE',
        acceptingJobs: true,
        checklistPassed: true,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'ONLINE', changed: false });

    expect(
      resolveAvailabilityTransition({
        action: 'pause',
        currentStatus: 'ONLINE',
        acceptingJobs: true,
        hasActiveJob: false,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'PAUSED', nextAcceptingJobs: false, changed: true });
    expect(
      resolveAvailabilityTransition({
        action: 'pause',
        currentStatus: 'ONLINE',
        acceptingJobs: true,
        hasActiveJob: true,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'BUSY', nextAcceptingJobs: false });
    expect(
      resolveAvailabilityTransition({
        action: 'pause',
        currentStatus: 'PAUSED',
        acceptingJobs: false,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'PAUSED', changed: false });
    expect(
      resolveAvailabilityTransition({
        action: 'pause',
        currentStatus: 'OFFLINE',
        acceptingJobs: false,
      }),
    ).toMatchObject({
      allowed: false,
      errorCode: AVAILABILITY_ERROR_CODES.riderOffline,
      httpStatus: 409,
    });

    expect(
      resolveAvailabilityTransition({
        action: 'offline',
        currentStatus: 'BUSY',
        acceptingJobs: true,
        hasActiveJob: true,
      }),
    ).toMatchObject({
      allowed: false,
      errorCode: AVAILABILITY_ERROR_CODES.activeJobInProgress,
      httpStatus: 409,
    });
    expect(
      resolveAvailabilityTransition({
        action: 'offline',
        currentStatus: 'PAUSED',
        acceptingJobs: false,
        hasActiveJob: false,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'OFFLINE', nextAcceptingJobs: false });
    expect(
      resolveAvailabilityTransition({
        action: 'offline',
        currentStatus: 'OFFLINE',
        acceptingJobs: false,
      }),
    ).toMatchObject({ allowed: true, nextStatus: 'OFFLINE', changed: false });

    expect(isRiderAcceptingOffers('ONLINE', true)).toBe(true);
    expect(isRiderAcceptingOffers('IDLE', true)).toBe(true);
    expect(isRiderAcceptingOffers('PAUSED', false)).toBe(false);
    expect(isRiderAcceptingOffers('BUSY', true)).toBe(false);
    expect(isRiderAcceptingOffers('OFFLINE', true)).toBe(false);
  });
});

describe('rider availability service + heartbeat (Chunk 5.4)', () => {
  it('goes online only after checklist passes, seeds geo heartbeat, and is idempotent without extra writes', async () => {
    const h = makeHarness();
    const state = await h.service.goOnline(
      h.actor,
      { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 12, reason: 'start shift' },
      { now: NOW, env: ENV },
    );
    expect(state).toMatchObject({
      status: 'ONLINE',
      acceptingJobs: true,
      since: NOW.toISOString(),
      heartbeatAt: NOW.toISOString(),
      version: 1,
    });
    expect(state.stale).toBeUndefined();
    const stored = h.availabilities.rows[0];
    expect(stored).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'ONLINE',
      acceptingJobs: true,
      stale: false,
      lat: 12.9716,
      lng: 77.5946,
      accuracyM: 12,
      lastHeartbeatAt: NOW,
      lastLocationAt: NOW,
      since: NOW,
      version: 1,
    });
    expect(stored.geo).toEqual({ type: 'Point', coordinates: [77.5946, 12.9716] });
    expect(typeof stored.h3r9).toBe('string');
    expect(typeof stored.h3r8).toBe('string');
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'rider:presence',
      expect.objectContaining({
        riderId: 'rider_1',
        status: 'ONLINE',
        acceptingJobs: true,
        reason: 'online',
        version: 1,
        ts: NOW.toISOString(),
      }),
    );
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.availability.online',
        actorId: 'rider_1',
        entity: 'delivery.rider',
        entityId: 'rider_1',
        after: expect.objectContaining({
          status: 'ONLINE',
          acceptingJobs: true,
          heartbeatAt: NOW.toISOString(),
          locationSeeded: true,
          reason: 'start shift',
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');

    // Repeating online without changes or new geo is a no-op (no version bump/audit spam).
    const callsBefore = h.audit.write.mock.calls.length;
    const publishBefore = h.realtime.publishToRider.mock.calls.length;
    const again = await h.service.goOnline(h.actor, {}, { now: new Date(NOW.getTime() + 1000), env: ENV });
    expect(again).toMatchObject({ status: 'ONLINE', acceptingJobs: true, version: 1 });
    expect(h.audit.write).toHaveBeenCalledTimes(callsBefore);
    expect(h.realtime.publishToRider).toHaveBeenCalledTimes(publishBefore);
    expect(h.availabilities.rows[0].version).toBe(1);
  });

  it('blocks online when checklist fails (expired docs, missing selfie) and never mutates availability', async () => {
    const expired = makeHarness({
      documents: documentRows({ d_puc: { expiresAt: new Date('2026-12-01T00:00:00.000Z') } }),
    });
    await expect(
      expired.service.goOnline(
        expired.actor,
        { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 10 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'ONLINE_CHECKLIST_FAILED',
        canGoOnline: false,
        blockingReasons: expect.arrayContaining(['DOCUMENT_EXPIRED']),
        blockingDetails: expect.any(Array),
      }),
    });
    expect(expired.availabilities.rows).toHaveLength(0);
    expect(expired.realtime.publishToRider).not.toHaveBeenCalled();
    expect(expired.audit.write).not.toHaveBeenCalled();

    const failedSelfie = makeHarness({
      riders: [
        riderRow({
          shiftSelfieVerifiedAt: undefined,
          shiftSelfieExpiresAt: undefined,
          shiftSelfieLastStatus: 'failed',
        }),
      ],
    });
    await expect(
      failedSelfie.service.goOnline(failedSelfie.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'ONLINE_CHECKLIST_FAILED',
        blockingReasons: expect.arrayContaining(['SELFIE_VERIFICATION_FAILED']),
      }),
    });

    // Paused row stays untouched when a blocked online attempt is rejected.
    const blocked = makeHarness({
      availability: [availabilityRow({ status: 'PAUSED', acceptingJobs: false })],
      vehicles: [],
    });
    const before = clone(blocked.availabilities.rows[0]);
    await expect(
      blocked.service.goOnline(blocked.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(blocked.availabilities.rows[0]).toEqual(before);
  });

  it('handles pause/resume/offline, active-job guards, and idempotent offline state', async () => {
    const h = makeHarness({
      availability: [availabilityRow({ status: 'PAUSED', acceptingJobs: false, since: new Date(NOW.getTime() - 1000) })],
    });
    const resumed = await h.service.goOnline(h.actor, {}, { now: NOW, env: ENV });
    expect(resumed).toMatchObject({ status: 'ONLINE', acceptingJobs: true, version: 3 });

    const paused = await h.service.pause(h.actor, { reason: 'break' }, { now: NOW, env: ENV });
    expect(paused).toMatchObject({
      status: 'PAUSED',
      acceptingJobs: false,
      pausedAt: NOW.toISOString(),
      version: 4,
    });
    expect(h.availabilities.rows[0]).toMatchObject({
      status: 'PAUSED',
      acceptingJobs: false,
      pausedFromStatus: 'ONLINE',
      pauseReason: 'break',
      pausedAt: NOW,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.availability.paused',
        after: expect.objectContaining({
          status: 'PAUSED',
          acceptingJobs: false,
          reason: 'break',
        }),
      }),
    );

    const pauseAgain = await h.service.pause(h.actor, {}, { now: new Date(NOW.getTime() + 1000), env: ENV });
    expect(pauseAgain).toMatchObject({ status: 'PAUSED', acceptingJobs: false, version: 4 });

    const offline = await h.service.goOffline(h.actor, { reason: 'end shift' }, { now: NOW, env: ENV });
    expect(offline).toMatchObject({
      status: 'OFFLINE',
      acceptingJobs: false,
      offlineAt: NOW.toISOString(),
      version: 5,
    });
    expect(h.availabilities.rows[0].pauseReason).toBeUndefined();
    await expect(
      h.service.pause(h.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'RIDER_OFFLINE' }) });

    // Offline idempotent on existing row and on missing row without creating one.
    const offlineAgain = await h.service.goOffline(h.actor, {}, { now: new Date(NOW.getTime() + 1000), env: ENV });
    expect(offlineAgain).toMatchObject({ status: 'OFFLINE', acceptingJobs: false, version: 5 });
    const noRow = makeHarness();
    const offlineNoRow = await noRow.service.goOffline(noRow.actor, {}, { now: NOW, env: ENV });
    expect(offlineNoRow).toEqual({ status: 'OFFLINE', acceptingJobs: false });
    expect(noRow.availabilities.rows).toHaveLength(0);

    // Active job: pause keeps BUSY + acceptingJobs=false; offline is blocked; resume sets acceptingJobs=true.
    const busy = makeHarness({
      availability: [
        availabilityRow({
          status: 'BUSY',
          acceptingJobs: true,
          activeJobId: 'job_1',
          activeAssignmentId: 'asg_1',
        }),
      ],
    });
    const pausedBusy = await busy.service.pause(busy.actor, { reason: 'finishing drop' }, { now: NOW, env: ENV });
    expect(pausedBusy).toMatchObject({ status: 'BUSY', acceptingJobs: false, version: 3 });
    expect(busy.availabilities.rows[0]).toMatchObject({
      status: 'BUSY',
      acceptingJobs: false,
      activeJobId: 'job_1',
      pausedFromStatus: 'BUSY',
    });
    await expect(
      busy.service.goOffline(busy.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'ACTIVE_JOB_IN_PROGRESS',
        activeJobId: 'job_1',
      }),
    });
    const resumedBusy = await busy.service.goOnline(busy.actor, {}, { now: NOW, env: ENV });
    expect(resumedBusy).toMatchObject({ status: 'BUSY', acceptingJobs: true, version: 4 });
    expect(busy.availabilities.rows[0].pausedAt).toBeUndefined();
    expect(busy.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'rider:presence',
      expect.objectContaining({ status: 'BUSY', acceptingJobs: true, jobId: 'job_1' }),
    );
  });

  it('validates geo/accuracy input and fails closed on inactive or missing riders', async () => {
    const h = makeHarness();
    await expect(
      h.service.goOnline(h.actor, { geo: { lat: 12.9716, lng: 77.5946 } }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.goOnline(h.actor, { accuracyM: 10 }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.goOnline(
        h.actor,
        { geo: { lat: 200, lng: 77.5946 }, accuracyM: 10 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.goOnline(
        h.actor,
        { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 51 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({ code: 'LOCATION_INACCURATE', maxAccuracyM: 50 }),
    });
    expect(h.availabilities.rows).toHaveLength(0);

    const inactive = makeHarness({ riders: [riderRow({ status: 'suspended' })] });
    await expect(
      inactive.service.goOnline(inactive.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'ONLINE_CHECKLIST_FAILED',
        blockingReasons: expect.arrayContaining(['RIDER_SUSPENDED']),
      }),
    });

    const missing = makeHarness({ riders: [] });
    await expect(
      missing.service.goOnline(missing.actor, {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      missing.service.goOffline({ companyId: '', riderId: '' } as any, {}, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('marks an online rider offline when their heartbeat goes stale via the presence sweep', async () => {
    const h = makeHarness();
    await h.service.goOnline(
      h.actor,
      { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 12 },
      { now: NOW, env: ENV },
    );
    const locations = new FakeModel();
    const x = new RiderLocationService(
      h.riders as any,
      h.availabilities as any,
      h.assignments as any,
      new FakeModel() as any,
      locations as any,
      h.realtime as any,
      undefined,
    );
    const beforeStale = await x.sweepStalePresence({ now: new Date(NOW.getTime() + 40_000), env: ENV });
    expect(beforeStale.offline).toHaveLength(0);
    expect(h.availabilities.rows[0].status).toBe('ONLINE');

    const staleAt = new Date(NOW.getTime() + 46_000);
    const swept = await x.sweepStalePresence({ now: staleAt, env: ENV });
    expect(swept.checked).toBe(1);
    expect(swept.offline).toEqual([
      { companyId: 'comp_a', riderId: 'rider_1', previousStatus: 'ONLINE' },
    ]);
    expect(h.availabilities.rows[0]).toMatchObject({
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: true,
      autoOfflineFromStatus: 'ONLINE',
      offlineAt: staleAt,
      version: 2,
    });
    expect(h.realtime.publishToRider).toHaveBeenLastCalledWith(
      'rider_1',
      'rider:presence',
      expect.objectContaining({
        riderId: 'rider_1',
        status: 'OFFLINE',
        reason: 'heartbeat_timeout',
        ts: staleAt.toISOString(),
      }),
    );
  });

  it('wires availability controller contracts, guards and idempotency metadata', () => {
    const proto = RiderAvailabilityController.prototype;
    for (const [method, path] of [
      ['goOnline', 'availability/online'],
      ['goOffline', 'availability/offline'],
      ['pause', 'availability/pause'],
    ] as const) {
      expect(Reflect.getMetadata(PATH_METADATA, (proto as any)[method])).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, (proto as any)[method])).toBe(RequestMethod.POST);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, (proto as any)[method])).toBe(200);
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, (proto as any)[method]) ?? []).toContain(
        DeliveryIdempotencyInterceptor,
      );
    }
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderAvailabilityController) ?? []).toContain(
      RiderBearerGuard,
    );
  });

  it('mirrors online/pause/offline state into Redis presence and refreshes the cached projection (Phase 8.1)', async () => {
    const presence = {
      isReady: () => true,
      syncAvailability: jest.fn(async () => true),
      refreshEligibilityProjection: jest.fn(async () => null),
      removePresence: jest.fn(async () => true),
    };
    const h = makeHarness({ presence });
    const online = await h.service.goOnline(
      h.actor,
      { geo: { lat: 12.9716, lng: 77.5946 }, accuracyM: 12 },
      { now: NOW, env: ENV },
    );
    expect(online.status).toBe('ONLINE');
    expect(presence.syncAvailability).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({
        status: 'ONLINE',
        acceptingJobs: true,
        lat: 12.9716,
        lng: 77.5946,
        accuracyM: 12,
        persistedAt: NOW.toISOString(),
      }),
      { env: ENV },
    );
    expect(presence.refreshEligibilityProjection).toHaveBeenCalledWith('comp_a', 'rider_1', {
      env: ENV,
      now: NOW,
    });

    const pauseAt = new Date(NOW.getTime() + 5_000);
    const paused = await h.service.pause(h.actor, { reason: 'break' }, { now: pauseAt, env: ENV });
    expect(paused.status).toBe('PAUSED');
    expect(presence.syncAvailability).toHaveBeenLastCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({ status: 'PAUSED', acceptingJobs: false }),
      { env: ENV },
    );

    const offlineAt = new Date(NOW.getTime() + 10_000);
    const offline = await h.service.goOffline(h.actor, {}, { now: offlineAt, env: ENV });
    expect(offline.status).toBe('OFFLINE');
    expect(presence.removePresence).toHaveBeenCalledWith('comp_a', 'rider_1', ENV);
    expect(presence.syncAvailability).toHaveBeenCalledTimes(2);
  });
});
