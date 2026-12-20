import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  hashDeliveryTrackingToken,
  signDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import { DeliveryRealtimeAuthService } from './delivery-realtime-auth.service';
import { DeliveryRealtimeBufferService } from './delivery-realtime-buffer.service';
import { DeliveryRealtimeGateway } from './delivery-realtime.gateway';
import { DeliveryRealtimePubSubService } from './delivery-realtime-pubsub.service';
import { DeliveryRealtimeSequenceService } from './delivery-realtime-sequence.service';
import { DeliveryPresenceService } from './delivery-presence.service';

const SECRET = 'test-delivery-tracking-secret';
const NOW = new Date();
const EXPIRES = new Date(NOW.getTime() + 3600_000);

class FakeSocket {
  id: string;
  handshake: any;
  data: Record<string, any> = {};
  rooms = new Set<string>();
  connected = true;
  disconnected = false;
  emitted: Array<{ event: string; payload: any }> = [];
  listeners = new Map<string, Array<(...args: any[]) => any>>();

  constructor(id: string, token?: string) {
    this.id = id;
    this.handshake = token ? { auth: { token }, headers: {} } : { auth: {}, headers: {} };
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

  disconnect() {
    this.connected = false;
    this.disconnected = true;
  }

  events(name: string): any[] {
    return this.emitted.filter((entry) => entry.event === name).map((entry) => entry.payload);
  }
}

function makeModels() {
  const trackingTokenFor = (jobId: string) =>
    signDeliveryTrackingToken(
      { jobId, companyId: 'comp_a', issuedAt: NOW, expiresAt: EXPIRES },
      { ...process.env, DELIVERY_TRACKING_SECRET: SECRET },
    );
  const job1Token = trackingTokenFor('job_1');
  const job2Token = trackingTokenFor('job_2');
  const rows = [
    {
      jobId: 'job_1',
      jobNumber: 'DEL-1',
      companyId: 'comp_a',
      status: 'rider_assigned',
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1' },
      customerId: 'cust_1',
      tracking: {
        issuedAt: NOW,
        expiresAt: EXPIRES,
        tokenHash: hashDeliveryTrackingToken(job1Token),
        revokedAt: null,
      },
    },
    {
      jobId: 'job_2',
      jobNumber: 'DEL-2',
      companyId: 'comp_a',
      status: 'searching_rider',
      assignment: {},
      customerId: 'cust_2',
      tracking: {
        issuedAt: NOW,
        expiresAt: EXPIRES,
        tokenHash: hashDeliveryTrackingToken(job2Token),
        revokedAt: null,
      },
    },
    {
      jobId: 'job_other',
      jobNumber: 'DEL-OTHER',
      companyId: 'comp_b',
      status: 'rider_assigned',
      assignment: {},
      tracking: {},
    },
  ];
  const model = {
    rows,
    findOne: jest.fn((filter: Record<string, any>) => {
      const found =
        rows.find((row) =>
          Object.entries(filter ?? {}).every(([key, value]) => String((row as any)[key] ?? '') === String(value)),
        ) ?? null;
      return { lean: async () => (found ? JSON.parse(JSON.stringify(found)) : null) };
    }),
  };
  const emptyModel = { findOne: jest.fn(() => ({ lean: async () => null })) };
  return { rows, jobModel: model, assignmentModel: emptyModel, zoneModel: emptyModel, job1Token, job2Token };
}

const cleanups: Array<() => Promise<void>> = [];
const originalSecret = process.env.DELIVERY_TRACKING_SECRET;
const originalBufferSize = process.env.DELIVERY_REALTIME_BUFFER_SIZE;

beforeEach(() => {
  process.env.DELIVERY_TRACKING_SECRET = SECRET;
});

afterEach(async () => {
  for (const task of cleanups.splice(0).reverse()) {
    try {
      await task();
    } catch {
      /* ignore */
    }
  }
  if (originalSecret === undefined) delete process.env.DELIVERY_TRACKING_SECRET;
  else process.env.DELIVERY_TRACKING_SECRET = originalSecret;
  if (originalBufferSize === undefined) delete process.env.DELIVERY_REALTIME_BUFFER_SIZE;
  else process.env.DELIVERY_REALTIME_BUFFER_SIZE = originalBufferSize;
});

async function makeHarness(shared?: {
  sequences?: DeliveryRealtimeSequenceService;
  buffer?: DeliveryRealtimeBufferService;
}) {
  const models = makeModels();
  const jwt = new JwtService();
  const config = { get: (key: string) => (key === 'app.jwtAccessSecret' ? 'jwt-test-secret' : undefined) } as unknown as ConfigService;
  const auth = new DeliveryRealtimeAuthService(jwt, config);
  const sequences = shared?.sequences ?? new DeliveryRealtimeSequenceService(undefined);
  const buffer = shared?.buffer ?? new DeliveryRealtimeBufferService(undefined);
  const pubsub = new DeliveryRealtimePubSubService(undefined);
  const presence = new DeliveryPresenceService();
  const gateway = new DeliveryRealtimeGateway(
    auth,
    sequences,
    pubsub,
    presence,
    buffer,
    models.jobModel as any,
    models.assignmentModel as any,
    models.zoneModel as any,
  );
  await gateway.onModuleInit();
  cleanups.push(async () => {
    await gateway.onModuleDestroy();
    await pubsub.onModuleDestroy();
  });
  return { gateway, auth, sequences, buffer, pubsub, presence, models };
}

describe('delivery realtime resume buffer + guest tracking token auth (Chunk 4.2)', () => {
  it('authenticates guest tracking tokens as a restricted tracking principal and rejects tampered/expired tokens', async () => {
    const h = await makeHarness();
    const socket = new FakeSocket('s_tracking', h.models.job1Token);
    await h.gateway.handleConnection(socket as any);
    expect(socket.disconnected).toBe(false);
    expect(socket.events('realtime:ready')[0]).toMatchObject({
      ok: true,
      role: 'tracking',
      companyId: 'comp_a',
      trackingJobId: 'job_1',
      rooms: [],
    });

    // Tracking sockets have no auto-joined room; subscribing to their own job works, other jobs are denied.
    expect(socket.rooms.has('job:job_1')).toBe(false);
    expect(await h.gateway.handleJobSubscribe(socket as any, { jobId: 'job_1' })).toMatchObject({
      ok: true,
      room: 'job:job_1',
    });
    const otherJob = await h.gateway.handleJobSubscribe(socket as any, { jobId: 'job_2' });
    expect(otherJob).toMatchObject({ ok: false, code: 'ROOM_FORBIDDEN' });
    expect(socket.rooms.has('job:job_2')).toBe(false);

    const tampered = `${h.models.job1Token.slice(0, -1)}${h.models.job1Token.endsWith('A') ? 'B' : 'A'}`;
    const badSocket = new FakeSocket('s_tampered', tampered);
    await h.gateway.handleConnection(badSocket as any);
    expect(badSocket.disconnected).toBe(true);
    expect(badSocket.events('realtime:error')[0]).toMatchObject({ code: 'AUTH_INVALID' });

    const expired = signDeliveryTrackingToken(
      { jobId: 'job_1', companyId: 'comp_a', issuedAt: new Date(NOW.getTime() - 7200_000), expiresAt: new Date(NOW.getTime() - 1000) },
      { ...process.env, DELIVERY_TRACKING_SECRET: SECRET },
    );
    const expiredSocket = new FakeSocket('s_expired', expired);
    await h.gateway.handleConnection(expiredSocket as any);
    expect(expiredSocket.disconnected).toBe(true);
    expect(expiredSocket.events('realtime:error')[0]).toMatchObject({ code: 'AUTH_TOKEN_EXPIRED' });

    const wrongSecret = signDeliveryTrackingToken(
      { jobId: 'job_1', companyId: 'comp_a', issuedAt: NOW, expiresAt: EXPIRES },
      { ...process.env, DELIVERY_TRACKING_SECRET: 'another-secret' },
    );
    const wrongSocket = new FakeSocket('s_wrong_secret', wrongSecret);
    await h.gateway.handleConnection(wrongSocket as any);
    expect(wrongSocket.disconnected).toBe(true);
    expect(wrongSocket.events('realtime:error')[0]).toMatchObject({ code: 'AUTH_INVALID' });
  });

  it('denies a tracking token after its stored token hash rotates or the token is revoked', async () => {
    const h = await makeHarness();
    // Rotated hash (e.g. lookup re-issued a new tracking link): old token cannot join.
    h.models.rows[0].tracking.tokenHash = hashDeliveryTrackingToken('rotated-token-hash-placeholder');
    const rotatedSocket = new FakeSocket('s_rotated', h.models.job1Token);
    await h.gateway.handleConnection(rotatedSocket as any);
    expect(rotatedSocket.disconnected).toBe(false); // handshake HMAC still valid; room join checks stored hash
    expect(await h.gateway.handleJobSubscribe(rotatedSocket as any, { jobId: 'job_1' })).toMatchObject({
      ok: false,
      code: 'ROOM_FORBIDDEN',
    });
    expect(rotatedSocket.rooms.has('job:job_1')).toBe(false);

    // Restore hash but revoke token.
    h.models.rows[0].tracking.tokenHash = hashDeliveryTrackingToken(h.models.job1Token);
    h.models.rows[0].tracking.revokedAt = NOW;
    const revokedSocket = new FakeSocket('s_revoked', h.models.job1Token);
    await h.gateway.handleConnection(revokedSocket as any);
    expect(await h.gateway.handleJobSubscribe(revokedSocket as any, { jobId: 'job_1' })).toMatchObject({
      ok: false,
      code: 'ROOM_FORBIDDEN',
    });
  });

  it('replays missed events on job:subscribe resume(lastSeq) then continues live delivery', async () => {
    const h = await makeHarness();
    // Publish three events before the client connects.
    const env1 = await h.gateway.publishToJob('job_1', 'job:state_changed', {
      jobId: 'job_1',
      prevState: 'searching_rider',
      nextState: 'rider_assigned',
    });
    const env2 = await h.gateway.publishToJob('job_1', 'job:state_changed', {
      jobId: 'job_1',
      prevState: 'rider_assigned',
      nextState: 'en_route_pickup',
    });
    const env3 = await h.gateway.publishToJob('job_1', 'rider:presence', {
      riderId: 'rider_1',
      status: 'ONLINE',
    });
    expect([env1.seq, env2.seq, env3.seq]).toEqual([1, 2, 3]);

    const socket = new FakeSocket('s_tracking', h.models.job1Token);
    await h.gateway.handleConnection(socket as any);
    const joined = await h.gateway.handleJobSubscribe(socket as any, { jobId: 'job_1', lastSeq: 1 });
    expect(joined).toMatchObject({
      ok: true,
      room: 'job:job_1',
      resume: true,
      fromSeq: 1,
      replayed: 2,
      latestSeq: 3,
      earliestSeq: 1,
      hasGap: false,
    });
    expect(socket.events('job:state_changed').map((entry) => entry.seq)).toEqual([2]);
    expect(socket.events('job:state_changed')[0]).toEqual(env2);
    expect(socket.events('rider:presence').map((entry) => entry.seq)).toEqual([3]);

    // Live event after resume arrives once, continuing the stream sequence.
    const env4 = await h.gateway.publishToJob('job_1', 'job:state_changed', {
      jobId: 'job_1',
      prevState: 'en_route_pickup',
      nextState: 'arrived_pickup',
    });
    expect(env4.seq).toBe(4);
    expect(socket.events('job:state_changed').map((entry) => entry.seq)).toEqual([2, 4]);

    // A second reconnecting client only receives events after its cursor.
    const reconnected = new FakeSocket('s_reconnected', h.models.job1Token);
    await h.gateway.handleConnection(reconnected as any);
    const joined2 = await h.gateway.handleJobSubscribe(reconnected as any, {
      jobId: 'job_1',
      lastSeq: 3,
      resume: true,
    });
    expect(joined2).toMatchObject({ ok: true, fromSeq: 3, replayed: 1, latestSeq: 4, hasGap: false });
    expect(reconnected.events('job:state_changed').map((entry) => entry.seq)).toEqual([4]);

    // Invalid cursor is rejected before room join.
    const invalid = new FakeSocket('s_invalid_cursor', h.models.job1Token);
    await h.gateway.handleConnection(invalid as any);
    expect(await h.gateway.handleJobSubscribe(invalid as any, { jobId: 'job_1', lastSeq: -2 })).toMatchObject({
      ok: false,
      code: 'INVALID_LAST_SEQ',
    });
    expect(invalid.rooms.has('job:job_1')).toBe(false);
  });

  it('replays from a shared multi-instance buffer and signals truncated gaps after buffer trim', async () => {
    process.env.DELIVERY_REALTIME_BUFFER_SIZE = '10';
    const sharedBuffer = new DeliveryRealtimeBufferService(undefined);
    const sharedSequences = new DeliveryRealtimeSequenceService(undefined);
    const hA = await makeHarness({ buffer: sharedBuffer, sequences: sharedSequences });
    const hB = await makeHarness({ buffer: sharedBuffer, sequences: sharedSequences });

    for (let i = 1; i <= 12; i += 1) {
      await hA.gateway.publishToJob('job_1', 'job:state_changed', { jobId: 'job_1', nextState: `state_${i}` });
    }

    const socket = new FakeSocket('s_multi', hB.models.job1Token);
    await hB.gateway.handleConnection(socket as any);
    // Buffer keeps seq 3..12; cursor 1 has a gap for seq 2.
    const joined = await hB.gateway.handleJobSubscribe(socket as any, { jobId: 'job_1', lastSeq: 1 });
    expect(joined).toMatchObject({
      ok: true,
      fromSeq: 1,
      replayed: 10,
      latestSeq: 12,
      earliestSeq: 3,
      hasGap: true,
    });
    expect(socket.events('job:state_changed').map((entry) => entry.seq)).toEqual([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });
});
