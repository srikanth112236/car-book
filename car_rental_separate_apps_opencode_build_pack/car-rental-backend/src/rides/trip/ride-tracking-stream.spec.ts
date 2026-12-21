import { RidesRealtimePubSubService } from '../realtime/rides-realtime-pubsub.service';
import { RideTrackingController } from './ride-tracking.controller';

const ORIGINAL_ENV: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'RIDES_REALTIME_PUBSUB_ENABLED',
  'RIDE_TRACKING_POLL_MS',
  'RIDE_TRACKING_HEARTBEAT_MS',
] as const;
for (const key of ENV_KEYS) ORIGINAL_ENV[key] = process.env[key];

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
  jest.useRealTimers();
});

function fakeResponse() {
  const chunks: string[] = [];
  const handlers = new Map<string, Array<(...args: any[]) => void>>();
  const res: any = {
    chunks,
    writableEnded: false,
    statusCode: 0,
    headers: {} as Record<string, any>,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(key: string, value: any) {
      res.headers[String(key).toLowerCase()] = value;
    },
    flushHeaders() {},
    write(chunk: string) {
      chunks.push(String(chunk));
      return true;
    },
    end() {
      res.writableEnded = true;
    },
    on(event: string, handler: (...args: any[]) => void) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return res;
    },
    fire(event: string, ...args: any[]) {
      for (const handler of handlers.get(event) ?? []) handler(...args);
    },
  };
  return res;
}

function parseSseData(chunks: string[]): any[] {
  return chunks
    .join('')
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)));
}

function fakeRequest() {
  return { on: jest.fn() } as any;
}

function makeTracking(initialEvents: any[]) {
  const events = [...initialEvents];
  return {
    events,
    authorizeRideSummary: jest.fn(async () => ({
      rideId: 'rd_1',
      companyId: 'comp_a',
      status: 'in_progress',
    })),
    pollEvents: jest.fn(async (_token: string, lastSeq: number, options: any = {}) => {
      const limit = Number(options.limit ?? 500);
      const page = events
        .filter((event) => Number(event.seq) > Number(lastSeq || 0))
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit);
      return {
        events: page,
        nextSeq: page.length ? page[page.length - 1].seq : Number(lastSeq || 0),
        hasMore: events.filter((event) => event.seq > Number(lastSeq || 0)).length > limit,
      };
    }),
  };
}

function event(seq: number, to = 'arrived_drop') {
  return {
    seq,
    rideId: 'rd_1',
    type: 'ride.state_changed',
    data: { to, status: to },
    sentAt: `2026-12-21T10:00:0${seq}.000Z`,
  };
}

describe('RideTrackingController SSE fallback (Phase 8.3)', () => {
  it('streams live ride Pub/Sub envelopes, fills sequence gaps from the persisted poll and unsubscribes on close', async () => {
    delete process.env.RIDES_REALTIME_PUBSUB_ENABLED;
    process.env.RIDE_TRACKING_POLL_MS = '60000';
    process.env.RIDE_TRACKING_HEARTBEAT_MS = '60000';
    const tracking = makeTracking([event(1), event(2)]);
    const pubsub = new RidesRealtimePubSubService(undefined);
    const controller = new RideTrackingController(tracking as any, pubsub);
    const res = fakeResponse();
    await controller.stream('share-token', undefined, fakeRequest(), res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const initial = parseSseData(res.chunks);
    expect(initial[0]).toMatchObject({
      rideId: 'rd_1',
      room: 'ride:rd_1',
      transport: 'pubsub+poll',
      fromSeq: 0,
      heartbeatIntervalMs: 60000,
    });
    expect(initial.map((entry: any) => entry.seq).filter(Boolean)).toEqual([1, 2]);
    expect(pubsub.getLocalChannelCount()).toBe(1);

    const live = event(3, 'payment_pending');
    tracking.events.push(live);
    await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      zoneId: 'zone_a',
      event: {
        seq: 3,
        type: live.type,
        sentAt: live.sentAt,
        data: live.data,
      },
    });
    expect(
      parseSseData(res.chunks)
        .map((entry: any) => entry.seq)
        .filter(Boolean),
    ).toEqual([1, 2, 3]);

    // seq 5 arrives over Pub/Sub while seq 4 was missed: drain persisted
    // events in order instead of emitting seq 5 first or duplicating 5.
    tracking.events.push(event(4, 'in_progress'));
    tracking.events.push(event(5, 'arrived_drop'));
    await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: {
        seq: 5,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:00:05.000Z',
        data: { to: 'arrived_drop' },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(
      parseSseData(res.chunks)
        .map((entry: any) => entry.seq)
        .filter(Boolean),
    ).toEqual([1, 2, 3, 4, 5]);

    res.fire('close');
    expect(res.writableEnded).toBe(true);
    expect(pubsub.getLocalChannelCount()).toBe(0);
    const countAfterClose = res.chunks.length;
    await pubsub.publishRideEvent({
      companyId: 'comp_a',
      rideId: 'rd_1',
      event: {
        seq: 6,
        type: 'ride.state_changed',
        sentAt: '2026-12-21T10:00:06.000Z',
        data: { to: 'completed' },
      },
    });
    expect(res.chunks.length).toBe(countAfterClose);
    await pubsub.onModuleDestroy();
  });

  it('falls back to periodic persisted-event polling when Pub/Sub is disabled', async () => {
    process.env.RIDES_REALTIME_PUBSUB_ENABLED = 'false';
    process.env.RIDE_TRACKING_POLL_MS = '1000';
    process.env.RIDE_TRACKING_HEARTBEAT_MS = '5000';
    jest.useFakeTimers();
    const tracking = makeTracking([event(1)]);
    const pubsub = new RidesRealtimePubSubService(undefined);
    const controller = new RideTrackingController(tracking as any, pubsub);
    const res = fakeResponse();
    await controller.stream('share-token', undefined, fakeRequest(), res);
    const ready = parseSseData(res.chunks)[0];
    expect(ready.transport).toBe('poll');
    expect(ready.pollIntervalMs).toBe(1000);
    expect(pubsub.getLocalChannelCount()).toBe(0);

    tracking.events.push(event(2, 'payment_pending'));
    await jest.advanceTimersByTimeAsync(1000);
    expect(
      parseSseData(res.chunks)
        .map((entry: any) => entry.seq)
        .filter(Boolean),
    ).toEqual([1, 2]);

    await jest.advanceTimersByTimeAsync(5000);
    expect(res.chunks.join('')).toContain(': heartbeat');

    res.fire('close');
    expect(res.writableEnded).toBe(true);
    const chunksAtClose = res.chunks.length;
    tracking.events.push(event(3, 'completed'));
    await jest.advanceTimersByTimeAsync(10000);
    expect(res.chunks.length).toBe(chunksAtClose);
    await pubsub.onModuleDestroy();
  });
});
