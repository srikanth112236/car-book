import { RidesPresenceService } from './rides-presence.service';
import { h3CellsForRadius } from '../../delivery/geo/geo.util';
import {
  RIDES_PRESENCE_KEYS,
  availabilityRowToPresenceSnapshot,
  type RidePresenceSnapshot,
} from './rides-presence.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const PICKUP = { lat: 17.4483, lng: 78.3915 };
const H3_CELLS = h3CellsForRadius(PICKUP.lat, PICKUP.lng, 2, 9);
const H3_A = H3_CELLS[0];
const H3_B = H3_CELLS.find((cell) => cell !== H3_A) ?? `${H3_A}b`;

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

class FakeRedisClient {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();
  geo = new Map<string, Map<string, [number, number]>>();
  ttls = new Map<string, number>();
  fail = false;
  calls: string[] = [];

  private guard(name: string): void {
    this.calls.push(name);
    if (this.fail) throw new Error('redis unavailable');
  }

  async get(key: string): Promise<string | null> {
    this.guard('get');
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: any[]): Promise<'OK'> {
    this.guard('set');
    this.strings.set(key, String(value));
    if (args[0] === 'EX') this.ttls.set(key, Number(args[1]));
    return 'OK';
  }

  async del(key: string): Promise<number> {
    this.guard('del');
    this.strings.delete(key);
    this.ttls.delete(key);
    return 1;
  }

  async geoadd(key: string, lng: number, lat: number, member: string): Promise<number> {
    this.guard('geoadd');
    const map = this.geo.get(key) ?? new Map<string, [number, number]>();
    map.set(String(member), [Number(lng), Number(lat)]);
    this.geo.set(key, map);
    return 1;
  }

  async zrem(key: string, member: string): Promise<number> {
    this.guard('zrem');
    return this.geo.get(key)?.delete(String(member)) ? 1 : 0;
  }

  async sadd(key: string, member: string): Promise<number> {
    this.guard('sadd');
    const set = this.sets.get(key) ?? new Set<string>();
    set.add(String(member));
    this.sets.set(key, set);
    return 1;
  }

  async srem(key: string, member: string): Promise<number> {
    this.guard('srem');
    return this.sets.get(key)?.delete(String(member)) ? 1 : 0;
  }

  async smembers(key: string): Promise<string[]> {
    this.guard('smembers');
    return [...(this.sets.get(key) ?? new Set<string>())];
  }

  async expire(key: string, ttl: number): Promise<number> {
    this.guard('expire');
    this.ttls.set(key, ttl);
    return 1;
  }
}

class FakeModel {
  rows: any[];
  reads = 0;
  constructor(rows: any[] = []) {
    this.rows = rows.map(clone);
  }
  private matches(row: any, filter: any = {}): boolean {
    return Object.entries(filter).every(([key, value]) => row?.[key] === value);
  }
  findOne(filter: any = {}) {
    this.reads += 1;
    const found = this.rows.find((row) => this.matches(row, filter));
    return { lean: async () => (found ? clone(found) : null) };
  }
  find(filter: any = {}) {
    this.reads += 1;
    const found = this.rows.filter((row) => this.matches(row, filter));
    return { lean: async () => found.map(clone) };
  }
}

function seedModels() {
  const riders = new FakeModel([
    {
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
      activeVehicleId: 'veh_1',
      rating: 4.9,
      acceptanceRate: 95,
      completedJobs: 25,
    },
  ]);
  const vehicles = new FakeModel([
    {
      vehicleId: 'veh_1',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleClass: 'AUTO',
      seats: 3,
      status: 'active',
    },
  ]);
  const documents = new FakeModel([
    {
      documentId: 'doc_dl',
      riderId: 'rider_1',
      companyId: 'comp_a',
      type: 'driving_licence',
      status: 'approved',
    },
  ]);
  const subscriptions = new FakeModel([]);
  const compliance = new FakeModel([
    {
      companyId: 'comp_a',
      riderId: 'rider_1',
      paymentPolicy: 'standard',
      duesPaise: 500,
      onlineSharePct: 60,
    },
  ]);
  return { riders, vehicles, documents, subscriptions, compliance };
}

function presence(overrides: Record<string, any> = {}): RidePresenceSnapshot {
  return availabilityRowToPresenceSnapshot(
    'comp_a',
    overrides.riderId ?? 'rider_1',
    {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 17.4483,
      lng: 78.3915,
      accuracyM: 12,
      h3r9: H3_A,
      lastHeartbeatAt: NOW,
      lastLocationAt: NOW,
      lastSeq: 4,
      stale: false,
      mockLocationFlagged: false,
      ...overrides,
    },
    { riderExists: true, persistedAt: NOW },
  );
}

function service(client: FakeRedisClient | null, models = seedModels()) {
  const redis = client ? ({ getClient: () => client } as any) : undefined;
  return new RidesPresenceService(
    redis,
    models.riders as any,
    models.vehicles as any,
    models.documents as any,
    models.subscriptions as any,
    models.compliance as any,
  );
}

describe('RidesPresenceService (Phase 8.1)', () => {
  it('writes presence JSON with TTL plus GEO/H3 buckets and cleans up offline/moved members', async () => {
    const client = new FakeRedisClient();
    const svc = service(client);
    expect(svc.isReady()).toBe(true);

    const first = presence({ h3r9: H3_A });
    await expect(svc.savePresence(first, { previous: null, env: {} })).resolves.toBe(true);
    expect(client.strings.get(RIDES_PRESENCE_KEYS.rider('comp_a', 'rider_1'))).toContain('"seq":4');
    expect(client.ttls.get(RIDES_PRESENCE_KEYS.rider('comp_a', 'rider_1'))).toBe(45);
    expect(client.geo.get(RIDES_PRESENCE_KEYS.geo('comp_a'))?.get('rider_1')).toEqual([
      78.3915, 17.4483,
    ]);
    expect(await client.smembers(RIDES_PRESENCE_KEYS.h3('comp_a', H3_A))).toEqual(['rider_1']);
    expect(client.ttls.get(RIDES_PRESENCE_KEYS.h3('comp_a', H3_A))).toBe(45);

    const moved = presence({ h3r9: H3_B, lat: 17.45, lng: 78.4 });
    await svc.savePresence(moved, { previous: first, env: {} });
    expect(await client.smembers(RIDES_PRESENCE_KEYS.h3('comp_a', H3_A))).toEqual([]);
    expect(await client.smembers(RIDES_PRESENCE_KEYS.h3('comp_a', H3_B))).toEqual(['rider_1']);
    expect(client.geo.get(RIDES_PRESENCE_KEYS.geo('comp_a'))?.get('rider_1')).toEqual([78.4, 17.45]);

    // syncAvailability null clears optional fields and OFFLINE removes the rider.
    await svc.syncAvailability('comp_a', 'rider_1', { activeJobId: 'ride_1' }, { env: {} });
    expect((await svc.getPresence('comp_a', 'rider_1'))?.activeJobId).toBe('ride_1');
    await svc.syncAvailability('comp_a', 'rider_1', { activeJobId: null }, { env: {} });
    expect((await svc.getPresence('comp_a', 'rider_1'))?.activeJobId).toBeUndefined();
    await expect(
      svc.syncAvailability('comp_a', 'rider_1', { status: 'OFFLINE' }, { env: {} }),
    ).resolves.toBe(true);
    expect(client.strings.has(RIDES_PRESENCE_KEYS.rider('comp_a', 'rider_1'))).toBe(false);
    expect(client.geo.get(RIDES_PRESENCE_KEYS.geo('comp_a'))?.has('rider_1')).toBe(false);
    expect(await client.smembers(RIDES_PRESENCE_KEYS.h3('comp_a', H3_B))).toEqual([]);
  });

  it('builds, caches and invalidates the static eligibility projection', async () => {
    const client = new FakeRedisClient();
    const models = seedModels();
    const svc = service(client, models);
    const projection = await svc.refreshEligibilityProjection('comp_a', 'rider_1', {
      env: {},
      now: NOW,
    });
    expect(projection).toMatchObject({
      version: 1,
      companyId: 'comp_a',
      riderId: 'rider_1',
      activeVehicleId: 'veh_1',
      candidate: {
        vehicle: { vehicleId: 'veh_1', vehicleClass: 'AUTO', seats: 3, active: true },
        earningsModel: 'commission',
        commissionModeActive: true,
        compliance: { paymentPolicy: 'standard', duesPaise: 500 },
      },
    });
    expect(client.ttls.get(RIDES_PRESENCE_KEYS.eligibility('comp_a', 'rider_1'))).toBe(120);
    const readsAfterBuild = {
      riders: models.riders.reads,
      vehicles: models.vehicles.reads,
      documents: models.documents.reads,
      compliance: models.compliance.reads,
    };

    // Cache hit path must not touch DB models.
    const cached = await svc.ensureEligibilityProjection('comp_a', 'rider_1', { env: {} });
    expect(cached).toMatchObject({ riderId: 'rider_1', activeVehicleId: 'veh_1' });
    expect(models.riders.reads).toBe(readsAfterBuild.riders);
    expect(models.vehicles.reads).toBe(readsAfterBuild.vehicles);
    expect(models.documents.reads).toBe(readsAfterBuild.documents);
    expect(models.compliance.reads).toBe(readsAfterBuild.compliance);

    // Clearing the cache re-reads once through the DB projection path.
    await svc.removePresence('comp_a', 'rider_1');
    const rebuilt = await svc.ensureEligibilityProjection('comp_a', 'rider_1', { env: {} });
    expect(rebuilt?.riderId).toBe('rider_1');
    expect(models.riders.reads).toBe(readsAfterBuild.riders + 1);
    expect(models.vehicles.reads).toBe(readsAfterBuild.vehicles + 1);

    // Unknown rider returns null and removes any stale projection key.
    await client.set(
      RIDES_PRESENCE_KEYS.eligibility('comp_a', 'missing'),
      JSON.stringify({ version: 1 }),
    );
    await expect(
      svc.refreshEligibilityProjection('comp_a', 'missing', { env: {} }),
    ).resolves.toBeNull();
    expect(client.strings.has(RIDES_PRESENCE_KEYS.eligibility('comp_a', 'missing'))).toBe(false);
  });

  it('finds fresh ONLINE/IDLE H3 candidates with distance and cached projections, excluding stale/offline/corrupt rows', async () => {
    const client = new FakeRedisClient();
    const models = seedModels();
    // Seed the fresh rider rows so a cached projection can be built for it.
    models.riders.rows.push({
      ...models.riders.rows[0],
      riderId: 'rider_fresh',
      activeVehicleId: 'veh_rider_fresh',
    });
    models.vehicles.rows.push({
      ...models.vehicles.rows[0],
      riderId: 'rider_fresh',
      vehicleId: 'veh_rider_fresh',
    });
    models.documents.rows.push({
      ...models.documents.rows[0],
      riderId: 'rider_fresh',
      documentId: 'doc_dl_fresh',
    });
    models.compliance.rows.push({
      ...models.compliance.rows[0],
      riderId: 'rider_fresh',
    });
    const svc = service(client, models);
    await svc.savePresence(presence({ riderId: 'rider_fresh', h3r9: H3_A }), {
      previous: null,
      env: {},
    });
    await svc.savePresence(
      presence({
        riderId: 'rider_idle',
        h3r9: H3_A,
        status: 'IDLE',
        lat: 17.449,
        lng: 78.392,
      }),
      { previous: null, env: {} },
    );
    await svc.savePresence(
      presence({
        riderId: 'rider_offline',
        h3r9: H3_A,
        status: 'OFFLINE',
        acceptingJobs: false,
      }),
      { previous: null, env: {} },
    );
    await svc.savePresence(
      presence({
        riderId: 'rider_stale',
        h3r9: H3_A,
        lastHeartbeatAt: new Date(NOW.getTime() - 60_000),
      }),
      { previous: null, env: {} },
    );
    await svc.savePresence(presence({ riderId: 'rider_nocondition', h3r9: H3_A, acceptingJobs: false }), {
      previous: null,
      env: {},
    });
    await svc.savePresence(presence({ riderId: 'rider_badcoords', h3r9: H3_A, lat: undefined, lng: undefined }), {
      previous: null,
      env: {},
    });
    // Corrupt/missing JSON in an H3 bucket member must be skipped.
    await client.sadd(RIDES_PRESENCE_KEYS.h3('comp_a', H3_A), 'rider_corrupt');
    await client.set(RIDES_PRESENCE_KEYS.rider('comp_a', 'rider_corrupt'), '{bad-json');

    const projection = await svc.refreshEligibilityProjection('comp_a', 'rider_fresh', {
      env: {},
      now: NOW,
    });
    expect(projection).not.toBeNull();

    const found = await svc.getCandidates(
      'comp_a',
      { lat: 17.4483, lng: 78.3915 },
      2,
      NOW,
      { heartbeatMaxAgeSec: 45, env: {} },
    );
    expect(found?.map((entry) => entry.presence.riderId)).toEqual([
      'rider_fresh',
      'rider_idle',
    ]);
    expect(found?.[0].projection?.riderId).toBe('rider_fresh');
    expect(found?.[0].distanceKm).toBe(0);
    expect(found?.[1].distanceKm).toBeGreaterThan(0);
    expect(found?.[1].projection).toBeNull();

    // A radius that includes no seeded H3 cells returns an empty list, not error.
    const empty = await svc.getCandidates(
      'comp_a',
      { lat: 12.97, lng: 77.59 },
      2,
      NOW,
      { heartbeatMaxAgeSec: 45, env: {} },
    );
    expect(empty).toEqual([]);
  });

  it('degrades to null/false without Redis and contains Redis errors', async () => {
    const offline = service(null);
    expect(offline.isReady()).toBe(false);
    await expect(offline.getPresence('comp_a', 'rider_1')).resolves.toBeNull();
    await expect(offline.savePresence(presence())).resolves.toBe(false);
    await expect(
      offline.getCandidates('comp_a', { lat: 17.44, lng: 78.39 }, 2, NOW, {
        heartbeatMaxAgeSec: 45,
      }),
    ).resolves.toBeNull();

    const client = new FakeRedisClient();
    client.fail = true;
    const failing = service(client);
    await expect(failing.savePresence(presence())).resolves.toBe(false);
    await expect(failing.getCandidates('comp_a', { lat: 17.44, lng: 78.39 }, 2, NOW, {
      heartbeatMaxAgeSec: 45,
    })).resolves.toBeNull();
    await expect(failing.removePresence('comp_a', 'rider_1')).resolves.toBe(false);
  });
});
