import 'reflect-metadata';
import { RiderLocationService } from './rider-location.service';
import { buildRiderAvailabilityGeo } from './schemas/rider-availability.schema';
import { createInMemoryModel } from '../../rides/rides/ride-test.models';
import { RidesPresenceService } from '../../rides/presence/rides-presence.service';
import {
  availabilityRowToPresenceSnapshot,
  RIDES_PRESENCE_KEYS,
  type RidePresenceSnapshot,
} from '../../rides/presence/rides-presence.rules';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = {
  NODE_ENV: 'test',
  RIDES_LOCATION_PERSIST_INTERVAL_MS: '10000',
  RIDES_PRESENCE_TTL_SEC: '45',
} as NodeJS.ProcessEnv;
const ACTOR = { companyId: 'comp_a', riderId: 'rider_1' };

class FakeRedisClient {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();
  geo = new Map<string, Map<string, [number, number]>>();
  ttls = new Map<string, number>();

  async get(key: string) {
    return this.strings.get(key) ?? null;
  }
  async set(key: string, value: string, ...args: any[]) {
    this.strings.set(key, String(value));
    if (args[0] === 'EX') this.ttls.set(key, Number(args[1]));
    return 'OK';
  }
  async del(key: string) {
    this.strings.delete(key);
    this.ttls.delete(key);
    return 1;
  }
  async geoadd(key: string, lng: number, lat: number, member: string) {
    const map = this.geo.get(key) ?? new Map<string, [number, number]>();
    map.set(String(member), [Number(lng), Number(lat)]);
    this.geo.set(key, map);
    return 1;
  }
  async zrem(key: string, member: string) {
    return this.geo.get(key)?.delete(String(member)) ? 1 : 0;
  }
  async sadd(key: string, member: string) {
    const set = this.sets.get(key) ?? new Set<string>();
    set.add(String(member));
    this.sets.set(key, set);
    return 1;
  }
  async srem(key: string, member: string) {
    return this.sets.get(key)?.delete(String(member)) ? 1 : 0;
  }
  async smembers(key: string) {
    return [...(this.sets.get(key) ?? new Set<string>())];
  }
  async expire(key: string, ttl: number) {
    this.ttls.set(key, ttl);
    return 1;
  }
}

function idleRow(overrides: Record<string, any> = {}) {
  const geo = buildRiderAvailabilityGeo(12.9716, 77.5946);
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'ONLINE',
    acceptingJobs: true,
    since: new Date(NOW.getTime() - 600_000),
    lat: 12.9716,
    lng: 77.5946,
    geo: geo.geo,
    h3r8: geo.h3r8,
    h3r9: geo.h3r9,
    accuracyM: 10,
    heading: 90,
    speedKph: 20,
    batteryPct: 80,
    platform: 'pwa',
    stale: false,
    mockLocationFlagged: false,
    lastSeq: 10,
    lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
    lastLocationAt: new Date(NOW.getTime() - 10_000),
    updatedAt: new Date(NOW.getTime() - 5_000),
    version: 2,
    ...overrides,
  };
}

function ping(overrides: Record<string, any> = {}) {
  return {
    lat: 12.9717,
    lng: 77.5947,
    heading: 95,
    speedKph: 22,
    accuracyM: 10,
    batteryPct: 78,
    seq: 11,
    ts: new Date(NOW.getTime() - 1_000).toISOString(),
    ...overrides,
  };
}

function makeHarness(options: { availability?: Record<string, any>; cached?: boolean } = {}) {
  const row = options.availability ?? idleRow();
  const models = {
    riders: createInMemoryModel({ name: 'riders' }),
    availabilities: createInMemoryModel({ name: 'rideravailability' }),
    assignments: createInMemoryModel({ name: 'deliveryassignments' }),
    jobs: createInMemoryModel({ name: 'deliveryjobs' }),
    locations: createInMemoryModel({ name: 'riderlocations' }),
  };
  models.riders.rows.push({
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    status: 'active',
  });
  models.availabilities.rows.push({ ...row });
  const realtime = {
    publishToJob: jest.fn(async () => ({})),
    publishToRider: jest.fn(async () => ({})),
    publishToZone: jest.fn(async () => ({})),
  };
  const client = new FakeRedisClient();
  const presence = new RidesPresenceService({ getClient: () => client } as any);
  const service = new RiderLocationService(
    models.riders.model as any,
    models.availabilities.model as any,
    models.assignments.model as any,
    models.jobs.model as any,
    models.locations.model as any,
    realtime as any,
    undefined,
    undefined,
    undefined,
    presence,
  );
  const snapshot = availabilityRowToPresenceSnapshot('comp_a', 'rider_1', row, {
    riderExists: true,
    persistedAt: row.updatedAt,
  });
  return { service, presence, client, models, realtime, snapshot };
}

describe('RiderLocationService Redis presence hot path (Phase 8.1)', () => {
  it('accepts a ping into Redis GEO/H3/JSON without any per-ping DB writes', async () => {
    const h = makeHarness();
    await h.presence.savePresence(h.snapshot, { previous: null, env: ENV });
    const beforeRow = { ...h.models.availabilities.rows[0] };

    const ack = await h.service.ingest(ping(), ACTOR, { now: NOW, env: ENV });
    expect(ack).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 11 });

    // No DB row/location writes on the non-sampled hot ping.
    expect(h.models.availabilities.rows[0]).toEqual(beforeRow);
    expect(h.models.locations.rows).toHaveLength(0);
    expect(h.realtime.publishToRider).not.toHaveBeenCalled();

    const cached = await h.presence.getPresence('comp_a', 'rider_1');
    expect(cached).toMatchObject({ seq: 11, lat: 12.9717, lng: 77.5947, persistedAt: h.snapshot.persistedAt });
    expect(h.client.geo.get(RIDES_PRESENCE_KEYS.geo('comp_a'))?.get('rider_1')).toEqual([
      77.5947, 12.9717,
    ]);
    const h3 = cached?.h3r9 ? await h.client.smembers(RIDES_PRESENCE_KEYS.h3('comp_a', cached.h3r9)) : [];
    expect(h3).toEqual(['rider_1']);
  });

  it('samples DB persistence once per interval and reuses the same hot Redis path', async () => {
    const h = makeHarness();
    await h.presence.savePresence(h.snapshot, { previous: null, env: ENV });

    // First ping updates Redis only.
    await h.service.ingest(ping({ seq: 11 }), ACTOR, { now: NOW, env: ENV });
    expect(h.models.locations.rows).toHaveLength(0);
    expect(h.models.availabilities.rows[0].lastSeq).toBe(10);

    // After the persist interval elapses, one sampled ping persists both history
    // and the availability mirror, then updates Redis persistedAt.
    const later = new Date(NOW.getTime() + 6_000);
    const ack = await h.service.ingest(
      ping({ seq: 12, lat: 12.9718, lng: 77.5948, ts: new Date(later.getTime() - 1_000).toISOString() }),
      ACTOR,
      { now: later, env: ENV },
    );
    expect(ack).toEqual({ accepted: true, stale: false, nextPingAfterSec: 20, seq: 12 });
    expect(h.models.locations.rows).toHaveLength(1);
    expect(h.models.locations.rows[0]).toMatchObject({ seq: 12, accepted: true, lat: 12.9718 });
    expect(h.models.availabilities.rows[0]).toMatchObject({
      lastSeq: 12,
      lat: 12.9718,
      lng: 77.5948,
      version: 3,
    });
    expect(h.models.availabilities.rows[0].lastHeartbeatAt).toEqual(later);
    const cached = await h.presence.getPresence('comp_a', 'rider_1');
    expect(cached?.seq).toBe(12);
    expect(cached?.persistedAt).toBe(later.toISOString());
  });

  it('samples rejected/spoof-flagged pings and keeps the sticky mock-location flag in Redis', async () => {
    const h = makeHarness();
    await h.presence.savePresence(h.snapshot, { previous: null, env: ENV });

    const first = await h.service.ingest(
      ping({ seq: 11, mockLocationFlagged: true }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(first).toMatchObject({ accepted: false, reasonCode: 'LOCATION_SPOOFED' });
    // State transition forces the sampled persistence once.
    expect(h.models.availabilities.rows[0].mockLocationFlagged).toBe(true);
    expect(h.models.availabilities.rows[0].lastSeq).toBe(10);
    expect(h.models.locations.rows).toHaveLength(1);
    expect(h.models.locations.rows[0]).toMatchObject({
      seq: 11,
      accepted: false,
      reasonCode: 'LOCATION_SPOOFED',
    });
    const flagged = await h.presence.getPresence('comp_a', 'rider_1');
    expect(flagged?.mockLocationFlagged).toBe(true);
    expect(flagged?.persistedAt).toBe(NOW.toISOString());

    // A repeated flagged ping within the sample interval is rejected from Redis
    // without another DB write, and the sticky flag remains in cache.
    const later = new Date(NOW.getTime() + 1_000);
    const second = await h.service.ingest(
      ping({ seq: 12, ts: new Date(later.getTime() - 500).toISOString(), mockLocationFlagged: false }),
      ACTOR,
      { now: later, env: ENV },
    );
    expect(second).toMatchObject({ accepted: false, reasonCode: 'LOCATION_SPOOFED' });
    expect(h.models.availabilities.rows[0].lastSeq).toBe(10);
    expect(h.models.locations.rows).toHaveLength(1);
    expect((await h.presence.getPresence('comp_a', 'rider_1'))?.mockLocationFlagged).toBe(true);
  });

  it('refreshes lifecycle fields from the DB on sampled ticks so stale cache cannot overwrite a release', async () => {
    const h = makeHarness({
      availability: idleRow({ status: 'ONLINE', activeJobId: undefined, updatedAt: new Date(NOW.getTime() - 15_000) }),
      cached: true,
    });
    // Cached presence is stale BUSY with an old active job, but DB was released.
    const stale = {
      ...h.snapshot,
      status: 'BUSY',
      activeJobId: 'ride_old',
      activeAssignmentId: 'asg_old',
      persistedAt: new Date(NOW.getTime() - 15_000).toISOString(),
      lastHeartbeatAt: h.snapshot.lastHeartbeatAt,
    };
    await h.presence.savePresence(stale, { previous: null, env: ENV });

    const ack = await h.service.ingest(ping({ seq: 11 }), ACTOR, { now: NOW, env: ENV });
    expect(ack.accepted).toBe(true);
    const cached = await h.presence.getPresence('comp_a', 'rider_1');
    expect(cached?.status).toBe('ONLINE');
    expect(cached?.activeJobId).toBeUndefined();
    expect(cached?.activeAssignmentId).toBeUndefined();
    expect(h.models.availabilities.rows[0]).toMatchObject({
      status: 'ONLINE',
      lastSeq: 11,
    });
    expect(h.models.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.models.locations.rows).toHaveLength(1);
  });

  it('hydrates Redis from the DB row on a cold cache without writing per ping', async () => {
    const h = makeHarness();
    // Cache empty; stale rejected ping triggers DB load and hydrates cache,
    // but stays within the sampling interval so no DB write occurs.
    const stale = await h.service.ingest(
      ping({ seq: 11, ts: new Date(NOW.getTime() - 60_000).toISOString() }),
      ACTOR,
      { now: NOW, env: ENV },
    );
    expect(stale).toMatchObject({ accepted: false, stale: true, reasonCode: 'LOCATION_STALE' });
    expect(h.models.locations.rows).toHaveLength(0);
    const hydrated = await h.presence.getPresence('comp_a', 'rider_1');
    expect(hydrated?.riderId).toBe('rider_1');
    expect(hydrated?.lastHeartbeatAt).toBe(new Date(NOW.getTime() - 10_000).toISOString());
  });
});
