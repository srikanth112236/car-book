import { RidesBackboneWorkerService } from './rides-backbone.worker.service';
import { RidesBackboneService } from './rides-backbone.service';
import { FakeBackboneRedis } from './rides-backbone.test-helpers';
import { createInMemoryModel } from '../rides/ride-test.models';
import {
  RIDE_BACKBONE_KEYS,
  buildRideBackboneStreamEvent,
  decodeRideBackboneFields,
  encodeRideBackboneFields,
} from './rides-backbone.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const PARTITION = 'hyderabad:zone-a';
const ENV = {
  NODE_ENV: 'test',
  RIDES_BACKBONE_MAX_ATTEMPTS: '2',
  RIDES_BACKBONE_RETRY_BASE_MS: '100',
  RIDES_BACKBONE_RETRY_MAX_MS: '1000',
  RIDES_BACKBONE_DRAIN_BATCH: '10',
  RIDES_BACKBONE_DELAYED_BATCH: '10',
  RIDES_BACKBONE_WORKER_POLL_MS: '1000',
  RIDES_BACKBONE_CONSUMER: 'test-worker',
} as NodeJS.ProcessEnv;

function harness() {
  const rides = createInMemoryModel({ name: 'rides' });
  const client = new FakeBackboneRedis();
  const backbone = new RidesBackboneService(
    { getClient: () => client, ready: true } as any,
    rides.model as any,
  );
  const worker = new RidesBackboneWorkerService(backbone, undefined);
  return { rides, client, backbone, worker };
}

async function pushEvent(
  client: FakeBackboneRedis,
  overrides: Record<string, any> = {},
) {
  const fields = buildRideBackboneStreamEvent({
    kind: 'delayed_job',
    type: 'offer_expiry',
    companyId: 'comp_a',
    rideId: 'rd_1',
    zoneId: 'zone_a',
    city: 'Hyderabad',
    partition: PARTITION,
    eventId: 'evt_1',
    attempts: 0,
    payload: { jobId: 'offer-expiry:ro_1', offerId: 'ro_1' },
    createdAt: NOW,
    ...overrides,
  });
  const id = await client.xadd(
    RIDE_BACKBONE_KEYS.stream(PARTITION),
    'MAXLEN',
    '~',
    '100',
    '*',
    ...encodeRideBackboneFields(fields),
  );
  await client.sadd(RIDE_BACKBONE_KEYS.partitions(), PARTITION);
  return id;
}

function streamLen(client: FakeBackboneRedis): number {
  return client.streams.get(RIDE_BACKBONE_KEYS.stream(PARTITION))?.length ?? 0;
}

function dlqEntries(client: FakeBackboneRedis) {
  return (client.streams.get(RIDE_BACKBONE_KEYS.dlq(PARTITION)) ?? []).map((entry) =>
    decodeRideBackboneFields(entry.fields),
  );
}

describe('RidesBackboneWorkerService (Phase 8.2)', () => {
  it('runs worker loops only for worker-capable roles', () => {
    const { worker } = harness();
    expect(worker.shouldRun({ NODE_ENV: 'test' })).toBe(true);
    expect(worker.shouldRun({ NODE_ENV: 'production' })).toBe(false);
    expect(
      worker.shouldRun({ NODE_ENV: 'production', RIDES_WORKER_ROLE: 'api' }),
    ).toBe(false);
    expect(
      worker.shouldRun({ NODE_ENV: 'production', RIDES_WORKER_ROLE: 'worker' }),
    ).toBe(true);
    expect(
      worker.shouldRun({
        NODE_ENV: 'production',
        RIDES_WORKER_ROLE: 'worker',
        RIDES_BACKBONE_WORKER_ENABLED: 'false',
      }),
    ).toBe(false);
  });

  it('drains delayed offer expiry jobs through dispatch.expireDueOffers and acknowledges them', async () => {
    const { client, backbone, worker } = harness();
    const ride = {
      rideId: 'rd_1',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      dispatch: { zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' } },
    };
    await backbone.scheduleOfferExpiry(
      ride,
      { offerId: 'ro_1', riderId: 'rider_1', wave: 1, expiresAt: NOW.toISOString() },
      { now: NOW, env: ENV },
    );
    const promote = await backbone.promoteDelayedJobs({ now: NOW, env: ENV });
    expect(promote.promoted).toBe(1);
    expect(streamLen(client)).toBe(1);
    const dispatch = {
      expireDueOffers: jest.fn(async () => ({ expiredCount: 1 })),
      tick: jest.fn(async () => ({})),
    };
    const result = await worker.drainAllPartitions({
      now: NOW,
      env: ENV,
      dispatch,
    });
    expect(result).toMatchObject({ partitions: 1, drained: 1, ok: 1, retried: 0, dlq: 0 });
    expect(dispatch.expireDueOffers).toHaveBeenCalledWith({
      companyId: 'comp_a',
      rideId: 'rd_1',
      now: NOW,
      env: ENV,
    });
    expect(dispatch.tick).not.toHaveBeenCalled();
    expect(streamLen(client)).toBe(0);
    expect(client.pendingIds(RIDE_BACKBONE_KEYS.stream(PARTITION), 'rides-workers')).toEqual([]);
  });

  it('runs waiting/ride expiry ticks and acknowledges ride_event outbox entries without side effects', async () => {
    const { client, worker } = harness();
    await pushEvent(client, {
      eventId: 'evt_waiting',
      kind: 'delayed_job',
      type: 'waiting_tick',
      payload: { jobId: 'waiting-tick:rd_1', stage: 'pickup' },
    });
    await pushEvent(client, {
      eventId: 'evt_ride_expiry',
      kind: 'delayed_job',
      type: 'ride_expiry',
      payload: { jobId: 'ride-expiry:rd_1' },
    });
    await pushEvent(client, {
      eventId: 'evt_outbox',
      kind: 'ride_event',
      type: 'ride.created',
      payload: '{"seq":1}',
    });
    const dispatch = {
      expireDueOffers: jest.fn(async () => ({ expiredCount: 0 })),
      tick: jest.fn(async () => ({ expiredOffersCount: 0, searchAdvances: [1, 2] })),
    };
    const result = await worker.drainAllPartitions({ now: NOW, env: ENV, dispatch });
    expect(result).toMatchObject({ drained: 3, ok: 3, retried: 0, dlq: 0 });
    expect(dispatch.tick).toHaveBeenCalledTimes(2);
    expect(dispatch.tick).toHaveBeenCalledWith({
      companyId: 'comp_a',
      now: NOW,
      env: ENV,
      limit: 25,
    });
    expect(dispatch.expireDueOffers).not.toHaveBeenCalled();
    expect(streamLen(client)).toBe(0);
  });

  it('schedules transient failures with backoff and moves exhausted attempts to the DLQ, then replays', async () => {
    const { client, backbone, worker } = harness();
    await pushEvent(client, { eventId: 'evt_retry', attempts: 0 });
    const failure: any = new Error('dispatch timeout');
    failure.code = 'DISPATCH_TIMEOUT';
    const failingDispatch = {
      expireDueOffers: jest.fn(async () => {
        throw failure;
      }),
      tick: jest.fn(async () => ({})),
    };
    const first = await worker.runOnce({
      now: NOW,
      env: ENV,
      dispatch: failingDispatch,
      skipRelay: true,
    });
    expect(first).toMatchObject({ ran: true, drained: 1, ok: 0, retried: 1, dlq: 0, errors: 0 });
    expect(streamLen(client)).toBe(0);
    const delayedKey = RIDE_BACKBONE_KEYS.delayed(PARTITION);
    expect(await client.zcard(delayedKey)).toBe(1);
    const retryMember = (await client.zrangebyscore(delayedKey, '-inf', '+inf'))[0];
    const retryJob = JSON.parse(retryMember);
    expect(retryJob).toMatchObject({
      jobId: 'retry:evt_retry:1',
      kind: 'stream_retry',
      type: 'stream_retry',
      partition: PARTITION,
      attempts: 1,
      dueAt: new Date(NOW.getTime() + 100).toISOString(),
    });
    expect(retryJob.payload.event.eventId).toBe('evt_retry');

    // Due retry is promoted with attempts=1; second failure exhausts max attempts (2) -> DLQ.
    const second = await worker.runOnce({
      now: new Date(NOW.getTime() + 1_000),
      env: ENV,
      dispatch: failingDispatch,
      skipRelay: true,
    });
    expect(second).toMatchObject({ drained: 1, ok: 0, retried: 0, dlq: 1, errors: 0 });
    expect(streamLen(client)).toBe(0);
    expect(await client.zcard(delayedKey)).toBe(0);
    const dlq = dlqEntries(client);
    expect(dlq).toHaveLength(1);
    expect(dlq[0]).toMatchObject({
      eventId: 'evt_retry',
      kind: 'delayed_job',
      type: 'offer_expiry',
      attempts: '2',
      dlqCode: 'DISPATCH_TIMEOUT',
      dlqMessage: 'dispatch timeout',
      partition: PARTITION,
    });

    // Replay puts the original event back with a fresh attempts budget.
    const replay = await backbone.replayDlq({
      partition: PARTITION,
      env: ENV,
      now: new Date(NOW.getTime() + 2_000),
    });
    expect(replay).toEqual({ partition: PARTITION, replayed: 1, skipped: 0 });
    expect(dlqEntries(client)).toHaveLength(0);
    expect(streamLen(client)).toBe(1);
    const successDispatch = {
      expireDueOffers: jest.fn(async () => ({ expiredCount: 1 })),
      tick: jest.fn(async () => ({})),
    };
    const third = await worker.runOnce({
      now: new Date(NOW.getTime() + 3_000),
      env: ENV,
      dispatch: successDispatch,
      skipRelay: true,
    });
    expect(third).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0 });
    expect(streamLen(client)).toBe(0);
    expect(dlqEntries(client)).toHaveLength(0);
  });

  it('dead-letters permanent errors and malformed entries immediately without retry', async () => {
    const { client, worker } = harness();
    await pushEvent(client, {
      eventId: 'evt_unknown_job',
      kind: 'delayed_job',
      type: 'not_a_job',
      attempts: 0,
    });
    await client.xadd(
      RIDE_BACKBONE_KEYS.stream(PARTITION),
      '*',
      ...encodeRideBackboneFields({ kind: 'ride_event', type: 'ride.created' }),
    );
    const result = await worker.drainAllPartitions({ now: NOW, env: ENV });
    expect(result).toMatchObject({ drained: 2, ok: 0, retried: 0, dlq: 2, errors: 0 });
    expect(streamLen(client)).toBe(0);
    expect(await client.zcard(RIDE_BACKBONE_KEYS.delayed(PARTITION))).toBe(0);
    const dlq = dlqEntries(client);
    expect(dlq.map((entry) => entry.dlqCode).sort()).toEqual([
      'BACKBONE_INVALID_EVENT',
      'BACKBONE_INVALID_JOB_TYPE',
    ]);
    expect(dlq.every((entry) => entry.attempts === '1')).toBe(true);
  });

  it('reclaims stale pending entries after a worker crash and still moves/acks them', async () => {
    const { client, backbone, worker } = harness();
    await pushEvent(client, { eventId: 'evt_pending', attempts: 0 });
    await backbone.ensureGroup(PARTITION, { env: ENV });
    // Simulate a worker crash after XREADGROUP: entry is pending, not acked.
    const key = RIDE_BACKBONE_KEYS.stream(PARTITION);
    const firstRead = await client.xreadgroup(
      'GROUP',
      'rides-workers',
      'crashed-worker',
      'COUNT',
      '10',
      'STREAMS',
      key,
      '>',
    );
    expect(firstRead).toBeTruthy();
    const pendingId = client.pendingIds(key, 'rides-workers')[0];
    client.setPendingIdle(key, 'rides-workers', pendingId, 1_000_000);
    const dispatch = {
      expireDueOffers: jest.fn(async () => ({ expiredCount: 1 })),
      tick: jest.fn(async () => ({})),
    };
    const result = await worker.drainAllPartitions({ now: NOW, env: ENV, dispatch });
    expect(result).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0 });
    expect(dispatch.expireDueOffers).toHaveBeenCalledTimes(1);
    expect(streamLen(client)).toBe(0);
    expect(client.pendingIds(key, 'rides-workers')).toEqual([]);
  });

  it('fans consumed ride_event outbox entries out to realtime Pub/Sub best-effort', async () => {
    const { client, backbone, worker } = harness();
    await pushEvent(client, {
      eventId: 'evt_pub_1',
      kind: 'ride_event',
      type: 'ride.state_changed',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      payload: {
        seq: 4,
        sentAt: '2026-12-21T10:03:00.000Z',
        data: { from: 'arrived_drop', to: 'payment_pending' },
      },
    });
    const pubsub = { publishRideEvent: jest.fn(async () => ({ published: true })) };
    const result = await worker.drainAllPartitions({ now: NOW, env: ENV, pubsub });
    expect(result).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0, errors: 0 });
    expect(pubsub.publishRideEvent).toHaveBeenCalledWith({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      event: {
        seq: 4,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:03:00.000Z',
        data: { from: 'arrived_drop', to: 'payment_pending' },
      },
    });
    expect(streamLen(client)).toBe(0);

    // Pub/Sub failure is best-effort: persisted log + polling fallback win,
    // so the stream entry is still acknowledged without DLQ/retry.
    await pushEvent(client, {
      eventId: 'evt_pub_2',
      kind: 'ride_event',
      type: 'ride.state_changed',
      payload: { seq: 5, sentAt: NOW.toISOString(), data: { to: 'completed' } },
    });
    const failing = {
      publishRideEvent: jest.fn(async () => {
        throw new Error('redis pubsub down');
      }),
    };
    const second = await worker.drainAllPartitions({ now: NOW, env: ENV, pubsub: failing });
    expect(second).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0, errors: 0 });
    expect(streamLen(client)).toBe(0);
    expect(await backbone.listDlq({ partition: PARTITION })).toEqual([]);
  });

  it('dispatches ride.created + ride.state_changed events to RidePushDispatcherService best-effort', async () => {
    const { client, worker } = harness();
    const notifications = {
      dispatchRideLifecycleCreated: jest.fn(async () => ({})),
      dispatchRideTransition: jest.fn(async () => ({})),
    };
    await pushEvent(client, {
      eventId: 'evt_notify_created',
      kind: 'ride_event',
      type: 'ride.created',
      payload: {
        seq: 1,
        sentAt: NOW.toISOString(),
        data: { status: 'searching_driver' },
      },
    });
    await pushEvent(client, {
      eventId: 'evt_notify_state',
      kind: 'ride_event',
      type: 'ride.state_changed',
      payload: {
        seq: 4,
        sentAt: NOW.toISOString(),
        data: { from: 'en_route_pickup', to: 'arrived_pickup', status: 'arrived_pickup' },
      },
    });
    const result = await worker.drainAllPartitions({ now: NOW, env: ENV, notifications });
    expect(result).toMatchObject({ drained: 2, ok: 2, retried: 0, dlq: 0, errors: 0 });
    expect(notifications.dispatchRideLifecycleCreated).toHaveBeenCalledWith({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 1,
      status: 'searching_driver',
      now: NOW,
      env: ENV,
    });
    expect(notifications.dispatchRideTransition).toHaveBeenCalledWith({
      companyId: 'comp_a',
      rideId: 'rd_1',
      seq: 4,
      toStatus: 'arrived_pickup',
      now: NOW,
      env: ENV,
    });
    expect(streamLen(client)).toBe(0);

    // Notification failure must not block ack/retry/DLQ of the ride event.
    await pushEvent(client, {
      eventId: 'evt_notify_fail',
      kind: 'ride_event',
      type: 'ride.state_changed',
      payload: {
        seq: 5,
        sentAt: NOW.toISOString(),
        data: { from: 'arrived_pickup', to: 'cancelled_by_customer' },
      },
    });
    const failing = {
      dispatchRideTransition: jest.fn(async () => {
        throw new Error('push pipeline down');
      }),
    };
    const failed = await worker.drainAllPartitions({
      now: NOW,
      env: ENV,
      notifications: failing,
    });
    expect(failed).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0, errors: 0 });
    expect(failing.dispatchRideTransition).toHaveBeenCalledWith(
      expect.objectContaining({ toStatus: 'cancelled_by_customer', seq: 5 }),
    );
    expect(streamLen(client)).toBe(0);
  });
});
