import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { resolveLocationRetentionDays } from '../schemas/delivery-index-manifest';
import { DeliveryMapService } from '../maps/delivery-map.service';
import { DevRoutingProvider } from '../providers/dev-routing.provider';
import { RiderBearerGuard } from './rider-bearer.guard';
import { RiderLocationController } from './rider-location.controller';
import {
  DELIVERY_LOCATION_REASON_CODES,
  RiderLocationService,
  type DeliveryLocationPingInput,
} from './rider-location.service';
import {
  classifyDeliveryLocationMode,
  locationThrottleForMode,
  resolveDeliveryLocationPolicy,
} from './rider-location.policy';
import { RiderLocationRecordSchema } from './schemas/rider-location.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) {
      out[key] = clone(item);
    }
    return out as T;
  }
  return value;
}

function comparable(value: any): any {
  return value instanceof Date ? value.getTime() : value;
}

function matchesFilter(doc: any, filter: any): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!Array.isArray(condition) || !condition.some((entry) => matchesFilter(doc, entry))) {
        return false;
      }
      continue;
    }
    if (key === '$and') {
      if (!Array.isArray(condition) || !condition.every((entry) => matchesFilter(doc, entry))) {
        return false;
      }
      continue;
    }
    const actual = doc?.[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      for (const [op, expected] of Object.entries(condition)) {
        const av = comparable(actual);
        const ev = comparable(expected);
        if (op === '$exists') {
          if ((actual !== undefined) !== Boolean(expected)) return false;
        } else if (op === '$in') {
          if (!Array.isArray(expected) || !expected.map(comparable).includes(av)) return false;
        } else if (op === '$lt') {
          if (!(av !== undefined && av !== null && av < ev)) return false;
        } else if (op === '$lte') {
          if (!(av !== undefined && av !== null && av <= ev)) return false;
        } else if (op === '$gt') {
          if (!(av !== undefined && av !== null && av > ev)) return false;
        } else if (op === '$gte') {
          if (!(av !== undefined && av !== null && av >= ev)) return false;
        } else if (op === '$ne') {
          if (av === ev) return false;
        }
      }
      continue;
    }
    if (condition === null) {
      if (actual !== null && actual !== undefined) return false;
    } else if (comparable(actual) !== comparable(condition)) {
      return false;
    }
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) {
    doc[key] = clone(value);
  }
  for (const key of Object.keys(update?.$unset ?? {})) {
    delete doc[key];
  }
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
}

class FakeModel {
  rows: any[] = [];

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => clone(row));
  }

  findAll(filter: any = {}): any[] {
    return this.rows.filter((row) => matchesFilter(row, filter));
  }

  findOne(filter: any = {}) {
    const found = this.rows.find((row) => matchesFilter(row, filter));
    return {
      lean: async () => (found ? clone(found) : null),
    };
  }

  find(filter: any = {}) {
    return {
      limit: (limit: number) => ({
        lean: async () => this.findAll(filter).slice(0, limit).map(clone),
      }),
    };
  }

  async findOneAndUpdate(filter: any, update: any, options: any = {}) {
    const index = this.rows.findIndex((row) => matchesFilter(row, filter));
    if (index < 0) {
      if (!options?.upsert) return null;
      const created: any = {};
      for (const [key, value] of Object.entries(filter ?? {})) {
        if (key.startsWith('$')) continue;
        if (value && typeof value === 'object' && !(value instanceof Date)) continue;
        created[key] = clone(value);
      }
      applyUpdate(created, update);
      this.rows.push(created);
      return clone(created);
    }
    applyUpdate(this.rows[index], update);
    return clone(this.rows[index]);
  }

  async updateOne(filter: any, update: any) {
    const doc = this.rows.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async create(doc: any) {
    const record = { ...clone(doc) };
    this.rows.push(record);
    return clone(record);
  }
}

function idleAvailability(overrides: Record<string, any> = {}) {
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
    geo: { type: 'Point', coordinates: [77.5946, 12.9716] },
    accuracyM: 10,
    heading: 90,
    speedKph: 20,
    batteryPct: 80,
    platform: 'pwa',
    stale: false,
    mockLocationFlagged: false,
    lastSeq: 10,
    version: 2,
    ...overrides,
  };
}

function activeAvailability(overrides: Record<string, any> = {}) {
  return idleAvailability({
    status: 'BUSY',
    activeJobId: 'job_1',
    activeAssignmentId: 'asg_1',
    lastDeviceId: 'dev_1',
    ...overrides,
  });
}

function activeJob(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-1',
    companyId: 'comp_a',
    status: 'in_transit',
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1' },
    ...overrides,
  };
}

function ping(overrides: Record<string, any> = {}): DeliveryLocationPingInput {
  return {
    lat: 12.9717,
    lng: 77.5947,
    heading: 95,
    speedKph: 22,
    accuracyM: 10,
    batteryPct: 78,
    jobId: 'job_1',
    seq: 11,
    ts: new Date(NOW.getTime() - 1_000).toISOString(),
    platform: 'pwa',
    deviceId: 'dev_1',
    appVersion: '1.0.0',
    ...overrides,
  };
}

function makeHarness(
  seed: { availability?: any[]; jobs?: any[]; assignments?: any[]; riders?: any[] } = {},
  options: { maps?: DeliveryMapService; fraud?: any; deliveryMetrics?: any } = {},
) {
  const models = {
    riders: new FakeModel(
      seed.riders ?? [
        {
          riderId: 'rider_1',
          companyId: 'comp_a',
          phone: '9876543210',
          status: 'active',
        },
      ],
    ),
    availabilities: new FakeModel(seed.availability ?? [idleAvailability()]),
    assignments: new FakeModel(seed.assignments ?? []),
    jobs: new FakeModel(seed.jobs ?? []),
    locations: new FakeModel(),
  };
  const realtime = {
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
    publishToZone: jest.fn(async (..._args: any[]) => ({})),
  };
  const service = new RiderLocationService(
    models.riders as any,
    models.availabilities as any,
    models.assignments as any,
    models.jobs as any,
    models.locations as any,
    realtime as any,
    options.maps,
    options.fraud,
    options.deliveryMetrics,
  );
  return { service, models, realtime };
}

const ACTOR = { companyId: 'comp_a', riderId: 'rider_1' };

describe('delivery rider location policy + adaptive throttle (Chunk 4.3)', () => {
  it('resolves defaults/env overrides/clamps and mode-specific cadence hints', () => {
    const defaults = resolveDeliveryLocationPolicy({});
    expect(defaults).toEqual({
      maxAccuracyM: 50,
      maxSpeedKph: 120,
      activeIntervalSec: 3,
      idleIntervalSec: 20,
      activeMoveThresholdM: 10,
      idleMoveThresholdM: 50,
      staleAfterSec: 45,
      futureSkewMs: 5_000,
      sweepIntervalMs: 15_000,
    });

    const clamped = resolveDeliveryLocationPolicy({
      DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M: '1',
      DELIVERY_LOCATION_MAX_SPEED_KPH: '999',
      DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC: '99',
      DELIVERY_LOCATION_IDLE_INTERVAL_SEC: '1',
      DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '60',
      DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS: '999999',
    });
    expect(clamped).toMatchObject({
      maxAccuracyM: 5,
      maxSpeedKph: 300,
      activeIntervalSec: 4,
      idleIntervalSec: 15,
      staleAfterSec: 60,
      sweepIntervalMs: 60_000,
    });
    expect(
      resolveDeliveryLocationPolicy({
        DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M: '5000',
        DELIVERY_LOCATION_MAX_SPEED_KPH: '1',
        DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC: '1',
        DELIVERY_LOCATION_IDLE_INTERVAL_SEC: '99',
        DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS: '1',
      }),
    ).toMatchObject({
      maxAccuracyM: 500,
      maxSpeedKph: 20,
      activeIntervalSec: 2,
      idleIntervalSec: 30,
      sweepIntervalMs: 1_000,
    });

    expect(classifyDeliveryLocationMode({ jobStatus: 'en_route_pickup' })).toBe('active');
    expect(classifyDeliveryLocationMode({ jobStatus: 'in_transit' })).toBe('active');
    expect(classifyDeliveryLocationMode({ jobStatus: 'delivered' })).toBe('idle');
    expect(classifyDeliveryLocationMode({ jobStatus: null, activeJobId: 'job_1' })).toBe('active');
    expect(classifyDeliveryLocationMode({})).toBe('idle');

    expect(locationThrottleForMode('active', defaults)).toEqual({
      mode: 'active',
      nextPingAfterSec: 3,
      moveThresholdM: 10,
    });
    expect(locationThrottleForMode('idle', defaults)).toEqual({
      mode: 'idle',
      nextPingAfterSec: 20,
      moveThresholdM: 50,
    });
  });

  it('declares riderlocations TTL retention and trailing indexes', () => {
    const indexes = RiderLocationRecordSchema.indexes();
    const ttl = indexes.find(([key, options]) => options?.name === 'ttl_riderlocations_at');
    expect(ttl?.[0]).toEqual({ at: 1 });
    expect(ttl?.[1].expireAfterSeconds).toBe(resolveLocationRetentionDays(process.env) * 86400);
    expect(indexes.find(([, options]) => options?.name === 'ix_riderlocations_rider_at')?.[0]).toEqual({
      riderId: 1,
      at: -1,
    });
    expect(indexes.find(([, options]) => options?.name === 'ix_riderlocations_company_at')?.[0]).toEqual({
      companyId: 1,
      at: -1,
    });
  });
});

describe('delivery rider location ingestion (Chunk 4.3)', () => {
  it('accepts an idle sample payload, persists retained location fields and throttles at 20s without job fan-out', async () => {
    const h = makeHarness({ availability: [idleAvailability({ activeJobId: undefined })] });
    const payload = ping({ jobId: undefined });
    const ack = await h.service.ingest(payload, ACTOR, { now: NOW, env: ENV });
    expect(ack).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 11 });

    const availability = h.models.availabilities.rows[0];
    expect(availability).toMatchObject({
      lat: 12.9717,
      lng: 77.5947,
      accuracyM: 10,
      heading: 95,
      speedKph: 22,
      batteryPct: 78,
      platform: 'pwa',
      lastSeq: 11,
      stale: false,
      mockLocationFlagged: false,
      acceptingJobs: true,
      version: 3,
      lastHeartbeatAt: NOW,
      lastLocationAt: new Date(NOW.getTime() - 1_000),
    });
    expect(availability.geo).toEqual({ type: 'Point', coordinates: [77.5947, 12.9717] });
    expect(typeof availability.h3r9).toBe('string');
    expect(typeof availability.h3r8).toBe('string');

    expect(h.models.locations.rows).toHaveLength(1);
    expect(h.models.locations.rows[0]).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      lat: 12.9717,
      lng: 77.5947,
      heading: 95,
      speedKph: 22,
      accuracyM: 10,
      batteryPct: 78,
      platform: 'pwa',
      mockLocationFlagged: false,
      deviceId: 'dev_1',
      appVersion: '1.0.0',
      seq: 11,
      accepted: true,
      at: new Date(NOW.getTime() - 1_000),
      receivedAt: NOW,
    });
    expect(h.models.locations.rows[0].reasonCode).toBeUndefined();
    expect(h.models.locations.rows[0].locationId).toMatch(/^loc_[a-f0-9]{16}$/);
    // Idle location is never exposed to customers/job rooms.
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();
    expect(h.realtime.publishToRider).not.toHaveBeenCalled();

    // Minimal sample payload omits optional fields; platform defaults to pwa.
    const minimal = ping({
      jobId: undefined,
      seq: 12,
      ts: new Date(NOW.getTime() - 500).toISOString(),
      heading: undefined,
      speedKph: undefined,
      batteryPct: undefined,
      platform: undefined,
      deviceId: undefined,
      appVersion: undefined,
      lat: 12.9718,
      lng: 77.5948,
    });
    const ack2 = await h.service.ingest(minimal, ACTOR, { now: NOW, env: ENV });
    expect(ack2).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 12 });
    expect(h.models.locations.rows[1]).toMatchObject({ seq: 12, platform: 'pwa', accepted: true });
    expect(h.models.locations.rows[1].heading).toBeUndefined();
    expect(h.models.locations.rows[1].batteryPct).toBeUndefined();
    expect(h.models.availabilities.rows[0]).toMatchObject({
      heading: null,
      speedKph: null,
      batteryPct: null,
      platform: 'pwa',
    });
  });

  it('accepts an active-job payload at 3s cadence, updates the job snapshot and publishes rider:location_update', async () => {
    const h = makeHarness({
      availability: [activeAvailability()],
      jobs: [activeJob()],
    });
    const payload = ping();
    const ack = await h.service.ingest(payload, ACTOR, { now: NOW, env: ENV });
    expect(ack).toEqual({ accepted: true, stale: false, nextPingAfterSec: 3, seq: 11 });

    expect(h.models.locations.rows).toHaveLength(1);
    expect(h.models.locations.rows[0]).toMatchObject({ jobId: 'job_1', accepted: true, seq: 11 });

    // Job current snapshot for job-scoped tracking read model.
    const job = h.models.jobs.rows[0];
    expect(job.riderLocation).toMatchObject({
      riderId: 'rider_1',
      lat: 12.9717,
      lng: 77.5947,
      heading: 95,
      speedKph: 22,
      accuracyM: 10,
      batteryPct: 78,
      platform: 'pwa',
      seq: 11,
      updatedAt: new Date(NOW.getTime() - 1_000),
      recordedAt: NOW,
      stale: false,
    });

    expect(h.realtime.publishToJob).toHaveBeenCalledTimes(1);
    expect(h.realtime.publishToJob).toHaveBeenCalledWith('job_1', 'rider:location_update', {
      riderId: 'rider_1',
      jobId: 'job_1',
      lat: 12.9717,
      lng: 77.5947,
      heading: 95,
      speed: 22,
      accuracy: 10,
      batteryPct: 78,
      seq: 11,
      ts: new Date(NOW.getTime() - 1_000).toISOString(),
      recordedAt: NOW.toISOString(),
    });

    expect(h.realtime.publishToRider).not.toHaveBeenCalled();
  });

  it('shares accepted location updates with ops zone rooms while SOS location sharing is active (Chunk 5.3)', async () => {
    const shareUntil = new Date(NOW.getTime() + 30 * 60_000);
    const h = makeHarness({
      availability: [
        idleAvailability({
          activeJobId: undefined,
          sosActiveUntil: shareUntil,
          sosEventId: 'sos_1',
          sosZoneIds: ['zone_blr', 'zone_whitefield'],
        }),
      ],
    });
    const ack = await h.service.ingest(ping({ jobId: undefined }), ACTOR, { now: NOW, env: ENV });
    expect(ack).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 11 });
    expect(h.realtime.publishToZone).toHaveBeenCalledTimes(2);
    expect(h.realtime.publishToZone).toHaveBeenCalledWith(
      'zone_blr',
      'rider:sos_location',
      expect.objectContaining({
        riderId: 'rider_1',
        sosEventId: 'sos_1',
        lat: 12.9717,
        lng: 77.5947,
        seq: 11,
        shareUntil: shareUntil.toISOString(),
      }),
    );
    expect(h.realtime.publishToZone).toHaveBeenCalledWith(
      'zone_whitefield',
      'rider:sos_location',
      expect.objectContaining({ riderId: 'rider_1', sosEventId: 'sos_1' }),
    );
    // Still never fanned out to a customer/job room without an active job.
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();

    // After the SOS window ends, normal idle pings stop sharing to ops zones.
    const expired = makeHarness({
      availability: [
        idleAvailability({
          activeJobId: undefined,
          sosActiveUntil: new Date(NOW.getTime() - 1000),
          sosEventId: 'sos_old',
          sosZoneIds: ['zone_blr'],
        }),
      ],
    });
    await expired.service.ingest(ping({ jobId: undefined }), ACTOR, { now: NOW, env: ENV });
    expect(expired.realtime.publishToZone).not.toHaveBeenCalled();
  });

  it('rejects inaccurate and mocked-location pings without moving the rider, and keeps the spoof flag sticky', async () => {
    const h = makeHarness({ availability: [idleAvailability({ activeJobId: undefined })] });
    const before = clone(h.models.availabilities.rows[0]);

    const boundary = await h.service.ingest(
      ping({ jobId: undefined, accuracyM: 50 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(boundary).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 11 });
    const afterBoundary = clone(h.models.availabilities.rows[0]);

    const inaccurate = await h.service.ingest(
      ping({ jobId: undefined, seq: 12, accuracyM: 50.1 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(inaccurate).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.inaccurate,
      nextPingAfterSec: 20,
    });
    expect(h.models.availabilities.rows[0]).toEqual(afterBoundary);
    expect(h.models.locations.rows.at(-1)).toMatchObject({
      seq: 12,
      accepted: false,
      reasonCode: 'LOCATION_INACCURATE',
      accuracyM: 50.1,
    });

    const spoof = await h.service.ingest(
      ping({ jobId: undefined, seq: 13, mockLocationFlagged: true }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(spoof).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.spoofed,
      nextPingAfterSec: 20,
    });
    expect(h.models.availabilities.rows[0]).toMatchObject({
      mockLocationFlagged: true,
      lastSeq: 11,
      version: afterBoundary.version + 1,
    });
    expect(h.models.availabilities.rows[0]).not.toEqual(before);

    // Even a clean ping stays rejected while the fraud flag is active.
    const cleanAfterFlag = await h.service.ingest(
      ping({ jobId: undefined, seq: 14, mockLocationFlagged: false }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(cleanAfterFlag).toMatchObject({
      accepted: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.spoofed,
    });
    expect(h.models.availabilities.rows[0].lastSeq).toBe(11);
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();
  });

  it('rejects impossible reported speed and teleport jumps based on distance/time/accuracy grace', async () => {
    const h = makeHarness({ availability: [activeAvailability()], jobs: [activeJob()] });
    const before = clone(h.models.availabilities.rows[0]);

    const tooFast = await h.service.ingest(
      ping({ speedKph: 121 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(tooFast).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.speedImpossible,
      nextPingAfterSec: 3,
    });
    expect(h.models.availabilities.rows[0]).toEqual(before);

    const teleport = await h.service.ingest(
      ping({ seq: 12, lat: 13.05, lng: 77.75, speedKph: 30 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(teleport).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.teleport,
      nextPingAfterSec: 3,
    });
    expect(h.models.availabilities.rows[0]).toEqual(before);
    expect(h.models.locations.rows.at(-1)).toMatchObject({
      seq: 12,
      accepted: false,
      reasonCode: 'LOCATION_TELEPORT',
    });
    expect(h.realtime.publishToJob).not.toHaveBeenCalled();

    // Plausible move (about 15 m) is accepted and publishes once.
    const plausible = await h.service.ingest(
      ping({ seq: 13, lat: 12.97175, lng: 77.59475, speedKph: 20 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(plausible).toEqual({ accepted: true, stale: false, nextPingAfterSec: 3, seq: 13 });
    expect(h.realtime.publishToJob).toHaveBeenCalledTimes(1);
  });

  it('rejects stale/future/non-monotonic timestamps and out-of-order sequence numbers', async () => {
    const h = makeHarness({ availability: [idleAvailability({ activeJobId: undefined })] });

    const stale = await h.service.ingest(
      ping({ jobId: undefined, ts: new Date(NOW.getTime() - 46_000).toISOString() }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(stale).toEqual({
      accepted: false,
      stale: true,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.stale,
      nextPingAfterSec: 20,
    });
    expect(h.models.availabilities.rows[0].lastSeq).toBe(10);

    const future = await h.service.ingest(
      ping({ jobId: undefined, ts: new Date(NOW.getTime() + 6_000).toISOString() }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(future).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.timestampInvalid,
      nextPingAfterSec: 20,
    });
    expect(h.models.locations.rows.at(-1)?.at).toEqual(NOW);

    const outOfOrder = await h.service.ingest(
      ping({ jobId: undefined, seq: 10 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(outOfOrder).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
      nextPingAfterSec: 20,
    });

    const nonMonotonic = await h.service.ingest(
      ping({
        jobId: undefined,
        seq: 11,
        ts: new Date(NOW.getTime() - 10_000).toISOString(),
      }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(nonMonotonic).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.timestampNotMonotonic,
      nextPingAfterSec: 20,
    });

    // Exact stale boundary (45s) is still accepted on a fresh history row.
    const boundaryHarness = makeHarness({
      availability: [
        idleAvailability({
          activeJobId: undefined,
          lastLocationAt: undefined,
          lat: undefined,
          lng: undefined,
        }),
      ],
    });
    const boundary = await boundaryHarness.service.ingest(
      ping({
        jobId: undefined,
        seq: 12,
        ts: new Date(NOW.getTime() - 45_000).toISOString(),
      }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(boundary).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 12 });
  });

  it('enforces active-job text jobId, active assignment lookup and mid-job device stability', async () => {
    const h = makeHarness({
      availability: [activeAvailability()],
      jobs: [activeJob()],
    });
    const mismatch = await h.service.ingest(
      ping({ jobId: 'job_2' }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(mismatch).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.jobMismatch,
      nextPingAfterSec: 3,
    });

    const device = await h.service.ingest(
      ping({ deviceId: 'dev_2' }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(device).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.deviceMismatch,
      nextPingAfterSec: 3,
    });
    expect(h.models.availabilities.rows[0].lastSeq).toBe(10);

    // Idle rider with no activeJobId can only attach a jobId via an active assignment.
    const idle = makeHarness({
      availability: [idleAvailability({ activeJobId: undefined, lastDeviceId: undefined })],
      jobs: [activeJob()],
      assignments: [],
    });
    const unassigned = await idle.service.ingest(ping({ jobId: 'job_1' }), ACTOR, {
      now: NOW,
      env: ENV,
    });
    expect(unassigned).toEqual({
      accepted: false,
      stale: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.jobNotAssigned,
      nextPingAfterSec: 20,
    });
    expect(idle.realtime.publishToJob).not.toHaveBeenCalled();

    const assigned = makeHarness({
      availability: [idleAvailability({ activeJobId: undefined, lastDeviceId: undefined })],
      jobs: [activeJob()],
      assignments: [{ assignmentId: 'asg_1', companyId: 'comp_a', jobId: 'job_1', riderId: 'rider_1', isActive: true }],
    });
    const viaAssignment = await assigned.service.ingest(ping({ jobId: 'job_1', deviceId: 'dev_9' }), ACTOR, {
      now: NOW,
      env: ENV,
    });
    expect(viaAssignment).toEqual({ accepted: true, stale: false, nextPingAfterSec: 3, seq: 11 });
    expect(assigned.models.availabilities.rows[0].lastDeviceId).toBe('dev_9');
    expect(assigned.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'rider:location_update',
      expect.objectContaining({ jobId: 'job_1', riderId: 'rider_1' }),
    );
  });

  it('smooths and route-snaps display coordinates when the map adapter is wired (Chunk 4.4)', async () => {
    const maps = new DeliveryMapService({ routing: new DevRoutingProvider() } as any);
    const job = activeJob({
      pickup: { locality: 'MG Road', city: 'Bengaluru', geo: { lat: 12.9716, lng: 77.5946 } },
      drop: { locality: 'Koramangala', city: 'Bengaluru', geo: { lat: 12.9726, lng: 77.5946 } },
    });
    const h = makeHarness(
      {
        availability: [
          activeAvailability({
            lat: 12.9716,
            lng: 77.5946,
            lastLocationAt: new Date(NOW.getTime() - 10_000),
            accuracyM: 10,
          }),
        ],
        jobs: [job],
      },
      { maps },
    );
    const first = await h.service.ingest(
      ping({ seq: 11, lat: 12.9717, lng: 77.5947, accuracyM: 10 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(first).toMatchObject({ accepted: true, nextPingAfterSec: 3, seq: 11 });

    const availability = h.models.availabilities.rows[0];
    expect(availability.lat).toBe(12.9717); // raw verified coordinate kept for dispatch/geofence
    expect(availability.lng).toBe(77.5947);
    expect(availability.smoothedLocation).toMatchObject({
      rawLat: 12.9717,
      rawLng: 77.5947,
      snapped: true,
      snapDistanceM: expect.any(Number),
    });
    expect(Math.abs(availability.smoothedLocation.lng - 77.5946)).toBeLessThan(0.000005);
    expect(availability.smoothedLocation.lat).toBeLessThan(12.9717);
    expect(availability.smoothedLocation.lat).toBeGreaterThan(12.9716);
    const firstSmoothedLat = availability.smoothedLocation.lat;
    const firstSmoothedLng = availability.smoothedLocation.lng;
    const matchingEventPayload = h.realtime.publishToJob.mock.calls[0][2];
    expect(matchingEventPayload.lat).toBe(firstSmoothedLat);
    expect(matchingEventPayload.lng).toBe(firstSmoothedLng);

    const jobSnapshot = h.models.jobs.rows[0].riderLocation;
    expect(jobSnapshot).toMatchObject({
      lat: firstSmoothedLat,
      lng: firstSmoothedLng,
      rawLat: 12.9717,
      rawLng: 77.5947,
      smoothed: true,
      snapped: true,
    });
    const eventPayload = h.realtime.publishToJob.mock.calls[0][2];
    expect(eventPayload).toMatchObject({
      lat: firstSmoothedLat,
      lng: firstSmoothedLng,
    });

    const second = await h.service.ingest(
      ping({
        seq: 12,
        lat: 12.9719,
        lng: 77.59485,
        accuracyM: 12,
        ts: new Date(NOW.getTime() - 500).toISOString(),
      }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(second).toMatchObject({ accepted: true, seq: 12 });
    const smoothed2 = h.models.availabilities.rows[0].smoothedLocation;
    expect(smoothed2.snapped).toBe(true);
    expect(smoothed2.lat).toBeGreaterThan(firstSmoothedLat);
    expect(smoothed2.lat).toBeLessThan(12.9719); // damped, not jumping to noisy raw
    expect(Math.abs(smoothed2.lng - 77.5946)).toBeLessThan(0.000005);
  });

  it('rejects unknown riders and invalid direct payloads defensively', async () => {
    const h = makeHarness({ availability: [] });
    await expect(
      h.service.ingest(ping(), { companyId: 'comp_a', riderId: 'rider_missing' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.ingest(ping({ lat: 200 }), ACTOR, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.service.ingest(ping({ ts: 'not-a-date' }), ACTOR, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('delivery rider stale presence auto-offline + recovery (Chunk 4.3)', () => {
  it('auto-offlines stale ONLINE/IDLE/BUSY riders, publishes OFFLINE presence, and restores on the next fresh ping', async () => {
    const busyStale = activeAvailability({
      riderId: 'rider_1',
      status: 'BUSY',
      lastHeartbeatAt: new Date(NOW.getTime() - 46_000),
      lastSeq: 5,
      version: 1,
    });
    const idleStale = idleAvailability({
      riderId: 'rider_2',
      status: 'IDLE',
      lastHeartbeatAt: new Date(NOW.getTime() - 60_000),
      activeJobId: undefined,
      version: 3,
    });
    const fresh = idleAvailability({
      riderId: 'rider_3',
      status: 'ONLINE',
      lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
      activeJobId: undefined,
    });
    const boundary = idleAvailability({
      riderId: 'rider_4',
      status: 'ONLINE',
      lastHeartbeatAt: new Date(NOW.getTime() - 45_000),
      activeJobId: undefined,
    });
    const paused = idleAvailability({
      riderId: 'rider_5',
      status: 'PAUSED',
      lastHeartbeatAt: new Date(NOW.getTime() - 120_000),
      activeJobId: undefined,
    });
    const missingHeartbeat = activeAvailability({
      riderId: 'rider_6',
      status: 'BUSY',
      activeJobId: undefined,
      activeAssignmentId: undefined,
      lastHeartbeatAt: undefined,
      version: 0,
    });
    delete (missingHeartbeat as any).lastHeartbeatAt;

    const h = makeHarness({
      availability: [busyStale, idleStale, fresh, boundary, paused, missingHeartbeat],
      jobs: [activeJob()],
    });

    const result = await h.service.sweepStalePresence({ now: NOW, env: ENV });
    expect(result.offline.map((entry) => entry.riderId)).toEqual([
      'rider_1',
      'rider_2',
      'rider_6',
    ]);
    expect(result.checked).toBe(3);

    const byRider = (riderId: string) =>
      h.models.availabilities.rows.find((row) => row.riderId === riderId)!;
    expect(byRider('rider_1')).toMatchObject({
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: true,
      autoOfflineFromStatus: 'BUSY',
      offlineAt: NOW,
      activeJobId: 'job_1',
      activeAssignmentId: 'asg_1',
      version: 2,
    });
    expect(byRider('rider_2')).toMatchObject({
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: true,
      autoOfflineFromStatus: 'IDLE',
      version: 4,
    });
    expect(byRider('rider_6')).toMatchObject({
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: true,
      autoOfflineFromStatus: 'BUSY',
      version: 1,
    });
    expect(byRider('rider_3').status).toBe('ONLINE');
    expect(byRider('rider_4').status).toBe('ONLINE');
    expect(byRider('rider_5').status).toBe('PAUSED');

    expect(h.realtime.publishToRider).toHaveBeenCalledTimes(3);
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'rider:presence',
      expect.objectContaining({
        riderId: 'rider_1',
        status: 'OFFLINE',
        reason: 'heartbeat_timeout',
        jobId: 'job_1',
        lastHeartbeatAt: new Date(NOW.getTime() - 46_000).toISOString(),
        ts: NOW.toISOString(),
      }),
    );
    expect(h.realtime.publishToJob).toHaveBeenCalledTimes(1);
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'rider:presence',
      expect.objectContaining({ riderId: 'rider_1', status: 'OFFLINE', reason: 'heartbeat_timeout' }),
    );

    // A fresh ping from rider_1 after auto-offline restores BUSY + acceptingJobs.
    const nextNow = new Date(NOW.getTime() + 5_000);
    const ack = await h.service.ingest(
      ping({
        seq: 6,
        ts: new Date(nextNow.getTime() - 1_000).toISOString(),
        lat: 12.97165,
        lng: 77.59465,
      }),
      ACTOR,
      { now: nextNow, env: ENV },
    );
    expect(ack).toMatchObject({ accepted: true, nextPingAfterSec: 3, seq: 6 });
    const restored = byRider('rider_1');
    expect(restored).toMatchObject({
      status: 'BUSY',
      acceptingJobs: true,
      stale: false,
      lastSeq: 6,
      lastHeartbeatAt: nextNow,
    });
    expect(restored.autoOfflineFromStatus).toBeUndefined();
    expect(restored.offlineAt).toBeUndefined();
    // Presence restored to BUSY on rider room + job room.
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'rider:presence',
      expect.objectContaining({ riderId: 'rider_1', status: 'BUSY', jobId: 'job_1' }),
    );
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'rider:presence',
      expect.objectContaining({ riderId: 'rider_1', status: 'BUSY' }),
    );
  });
});

describe('rider location controller (Chunk 4.3)', () => {
  it('forwards the authenticated rider principal and validated ping to ingestion', async () => {
    const ack = { accepted: true, stale: false, nextPingAfterSec: 20, seq: 11 };
    const service = { ingest: jest.fn(async () => ack) };
    const controller = new RiderLocationController(service as any);
    const payload = ping({ jobId: undefined });
    await expect(
      controller.ping(
        { companyId: 'comp_a', riderId: 'rider_1', deviceId: 'dev_1', userId: 'user_1' },
        payload as any,
      ),
    ).resolves.toEqual(ack);
    expect(service.ingest).toHaveBeenCalledWith(payload, {
      companyId: 'comp_a',
      riderId: 'rider_1',
      deviceId: 'dev_1',
      userId: 'user_1',
    });
  });
});

describe('rider bearer guard for /rider/location (Chunk 4.3)', () => {
  const SECRET = 'rider-guard-test-secret';
  const jwt = new JwtService();
  const guard = new RiderBearerGuard(jwt, {
    get: (key: string) => (key === 'app.jwtAccessSecret' ? SECRET : undefined),
  } as unknown as ConfigService);

  function context(req: any): any {
    return { switchToHttp: () => ({ getRequest: () => req }) } as any;
  }

  function sign(payload: Record<string, any>, secret = SECRET): string {
    return jwt.sign(payload, { secret, expiresIn: '1h' });
  }

  it('accepts a rider-namespace Bearer token and attaches the delivery rider principal', async () => {
    const req: any = {
      headers: {
        authorization: `Bearer ${sign({
          sub: 'user_rider_1',
          role: 'RIDER',
          riderId: 'rider_1',
          companyId: 'comp_a',
          deviceId: 'dev_1',
        })}`,
      },
    };
    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(req.deliveryRider).toEqual({
      riderId: 'rider_1',
      companyId: 'comp_a',
      userId: 'user_rider_1',
      deviceId: 'dev_1',
    });
  });

  it('rejects missing/invalid tokens, staff tokens, cookie-only auth and unscoped rider tokens', async () => {
    await expect(guard.canActivate(context({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      guard.canActivate(context({ headers: { cookie: `wh_access=${sign({ riderId: 'rider_1', companyId: 'comp_a', role: 'rider' })}` } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard.canActivate(
        context({ headers: { authorization: `Bearer ${sign({ riderId: 'rider_1', companyId: 'comp_a', role: 'rider' }, 'wrong-secret')}` } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard.canActivate(
        context({
          headers: {
            authorization: `Bearer ${sign({ sub: 'staff_1', role: 'TENANT_ADMIN', companyId: 'comp_a' })}`,
          },
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(
        context({ headers: { authorization: `Bearer ${sign({ role: 'rider', companyId: 'comp_a' })}` } }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(
        context({ headers: { authorization: `Bearer ${sign({ role: 'rider', riderId: 'rider_1' })}` } }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('rider location fraud/abuse evidence hook (Chunk 7.4)', () => {
  it('forwards rejected spoof/teleport pings to the fraud service without letting evidence failures break rejection', async () => {
    const recordLocationAbuse = jest.fn(async () => ({ eventId: 'fevt_loc_1' }));
    const h = makeHarness(
      { availability: [idleAvailability({ activeJobId: undefined })] },
      { fraud: { recordLocationAbuse } },
    );
    const ack = await h.service.ingest(
      ping({ jobId: undefined, seq: 13, mockLocationFlagged: true, accuracyM: 12 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(ack).toMatchObject({
      accepted: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.spoofed,
    });
    expect(recordLocationAbuse).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        reasonCode: DELIVERY_LOCATION_REASON_CODES.spoofed,
        deviceId: 'dev_1',
        seq: 13,
        accuracyM: 12,
        now: NOW,
        env: ENV,
      }),
    );

    const failing = makeHarness(
      { availability: [idleAvailability({ activeJobId: undefined })] },
      { fraud: { recordLocationAbuse: jest.fn(async () => { throw new Error('fraud store offline'); }) } },
    );
    const stillRejected = await failing.service.ingest(
      ping({ jobId: undefined, seq: 14, mockLocationFlagged: true }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(stillRejected).toMatchObject({
      accepted: false,
      reasonCode: DELIVERY_LOCATION_REASON_CODES.spoofed,
    });
  });

  it('emits accepted/rejected location ping counters for observability', async () => {
    const deliveryMetrics = { inc: jest.fn(), observe: jest.fn(), setGauge: jest.fn() };
    const h = makeHarness(
      { availability: [idleAvailability({ activeJobId: undefined })] },
      { deliveryMetrics },
    );
    await h.service.ingest(
      ping({ jobId: undefined, seq: 11, accuracyM: 10 }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_location_pings_total', {
      result: 'accepted',
      reason: 'none',
    });
    await h.service.ingest(
      ping({ jobId: undefined, seq: 12, mockLocationFlagged: true }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_location_pings_total', {
      result: 'rejected',
      reason: DELIVERY_LOCATION_REASON_CODES.spoofed,
    });
  });
});
