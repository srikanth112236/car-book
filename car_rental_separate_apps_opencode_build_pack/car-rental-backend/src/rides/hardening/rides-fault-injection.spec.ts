import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { RidesBackboneService } from '../backbone/rides-backbone.service';
import { RidesBackboneWorkerService } from '../backbone/rides-backbone.worker.service';
import { FakeBackboneRedis } from '../backbone/rides-backbone.test-helpers';
import {
  RIDE_BACKBONE_KEYS,
  buildRideBackboneStreamEvent,
  encodeRideBackboneFields,
} from '../backbone/rides-backbone.rules';
import { RideAcceptService } from '../dispatch/ride-accept.service';
import { RideRiderLockService } from '../dispatch/ride-lock.service';
import { createInMemoryModel } from '../rides/ride-test.models';
import {
  RIDES_PRESENCE_KEYS,
  availabilityRowToPresenceSnapshot,
  type RidePresenceSnapshot,
} from '../presence/rides-presence.rules';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const PARTITION = 'hyderabad:zone-a';
const ENV = {
  NODE_ENV: 'test',
  RIDES_BACKBONE_DRAIN_BATCH: '10',
  RIDES_BACKBONE_WORKER_POLL_MS: '1000',
  RIDES_BACKBONE_CONSUMER: 'fault-worker',
} as NodeJS.ProcessEnv;
const RAZORPAY_TEST_ENV = {
  NODE_ENV: 'development',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_test_abc123',
  RAZORPAY_KEY_SECRET: 'test_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'test_webhook_abcdef',
};

class TogglePresenceRedis {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();
  geo = new Map<string, Map<string, [number, number]>>();
  fail = false;

  private guard(): void {
    if (this.fail) throw new Error('redis unavailable');
  }

  async get(key: string): Promise<string | null> {
    this.guard();
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: any[]): Promise<'OK'> {
    this.guard();
    this.strings.set(key, String(value));
    return 'OK';
  }

  async del(key: string): Promise<number> {
    this.guard();
    return this.strings.delete(key) ? 1 : 0;
  }

  async geoadd(key: string, lng: number, lat: number, member: string): Promise<number> {
    this.guard();
    const map = this.geo.get(key) ?? new Map<string, [number, number]>();
    map.set(String(member), [Number(lng), Number(lat)]);
    this.geo.set(key, map);
    return 1;
  }

  async zrem(key: string, member: string): Promise<number> {
    this.guard();
    return this.geo.get(key)?.delete(String(member)) ? 1 : 0;
  }

  async sadd(key: string, member: string): Promise<number> {
    this.guard();
    const set = this.sets.get(key) ?? new Set<string>();
    const added = set.has(String(member)) ? 0 : 1;
    set.add(String(member));
    this.sets.set(key, set);
    return added;
  }

  async srem(key: string, member: string): Promise<number> {
    this.guard();
    return this.sets.get(key)?.delete(String(member)) ? 1 : 0;
  }

  async smembers(key: string): Promise<string[]> {
    this.guard();
    return [...this.sets.get(key) ?? new Set<string>()];
  }

  async expire(): Promise<number> {
    this.guard();
    return 1;
  }
}

function presenceSnapshot(): RidePresenceSnapshot {
  return availabilityRowToPresenceSnapshot('comp_a', 'rider_1', {
    status: 'ONLINE',
    acceptingJobs: true,
    lat: 17.4483,
    lng: 78.3915,
    accuracyM: 10,
    lastHeartbeatAt: NOW,
    lastLocationAt: NOW,
    h3r9: '8928308280fffff',
  });
}

function acceptRideDoc() {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'searching_driver',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    distanceKm: 6,
    durationMin: 10,
    approximate: false,
    fareSnapshot: { fareSubtotalPaise: 6600, totalChargePaise: 6900, currency: 'INR' },
    assignment: {},
    dispatch: { startedAt: NOW, wave: 1, offersIssued: 1 },
    timeline: [{ status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 0,
    eventSequence: 1,
  };
}

function acceptOfferDoc() {
  return {
    offerId: 'ro_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    score: 80,
    scoreBreakdown: { score: 80 },
    wave: 1,
    expiresAt: new Date(NOW.getTime() + 15000),
    sentAt: NOW,
    status: 'sent',
    offerSnapshot: { vehicleClass: 'BIKE', paymentMode: 'online' },
    version: 0,
  };
}

function buildAcceptHarness() {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const offers = createInMemoryModel({ name: 'ride_offers', unique: [{ fields: ['offerId'] }] });
  const assignments = createInMemoryModel({
    name: 'ride_assignments',
    unique: [
      { fields: ['assignmentId'] },
      { fields: ['rideId'], partialFilterExpression: { isActive: true } },
      { fields: ['riderId'], partialFilterExpression: { isActive: true } },
      { fields: ['vehicleId'], partialFilterExpression: { isActive: true } },
    ],
  });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const locks = new RideRiderLockService(undefined);
  const service = new RideAcceptService(
    offers.model,
    assignments.model,
    rides.model,
    locks,
    undefined,
    undefined,
    availabilities.model,
  );
  return { service, rides, offers, assignments, availabilities };
}

async function seedAccept(h: ReturnType<typeof buildAcceptHarness>) {
  await h.rides.model.create(acceptRideDoc());
  await h.offers.model.create(acceptOfferDoc());
  await h.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: NOW,
    version: 0,
  });
}

describe('rides fault injection and recovery (Phase 8.5)', () => {
  it('degrades across Redis outage and recovers without corrupting presence state', async () => {
    const client = new TogglePresenceRedis();
    const redis = { getClient: () => client } as any;
    const service = new RidesPresenceService(redis);
    const snapshot = presenceSnapshot();
    await expect(service.savePresence(snapshot, { env: ENV })).resolves.toBe(true);
    await expect(service.getPresence('comp_a', 'rider_1')).resolves.toMatchObject({
      status: 'ONLINE',
      h3r9: '8928308280fffff',
    });
    expect(client.sets.get(RIDES_PRESENCE_KEYS.h3('comp_a', '8928308280fffff'))?.has('rider_1')).toBe(true);

    client.fail = true;
    await expect(service.getPresence('comp_a', 'rider_1')).resolves.toBeNull();
    await expect(service.savePresence(snapshot, { env: ENV })).resolves.toBe(false);
    await expect(
      service.syncAvailability('comp_a', 'rider_1', { status: 'PAUSED' }, { env: ENV }),
    ).resolves.toBe(false);
    await expect(service.removePresence('comp_a', 'rider_1')).resolves.toBe(false);

    client.fail = false;
    // Failed writes never wiped the last good snapshot, and new writes resume.
    await expect(service.getPresence('comp_a', 'rider_1')).resolves.toMatchObject({
      status: 'ONLINE',
    });
    const updated = availabilityRowToPresenceSnapshot('comp_a', 'rider_1', {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 17.449,
      lng: 78.392,
      accuracyM: 10,
      lastHeartbeatAt: new Date(NOW.getTime() + 1000),
      lastLocationAt: new Date(NOW.getTime() + 1000),
      h3r9: '8928308280fffff',
    });
    await expect(service.savePresence(updated, { env: ENV })).resolves.toBe(true);
    await expect(service.getPresence('comp_a', 'rider_1')).resolves.toMatchObject({
      lat: 17.449,
      lng: 78.392,
    });
  });

  it('degrades backbone relay and worker consumption during Redis outage, then processes after restart', async () => {
    const relayClient = new FakeBackboneRedis();
    const rides = createInMemoryModel({ name: 'rides' });
    rides.rows.push({
      rideId: 'rd_relay',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      dispatch: { zoneSnapshot: { city: 'Hyderabad', zoneId: 'zone_a' } },
      events: [
        {
          seq: 1,
          type: 'ride.created',
          sentAt: NOW.toISOString(),
          data: { status: 'searching_driver' },
        },
      ],
      updatedAt: NOW,
    });
    const relay = new RidesBackboneService(
      { getClient: () => relayClient, ready: true } as any,
      rides.model as any,
    );
    relayClient.fail = true;
    const outage = await relay.relayRideOutbox({ now: NOW, env: ENV });
    expect(outage).toMatchObject({ published: 0, error: expect.any(String) });
    relayClient.fail = false;
    const recovered = await relay.relayRideOutbox({ now: NOW, env: ENV });
    expect(recovered).toMatchObject({ published: 1 });
    expect(recovered.error).toBeUndefined();

    const workerClient = new FakeBackboneRedis();
    const backbone = new RidesBackboneService(
      { getClient: () => workerClient, ready: true } as any,
      undefined,
    );
    const worker = new RidesBackboneWorkerService(backbone, undefined);
    const fields = buildRideBackboneStreamEvent({
      kind: 'ride_event',
      type: 'ride.created',
      companyId: 'comp_a',
      rideId: 'rd_worker',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      partition: PARTITION,
      eventId: 'evt_fault_worker',
      payload: { seq: 1, sentAt: NOW.toISOString(), data: { status: 'searching_driver' } },
      createdAt: NOW,
    });
    await workerClient.xadd(
      RIDE_BACKBONE_KEYS.stream(PARTITION),
      'MAXLEN',
      '~',
      '100',
      '*',
      ...encodeRideBackboneFields(fields),
    );
    await backbone.ensureGroup(PARTITION, { env: ENV });

    workerClient.fail = true;
    const workerOutage = await worker.drainPartition(PARTITION, { now: NOW, env: ENV });
    // Redis outage is contained (no throw/partial ack); the stream entry stays pending.
    expect(workerOutage).toMatchObject({ drained: 0, ok: 0, errors: 0 });
    expect(workerClient.streams.get(RIDE_BACKBONE_KEYS.stream(PARTITION))?.length ?? 0).toBe(1);

    workerClient.fail = false;
    const workerRecovered = await worker.drainPartition(PARTITION, { now: NOW, env: ENV });
    expect(workerRecovered).toMatchObject({ drained: 1, ok: 1, retried: 0, dlq: 0, errors: 0 });
    await expect(workerClient.xlen(RIDE_BACKBONE_KEYS.stream(PARTITION))).resolves.toBe(0);
    await expect(backbone.listDlq({ partition: PARTITION })).resolves.toEqual([]);
  });

  it('compensates a transient Mongo failure during accept and succeeds once Mongo recovers', async () => {
    const h = buildAcceptHarness();
    await seedAccept(h);
    const original = h.rides.model.findOneAndUpdate;
    let failOnce = true;
    h.rides.model.findOneAndUpdate = async function patched(this: any, ...args: any[]) {
      if (failOnce) {
        failOnce = false;
        const error: any = new Error('MongoNetworkError: connection reset by peer');
        error.name = 'MongoNetworkError';
        throw error;
      }
      return original.apply(this, args);
    };

    await expect(
      h.service.acceptOffer({
        companyId: 'comp_a',
        riderId: 'rider_1',
        offerId: 'ro_1',
        now: NOW,
        env: {},
      }),
    ).rejects.toThrow(/MongoNetworkError/);
    // Standalone compensation undoes assignment/offer/availability claims.
    expect(h.assignments.rows.filter((row) => row.isActive === true)).toHaveLength(0);
    expect(h.offers.rows[0]).toMatchObject({ status: 'sent', version: 0 });
    expect(h.offers.rows[0].acceptedAt).toBeUndefined();
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE', version: 0 });
    expect(h.availabilities.rows[0].activeAssignmentId).toBeUndefined();
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.rides.rows[0]).toMatchObject({ status: 'searching_driver', version: 0 });

    const retry = await h.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(retry).toMatchObject({ accepted: true, replayed: false });
    expect(h.assignments.rows.filter((row) => row.isActive === true)).toHaveLength(1);
    expect(h.offers.rows[0].status).toBe('accepted');
    expect(h.rides.rows[0].status).toBe('driver_assigned');
    expect(h.availabilities.rows[0]).toMatchObject({
      status: 'BUSY',
      activeAssignmentId: retry.assignment.assignmentId,
    });
  });

  it('maps a unique-index duplicate during accept to a clean conflict with no partial state', async () => {
    const h = buildAcceptHarness();
    await seedAccept(h);
    h.assignments.model.create = async () => {
      const error: any = new Error('E11000 duplicate key error collection: ride_assignments');
      error.code = 11000;
      error.keyPattern = { rideId: 1 };
      error.keyValue = { rideId: 'rd_1' };
      throw error;
    };
    const error = await h.service
      .acceptOffer({
        companyId: 'comp_a',
        riderId: 'rider_1',
        offerId: 'ro_1',
        now: NOW,
        env: {},
      })
      .catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'RIDE_OFFER_ALREADY_TAKEN',
      reasonCode: 'ACTIVE_RIDE_ASSIGNMENT_EXISTS',
    });
    expect(h.assignments.rows).toHaveLength(0);
    expect(h.offers.rows[0]).toMatchObject({ status: 'sent', version: 0 });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'ONLINE', version: 0 });
    expect(h.rides.rows[0]).toMatchObject({ status: 'searching_driver', version: 0 });
  });

  it('fails provider timeout closed and recovers on the next call without faking payment state', async () => {
    let fail = true;
    const fetchImpl = jest.fn(async (_url: string, init: any) => {
      if (fail) {
        const error: any = new Error('socket timeout');
        error.code = 'ETIMEDOUT';
        throw error;
      }
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ id: 'order_recovery_1', amount: body.amount, currency: 'INR' }),
      };
    });
    const provider = new RidesPaymentProviderService({ fetchImpl });
    const input = {
      companyId: 'comp_a',
      rideId: 'rd_1',
      mode: 'online',
      amountPaise: 7400,
      env: RAZORPAY_TEST_ENV,
      now: NOW,
    };
    const failed = await provider.createOrder(input).catch((error) => error);
    expect(failed).toBeInstanceOf(ServiceUnavailableException);
    expect(failed.getResponse()).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      provider: 'razorpay',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    fail = false;
    const recovered = await provider.createOrder(input);
    expect(recovered).toMatchObject({
      provider: 'razorpay',
      providerOrderId: 'order_recovery_1',
      amountPaise: 7400,
      currency: 'INR',
      gatewayMode: 'test',
      live: false,
      devMode: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const prod = await new RidesPaymentProviderService()
      .createOrder({ ...input, env: { NODE_ENV: 'production' } })
      .catch((error) => error);
    expect(prod).toBeInstanceOf(ServiceUnavailableException);
    expect(prod.getResponse()).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
    });
  });
});
