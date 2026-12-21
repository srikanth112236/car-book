import { JwtService } from '@nestjs/jwt';
import {
  normalizeRideRealtimeClaims,
  RidesRealtimeAuthError,
  RidesRealtimeAuthService,
} from './rides-realtime-auth.service';
import { RidesRealtimeGateway } from './rides-realtime.gateway';
import {
  parseRideRealtimeRoom,
  parseRidesRealtimeCursor,
  resolveRidesRealtimeTiming,
  rideRoom,
  toRideRealtimeEnvelope,
} from './rides-realtime.types';
import { signRideTrackingToken, hashRideTrackingToken } from '../trip/ride-tracking.rules';

const ENV_KEYS = ['RIDES_ENABLED', 'RIDE_TRACKING_SECRET', 'NODE_ENV'] as const;
const ORIGINAL_ENV: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) ORIGINAL_ENV[key] = process.env[key];

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
});

function fakeSocket(id = 'sock_1') {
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

function rideRow(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_a',
    customerUserId: 'user_cust_a',
    status: 'in_progress',
    assignment: { riderId: 'rider_a', isActive: true },
    tracking: {
      share: {
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    },
    eventSequence: 3,
    events: [
      { seq: 1, rideId: 'rd_1', type: 'ride.created', data: { vehicleClass: 'BIKE' }, sentAt: '2026-12-21T10:00:00.000Z' },
      {
        seq: 2,
        rideId: 'rd_1',
        type: 'ride.state_changed',
        data: { from: 'arrived_pickup', to: 'in_progress', status: 'in_progress' },
        sentAt: '2026-12-21T10:01:00.000Z',
      },
      {
        seq: 3,
        rideId: 'rd_1',
        type: 'ride.state_changed',
        data: { from: 'in_progress', to: 'arrived_drop', status: 'arrived_drop' },
        sentAt: '2026-12-21T10:02:00.000Z',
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

function makeGateway(rows: any[] = [rideRow()], principal: any = null) {
  const auth = {
    authenticate: jest.fn(async () => {
      if (principal) return principal;
      return {
        role: 'customer',
        companyId: 'comp_a',
        customerId: 'cust_a',
        userId: 'user_cust_a',
      };
    }),
  };
  const rides = fakeModel(rows);
  const assignments = fakeModel([
    { companyId: 'comp_a', rideId: 'rd_1', riderId: 'rider_a', isActive: true },
  ]);
  const gateway = new RidesRealtimeGateway(auth as any, rides as any, assignments as any, {
    pollIntervalMs: 1000,
  });
  return { gateway, auth, rides, assignments };
}

async function connect(gateway: RidesRealtimeGateway, socket: any, token = 'token') {
  (socket as any).handshake = { auth: { token }, headers: {} };
  await gateway.handleConnection(socket);
}

function emittedOf(socket: any, event: string) {
  return socket.emitted.filter((entry: any) => entry.event === event).map((entry: any) => entry.payload);
}

describe('rides realtime contracts (Phase 7.4)', () => {
  it('builds ride rooms and validates resume cursors/timing bounds', () => {
    expect(rideRoom('rd_1')).toBe('ride:rd_1');
    expect(parseRideRealtimeRoom('ride:rd_1')).toEqual({ type: 'ride', id: 'rd_1' });
    expect(parseRideRealtimeRoom('job:1')).toBeNull();
    expect(() => rideRoom('bad id')).toThrow();
    expect(parseRidesRealtimeCursor(undefined)).toBe(0);
    expect(parseRidesRealtimeCursor('4')).toBe(4);
    expect(() => parseRidesRealtimeCursor(-1)).toThrow();
    expect(() => parseRidesRealtimeCursor('1.5')).toThrow();
    expect(resolveRidesRealtimeTiming({ RIDES_REALTIME_POLL_INTERVAL_MS: '5' }).pollIntervalMs).toBe(250);
    expect(resolveRidesRealtimeTiming({ RIDES_REALTIME_POLL_INTERVAL_MS: '99999' }).pollIntervalMs).toBe(10_000);
  });

  it('maps persisted events to sanitized envelopes and ignores invalid sequences', () => {
    const envelope = toRideRealtimeEnvelope('rd_1', {
      seq: 2,
      type: 'ride.state_changed',
      data: { from: 'in_progress', to: 'arrived_drop' },
      sentAt: '2026-12-21T10:01:00.000Z',
    });
    expect(envelope).toMatchObject({
      v: 1,
      id: 'rre_rd_1_2',
      type: 'ride.state_changed',
      rideId: 'rd_1',
      room: 'ride:rd_1',
      stream: { type: 'ride', id: 'rd_1' },
      seq: 2,
      ts: '2026-12-21T10:01:00.000Z',
      data: { from: 'in_progress', to: 'arrived_drop' },
    });
    expect(toRideRealtimeEnvelope('rd_1', { seq: 0, type: 'x' })).toBeNull();
    expect(toRideRealtimeEnvelope('rd_1', { seq: 'nope', type: 'x' })).toBeNull();
  });

  it('normalizes isolated rider, customer, staff and rejects unknown roles', () => {
    expect(
      normalizeRideRealtimeClaims({ kind: 'rider', role: 'rider', riderId: 'rider_a', companyId: 'comp_a' }),
    ).toMatchObject({ role: 'rider', riderId: 'rider_a', companyId: 'comp_a' });
    expect(
      normalizeRideRealtimeClaims({
        role: 'CUSTOMER',
        isCustomer: true,
        customerId: 'cust_a',
        companyId: 'comp_a',
        sub: 'u1',
      }),
    ).toMatchObject({ role: 'customer', customerId: 'cust_a', userId: 'u1' });
    expect(
      normalizeRideRealtimeClaims({ role: 'STAFF', companyId: 'comp_a', permissions: ['rides.ops.manage'] }),
    ).toMatchObject({ role: 'admin', companyId: 'comp_a' });
    expect(
      normalizeRideRealtimeClaims({ role: 'support_agent', companyId: 'comp_a' }),
    ).toMatchObject({ role: 'support' });
    expect(() => normalizeRideRealtimeClaims({ role: 'VENDOR_ADMIN', companyId: 'comp_a' })).toThrow(
      'not permitted',
    );
    expect(() => normalizeRideRealtimeClaims({ kind: 'rider', companyId: 'comp_a' })).toThrow(
      'riderId missing',
    );
  });

  it('authenticates JWTs and HMAC share tracking tokens', async () => {
    const jwt = new JwtService({});
    const config: any = { get: () => 'rides-realtime-test-secret' };
    const service = new RidesRealtimeAuthService(jwt, config);
    const riderToken = await jwt.signAsync(
      { kind: 'rider', role: 'rider', riderId: 'rider_a', companyId: 'comp_a' },
      { secret: 'rides-realtime-test-secret' },
    );
    await expect(service.authenticate(riderToken)).resolves.toMatchObject({
      role: 'rider',
      riderId: 'rider_a',
    });
    process.env.RIDE_TRACKING_SECRET = 'tracking-secret';
    const shareToken = signRideTrackingToken(
      {
        rideId: 'rd_1',
        companyId: 'comp_a',
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
      process.env,
    );
    await expect(service.authenticate(shareToken)).resolves.toMatchObject({
      role: 'tracking',
      companyId: 'comp_a',
      trackingRideId: 'rd_1',
      trackingTokenHash: hashRideTrackingToken(shareToken),
    });
    await expect(service.authenticate('bad.token')).rejects.toBeInstanceOf(RidesRealtimeAuthError);
  });
});

describe('rides realtime gateway (Phase 7.4)', () => {
  beforeEach(() => {
    process.env.RIDES_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    delete process.env.RIDE_TRACKING_SECRET;
  });

  it('authenticates, replays missed events from lastSeq and emits new persisted events once', async () => {
    const row = rideRow();
    const { gateway } = makeGateway([row], {
      role: 'customer',
      companyId: 'comp_a',
      customerId: 'cust_a',
      userId: 'user_cust_a',
    });
    const socket = fakeSocket('sock_customer');
    await connect(gateway, socket);
    expect(emittedOf(socket, 'realtime:ready')[0]).toMatchObject({
      ok: true,
      role: 'customer',
      companyId: 'comp_a',
    });

    const ack = jest.fn();
    await gateway.handleRideSubscribe(socket, { rideId: 'rd_1', lastSeq: 1, resume: true }, ack);
    expect(emittedOf(socket, 'ride:event').map((entry) => entry.seq)).toEqual([2, 3]);
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        room: 'ride:rd_1',
        rideId: 'rd_1',
        fromSeq: 1,
        replayed: 2,
        latestSeq: 3,
        hasGap: false,
        hasMore: false,
      }),
    );
    expect(gateway.getSubscriptionSeq('sock_customer', 'rd_1')).toBe(3);

    // A duplicate subscribe resumes from the supplied cursor without leaking another ride's events.
    const duplicateSocket = fakeSocket('sock_dup');
    await connect(gateway, duplicateSocket);
    await gateway.handleRideSubscribe(duplicateSocket, { rideId: 'rd_1', lastSeq: 3 });
    expect(emittedOf(duplicateSocket, 'ride:event')).toHaveLength(0);

    // Append a new persisted event; polling emits only the new seq exactly once.
    row.events.push({
      seq: 4,
      rideId: 'rd_1',
      type: 'ride.state_changed',
      data: { from: 'arrived_drop', to: 'payment_pending', status: 'payment_pending' },
      sentAt: '2026-12-21T10:03:00.000Z',
    });
    row.eventSequence = 4;
    expect(await gateway.pollSubscriptions()).toBe(2);
    expect(emittedOf(socket, 'ride:event').map((entry) => entry.seq)).toEqual([2, 3, 4]);
    expect(gateway.getSubscriptionSeq('sock_customer', 'rd_1')).toBe(4);
    expect(await gateway.pollSubscriptions()).toBe(0);

    gateway.handleDisconnect(socket);
    expect(gateway.getSocketCount()).toBe(1);
    expect(gateway.getSubscriptionSeq('sock_customer', 'rd_1')).toBeNull();
  });

  it('authorizes rider, admin and tracking subscriptions and denies other tenants/roles', async () => {
    const shareToken = signRideTrackingToken(
      {
        rideId: 'rd_1',
        companyId: 'comp_a',
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
      { RIDE_TRACKING_SECRET: 'secret' } as any,
    );
    process.env.RIDE_TRACKING_SECRET = 'secret';
    const row = rideRow();
    row.tracking.share.tokenHash = hashRideTrackingToken(shareToken);

    const rider = makeGateway([row], {
      role: 'rider',
      companyId: 'comp_a',
      riderId: 'rider_a',
    });
    const riderSocket = fakeSocket('sock_rider');
    await connect(rider.gateway, riderSocket);
    const riderAck = jest.fn();
    await rider.gateway.handleRideSubscribe(riderSocket, { rideId: 'rd_1', lastSeq: 3 }, riderAck);
    expect(riderAck).toHaveBeenCalledWith(expect.objectContaining({ ok: true, room: 'ride:rd_1' }));

    const wrongRider = makeGateway([row], {
      role: 'rider',
      companyId: 'comp_a',
      riderId: 'rider_b',
    });
    const wrongSocket = fakeSocket('sock_wrong');
    await connect(wrongRider.gateway, wrongSocket);
    const wrongAck = jest.fn();
    await wrongRider.gateway.handleRideSubscribe(wrongSocket, { rideId: 'rd_1' }, wrongAck);
    expect(wrongAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'RIDE_FORBIDDEN' }),
    );

    const wrongTenant = makeGateway([row], {
      role: 'admin',
      companyId: 'comp_b',
      userId: 'admin_b',
    });
    const tenantSocket = fakeSocket('sock_tenant');
    await connect(wrongTenant.gateway, tenantSocket);
    const tenantAck = jest.fn();
    await wrongTenant.gateway.handleRideSubscribe(tenantSocket, { rideId: 'rd_1' }, tenantAck);
    expect(tenantAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'RIDE_NOT_FOUND' }),
    );

    const tracking = makeGateway([row], {
      role: 'tracking',
      companyId: 'comp_a',
      trackingRideId: 'rd_1',
      trackingTokenHash: hashRideTrackingToken(shareToken),
    });
    const trackingSocket = fakeSocket('sock_tracking');
    await connect(tracking.gateway, trackingSocket, shareToken);
    const trackingAck = jest.fn();
    await tracking.gateway.handleRideSubscribe(
      trackingSocket,
      { rideId: 'rd_1', lastSeq: 3 },
      trackingAck,
    );
    expect(trackingAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, room: 'ride:rd_1', replayed: 0 }),
    );

    // A revoked share hash is rejected even with a valid signature.
    row.tracking.share.tokenHash = 'revoked_other_hash';
    const revoked = makeGateway([row], {
      role: 'tracking',
      companyId: 'comp_a',
      trackingRideId: 'rd_1',
      trackingTokenHash: hashRideTrackingToken(shareToken),
    });
    const revokedSocket = fakeSocket('sock_revoked');
    await connect(revoked.gateway, revokedSocket, shareToken);
    const revokedAck = jest.fn();
    await revoked.gateway.handleRideSubscribe(revokedSocket, { rideId: 'rd_1' }, revokedAck);
    expect(revokedAck).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, code: 'RIDE_FORBIDDEN' }),
    );
  });

  it('fails closed when RIDES_ENABLED is off or auth is missing/invalid', async () => {
    process.env.RIDES_ENABLED = 'off';
    const disabled = makeGateway();
    const disabledSocket = fakeSocket('sock_disabled');
    await connect(disabled.gateway, disabledSocket);
    expect(emittedOf(disabledSocket, 'realtime:error')[0]).toMatchObject({ code: 'RIDES_DISABLED' });
    expect(disabledSocket.connected).toBe(false);

    process.env.RIDES_ENABLED = 'true';
    const missing = makeGateway();
    const missingSocket = fakeSocket('sock_missing');
    missingSocket.handshake = { auth: {}, headers: {} };
    await missing.gateway.handleConnection(missingSocket);
    expect(emittedOf(missingSocket, 'realtime:error')[0]).toMatchObject({ code: 'AUTH_REQUIRED' });

    const invalidAuth = makeGateway();
    invalidAuth.auth.authenticate.mockRejectedValueOnce(
      new RidesRealtimeAuthError('AUTH_INVALID', 'Authentication token is invalid'),
    );
    const invalidSocket = fakeSocket('sock_invalid');
    await connect(invalidAuth.gateway, invalidSocket, 'bad');
    expect(emittedOf(invalidSocket, 'realtime:error')[0]).toMatchObject({ code: 'AUTH_INVALID' });
    expect(invalidSocket.connected).toBe(false);
  });
});
