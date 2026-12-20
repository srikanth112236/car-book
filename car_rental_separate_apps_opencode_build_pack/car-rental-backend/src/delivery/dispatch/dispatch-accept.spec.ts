import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OutboxService } from '../../common/outbox/outbox.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import {
  DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS,
  DispatchAcceptService,
  MAX_ASSIGNMENT_LEASE_TTL_SECONDS,
  MIN_ASSIGNMENT_LEASE_TTL_SECONDS,
  resolveAssignmentLeaseTtlSeconds,
} from './dispatch-accept.service';
import {
  DEFAULT_ACCEPT_LOCK_TTL_MS,
  DEFAULT_ACCEPT_LOCK_WAIT_MS,
  RiderLockService,
  resolveAcceptLockPollMs,
  resolveAcceptLockTtlMs,
  resolveAcceptLockWaitMs,
  riderLockKey,
} from './rider-lock.service';

const T0 = new Date('2026-12-19T10:00:00.000Z');

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

// ---------------------------------------------------------------------------
// In-memory Mongo-like model with conditional updates + unique partial indexes
// ---------------------------------------------------------------------------

interface UniqueIndex {
  name: string;
  fields: string[];
  partial?: (doc: any) => boolean;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function deletePath(doc: any, path: string): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target || typeof target !== 'object') return;
    target = target[parts[i]];
  }
  if (target && typeof target === 'object') delete target[parts[parts.length - 1]];
}

function toComparable(value: any): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const time = new Date(value).getTime();
    if (Number.isFinite(time)) return time;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    const b = expected instanceof Date ? expected : new Date(expected);
    return Number.isFinite(a.getTime()) && Number.isFinite(b.getTime()) && a.getTime() === b.getTime();
  }
  if (typeof expected === 'boolean' || typeof actual === 'boolean') {
    return Boolean(actual) === Boolean(expected);
  }
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
      } else if (op === '$lte') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a <= b)) return false;
      } else if (op === '$gte') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a >= b)) return false;
      } else if (op === '$gt') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a > b)) return false;
      } else if (op === '$lt') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a < b)) return false;
      } else if (op === '$ne') {
        if (valuesEqual(actual, value)) return false;
      } else if (op === '$exists') {
        const exists = actual !== undefined;
        if (Boolean(value) !== exists) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  return valuesEqual(actual, expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = getPath(doc, key);
    if (!matchesCondition(actual, expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, value);
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const current = getPath(doc, key);
    const arr = Array.isArray(current) ? current : [];
    if (value && typeof value === 'object' && Array.isArray((value as any).$each)) {
      arr.push(...(value as any).$each);
    } else {
      arr.push(value);
    }
    setPath(doc, key, arr);
  }
  for (const [key, value] of Object.entries(update.$pull ?? {})) {
    const current = getPath(doc, key);
    if (Array.isArray(current)) {
      setPath(
        doc,
        key,
        current.filter((item) => !valuesEqual(item, value)),
      );
    }
  }
}

function cloneDoc(doc: any): any {
  if (!doc || typeof doc !== 'object') return doc;
  return { ...doc };
}

class FakeMongoModel {
  docs: any[];
  uniqueIndexes: UniqueIndex[];
  db: any = undefined;
  private seq = 0;

  constructor(docs: any[] = [], options: { uniqueIndexes?: UniqueIndex[] } = {}) {
    this.docs = docs.map((doc) => cloneDoc(doc));
    this.uniqueIndexes = options.uniqueIndexes ?? [];
  }

  private makeQuery(result: any): any {
    const query: any = {
      session() {
        return query;
      },
      sort() {
        return query;
      },
      limit() {
        return query;
      },
      select() {
        return query;
      },
      lean: async () => result,
    };
    query.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject);
    return query;
  }

  findOne(filter: Record<string, any>) {
    const found = this.docs.find((doc) => matchesFilter(doc, filter)) ?? null;
    return this.makeQuery(found ? cloneDoc(found) : null);
  }

  find(filter: Record<string, any>) {
    const rows = this.docs
      .filter((doc) => matchesFilter(doc, filter))
      .map((doc) => cloneDoc(doc));
    return this.makeQuery(rows);
  }

  async create(input: any, _options?: any): Promise<any> {
    if (Array.isArray(input)) return input.map((entry) => this.createOne(entry));
    return this.createOne(input);
  }

  private createOne(input: any): any {
    const doc = cloneDoc(input);
    for (const index of this.uniqueIndexes) {
      if (index.partial && !index.partial(doc)) continue;
      const conflict = this.docs.find((existing) => {
        if (index.partial && !index.partial(existing)) return false;
        return index.fields.every((field) => valuesEqual(existing[field], doc[field]));
      });
      if (conflict) {
        const err: any = new Error(
          `E11000 duplicate key error collection: collection index: ${index.name} dup key: { ${index.fields
            .map((field) => `${field}: "${doc[field]}"`)
            .join(', ')} }`,
        );
        err.code = 11000;
        err.keyPattern = Object.fromEntries(index.fields.map((field) => [field, 1]));
        err.keyValue = Object.fromEntries(index.fields.map((field) => [field, doc[field]]));
        throw err;
      }
    }
    this.seq += 1;
    const stored = { _id: `fake_${this.seq}`, ...doc };
    this.docs.push(stored);
    return cloneDoc(stored);
  }

  async findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    _options?: any,
  ): Promise<any | null> {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return cloneDoc(doc);
  }

  async updateOne(
    filter: Record<string, any>,
    update: Record<string, any>,
    _options?: any,
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(
    filter: Record<string, any>,
    update: Record<string, any>,
    _options?: any,
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    let count = 0;
    for (const doc of this.docs) {
      if (!matchesFilter(doc, filter)) continue;
      applyUpdate(doc, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }

  async deleteOne(
    filter: Record<string, any>,
    _options?: any,
  ): Promise<{ deletedCount: number }> {
    const index = this.docs.findIndex((row) => matchesFilter(row, filter));
    if (index < 0) return { deletedCount: 0 };
    this.docs.splice(index, 1);
    return { deletedCount: 1 };
  }
}

// ---------------------------------------------------------------------------
// Fixtures and harness
// ---------------------------------------------------------------------------

const ASSIGNMENT_UNIQUE_INDEXES: UniqueIndex[] = [
  {
    name: 'ux_deliveryassignments_active_job',
    fields: ['jobId'],
    partial: (doc) => doc.isActive === true,
  },
  {
    name: 'ux_deliveryassignments_active_rider',
    fields: ['riderId'],
    partial: (doc) => doc.isActive === true,
  },
];

function makeJob(overrides: Record<string, any> = {}): any {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-ABC12',
    companyId: 'comp_a',
    status: 'searching_rider',
    pickup: {
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      line1: '12 100ft road',
      contactName: 'Asha',
      contactPhone: '9876543210',
      geo: { lat: 12.9716, lng: 77.5946 },
    },
    drop: {
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560034',
      line1: '99 80ft road',
      contactName: 'Ravi',
      contactPhone: '9123456780',
      geo: { lat: 12.9352, lng: 77.6245 },
    },
    parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
    vehicleClass: '2W',
    schedule: { pickupSlotAt: '2026-12-19T10:30:00.000Z' },
    pricingSnapshot: { distanceKm: 6.5, total: 245.44, payoutPreview: 183.04 },
    payment: { mode: 'prepaid', status: 'pending' },
    assignment: {},
    timeline: [],
    version: 0,
    eventSequence: 1,
    dispatch: { startedAt: T0, wave: 1, offersIssued: 1 },
    ...overrides,
  };
}

function makeOffer(overrides: Record<string, any> = {}): any {
  return {
    offerId: 'off_1',
    companyId: 'comp_a',
    jobId: 'job_1',
    riderId: 'rider_1',
    score: 90,
    scoreBreakdown: {},
    wave: 1,
    expiresAt: offsetSec(T0, 15),
    sentAt: T0,
    status: 'sent',
    offerSnapshot: { pickupArea: { locality: 'Indiranagar' }, dropArea: { locality: 'Koramangala' } },
    version: 0,
    ...overrides,
  };
}

function makeAvailability(riderId = 'rider_1', overrides: Record<string, any> = {}): any {
  return {
    riderId,
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    version: 0,
    ...overrides,
  };
}

function makeAcceptHarness(
  options: {
    jobs?: any[];
    offers?: any[];
    assignments?: any[];
    availabilities?: any[];
    events?: any[];
    lockService?: RiderLockService;
    outbox?: any;
    audit?: any;
    fraud?: any;
    deliveryMetrics?: any;
  } = {},
) {
  const jobs = new FakeMongoModel(options.jobs ?? [makeJob()]);
  const offers = new FakeMongoModel(options.offers ?? [makeOffer()]);
  const assignments = new FakeMongoModel(options.assignments ?? [], {
    uniqueIndexes: ASSIGNMENT_UNIQUE_INDEXES,
  });
  const availabilities = new FakeMongoModel(
    options.availabilities ?? [makeAvailability('rider_1')],
  );
  const events = new FakeMongoModel(options.events ?? []);
  const stops = new FakeMongoModel([]);
  const parcels = new FakeMongoModel([]);
  const outbox = options.outbox ?? { enqueue: jest.fn(async () => undefined) };
  const audit = options.audit ?? { write: jest.fn(async () => undefined) };
  const stateService = new DeliveryJobStateMachineService(
    jobs as any,
    stops as any,
    parcels as any,
    events as any,
    outbox as any,
    audit as any,
  );
  const lockService = options.lockService ?? new RiderLockService(undefined);
  const acceptService = new DispatchAcceptService(
    offers as any,
    assignments as any,
    jobs as any,
    availabilities as any,
    stateService as any,
    lockService as any,
    audit as any,
    outbox as any,
    options.fraud,
    options.deliveryMetrics,
  );
  return {
    jobs,
    offers,
    assignments,
    availabilities,
    events,
    outbox,
    audit,
    stateService,
    lockService,
    accept: acceptService,
  };
}

function auditActions(audit: any): string[] {
  return audit.write.mock.calls.map((call: any[]) => call[0].action);
}

// ---------------------------------------------------------------------------
// Redis SET NX PX lock service tests
// ---------------------------------------------------------------------------

describe('RiderLockService Redis SET NX PX + memory fallback (Chunk 3.5)', () => {
  it('uses SET lock:rider:{riderId} <jobId>:<token> PX <ttl> NX and token-checked release', async () => {
    const store = new Map<string, string>();
    const backend = {
      set: jest.fn(async (key: string, value: string, ...args: any[]) => {
        const hasNx = args.includes('NX');
        const pxIndex = args.indexOf('PX');
        if (hasNx && store.has(key)) return null;
        if (pxIndex >= 0) {
          const ttl = Number(args[pxIndex + 1]);
          expect(ttl).toBeGreaterThan(0);
        }
        store.set(key, value);
        return 'OK';
      }),
      eval: jest.fn(async (_script: string, _numKeys: number, key: string, value: string) => {
        if (store.get(key) !== value) return 0;
        store.delete(key);
        return 1;
      }),
    };
    const locks = new RiderLockService({ getClient: () => backend } as any);
    const first = await locks.acquire('rider_1', { jobId: 'job_1', ttlMs: 5000, waitMs: 0, env: {} });
    expect(first).toMatchObject({
      mode: 'redis',
      key: riderLockKey('rider_1'),
      riderId: 'rider_1',
      jobId: 'job_1',
    });
    expect(backend.set).toHaveBeenCalledWith(
      'lock:rider:rider_1',
      expect.stringMatching(/^job_1:/),
      'PX',
      5000,
      'NX',
    );
    expect(store.get('lock:rider:rider_1')).toMatch(/^job_1:/);

    const busy = await locks.acquire('rider_1', { jobId: 'job_2', ttlMs: 5000, waitMs: 0, env: {} });
    expect(busy).toBeNull();

    await locks.release(first);
    expect(backend.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call'),
      1,
      'lock:rider:rider_1',
      first!.value,
    );
    expect(store.has('lock:rider:rider_1')).toBe(false);
    const next = await locks.acquire('rider_1', { jobId: 'job_2', ttlMs: 5000, waitMs: 0, env: {} });
    expect(next?.mode).toBe('redis');
    await locks.release(next);
  });

  it('waits for a busy lock, releases only its own token and falls back to memory without Redis', async () => {
    const locks = new RiderLockService(undefined);
    const first = await locks.acquire('rider_2', { jobId: 'job_1', ttlMs: 5000, waitMs: 0, env: {} });
    expect(first?.mode).toBe('memory');
    const busy = await locks.acquire('rider_2', { jobId: 'job_2', ttlMs: 5000, waitMs: 25, pollMs: 5, env: {} });
    expect(busy).toBeNull();

    // Releasing with a foreign token must not free the lock.
    await locks.release({ ...first!, token: 'other-token' });
    const stillBusy = await locks.acquire('rider_2', { jobId: 'job_2', ttlMs: 5000, waitMs: 0, env: {} });
    expect(stillBusy).toBeNull();

    const waiting = locks.acquire('rider_2', { jobId: 'job_2', ttlMs: 5000, waitMs: 300, pollMs: 5, env: {} });
    setTimeout(() => {
      void locks.release(first);
    }, 10);
    const acquired = await waiting;
    expect(acquired).toMatchObject({ mode: 'memory', riderId: 'rider_2', jobId: 'job_2' });
    await locks.release(acquired);
    await expect(locks.acquire('', { jobId: 'job_1' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(locks.acquire('rider_1', { jobId: '' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('resolves lock env overrides and clamps, plus lease TTL defaults/clamps', () => {
    expect(resolveAcceptLockTtlMs({})).toBe(DEFAULT_ACCEPT_LOCK_TTL_MS);
    expect(resolveAcceptLockTtlMs({ DELIVERY_ACCEPT_LOCK_TTL_MS: '1' })).toBe(500);
    expect(resolveAcceptLockTtlMs({ DELIVERY_ACCEPT_LOCK_TTL_MS: '999999' })).toBe(60000);
    expect(resolveAcceptLockTtlMs({}, 1234)).toBe(1234);
    expect(resolveAcceptLockWaitMs({})).toBe(DEFAULT_ACCEPT_LOCK_WAIT_MS);
    expect(resolveAcceptLockWaitMs({ DELIVERY_ACCEPT_LOCK_WAIT_MS: '-5' })).toBe(0);
    expect(resolveAcceptLockWaitMs({ DELIVERY_ACCEPT_LOCK_WAIT_MS: '99999' })).toBe(10000);
    expect(resolveAcceptLockWaitMs({}, 250)).toBe(250);
    expect(resolveAcceptLockPollMs(undefined)).toBe(20);
    expect(resolveAcceptLockPollMs(1)).toBe(5);
    expect(resolveAcceptLockPollMs(999)).toBe(250);

    expect(resolveAssignmentLeaseTtlSeconds({})).toBe(DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS);
    expect(resolveAssignmentLeaseTtlSeconds({ DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS: '1' })).toBe(
      MIN_ASSIGNMENT_LEASE_TTL_SECONDS,
    );
    expect(resolveAssignmentLeaseTtlSeconds({ DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS: '999999' })).toBe(
      MAX_ASSIGNMENT_LEASE_TTL_SECONDS,
    );
    expect(resolveAssignmentLeaseTtlSeconds({}, 600)).toBe(600);
  });
});

// ---------------------------------------------------------------------------
// Atomic accept, idempotency, expiry, sibling cancel and rollback
// ---------------------------------------------------------------------------

describe('DispatchAcceptService atomic accept + idempotency + expiry (Chunk 3.5)', () => {
  it('accepts atomically: active assignment, rider BUSY, job rider_assigned, lease issued, sibling/task side effects and audits', async () => {
    const h = makeAcceptHarness({
      offers: [
        makeOffer({ offerId: 'off_1', riderId: 'rider_1' }),
        makeOffer({ offerId: 'off_2', riderId: 'rider_2' }),
      ],
      availabilities: [makeAvailability('rider_1'), makeAvailability('rider_2')],
    });
    const result = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      deviceId: 'device_1',
      now: T0,
      env: {},
      leaseTtlSeconds: 600,
    });
    expect(result).toMatchObject({
      accepted: true,
      replayed: false,
      lease: {
        issuedAt: T0.toISOString(),
        expiresAt: offsetSec(T0, 600).toISOString(),
        ttlSeconds: 600,
      },
      assignment: {
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_1',
        offerId: 'off_1',
        status: 'accepted',
        isActive: true,
        leaseIssuedAt: T0,
        leaseExpiresAt: offsetSec(T0, 600),
        assignedAt: T0,
        acceptedAt: T0,
        assignedBy: 'rider_accept',
        version: 0,
      },
      offer: {
        offerId: 'off_1',
        status: 'accepted',
        acceptedAt: T0,
        respondedAt: T0,
        deviceId: 'device_1',
        version: 1,
      },
      job: {
        jobId: 'job_1',
        status: 'rider_assigned',
        version: 1,
        assignment: {
          assignmentId: result.assignment.assignmentId,
          riderId: 'rider_1',
          offerId: 'off_1',
          status: 'accepted',
          leaseToken: result.lease.token,
          leaseIssuedAt: T0,
          leaseExpiresAt: offsetSec(T0, 600),
        },
      },
    });
    expect(result.assignment.assignmentId).toMatch(/^asg_/);
    expect(result.lease.token).toMatch(/^lease_/);
    expect(result.assignment.leaseToken).toBe(result.lease.token);
    expect(result.job.assignment.leaseToken).toBe(result.lease.token);
    // Full pickup/drop details are now available to the winning rider.
    expect(result.job.pickup.contactPhone).toBe('9876543210');
    expect(result.job.drop.line1).toBe('99 80ft road');

    // Stored model state.
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.assignments.docs[0]).toMatchObject({
      assignmentId: result.assignment.assignmentId,
      leaseToken: result.lease.token,
      status: 'accepted',
      isActive: true,
    });
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_1')).toMatchObject({
      status: 'accepted',
      acceptedAt: T0,
      respondedAt: T0,
      version: 1,
    });
    // Sibling offer is cancelled with OFFER_ALREADY_TAKEN reason.
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_2')).toMatchObject({
      status: 'cancelled',
      cancelledAt: T0,
      cancelReason: 'OFFER_ALREADY_TAKEN',
      version: 1,
    });
    const availability = h.availabilities.docs.find((a: any) => a.riderId === 'rider_1');
    expect(availability).toMatchObject({
      status: 'BUSY',
      activeJobId: 'job_1',
      activeAssignmentId: result.assignment.assignmentId,
      version: 1,
    });
    expect(h.availabilities.docs.find((a: any) => a.riderId === 'rider_2')).toMatchObject({
      status: 'ONLINE',
      version: 0,
    });

    // Job state machine event + outbox events.
    expect(h.jobs.docs[0]).toMatchObject({
      status: 'rider_assigned',
      version: 1,
      eventSequence: 2,
    });
    expect(h.jobs.docs[0].timeline).toHaveLength(1);
    expect(h.jobs.docs[0].timeline[0]).toMatchObject({
      status: 'rider_assigned',
      reason: 'offer_accepted',
      actor: { type: 'rider', id: 'rider_1' },
    });
    expect(h.events.docs).toHaveLength(1);
    expect(h.events.docs[0]).toMatchObject({
      jobId: 'job_1',
      sequence: 2,
      type: 'job.state_changed',
      payload: expect.objectContaining({
        prevState: 'searching_rider',
        nextState: 'rider_assigned',
        offerId: 'off_1',
        assignmentId: result.assignment.assignmentId,
        leaseExpiresAt: offsetSec(T0, 600).toISOString(),
      }),
    });
    const outboxEvents = h.outbox.enqueue.mock.calls.map((c: any[]) => c[0]);
    expect(outboxEvents.map((e: any) => e.type)).toEqual(
      expect.arrayContaining(['job.state_changed', 'delivery.assignment.accepted']),
    );
    const acceptEvent = outboxEvents.find((e: any) => e.type === 'delivery.assignment.accepted');
    expect(acceptEvent).toMatchObject({
      companyId: 'comp_a',
      payload: {
        assignmentId: result.assignment.assignmentId,
        jobId: 'job_1',
        offerId: 'off_1',
        riderId: 'rider_1',
        leaseExpiresAt: offsetSec(T0, 600).toISOString(),
      },
    });
    expect(JSON.stringify(acceptEvent.payload)).not.toContain(result.lease.token);

    const actions = auditActions(h.audit);
    expect(actions).toEqual(
      expect.arrayContaining([
        'delivery.offer.accepted',
        'delivery.assignment.accepted',
        'delivery.offers.siblings_cancelled',
        'delivery.job.transition',
      ]),
    );
  });

  it('duplicate accept retry is idempotent: same assignment/lease, no second assignment/event/audit', async () => {
    const h = makeAcceptHarness();
    const first = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
      leaseTtlSeconds: 600,
    });
    const firstAuditCount = h.audit.write.mock.calls.length;
    const firstOutboxCount = h.outbox.enqueue.mock.calls.length;
    const replay = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: offsetSec(T0, 5),
      env: {},
      leaseTtlSeconds: 600,
    });
    expect(replay).toMatchObject({
      accepted: true,
      replayed: true,
      lease: {
        token: first.lease.token,
        issuedAt: first.lease.issuedAt,
        expiresAt: first.lease.expiresAt,
        ttlSeconds: 600,
      },
      assignment: { assignmentId: first.assignment.assignmentId, leaseToken: first.lease.token },
      offer: { status: 'accepted', version: 1 },
      job: { status: 'rider_assigned', version: 1 },
    });
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.offers.docs[0]).toMatchObject({ status: 'accepted', version: 1 });
    expect(h.jobs.docs[0]).toMatchObject({ status: 'rider_assigned', version: 1, eventSequence: 2 });
    expect(h.events.docs).toHaveLength(1);
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(firstOutboxCount);
    expect(h.audit.write).toHaveBeenCalledTimes(firstAuditCount);
  });

  it('server clock decides expiry: accept at exact expiresAt rejects OFFER_EXPIRED and persists expired; just before succeeds', async () => {
    const hExpired = makeAcceptHarness();
    await expect(
      hExpired.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: offsetSec(T0, 15),
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OFFER_EXPIRED', offerId: 'off_1' }),
    });
    expect(hExpired.offers.docs[0]).toMatchObject({
      status: 'expired',
      expiredAt: offsetSec(T0, 15),
      version: 1,
    });
    expect(hExpired.assignments.docs).toHaveLength(0);
    expect(hExpired.jobs.docs[0].status).toBe('searching_rider');
    expect(hExpired.availabilities.docs[0]).toMatchObject({ status: 'ONLINE', version: 0 });
    expect(auditActions(hExpired.audit)).toContain('delivery.offer.expired');

    const hJustBefore = makeAcceptHarness();
    const ok = await hJustBefore.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: offsetSec(T0, 14.999),
      env: {},
      leaseTtlSeconds: 120,
    });
    expect(ok.accepted).toBe(true);
    expect(ok.lease.expiresAt).toBe(offsetSec(T0, 134.999).toISOString());
  });

  it('cancels sibling offers on first commit and rejects later sibling accepts with OFFER_ALREADY_TAKEN', async () => {
    const h = makeAcceptHarness({
      offers: [
        makeOffer({ offerId: 'off_a', riderId: 'rider_a', wave: 1 }),
        makeOffer({ offerId: 'off_b', riderId: 'rider_b', wave: 1 }),
      ],
      availabilities: [makeAvailability('rider_a'), makeAvailability('rider_b')],
    });
    const winner = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_a',
      riderId: 'rider_a',
      now: T0,
      env: {},
    });
    expect(winner.accepted).toBe(true);
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_b')).toMatchObject({
      status: 'cancelled',
      cancelReason: 'OFFER_ALREADY_TAKEN',
    });
    await expect(
      h.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_b',
        riderId: 'rider_b',
        now: offsetSec(T0, 1),
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OFFER_ALREADY_TAKEN' }),
    });
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.assignments.docs[0].riderId).toBe('rider_a');
    expect(h.availabilities.docs.find((a: any) => a.riderId === 'rider_b')).toMatchObject({
      status: 'ONLINE',
      version: 0,
    });
  });

  it('rolls back assignment/offer/availability mutations when a later step fails on standalone Mongo', async () => {
    const h = makeAcceptHarness();
    jest
      .spyOn(h.stateService, 'transitionJob')
      .mockRejectedValueOnce(new ConflictException('simulated job transition failure'));
    await expect(
      h.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        deviceId: 'dev_rollback',
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.assignments.docs).toHaveLength(0);
    expect(h.offers.docs[0]).toMatchObject({ status: 'sent', version: 0 });
    expect(h.offers.docs[0].acceptedAt).toBeUndefined();
    expect(h.offers.docs[0].respondedAt).toBeUndefined();
    expect(h.offers.docs[0].deviceId).toBeUndefined();
    expect(h.availabilities.docs[0]).toMatchObject({ status: 'ONLINE', version: 0 });
    expect(h.availabilities.docs[0].activeJobId).toBeUndefined();
    expect(h.availabilities.docs[0].activeAssignmentId).toBeUndefined();
    expect(h.jobs.docs[0]).toMatchObject({ status: 'searching_rider', version: 0, eventSequence: 1 });
    expect(h.events.docs).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Validation and conflict paths
// ---------------------------------------------------------------------------

describe('DispatchAcceptService validation and conflict paths (Chunk 3.5)', () => {
  it('validates input, ownership, offer state, job state and availability', async () => {
    const base = makeAcceptHarness();
    await expect(
      base.accept.acceptOffer({ companyId: '', offerId: 'off_1', riderId: 'rider_1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.accept.acceptOffer({ companyId: 'comp_a', offerId: '', riderId: 'rider_1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.accept.acceptOffer({ companyId: 'comp_a', offerId: 'off_1', riderId: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'missing',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      base.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'someone_else',
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const declined = makeAcceptHarness({
      offers: [makeOffer({ status: 'declined', declineReason: 'too_far' })],
    });
    await expect(
      declined.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_NOT_OPEN' }) });

    const cancelled = makeAcceptHarness({
      offers: [makeOffer({ status: 'cancelled', cancelReason: 'rider_cancelled' })],
    });
    await expect(
      cancelled.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_NOT_OPEN' }) });

    const expired = makeAcceptHarness({
      offers: [makeOffer({ status: 'expired', expiredAt: offsetSec(T0, -1) })],
    });
    await expect(
      expired.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_EXPIRED' }) });

    const jobAssigned = makeAcceptHarness({
      jobs: [makeJob({ status: 'rider_assigned', assignment: { riderId: 'rider_other' }, version: 1 })],
    });
    await expect(
      jobAssigned.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_ALREADY_TAKEN' }) });

    const jobCancelled = makeAcceptHarness({
      jobs: [makeJob({ status: 'cancelled_by_customer' })],
    });
    await expect(
      jobCancelled.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_NOT_OPEN' }) });

    // Availability missing/offline/BUSY/activeJob states.
    const noAvailability = makeAcceptHarness({ availabilities: [] });
    await expect(
      noAvailability.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'RIDER_NOT_AVAILABLE' }) });

    for (const status of ['OFFLINE', 'PAUSED']) {
      const unavailable = makeAcceptHarness({
        availabilities: [makeAvailability('rider_1', { status })],
      });
      await expect(
        unavailable.accept.acceptOffer({
          companyId: 'comp_a',
          offerId: 'off_1',
          riderId: 'rider_1',
          now: T0,
          env: {},
        }),
      ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'RIDER_NOT_AVAILABLE' }) });
    }

    for (const availability of [
      makeAvailability('rider_1', { status: 'BUSY' }),
      makeAvailability('rider_1', { status: 'ONLINE', activeJobId: 'job_old' }),
    ]) {
      const busy = makeAcceptHarness({ availabilities: [availability] });
      await expect(
        busy.accept.acceptOffer({
          companyId: 'comp_a',
          offerId: 'off_1',
          riderId: 'rider_1',
          now: T0,
          env: {},
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'RIDER_ALREADY_ON_ACTIVE_JOB' }),
      });
    }

    const existingRiderAssignment = makeAcceptHarness({
      assignments: [
        {
          assignmentId: 'asg_existing',
          companyId: 'comp_a',
          jobId: 'job_other',
          riderId: 'rider_1',
          status: 'accepted',
          isActive: true,
          leaseToken: 'lease_old',
          leaseExpiresAt: offsetSec(T0, 1000),
        },
      ],
    });
    await expect(
      existingRiderAssignment.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RIDER_ALREADY_ON_ACTIVE_JOB' }),
    });

    const existingJobAssignment = makeAcceptHarness({
      assignments: [
        {
          assignmentId: 'asg_existing_job',
          companyId: 'comp_a',
          jobId: 'job_1',
          riderId: 'rider_other',
          status: 'accepted',
          isActive: true,
          leaseToken: 'lease_other',
          leaseExpiresAt: offsetSec(T0, 1000),
        },
      ],
    });
    await expect(
      existingJobAssignment.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OFFER_ALREADY_TAKEN' }),
    });
  });
});

// ---------------------------------------------------------------------------
// Lease issue / assert / expiry / revoke / job transition rejection
// ---------------------------------------------------------------------------

describe('assignment lease tokens: assert, expiry, revoke and job transition guard (Chunk 3.5)', () => {
  it('issues a lease, validates token/active status, rejects expiry/mismatch and revoked leases including job transitions', async () => {
    const h = makeAcceptHarness();
    const accepted = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
      leaseTtlSeconds: 600,
    });
    const token = accepted.lease.token;
    const assignmentId = accepted.assignment.assignmentId;

    // Valid lease.
    const checked = await h.accept.assertAssignmentLease({
      companyId: 'comp_a',
      jobId: 'job_1',
      assignmentId,
      riderId: 'rider_1',
      leaseToken: token,
      now: offsetSec(T0, 60),
    });
    expect(checked).toMatchObject({
      assignmentId,
      leaseToken: token,
      status: 'accepted',
      isActive: true,
    });

    // Wrong token rejected.
    await expect(
      h.accept.assertAssignmentLease({
        companyId: 'comp_a',
        jobId: 'job_1',
        assignmentId,
        leaseToken: 'lease_wrong',
        now: offsetSec(T0, 60),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_INVALID' }),
    });

    // Exactly at expiresAt = expired.
    await expect(
      h.accept.assertAssignmentLease({
        companyId: 'comp_a',
        jobId: 'job_1',
        assignmentId,
        leaseToken: token,
        now: offsetSec(T0, 600),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_EXPIRED' }),
    });
    // Missing locator / missing lease token reject with 400.
    await expect(
      h.accept.assertAssignmentLease({ companyId: 'comp_a', leaseToken: token, now: T0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.accept.assertAssignmentLease({ companyId: 'comp_a', jobId: 'job_1', leaseToken: '', now: T0 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Correct lease allows the rider job transition.
    const moved = await h.stateService.transitionJob({
      jobId: 'job_1',
      companyId: 'comp_a',
      from: 'rider_assigned',
      to: 'en_route_pickup',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: token,
      now: offsetSec(T0, 60),
    });
    expect(moved).toMatchObject({ status: 'en_route_pickup', version: 2 });

    // Revoke lease; old token immediately rejected by assert + job transition.
    const revoked = await h.accept.revokeAssignmentLease({
      companyId: 'comp_a',
      assignmentId,
      reason: 'support_reassign',
      actor: { type: 'admin', id: 'admin_1' },
      now: offsetSec(T0, 120),
    });
    expect(revoked).toMatchObject({
      assignmentId,
      leaseRevokedAt: offsetSec(T0, 120),
      reassignmentReason: 'support_reassign',
    });
    expect(h.jobs.docs[0].assignment.leaseRevokedAt).toEqual(offsetSec(T0, 120));
    await expect(
      h.accept.assertAssignmentLease({
        companyId: 'comp_a',
        jobId: 'job_1',
        assignmentId,
        leaseToken: token,
        now: offsetSec(T0, 120),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_REVOKED' }),
    });
    await expect(
      h.stateService.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        from: 'en_route_pickup',
        to: 'arrived_pickup',
        actor: { type: 'rider', id: 'rider_1' },
        leaseToken: token,
        now: offsetSec(T0, 120),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_REVOKED' }),
    });
    expect(auditActions(h.audit)).toContain('delivery.assignment.lease_revoked');

    // Missing assignment revoke -> 404.
    await expect(
      h.accept.revokeAssignmentLease({
        companyId: 'comp_a',
        assignmentId: 'missing',
        now: offsetSec(T0, 130),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('job state transitions reject expired leases at server time', async () => {
    const h = makeAcceptHarness();
    const accepted = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
      leaseTtlSeconds: 60,
    });
    await expect(
      h.stateService.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        from: 'rider_assigned',
        to: 'en_route_pickup',
        actor: { type: 'rider', id: 'rider_1' },
        leaseToken: accepted.lease.token,
        now: offsetSec(T0, 60),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_EXPIRED' }),
    });
    expect(h.jobs.docs[0].status).toBe('rider_assigned');
  });
});

// ---------------------------------------------------------------------------
// Concurrency checks (Plan 7.5 / Track 3.5 exit checks)
// ---------------------------------------------------------------------------

describe('DispatchAcceptService concurrency guarantees (Chunk 3.5)', () => {
  it('100 riders accept offers for the same job simultaneously -> exactly 1 success, 99 clean 409 OFFER_ALREADY_TAKEN', async () => {
    const N = 100;
    const offers = Array.from({ length: N }, (_, i) =>
      makeOffer({ offerId: `off_${i}`, riderId: `rider_${i}`, jobId: 'job_1' }),
    );
    const availabilities = Array.from({ length: N }, (_, i) => makeAvailability(`rider_${i}`));
    const h = makeAcceptHarness({ offers, availabilities });
    const attempts = await Promise.allSettled(
      Array.from({ length: N }, (_, i) =>
        h.accept.acceptOffer({
          companyId: 'comp_a',
          offerId: `off_${i}`,
          riderId: `rider_${i}`,
          now: T0,
          env: {},
        }),
      ),
    );
    const succeeded = attempts.filter((entry) => entry.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    const failed = attempts.filter((entry) => entry.status === 'rejected') as PromiseRejectedResult[];
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(N - 1);
    for (const failure of failed) {
      const reason: any = failure.reason;
      expect(reason).toBeInstanceOf(ConflictException);
      expect(reason.getStatus()).toBe(409);
      expect(reason.getResponse()).toMatchObject({ code: 'OFFER_ALREADY_TAKEN' });
    }
    const winner = succeeded[0].value;
    expect(winner.accepted).toBe(true);
    expect(winner.replayed).toBe(false);

    // Zero double-assignment invariant + final consistent state.
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.assignments.docs[0].isActive).toBe(true);
    expect(h.assignments.docs[0].riderId).toBe(winner.assignment.riderId);
    expect(h.assignments.docs[0].jobId).toBe('job_1');
    expect(h.offers.docs.filter((o: any) => o.status === 'accepted')).toHaveLength(1);
    expect(h.offers.docs.filter((o: any) => o.status === 'cancelled')).toHaveLength(N - 1);
    expect(
      h.offers.docs
        .filter((o: any) => o.status === 'cancelled')
        .every((o: any) => o.cancelReason === 'OFFER_ALREADY_TAKEN'),
    ).toBe(true);
    expect(h.availabilities.docs.filter((a: any) => a.status === 'BUSY')).toHaveLength(1);
    expect(h.availabilities.docs.filter((a: any) => a.status === 'ONLINE')).toHaveLength(N - 1);
    expect(h.jobs.docs).toHaveLength(1);
    expect(h.jobs.docs[0]).toMatchObject({ status: 'rider_assigned', version: 1 });
    expect(h.jobs.docs[0].assignment.riderId).toBe(winner.assignment.riderId);
    expect(h.jobs.docs[0].assignment.leaseToken).toBe(winner.lease.token);
  });

  it('same rider accepts two different jobs simultaneously -> exactly 1 success, loser RIDER_ALREADY_ON_ACTIVE_JOB', async () => {
    const h = makeAcceptHarness({
      jobs: [
        makeJob({ jobId: 'job_a', jobNumber: 'DEL-20261219-AAA01' }),
        makeJob({ jobId: 'job_b', jobNumber: 'DEL-20261219-BBB02' }),
      ],
      offers: [
        makeOffer({ offerId: 'off_a', jobId: 'job_a', riderId: 'rider_1' }),
        makeOffer({ offerId: 'off_b', jobId: 'job_b', riderId: 'rider_1' }),
      ],
      availabilities: [makeAvailability('rider_1')],
    });
    const attempts = await Promise.allSettled([
      h.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_a',
        riderId: 'rider_1',
        now: T0,
        env: {},
        lockWaitMs: 1000,
        lockPollMs: 5,
      }),
      h.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_b',
        riderId: 'rider_1',
        now: T0,
        env: {},
        lockWaitMs: 1000,
        lockPollMs: 5,
      }),
    ]);
    const succeeded = attempts.filter((entry) => entry.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    const failed = attempts.filter((entry) => entry.status === 'rejected') as PromiseRejectedResult[];
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const reason: any = failed[0].reason;
    expect(reason).toBeInstanceOf(ConflictException);
    expect(reason.getStatus()).toBe(409);
    expect(reason.getResponse()).toMatchObject({ code: 'RIDER_ALREADY_ON_ACTIVE_JOB' });
    const winner = succeeded[0].value;
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.assignments.docs[0].riderId).toBe('rider_1');
    expect(['job_a', 'job_b']).toContain(h.assignments.docs[0].jobId);
    const winningJobId = winner.assignment.jobId;
    const losingJobId = winningJobId === 'job_a' ? 'job_b' : 'job_a';
    expect(h.jobs.docs.find((j: any) => j.jobId === winningJobId).status).toBe('rider_assigned');
    expect(h.jobs.docs.find((j: any) => j.jobId === losingJobId).status).toBe('searching_rider');
    const losingOfferId = winningJobId === 'job_a' ? 'off_b' : 'off_a';
    expect(h.offers.docs.find((o: any) => o.offerId === losingOfferId).status).toBe('sent');
    expect(h.availabilities.docs[0]).toMatchObject({
      status: 'BUSY',
      activeJobId: winningJobId,
      activeAssignmentId: winner.assignment.assignmentId,
      version: 1,
    });
  });

  it('duplicate concurrent retries of the same offer produce one assignment and replay results', async () => {
    const h = makeAcceptHarness();
    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        h.accept.acceptOffer({
          companyId: 'comp_a',
          offerId: 'off_1',
          riderId: 'rider_1',
          now: T0,
          env: {},
          lockWaitMs: 1000,
          lockPollMs: 5,
        }),
      ),
    );
    const fulfilled = attempts.filter((entry) => entry.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(fulfilled).toHaveLength(5);
    const assignmentIds = new Set(fulfilled.map((entry) => entry.value.assignment.assignmentId));
    const leaseTokens = new Set(fulfilled.map((entry) => entry.value.lease.token));
    expect(assignmentIds.size).toBe(1);
    expect(leaseTokens.size).toBe(1);
    expect(fulfilled.filter((entry) => entry.value.replayed === false)).toHaveLength(1);
    expect(fulfilled.filter((entry) => entry.value.replayed === true)).toHaveLength(4);
    expect(h.assignments.docs).toHaveLength(1);
    expect(h.offers.docs[0].status).toBe('accepted');
    expect(h.offers.docs[0].version).toBe(1);
    expect(h.jobs.docs[0]).toMatchObject({ status: 'rider_assigned', version: 1, eventSequence: 2 });
    expect(h.events.docs).toHaveLength(1);
    expect(h.availabilities.docs[0]).toMatchObject({ status: 'BUSY', version: 1 });
  });
});

describe('dispatch accept rider/device blacklist gate (Chunk 7.4)', () => {
  it('blocks blacklisted riders/devices before assignment and binds deviceId on normal accepts', async () => {
    const assertRiderAllowed = jest.fn(async () => {
      throw new ForbiddenException({ code: 'FRAUD_BLACKLISTED', message: 'blocked' });
    });
    const blocked = makeAcceptHarness({ fraud: { assertRiderAllowed } });
    await expect(
      blocked.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_1',
        riderId: 'rider_1',
        deviceId: 'dev_1',
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(assertRiderAllowed).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        deviceId: 'dev_1',
        action: 'offer_accept',
        offerId: 'off_1',
        jobId: 'job_1',
        now: T0,
        env: {},
      }),
    );
    expect(blocked.assignments.docs).toHaveLength(0);
    expect(blocked.offers.docs[0].status).toBe('sent');
    expect(blocked.jobs.docs[0].status).toBe('searching_rider');
    expect(blocked.availabilities.docs[0]).toMatchObject({ status: 'ONLINE', version: 0 });

    const okAssert = jest.fn(async () => undefined);
    const ok = makeAcceptHarness({ fraud: { assertRiderAllowed: okAssert } });
    const result = await ok.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      deviceId: 'dev_1',
      now: T0,
      env: {},
    });
    expect(result.replayed).toBe(false);
    expect(okAssert).toHaveBeenCalledTimes(1);
    expect(ok.assignments.docs[0]).toMatchObject({ riderId: 'rider_1', deviceId: 'dev_1' });
    expect(ok.jobs.docs[0].assignment).toMatchObject({ riderId: 'rider_1', deviceId: 'dev_1' });
  });

  it('emits dispatch acceptance latency/offer metrics once on new accepts and records conflicts', async () => {
    const deliveryMetrics = { inc: jest.fn(), observe: jest.fn(), setGauge: jest.fn() };
    const h = makeAcceptHarness({
      deliveryMetrics,
      jobs: [makeJob({ createdAt: new Date(T0.getTime() - 5000) })],
    });
    const result = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
    });
    expect(result.replayed).toBe(false);
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_dispatch_offers_total', {
      event: 'accepted',
    });
    expect(deliveryMetrics.observe).toHaveBeenCalledWith(
      'delivery_dispatch_time_to_assign_ms',
      5000,
    );

    // Idempotent replay does not double-count accepted offers.
    const replay = await h.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
    });
    expect(replay.replayed).toBe(true);
    expect(
      deliveryMetrics.inc.mock.calls.filter(
        (call: any[]) => call[0] === 'delivery_dispatch_offers_total' && call[1]?.event === 'accepted',
      ),
    ).toHaveLength(1);

    // Another rider/offer racing for the same job records a prevented conflict.
    const conflictHarness = makeAcceptHarness({
      deliveryMetrics,
      offers: [
        makeOffer(),
        makeOffer({ offerId: 'off_2', riderId: 'rider_2' }),
      ],
      availabilities: [makeAvailability('rider_1'), makeAvailability('rider_2')],
    });
    await conflictHarness.accept.acceptOffer({
      companyId: 'comp_a',
      offerId: 'off_1',
      riderId: 'rider_1',
      now: T0,
      env: {},
    });
    await expect(
      conflictHarness.accept.acceptOffer({
        companyId: 'comp_a',
        offerId: 'off_2',
        riderId: 'rider_2',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OFFER_ALREADY_TAKEN' }) });
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_dispatch_conflicts_total', {
      code: 'OFFER_ALREADY_TAKEN',
    });
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_invariants_total', {
      invariant: 'lease_conflict',
    });
  });
});
