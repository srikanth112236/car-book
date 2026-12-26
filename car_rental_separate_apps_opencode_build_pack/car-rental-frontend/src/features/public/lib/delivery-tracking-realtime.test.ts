import { describe, expect, it, vi } from 'vitest';
import {
  DeliveryTrackingRealtime,
  type DeliveryTrackingEventSourceLike,
  type DeliveryTrackingSocketLike,
  type DeliveryTrackingTimers,
} from './delivery-tracking-realtime';
import type {
  DeliveryRealtimeEnvelope,
  DeliveryTrackEventsResult,
} from '../types/delivery';

class ManualTimers implements DeliveryTrackingTimers {
  private now = 0;
  private nextId = 1;
  private tasks = new Map<number, { fn: () => void; at: number }>();

  setTimeout = (handler: () => void, delayMs: number) => {
    const id = this.nextId++;
    this.tasks.set(id, { fn: handler, at: this.now + Math.max(0, delayMs) });
    return id;
  };

  clearTimeout = (handle: any) => {
    this.tasks.delete(Number(handle));
  };

  advance(ms: number) {
    const target = this.now + ms;
    for (;;) {
      let next: { id: number; fn: () => void; at: number } | null = null;
      for (const [id, task] of this.tasks.entries()) {
        if (task.at <= target && (!next || task.at < next.at || (task.at === next.at && id < next.id))) {
          next = { id, fn: task.fn, at: task.at };
        }
      }
      if (!next) break;
      this.tasks.delete(next.id);
      this.now = next.at;
      next.fn();
    }
    this.now = target;
  }

  pendingDelays(): number[] {
    return [...this.tasks.values()].map((task) => task.at - this.now).sort((a, b) => a - b);
  }
}

class FakeSocket implements DeliveryTrackingSocketLike {
  connected = true;
  disconnected = false;
  emitted: Array<{ event: string; args: any[] }> = [];
  private handlers = new Map<string, Set<(...args: any[]) => void>>();
  private anyHandlers = new Set<(event: string, ...args: any[]) => void>();

  constructor(
    public url: string,
    public options: Record<string, unknown>,
  ) {}

  on(event: string, handler: (...args: any[]) => void) {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler);
    this.handlers.set(event, set);
    return this;
  }

  off(event: string, handler?: (...args: any[]) => void) {
    if (!handler) {
      this.handlers.delete(event);
    } else {
      this.handlers.get(event)?.delete(handler);
    }
    return this;
  }

  emit(event: string, ...args: any[]) {
    this.emitted.push({ event, args });
    return this;
  }

  onAny(handler: (event: string, ...args: any[]) => void) {
    this.anyHandlers.add(handler);
    return this;
  }

  offAny(handler?: (event: string, ...args: any[]) => void) {
    if (handler) this.anyHandlers.delete(handler);
    else this.anyHandlers.clear();
    return this;
  }

  disconnect() {
    this.connected = false;
    this.disconnected = true;
    return this;
  }

  trigger(event: string, ...args: any[]) {
    for (const handler of [...(this.handlers.get(event) ?? [])]) handler(...args);
  }

  fireAny(event: string, ...args: any[]) {
    for (const handler of [...this.anyHandlers]) handler(event, ...args);
  }

  subscribePayloads(): any[] {
    return this.emitted.filter((entry) => entry.event === 'job:subscribe').map((entry) => entry.args[0]);
  }
}

class FakeEventSource implements DeliveryTrackingEventSourceLike {
  onopen: ((event: any) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(event: any) => void>>();

  constructor(public url: string) {}

  addEventListener(type: string, listener: (event: any) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  open() {
    this.onopen?.({});
    for (const listener of this.listeners.get('realtime:ready') ?? []) listener({ data: '{}' });
  }

  message(envelope: DeliveryRealtimeEnvelope) {
    this.onmessage?.({ data: JSON.stringify(envelope) });
  }

  fail() {
    this.onerror?.({});
  }

  close() {
    this.closed = true;
  }
}

function envelope(
  seq: number,
  overrides: Partial<DeliveryRealtimeEnvelope> = {},
): DeliveryRealtimeEnvelope {
  return {
    v: 1,
    id: `drt_${seq}`,
    type: 'job:state_changed',
    room: 'job:job_1',
    stream: { type: 'job', id: 'job_1' },
    seq,
    ts: `2026-12-19T10:00:${String(seq).padStart(2, '0')}.000Z`,
    data: { jobId: 'job_1', nextState: `state_${seq}` },
    ...overrides,
  };
}

function eventsResult(lastSeq: number, events: DeliveryRealtimeEnvelope[] = []): DeliveryTrackEventsResult {
  return {
    jobId: 'job_1',
    room: 'job:job_1',
    stream: { type: 'job', id: 'job_1' },
    fromSeq: lastSeq,
    latestSeq: events.length ? events[events.length - 1].seq : lastSeq,
    truncated: false,
    events,
    heartbeatIntervalMs: 15_000,
    serverTime: '2026-12-19T10:00:00.000Z',
  };
}

async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

function makeHarness(fetchImpl?: (token: string, lastSeq: number) => Promise<DeliveryTrackEventsResult>) {
  const sockets: FakeSocket[] = [];
  const sources: FakeEventSource[] = [];
  const envelopes: DeliveryRealtimeEnvelope[] = [];
  const statuses: string[] = [];
  const errors: string[] = [];
  const truncated: Array<{ fromSeq: number; latestSeq?: number }> = [];
  const timers = new ManualTimers();
  const fetchEvents = vi.fn(
    fetchImpl ??
      (async (_token: string, lastSeq: number) => eventsResult(lastSeq, [])),
  );
  const client = new DeliveryTrackingRealtime({
    token: 'trk.payload.signature',
    jobId: 'job_1',
    apiUrl: 'http://api.test/api/v1',
    socketOrigin: 'http://api.test',
    reconnectBaseMs: 100,
    reconnectMaxMs: 800,
    pollIntervalMs: 200,
    pollMaxIntervalMs: 800,
    socketConnectTimeoutMs: 1000,
    random: () => 0,
    timers,
    socketFactory: (url, options) => {
      const socket = new FakeSocket(url, options);
      sockets.push(socket);
      return socket;
    },
    eventSourceFactory: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    fetchEvents,
    onEnvelope: (entry) => envelopes.push(entry),
    onStatus: (status) => statuses.push(status),
    onError: (message) => errors.push(message),
    onResumeTruncated: (info) => truncated.push(info),
  });
  return { client, sockets, sources, envelopes, statuses, errors, truncated, timers, fetchEvents };
}

function goLive(h: ReturnType<typeof makeHarness>, lastSeq = 0) {
  h.client.start(lastSeq);
  const socket = h.sockets[h.sockets.length - 1];
  socket.trigger('realtime:ready', { ok: true, role: 'tracking' });
  socket.trigger('room:joined', { ok: true, room: 'job:job_1', jobId: 'job_1' });
  return socket;
}

describe('delivery tracking realtime client (Chunk 4.2)', () => {
  it('opens the delivery websocket with the tracking token, resumes from lastSeq and ignores out-of-order packets', () => {
    const h = makeHarness();
    goLive(h);
    const socket = h.sockets[0];
    expect(socket.url).toBe('http://api.test/delivery');
    expect(socket.options).toMatchObject({
      auth: { token: 'trk.payload.signature', deliveryToken: 'trk.payload.signature' },
    });
    expect(socket.subscribePayloads()).toEqual([
      { jobId: 'job_1', lastSeq: 0, resume: true },
    ]);
    expect(h.client.getStatus()).toBe('live');
    expect(h.sources).toHaveLength(0);

    socket.fireAny('job:state_changed', envelope(1));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);
    expect(h.client.getCursor()).toBe(1);

    // Duplicate / older seq packets are ignored.
    expect(h.client.getStatus()).toBe('live');
    socket.fireAny('job:state_changed', envelope(1));
    socket.fireAny('job:state_changed', envelope(1, { id: 'older_duplicate' }));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);

    // Events for another job or malformed envelope are ignored.
    socket.fireAny(
      'job:state_changed',
      envelope(2, { id: 'other_job', room: 'job:job_2', stream: { type: 'job', id: 'job_2' } }),
    );
    socket.fireAny('job:state_changed', { ...envelope(2), v: 2 });
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);

    socket.fireAny('rider:location_update', envelope(2, { type: 'rider:location_update' }));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2]);
    expect(h.client.getCursor()).toBe(2);
  });

  it('reports truncated resume on room:joined so the page refreshes its verified snapshot', () => {
    const h = makeHarness();
    h.client.start(3);
    const socket = h.sockets[0];
    socket.trigger('realtime:ready', { ok: true, role: 'tracking' });
    socket.trigger('room:joined', {
      ok: true,
      room: 'job:job_1',
      jobId: 'job_1',
      hasGap: true,
      fromSeq: 3,
      latestSeq: 42,
    });
    expect(h.truncated).toEqual([{ fromSeq: 3, latestSeq: 42 }]);
    expect(h.client.getStatus()).toBe('live');
  });

  it('falls back to SSE after socket loss, replays from lastSeq, then reconnects with exponential backoff', () => {
    const h = makeHarness();
    const socket1 = goLive(h);
    socket1.fireAny('job:state_changed', envelope(1));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);

    // Socket killed -> immediately reconnect status + SSE fallback from cursor 1.
    socket1.trigger('disconnect', 'transport close');
    expect(h.client.getStatus()).toBe('reconnecting');
    expect(h.sources).toHaveLength(1);
    expect(h.sources[0].url).toBe(
      'http://api.test/api/v1/public/marketplace/delivery/track/trk.payload.signature/stream?lastSeq=1',
    );
    expect(h.timers.pendingDelays()).toEqual([100]);

    h.sources[0].open();
    expect(h.client.getStatus()).toBe('sse');
    h.sources[0].message(envelope(2));
    h.sources[0].message(envelope(2)); // duplicate ignored
    h.sources[0].message(envelope(1)); // out-of-order ignored
    h.sources[0].message(envelope(3, { type: 'rider:location_update' }));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(h.client.getCursor()).toBe(3);

    // First backoff attempt fires at 100ms, reconnects and resumes from cursor 3.
    h.timers.advance(99);
    expect(h.sockets).toHaveLength(1);
    h.timers.advance(1);
    expect(h.sockets).toHaveLength(2);
    const socket2 = h.sockets[1];
    socket2.trigger('realtime:ready', { ok: true, role: 'tracking' });
    expect(socket2.subscribePayloads()).toEqual([
      { jobId: 'job_1', lastSeq: 3, resume: true },
    ]);
    socket2.trigger('room:joined', { ok: true, room: 'job:job_1', jobId: 'job_1' });
    expect(h.client.getStatus()).toBe('live');
    expect(h.sources[0].closed).toBe(true);

    // A failure after a successful reconnect starts a fresh backoff cycle (100ms) and SSE again.
    socket2.trigger('disconnect', 'transport close');
    expect(h.sources).toHaveLength(2);
    expect(h.sources[1].url).toContain('lastSeq=3');
    expect(h.timers.pendingDelays()).toEqual([100]);
    h.timers.advance(99);
    expect(h.sockets).toHaveLength(2);
    h.timers.advance(1);
    expect(h.sockets).toHaveLength(3);
  });

  it('falls back from SSE to adaptive polling and delivers buffered poll updates once', async () => {
    let pollCalls = 0;
    const h = makeHarness(async (_token, lastSeq) => {
      pollCalls += 1;
      if (pollCalls === 1) return eventsResult(lastSeq, [envelope(2)]);
      if (pollCalls === 2) return eventsResult(lastSeq, [envelope(2), envelope(3)]);
      return eventsResult(lastSeq, [envelope(4, { type: 'rider:location_update' })]);
    });
    const socket = goLive(h);
    socket.fireAny('job:state_changed', envelope(1));
    socket.trigger('disconnect', 'transport close');
    h.sources[0].open();
    expect(h.client.getStatus()).toBe('sse');

    // SSE fails -> polling starts from cursor 1; buffered event seq 2 updates UI.
    h.sources[0].fail();
    expect(h.client.getStatus()).toBe('polling');
    expect(h.fetchEvents).toHaveBeenCalledWith('trk.payload.signature', 1);
    await flush();
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2]);
    expect(h.client.getCursor()).toBe(2);

    // Adaptive poll schedules next request at base interval; duplicate seq ignored.
    h.timers.advance(200);
    await flush();
    expect(pollCalls).toBe(2);
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2, 3]);

    // Reconnect retry while polling succeeds; live resumes and polling stops.
    h.timers.advance(200);
    await flush();
    expect(pollCalls).toBe(3);
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2, 3, 4]);
    const newSocket = h.sockets[h.sockets.length - 1];
    newSocket.trigger('realtime:ready', { ok: true, role: 'tracking' });
    newSocket.trigger('room:joined', { ok: true, room: 'job:job_1', jobId: 'job_1' });
    expect(h.client.getStatus()).toBe('live');
    expect(newSocket.subscribePayloads()).toEqual([
      { jobId: 'job_1', lastSeq: 4, resume: true },
    ]);
  });

  it('backs off polling failures and stops cleanly on auth errors', async () => {
    const h = makeHarness(async () => {
      const error: any = new Error('Temporary network error');
      error.status = 503;
      throw error;
    });
    const socket = goLive(h);
    socket.fireAny('job:state_changed', envelope(1));
    socket.trigger('disconnect', 'transport close');
    h.sources[0].fail();
    await flush();
    expect(h.fetchEvents).toHaveBeenCalledTimes(1);
    expect(h.client.getStatus()).toBe('polling');
    // Poll delay doubled to 400ms (base 200), reconnect retry still 100ms.
    expect(h.timers.pendingDelays()).toContain(400);

    const hAuth = makeHarness(async () => {
      const error: any = new Error('Tracking token expired');
      error.status = 400;
      throw error;
    });
    const socketAuth = goLive(hAuth);
    socketAuth.fireAny('job:state_changed', envelope(1));
    socketAuth.trigger('disconnect', 'transport close');
    hAuth.sources[0].fail();
    await flush();
    expect(hAuth.client.getStatus()).toBe('offline');
    expect(hAuth.errors).toContain('Tracking token expired');
    expect(hAuth.timers.pendingDelays()).toEqual([]);
  });

  it('fills a sequence gap from the resume buffer and emits events in ascending order', async () => {
    const h = makeHarness(async (_token, lastSeq) => {
      expect(lastSeq).toBe(1);
      return eventsResult(lastSeq, [envelope(2), envelope(3)]);
    });
    const socket = goLive(h);
    socket.fireAny('job:state_changed', envelope(1));

    // seq 4 arrives while cursor is 1 -> gap detected, buffered fetch fills 2/3, then 4 emits.
    socket.fireAny('job:state_changed', envelope(4));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);
    expect(h.fetchEvents).toHaveBeenCalledWith('trk.payload.signature', 1);
    await flush();
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2, 3, 4]);
    expect(h.client.getCursor()).toBe(4);
  });

  it('falls back to SSE and schedules reconnect when the socket handshake never completes', () => {
    const h = makeHarness();
    h.client.start(0);
    const socket = h.sockets[0];
    expect(h.client.getStatus()).toBe('connecting');
    expect(h.timers.pendingDelays()).toEqual([1000]);

    h.timers.advance(999);
    expect(h.sources).toHaveLength(0);
    h.timers.advance(1);
    expect(socket.disconnected).toBe(true);
    expect(h.client.getStatus()).toBe('reconnecting');
    expect(h.sources).toHaveLength(1);
    expect(h.sources[0].url).toContain('/stream?lastSeq=0');
    expect(h.timers.pendingDelays()).toEqual([100]);
  });

  it('rejects a stale socket callback and cleans up resources on stop()', () => {
    const h = makeHarness();
    const socket = goLive(h);
    h.client.stop();
    expect(socket.disconnected).toBe(true);
    expect(h.client.getStatus()).toBe('offline');
    expect(h.timers.pendingDelays()).toEqual([]);
    socket.fireAny('job:state_changed', envelope(1));
    expect(h.envelopes).toEqual([]);
  });
});
