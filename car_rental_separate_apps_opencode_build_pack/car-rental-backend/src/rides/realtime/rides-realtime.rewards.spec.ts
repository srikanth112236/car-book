import { RidesRealtimeGateway } from './rides-realtime.gateway';
import { RidesRealtimePubSubService } from './rides-realtime-pubsub.service';
import {
  buildRideRealtimeSubjectMessage,
  captainRealtimeChannel,
  customerRealtimeChannel,
  parseRideRealtimeSubjectMessage,
} from './rides-realtime-pubsub.rules';
import {
  captainRoom,
  customerRoom,
  parseRideSubjectRoom,
} from './rides-realtime.types';

const ENV_KEYS = ['RIDES_ENABLED', 'RIDES_REALTIME_PUBSUB_ENABLED'] as const;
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
  };
  return socket;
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

function makePod(principal: any) {
  const auth = { authenticate: jest.fn(async () => principal) };
  const rides = fakeModel([]);
  const assignments = fakeModel([]);
  const pubsub = new RidesRealtimePubSubService(undefined);
  const deliveryMetrics = { inc: jest.fn(() => 0), observe: jest.fn() };
  const gateway = new RidesRealtimeGateway(
    auth as any,
    rides as any,
    assignments as any,
    { pollIntervalMs: 60_000 },
    pubsub,
    undefined,
    deliveryMetrics as any,
  );
  return { gateway, pubsub, deliveryMetrics };
}

async function connect(gateway: RidesRealtimeGateway, socket: any) {
  await gateway.handleConnection(socket);
}

function emittedOf(socket: any, event: string) {
  return socket.emitted
    .filter((entry: any) => entry.event === event)
    .map((entry: any) => entry.payload);
}

const CAPTAIN_A = { role: 'rider', companyId: 'comp_a', riderId: 'rider_a' };
const CUSTOMER_A = { role: 'customer', companyId: 'comp_a', customerId: 'cust_a' };
const ADMIN = { role: 'admin', companyId: 'comp_a', userId: 'admin_a', permissions: ['*'] };

describe('rides realtime subject rooms (Phase 5 rewards hints)', () => {
  it('builds/parses captain and customer subject rooms and channels', () => {
    expect(captainRoom('rider_a')).toBe('captain:rider_a');
    expect(customerRoom('cust_a')).toBe('customer:cust_a');
    expect(parseRideSubjectRoom('captain:rider_a')).toEqual({ type: 'captain', id: 'rider_a' });
    expect(parseRideSubjectRoom('customer:cust_a')).toEqual({ type: 'customer', id: 'cust_a' });
    expect(parseRideSubjectRoom('ride:rd_1')).toBeNull();
    expect(captainRealtimeChannel('comp_a', 'rider_a')).toBe('rides:rt:captain:comp_a:rider_a');
    expect(customerRealtimeChannel('comp_a', 'cust_a')).toBe('rides:rt:customer:comp_a:cust_a');

    const built = buildRideRealtimeSubjectMessage({
      companyId: 'comp_a',
      role: 'captain',
      subjectId: 'rider_a',
      event: 'milestone.unlocked',
      data: { grantId: 'rg_1' },
      now: new Date('2026-12-22T06:00:00.000Z'),
    });
    expect(built).toMatchObject({
      kind: 'subject_event',
      role: 'captain',
      room: 'captain:rider_a',
      channel: 'rides:rt:captain:comp_a:rider_a',
      event: 'milestone.unlocked',
      data: { grantId: 'rg_1' },
    });
    expect(parseRideRealtimeSubjectMessage(built)).toEqual(built);
    // Unknown event names are rejected (hints are allow-listed).
    expect(
      buildRideRealtimeSubjectMessage({
        companyId: 'comp_a',
        role: 'captain',
        subjectId: 'rider_a',
        event: 'arbitrary.event',
      }),
    ).toBeNull();
  });

  it('delivers reward hints only to the token subject room across pods', async () => {
    const podCaptain = makePod(CAPTAIN_A);
    const podCustomer = makePod(CUSTOMER_A);
    const podOtherCaptain = makePod({ ...CAPTAIN_A, riderId: 'rider_b' });
    const publisher = new RidesRealtimePubSubService(undefined);
    const captainSocket = fakeSocket('sock_captain');
    const customerSocket = fakeSocket('sock_customer');
    const otherCaptainSocket = fakeSocket('sock_other_captain');
    await connect(podCaptain.gateway, captainSocket);
    await connect(podCustomer.gateway, customerSocket);
    await connect(podOtherCaptain.gateway, otherCaptainSocket);

    const ack = jest.fn();
    await podCaptain.gateway.handleSubjectSubscribe(captainSocket, {}, ack);
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        kind: 'subject',
        role: 'captain',
        room: 'captain:rider_a',
        liveOnly: true,
      }),
    );
    expect(podCaptain.gateway.getRoomMemberCount('captain:rider_a')).toBe(1);

    const customerAck = jest.fn();
    await podCustomer.gateway.handleSubjectSubscribe(customerSocket, {}, customerAck);
    expect(customerAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, kind: 'subject', role: 'customer', room: 'customer:cust_a' }),
    );
    await podOtherCaptain.gateway.handleSubjectSubscribe(otherCaptainSocket, {});

    // A captain hint reaches only captain:rider_a.
    await publisher.publishSubjectEvent({
      companyId: 'comp_a',
      role: 'captain',
      subjectId: 'rider_a',
      event: 'commission.slab_changed',
      data: { tripNumber: 11, rateBps: 1200 },
    });
    expect(emittedOf(captainSocket, 'commission.slab_changed')).toEqual([
      expect.objectContaining({
        event: 'commission.slab_changed',
        room: 'captain:rider_a',
        tripNumber: 11,
        rateBps: 1200,
      }),
    ]);
    expect(emittedOf(customerSocket, 'commission.slab_changed')).toEqual([]);
    expect(emittedOf(otherCaptainSocket, 'commission.slab_changed')).toEqual([]);

    // A customer savings hint reaches only customer:cust_a.
    await publisher.publishSubjectEvent({
      companyId: 'comp_a',
      role: 'customer',
      subjectId: 'cust_a',
      event: 'savings.unlocked',
      data: { walletId: 'ccw_1', totalCashbackPaise: 40000 },
    });
    expect(emittedOf(customerSocket, 'savings.unlocked')).toEqual([
      expect.objectContaining({
        event: 'savings.unlocked',
        room: 'customer:cust_a',
        walletId: 'ccw_1',
        totalCashbackPaise: 40000,
      }),
    ]);
    expect(emittedOf(captainSocket, 'savings.unlocked')).toEqual([]);
    expect(podCaptain.deliveryMetrics.observe).toHaveBeenCalledWith(
      'rewards_socket_delivery_latency_ms',
      expect.any(Number),
      expect.objectContaining({ audience: 'captain', event: 'commission.slab_changed' }),
    );

    // Admin/staff cannot join subject rooms; spoofing another subject is denied.
    const podAdmin = makePod(ADMIN);
    const adminSocket = fakeSocket('sock_admin');
    await connect(podAdmin.gateway, adminSocket);
    const deniedAdmin = jest.fn();
    await podAdmin.gateway.handleSubjectSubscribe(adminSocket, {}, deniedAdmin);
    expect(deniedAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'SUBJECT_FORBIDDEN' }),
    );
    const deniedSpoof = jest.fn();
    await podCaptain.gateway.handleSubjectSubscribe(
      captainSocket,
      { role: 'customer', room: 'customer:cust_a' },
      deniedSpoof,
    );
    expect(deniedSpoof).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'SUBJECT_FORBIDDEN' }),
    );

    // Unsubscribe / disconnect release the subject channel cleanly.
    await podCaptain.gateway.handleSubjectUnsubscribe(captainSocket, {});
    expect(podCaptain.gateway.getRoomMemberCount('captain:rider_a')).toBe(0);
    podCaptain.gateway.handleDisconnect(captainSocket);
    podCustomer.gateway.handleDisconnect(customerSocket);
    podOtherCaptain.gateway.handleDisconnect(otherCaptainSocket);
    expect(podCustomer.gateway.getRoomMemberCount('customer:cust_a')).toBe(0);
    await podCaptain.gateway.onModuleDestroy();
    await podCustomer.gateway.onModuleDestroy();
    await podOtherCaptain.gateway.onModuleDestroy();
    await publisher.onModuleDestroy();
  });
});
