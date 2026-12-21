import { RidesRealtimePubSubService } from './rides-realtime-pubsub.service';
import {
  buildRideRealtimeRideMessage,
  buildRideRealtimeZoneMessage,
  parseRideRealtimeRideMessage,
  parseRidesRealtimePubSubMessage,
  parseRideZoneRoom,
  rideRealtimeChannel,
  rideZoneRoom,
  resolveRidesRealtimePubSubPolicy,
  zoneRealtimeChannel,
} from './rides-realtime-pubsub.rules';

const NOW = '2026-12-21T10:00:00.000Z';
const EVENT = {
  seq: 7,
  type: 'ride.state_changed',
  sentAt: NOW,
  data: { from: 'in_progress', to: 'arrived_drop' },
};

const ENV_KEYS = ['RIDES_REALTIME_PUBSUB_ENABLED', 'RIDES_REALTIME_FALLBACK_POLL_MS'] as const;
const ORIGINAL_ENV: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) ORIGINAL_ENV[key] = process.env[key];

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
});

class TestPubSubService extends RidesRealtimePubSubService {
  subscriber: any = null;
  createCount = 0;

  protected createSubscriber(_options: Record<string, any>): any {
    this.createCount += 1;
    const listeners = new Map<string, Array<(...args: any[]) => void>>();
    const subscriptions = new Set<string>();
    this.subscriber = {
      subscriptions,
      quitCalled: false,
      unsubscribed: [] as string[],
      on(event: string, handler: (...args: any[]) => void) {
        const list = listeners.get(event) ?? [];
        list.push(handler);
        listeners.set(event, list);
        return this;
      },
      emit(event: string, ...args: any[]) {
        for (const handler of listeners.get(event) ?? []) handler(...args);
      },
      async subscribe(channel: string) {
        subscriptions.add(channel);
        return 1;
      },
      async unsubscribe(channel: string) {
        subscriptions.delete(channel);
        this.unsubscribed.push(channel);
        return 1;
      },
      async quit() {
        this.quitCalled = true;
        return 'OK';
      },
    };
    return this.subscriber;
  }
}

function makeRedisPublisher(overrides: Record<string, any> = {}) {
  const publish = overrides.publish ?? jest.fn(async () => 1);
  const client = { ...overrides, publish };
  return {
    publish,
    client,
    redis: {
      getClient: () => client,
      connectionOptions: () => ({ host: 'redis.test', port: 6379 }),
    } as any,
  };
}

describe('rides realtime pub/sub rules (Phase 8.3)', () => {
  it('resolves disabled/fallback policy defaults and clamps fallback poll interval', () => {
    expect(resolveRidesRealtimePubSubPolicy({})).toEqual({
      enabled: true,
      fallbackPollIntervalMs: 5_000,
    });
    expect(resolveRidesRealtimePubSubPolicy({ RIDES_REALTIME_PUBSUB_ENABLED: 'off' })).toEqual({
      enabled: false,
      fallbackPollIntervalMs: 5_000,
    });
    expect(
      resolveRidesRealtimePubSubPolicy({
        RIDES_REALTIME_PUBSUB_ENABLED: 'true',
        RIDES_REALTIME_FALLBACK_POLL_MS: '50',
      }).fallbackPollIntervalMs,
    ).toBe(1_000);
    expect(
      resolveRidesRealtimePubSubPolicy({ RIDES_REALTIME_FALLBACK_POLL_MS: '999999' })
        .fallbackPollIntervalMs,
    ).toBe(60_000);
    expect(
      resolveRidesRealtimePubSubPolicy({ RIDES_REALTIME_FALLBACK_POLL_MS: 'not-a-number' })
        .fallbackPollIntervalMs,
    ).toBe(5_000);
  });

  it('builds tenant/entity namespaced ride, zone and room channels safely', () => {
    expect(rideRealtimeChannel('comp_a', 'rd_1')).toBe('rides:rt:ride:comp_a:rd_1');
    expect(zoneRealtimeChannel('comp_a', 'zone:1')).toBe('rides:rt:zone:comp_a:zone%3A1');
    expect(rideRealtimeChannel('comp:a', 'rd_1')).toBe('rides:rt:ride:comp%3Aa:rd_1');
    expect(() => rideRealtimeChannel('comp a', 'rd_1')).toThrow();
    expect(rideZoneRoom('zone_a')).toBe('zone:zone_a');
    expect(parseRideZoneRoom('zone:zone_a')).toEqual({ type: 'zone', id: 'zone_a' });
    expect(parseRideZoneRoom('ride:rd_1')).toBeNull();
    expect(() => rideRealtimeChannel('', 'rd_1')).toThrow();
    expect(() => rideZoneRoom('bad zone')).toThrow();
  });

  it('builds and parses validated ride/zone pubsub messages and rejects malformed payloads', () => {
    const ride = buildRideRealtimeRideMessage({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      event: EVENT,
    });
    expect(ride).toMatchObject({
      v: 1,
      kind: 'ride_event',
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      room: 'ride:rd_1',
      channel: 'rides:rt:ride:comp_a:rd_1',
      envelope: {
        v: 1,
        id: 'rre_rd_1_7',
        type: 'ride.state_changed',
        rideId: 'rd_1',
        room: 'ride:rd_1',
        stream: { type: 'ride', id: 'rd_1' },
        seq: 7,
        ts: NOW,
      },
    });
    expect(parseRidesRealtimePubSubMessage(JSON.parse(JSON.stringify(ride)))).toEqual(ride);

    const zone = buildRideRealtimeZoneMessage({
      companyId: 'comp_a',
      zoneId: 'zone_a',
      rideId: 'rd_1',
      event: EVENT,
    });
    expect(zone).toMatchObject({
      v: 1,
      kind: 'zone_ride_event',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      room: 'zone:zone_a',
      channel: 'rides:rt:zone:comp_a:zone_a',
      rideId: 'rd_1',
    });
    expect(parseRidesRealtimePubSubMessage(zone)).toEqual(zone);

    expect(
      buildRideRealtimeRideMessage({ companyId: 'comp_a', rideId: 'rd_1', event: { seq: 0, type: 'x' } }),
    ).toBeNull();
    expect(buildRideRealtimeZoneMessage({ companyId: '', zoneId: 'z', rideId: 'rd_1', event: EVENT })).toBeNull();
    expect(parseRideRealtimeRideMessage({ ...ride, channel: 'rides:rt:ride:comp_b:rd_1' })).toBeNull();
    expect(parseRideRealtimeRideMessage({ ...ride, room: 'ride:rd_2' })).toBeNull();
    expect(
      parseRideRealtimeRideMessage({ ...ride, envelope: { ...ride!.envelope, seq: 0 } }),
    ).toBeNull();
    expect(
      parseRideRealtimeRideMessage({ ...ride, envelope: { ...ride!.envelope, stream: { type: 'zone', id: 'rd_1' } } }),
    ).toBeNull();
    expect(parseRidesRealtimePubSubMessage({ v: 1, kind: 'unknown' })).toBeNull();
    expect(parseRidesRealtimePubSubMessage('not-object')).toBeNull();
    expect(parseRidesRealtimePubSubMessage(null)).toBeNull();
  });
});

describe('RidesRealtimePubSubService (Phase 8.3)', () => {
  it('fans out ride and zone messages per channel in memory and stops after unsubscribe', async () => {
    const pubsub = new RidesRealtimePubSubService(undefined);
    const rideHandler = jest.fn();
    const zoneHandler = jest.fn();
    const otherZoneHandler = jest.fn();
    const offRide = await pubsub.subscribe(
      rideRealtimeChannel('comp_a', 'rd_1'),
      rideHandler,
    );
    const offZone = await pubsub.subscribe(
      zoneRealtimeChannel('comp_a', 'zone_a'),
      zoneHandler,
    );
    const offOtherZone = await pubsub.subscribe(
      zoneRealtimeChannel('comp_b', 'zone_a'),
      otherZoneHandler,
    );
    expect(pubsub.getLocalChannelCount()).toBe(3);

    const result = await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      city: 'Hyderabad',
      event: EVENT,
    });
    expect(result).toEqual({
      published: true,
      ride: true,
      zone: true,
      channels: ['rides:rt:ride:comp_a:rd_1', 'rides:rt:zone:comp_a:zone_a'],
    });
    expect(rideHandler).toHaveBeenCalledTimes(1);
    expect(rideHandler.mock.calls[0][0]).toMatchObject({
      kind: 'ride_event',
      rideId: 'rd_1',
      envelope: { seq: 7 },
    });
    expect(zoneHandler).toHaveBeenCalledTimes(1);
    expect(zoneHandler.mock.calls[0][0]).toMatchObject({
      kind: 'zone_ride_event',
      zoneId: 'zone_a',
      rideId: 'rd_1',
    });
    expect(otherZoneHandler).not.toHaveBeenCalled();

    await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: EVENT,
    });
    expect(rideHandler).toHaveBeenCalledTimes(2);
    expect(zoneHandler).toHaveBeenCalledTimes(1);

    await offRide();
    await offZone();
    await offOtherZone();
    expect(pubsub.getLocalChannelCount()).toBe(0);
    await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: EVENT,
    });
    expect(rideHandler).toHaveBeenCalledTimes(2);
    expect(zoneHandler).toHaveBeenCalledTimes(1);
  });

  it('ignores invalid events and respects the disabled policy switch', async () => {
    const pubsub = new RidesRealtimePubSubService(undefined);
    const handler = jest.fn();
    await pubsub.subscribe(rideRealtimeChannel('comp_a', 'rd_1'), handler);
    expect(
      await pubsub.publishRideEvent({
        companyId: 'comp_a',
        rideId: 'rd_1',
        event: { seq: 0, type: 'ride.state_changed' },
      }),
    ).toEqual({ published: false, ride: false, zone: false, channels: [] });
    expect(await pubsub.publish('', {} as any)).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    process.env.RIDES_REALTIME_PUBSUB_ENABLED = 'false';
    const disabled = new RidesRealtimePubSubService(undefined);
    const disabledHandler = jest.fn();
    const off = await disabled.subscribe(rideRealtimeChannel('comp_a', 'rd_1'), disabledHandler);
    expect(disabled.isReady()).toBe(false);
    expect(disabled.getLocalChannelCount()).toBe(0);
    expect(
      await disabled.publishRideEvent({
        companyId: 'comp_a',
        rideId: 'rd_1',
        event: EVENT,
      }),
    ).toEqual({ published: false, ride: false, zone: false, channels: [] });
    await disabled.publishRideEvent({ companyId: 'comp_a', rideId: 'rd_1', event: EVENT });
    expect(disabledHandler).not.toHaveBeenCalled();
    await off();
  });

  it('uses Redis publish/subscribe with a dedicated subscriber and validates incoming messages', async () => {
    const { publish, client, redis } = makeRedisPublisher();
    const service = new TestPubSubService(redis);
    const handler = jest.fn();
    expect(service.isReady()).toBe(true);
    const off = await service.subscribe(rideRealtimeChannel('comp_a', 'rd_1'), handler);
    expect(service.createCount).toBe(1);
    expect([...service.subscriber.subscriptions]).toEqual(['rides:rt:ride:comp_a:rd_1']);

    const message = buildRideRealtimeRideMessage({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: EVENT,
    })!;
    const result = await service.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: EVENT,
    });
    expect(result).toEqual({
      published: true,
      ride: true,
      zone: false,
      channels: ['rides:rt:ride:comp_a:rd_1'],
    });
    expect(publish).toHaveBeenCalledWith(
      'rides:rt:ride:comp_a:rd_1',
      JSON.stringify(message),
    );
    // Redis publish itself does not invoke local handlers until the subscriber
    // receives the channel message.
    expect(handler).not.toHaveBeenCalled();
    service.subscriber.emit(
      'message',
      'rides:rt:ride:comp_a:rd_1',
      JSON.stringify(message),
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toEqual(message);

    service.subscriber.emit('message', 'rides:rt:ride:comp_a:rd_1', '{bad json');
    service.subscriber.emit('message', 'rides:rt:ride:comp_a:rd_1', JSON.stringify({ v: 1 }));
    service.subscriber.emit(
      'message',
      'rides:rt:ride:comp_b:rd_1',
      JSON.stringify({ ...message, channel: 'rides:rt:ride:comp_b:rd_1' }),
    );
    expect(handler).toHaveBeenCalledTimes(1);

    await off();
    expect(service.subscriber.unsubscribed).toEqual(['rides:rt:ride:comp_a:rd_1']);
    await service.onModuleDestroy();
    expect(service.subscriber.quitCalled).toBe(true);
    expect(client.publish).toBe(publish);
  });

  it('falls back to local delivery when Redis publish fails and degrades subscribe errors', async () => {
    const failure = new Error('redis down');
    const { publish, redis } = makeRedisPublisher({
      publish: jest.fn(async () => {
        throw failure;
      }),
    });
    const service = new TestPubSubService(redis);
    const handler = jest.fn();
    const off = await service.subscribe(rideRealtimeChannel('comp_a', 'rd_1'), handler);
    const result = await service.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: EVENT,
    });
    expect(result).toEqual({
      published: false,
      ride: false,
      zone: false,
      channels: ['rides:rt:ride:comp_a:rd_1'],
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toMatchObject({ kind: 'ride_event', rideId: 'rd_1' });
    await off();

    const brokenRedis = {
      getClient: () => ({ publish: jest.fn(async () => 1) }),
      connectionOptions: () => {
        throw new Error('bad url');
      },
    } as any;
    const broken = new TestPubSubService(brokenRedis);
    const brokenHandler = jest.fn();
    const brokenOff = await broken.subscribe(
      rideRealtimeChannel('comp_a', 'rd_2'),
      brokenHandler,
    );
    expect(broken.getLocalChannelCount()).toBe(1);
    await brokenOff();
    expect(broken.getLocalChannelCount()).toBe(0);
  });
});
