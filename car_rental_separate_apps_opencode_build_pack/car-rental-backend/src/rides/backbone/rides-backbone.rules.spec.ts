import {
  RIDE_BACKBONE_KEYS,
  RIDE_BACKBONE_DEFAULTS,
  buildOfferExpiryJob,
  buildRideBackboneStreamEvent,
  buildRideExpiryJob,
  buildRideOutboxRecord,
  buildWaitingTickJob,
  classifyRideBackboneError,
  computeRideBackboneRetryDelayMs,
  decodeRideBackboneFields,
  encodeRideBackboneFields,
  normalizeRideBackbonePartitionPart,
  parseRideBackboneDelayedJob,
  resolveRideBackbonePartition,
  resolveRideBackbonePartitionForRide,
  resolveRidesBackbonePolicy,
  resolveRidesWorkerMode,
  serializeRideBackboneDelayedJob,
} from './rides-backbone.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');

describe('rides backbone rules (Phase 8.2)', () => {
  it('resolves backbone policy defaults and clamps env overrides', () => {
    const defaults = resolveRidesBackbonePolicy({});
    expect(defaults).toMatchObject({
      enabled: true,
      workerEnabled: true,
      outboxLookbackMs: RIDE_BACKBONE_DEFAULTS.outboxLookbackMs,
      outboxBatchRides: RIDE_BACKBONE_DEFAULTS.outboxBatchRides,
      dedupeTtlSec: RIDE_BACKBONE_DEFAULTS.dedupeTtlSec,
      streamMaxLen: RIDE_BACKBONE_DEFAULTS.streamMaxLen,
      dlqMaxLen: RIDE_BACKBONE_DEFAULTS.dlqMaxLen,
      retryMaxAttempts: RIDE_BACKBONE_DEFAULTS.retryMaxAttempts,
      retryBaseMs: RIDE_BACKBONE_DEFAULTS.retryBaseMs,
      retryMaxMs: RIDE_BACKBONE_DEFAULTS.retryMaxMs,
      drainBatch: RIDE_BACKBONE_DEFAULTS.drainBatch,
      delayedBatch: RIDE_BACKBONE_DEFAULTS.delayedBatch,
      waitingTickMs: RIDE_BACKBONE_DEFAULTS.waitingTickMs,
      workerPollIntervalMs: RIDE_BACKBONE_DEFAULTS.workerPollIntervalMs,
      waitTimeMs: RIDE_BACKBONE_DEFAULTS.waitTimeMs,
      consumerGroup: 'rides-workers',
    });
    expect(
      resolveRidesBackbonePolicy({
        RIDES_BACKBONE_ENABLED: 'false',
        RIDES_BACKBONE_WORKER_ENABLED: '0',
        RIDES_BACKBONE_OUTBOX_LOOKBACK_MS: '1',
        RIDES_BACKBONE_OUTBOX_BATCH_RIDES: '99999',
        RIDES_BACKBONE_DEDUPE_TTL_SEC: '1',
        RIDES_BACKBONE_STREAM_MAXLEN: '99999999',
        RIDES_BACKBONE_DLQ_MAXLEN: '1',
        RIDES_BACKBONE_MAX_ATTEMPTS: '99',
        RIDES_BACKBONE_RETRY_BASE_MS: '1',
        RIDES_BACKBONE_RETRY_MAX_MS: '99999999',
        RIDES_BACKBONE_DRAIN_BATCH: '0',
        RIDES_BACKBONE_DELAYED_BATCH: '99999',
        RIDES_BACKBONE_WAITING_TICK_MS: '1',
        RIDES_BACKBONE_WORKER_POLL_MS: '1',
        RIDES_BACKBONE_XREADGROUP_BLOCK_MS: '99999',
        RIDES_BACKBONE_CONSUMER_GROUP: 'bad group name !!!',
        RIDES_BACKBONE_CONSUMER: 'worker:one',
      }),
    ).toMatchObject({
      enabled: false,
      workerEnabled: false,
      outboxLookbackMs: RIDE_BACKBONE_DEFAULTS.minOutboxLookbackMs,
      outboxBatchRides: RIDE_BACKBONE_DEFAULTS.maxOutboxBatchRides,
      dedupeTtlSec: RIDE_BACKBONE_DEFAULTS.minDedupeTtlSec,
      streamMaxLen: RIDE_BACKBONE_DEFAULTS.maxStreamMaxLen,
      dlqMaxLen: RIDE_BACKBONE_DEFAULTS.minDlqMaxLen,
      retryMaxAttempts: RIDE_BACKBONE_DEFAULTS.maxRetryMaxAttempts,
      retryBaseMs: RIDE_BACKBONE_DEFAULTS.minRetryBaseMs,
      retryMaxMs: RIDE_BACKBONE_DEFAULTS.maxRetryMaxMs,
      drainBatch: RIDE_BACKBONE_DEFAULTS.minDrainBatch,
      delayedBatch: RIDE_BACKBONE_DEFAULTS.maxDelayedBatch,
      waitingTickMs: RIDE_BACKBONE_DEFAULTS.minWaitingTickMs,
      workerPollIntervalMs: RIDE_BACKBONE_DEFAULTS.minWorkerPollIntervalMs,
      waitTimeMs: RIDE_BACKBONE_DEFAULTS.maxWaitTimeMs,
      consumerGroup: 'bad-group-name',
      consumerName: 'worker:one',
    });
  });

  it('separates API and worker roles by environment', () => {
    expect(resolveRidesWorkerMode({ NODE_ENV: 'test' })).toMatchObject({
      role: 'all',
      runWorkers: true,
      runApi: true,
      apiProducerEnabled: true,
      runInlineLifecycleTicker: true,
    });
    expect(resolveRidesWorkerMode({ NODE_ENV: 'production' })).toMatchObject({
      role: 'api',
      runWorkers: false,
      runApi: true,
      apiProducerEnabled: true,
      runInlineLifecycleTicker: false,
    });
    expect(
      resolveRidesWorkerMode({ NODE_ENV: 'production', RIDES_WORKER_ROLE: 'worker' }),
    ).toMatchObject({
      role: 'worker',
      runWorkers: true,
      runApi: false,
      apiProducerEnabled: false,
      runInlineLifecycleTicker: true,
    });
    expect(
      resolveRidesWorkerMode({
        NODE_ENV: 'production',
        RIDES_WORKER_ROLE: 'all',
        RIDE_LIFECYCLE_TICKER_ENABLED: 'false',
        RIDES_BACKBONE_WORKER_ENABLED: 'false',
      }),
    ).toMatchObject({
      role: 'all',
      runWorkers: false,
      runInlineLifecycleTicker: false,
    });
    expect(
      resolveRidesWorkerMode({
        NODE_ENV: 'test',
        RIDES_WORKER_ROLE: 'api',
        RIDES_API_PRODUCER_ENABLED: 'false',
      }),
    ).toMatchObject({ role: 'api', runWorkers: false, apiProducerEnabled: false });
  });

  it('partitions by city and zone with explicit unknown fallbacks and stable namespaced keys', () => {
    expect(normalizeRideBackbonePartitionPart('  Hyderabad Central! ', 'unknown', 32)).toBe(
      'hyderabad-central',
    );
    expect(resolveRideBackbonePartition({ city: 'Bengaluru', zoneId: 'Zone A' })).toBe(
      'bengaluru:zone-a',
    );
    expect(resolveRideBackbonePartition({ city: '', zoneId: '' })).toBe(
      'unknown-city:unknown-zone',
    );
    expect(
      resolveRideBackbonePartitionForRide({
        zoneId: 'zone_a',
        dispatch: { zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' } },
      }),
    ).toBe('hyderabad:zone-a');
    expect(
      resolveRideBackbonePartitionForRide({
        zoneId: 'zone_a',
        pickup: { city: 'Mumbai' },
      }),
    ).toBe('mumbai:zone-a');
    expect(RIDE_BACKBONE_KEYS.stream('hyderabad:zone-a')).toBe(
      'rides:backbone:stream:hyderabad:zone-a',
    );
    expect(RIDE_BACKBONE_KEYS.dlq('hyderabad:zone-a')).toBe(
      'rides:backbone:dlq:hyderabad:zone-a',
    );
    expect(RIDE_BACKBONE_KEYS.delayed('hyderabad:zone-a')).toBe(
      'rides:backbone:delayed:hyderabad:zone-a',
    );
    expect(RIDE_BACKBONE_KEYS.dedupe('rd_1:2')).toBe('rides:backbone:outbox:seen:rd_1%3A2');
  });

  it('builds deterministic outbox records from persisted ride events', () => {
    const ride = {
      rideId: 'rd_1',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      dispatch: { zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' } },
      events: [{ seq: 3, type: 'ride.state_changed', sentAt: '2026-12-21T09:59:59.000Z', data: { status: 'searching_driver' } }],
    };
    const record = buildRideOutboxRecord(ride, ride.events[0], 0, { now: NOW });
    expect(record).toEqual({
      eventId: 'rd_1:3',
      type: 'ride.state_changed',
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      partition: 'hyderabad:zone-a',
      seq: 3,
      sentAt: '2026-12-21T09:59:59.000Z',
      payload: '{"status":"searching_driver"}',
    });
    const fallback = buildRideOutboxRecord(
      { ...ride, dispatch: undefined },
      { type: '', data: { long: 'x'.repeat(200) } },
      2,
      { now: NOW, maxPayloadChars: 40 },
    );
    expect(fallback).toMatchObject({
      eventId: 'rd_1:i2',
      type: 'ride.event',
      partition: 'unknown-city:zone-a',
      seq: null,
      sentAt: NOW.toISOString(),
    });
    expect(fallback?.payload.length).toBeLessThanOrEqual(40);
    expect(buildRideOutboxRecord(null, {}, 0)).toBeNull();
  });

  it('builds offer expiry, waiting tick and ride expiry delayed jobs with round-trip parsing', () => {
    const ride = {
      rideId: 'rd_1',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      dispatch: { zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' } },
      arrivedPickupAt: '2026-12-21T09:59:30.000Z',
    };
    const offer = {
      offerId: 'ro_1',
      riderId: 'rider_1',
      wave: 1,
      expiresAt: '2026-12-21T10:00:15.000Z',
    };
    const offerJob = buildOfferExpiryJob({ ride, offer, now: NOW, env: {} });
    expect(offerJob).toMatchObject({
      jobId: 'offer-expiry:ro_1',
      kind: 'delayed_job',
      type: 'offer_expiry',
      partition: 'hyderabad:zone-a',
      companyId: 'comp_a',
      rideId: 'rd_1',
      dueAt: '2026-12-21T10:00:15.000Z',
      payload: { offerId: 'ro_1', riderId: 'rider_1', wave: 1 },
    });
    expect(parseRideBackboneDelayedJob(serializeRideBackboneDelayedJob(offerJob!))).toEqual(
      offerJob,
    );
    expect(buildOfferExpiryJob({ ride, offer: null, now: NOW })).toBeNull();
    expect(buildOfferExpiryJob({ ride: {}, offer, now: NOW })).toBeNull();

    const waiting = buildWaitingTickJob({
      ride,
      now: NOW,
      env: { RIDES_BACKBONE_WAITING_TICK_MS: '30000' },
      stage: 'pickup',
    });
    expect(waiting).toMatchObject({
      type: 'waiting_tick',
      partition: 'hyderabad:zone-a',
      dueAt: NOW.toISOString(),
      payload: { stage: 'pickup' },
    });
    // arrived 30s ago + 30s waiting tick = due now.
    const later = buildWaitingTickJob({
      ride,
      now: new Date(NOW.getTime() - 25_000),
      env: { RIDES_BACKBONE_WAITING_TICK_MS: '10000' },
    });
    expect(later?.dueAt).toBe(
      new Date(new Date(ride.arrivedPickupAt).getTime() + 10_000).toISOString(),
    );

    const expiry = buildRideExpiryJob({
      ride,
      dueAt: new Date(NOW.getTime() + 60_000),
      now: NOW,
    });
    expect(expiry).toMatchObject({
      type: 'ride_expiry',
      dueAt: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    expect(parseRideBackboneDelayedJob('{bad')).toBeNull();
    expect(parseRideBackboneDelayedJob({ type: 'unknown' })).toBeNull();
  });

  it('encodes/decodes stream fields and builds bounded stream events', () => {
    const event = buildRideBackboneStreamEvent({
      kind: 'delayed_job',
      type: 'offer_expiry',
      companyId: 'comp_a',
      rideId: 'rd_1',
      partition: 'hyderabad:zone-a',
      eventId: 'evt_1',
      payload: { offerId: 'ro_1' },
      createdAt: NOW,
    });
    expect(event).toMatchObject({
      eventId: 'evt_1',
      kind: 'delayed_job',
      type: 'offer_expiry',
      attempts: '0',
      createdAt: NOW.toISOString(),
      payload: '{"offerId":"ro_1"}',
    });
    const fields = encodeRideBackboneFields({ ...event, skipped: undefined, empty: null });
    expect(decodeRideBackboneFields(fields)).toEqual(event);
    expect(decodeRideBackboneFields(null)).toEqual({});
    expect(decodeRideBackboneFields(['a', '1', 'b', '2'])).toEqual({ a: '1', b: '2' });
  });

  it('classifies permanent vs transient failures and caps exponential retry backoff', () => {
    const policy = { retryBaseMs: 2_000, retryMaxMs: 10_000 };
    expect(computeRideBackboneRetryDelayMs(1, policy)).toBe(2_000);
    expect(computeRideBackboneRetryDelayMs(2, policy)).toBe(4_000);
    expect(computeRideBackboneRetryDelayMs(3, policy)).toBe(8_000);
    expect(computeRideBackboneRetryDelayMs(4, policy)).toBe(10_000);
    expect(computeRideBackboneRetryDelayMs(20, policy)).toBe(10_000);

    expect(classifyRideBackboneError(new Error('network timeout'))).toMatchObject({
      code: 'Error',
      message: 'network timeout',
      permanent: false,
    });
    const transient: any = new Error('socket hang up');
    transient.code = 'ECONNRESET';
    expect(classifyRideBackboneError(transient)).toMatchObject({
      code: 'ECONNRESET',
      permanent: false,
    });
    const permanent: any = new Error('Ride not found');
    permanent.code = 'RIDE_NOT_FOUND';
    expect(classifyRideBackboneError(permanent)).toMatchObject({
      code: 'RIDE_NOT_FOUND',
      permanent: true,
    });
    const invalidPayload: any = new Error('invalid payload shape');
    expect(classifyRideBackboneError(invalidPayload).permanent).toBe(true);
    expect(classifyRideBackboneError(null)).toMatchObject({
      code: 'BACKBONE_JOB_FAILED',
      permanent: false,
    });
  });
});
