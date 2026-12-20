import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ServiceUnavailableException } from '@nestjs/common';
import { DeliveryBookingLockService } from '../booking/delivery-booking-lock.service';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import { RiderLockService } from '../dispatch/rider-lock.service';
import { DeliveryMapService } from '../maps/delivery-map.service';
import { resolveRiderPayoutAdapter } from '../finance/rider-payout.adapter';
import { resolveUpiQrAdapter, UnavailableUpiQrAdapter, DevUpiQrAdapter } from '../cod/upi-qr.adapter';
import { DeliveryRealtimeAuthService } from '../realtime/delivery-realtime-auth.service';
import { DeliveryRealtimeBufferService } from '../realtime/delivery-realtime-buffer.service';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { DeliveryRealtimePubSubService } from '../realtime/delivery-realtime-pubsub.service';
import { DeliveryRealtimeSequenceService } from '../realtime/delivery-realtime-sequence.service';
import { DeliveryPresenceService } from '../realtime/delivery-presence.service';
import {
  hashDeliveryTrackingToken,
  signDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';

const SECRET = 'chaos-tracking-secret';
const ORIGIN = { lat: 12.9716, lng: 77.5946 };
const DEST = { lat: 12.9352, lng: 77.6245 };

class FakeSocket {
  id: string;
  handshake: any;
  data: Record<string, any> = {};
  rooms = new Set<string>();
  connected = true;
  disconnected = false;
  emitted: Array<{ event: string; payload: any }> = [];

  constructor(id: string, token?: string) {
    this.id = id;
    this.handshake = token ? { auth: { token }, headers: {} } : { auth: {}, headers: {} };
  }

  emit(event: string, payload?: any) {
    this.emitted.push({ event, payload });
    return true;
  }

  on() {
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

function makeRealtimeModels() {
  const now = new Date();
  const token = signDeliveryTrackingToken(
    {
      jobId: 'job_chaos',
      companyId: 'comp_chaos',
      issuedAt: new Date(now.getTime() - 1000),
      expiresAt: new Date(now.getTime() + 3600_000),
    },
    { ...process.env, DELIVERY_TRACKING_SECRET: SECRET } as NodeJS.ProcessEnv,
  );
  const rows = [
    {
      jobId: 'job_chaos',
      jobNumber: 'DEL-CHAOS',
      companyId: 'comp_chaos',
      status: 'rider_assigned',
      assignment: { assignmentId: 'asg_chaos', riderId: 'rider_chaos' },
      customerId: 'cust_chaos',
      tracking: {
        issuedAt: now,
        expiresAt: new Date(now.getTime() + 3600_000),
        tokenHash: hashDeliveryTrackingToken(token),
        revokedAt: null,
      },
    },
  ];
  const model = {
    findOne: jest.fn((filter: Record<string, any>) => {
      const found =
        rows.find((row) =>
          Object.entries(filter ?? {}).every(
            ([key, value]) => String((row as any)[key] ?? '') === String(value),
          ),
        ) ?? null;
      return { lean: async () => (found ? JSON.parse(JSON.stringify(found)) : null) };
    }),
  };
  const emptyModel = { findOne: jest.fn(() => ({ lean: async () => null })) };
  return { rows, jobModel: model, assignmentModel: emptyModel, zoneModel: emptyModel, token };
}

function makeGateway(
  models: ReturnType<typeof makeRealtimeModels>,
  shared: { sequences: DeliveryRealtimeSequenceService; buffer: DeliveryRealtimeBufferService },
) {
  const jwt = new JwtService();
  const config = {
    get: (key: string) => (key === 'app.jwtAccessSecret' ? 'jwt-chaos-secret' : undefined),
  } as unknown as ConfigService;
  const auth = new DeliveryRealtimeAuthService(jwt, config);
  const pubsub = new DeliveryRealtimePubSubService(undefined);
  const presence = new DeliveryPresenceService();
  const gateway = new DeliveryRealtimeGateway(
    auth,
    shared.sequences,
    pubsub,
    presence,
    shared.buffer,
    models.jobModel as any,
    models.assignmentModel as any,
    models.zoneModel as any,
  );
  return { gateway, pubsub, presence, auth };
}

const originalTrackingSecret = process.env.DELIVERY_TRACKING_SECRET;
const originalBufferSize = process.env.DELIVERY_REALTIME_BUFFER_SIZE;

beforeEach(() => {
  process.env.DELIVERY_TRACKING_SECRET = SECRET;
});

afterEach(() => {
  if (originalTrackingSecret === undefined) delete process.env.DELIVERY_TRACKING_SECRET;
  else process.env.DELIVERY_TRACKING_SECRET = originalTrackingSecret;
  if (originalBufferSize === undefined) delete process.env.DELIVERY_REALTIME_BUFFER_SIZE;
  else process.env.DELIVERY_REALTIME_BUFFER_SIZE = originalBufferSize;
});

describe('delivery chaos recovery (Chunk 7.6)', () => {
  it('recovers a killed WebSocket mid-job on a restarted node: reconnect resumes missed events exactly once', async () => {
    const models = makeRealtimeModels();
    const shared = {
      sequences: new DeliveryRealtimeSequenceService(undefined),
      buffer: new DeliveryRealtimeBufferService(undefined),
    };
    const nodeA = makeGateway(models, shared);
    const nodeB = makeGateway(models, shared);
    await nodeA.gateway.onModuleInit();
    await nodeB.gateway.onModuleInit();
    const cleanups: Array<() => Promise<void>> = [];
    try {
      const socket1 = new FakeSocket('sock_live', models.token);
      await nodeA.gateway.handleConnection(socket1 as any);
      const joined = await nodeA.gateway.handleJobSubscribe(socket1 as any, {
        jobId: 'job_chaos',
        lastSeq: 0,
      });
      expect(joined).toMatchObject({ ok: true, room: 'job:job_chaos', replayed: 0 });
      expect(nodeA.gateway.getLocalSocketIds()).toEqual(['sock_live']);

      // Live event before the socket dies arrives once on the owning node.
      const env1 = await nodeA.gateway.publishToJob('job_chaos', 'job:state_changed', {
        jobId: 'job_chaos',
        prevState: 'rider_assigned',
        nextState: 'en_route_pickup',
      });
      expect(env1.seq).toBe(1);
      expect(socket1.events('job:state_changed').map((entry) => entry.seq)).toEqual([1]);

      // WS node restart mid-job: old socket is gone and node A shuts down.
      socket1.disconnect();
      await nodeA.gateway.handleDisconnect(socket1 as any);
      await nodeA.gateway.onModuleDestroy();
      await nodeA.pubsub.onModuleDestroy();
      expect(nodeA.gateway.getLocalSocketIds()).toEqual([]);
      expect(nodeA.gateway.listPresence()).toEqual([]);

      // Events published while the client and node A are down still land in
      // the shared replay buffer through the surviving node B.
      const env2 = await nodeB.gateway.publishToJob('job_chaos', 'job:state_changed', {
        jobId: 'job_chaos',
        prevState: 'en_route_pickup',
        nextState: 'arrived_pickup',
      });
      expect(env2.seq).toBe(2);

      // Reconnect on node B with the last acked seq: exactly the missed event replays.
      const reconnected = new FakeSocket('sock_reconnected', models.token);
      await nodeB.gateway.handleConnection(reconnected as any);
      const resumed = await nodeB.gateway.handleJobSubscribe(reconnected as any, {
        jobId: 'job_chaos',
        lastSeq: 1,
        resume: true,
      });
      expect(resumed).toMatchObject({
        ok: true,
        room: 'job:job_chaos',
        resume: true,
        fromSeq: 1,
        replayed: 1,
        latestSeq: 2,
        hasGap: false,
      });
      expect(reconnected.events('job:state_changed').map((entry) => entry.seq)).toEqual([2]);

      // A freshly restarted node C publishes the next live event; the reconnected
      // socket receives it once (no duplicate fan-out across instances).
      const nodeC = makeGateway(models, shared);
      await nodeC.gateway.onModuleInit();
      cleanups.push(async () => {
        await nodeC.gateway.onModuleDestroy();
        await nodeC.pubsub.onModuleDestroy();
      });
      const env3 = await nodeC.gateway.publishToJob('job_chaos', 'job:state_changed', {
        jobId: 'job_chaos',
        prevState: 'arrived_pickup',
        nextState: 'picked_up',
      });
      expect(env3.seq).toBe(3);
      expect(reconnected.events('job:state_changed').map((entry) => entry.seq)).toEqual([2, 3]);
      expect(nodeB.gateway.listPresence().map((record) => record.socketId)).toEqual(['sock_reconnected']);
    } finally {
      for (const task of cleanups.reverse()) await task().catch(() => undefined);
      await nodeB.gateway.onModuleDestroy().catch(() => undefined);
      await nodeB.pubsub.onModuleDestroy().catch(() => undefined);
      await nodeA.gateway.onModuleDestroy().catch(() => undefined);
      await nodeA.pubsub.onModuleDestroy().catch(() => undefined);
    }
  });

  it('survives a Redis restart: rider lock falls back to memory and pubsub falls back locally, then recovers', async () => {
    let redisUp = false;
    const client: any = {
      set: jest.fn(async () => 'OK'),
      eval: jest.fn(async () => 1),
      publish: jest.fn(async () => 1),
    };
    const redis: any = {
      getClient: () => (redisUp ? client : null),
      connectionOptions: () => ({ host: '127.0.0.1', port: 6379 }),
    };

    const locks = new RiderLockService(redis);
    const pubsub = new DeliveryRealtimePubSubService(redis);
    const handler = jest.fn();
    try {
      await pubsub.subscribe('delivery:realtime', handler);
      redisUp = true;

      // Redis outage: lock acquire falls back to the in-process lock.
      client.set.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const fallback = await locks.acquire('rider_chaos', {
        jobId: 'job_chaos',
        ttlMs: 5000,
        waitMs: 25,
        env: {},
      });
      expect(fallback).toMatchObject({ mode: 'memory', riderId: 'rider_chaos', jobId: 'job_chaos' });
      await locks.release(fallback);
      // After Redis comes back the next acquire uses Redis mode again.
      const recoveredLock = await locks.acquire('rider_chaos', {
        jobId: 'job_chaos_2',
        ttlMs: 5000,
        waitMs: 25,
        env: {},
      });
      expect(recoveredLock).toMatchObject({ mode: 'redis', jobId: 'job_chaos_2' });
      await locks.release(recoveredLock);
      expect(client.eval).toHaveBeenCalledTimes(1);

      // Redis pub/sub publish outage: the same tenant event is delivered via
      // the local handler fallback exactly once; after Redis recovers the
      // normal Redis publish path resumes without a duplicate local emit.
      client.publish.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      await expect(pubsub.publish('delivery:realtime', { seq: 1 })).resolves.toBeUndefined();
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenLastCalledWith({ seq: 1 });

      await expect(pubsub.publish('delivery:realtime', { seq: 2 })).resolves.toBeUndefined();
      expect(client.publish).toHaveBeenCalledTimes(2);
      expect(client.publish).toHaveBeenLastCalledWith('delivery:realtime', JSON.stringify({ seq: 2 }));
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      await pubsub.onModuleDestroy();
    }
  });

  it('fails closed on routing/provider timeout then recovers when the provider responds again', async () => {
    const routing = {
      name: 'chaos-live-routing',
      live: true,
      devMode: false,
      route: jest.fn(),
    };
    const providers = { routing } as any;
    const distance = new DeliveryDistanceService(providers);

    routing.route.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const failed = await distance
      .route(ORIGIN, DEST, { allowApproximate: false })
      .catch((error) => error);
    expect(failed).toBeInstanceOf(ServiceUnavailableException);
    expect(failed.getResponse()).toMatchObject({
      code: 'ROUTING_PROVIDER_UNAVAILABLE',
    });

    routing.route.mockResolvedValueOnce({
      distanceKm: 5.5,
      durationMin: 18,
      approximate: false,
      source: 'chaos-live-routing',
      provider: 'chaos-live-routing',
    });
    const recovered = await distance.route(ORIGIN, DEST, { allowApproximate: false });
    expect(recovered).toMatchObject({
      distanceKm: 5.5,
      durationMin: 18,
      approximate: false,
      fallbackUsed: false,
      provider: 'chaos-live-routing',
    });

    // Map polyline provider timeout is labelled honest approximate fallback,
    // then uses exact provider geometry once the provider restarts.
    const map = new DeliveryMapService(providers);
    routing.route.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const approximate = await map.routePolyline(ORIGIN, DEST, { now: 1000 });
    expect(approximate).toMatchObject({ approximate: true, provider: 'chaos-live-routing' });
    map.clearRouteCache();
    routing.route.mockResolvedValueOnce({
      distanceKm: 5.5,
      durationMin: 18,
      approximate: false,
      source: 'chaos-live-routing',
      provider: 'chaos-live-routing',
      polyline: [ORIGIN, { lat: 12.95, lng: 77.61 }, DEST],
    });
    const exact = await map.routePolyline(ORIGIN, DEST, { now: 2000 });
    expect(exact).toMatchObject({
      approximate: false,
      provider: 'chaos-live-routing',
      distanceKm: 5.5,
      durationMin: 18,
    });
    expect(exact.points).toHaveLength(3);
  });

  it('keeps dev adapters out of production and fails closed when live UPI/payout providers are absent', async () => {
    const prodEnv: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
    const prodUpi = resolveUpiQrAdapter(prodEnv);
    expect(prodUpi).toBeInstanceOf(UnavailableUpiQrAdapter);
    const qrInput = {
      companyId: 'comp_chaos',
      jobId: 'job_chaos',
      amountPaise: 10000,
      currency: 'INR' as const,
    };
    const upiError = await prodUpi.createQr(qrInput).catch((error) => error);
    expect(upiError).toBeInstanceOf(ServiceUnavailableException);
    expect(upiError.getResponse()).toMatchObject({ code: 'UPI_QR_UNAVAILABLE' });

    const devUpi = resolveUpiQrAdapter({ NODE_ENV: 'test', DELIVERY_UPI_QR_PROVIDER: 'dev' });
    expect(devUpi).toBeInstanceOf(DevUpiQrAdapter);
    const qr = await devUpi.createQr({ ...qrInput, now: new Date('2026-12-20T10:00:00.000Z') });
    expect(qr).toMatchObject({ devMode: true, live: false, amountPaise: 10000 });

    const prodPayout = resolveRiderPayoutAdapter(prodEnv);
    const payoutError = await prodPayout
      .createPayout({
        batchId: 'rpay_chaos',
        companyId: 'comp_chaos',
        method: 'bank',
        totalAmount: 100,
        riderCount: 1,
        periodFrom: new Date('2026-12-01T00:00:00.000Z'),
        periodTo: new Date('2026-12-31T00:00:00.000Z'),
      })
      .catch((error) => error);
    expect(payoutError).toBeInstanceOf(ServiceUnavailableException);
    expect(payoutError.getResponse()).toMatchObject({ code: 'PAYOUT_PROVIDER_UNAVAILABLE' });

    const devPayout = resolveRiderPayoutAdapter({ NODE_ENV: 'test' });
    const result = await devPayout.createPayout({
      batchId: 'rpay_chaos',
      companyId: 'comp_chaos',
      method: 'bank',
      totalAmount: 100,
      riderCount: 1,
      periodFrom: new Date('2026-12-01T00:00:00.000Z'),
      periodTo: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(result).toMatchObject({ devMode: true, live: false, status: 'pending' });
    expect(result.reference).toMatch(/^dev_payout_/);
  });

  it('recovers booking lock contention after a lease owner crashes and its lease expires', async () => {
    const key = 'booking:slot:comp_chaos:slot_1';
    let doc: any = {
      _id: 'lock_crashed',
      lockKey: key,
      token: 'crashed-owner-token',
      owner: 'crashed-pod',
      leaseExpiresAt: new Date(Date.now() - 1000),
    };
    const model: any = {
      findOneAndUpdate: jest.fn(async (filter: any, update: any, opts: any) => {
        const now = new Date();
        const expired =
          !doc ||
          !doc.leaseExpiresAt ||
          new Date(doc.leaseExpiresAt).getTime() <= now.getTime() ||
          doc.token === undefined;
        if (!expired) {
          if (opts?.upsert) {
            const err: any = new Error('E11000 duplicate key');
            err.code = 11000;
            throw err;
          }
          return null;
        }
        doc = { ...(doc ?? {}), _id: 'lock_crashed', ...(update.$set ?? {}) };
        return { ...doc };
      }),
      updateOne: jest.fn(async (filter: any, update: any) => {
        if (!doc || doc.token !== filter.token) return { matchedCount: 0, modifiedCount: 0 };
        for (const [prop, value] of Object.entries(update.$set ?? {})) doc[prop] = value;
        for (const prop of Object.keys(update.$unset ?? {})) delete doc[prop];
        return { matchedCount: 1, modifiedCount: 1 };
      }),
    };
    const service = new DeliveryBookingLockService(model);
    let acquiredToken: string | undefined;
    const result = await service.withBookingLock(
      { companyId: 'comp_chaos', slotId: 'slot_1' },
      async () => {
        acquiredToken = doc.token;
        expect(acquiredToken).toBeTruthy();
        expect(acquiredToken).not.toBe('crashed-owner-token');
        return 'booked-after-recovery';
      },
      { waitMs: 100, pollMs: 5, ttlMs: 5000 },
    );
    expect(result).toBe('booked-after-recovery');
    expect(doc.token).toBeUndefined();
    expect(doc.leaseExpiresAt.getTime()).toBe(0);
  });
});
