import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { DeliveryRealtimeBufferService } from '../realtime/delivery-realtime-buffer.service';
import { DeliveryRealtimePubSubService } from '../realtime/delivery-realtime-pubsub.service';
import { DELIVERY_REALTIME_CHANNEL, jobRoom, type DeliveryRealtimeEnvelope } from '../realtime/delivery-realtime.types';
import { DeliveryTrackingController } from './delivery-tracking.controller';
import {
  DeliveryTrackingService,
  buildTrackingRealtimePatch,
} from './delivery-tracking.service';
import {
  DeliveryTrackingTokenService,
  hashDeliveryTrackingToken,
} from './delivery-tracking-token.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const SECRET = 'tracking-realtime-test-secret';
const ENV = { NODE_ENV: 'test', DELIVERY_TRACKING_SECRET: SECRET } as NodeJS.ProcessEnv;
const tokenService = new DeliveryTrackingTokenService();

function makeJob(tokenHash: string, overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-ABC123',
    companyId: 'comp_a',
    status: 'en_route_pickup',
    pickup: { locality: 'MG Road', city: 'Bengaluru', pincode: '560001', line1: '12 Residency Road' },
    drop: { locality: 'Koramangala', city: 'Bengaluru', pincode: '560034' },
    pricingSnapshot: { total: 139.24, durationMin: 18 },
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      rider: {
        name: 'Ravi Kumar',
        vehicleClass: '2W',
        rating: 4.8,
        vehicleNumberMasked: 'KA01**1234',
        phoneMasked: '98******10',
      },
    },
    riderLocation: {
      lat: 12.9716,
      lng: 77.5946,
      heading: 90,
      accuracyM: 8,
      updatedAt: new Date(NOW.getTime() - 5_000),
    },
    timeline: [
      { status: 'booked', at: new Date('2026-12-19T09:55:00.000Z'), actor: 'customer' },
      { status: 'rider_assigned', at: new Date('2026-12-19T09:58:00.000Z'), note: 'Rider assigned' },
    ],
    tracking: {
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 3600_000),
      tokenHash,
      revokedAt: null,
    },
    ...overrides,
  };
}

function makeEnv(secret = SECRET) {
  return { NODE_ENV: 'test', DELIVERY_TRACKING_SECRET: secret } as NodeJS.ProcessEnv;
}

function issueFor(now = NOW, env = ENV, jobId = 'job_1', companyId = 'comp_a') {
  return tokenService.issue({ jobId, companyId, now, env, ttlSeconds: 3600 });
}

function makeJobModel(state: { job: any | null }) {
  const findOne = jest.fn((filter: Record<string, any>) => ({
    lean: async () => {
      if (!state.job) return null;
      const matches = Object.entries(filter ?? {}).every(
        ([key, value]) => String(state.job[key] ?? '') === String(value),
      );
      return matches ? JSON.parse(JSON.stringify(state.job)) : null;
    },
  }));
  return { model: { findOne } as any, findOne };
}

function envelope(seq: number, jobId = 'job_1', overrides: Partial<DeliveryRealtimeEnvelope> = {}): DeliveryRealtimeEnvelope {
  return {
    v: 1,
    id: `drt_${jobId}_${seq}`,
    type: 'job:state_changed',
    room: jobRoom(jobId),
    stream: { type: 'job', id: jobId },
    seq,
    ts: new Date(NOW.getTime() + seq * 1000).toISOString(),
    data: { jobId, nextState: seq % 2 === 0 ? 'arrived_pickup' : 'en_route_pickup' },
    ...overrides,
  };
}

const cleanups: Array<() => Promise<void>> = [];
const originalEnv = {
  secret: process.env.DELIVERY_TRACKING_SECRET,
  heartbeat: process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS,
};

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
  jest.useRealTimers();
  if (originalEnv.secret === undefined) delete process.env.DELIVERY_TRACKING_SECRET;
  else process.env.DELIVERY_TRACKING_SECRET = originalEnv.secret;
  if (originalEnv.heartbeat === undefined) delete process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS;
  else process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS = originalEnv.heartbeat;
});

describe('delivery tracking status + token authorization (Chunk 4.2)', () => {
  it('returns the honest tracking read model with timeline, masked rider, location freshness and total', async () => {
    const issued = issueFor();
    const state = { job: makeJob(issued.tokenHash) as any };
    const { model, findOne } = makeJobModel(state);
    const service = new DeliveryTrackingService(model);

    const result = await service.getTracking(issued.token, { now: NOW, env: ENV });
    expect(findOne).toHaveBeenCalledWith({ companyId: 'comp_a', jobId: 'job_1' });
    expect(result).toEqual({
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-ABC123',
      status: 'en_route_pickup',
      rider: {
        name: 'Ravi Kumar',
        vehicleClass: '2W',
        rating: 4.8,
        vehicleNumberMasked: 'KA01**1234',
        phoneMasked: '98******10',
      },
      riderLocation: {
        lat: 12.9716,
        lng: 77.5946,
        heading: 90,
        accuracyM: 8,
        updatedAt: new Date(NOW.getTime() - 5_000).toISOString(),
        stale: false,
      },
      pickupArea: 'MG Road, Bengaluru',
      dropArea: 'Koramangala, Bengaluru',
      timeline: [
        { status: 'booked', at: '2026-12-19T09:55:00.000Z' },
        { status: 'rider_assigned', at: '2026-12-19T09:58:00.000Z', note: 'Rider assigned' },
      ],
      otpRequired: true,
      total: 139.24,
    });

    // Stale location is labelled stale rather than hidden/hidden-faked.
    state.job.riderLocation.updatedAt = new Date(NOW.getTime() - 31_000);
    const stale = await service.getTracking(issued.token, { now: NOW, env: ENV });
    expect(stale.riderLocation?.stale).toBe(true);

    // Missing location/rider snapshot stays omitted (no fabricated data).
    state.job.riderLocation = undefined;
    state.job.assignment = { assignmentId: 'asg_1', riderId: 'rider_1' };
    state.job.etaSec = 420;
    const light = await service.getTracking(issued.token, { now: NOW, env: ENV });
    expect(light.rider).toBeUndefined();
    expect(light.riderLocation).toBeUndefined();
    expect(light.etaSec).toBe(420);
  });

  it('projects customer action state (rating, cancellation snapshot, dispute) without raw PII', async () => {
    const issued = issueFor();
    const state = {
      job: makeJob(issued.tokenHash, {
        status: 'disputed',
        rating: 4,
        ratedAt: new Date('2026-12-19T09:59:00.000Z'),
        cancellation: {
          stage: 'before_assign',
          cancellationFee: 0,
          refundableAmount: 139.24,
          refundExecution: 'not_executed',
        },
        edgeCase: {
          dispute: {
            latestDisputeId: 'disp_1',
            activeDisputeId: 'disp_1',
            status: 'open',
            reason: 'late_delivery',
            openedAt: new Date('2026-12-19T09:59:30.000Z'),
            internalSecret: 'do-not-expose',
          },
        },
      }),
    };
    const { model } = makeJobModel(state);
    const service = new DeliveryTrackingService(model);
    const result = await service.getTracking(issued.token, { now: NOW, env: ENV });
    expect(result.rating).toBe(4);
    expect(result.ratedAt).toBe('2026-12-19T09:59:00.000Z');
    expect(result.cancellation).toEqual({
      stage: 'before_assign',
      cancellationFee: 0,
      refundableAmount: 139.24,
      refundExecution: 'not_executed',
    });
    expect(result.dispute).toEqual({
      disputeId: 'disp_1',
      activeDisputeId: 'disp_1',
      status: 'open',
      reason: 'late_delivery',
      openedAt: '2026-12-19T09:59:30.000Z',
    });
    expect(JSON.stringify(result)).not.toContain('internalSecret');
  });

  it('builds a safe realtime patch with rider, proof, receipt and action state (no raw PII)', async () => {
    const issued = issueFor();
    const state = {
      job: makeJob(issued.tokenHash, {
        status: 'delivered',
        proofOfPickup: { otpVerified: true, photos: ['p1'], capturedAt: new Date('2026-12-19T09:57:00.000Z') },
        proofOfDrop: { otpVerified: true, photos: ['d1'], signatureId: 'sig_1', capturedAt: new Date('2026-12-19T10:03:00.000Z') },
        timeline: [
          { status: 'booked', at: new Date('2026-12-19T09:50:00.000Z') },
          { status: 'delivered', at: new Date('2026-12-19T10:03:00.000Z') },
        ],
        rating: 5,
        ratedAt: new Date('2026-12-19T10:04:00.000Z'),
        edgeCase: {
          dispute: {
            latestDisputeId: 'disp_9',
            status: 'open',
            reason: 'damaged',
            openedAt: new Date('2026-12-19T10:05:00.000Z'),
          },
        },
        customerContact: { phone: '9876543210' },
        assignment: {
          riderId: 'rider_1',
          leaseToken: 'lease_secret',
          rider: {
            name: 'Ravi Kumar',
            vehicleClass: '2W',
            rating: 4.8,
            vehicleNumberMasked: 'KA01**1234',
            phoneMasked: '98******10',
            phone: '9123456780',
          },
        },
      }),
    };
    const patch = buildTrackingRealtimePatch(state.job, NOW);
    expect(patch.status).toBe('delivered');
    expect(patch.rider).toEqual({
      name: 'Ravi Kumar',
      vehicleClass: '2W',
      rating: 4.8,
      vehicleNumberMasked: 'KA01**1234',
      phoneMasked: '98******10',
    });
    expect(patch.proofOfPickup).toMatchObject({ stage: 'pickup', status: 'verified', photoCount: 1 });
    expect(patch.proofOfDrop).toMatchObject({
      stage: 'drop',
      status: 'verified',
      photoCount: 1,
      hasSignature: true,
    });
    expect(patch.receipt).toMatchObject({ total: 139.24, paymentStatus: 'pending' });
    expect(patch.rating).toBe(5);
    expect(patch.dispute).toMatchObject({ disputeId: 'disp_9', status: 'open', reason: 'damaged' });
    const serialized = JSON.stringify(patch);
    expect(serialized).not.toContain('9123456780');
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('lease_secret');
    expect(serialized).not.toContain('customerContact');
  });

  it('includes verified pickup/drop coords + route polyline when map adapter is wired', async () => {
    const issued = issueFor();
    const state = {
      job: makeJob(issued.tokenHash, {
        pickup: { locality: 'MG Road', city: 'Bengaluru', geo: { lat: 12.9716, lng: 77.5946 } },
        drop: { locality: 'Koramangala', city: 'Bengaluru', geo: { lat: 12.935, lng: 77.624 } },
      }),
    };
    const maps = {
      routePolyline: jest.fn(async () => ({
        source: 'dev-haversine',
        provider: 'dev-haversine',
        approximate: true,
        points: [
          { lat: 12.9716, lng: 77.5946 },
          { lat: 12.953, lng: 77.609 },
          { lat: 12.935, lng: 77.624 },
        ],
      })),
    };
    const service = new DeliveryTrackingService(makeJobModel(state).model, maps as any);
    const result = await service.getTracking(issued.token, { now: NOW, env: ENV });
    expect(result.pickupGeo).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(result.dropGeo).toEqual({ lat: 12.935, lng: 77.624 });
    expect(result.routePolyline).toEqual({
      source: 'dev-haversine',
      provider: 'dev-haversine',
      approximate: true,
      points: [
        { lat: 12.9716, lng: 77.5946 },
        { lat: 12.953, lng: 77.609 },
        { lat: 12.935, lng: 77.624 },
      ],
    });
    expect(maps.routePolyline).toHaveBeenCalledWith(
      { lat: 12.9716, lng: 77.5946 },
      { lat: 12.935, lng: 77.624 },
      expect.objectContaining({ env: ENV }),
    );
  });

  it('returns a safe proof summary and completion receipt without leaking raw OTP/contact/provider data', async () => {
    const issued = issueFor();
    const deliveredAt = new Date('2026-12-19T09:59:00.000Z');
    const state = {
      job: makeJob(issued.tokenHash, {
        status: 'delivered',
        proofOfPickup: {
          otpVerified: true,
          photos: ['photo_1', 'photo_2'],
          signatureId: 'sig_1',
          capturedAt: new Date('2026-12-19T09:56:00.000Z'),
          rawOtp: '4821',
          geo: { lat: 12.9716, lng: 77.5946 },
        },
        proofOfDrop: { otpVerified: false, photoIds: ['photo_3'] },
        arrival: {
          pickup: { verified: true, distanceM: 42, serverGeo: { lat: 12.9717, lng: 77.5947 } },
          drop: { verified: true, distanceM: 63 },
        },
        payment: {
          mode: 'prepaid',
          status: 'paid',
          currency: 'INR',
          disclosure: 'Dev payment adapter (no-op): no real money was charged.',
          providerOrderId: 'order_secret_123',
        },
        timeline: [
          { status: 'booked', at: new Date('2026-12-19T09:50:00.000Z') },
          { status: 'picked_up', at: new Date('2026-12-19T09:56:30.000Z') },
          { status: 'delivered', at: deliveredAt },
        ],
      }),
    };
    const service = new DeliveryTrackingService(makeJobModel(state).model);
    const result = await service.getTracking(issued.token, { now: NOW, env: ENV });

    expect(result.proofOfPickup).toEqual({
      stage: 'pickup',
      status: 'verified',
      otpVerified: true,
      photoCount: 2,
      hasSignature: true,
      capturedAt: '2026-12-19T09:56:00.000Z',
      arrivalVerified: true,
      arrivalDistanceM: 42,
    });
    expect(result.proofOfDrop).toEqual({
      stage: 'drop',
      status: 'pending',
      otpVerified: false,
      photoCount: 1,
      arrivalVerified: true,
      arrivalDistanceM: 63,
    });
    expect(result.receipt).toEqual({
      jobNumber: 'DEL-20261219-ABC123',
      total: 139.24,
      currency: 'INR',
      paymentMode: 'prepaid',
      paymentStatus: 'paid',
      deliveredAt: deliveredAt.toISOString(),
      paymentDisclosure: 'Dev payment adapter (no-op): no real money was charged.',
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('rawOtp');
    expect(serialized).not.toContain('4821');
    expect(serialized).not.toContain('order_secret_123');
    expect(serialized).not.toContain('serverGeo');
  });

  it('rejects tampered, expired, revoked, rotated and unknown-job tracking tokens', async () => {
    const issued = issueFor();
    const state = { job: makeJob(issued.tokenHash) as any };
    const service = new DeliveryTrackingService(makeJobModel(state).model);

    const tampered = `${issued.token.slice(0, -1)}${issued.token.endsWith('A') ? 'B' : 'A'}`;
    await expect(service.getTracking(tampered, { now: NOW, env: ENV })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.getTracking(issued.token, { now: new Date(NOW.getTime() + 3600_000), env: ENV }),
    ).rejects.toThrow(/expired/i);
    await expect(
      service.getTracking(issued.token, { now: NOW, env: makeEnv('different-secret') }),
    ).rejects.toThrow(/Invalid tracking token/);

    state.job.tracking.revokedAt = NOW;
    await expect(service.getTracking(issued.token, { now: NOW, env: ENV })).rejects.toThrow(/revoked/i);
    state.job.tracking.revokedAt = null;

    state.job.tracking.tokenHash = hashDeliveryTrackingToken('a-new-rotated-token');
    await expect(service.getTracking(issued.token, { now: NOW, env: ENV })).rejects.toThrow(/no longer valid/i);

    state.job = null;
    await expect(service.getTracking(issued.token, { now: NOW, env: ENV })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('delivery tracking poll + SSE fallback endpoints (Chunk 4.2)', () => {
  function makeController(baseNow: Date = new Date()) {
    const issued = issueFor(baseNow);
    const state = {
      job: makeJob(issued.tokenHash, {
        tracking: {
          issuedAt: baseNow,
          expiresAt: new Date(baseNow.getTime() + 3600_000),
          tokenHash: issued.tokenHash,
          revokedAt: null,
        },
      }) as any,
    };
    const { model } = makeJobModel(state);
    const tracking = new DeliveryTrackingService(model);
    const buffer = new DeliveryRealtimeBufferService(undefined);
    const pubsub = new DeliveryRealtimePubSubService(undefined);
    const controller = new DeliveryTrackingController(tracking, buffer, pubsub);
    cleanups.push(async () => {
      await pubsub.onModuleDestroy();
    });
    return { issued, state, controller, buffer, pubsub, tracking };
  }

  it('returns buffered events after lastSeq with truncation metadata and validates lastSeq', async () => {
    const { issued, controller, buffer } = makeController();
    for (let seq = 1; seq <= 5; seq += 1) await buffer.append(envelope(seq));

    const polled = await controller.poll(issued.token, '2');
    expect(polled).toMatchObject({
      jobId: 'job_1',
      room: 'job:job_1',
      stream: { type: 'job', id: 'job_1' },
      fromSeq: 2,
      latestSeq: 5,
      earliestSeq: 1,
      truncated: false,
      heartbeatIntervalMs: 15_000,
    });
    expect(polled.events.map((entry) => entry.seq)).toEqual([3, 4, 5]);
    expect(polled.events.every((entry) => entry.stream.id === 'job_1')).toBe(true);

    // No lastSeq defaults to 0; cursor beyond head returns no events; gap flagged if trimmed.
    const fromStart = await controller.poll(issued.token, undefined);
    expect(fromStart.events.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5]);
    const ahead = await controller.poll(issued.token, '99');
    expect(ahead.events).toEqual([]);
    expect(ahead.fromSeq).toBe(99);
    expect(ahead.latestSeq).toBe(99);

    buffer.clearMemory('job', 'job_1');
    for (const seq of [8, 9]) await buffer.append(envelope(seq));
    const trimmed = await controller.poll(issued.token, '5');
    expect(trimmed).toMatchObject({ fromSeq: 5, earliestSeq: 8, latestSeq: 9, truncated: true });
    expect(trimmed.events.map((entry) => entry.seq)).toEqual([8, 9]);

    await expect(controller.poll(issued.token, 'abc')).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.poll(issued.token, '-1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.poll('bad.token', '0')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('streams SSE replay from lastSeq, live pubsub events once, heartbeat comments and cleans up on close', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    process.env.DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS = '1000';
    const { issued, controller, buffer, pubsub } = makeController();
    await buffer.append(envelope(1));
    await buffer.append(envelope(2));
    await buffer.append(envelope(3));

    class FakeRes extends EventEmitter {
      statusCode = 0;
      headers: Record<string, any> = {};
      chunks: string[] = [];
      writableEnded = false;
      flushHeaders = jest.fn();
      status(code: number) {
        this.statusCode = code;
        return this;
      }
      setHeader(key: string, value: any) {
        this.headers[key.toLowerCase()] = value;
        return this;
      }
      write(chunk: string) {
        if (this.writableEnded) throw new Error('write after end');
        this.chunks.push(String(chunk));
        return true;
      }
      end() {
        this.writableEnded = true;
        this.emit('close');
        return this;
      }
      get text() {
        return this.chunks.join('');
      }
    }
    const req = new EventEmitter() as any;
    const res = new FakeRes() as any;

    await controller.stream(issued.token, '1', req, res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(res.flushHeaders).toHaveBeenCalled();
    expect(res.text).toContain('event: realtime:ready');
    expect(res.text).toContain(JSON.stringify(envelope(2)));
    expect(res.text).toContain(JSON.stringify(envelope(3)));
    expect(res.text).not.toContain(envelope(1).id);

    // Heartbeat comment while connected.
    jest.advanceTimersByTime(1000);
    expect(res.text).toContain(': heartbeat ');

    // Live event through the pubsub channel is written once; duplicates and other rooms are ignored.
    const live4 = envelope(4, 'job_1', { type: 'rider:location_update' });
    await pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: 'job:job_1',
      event: live4.type,
      envelope: live4,
    });
    expect(res.text).toContain(JSON.stringify(live4));
    const beforeDuplicate = res.chunks.length;
    await pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: 'job:job_1',
      event: live4.type,
      envelope: live4,
    });
    await pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: 'job:job_2',
      event: 'job:state_changed',
      envelope: envelope(1, 'job_2'),
    });
    expect(res.chunks.length).toBe(beforeDuplicate);

    // Unknown event or mismatched envelope.room is ignored by the SSE handler.
    await pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: 'job:job_1',
      event: 'wrong:type',
      envelope: envelope(5),
    });
    expect(res.text).not.toContain(envelope(5).id);

    // Closing the response unsubscribes and stops the heartbeat; no writes after close.
    const chunkCountAtClose = res.chunks.length;
    req.emit('aborted');
    expect(res.writableEnded).toBe(true);
    jest.advanceTimersByTime(5000);
    await pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: 'job:job_1',
      event: 'job:state_changed',
      envelope: envelope(6),
    });
    expect(res.chunks.length).toBe(chunkCountAtClose);
  });

  it('rejects an invalid tracking token before writing SSE headers', async () => {
    const { controller } = makeController();
    const res = {
      status: jest.fn(),
      setHeader: jest.fn(),
      flushHeaders: jest.fn(),
      write: jest.fn(),
      end: jest.fn(),
      on: jest.fn(),
    } as any;
    const req = { on: jest.fn() } as any;
    await expect(controller.stream('not-a-valid-token', '0', req, res)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(res.write).not.toHaveBeenCalled();
  });
});
