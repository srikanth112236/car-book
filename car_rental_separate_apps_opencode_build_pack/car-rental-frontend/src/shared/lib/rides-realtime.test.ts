import { describe, expect, it, vi } from 'vitest';
import {
  normalizeRidesRealtimeEnvelope,
  RidesRealtimeClient,
  type RidesRealtimeEnvelope,
  type RidesRealtimeSocketLike,
  type RidesRealtimeTimers,
} from './rides-realtime';

class ManualTimers implements RidesRealtimeTimers {
  private now = 0;
  private nextId = 1;
  private tasks = new Map<number, { fn: () => void; at: number }>();
  setTimeout = (fn: () => void, delayMs: number) => {
    const id = this.nextId++;
    this.tasks.set(id, { fn, at: this.now + Math.max(0, delayMs) });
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

class FakeSocket implements RidesRealtimeSocketLike {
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
    if (!handler) this.handlers.delete(event);
    else this.handlers.get(event)?.delete(handler);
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
  subscribePayloads() {
    return this.emitted.filter((e) => e.event === 'ride:subscribe').map((e) => e.args[0]);
  }
}

function envelope(seq: number, overrides: Partial<RidesRealtimeEnvelope> = {}): RidesRealtimeEnvelope {
  return {
    v: 1,
    id: `rre_rd_1_${seq}`,
    type: 'ride.state_changed',
    rideId: 'rd_1',
    room: 'ride:rd_1',
    stream: { type: 'ride', id: 'rd_1' },
    seq,
    ts: '2026-12-21T10:00:00.000Z',
    data: { status: `status_${seq}` },
    ...overrides,
  };
}

function makeHarness(token = 'rider-token') {
  const sockets: FakeSocket[] = [];
  const envelopes: RidesRealtimeEnvelope[] = [];
  const statuses: string[] = [];
  const errors: string[] = [];
  const truncated: Array<{ fromSeq: number; latestSeq?: number }> = [];
  const timers = new ManualTimers();
  const client = new RidesRealtimeClient({
    token,
    rideId: 'rd_1',
    socketOrigin: 'http://api.test',
    reconnectBaseMs: 100,
    reconnectMaxMs: 800,
    connectTimeoutMs: 1000,
    random: () => 0,
    timers,
    networkTarget: null,
    socketFactory: (url, options) => {
      const socket = new FakeSocket(url, options);
      sockets.push(socket);
      return socket;
    },
    onEnvelope: (entry) => envelopes.push(entry),
    onStatus: (status) => statuses.push(status),
    onError: (message) => errors.push(message),
    onResumeTruncated: (info) => truncated.push(info),
  });
  return { client, sockets, envelopes, statuses, errors, truncated, timers };
}

function goLive(h: ReturnType<typeof makeHarness>, lastSeq = 0) {
  h.client.start(lastSeq);
  const socket = h.sockets[h.sockets.length - 1];
  socket.trigger('realtime:ready', {
    ok: true,
    socketId: 'sock_1',
    role: 'rider',
    companyId: 'comp_a',
  });
  socket.trigger('room:joined', {
    ok: true,
    room: 'ride:rd_1',
    rideId: 'rd_1',
    resume: true,
    fromSeq: lastSeq,
    latestSeq: lastSeq,
    replayed: 0,
    hasGap: false,
    hasMore: false,
  });
  return socket;
}

describe('rides realtime client (Phase 7.4)', () => {
  it('normalizes envelopes and rejects wrong rides/streams/sequences', () => {
    expect(normalizeRidesRealtimeEnvelope(envelope(1), 'rd_1')).toMatchObject({
      seq: 1,
      room: 'ride:rd_1',
      stream: { type: 'ride', id: 'rd_1' },
    });
    expect(normalizeRidesRealtimeEnvelope(envelope(1), 'rd_2')).toBeNull();
    expect(normalizeRidesRealtimeEnvelope(envelope(1, { v: 2 as any }), 'rd_1')).toBeNull();
    expect(normalizeRidesRealtimeEnvelope(envelope(1, { seq: 0 }), 'rd_1')).toBeNull();
    expect(normalizeRidesRealtimeEnvelope(envelope(1, { room: 'ride:other' }), 'rd_1')).toBeNull();
  });

  it('connects to /rides with the token, subscribes with resume lastSeq and dedupes events', () => {
    const h = makeHarness('rider-jwt');
    const socket = goLive(h);
    expect(socket.url).toBe('http://api.test/rides');
    expect(socket.options).toMatchObject({ auth: { token: 'rider-jwt' } });
    expect(socket.subscribePayloads()).toEqual([
      { rideId: 'rd_1', lastSeq: 0, resume: true },
    ]);
    expect(h.client.getStatus()).toBe('live');

    socket.trigger('ride:event', envelope(1));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);
    expect(h.client.getCursor()).toBe(1);
    socket.trigger('ride:event', envelope(1));
    socket.trigger('ride:event', envelope(1, { id: 'duplicate' }));
    socket.trigger('ride:event', envelope(2, { stream: { type: 'ride', id: 'rd_other' } }));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1]);

    socket.trigger('ride:event', envelope(2));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2]);
    expect(h.client.getCursor()).toBe(2);
  });

  it('reports gaps/truncated replays for snapshot refresh while keeping sequence order', () => {
    const h = makeHarness();
    const socket = goLive(h);
    socket.trigger('ride:event', envelope(1));
    socket.fireAny('ride.state_changed', envelope(4));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 4]);
    expect(h.truncated).toEqual([{ fromSeq: 1, latestSeq: 4 }]);
  });

  it('reports room resume truncation metadata', () => {
    const h = makeHarness();
    h.client.start(2);
    const socket = h.sockets[0];
    socket.trigger('realtime:ready', { ok: true });
    socket.trigger('room:joined', {
      ok: true,
      room: 'ride:rd_1',
      rideId: 'rd_1',
      hasGap: true,
      hasMore: true,
      fromSeq: 2,
      latestSeq: 42,
    });
    expect(h.truncated).toEqual([{ fromSeq: 2, latestSeq: 42, hasMore: true }]);
    expect(h.client.getStatus()).toBe('live');
  });

  it('reconnects with backoff, resubscribes from the last confirmed seq and resumes missed events', () => {
    const h = makeHarness();
    const socket1 = goLive(h);
    socket1.trigger('ride:event', envelope(1));
    socket1.trigger('ride:event', envelope(2));
    expect(h.client.getCursor()).toBe(2);

    socket1.trigger('disconnect', 'transport close');
    expect(h.client.getStatus()).toBe('reconnecting');
    expect(h.timers.pendingDelays()).toEqual([100]);
    h.timers.advance(99);
    expect(h.sockets).toHaveLength(1);
    h.timers.advance(1);
    expect(h.sockets).toHaveLength(2);
    const socket2 = h.sockets[1];
    socket2.trigger('realtime:ready', { ok: true });
    expect(socket2.subscribePayloads()).toEqual([
      { rideId: 'rd_1', lastSeq: 2, resume: true },
    ]);
    expect(h.client.getStatus()).toBe('reconnecting');
    socket2.trigger('room:joined', { ok: true, room: 'ride:rd_1', rideId: 'rd_1' });
    expect(h.client.getStatus()).toBe('live');
    socket2.trigger('ride:event', envelope(3));
    expect(h.envelopes.map((entry) => entry.seq)).toEqual([1, 2, 3]);

    // A successful live resume starts a fresh backoff cycle; repeated loss grows it.
    socket2.trigger('disconnect', 'transport close');
    expect(h.timers.pendingDelays()).toEqual([100]);
    h.timers.advance(100);
    const socket3 = h.sockets[2];
    socket3.trigger('realtime:ready', { ok: true });
    socket3.trigger('room:joined', { ok: true, room: 'ride:rd_1', rideId: 'rd_1' });
    expect(socket3.subscribePayloads()).toEqual([
      { rideId: 'rd_1', lastSeq: 3, resume: true },
    ]);
    socket3.trigger('disconnect', 'transport close');
    expect(h.timers.pendingDelays()).toEqual([100]);
  });

  it('retries when handshake stalls and stops cleanly on fatal auth/forbidden errors', () => {
    const h = makeHarness();
    h.client.start(0);
    expect(h.client.getStatus()).toBe('connecting');
    h.timers.advance(1000);
    expect(h.sockets).toHaveLength(1);
    expect(h.client.getStatus()).toBe('reconnecting');
    expect(h.timers.pendingDelays()).toEqual([100]);
    h.timers.advance(100);
    expect(h.sockets).toHaveLength(2);
    // Repeated consecutive failures increase the reconnect backoff (100ms -> 200ms).
    h.timers.advance(1000);
    expect(h.client.getStatus()).toBe('reconnecting');
    expect(h.timers.pendingDelays()).toEqual([200]);

    const fatal = makeHarness();
    fatal.client.start(0);
    const socket = fatal.sockets[0];
    socket.trigger('room:error', { ok: false, code: 'RIDE_FORBIDDEN', message: 'Not authorized' });
    expect(fatal.errors).toEqual(['Not authorized']);
    expect(fatal.client.getStatus()).toBe('offline');
    expect(fatal.timers.pendingDelays()).toEqual([]);

    const disabled = makeHarness();
    disabled.client.start(0);
    disabled.sockets[0].trigger('realtime:error', {
      ok: false,
      code: 'RIDES_DISABLED',
      message: 'Local rides are disabled',
    });
    expect(disabled.errors).toEqual(['Local rides are disabled']);
    expect(disabled.client.getStatus()).toBe('offline');
    expect(disabled.timers.pendingDelays()).toEqual([]);
  });

  it('cleans up on stop and ignores stale socket callbacks', () => {
    const h = makeHarness();
    const socket = goLive(h);
    h.client.stop();
    expect(socket.disconnected).toBe(true);
    expect(h.client.getStatus()).toBe('offline');
    expect(h.timers.pendingDelays()).toEqual([]);
    socket.trigger('ride:event', envelope(1));
    expect(h.envelopes).toEqual([]);
  });

  it('pauses on browser offline and reconnects on online', () => {
    const listeners = new Map<string, () => void>();
    const target = {
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const sockets: FakeSocket[] = [];
    const statuses: string[] = [];
    const client = new RidesRealtimeClient({
      token: 't',
      rideId: 'rd_1',
      socketOrigin: 'http://api.test',
      networkTarget: target,
      socketFactory: (url, options) => {
        const socket = new FakeSocket(url, options);
        sockets.push(socket);
        return socket;
      },
      onEnvelope: vi.fn(),
      onStatus: (status) => statuses.push(status),
    });
    client.start(0);
    expect(sockets).toHaveLength(1);
    listeners.get('offline')?.();
    expect(client.getStatus()).toBe('offline');
    expect(sockets[0].disconnected).toBe(true);
    listeners.get('online')?.();
    expect(client.getStatus()).toBe('reconnecting');
    expect(sockets).toHaveLength(2);
  });
});
