import { RidesRealtimeGateway } from './rides-realtime.gateway';
import { RidesRealtimePubSubService } from './rides-realtime-pubsub.service';
import { rideRealtimeChannel, zoneRealtimeChannel } from './rides-realtime-pubsub.rules';

const ENV_KEYS = [
  'RIDES_ENABLED',
  'RIDES_REALTIME_PUBSUB_ENABLED',
  'RIDES_REALTIME_FALLBACK_POLL_MS',
  'RIDES_REALTIME_POLL_INTERVAL_MS',
] as const;
const ORIGINAL_ENV: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) ORIGINAL_ENV[key] = process.env[key];

beforeEach(() => {
  process.env.RIDES_ENABLED = 'true';
  process.env.NODE_ENV = 'test';
  delete process.env.RIDES_REALTIME_PUBSUB_ENABLED;
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
});

function fakeSocket(id: string) {
  const handlers = new Map<string, (...args: any[]) => any>();
  const emitted: Array<{ event: string; payload: any }> = [];
  const rooms = new Set<string>();
  const socket: any = {
    id,
    connected: true,
    data: {},
    emitted,
    handlers,
    rooms,
    handshake: { auth: { token: 'token' }, headers: {} },
    on(event: string, handler: (...args: any[]) => any) {
      handlers.set(event, handler);
      return socket;
    },
    emit(event: string, payload: any) {
      emitted.push({ event, payload });
      return socket;
    },
    async join(room: string) {
      rooms.add(room);
    },
    async leave(room: string) {
      rooms.delete(room);
    },
    disconnect() {
      socket.connected = false;
    },
    fire(event: string, ...args: any[]) {
      return handlers.get(event)?.(...args);
    },
  };
  return socket;
}

function emittedOf(socket: any, event: string) {
  return socket.emitted
    .filter((entry: any) => entry.event === event)
    .map((entry: any) => entry.payload);
}

function rideRow(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_a',
    customerUserId: 'user_cust_a',
    zoneId: 'zone_a',
    status: 'in_progress',
    assignment: { riderId: 'rider_a', isActive: true },
    eventSequence: 1,
    events: [
      {
        seq: 1,
        rideId: 'rd_1',
        type: 'ride.created',
        data: { status: 'searching_driver' },
        sentAt: '2026-12-21T10:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

function fakeModel(rows: any[]) {
  return {
    findOne(filter: Record<string, any>) {
      const match = rows.find((row) =>
        Object.entries(filter).every(([key, value]) => row[key] === value),
      );
      return { lean: async () => match ?? null };
    },
  };
}

function appendEvent(row: any, seq: number, to = 'arrived_drop', at = '2026-12-21T10:00:00.000Z') {
  row.events.push({
    seq,
    rideId: row.rideId,
    type: 'ride.state_changed',
    data: { from: 'in_progress', to, status: to },
    sentAt: at,
  });
  row.eventSequence = seq;
}

const CUSTOMER = {
  role: 'customer',
  companyId: 'comp_a',
  customerId: 'cust_a',
  userId: 'user_cust_a',
};
const ADMIN = {
  role: 'admin',
  companyId: 'comp_a',
  userId: 'admin_a',
  permissions: ['*'],
};
const OTHER_TENANT_ADMIN = {
  role: 'admin',
  companyId: 'comp_b',
  userId: 'admin_b',
  permissions: ['*'],
};

function makePod(rows: any[], principal: any = CUSTOMER) {
  const auth = { authenticate: jest.fn(async () => principal) };
  const rides = fakeModel(rows);
  const assignments = fakeModel([
    { companyId: 'comp_a', rideId: 'rd_1', riderId: 'rider_a', isActive: true },
  ]);
  const pubsub = new RidesRealtimePubSubService(undefined);
  const gateway = new RidesRealtimeGateway(
    auth as any,
    rides as any,
    assignments as any,
    { pollIntervalMs: 60_000 },
    pubsub,
  );
  return { gateway, pubsub, auth };
}

async function connect(gateway: RidesRealtimeGateway, socket: any, token = 'token') {
  socket.handshake = { auth: { token }, headers: {} };
  await gateway.handleConnection(socket);
}

describe('rides realtime scale (Phase 8.3)', () => {
  it('fans a ride event out once across gateway pods, isolates rooms and cleans channels on unsubscribe', async () => {
    const row1 = rideRow();
    const row2 = rideRow({ rideId: 'rd_2', customerId: 'cust_b' });
    const rows = [row1, row2];
    const podA = makePod(rows);
    const podB = makePod(rows);
    const publisher = new RidesRealtimePubSubService(undefined);
    const socketA = fakeSocket('sock_a');
    const socketB = fakeSocket('sock_b');
    const socketOtherRide = fakeSocket('sock_other');
    const otherRidePrincipal = { ...CUSTOMER, customerId: 'cust_b', userId: 'user_cust_b' };

    await connect(podA.gateway, socketA);
    await connect(podB.gateway, socketB);
    const ackA = jest.fn();
    const ackB = jest.fn();
    await podA.gateway.handleRideSubscribe(socketA, { rideId: 'rd_1', lastSeq: 1 }, ackA);
    await podB.gateway.handleRideSubscribe(socketB, { rideId: 'rd_1', lastSeq: 1 }, ackB);
    expect(ackA).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        room: 'ride:rd_1',
        replayed: 0,
        transports: ['websocket', 'poll'],
      }),
    );
    expect(ackB).toHaveBeenCalledWith(expect.objectContaining({ ok: true, room: 'ride:rd_1' }));
    expect(podA.gateway.getActiveChannelCount()).toBe(1);
    expect(podB.gateway.getActiveChannelCount()).toBe(1);
    expect(podA.gateway.getRoomMemberCount('ride:rd_1')).toBe(1);

    // A second socket on pod A subscribes to another ride through its own auth.
    podA.auth.authenticate.mockResolvedValueOnce(otherRidePrincipal);
    await connect(podA.gateway, socketOtherRide);
    await podA.gateway.handleRideSubscribe(socketOtherRide, { rideId: 'rd_2', lastSeq: 1 });
    expect(podA.gateway.getActiveChannelCount()).toBe(2);

    appendEvent(row1, 2, 'arrived_drop');
    const published = await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      event: {
        seq: 2,
        type: 'ride.state_changed',
        sentAt: row1.events[1].sentAt,
        data: row1.events[1].data,
      },
    });
    expect(published).toMatchObject({ published: true, ride: true, zone: true });
    expect(emittedOf(socketA, 'ride:event').map((e) => e.seq)).toEqual([2]);
    expect(emittedOf(socketB, 'ride:event').map((e) => e.seq)).toEqual([2]);
    expect(emittedOf(socketOtherRide, 'ride:event')).toEqual([]);
    expect(podA.gateway.getSubscriptionSeq('sock_a', 'rd_1')).toBe(2);
    expect(podB.gateway.getSubscriptionSeq('sock_b', 'rd_1')).toBe(2);

    // Duplicate delivery of the same persisted sequence is deduped per socket.
    await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 2,
        type: 'ride.state_changed',
        sentAt: row1.events[1].sentAt,
        data: row1.events[1].data,
      },
    });
    expect(emittedOf(socketA, 'ride:event')).toHaveLength(1);
    expect(emittedOf(socketB, 'ride:event')).toHaveLength(1);

    appendEvent(row1, 3, 'payment_pending');
    await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 3,
        type: 'ride.state_changed',
        sentAt: row1.events[2].sentAt,
        data: row1.events[2].data,
      },
    });
    expect(emittedOf(socketA, 'ride:event').map((e) => e.seq)).toEqual([2, 3]);
    expect(emittedOf(socketB, 'ride:event').map((e) => e.seq)).toEqual([2, 3]);

    await podA.gateway.handleRideUnsubscribe(socketA, { rideId: 'rd_1' });
    expect(podA.gateway.getRoomMemberCount('ride:rd_1')).toBe(0);
    expect(podA.gateway.getActiveChannelCount()).toBe(1);
    await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: {
        seq: 3,
        type: 'ride.state_changed',
        sentAt: row1.events[2].sentAt,
        data: row1.events[2].data,
      },
    });
    expect(emittedOf(socketA, 'ride:event')).toHaveLength(2);
    expect(emittedOf(socketB, 'ride:event')).toHaveLength(2);

    podA.gateway.handleDisconnect(socketOtherRide);
    expect(podA.gateway.getActiveChannelCount()).toBe(0);
    await podA.gateway.onModuleDestroy();
    await podB.gateway.onModuleDestroy();
    await publisher.onModuleDestroy();
  });

  it('fills sequence gaps from the persisted log and resumes from a cursor on another pod', async () => {
    const row = rideRow();
    row.events.push({
      seq: 2,
      rideId: 'rd_1',
      type: 'ride.state_changed',
      data: { status: 'arrived_pickup' },
      sentAt: '2026-12-21T10:00:01.000Z',
    });
    row.eventSequence = 2;
    const podA = makePod([row]);
    const podB = makePod([row]);
    const publisher = new RidesRealtimePubSubService(undefined);
    const socketA = fakeSocket('sock_gap');
    await connect(podA.gateway, socketA);
    await podA.gateway.handleRideSubscribe(socketA, { rideId: 'rd_1', lastSeq: 1 });
    expect(emittedOf(socketA, 'ride:event').map((e) => e.seq)).toEqual([2]);
    socketA.emitted.length = 0;

    // Persist seq 3 and 4 without publishing seq 3; the live seq 4 signal
    // reveals the gap and the gateway replays 3 and 4 from ride.events once.
    appendEvent(row, 3, 'in_progress', '2026-12-21T10:00:02.000Z');
    appendEvent(row, 4, 'arrived_drop', '2026-12-21T10:00:03.000Z');
    await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 4,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:00:03.000Z',
        data: { to: 'arrived_drop' },
      },
    });
    expect(emittedOf(socketA, 'ride:event').map((e) => e.seq)).toEqual([3, 4]);
    expect(podA.gateway.getSubscriptionSeq('sock_gap', 'rd_1')).toBe(4);

    // Reconnect on pod B from lastSeq 2 resumes 3 and 4 from persisted events.
    podA.gateway.handleDisconnect(socketA);
    const socketB = fakeSocket('sock_resume');
    await connect(podB.gateway, socketB);
    const ack = jest.fn();
    await podB.gateway.handleRideSubscribe(socketB, { rideId: 'rd_1', lastSeq: 2 }, ack);
    expect(emittedOf(socketB, 'ride:event').map((e) => e.seq)).toEqual([3, 4]);
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        fromSeq: 2,
        replayed: 2,
        latestSeq: 4,
        earliestSeq: 3,
        hasGap: false,
        hasMore: false,
      }),
    );
    expect(podB.gateway.getSubscriptionSeq('sock_resume', 'rd_1')).toBe(4);

    await podA.gateway.onModuleDestroy();
    await podB.gateway.onModuleDestroy();
    await publisher.onModuleDestroy();
  });

  it('publishes tenant-scoped zone events to authorized ops subscribers only', async () => {
    const row = rideRow();
    const podA = makePod([row], ADMIN);
    const podB = makePod([row], OTHER_TENANT_ADMIN);
    const podC = makePod([row], CUSTOMER);
    const publisher = new RidesRealtimePubSubService(undefined);
    const adminSocket = fakeSocket('sock_admin_zone');
    const otherTenantSocket = fakeSocket('sock_other_tenant_zone');
    const customerSocket = fakeSocket('sock_customer_zone');

    await connect(podA.gateway, adminSocket);
    await connect(podB.gateway, otherTenantSocket);
    await connect(podC.gateway, customerSocket);
    const ack = jest.fn();
    await podA.gateway.handleZoneSubscribe(adminSocket, { zoneId: 'zone_a' }, ack);
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        kind: 'zone',
        room: 'zone:zone_a',
        zoneId: 'zone_a',
        liveOnly: true,
      }),
    );
    await podB.gateway.handleZoneSubscribe(otherTenantSocket, { zoneId: 'zone_a' });
    const denied = jest.fn();
    await podC.gateway.handleZoneSubscribe(customerSocket, { zoneId: 'zone_a' }, denied);
    expect(denied).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'ZONE_FORBIDDEN' }),
    );
    const invalidAck = jest.fn();
    await podA.gateway.handleZoneSubscribe(adminSocket, { zoneId: '' }, invalidAck);
    expect(invalidAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'INVALID_ZONE_ID' }),
    );
    expect(podA.gateway.getRoomMemberCount('zone:zone_a')).toBe(1);

    const result = await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 2,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:05:00.000Z',
        data: { to: 'arrived_drop' },
      },
    });
    expect(result).toMatchObject({ published: true, ride: true, zone: true });
    const zoneEvents = emittedOf(adminSocket, 'zone:event');
    expect(zoneEvents).toHaveLength(1);
    expect(zoneEvents[0]).toMatchObject({
      v: 1,
      kind: 'zone_ride_event',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      room: 'zone:zone_a',
      rideId: 'rd_1',
      envelope: { seq: 2, room: 'ride:rd_1' },
    });
    expect(emittedOf(otherTenantSocket, 'zone:event')).toEqual([]);
    expect(emittedOf(customerSocket, 'zone:event')).toEqual([]);

    await podA.gateway.handleZoneUnsubscribe(adminSocket, { zoneId: 'zone_a' });
    expect(podA.gateway.getRoomMemberCount('zone:zone_a')).toBe(0);
    expect(podA.gateway.getActiveChannelCount()).toBe(0);
    await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 3,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:06:00.000Z',
        data: { to: 'payment_pending' },
      },
    });
    expect(emittedOf(adminSocket, 'zone:event')).toHaveLength(1);

    expect(rideRealtimeChannel('comp_a', 'rd_1')).toBe('rides:rt:ride:comp_a:rd_1');
    expect(zoneRealtimeChannel('comp_a', 'zone_a')).toBe('rides:rt:zone:comp_a:zone_a');
    await podA.gateway.onModuleDestroy();
    await podB.gateway.onModuleDestroy();
    await podC.gateway.onModuleDestroy();
    await publisher.onModuleDestroy();
  });

  it('keeps persisted polling fallback when Pub/Sub is disabled', async () => {
    process.env.RIDES_REALTIME_PUBSUB_ENABLED = 'false';
    const row = rideRow();
    const pod = makePod([row]);
    const publisher = new RidesRealtimePubSubService(undefined);
    const socket = fakeSocket('sock_fallback');
    await connect(pod.gateway, socket);
    await pod.gateway.handleRideSubscribe(socket, { rideId: 'rd_1', lastSeq: 1 });
    expect(pod.gateway.getActiveChannelCount()).toBe(0);

    appendEvent(row, 2, 'arrived_drop');
    const result = await publisher.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 2,
        type: 'ride.state_changed',
        sentAt: row.events[1].sentAt,
        data: row.events[1].data,
      },
    });
    expect(result).toEqual({ published: false, ride: false, zone: false, channels: [] });
    expect(emittedOf(socket, 'ride:event')).toEqual([]);
    expect(await pod.gateway.pollSubscriptions()).toBe(1);
    expect(emittedOf(socket, 'ride:event').map((e) => e.seq)).toEqual([2]);
    expect(pod.gateway.getSubscriptionSeq('sock_fallback', 'rd_1')).toBe(2);

    await pod.gateway.onModuleDestroy();
    await publisher.onModuleDestroy();
  });
});
