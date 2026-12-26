import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { OutboxService } from '../../common/outbox/outbox.service';
import {
  DELIVERY_JOB_EVENTS,
  DELIVERY_JOB_TRANSITIONS,
  allowedDeliveryTransitions,
  assertValidDeliveryTransition,
  isTerminalDeliveryStatus,
  isValidDeliveryTransition,
} from './delivery-job-state';
import { DeliveryJobStateMachineService } from './delivery-job-state.service';
import { DeliveryJobSchema } from './schemas/delivery-job.schema';
import { DeliveryStopSchema } from './schemas/delivery-stop.schema';
import { DeliveryParcelSchema } from './schemas/delivery-parcel.schema';
import { DeliveryEventSchema } from './schemas/delivery-event.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';

const SESSION = { id: 'fake-session-1' } as any;

function matches(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matches(doc, sub))) return false;
      continue;
    }
    const actual = key.includes('.') ? key.split('.').reduce((acc, part) => acc?.[part], doc) : doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      if ('$gt' in expected) {
        const a = actual instanceof Date ? actual.getTime() : actual;
        const b = expected.$gt instanceof Date ? expected.$gt.getTime() : expected.$gt;
        if (!(a > b)) return false;
      }
      if ('$in' in expected) {
        if (!expected.$in.map(String).includes(String(actual))) return false;
      }
      continue;
    }
    if (String(actual) !== String(expected)) return false;
  }
  return true;
}

function makeQuery(result: any) {
  const q: any = {
    sort() {
      return q;
    },
    limit() {
      return q;
    },
    lean() {
      return Promise.resolve(result);
    },
  };
  // Simple thenable support for raw await.
  q.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject);
  return q;
}

function fakeModel(options: { createAsArray?: boolean } = {}) {
  const docs: any[] = [];
  const createCalls: any[] = [];
  let seq = 0;
  const model: any = {
    docs,
    createCalls,
    findOne: jest.fn((filter: Record<string, any>) => {
      const found = docs.find((doc) => matches(doc, filter)) ?? null;
      return makeQuery(found);
    }),
    find: jest.fn((filter: Record<string, any>) => {
      const rows = docs.filter((doc) => matches(doc, filter));
      const q: any = {
        sort(spec?: Record<string, 1 | -1>) {
          if (spec) {
            const entries = Object.entries(spec);
            rows.sort((a, b) => {
              for (const [key, dir] of entries) {
                if (a[key] === b[key]) continue;
                return (a[key] > b[key] ? 1 : -1) * dir;
              }
              return 0;
            });
          }
          return q;
        },
        limit() {
          return q;
        },
        lean: async () => rows,
      };
      return q;
    }),
    create: jest.fn(async (input: any, opts?: { session?: any }) => {
      createCalls.push({ input, options: opts });
      const make = (doc: any) => {
        seq += 1;
        const stored = { _id: `${model._name || 'doc'}_${seq}`, ...doc };
        docs.push(stored);
        return stored;
      };
      if (Array.isArray(input)) return input.map(make);
      return make(input);
    }),
    _name: options.createAsArray ? 'many' : 'doc',
  };
  return model;
}

function fakeJobsModel() {
  const base = fakeModel();
  const updateCalls: any[] = [];
  base.updateCalls = updateCalls;
  base.findOneAndUpdate = jest.fn(async (filter: Record<string, any>, update: any, options: any) => {
    updateCalls.push({ filter, update, options });
    const doc = base.docs.find((row) => matches(row, filter));
    if (!doc) return null;
    for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = value;
    for (const [key, value] of Object.entries(update.$inc ?? {})) doc[key] = Number(doc[key] ?? 0) + Number(value);
    for (const [key, value] of Object.entries(update.$push ?? {})) {
      if (!Array.isArray(doc[key])) doc[key] = [];
      doc[key].push(value);
    }
    return doc;
  });
  return base;
}

function harness(overrides: { outbox?: any; audit?: any; jobs?: any; stops?: any; parcels?: any; events?: any; handoverOtp?: any; milestoneOutbox?: any; rewardsRealtime?: any } = {}) {
  const jobs = overrides.jobs ?? fakeJobsModel();
  const stops = overrides.stops ?? fakeModel({ createAsArray: true });
  const parcels = overrides.parcels ?? fakeModel();
  const events = overrides.events ?? fakeModel();
  const outbox = overrides.outbox ?? { enqueue: jest.fn(async () => undefined) };
  const audit = overrides.audit ?? { write: jest.fn(async () => undefined) };
  const service = new DeliveryJobStateMachineService(
    jobs,
    stops,
    parcels,
    events,
    outbox as any,
    audit as any,
    undefined,
    undefined,
    overrides.handoverOtp as any,
    undefined,
    overrides.milestoneOutbox as any,
    overrides.rewardsRealtime as any,
  );
  const runSpy = jest.fn(async (fn: any) => fn(SESSION));
  (service as any).runInTransaction = runSpy;
  return { service, jobs, stops, parcels, events, outbox, audit, runSpy };
}

const JOB_INPUT: any = {
  jobId: 'job_1',
  jobNumber: 'DEL-20261219-0001',
  companyId: 'comp_a',
  customerId: 'cust_1',
  quoteId: 'dq_1',
  vehicleClass: '2W',
  pickup: {
    pincode: '560001',
    locality: 'MG Road',
    geo: { lat: 12.9716, lng: 77.5946 },
    contactName: 'Asha',
    contactPhone: '9876543210',
  },
  drop: { pincode: '560034', locality: 'Koramangala', geo: { lat: 12.9352, lng: 77.6245 } },
  parcel: {
    category: 'small_parcel',
    description: 'Books',
    weightKg: 2,
    dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
    declaredValue: 2500,
    prohibitedAttestation: true,
    photoIds: ['ph_1'],
  },
  pricingSnapshot: { total: 139.24 },
  actor: { type: 'admin', id: 'admin_1' },
};

async function seedJob(harnessResult: ReturnType<typeof harness>, overrides: Record<string, any> = {}) {
  await harnessResult.service.createJob({ ...JOB_INPUT, ...overrides });
  return harnessResult.jobs.docs[0];
}

describe('delivery job state transition table (Chunk 2.5)', () => {
  it('supports the full Phase-1 happy path and exposes allowed transitions', () => {
    const path = [
      'quoted',
      'booked',
      'searching_rider',
      'rider_assigned',
      'en_route_pickup',
      'arrived_pickup',
      'picked_up',
      'in_transit',
      'arrived_drop',
      'delivered',
      'closed',
    ] as const;
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(isValidDeliveryTransition(path[i], path[i + 1])).toBe(true);
      expect(allowedDeliveryTransitions(path[i])).toContain(path[i + 1]);
      expect(() => assertValidDeliveryTransition(path[i], path[i + 1])).not.toThrow();
    }
    expect(isTerminalDeliveryStatus('closed')).toBe(true);
    expect(DELIVERY_JOB_TRANSITIONS.closed).toEqual([]);
    expect(isTerminalDeliveryStatus('delivered')).toBe(false);
    expect(DELIVERY_JOB_EVENTS).toEqual({ created: 'job.created', stateChanged: 'job.state_changed' });
    // Branch flows: no-rider retry, customer/rider cancel -> refund, RTO, dispute.
    for (const [from, to] of [
      ['no_rider_found', 'searching_rider'],
      ['rider_assigned', 'cancelled_by_customer'],
      ['cancelled_by_customer', 'refunded'],
      ['cancelled_by_rider', 'searching_rider'],
      ['picked_up', 'rto_in_progress'],
      ['rto_in_progress', 'rto_completed'],
      ['rto_completed', 'disputed'],
      ['delivered', 'disputed'],
      ['failed', 'refunded'],
      ['refunded', 'closed'],
    ] as const) {
      expect(isValidDeliveryTransition(from, to)).toBe(true);
    }
  });

  it('rejects invalid transitions with 409 ConflictException', () => {
    const invalid: Array<[any, any]> = [
      ['booked', 'delivered'],
      ['booked', 'picked_up'],
      ['searching_rider', 'picked_up'],
      ['delivered', 'picked_up'],
      ['closed', 'booked'],
      ['closed', 'refunded'],
      ['quoted', 'searching_rider'],
      ['cancelled_by_customer', 'delivered'],
      ['picked_up', 'cancelled_by_customer'],
      ['bogus', 'booked'],
      ['booked', 'bogus'],
    ];
    for (const [from, to] of invalid) {
      expect(isValidDeliveryTransition(from, to)).toBe(false);
      expect(() => assertValidDeliveryTransition(from, to)).toThrow(ConflictException);
    }
  });
});

describe('DeliveryJobStateMachineService create/read models (Chunk 2.5)', () => {
  it('creates job + exactly one pickup/drop stop + one parcel with initial event/outbox/audit in one session', async () => {
    const h = harness();
    const job = await h.service.createJob({ ...JOB_INPUT, now: new Date('2026-12-19T10:00:00.000Z') });
    expect(job).toEqual(
      expect.objectContaining({
        jobId: 'job_1',
        jobNumber: 'DEL-20261219-0001',
        companyId: 'comp_a',
        customerId: 'cust_1',
        quoteId: 'dq_1',
        status: 'booked',
        vehicleClass: '2W',
        version: 0,
        eventSequence: 1,
        payment: expect.objectContaining({ mode: 'prepaid', status: 'pending' }),
      }),
    );
    expect(job.timeline).toHaveLength(1);
    expect(job.timeline[0]).toEqual(expect.objectContaining({ status: 'booked', actor: expect.objectContaining({ type: 'admin', id: 'admin_1' }) }));
    expect(job.stops).toHaveLength(2);
    expect(job.stops.map((s: any) => [s.sequence, s.type, s.stopId])).toEqual([
      [1, 'pickup', 'stop_job_1_pickup'],
      [2, 'drop', 'stop_job_1_drop'],
    ]);
    expect(job.parcel).toEqual(expect.objectContaining({ weightKg: 2, volumeCbm: 0.003, declaredValue: 2500, fragile: false, photos: ['ph_1'] }));

    expect(h.jobs.docs).toHaveLength(1);
    expect(h.stops.docs).toHaveLength(2);
    expect(h.stops.docs[0]).toEqual(
      expect.objectContaining({
        jobId: 'job_1',
        sequence: 1,
        type: 'pickup',
        status: 'pending',
        geo: { lat: 12.9716, lng: 77.5946 },
        contact: { name: 'Asha', phone: '9876543210' },
      }),
    );
    expect(h.stops.docs[1]).toEqual(expect.objectContaining({ sequence: 2, type: 'drop' }));
    expect(h.parcels.docs).toHaveLength(1);
    expect(h.parcels.docs[0]).toEqual(
      expect.objectContaining({
        parcelId: 'prc_job_1',
        jobId: 'job_1',
        companyId: 'comp_a',
        weightKg: 2,
        dimensions: { lengthCm: 20, widthCm: 15, heightCm: 10 },
        volumeCbm: 0.003,
        declaredValue: 2500,
        prohibitedAttestation: true,
        photos: ['ph_1'],
      }),
    );
    expect(h.events.docs).toHaveLength(1);
    expect(h.events.docs[0]).toEqual(
      expect.objectContaining({
        eventId: 'evt_job_1_1',
        jobId: 'job_1',
        companyId: 'comp_a',
        type: 'job.created',
        sequence: 1,
      }),
    );
    expect(h.events.docs[0].payload).toEqual(expect.objectContaining({ jobId: 'job_1', status: 'booked', sequence: 1, version: 0 }));
    expect(h.outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'evt_job_1_1',
        type: 'job.created',
        companyId: 'comp_a',
        payload: expect.objectContaining({ jobId: 'job_1', status: 'booked', sequence: 1, ts: expect.any(Number) }),
      }),
      { session: SESSION, strict: true },
    );
    expect(h.jobs.createCalls[0].options).toEqual({ session: SESSION });
    expect(h.events.createCalls[0].options).toEqual({ session: SESSION });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_a', actorId: 'admin_1', action: 'delivery.job.create', entityId: 'job_1' }),
    );
  });

  it('validates D1 stops, parcel, class/status and generates ids when omitted', async () => {
    const h = harness();
    const generated = await h.service.createJob({ ...JOB_INPUT, jobId: undefined, jobNumber: undefined, status: 'quoted' } as any);
    expect(generated.jobId).toMatch(/^job_/);
    expect(generated.jobNumber).toMatch(/^DEL-\d{8}-/);
    expect(generated.status).toBe('quoted');
    await expect(h.service.createJob({ ...JOB_INPUT, stops: [{ type: 'pickup' }] } as any)).rejects.toThrow(/exactly one pickup/);
    await expect(
      h.service.createJob({ ...JOB_INPUT, stops: [{ type: 'pickup' }, { type: 'pickup' }] } as any),
    ).rejects.toThrow(/exactly one pickup/);
    await expect(
      h.service.createJob({ ...JOB_INPUT, stops: [{ type: 'pickup' }, { type: 'drop' }] } as any),
    ).resolves.toEqual(expect.objectContaining({ jobId: 'job_1' }));
    await expect(h.service.createJob({ ...JOB_INPUT, vehicleClass: 'JCB' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.createJob({ ...JOB_INPUT, status: 'bogus' } as any)).rejects.toThrow(/Unknown delivery job status/);
    await expect(h.service.createJob({ ...JOB_INPUT, parcel: { ...JOB_INPUT.parcel, weightKg: 0 } } as any)).rejects.toThrow(/parcel\.weightKg/);
    await expect(h.service.createJob({ ...JOB_INPUT, companyId: '' } as any)).rejects.toThrow(/companyId/);
    await expect(h.service.createJob({ ...JOB_INPUT, pickup: undefined } as any)).rejects.toThrow(/pickup/);
  });

  it('creates without a transaction session when no database connection exists', async () => {
    const jobs = fakeJobsModel();
    const service = new DeliveryJobStateMachineService(
      jobs,
      fakeModel(),
      fakeModel(),
      fakeModel(),
      { enqueue: jest.fn(async () => undefined) } as any,
      undefined,
    );
    await service.createJob({ ...JOB_INPUT });
    // Real runInTransaction sees no .db on the fake model -> direct path without session.
    expect(jobs.createCalls[0].options).toBeUndefined();
  });

  it('reads job/stops/parcel/events with tenant isolation', async () => {
    const h = harness();
    await h.service.createJob({ ...JOB_INPUT });
    expect(await h.service.getJob('job_1')).toEqual(expect.objectContaining({ jobId: 'job_1' }));
    expect(await h.service.getJob('job_1', 'comp_a')).toEqual(expect.objectContaining({ jobId: 'job_1' }));
    await expect(h.service.getJob('job_1', 'comp_b')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getJob('missing')).rejects.toBeInstanceOf(NotFoundException);
    expect((await h.service.getStops('job_1')).map((stop: any) => stop.sequence)).toEqual([1, 2]);
    expect(await h.service.listEvents('job_1')).toHaveLength(1);
    expect(await h.service.getParcel('job_1')).toEqual(expect.objectContaining({ parcelId: 'prc_job_1' }));
    await expect(h.service.getParcel('job_1', 'comp_b')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DeliveryJobStateMachineService transitions + transactional outbox (Chunk 2.5)', () => {
  it('walks the full lifecycle with optimistic version, monotonic events, timeline, actor/patch, lease and outbox', async () => {
    const h = harness();
    await seedJob(h);
    const steps: Array<[any, any, Record<string, any>?]> = [
      ['booked', 'searching_rider'],
      ['searching_rider', 'rider_assigned', { actor: { type: 'system' }, patch: { assignment: { riderId: 'rider_1', leaseToken: 'lease-1' } } }],
      ['rider_assigned', 'en_route_pickup'],
      ['en_route_pickup', 'arrived_pickup'],
      ['arrived_pickup', 'picked_up', { patch: { proofOfPickup: { otpVerified: true } } }],
      ['picked_up', 'in_transit'],
      ['in_transit', 'arrived_drop'],
      ['arrived_drop', 'delivered', { note: 'handed over' }],
      ['delivered', 'closed', { actor: { type: 'system' } }],
    ];
    let job: any = h.jobs.docs[0];
    let expectedVersion = 0;
    for (const [from, to, extra] of steps) {
      const actor = extra?.actor ?? { type: 'rider', id: 'rider_1' };
      const leaseToken = job.assignment?.leaseToken ? 'lease-1' : undefined;
      job = await h.service.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        expectedVersion,
        from,
        to,
        actor,
        ...(leaseToken ? { leaseToken } : {}),
        ...(extra?.patch ? { patch: extra.patch } : {}),
        ...(extra?.note ? { note: extra.note } : {}),
        now: new Date(Date.UTC(2026, 11, 19, 10, expectedVersion + 1)),
      });
      expectedVersion += 1;
      expect(job.status).toBe(to);
      expect(job.version).toBe(expectedVersion);
    }
    expect(job.status).toBe('closed');
    expect(job.version).toBe(9);
    expect(job.eventSequence).toBe(10);
    expect(job.assignment).toEqual(expect.objectContaining({ riderId: 'rider_1', leaseToken: 'lease-1' }));
    expect(job.proofOfPickup).toEqual({ otpVerified: true });
    expect(job.timeline).toHaveLength(10); // initial + 9 transitions
    expect(job.timeline.at(-1)).toEqual(
      expect.objectContaining({ status: 'closed', actor: expect.objectContaining({ type: 'system' }) }),
    );
    expect(h.events.docs).toHaveLength(10); // job.created + 9 state_changed
    expect(h.events.docs.map((event: any) => event.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const stateEvents = h.events.docs.filter((event: any) => event.type === 'job.state_changed');
    expect(stateEvents).toHaveLength(9);
    expect(stateEvents[0]).toEqual(
      expect.objectContaining({
        eventId: 'evt_job_1_2',
        sequence: 2,
        payload: expect.objectContaining({ prevState: 'booked', nextState: 'searching_rider', version: 1 }),
      }),
    );
    expect(stateEvents[7].payload).toEqual(
      expect.objectContaining({ prevState: 'arrived_drop', nextState: 'delivered', note: 'handed over' }),
    );
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(10);
    expect(h.outbox.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'evt_job_1_10',
        type: 'job.state_changed',
        companyId: 'comp_a',
        payload: expect.objectContaining({ jobId: 'job_1', prevState: 'delivered', nextState: 'closed', seq: 10, version: 9 }),
      }),
      { session: SESSION, strict: true },
    );
    // Every write inside the transition callback used the same session.
    expect(h.jobs.updateCalls.every((call: any) => call.options.session === SESSION)).toBe(true);
    expect(h.events.createCalls.every((call: any) => call.options.session === SESSION)).toBe(true);
    expect(await h.service.transition('job_1' as any).catch((e: any) => e)).toBeInstanceOf(BadRequestException);
    // Closed is terminal.
    await expect(
      h.service.transitionJob({ jobId: 'job_1', expectedVersion: 9, to: 'booked', actor: { type: 'admin' } }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('appends a trip.completed milestone outbox event when a job is delivered', async () => {
    const milestoneOutbox = {
      appendEvent: jest.fn(async (input: any) => ({
        event: { ...input },
        duplicate: false,
        created: true,
      })),
    };
    const rewardsRealtime = {
      publishCaptain: jest.fn(async () => ({ published: true })),
    };
    const h = harness({ milestoneOutbox, rewardsRealtime });
    await seedJob(h);
    const steps: Array<[any, any, Record<string, any>?]> = [
      ['booked', 'searching_rider'],
      [
        'searching_rider',
        'rider_assigned',
        {
          actor: { type: 'system' },
          patch: { assignment: { riderId: 'rider_1', leaseToken: 'lease-1' } },
        },
      ],
      ['rider_assigned', 'en_route_pickup'],
      ['en_route_pickup', 'arrived_pickup'],
      ['arrived_pickup', 'picked_up'],
      ['picked_up', 'in_transit'],
      ['in_transit', 'arrived_drop'],
      ['arrived_drop', 'delivered'],
    ];
    let job: any = h.jobs.docs[0];
    let expectedVersion = 0;
    for (const [from, to, extra] of steps) {
      const actor = extra?.actor ?? { type: 'rider', id: 'rider_1' };
      const leaseToken = job.assignment?.leaseToken ? 'lease-1' : undefined;
      job = await h.service.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        expectedVersion,
        from,
        to,
        actor,
        ...(leaseToken ? { leaseToken } : {}),
        ...(extra?.patch ? { patch: extra.patch } : {}),
        now: new Date(Date.UTC(2026, 11, 19, 10, expectedVersion + 1)),
      });
      expectedVersion += 1;
    }
    expect(job.status).toBe('delivered');
    expect(job.deliveredAt).toEqual(new Date(Date.UTC(2026, 11, 19, 10, 8)));
    expect(milestoneOutbox.appendEvent).toHaveBeenCalledTimes(1);
    const input = milestoneOutbox.appendEvent.mock.calls[0][0];
    expect(input).toMatchObject({
      companyId: 'comp_a',
      type: 'trip.completed',
      payload: {
        jobId: 'job_1',
        jobNumber: 'DEL-20261219-0001',
        riderId: 'rider_1',
        customerId: 'cust_1',
        service: 'delivery',
        completedAt: new Date(Date.UTC(2026, 11, 19, 10, 8)).toISOString(),
        parcelValuePaise: 13924,
      },
      session: SESSION,
    });
    expect(input.eventId).toMatch(/^mev_[a-f0-9]{24}$/);
    // Phase 5: delivered job publishes a captain milestone.progress hint.
    expect(rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      'milestone.progress',
      expect.objectContaining({
        source: 'delivery_job_completed',
        jobId: 'job_1',
        completedAt: new Date(Date.UTC(2026, 11, 19, 10, 8)).toISOString(),
      }),
      new Date(Date.UTC(2026, 11, 19, 10, 8)),
    );
  });

  it('rejects invalid transitions/version conflicts/unknown jobs/bad actors/leases without writing events or outbox', async () => {
    const h = harness();
    await seedJob(h);
    const initialEvents = h.events.docs.length;
    const initialOutbox = h.outbox.enqueue.mock.calls.length;
    // Invalid transition from booked -> delivered (409).
    await expect(
      h.service.transitionJob({ jobId: 'job_1', expectedVersion: 0, to: 'delivered', actor: { type: 'admin' } }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Invalid delivery job transition from booked to delivered/) });
    // Wrong expectedVersion -> 409.
    await expect(
      h.service.transitionJob({ jobId: 'job_1', expectedVersion: 3, to: 'searching_rider', actor: { type: 'admin' } }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/version conflict/) });
    // Unknown job -> 404; cross tenant -> 404.
    await expect(
      h.service.transitionJob({ jobId: 'missing', to: 'booked', actor: { type: 'admin' } }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.transitionJob({ jobId: 'job_1', companyId: 'comp_other', to: 'searching_rider', actor: { type: 'admin' } }),
    ).rejects.toBeInstanceOf(NotFoundException);
    // Missing/bad actor and bad inputs -> 400.
    await expect(
      h.service.transitionJob({ jobId: 'job_1', to: 'searching_rider', actor: undefined as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.transitionJob({ jobId: 'job_1', to: 'bogus' as any, actor: { type: 'admin' } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.transitionJob({ jobId: 'job_1', to: 'searching_rider', actor: { type: 'admin' }, patch: { status: 'closed' } as any }),
    ).rejects.toThrow(/Unsupported job patch field/);
    // from mismatch -> 409.
    await expect(
      h.service.transitionJob({ jobId: 'job_1', from: 'quoted', to: 'searching_rider', actor: { type: 'admin' } }),
    ).rejects.toMatchObject({ status: 409 });

    // Set a lease and validate mismatch/correct token.
    const withLease = harness();
    await seedJob(withLease, { status: 'rider_assigned', assignment: { riderId: 'rider_1', leaseToken: 'lease-1' } });
    await expect(
      withLease.service.transitionJob({
        jobId: 'job_1',
        from: 'rider_assigned',
        to: 'en_route_pickup',
        actor: { type: 'rider', id: 'rider_1' },
        leaseToken: 'wrong-lease',
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/lease/) });
    await expect(
      withLease.service.transitionJob({
        jobId: 'job_1',
        from: 'rider_assigned',
        to: 'en_route_pickup',
        actor: { type: 'rider', id: 'rider_1' },
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/lease/) });
    const moved = await withLease.service.transitionJob({
      jobId: 'job_1',
      from: 'rider_assigned',
      to: 'en_route_pickup',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: 'lease-1',
    });
    expect(moved.status).toBe('en_route_pickup');
    expect(moved.version).toBe(1);

    expect(h.events.docs).toHaveLength(initialEvents);
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(initialOutbox);
  });

  it('detects optimistic race (atomic update returns null) and maps it to 409 without event/outbox', async () => {
    const h = harness();
    await seedJob(h);
    const eventsBefore = h.events.docs.length;
    const outboxBefore = h.outbox.enqueue.mock.calls.length;
    h.jobs.findOneAndUpdate.mockResolvedValueOnce(null);
    await expect(
      h.service.transitionJob({ jobId: 'job_1', from: 'booked', to: 'searching_rider', actor: { type: 'admin' } }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/version conflict/i) });
    expect(h.events.docs).toHaveLength(eventsBefore);
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(outboxBefore);
  });

  it('aborts the transaction when strict outbox enqueue fails and keeps the same session across writes', async () => {
    const failingOutbox = { enqueue: jest.fn<Promise<void>, [any, any?]>(async () => { throw new Error('outbox storage down'); }) };
    const h = harness({ outbox: failingOutbox });
    await expect(h.service.createJob({ ...JOB_INPUT })).rejects.toThrow('outbox storage down');
    expect(h.outbox.enqueue).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_job_1_1' }), { session: SESSION, strict: true });
    expect(h.jobs.createCalls[0].options.session).toBe(SESSION);
    expect(h.events.createCalls[0].options.session).toBe(SESSION);

    const h2 = harness({ outbox: failingOutbox });
    failingOutbox.enqueue.mockImplementation(async () => undefined);
    await h2.service.createJob({ ...JOB_INPUT });
    failingOutbox.enqueue.mockClear();
    failingOutbox.enqueue.mockImplementationOnce(async () => { throw new Error('outbox storage down'); });
    await expect(
      h2.service.transitionJob({ jobId: 'job_1', from: 'booked', to: 'searching_rider', actor: { type: 'admin' } }),
    ).rejects.toThrow('outbox storage down');
    expect(h2.jobs.updateCalls[0].options.session).toBe(SESSION);
    expect(h2.events.createCalls.at(-1).options.session).toBe(SESSION);
  });

  it('supports branch state transitions (cancel -> refund -> closed, RTO) from seeded statuses', async () => {
    const cancel = harness();
    await seedJob(cancel, { status: 'rider_assigned' });
    let job = await cancel.service.transitionJob({
      jobId: 'job_1',
      from: 'rider_assigned',
      to: 'cancelled_by_customer',
      actor: { type: 'customer', id: 'cust_1' },
      reason: 'changed_plan',
    });
    expect(job.status).toBe('cancelled_by_customer');
    job = await cancel.service.transitionJob({
      jobId: 'job_1',
      from: 'cancelled_by_customer',
      to: 'refunded',
      actor: { type: 'system' },
    });
    expect(job.status).toBe('refunded');
    const rto = harness();
    await seedJob(rto, { status: 'in_transit' });
    const routed = await rto.service.transitionJob({
      jobId: 'job_1',
      from: 'in_transit',
      to: 'rto_in_progress',
      actor: { type: 'rider', id: 'rider_1' },
      note: 'customer unreachable',
    });
    expect(routed.status).toBe('rto_in_progress');
    const done = await rto.service.transitionJob({
      jobId: 'job_1',
      from: 'rto_in_progress',
      to: 'rto_completed',
      actor: { type: 'rider', id: 'rider_1' },
    });
    expect(done.status).toBe('rto_completed');
    expect(done.timeline.at(-1).note).toBeUndefined();
    expect(done.timeline.at(-2).note).toBe('customer unreachable');
  });
});

describe('delivery job models/indexes + outbox retry idempotency (Chunk 2.5)', () => {
  it('keeps deliveryjobs/deliverystops/deliveryparcels/deliveryevents schema indexes in sync with manifest', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const checks: Array<[any, string]> = [
      [DeliveryJobSchema, 'deliveryjobs'],
      [DeliveryStopSchema, 'deliverystops'],
      [DeliveryParcelSchema, 'deliveryparcels'],
      [DeliveryEventSchema, 'deliveryevents'],
    ];
    for (const [schema, collection] of checks) {
      const expectedSpec = specs.find((spec) => spec.name === collection)!;
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
      }
      for (const expected of expectedSpec.indexes) {
        expect(actual.get(expected.name)).toEqual({ key: expected.key, unique: Boolean(expected.unique) });
      }
      expect(schema.get('collection')).toBe(collection);
    }
  });

  it('OutboxService.enqueue is session-aware, strict when requested, and idempotent via $setOnInsert/upsert', async () => {
    const stored = new Map<string, any>();
    const events = {
      updateOne: jest.fn(async (filter: any, update: any, options: any) => {
        if (options?.session?.id === 'fail') throw new Error('outbox failed');
        if (!stored.has(filter.eventId)) {
          stored.set(filter.eventId, { ...filter, ...update.$setOnInsert });
        }
        return { matchedCount: 1 };
      }),
    };
    const webhooks = { find: jest.fn(), updateOne: jest.fn() };
    const outbox = new OutboxService(events as any, webhooks as any);
    const event = { id: 'evt_job_1_2', type: 'job.state_changed', companyId: 'comp_a', payload: { jobId: 'job_1', seq: 2 } };
    await outbox.enqueue(event, { session: SESSION, strict: true });
    await outbox.enqueue(event, { session: SESSION, strict: true });
    expect(events.updateOne).toHaveBeenCalledTimes(2);
    expect(events.updateOne.mock.calls[0][2]).toEqual({ upsert: true, session: SESSION });
    expect(events.updateOne.mock.calls[0][1].$setOnInsert).toEqual(
      expect.objectContaining({
        eventId: 'evt_job_1_2',
        type: 'job.state_changed',
        companyId: 'comp_a',
        status: 'pending',
        attempts: 0,
      }),
    );
    // Retry with the same deterministic event id inserts only one row.
    expect(stored.size).toBe(1);
    // Strict mode surfaces errors so a transaction aborts; legacy fire-and-forget keeps swallowing.
    await expect(outbox.enqueue(event, { session: { id: 'fail' }, strict: true })).rejects.toThrow('outbox failed');
    await expect(outbox.enqueue(event, { session: { id: 'fail' } })).resolves.toBeUndefined();
  });

  it('outbox worker skeleton publishes a job.state_changed event once, backs off on failure and stays idempotent on retry', async () => {
    const originalFetch = global.fetch;
    const rows: any[] = [
      {
        _id: 'ob_1',
        eventId: 'evt_job_1_2',
        type: 'job.state_changed',
        companyId: 'comp_a',
        payload: { jobId: 'job_1', prevState: 'booked', nextState: 'searching_rider', seq: 2, ts: 1000 },
        status: 'pending',
        attempts: 0,
        availableAt: new Date(Date.now() - 5_000),
        createdAt: new Date(),
      },
    ];
    const events = {
      findOneAndUpdate: jest.fn(async (_filter: any, update: any) => {
        const now = new Date();
        const row = rows.find(
          (r) =>
            ['pending', 'failed'].includes(r.status) &&
            r.availableAt <= now &&
            (!r.lockedAt || r.lockedAt.getTime() < now.getTime() - 120_000),
        );
        if (!row) return null;
        row.lockedAt = update.$set.lockedAt;
        return { ...row };
      }),
      findOne: jest.fn((filter: any) => ({
        lean: async () => rows.find((r) => r.eventId === filter.eventId) ?? null,
      })),
      updateOne: jest.fn(async (filter: any, update: any) => {
        const row = rows.find((r) => r._id === filter._id || r.eventId === filter.eventId);
        if (!row) return { matchedCount: 0 };
        for (const [key, value] of Object.entries(update.$set ?? {})) row[key] = value;
        for (const [key, value] of Object.entries(update.$inc ?? {})) row[key] = Number(row[key] ?? 0) + Number(value);
        return { matchedCount: 1 };
      }),
    };
    const hook = { _id: 'hook_1', url: 'https://hooks.example.test/wheelhouse', secret: 'whsec_test' };
    const webhooks = {
      find: jest.fn(() => ({ lean: async () => [hook] })),
      updateOne: jest.fn(async () => ({ matchedCount: 1 })),
    };
    const outbox = new OutboxService(events as any, webhooks as any);
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue({ ok: true, status: 200 } as any) as any;
    try {
      // First attempt fails -> failed + backoff, same event id/body, attempts=1.
      const first = await outbox.processBatch(5);
      expect(first).toMatchObject({ processed: 1, published: 0, failed: 1 });
      expect(rows[0]).toMatchObject({ eventId: 'evt_job_1_2', status: 'failed', attempts: 1 });
      expect(rows[0].availableAt.getTime()).toBeGreaterThan(Date.now() + 1_000);
      const firstBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
      const firstSig = (global.fetch as jest.Mock).mock.calls[0][1].headers['x-wheelhouse-signature'];
      expect(firstBody).toEqual(
        expect.objectContaining({
          id: 'evt_job_1_2',
          type: 'job.state_changed',
          companyId: 'comp_a',
          payload: expect.objectContaining({ jobId: 'job_1', seq: 2 }),
        }),
      );

      // Backoff window: nothing is re-claimed.
      expect(await outbox.processBatch(5)).toMatchObject({ processed: 0, published: 0, failed: 0 });
      expect(global.fetch).toHaveBeenCalledTimes(1);

      // Retry after backoff succeeds with the exact same event id/body/signature,
      // and the row is published once (no duplicate outbox rows).
      rows[0].availableAt = new Date(Date.now() - 1_000);
      const retry = await outbox.processBatch(5);
      expect(retry).toMatchObject({ processed: 1, published: 1, failed: 0 });
      expect(rows[0]).toMatchObject({ eventId: 'evt_job_1_2', status: 'published', attempts: 1 });
      expect(rows).toHaveLength(1);
      const retryBody = JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body);
      const retrySig = (global.fetch as jest.Mock).mock.calls[1][1].headers['x-wheelhouse-signature'];
      expect(retryBody).toEqual(firstBody);
      expect(retrySig).toBe(firstSig);

      // Already published -> never delivered again.
      expect(await outbox.processBatch(5)).toMatchObject({ processed: 0, published: 0, failed: 0 });
      expect(global.fetch).toHaveBeenCalledTimes(2);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe('delivery job handover OTP initial delivery hook (Chunk 6.1)', () => {
  it('hands freshly generated pickup/drop OTPs to the OTP service without persisting raw codes', async () => {
    const deliverInitialOtps = jest.fn(async () => ({
      pickup: { stage: 'pickup', channel: 'sms', delivered: true },
      drop: { stage: 'drop', channel: 'sms', delivered: true },
    }));
    const h = harness({ handoverOtp: { deliverInitialOtps } });
    const created = await h.service.createJob({
      ...JOB_INPUT,
      env: { NODE_ENV: 'test', DELIVERY_DEV_JOB_OTP_CODE: '753951' },
    });
    expect(deliverInitialOtps).toHaveBeenCalledTimes(1);
    expect(deliverInitialOtps).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        jobId: 'job_1',
        pickupOtp: '753951',
        dropOtp: '753951',
        job: expect.objectContaining({ jobId: 'job_1', jobNumber: 'DEL-20261219-0001' }),
      }),
    );
    const persisted = h.jobs.docs[0];
    expect(persisted.pickupOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(persisted.dropOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(persisted.pickupOtpHash).not.toContain('753951');
    expect(JSON.stringify(persisted)).not.toContain('"753951"');
    expect(created.status).toBe('booked');
  });

  it('does not fail job creation when initial OTP delivery throws', async () => {
    const deliverInitialOtps = jest.fn(async () => {
      throw new Error('provider down');
    });
    const h = harness({ handoverOtp: { deliverInitialOtps } });
    const created = await h.service.createJob({ ...JOB_INPUT, jobId: 'job_2', jobNumber: 'DEL-20261219-0002' });
    expect(created.jobId).toBe('job_2');
    expect(h.jobs.docs).toHaveLength(1);
    expect(deliverInitialOtps).toHaveBeenCalledTimes(1);
  });
});
