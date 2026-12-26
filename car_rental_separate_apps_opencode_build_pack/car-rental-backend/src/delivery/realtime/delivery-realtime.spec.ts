import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DeliveryRealtimeAuthService } from './delivery-realtime-auth.service';
import { DeliveryRealtimeBufferService } from './delivery-realtime-buffer.service';
import { DeliveryRealtimeGateway } from './delivery-realtime.gateway';
import { DeliveryRealtimePubSubService } from './delivery-realtime-pubsub.service';
import { DeliveryRealtimeSequenceService } from './delivery-realtime-sequence.service';
import { DeliveryPresenceService } from './delivery-presence.service';
import {
  DELIVERY_REALTIME_CHANNEL,
  DELIVERY_REALTIME_EVENTS,
  ROOM_NAMES,
  canSubscribeToJob,
  canSubscribeToZone,
  jobRoom,
  normalizeDeliveryRealtimePrincipal,
  parseDeliveryRoom,
  resolveDeliveryRealtimeTiming,
  riderRoom,
  zoneRoom,
} from './delivery-realtime.types';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const TEST_SECRET = 'test-delivery-realtime-secret';

class FakeSocket {
  id: string;
  handshake: any;
  data: Record<string, any> = {};
  rooms = new Set<string>();
  connected = true;
  disconnected = false;
  disconnectCalls: any[] = [];
  emitted: Array<{ event: string; payload: any }> = [];
  listeners = new Map<string, Array<(...args: any[]) => any>>();

  constructor(id: string, handshake: any = {}) {
    this.id = id;
    this.handshake = handshake;
  }

  emit(event: string, payload?: any) {
    this.emitted.push({ event, payload });
    return true;
  }

  on(event: string, handler: (...args: any[]) => any) {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
    return this;
  }

  async join(room: string) {
    this.rooms.add(room);
  }

  async leave(room: string) {
    this.rooms.delete(room);
  }

  disconnect(close = false) {
    this.connected = false;
    this.disconnected = true;
    this.disconnectCalls.push(close);
  }

  events(name: string): any[] {
    return this.emitted.filter((entry) => entry.event === name).map((entry) => entry.payload);
  }

  async trigger(event: string, ...args: any[]) {
    for (const handler of this.listeners.get(event) ?? []) {
      await handler(...args);
    }
  }
}

function makeModel(rows: any[]) {
  return {
    rows,
    findOne: jest.fn((filter: Record<string, any>) => {
      const found =
        rows.find((row) =>
          Object.entries(filter ?? {}).every(([key, value]) => {
            const actual = key.includes('.')
              ? key.split('.').reduce((acc, part) => acc?.[part], row)
              : row[key];
            return String(actual) === String(value);
          }),
        ) ?? null;
      return { lean: async () => (found ? { ...found } : null) };
    }),
  };
}

const JOB_1 = {
  jobId: 'job_1',
  jobNumber: 'DEL-1',
  companyId: 'comp_a',
  status: 'rider_assigned',
  assignment: { assignmentId: 'asg_1', riderId: 'rider_1' },
  customerId: 'cust_1',
  customerUserId: 'user_cust_1',
  customerContact: { phone: '9876543210' },
};
const JOB_2 = {
  jobId: 'job_2',
  jobNumber: 'DEL-2',
  companyId: 'comp_a',
  status: 'rider_assigned',
  assignment: { assignmentId: 'asg_2', riderId: 'rider_2' },
  customerId: 'cust_2',
};
const JOB_3_FALLBACK = {
  jobId: 'job_3',
  jobNumber: 'DEL-3',
  companyId: 'comp_a',
  status: 'rider_assigned',
  assignment: {},
  customerId: 'cust_3',
};
const JOB_OTHER_TENANT = {
  jobId: 'job_other',
  jobNumber: 'DEL-OTHER',
  companyId: 'comp_b',
  status: 'rider_assigned',
  assignment: { assignmentId: 'asg_other', riderId: 'rider_other' },
  customerId: 'cust_other',
};

const ZONE_BLR = { zoneId: 'zone_blr', companyId: 'comp_a', name: 'Bengaluru Central' };
const ZONE_OTHER = { zoneId: 'zone_other', companyId: 'comp_b', name: 'Other Tenant Zone' };

const jwt = new JwtService();

function sign(payload: Record<string, any>, options: Record<string, any> = {}): string {
  return jwt.sign(payload, {
    secret: options.secret ?? TEST_SECRET,
    expiresIn: options.expiresIn ?? '1h',
  });
}

function tokenFor(role: 'rider1' | 'rider2' | 'rider3' | 'customer1' | 'customer2' | 'admin' | 'support' | 'adminB'): string {
  switch (role) {
    case 'rider1':
      return sign({ sub: 'rider_user_1', role: 'rider', riderId: 'rider_1', companyId: 'comp_a' });
    case 'rider2':
      return sign({ sub: 'rider_user_2', role: 'RIDER', riderId: 'rider_2', companyId: 'comp_a' });
    case 'rider3':
      return sign({ sub: 'rider_user_3', role: 'rider', riderId: 'rider_3', companyId: 'comp_a' });
    case 'customer1':
      return sign({
        sub: 'user_cust_1',
        role: 'CUSTOMER',
        customerId: 'cust_1',
        companyId: 'comp_a',
        phone: '9876543210',
      });
    case 'customer2':
      return sign({ sub: 'user_cust_2', role: 'customer', customerId: 'cust_2', companyId: 'comp_a' });
    case 'admin':
      return sign({ sub: 'admin_1', role: 'TENANT_ADMIN', companyId: 'comp_a', permissions: ['*'] });
    case 'support':
      return sign({ sub: 'support_1', role: 'SUPPORT_ENGINEER', companyId: 'comp_a', permissions: ['delivery.ops'] });
    case 'adminB':
      return sign({ sub: 'admin_b', role: 'TENANT_ADMIN', companyId: 'comp_b', permissions: ['*'] });
  }
}

const cleanupTasks: Array<() => Promise<void>> = [];
const originalEnv = {
  heartbeat: process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS,
  timeout: process.env.DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS,
};

afterEach(async () => {
  for (const task of cleanupTasks.splice(0).reverse()) {
    try {
      await task();
    } catch {
      /* ignore */
    }
  }
  jest.useRealTimers();
  if (originalEnv.heartbeat === undefined) delete process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS;
  else process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS = originalEnv.heartbeat;
  if (originalEnv.timeout === undefined) delete process.env.DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS;
  else process.env.DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS = originalEnv.timeout;
});

function makeHarness(
  data: {
    jobs?: any[];
    assignments?: any[];
    zones?: any[];
    sequences?: DeliveryRealtimeSequenceService;
    buffer?: DeliveryRealtimeBufferService;
  } = {},
) {
  const jobsModel = makeModel(data.jobs ?? [JOB_1, JOB_2, JOB_3_FALLBACK, JOB_OTHER_TENANT]);
  const assignmentsModel = makeModel(
    data.assignments ?? [
      {
        assignmentId: 'asg_3',
        companyId: 'comp_a',
        jobId: 'job_3',
        riderId: 'rider_3',
        isActive: true,
      },
    ],
  );
  const zonesModel = makeModel(data.zones ?? [ZONE_BLR, ZONE_OTHER]);
  const config = { get: (key: string) => (key === 'app.jwtAccessSecret' ? TEST_SECRET : undefined) } as unknown as ConfigService;
  const auth = new DeliveryRealtimeAuthService(new JwtService(), config);
  const sequences = data.sequences ?? new DeliveryRealtimeSequenceService(undefined);
  const pubsub = new DeliveryRealtimePubSubService(undefined);
  const buffer = data.buffer ?? new DeliveryRealtimeBufferService(undefined);
  const presence = new DeliveryPresenceService();
  const gateway = new DeliveryRealtimeGateway(
    auth,
    sequences,
    pubsub,
    presence,
    buffer,
    jobsModel as any,
    assignmentsModel as any,
    zonesModel as any,
  );
  cleanupTasks.push(async () => {
    await gateway.onModuleDestroy();
    await pubsub.onModuleDestroy();
  });
  return { gateway, auth, sequences, pubsub, buffer, presence, jobsModel, assignmentsModel, zonesModel };
}

function authSocket(id: string, token: string, mode: 'auth' | 'header' | 'cookie' = 'auth'): FakeSocket {
  if (mode === 'header') {
    return new FakeSocket(id, { auth: {}, headers: { authorization: `Bearer ${token}` } });
  }
  if (mode === 'cookie') {
    return new FakeSocket(id, { auth: {}, headers: { cookie: `wh_access=${encodeURIComponent(token)}` } });
  }
  return new FakeSocket(id, { auth: { token } });
}

// ---------------------------------------------------------------------------
// Pure principal normalization / room authorization / timing
// ---------------------------------------------------------------------------

describe('delivery realtime principals, rooms and timing helpers (Chunk 4.1)', () => {
  it('normalizes rider/customer/admin/support claims and rejects unknown or under-scoped claims', () => {
    expect(normalizeDeliveryRealtimePrincipal({ role: 'rider', riderId: 'r1', companyId: 'c1', sub: 'u1' })).toEqual({
      role: 'rider',
      companyId: 'c1',
      riderId: 'r1',
      userId: 'u1',
      roles: ['rider'],
    });
    expect(
      normalizeDeliveryRealtimePrincipal({ role: 'CUSTOMER', customerId: 'cust1', companyId: 'c1', phone: '9876543210' }),
    ).toMatchObject({ role: 'customer', companyId: 'c1', customerId: 'cust1', phone: '9876543210' });
    expect(
      normalizeDeliveryRealtimePrincipal({ role: 'TENANT_ADMIN', companyId: 'c1', sub: 'admin1', permissions: ['*'] }),
    ).toMatchObject({ role: 'admin', companyId: 'c1', userId: 'admin1', permissions: ['*'] });
    expect(
      normalizeDeliveryRealtimePrincipal({ role: 'SUPPORT_ENGINEER', companyId: 'c1', sub: 's1' }),
    ).toMatchObject({ role: 'support', companyId: 'c1', userId: 's1' });
    expect(
      normalizeDeliveryRealtimePrincipal({ sub: 'u9', companyId: 'c1', permissions: ['delivery.ops'] }),
    ).toMatchObject({ role: 'admin', companyId: 'c1' });

    for (const bad of [
      null,
      {},
      { role: 'rider', companyId: 'c1' },
      { role: 'customer', companyId: 'c1' },
      { role: 'rider', riderId: 'r1' },
      { role: 'unknown', companyId: 'c1' },
    ]) {
      expect(() => normalizeDeliveryRealtimePrincipal(bad as any)).toThrow(/AUTH_INVALID/);
    }
  });

  it('enforces job/zone room authorization by tenant, role and assignment', () => {
    const rider1 = normalizeDeliveryRealtimePrincipal({
      role: 'rider',
      riderId: 'rider_1',
      companyId: 'comp_a',
    });
    const rider2 = normalizeDeliveryRealtimePrincipal({
      role: 'rider',
      riderId: 'rider_2',
      companyId: 'comp_a',
    });
    const customer1 = normalizeDeliveryRealtimePrincipal({
      role: 'customer',
      customerId: 'cust_1',
      userId: 'user_cust_1',
      companyId: 'comp_a',
    });
    const customerOther = normalizeDeliveryRealtimePrincipal({
      role: 'customer',
      customerId: 'cust_9',
      companyId: 'comp_a',
    });
    const customerByUser = normalizeDeliveryRealtimePrincipal({
      role: 'customer',
      userId: 'user_cust_1',
      companyId: 'comp_a',
    });
    const admin = normalizeDeliveryRealtimePrincipal({
      role: 'TENANT_ADMIN',
      companyId: 'comp_a',
      permissions: ['*'],
    });
    const support = normalizeDeliveryRealtimePrincipal({ role: 'SUPPORT_ENGINEER', companyId: 'comp_a' });
    const adminB = normalizeDeliveryRealtimePrincipal({
      role: 'TENANT_ADMIN',
      companyId: 'comp_b',
      permissions: ['*'],
    });

    expect(canSubscribeToJob(rider1, JOB_1)).toBe(true);
    expect(canSubscribeToJob(rider2, JOB_1)).toBe(false);
    expect(canSubscribeToJob(rider1, JOB_2)).toBe(false);
    expect(canSubscribeToJob(rider3TokenPrincipal(), JOB_3_FALLBACK, 'rider_3')).toBe(true);
    expect(canSubscribeToJob(customer1, JOB_1)).toBe(true);
    expect(canSubscribeToJob(customerByUser, JOB_1)).toBe(true);
    expect(canSubscribeToJob(customerOther, JOB_1)).toBe(false);
    expect(canSubscribeToJob(admin, JOB_1)).toBe(true);
    expect(canSubscribeToJob(support, JOB_1)).toBe(true);
    expect(canSubscribeToJob(adminB, JOB_1)).toBe(false);
    expect(canSubscribeToJob(admin, JOB_OTHER_TENANT)).toBe(false);
    expect(canSubscribeToZone(admin)).toBe(true);
    expect(canSubscribeToZone(support)).toBe(true);
    expect(canSubscribeToZone(rider1)).toBe(false);
    expect(canSubscribeToZone(customer1)).toBe(false);

    expect(jobRoom('job_1')).toBe('job:job_1');
    expect(riderRoom('rider_1')).toBe('rider:rider_1');
    expect(zoneRoom('zone_blr')).toBe('zone:zone_blr');
    expect(parseDeliveryRoom('job:job_1')).toEqual({ type: 'job', id: 'job_1' });
    expect(parseDeliveryRoom('rider:r1')).toEqual({ type: 'rider', id: 'r1' });
    expect(parseDeliveryRoom('zone:z1')).toEqual({ type: 'zone', id: 'z1' });
    expect(parseDeliveryRoom('company:comp_a')).toBeNull();
    expect(parseDeliveryRoom('job:')).toBeNull();
    expect(() => jobRoom('')).toThrow();
  });

  it('resolves heartbeat/presence timing defaults, env overrides and clamps', () => {
    expect(resolveDeliveryRealtimeTiming({})).toEqual({
      heartbeatIntervalMs: 15_000,
      presenceTimeoutMs: 45_000,
    });
    expect(
      resolveDeliveryRealtimeTiming({
        DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS: '20000',
        DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS: '60000',
      }),
    ).toEqual({ heartbeatIntervalMs: 20_000, presenceTimeoutMs: 60_000 });
    expect(resolveDeliveryRealtimeTiming({ DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS: '1' })).toEqual({
      heartbeatIntervalMs: 1_000,
      presenceTimeoutMs: 45_000,
    });
    expect(resolveDeliveryRealtimeTiming({ DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS: '999999' })).toEqual({
      heartbeatIntervalMs: 60_000,
      presenceTimeoutMs: 61_000,
    });
    expect(
      resolveDeliveryRealtimeTiming({
        DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS: '20000',
        DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS: '5000',
      }),
    ).toEqual({ heartbeatIntervalMs: 20_000, presenceTimeoutMs: 21_000 });
    expect(resolveDeliveryRealtimeTiming({ DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS: '999999' })).toEqual({
      heartbeatIntervalMs: 15_000,
      presenceTimeoutMs: 300_000,
    });
  });
});

function rider3TokenPrincipal() {
  return normalizeDeliveryRealtimePrincipal({
    role: 'rider',
    riderId: 'rider_3',
    companyId: 'comp_a',
  });
}

// ---------------------------------------------------------------------------
// Handshake auth + ready + heartbeat + disconnect / stale presence
// ---------------------------------------------------------------------------

describe('delivery realtime gateway auth handshake, presence and disconnect (Chunk 4.1)', () => {
  it('rejects missing/invalid/expired/under-scoped tokens with clean disconnect', async () => {
    const h = makeHarness();
    await h.gateway.onModuleInit();

    const missing = new FakeSocket('s_missing', { auth: {}, headers: {} });
    await h.gateway.handleConnection(missing as any);
    expect(missing.disconnected).toBe(true);
    expect(missing.events(DELIVERY_REALTIME_EVENTS.error)[0]).toMatchObject({ code: 'AUTH_REQUIRED' });

    const bad = authSocket('s_bad', sign({ sub: 'x', role: 'rider', riderId: 'r1', companyId: 'c1' }, { secret: 'wrong' }));
    await h.gateway.handleConnection(bad as any);
    expect(bad.disconnected).toBe(true);
    expect(bad.events(DELIVERY_REALTIME_EVENTS.error)[0]).toMatchObject({ code: 'AUTH_INVALID' });

    const expired = authSocket('s_expired', sign({ role: 'rider', riderId: 'r1', companyId: 'c1' }, { expiresIn: '-1s' }));
    await h.gateway.handleConnection(expired as any);
    expect(expired.disconnected).toBe(true);
    expect(expired.events(DELIVERY_REALTIME_EVENTS.error)[0]).toMatchObject({ code: 'AUTH_TOKEN_EXPIRED' });

    const noCompany = authSocket('s_nocompany', sign({ role: 'rider', riderId: 'r1' }));
    await h.gateway.handleConnection(noCompany as any);
    expect(noCompany.disconnected).toBe(true);
    expect(noCompany.events(DELIVERY_REALTIME_EVENTS.error)[0]).toMatchObject({ code: 'AUTH_INVALID' });

    const noRole = authSocket('s_norole', sign({ sub: 'u1', companyId: 'comp_a' }));
    await h.gateway.handleConnection(noRole as any);
    expect(noRole.disconnected).toBe(true);
    expect(noRole.events(DELIVERY_REALTIME_EVENTS.error)[0]).toMatchObject({ code: 'AUTH_INVALID' });

    expect(h.gateway.listPresence()).toEqual([]);
    expect(h.gateway.getLocalSocketIds()).toEqual([]);
  });

  it('authenticates rider/admin/customer via auth token, bearer header and cookie; joins private rider room and emits ready', async () => {
    const h = makeHarness();
    await h.gateway.onModuleInit();

    const rider = authSocket('s_rider', tokenFor('rider1'), 'auth');
    await h.gateway.handleConnection(rider as any);
    expect(rider.disconnected).toBe(false);
    expect(rider.rooms.has('rider:rider_1')).toBe(true);
    expect(rider.events(DELIVERY_REALTIME_EVENTS.ready)).toEqual([
      expect.objectContaining({
        ok: true,
        socketId: 's_rider',
        role: 'rider',
        companyId: 'comp_a',
        riderId: 'rider_1',
        rooms: ['rider:rider_1'],
        heartbeatIntervalMs: 15_000,
        presenceTimeoutMs: 45_000,
      }),
    ]);
    expect(h.gateway.getPresence('s_rider')).toMatchObject({
      socketId: 's_rider',
      rooms: ['rider:rider_1'],
      principal: expect.objectContaining({ role: 'rider', riderId: 'rider_1', companyId: 'comp_a' }),
    });

    const admin = authSocket('s_admin', tokenFor('admin'), 'header');
    await h.gateway.handleConnection(admin as any);
    expect(admin.disconnected).toBe(false);
    expect(admin.events(DELIVERY_REALTIME_EVENTS.ready)[0]).toMatchObject({ role: 'admin', companyId: 'comp_a' });

    const customer = authSocket('s_customer', tokenFor('customer1'), 'cookie');
    await h.gateway.handleConnection(customer as any);
    expect(customer.disconnected).toBe(false);
    expect(customer.events(DELIVERY_REALTIME_EVENTS.ready)[0]).toMatchObject({
      role: 'customer',
      customerId: 'cust_1',
    });
    expect(h.gateway.listPresence()).toHaveLength(3);
  });

  it('heartbeats update presence, acks timing and flag stale/out-of-order client seq packets', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(T0);
    const h = makeHarness();
    await h.gateway.onModuleInit();
    const socket = authSocket('s_hb', tokenFor('rider1'));
    await h.gateway.handleConnection(socket as any);

    const previous = h.gateway.getPresence('s_hb')!;
    expect(previous.connectedAt).toEqual(T0);
    expect(previous.lastHeartbeatAt).toEqual(T0);

    jest.setSystemTime(new Date(T0.getTime() + 10_000));
    const ack1 = h.gateway.handlePresenceHeartbeat(socket as any, { seq: 1 });
    expect(ack1).toMatchObject({
      ok: true,
      socketId: 's_hb',
      ts: new Date(T0.getTime() + 10_000).toISOString(),
      nextHeartbeatMs: 15_000,
      stalePacket: false,
      lastHeartbeatAt: new Date(T0.getTime() + 10_000).toISOString(),
    });
    expect(socket.events(DELIVERY_REALTIME_EVENTS.presenceAck)).toEqual([ack1]);
    expect(h.gateway.getPresence('s_hb')!.lastHeartbeatAt).toEqual(new Date(T0.getTime() + 10_000));

    // Out-of-order seq (2 -> 1) is dropped/flagged but heartbeat still accepted.
    expect(h.gateway.handlePresenceHeartbeat(socket as any, { seq: 2 }).stalePacket).toBe(false);
    const stale = h.gateway.handlePresenceHeartbeat(socket as any, { seq: 1 });
    expect(stale).toMatchObject({ ok: true, stalePacket: true });

    // Ack callback receives the same object.
    const ackCb = jest.fn();
    h.gateway.handlePresenceHeartbeat(socket as any, { seq: 3 }, ackCb);
    expect(ackCb).toHaveBeenCalledWith(expect.objectContaining({ ok: true, stalePacket: false }));
  });

  it('sweeps stale presence at timeout, disconnects stale socket and emits offline presence to job rooms', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(T0);
    const h = makeHarness();
    await h.gateway.onModuleInit();
    const rider = authSocket('s_rider', tokenFor('rider1'));
    const customer = authSocket('s_customer', tokenFor('customer1'));
    await h.gateway.handleConnection(rider as any);
    await h.gateway.handleConnection(customer as any);
    await h.gateway.handleJobSubscribe(rider as any, { jobId: 'job_1' });
    await h.gateway.handleJobSubscribe(customer as any, { jobId: 'job_1' });

    // At +30s customer heartbeats; rider is silent.
    jest.setSystemTime(new Date(T0.getTime() + 30_000));
    h.gateway.handlePresenceHeartbeat(customer as any, {});
    expect(h.gateway.getPresence('s_rider')!.lastHeartbeatAt).toEqual(T0);

    // At +44.999s rider still inside timeout.
    jest.setSystemTime(new Date(T0.getTime() + 44_999));
    expect(await h.gateway.sweepStalePresence()).toEqual([]);
    expect(rider.disconnected).toBe(false);

    // At +45s rider is stale -> timeout event + disconnect + presence removed; customer stays.
    jest.setSystemTime(new Date(T0.getTime() + 45_000));
    const stale = await h.gateway.sweepStalePresence();
    expect(stale.map((entry) => entry.socketId)).toEqual(['s_rider']);
    expect(rider.disconnected).toBe(true);
    expect(rider.events(DELIVERY_REALTIME_EVENTS.presenceTimeout)[0]).toMatchObject({
      code: 'PRESENCE_TIMEOUT',
      socketId: 's_rider',
    });
    expect(h.gateway.getPresence('s_rider')).toBeNull();
    expect(h.gateway.getLocalSocketIds()).toEqual(['s_customer']);
    expect(h.gateway.getPresence('s_customer')).not.toBeNull();
    // Remaining job-room participant sees a sequenced presence offline event once.
    const offline = customer.events(DELIVERY_REALTIME_EVENTS.presenceOffline);
    expect(offline).toHaveLength(1);
    expect(offline[0]).toMatchObject({
      v: 1,
      type: 'presence:offline',
      room: 'job:job_1',
      stream: { type: 'job', id: 'job_1' },
      seq: expect.any(Number),
      data: expect.objectContaining({
        socketId: 's_rider',
        riderId: 'rider_1',
        status: 'OFFLINE',
        reason: 'heartbeat_timeout',
      }),
    });
    expect(rider.events(DELIVERY_REALTIME_EVENTS.presenceOffline)).toHaveLength(0);
  });

  it('handleDisconnect removes presence/socket and notifies job-room peers that the rider went offline', async () => {
    const h = makeHarness();
    await h.gateway.onModuleInit();
    const rider = authSocket('s_rider', tokenFor('rider1'));
    const customer = authSocket('s_customer', tokenFor('customer1'));
    await h.gateway.handleConnection(rider as any);
    await h.gateway.handleConnection(customer as any);
    await h.gateway.handleJobSubscribe(rider as any, { jobId: 'job_1' });
    await h.gateway.handleJobSubscribe(customer as any, { jobId: 'job_1' });

    await h.gateway.handleDisconnect(rider as any);
    expect(h.gateway.getPresence('s_rider')).toBeNull();
    expect(h.gateway.getLocalSocketIds()).toEqual(['s_customer']);
    const offline = customer.events(DELIVERY_REALTIME_EVENTS.presenceOffline);
    expect(offline).toHaveLength(1);
    expect(offline[0]).toMatchObject({
      type: 'presence:offline',
      room: 'job:job_1',
      data: expect.objectContaining({ riderId: 'rider_1', reason: 'disconnect' }),
    });
    // Idempotent double disconnect does not republish.
    await h.gateway.handleDisconnect(rider as any);
    expect(customer.events(DELIVERY_REALTIME_EVENTS.presenceOffline)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Room isolation
// ---------------------------------------------------------------------------

describe('delivery realtime gateway room isolation (Chunk 4.1)', () => {
  it('enforces job room membership by tenant, assigned rider, customer identity and ops role', async () => {
    const h = makeHarness();
    await h.gateway.onModuleInit();
    const rider1 = authSocket('s_rider1', tokenFor('rider1'));
    const rider2 = authSocket('s_rider2', tokenFor('rider2'));
    const rider3 = authSocket('s_rider3', tokenFor('rider3'));
    const customer1 = authSocket('s_cust1', tokenFor('customer1'));
    const customer2 = authSocket('s_cust2', tokenFor('customer2'));
    const admin = authSocket('s_admin', tokenFor('admin'));
    const support = authSocket('s_support', tokenFor('support'));
    const adminB = authSocket('s_admin_b', tokenFor('adminB'));
    const sockets = [rider1, rider2, rider3, customer1, customer2, admin, support, adminB];
    for (const socket of sockets) await h.gateway.handleConnection(socket as any);

    // Assigned rider + matching customer + same-tenant admin/support allowed.
    expect(await h.gateway.handleJobSubscribe(rider1 as any, { jobId: 'job_1' })).toMatchObject({
      ok: true,
      room: 'job:job_1',
    });
    expect(rider1.rooms.has('job:job_1')).toBe(true);
    expect((await h.gateway.handleJobSubscribe(customer1 as any, { jobId: 'job_1' })).ok).toBe(true);
    expect(customer1.rooms.has('job:job_1')).toBe(true);
    expect((await h.gateway.handleJobSubscribe(admin as any, { jobId: 'job_1' })).ok).toBe(true);
    expect(admin.rooms.has('job:job_1')).toBe(true);
    expect((await h.gateway.handleJobSubscribe(support as any, { jobId: 'job_1' })).ok).toBe(true);
    expect(support.rooms.has('job:job_1')).toBe(true);

    // Unassigned rider, other customer and other-tenant admin/customer denied.
    const rider2Denied = await h.gateway.handleJobSubscribe(rider2 as any, { jobId: 'job_1' });
    expect(rider2Denied).toMatchObject({ ok: false, code: 'ROOM_FORBIDDEN' });
    expect(rider2.rooms.has('job:job_1')).toBe(false);
    expect(rider2.events(DELIVERY_REALTIME_EVENTS.roomError).at(-1)).toMatchObject({
      code: 'ROOM_FORBIDDEN',
      jobId: 'job_1',
    });

    const customer2Denied = await h.gateway.handleJobSubscribe(customer2 as any, { jobId: 'job_1' });
    expect(customer2Denied).toMatchObject({ ok: false, code: 'ROOM_FORBIDDEN' });
    expect(customer2.rooms.has('job:job_1')).toBe(false);

    const adminOtherDenied = await h.gateway.handleJobSubscribe(adminB as any, { jobId: 'job_1' });
    expect(adminOtherDenied).toMatchObject({ ok: false, code: 'JOB_NOT_FOUND' });
    expect(adminB.rooms.has('job:job_1')).toBe(false);

    // Other-tenant job not reachable even when rider/customer IDs collide.
    const crossRider = await h.gateway.handleJobSubscribe(rider1 as any, { jobId: 'job_other' });
    expect(crossRider).toMatchObject({ ok: false, code: 'JOB_NOT_FOUND' });
    const crossCustomer = await h.gateway.handleJobSubscribe(customer1 as any, { jobId: 'job_other' });
    expect(crossCustomer).toMatchObject({ ok: false, code: 'JOB_NOT_FOUND' });

    // Active-assignment fallback authorizes assigned rider when job snapshot lacks riderId.
    expect((await h.gateway.handleJobSubscribe(rider3 as any, { jobId: 'job_3' })).ok).toBe(true);
    expect(rider3.rooms.has('job:job_3')).toBe(true);
    expect(h.assignmentsModel.findOne).toHaveBeenCalledWith({
      companyId: 'comp_a',
      jobId: 'job_3',
      isActive: true,
    });

    // Invalid payload & unsubscribe.
    expect(await h.gateway.handleJobSubscribe(rider1 as any, { jobId: '' })).toMatchObject({
      ok: false,
      code: 'INVALID_JOB_ID',
    });
    const left = await h.gateway.handleJobUnsubscribe(rider1 as any, { jobId: 'job_1' });
    expect(left).toMatchObject({ ok: true, room: 'job:job_1' });
    expect(rider1.rooms.has('job:job_1')).toBe(false);
    expect(h.gateway.getPresence('s_rider1')!.rooms).toEqual(['rider:rider_1']);
  });

  it('restricts zone rooms to verified admin/support zones of the same tenant', async () => {
    const h = makeHarness();
    await h.gateway.onModuleInit();
    const rider = authSocket('s_rider', tokenFor('rider1'));
    const customer = authSocket('s_customer', tokenFor('customer1'));
    const admin = authSocket('s_admin', tokenFor('admin'));
    const adminB = authSocket('s_admin_b', tokenFor('adminB'));
    for (const socket of [rider, customer, admin, adminB]) await h.gateway.handleConnection(socket as any);

    expect(await h.gateway.handleZoneSubscribe(rider as any, { zoneId: 'zone_blr' })).toMatchObject({
      ok: false,
      code: 'ROOM_FORBIDDEN',
    });
    expect(await h.gateway.handleZoneSubscribe(customer as any, { zoneId: 'zone_blr' })).toMatchObject({
      ok: false,
      code: 'ROOM_FORBIDDEN',
    });
    expect(rider.rooms.has('zone:zone_blr')).toBe(false);

    expect(await h.gateway.handleZoneSubscribe(admin as any, { zoneId: 'zone_blr' })).toMatchObject({
      ok: true,
      room: 'zone:zone_blr',
    });
    expect(admin.rooms.has('zone:zone_blr')).toBe(true);
    expect(h.zonesModel.findOne).toHaveBeenCalledWith({ companyId: 'comp_a', zoneId: 'zone_blr' });

    // Admin of comp_b cannot join comp_a zone or a nonexistent zone; can join own zone.
    expect(await h.gateway.handleZoneSubscribe(adminB as any, { zoneId: 'zone_blr' })).toMatchObject({
      ok: false,
      code: 'ZONE_NOT_FOUND',
    });
    expect(await h.gateway.handleZoneSubscribe(admin as any, { zoneId: 'zone_other' })).toMatchObject({
      ok: false,
      code: 'ZONE_NOT_FOUND',
    });
    expect(adminB.rooms.has('zone:zone_blr')).toBe(false);
    expect(await h.gateway.handleZoneSubscribe(adminB as any, { zoneId: 'zone_other' })).toMatchObject({
      ok: true,
      room: 'zone:zone_other',
    });
    expect(adminB.rooms.has('zone:zone_other')).toBe(true);

    expect(await h.gateway.handleZoneUnsubscribe(admin as any, { zoneId: 'zone_blr' })).toMatchObject({
      ok: true,
      room: 'zone:zone_blr',
    });
    expect(admin.rooms.has('zone:zone_blr')).toBe(false);
    expect(await h.gateway.handleZoneSubscribe(admin as any, {})).toMatchObject({
      ok: false,
      code: 'INVALID_ZONE_ID',
    });
  });
});

// ---------------------------------------------------------------------------
// Sequence + Redis/memory pubsub adapter + multi-instance once delivery
// ---------------------------------------------------------------------------

describe('delivery realtime sequence + pubsub multi-instance simulation (Chunk 4.1)', () => {
  it('allocates monotonic per-stream sequences in memory and via Redis INCR when available', async () => {
    const memory = new DeliveryRealtimeSequenceService(undefined);
    expect(await memory.next('job', 'job_1')).toBe(1);
    expect(await memory.next('job', 'job_1')).toBe(2);
    expect(await memory.next('rider', 'rider_1')).toBe(1);
    expect(await memory.next('job', 'job_2')).toBe(1);
    expect(memory.peekMemory('job', 'job_1')).toBe(2);

    const client = { incr: jest.fn(async (key: string) => (key === 'delivery:rt:seq:job:job_9' ? 41 : 1)) };
    const redis = { getClient: () => client };
    const redisBacked = new DeliveryRealtimeSequenceService(redis as any);
    expect(await redisBacked.next('job', 'job_9')).toBe(41);
    expect(client.incr).toHaveBeenCalledWith('delivery:rt:seq:job:job_9');
    expect(redisBacked.sequenceKey('zone', 'zone_blr')).toBe('delivery:rt:seq:zone:zone_blr');
    expect(() => redisBacked.sequenceKey('' as any, 'x')).toThrow();
    expect(() => redisBacked.sequenceKey('job', '')).toThrow();
  });

  it('delivers each published sequenced event exactly once per socket across two gateway instances (Redis Pub/Sub memory fallback)', async () => {
    const sharedSequences = new DeliveryRealtimeSequenceService(undefined);
    const hA = makeHarness({ sequences: sharedSequences });
    const hB = makeHarness({ sequences: sharedSequences });
    await hA.gateway.onModuleInit();
    await hB.gateway.onModuleInit();

    const customerOnA = authSocket('s_cust_a', tokenFor('customer1'));
    const customerOnB = authSocket('s_cust_b', tokenFor('customer1'));
    const riderOnA = authSocket('s_rider_a', tokenFor('rider1'));
    const customer2OnB = authSocket('s_cust2_b', tokenFor('customer2'));
    const adminOnB = authSocket('s_admin_b', tokenFor('admin'));
    for (const socket of [customerOnA, riderOnA]) await hA.gateway.handleConnection(socket as any);
    for (const socket of [customerOnB, customer2OnB, adminOnB]) await hB.gateway.handleConnection(socket as any);

    // Join the same job room on both instances; plus another job and admin zone.
    await hA.gateway.handleJobSubscribe(customerOnA as any, { jobId: 'job_1' });
    await hB.gateway.handleJobSubscribe(customerOnB as any, { jobId: 'job_1' });
    await hA.gateway.handleJobSubscribe(riderOnA as any, { jobId: 'job_1' });
    await hB.gateway.handleJobSubscribe(customer2OnB as any, { jobId: 'job_2' });
    await hB.gateway.handleZoneSubscribe(adminOnB as any, { zoneId: 'zone_blr' });

    // Publish from instance A; both instances receive via pubsub and emit to local room members only.
    const env1 = await hA.gateway.publishToJob('job_1', 'job:state_changed', {
      jobId: 'job_1',
      prevState: 'searching_rider',
      nextState: 'rider_assigned',
    });
    expect(env1).toMatchObject({
      v: 1,
      type: 'job:state_changed',
      room: 'job:job_1',
      stream: { type: 'job', id: 'job_1' },
      seq: 1,
      data: { jobId: 'job_1', prevState: 'searching_rider', nextState: 'rider_assigned' },
    });
    expect(env1.id).toMatch(/^drt_/);
    expect(new Date(env1.ts).getTime()).toBeGreaterThan(0);

    for (const socket of [customerOnA, customerOnB, riderOnA]) {
      const events = socket.events('job:state_changed');
      expect(events).toHaveLength(1);
      expect(events[0]).toEqual(env1);
    }
    expect(customer2OnB.events('job:state_changed')).toHaveLength(0);
    expect(adminOnB.events('job:state_changed')).toHaveLength(0);

    // Second event from instance B increments sequence; each job-1 socket receives it once.
    const env2 = await hB.gateway.publishToJob('job_1', 'job:offer_closed', {
      offerId: 'off_1',
      reason: 'accepted',
    });
    expect(env2.seq).toBe(2);
    for (const socket of [customerOnA, customerOnB, riderOnA]) {
      expect(socket.events('job:offer_closed')).toHaveLength(1);
      expect(socket.events('job:offer_closed')[0]).toEqual(env2);
    }

    // Rider private room event reaches rider socket on another instance once; others unaffected.
    const riderEnv = await hB.gateway.publishToRider('rider_1', 'job:offer', {
      offerId: 'off_2',
      jobId: 'job_2',
      earnings: 88.5,
    });
    expect(riderEnv).toMatchObject({
      room: 'rider:rider_1',
      stream: { type: 'rider', id: 'rider_1' },
      seq: 1,
      type: 'job:offer',
    });
    expect(riderOnA.events('job:offer')).toEqual([riderEnv]);
    expect(customerOnA.events('job:offer')).toHaveLength(0);
    expect(customerOnB.events('job:offer')).toHaveLength(0);

    // Zone event reaches only the admin in zone room once; seq independent per stream.
    const zoneEnv = await hA.gateway.publishToZone('zone_blr', 'zone:heatmap', {
      zoneId: 'zone_blr',
      demand: 3,
    });
    expect(zoneEnv).toMatchObject({
      room: 'zone:zone_blr',
      stream: { type: 'zone', id: 'zone_blr' },
      seq: 1,
      type: 'zone:heatmap',
    });
    expect(adminOnB.events('zone:heatmap')).toEqual([zoneEnv]);
    expect(customerOnA.events('zone:heatmap')).toHaveLength(0);
    expect(riderOnA.events('zone:heatmap')).toHaveLength(0);

    // Unknown room/event validation.
    await expect(hA.gateway.publishToRoom('company:comp_a', 'job:state_changed', {})).rejects.toThrow();
    await expect(hA.gateway.publishToJob('job_1', '', {})).rejects.toThrow();
  });

  it('fans out by room index at scale: 1000 sockets / 100 jobs receive only their own events', async () => {
    const jobs = Array.from({ length: 100 }, (_, index) => ({
      jobId: `job_scale_${index}`,
      jobNumber: `DEL-SCALE-${index}`,
      companyId: 'comp_a',
      status: 'en_route_pickup',
      assignment: { assignmentId: `asg_scale_${index}`, riderId: 'rider_1' },
      customerId: 'cust_1',
    }));
    const h = makeHarness({ jobs });
    await h.gateway.onModuleInit();
    const adminToken = tokenFor('admin');
    const sockets: FakeSocket[] = [];
    const startedAt = Date.now();
    const perJob = 10;
    for (let jobIndex = 0; jobIndex < 100; jobIndex += 1) {
      for (let member = 0; member < perJob; member += 1) {
        const socket = authSocket(`s_scale_${jobIndex}_${member}`, adminToken);
        sockets.push(socket);
        await h.gateway.handleConnection(socket as any);
        await h.gateway.handleJobSubscribe(socket as any, { jobId: `job_scale_${jobIndex}` });
      }
    }
    expect(h.gateway.getRoomMemberCount('job:job_scale_0')).toBe(perJob);
    expect(h.gateway.getRoomMemberCount('job:job_scale_99')).toBe(perJob);
    expect(h.gateway.getLocalSocketIds()).toHaveLength(1000);

    const publishStartedAt = Date.now();
    for (let jobIndex = 0; jobIndex < 100; jobIndex += 1) {
      await h.gateway.publishToJob(`job_scale_${jobIndex}`, 'tracking:updated', {
        jobId: `job_scale_${jobIndex}`,
        status: 'en_route_pickup',
        tracking: { status: 'en_route_pickup' },
      });
    }
    const publishMs = Date.now() - publishStartedAt;
    // In-process fake emit is cheap; bound is a regression guard against
    // accidental O(all-sockets) scans or quadratic fan-out.
    expect(publishMs).toBeLessThan(5_000);
    for (let jobIndex = 0; jobIndex < 100; jobIndex += 1) {
      for (let member = 0; member < perJob; member += 1) {
        const socket = sockets[jobIndex * perJob + member];
        const events = socket.events('tracking:updated');
        expect(events).toHaveLength(1);
        expect(events[0].data.jobId).toBe(`job_scale_${jobIndex}`);
        expect(events[0].seq).toBe(1);
      }
    }

    // Unsubscribe/disconnect remove room-index entries so later events skip them.
    const leaving = sockets[0];
    await h.gateway.handleJobUnsubscribe(leaving as any, { jobId: 'job_scale_0' });
    expect(h.gateway.getRoomMemberCount('job:job_scale_0')).toBe(perJob - 1);
    const disconnected = sockets[1];
    await h.gateway.handleDisconnect(disconnected as any);
    expect(h.gateway.getRoomMemberCount('job:job_scale_0')).toBe(perJob - 2);
    await h.gateway.publishToJob('job_scale_0', 'tracking:updated', { jobId: 'job_scale_0' });
    expect(leaving.events('tracking:updated')).toHaveLength(1);
    expect(disconnected.events('tracking:updated')).toHaveLength(1);
    expect(sockets[2].events('tracking:updated')).toHaveLength(2);
    expect(Date.now() - startedAt).toBeLessThan(30_000);
  });

  it('bounds in-memory sequence streams while preserving monotonic counters for retained streams', async () => {
    const memory = new DeliveryRealtimeSequenceService(undefined);
    for (let index = 0; index < 10_005; index += 1) {
      await memory.next('job', `job_seq_${index}`);
    }
    expect(memory.peekMemory('job', 'job_seq_0')).toBe(0);
    expect(memory.peekMemory('job', 'job_seq_10004')).toBe(1);
    expect(await memory.next('job', 'job_seq_10004')).toBe(2);
  });

  it('supports pubsub subscribe/unsubscribe semantics on the shared channel', async () => {
    const pubsubA = new DeliveryRealtimePubSubService(undefined);
    const pubsubB = new DeliveryRealtimePubSubService(undefined);
    cleanupTasks.push(async () => {
      await pubsubA.onModuleDestroy();
      await pubsubB.onModuleDestroy();
    });
    const seenA: any[] = [];
    const seenB: any[] = [];
    const unsubA = await pubsubA.subscribe(DELIVERY_REALTIME_CHANNEL, (message) => {
      seenA.push(message);
    });
    await pubsubB.subscribe(DELIVERY_REALTIME_CHANNEL, (message) => {
      seenB.push(message);
    });
    await pubsubA.publish(DELIVERY_REALTIME_CHANNEL, { room: 'job:job_1', event: 'x', envelope: { seq: 1 } });
    expect(seenA).toEqual([{ room: 'job:job_1', event: 'x', envelope: { seq: 1 } }]);
    expect(seenB).toEqual([{ room: 'job:job_1', event: 'x', envelope: { seq: 1 } }]);
    await unsubA();
    await pubsubA.publish(DELIVERY_REALTIME_CHANNEL, { room: 'job:job_1', event: 'y', envelope: { seq: 2 } });
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(2);
    await pubsubB.publish(DELIVERY_REALTIME_CHANNEL, {});
  });
});
