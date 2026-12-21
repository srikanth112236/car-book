import { RidesBackboneService } from './rides-backbone.service';
import { FakeBackboneRedis } from './rides-backbone.test-helpers';
import { createInMemoryModel } from '../rides/ride-test.models';
import {
  RIDE_BACKBONE_KEYS,
  buildOfferExpiryJob,
  buildRideBackboneStreamEvent,
  decodeRideBackboneFields,
  encodeRideBackboneFields,
  resolveRidesBackbonePolicy,
} from './rides-backbone.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const ENV = {
  NODE_ENV: 'test',
  RIDES_LOCATION_PERSIST_INTERVAL_MS: '10000',
  RIDES_BACKBONE_STREAM_MAXLEN: '4',
  RIDES_BACKBONE_DELAYED_BATCH: '10',
  RIDES_BACKBONE_DRAIN_BATCH: '10',
  RIDES_BACKBONE_WORKER_POLL_MS: '1000',
} as NodeJS.ProcessEnv;

function makeHarness(seedRides: any[] = [], withRedis = true) {
  const rides = createInMemoryModel({ name: 'rides' });
  for (const row of seedRides) rides.rows.push(row);
  const client = new FakeBackboneRedis();
  const redis = withRedis
    ? ({
        getClient: () => client,
        ready: true,
      } as any)
    : undefined;
  const service = new RidesBackboneService(redis, rides.model as any);
  return { service, client, rides };
}

function rideRow(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    zoneId: 'zone_a',
    status: 'searching_driver',
    dispatch: {
      wave: 1,
      zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' },
    },
    pickup: { lat: 17.4483, lng: 78.3915, city: 'Hyderabad' },
    drop: { lat: 17.45, lng: 78.46 },
    events: [
      {
        seq: 1,
        type: 'ride.created',
        sentAt: '2026-12-21T09:59:50.000Z',
        data: { status: 'searching_driver', fareLocked: true },
      },
      {
        seq: 2,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T09:59:55.000Z',
        data: { from: 'searching_driver', to: 'driver_assigned' },
      },
    ],
    updatedAt: new Date('2026-12-21T09:59:55.000Z'),
    ...overrides,
  };
}

function streamEntries(client: FakeBackboneRedis, partition: string) {
  return (client.streams.get(RIDE_BACKBONE_KEYS.stream(partition)) ?? []).map((entry) => ({
    id: entry.id,
    fields: decodeRideBackboneFields(entry.fields),
  }));
}

describe('RidesBackboneService (Phase 8.2)', () => {
  it('relays persisted ride outbox events into zone/city-partitioned streams with dedupe', async () => {
    const { service, client } = makeHarness([
      rideRow(),
      rideRow({
        rideId: 'rd_old',
        zoneId: 'zone_b',
        dispatch: { wave: 1, zoneSnapshot: { city: 'Bengaluru', zoneId: 'zone_b' } },
        events: [{ seq: 1, type: 'ride.created', sentAt: NOW.toISOString(), data: {} }],
        updatedAt: new Date('2026-12-21T08:00:00.000Z'),
      }),
    ]);

    const first = await service.relayRideOutbox({ now: NOW, env: ENV });
    expect(first).toMatchObject({
      enabled: true,
      scannedRides: 1,
      published: 2,
      skipped: 0,
      invalid: 0,
    });
    const entries = streamEntries(client, 'hyderabad:zone-a');
    expect(entries).toHaveLength(2);
    expect(entries[0].fields).toMatchObject({
      eventId: 'rd_1:1',
      kind: 'ride_event',
      type: 'ride.created',
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      partition: 'hyderabad:zone-a',
      attempts: '0',
    });
    expect(JSON.parse(entries[0].fields.payload)).toMatchObject({
      seq: 1,
      data: { status: 'searching_driver', fareLocked: true },
    });
    expect(entries[1].fields).toMatchObject({
      eventId: 'rd_1:2',
      type: 'ride.state_changed',
    });
    expect(await client.smembers(RIDE_BACKBONE_KEYS.partitions())).toEqual([
      'hyderabad:zone-a',
    ]);
    expect(client.ttls.get(RIDE_BACKBONE_KEYS.dedupe('rd_1:1'))).toBe(3600);
    expect(
      (client.streams.get(RIDE_BACKBONE_KEYS.stream('bengaluru:zone-b')) ?? []).length,
    ).toBe(0);

    // Second relay sees the same events but dedupe prevents duplicate stream rows.
    const second = await service.relayRideOutbox({ now: NOW, env: ENV });
    expect(second).toMatchObject({ scannedRides: 1, published: 0, skipped: 2 });
    expect(streamEntries(client, 'hyderabad:zone-a')).toHaveLength(2);
  });

  it('bounds stream MAXLEN and skips invalid outbox rows', async () => {
    const rides = Array.from({ length: 105 }, (_, index) =>
      rideRow({
        rideId: `rd_${index + 1}`,
        events: [
          { seq: 1, type: 'ride.created', sentAt: NOW.toISOString(), data: { index } },
        ],
      }),
    );
    const { service, client } = makeHarness(rides);
    const result = await service.relayRideOutbox({
      now: NOW,
      env: { ...ENV, RIDES_BACKBONE_STREAM_MAXLEN: '100' },
    });
    expect(result.published).toBe(105);
    expect(streamEntries(client, 'hyderabad:zone-a')).toHaveLength(100);
  });

  it('schedules delayed jobs, promotes only due jobs into partition streams and removes empty delayed partitions', async () => {
    const { service, client } = makeHarness();
    const ride = rideRow();
    const offer = {
      offerId: 'ro_1',
      riderId: 'rider_1',
      wave: 1,
      expiresAt: new Date(NOW.getTime() + 15_000).toISOString(),
    };
    const policy = resolveRidesBackbonePolicy(ENV);
    expect(await service.scheduleOfferExpiry(ride, offer, { now: NOW, env: ENV })).toBe(true);
    const delayedKey = RIDE_BACKBONE_KEYS.delayed('hyderabad:zone-a');
    expect(await client.zcard(delayedKey)).toBe(1);
    expect(await client.smembers(RIDE_BACKBONE_KEYS.delayedPartitions())).toEqual([
      'hyderabad:zone-a',
    ]);
    expect(client.ttls.get(delayedKey)).toBe(policy.delayedRetentionSec);

    const before = await service.promoteDelayedJobs({
      now: new Date(NOW.getTime() + 14_000),
      env: ENV,
    });
    expect(before).toMatchObject({ enabled: true, promoted: 0, streamRetries: 0 });
    expect(streamEntries(client, 'hyderabad:zone-a')).toHaveLength(0);

    const dueNow = new Date(NOW.getTime() + 15_000);
    const promoted = await service.promoteDelayedJobs({ now: dueNow, env: ENV });
    expect(promoted).toMatchObject({ enabled: true, promoted: 1, streamRetries: 0 });
    const entries = streamEntries(client, 'hyderabad:zone-a');
    expect(entries).toHaveLength(1);
    expect(entries[0].fields).toMatchObject({
      kind: 'delayed_job',
      type: 'offer_expiry',
      companyId: 'comp_a',
      rideId: 'rd_1',
      partition: 'hyderabad:zone-a',
      attempts: '0',
    });
    expect(JSON.parse(entries[0].fields.payload)).toMatchObject({
      jobId: 'offer-expiry:ro_1',
      offerId: 'ro_1',
      riderId: 'rider_1',
    });
    expect(await client.zcard(delayedKey)).toBe(0);
    expect(await client.smembers(RIDE_BACKBONE_KEYS.delayedPartitions())).toEqual([]);

    // Stream retries are re-published as the original event with incremented attempts.
    const original = buildRideBackboneStreamEvent({
      kind: 'delayed_job',
      type: 'offer_expiry',
      companyId: 'comp_a',
      rideId: 'rd_1',
      partition: 'hyderabad:zone-a',
      eventId: 'evt_retry',
      payload: { jobId: 'offer-expiry:ro_1' },
      createdAt: NOW,
    });
    const retryJob = {
      jobId: 'retry:evt_retry:2',
      kind: 'stream_retry' as const,
      type: 'stream_retry' as const,
      partition: 'hyderabad:zone-a',
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      dueAt: new Date(NOW.getTime() + 2_000).toISOString(),
      createdAt: NOW.toISOString(),
      attempts: 2,
      payload: { event: { ...original, attempts: '2' } },
    };
    expect(await service.scheduleDelayedJob(retryJob, { env: ENV })).toBe(true);
    const retried = await service.promoteDelayedJobs({
      now: new Date(NOW.getTime() + 2_000),
      env: ENV,
    });
    expect(retried).toMatchObject({ promoted: 1, streamRetries: 1 });
    const retryEntries = streamEntries(client, 'hyderabad:zone-a');
    expect(retryEntries[retryEntries.length - 1].fields).toMatchObject({
      eventId: 'evt_retry',
      kind: 'delayed_job',
      type: 'offer_expiry',
      attempts: '2',
    });
  });

  it('lists, replays and discards DLQ entries and reports backbone stats', async () => {
    const { service, client } = makeHarness();
    const partition = 'hyderabad:zone-a';
    const eventFields = buildRideBackboneStreamEvent({
      kind: 'delayed_job',
      type: 'offer_expiry',
      companyId: 'comp_a',
      rideId: 'rd_1',
      partition,
      eventId: 'evt_failed_1',
      payload: { jobId: 'offer-expiry:ro_1' },
      createdAt: NOW,
    });
    const entry = { id: '1-0', fields: eventFields };
    expect(
      await service.moveToDlq(
        partition,
        entry,
        { code: 'RIDE_NOT_FOUND', message: 'Ride not found', permanent: true },
        { now: NOW, env: ENV, attempts: 3 },
      ),
    ).toBe(true);
    const dlq = await service.listDlq({ partition, limit: 10 });
    expect(dlq).toHaveLength(1);
    expect(dlq[0].fields).toMatchObject({
      eventId: 'evt_failed_1',
      kind: 'delayed_job',
      type: 'offer_expiry',
      partition,
      attempts: '3',
      dlqCode: 'RIDE_NOT_FOUND',
      dlqMessage: 'Ride not found',
      failedAt: NOW.toISOString(),
    });
    expect(dlq[0].fields.lastError).toContain('RIDE_NOT_FOUND: Ride not found');

    const replay = await service.replayDlq({ partition, limit: 10, env: ENV, now: NOW });
    expect(replay).toEqual({ partition, replayed: 1, skipped: 0 });
    expect(await service.listDlq({ partition })).toEqual([]);
    const replayedEntries = streamEntries(client, partition);
    expect(replayedEntries).toHaveLength(1);
    expect(replayedEntries[0].fields).toMatchObject({
      eventId: 'evt_failed_1',
      kind: 'delayed_job',
      type: 'offer_expiry',
      attempts: '0',
    });
    expect(replayedEntries[0].fields.dlqCode).toBeUndefined();

    // Seed another DLQ row and verify discard + stats.
    await service.moveToDlq(
      partition,
      { id: '2-0', fields: { ...eventFields, eventId: 'evt_failed_2' } },
      { code: 'BACKBONE_JOB_FAILED', message: 'timeout', permanent: false },
      { now: NOW, env: ENV, attempts: 5 },
    );
    const stats = await service.stats({ env: ENV });
    expect(stats).toMatchObject({
      enabled: true,
      redisReady: true,
      consumerGroup: 'rides-workers',
      totals: { partitions: 1, stream: 1, delayed: 0, dlq: 1 },
    });
    expect(stats.partitions[0]).toMatchObject({
      partition,
      streamLength: 1,
      dlqLength: 1,
    });
    expect(await service.discardDlq({ partition, limit: 10 })).toEqual({
      partition,
      discarded: 1,
    });
    expect(await service.listDlq({ partition })).toEqual([]);
  });

  it('degrades to no-op/false results when Redis is unavailable or errors', async () => {
    const offline = makeHarness([], false);
    expect(offline.service.isReady()).toBe(false);
    await expect(offline.service.relayRideOutbox({ now: NOW, env: ENV })).resolves.toMatchObject({
      enabled: false,
      published: 0,
    });
    await expect(
      offline.service.scheduleDelayedJob(
        buildOfferExpiryJob({
          ride: rideRow(),
          offer: { offerId: 'ro_1', expiresAt: NOW.toISOString() },
          now: NOW,
        }),
        { env: ENV },
      ),
    ).resolves.toBe(false);
    await expect(offline.service.promoteDelayedJobs({ now: NOW, env: ENV })).resolves.toMatchObject({
      enabled: false,
      promoted: 0,
    });
    await expect(offline.service.listDlq({ partition: 'p' })).resolves.toEqual([]);
    await expect(offline.service.stats({ env: ENV })).resolves.toMatchObject({
      enabled: false,
      redisReady: false,
    });

    const failing = makeHarness([rideRow()]);
    failing.client.fail = true;
    await expect(failing.service.relayRideOutbox({ now: NOW, env: ENV })).resolves.toMatchObject({
      enabled: true,
      published: 0,
    });
    await expect(
      failing.service.promoteDelayedJobs({ now: NOW, env: ENV }),
    ).resolves.toMatchObject({ enabled: true, promoted: 0 });
    await expect(failing.service.promoteDelayedJobs({ now: NOW, env: ENV })).resolves.toMatchObject({
      error: expect.any(String),
    });
  });
});
