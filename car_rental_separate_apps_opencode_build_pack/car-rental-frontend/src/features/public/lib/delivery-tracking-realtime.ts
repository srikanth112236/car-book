import { io } from 'socket.io-client';
import { resolveSocketOrigin } from '@/lib/socket';
import type { DeliveryRealtimeEnvelope, DeliveryTrackEventsResult } from '../types/delivery';

export type DeliveryTrackingTransport = 'connecting' | 'live' | 'sse' | 'polling' | 'reconnecting' | 'offline';

export interface DeliveryTrackingSocketLike {
  connected?: boolean;
  on(event: string, handler: (...args: any[]) => void): unknown;
  off?(event: string, handler?: (...args: any[]) => void): unknown;
  emit(event: string, ...args: any[]): unknown;
  onAny?(handler: (event: string, ...args: any[]) => void): unknown;
  offAny?(handler?: (event: string, ...args: any[]) => void): unknown;
  disconnect?(): unknown;
  close?(): unknown;
  removeAllListeners?(): unknown;
}

export interface DeliveryTrackingEventSourceLike {
  onopen: ((event: any) => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((event: any) => void) | null;
  addEventListener?(type: string, listener: (event: any) => void): void;
  close(): void;
}

export interface DeliveryTrackingTimers {
  setTimeout: (handler: () => void, delayMs: number) => any;
  clearTimeout: (handle: any) => void;
}

export interface DeliveryTrackingResumeTruncatedInfo {
  fromSeq: number;
  latestSeq?: number;
}

export interface DeliveryTrackingRealtimeOptions {
  token: string;
  jobId: string;
  apiUrl: string;
  onEnvelope: (envelope: DeliveryRealtimeEnvelope) => void;
  onStatus?: (status: DeliveryTrackingTransport) => void;
  onError?: (message: string) => void;
  /** Fired when replay events were truncated; caller should refresh the verified snapshot. */
  onResumeTruncated?: (info: DeliveryTrackingResumeTruncatedInfo) => void;
  socketOrigin?: string;
  socketFactory?: (url: string, options: Record<string, unknown>) => DeliveryTrackingSocketLike;
  eventSourceFactory?: (url: string) => DeliveryTrackingEventSourceLike;
  fetchEvents?: (token: string, lastSeq: number) => Promise<DeliveryTrackEventsResult>;
  timers?: DeliveryTrackingTimers;
  random?: () => number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  pollIntervalMs?: number;
  pollMaxIntervalMs?: number;
  /** How long to wait for socket auth/subscribe before starting fallbacks. */
  socketConnectTimeoutMs?: number;
}

const CONTROL_EVENTS = new Set([
  'realtime:ready',
  'realtime:error',
  'room:joined',
  'room:left',
  'room:error',
  'presence:ack',
  'presence:timeout',
]);

function coerceEnvelope(value: any): DeliveryRealtimeEnvelope | null {
  if (!value || typeof value !== 'object') return null;
  const stream = value.stream;
  const seq = Number(value.seq);
  if (
    value.v !== 1 ||
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.type !== 'string' ||
    !value.type ||
    typeof value.room !== 'string' ||
    !value.room ||
    !stream ||
    typeof stream !== 'object' ||
    !['job', 'rider', 'zone'].includes(String(stream.type)) ||
    typeof stream.id !== 'string' ||
    !stream.id ||
    !Number.isInteger(seq) ||
    seq < 1
  ) {
    return null;
  }
  return value as DeliveryRealtimeEnvelope;
}

function parseEventData(raw: unknown): any {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function defaultEventSource(url: string): DeliveryTrackingEventSourceLike {
  if (typeof EventSource === 'undefined') {
    throw new Error('Server-Sent Events are not supported in this browser');
  }
  return new EventSource(url) as unknown as DeliveryTrackingEventSourceLike;
}

/**
 * Delivery tracking realtime client (Chunk 4.2).
 *
 * Transport order:
 * 1. Primary WebSocket (`/delivery` namespace) with the guest tracking token;
 *    on `realtime:ready` it emits `job:subscribe { lastSeq, resume: true }` so
 *    the server replays missed buffered envelopes before live pubsub events.
 * 2. On socket loss / connect error it immediately opens the SSE fallback from
 *    the same `lastSeq` cursor and retries WebSocket with exponential backoff.
 * 3. If SSE fails it switches to adaptive HTTP polling until the socket (or
 *    SSE on the next socket failure) recovers.
 *
 * Every transport feeds the same envelope gate: duplicate/out-of-order
 * (`seq <= lastSeq`) packets are ignored; sequence gaps trigger a buffered
 * resume fetch; envelopes are emitted to the UI in ascending sequence order.
 */
export class DeliveryTrackingRealtime {
  private readonly options: DeliveryTrackingRealtimeOptions;
  private readonly timers: DeliveryTrackingTimers;
  private readonly random: () => number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly pollIntervalMs: number;
  private readonly pollMaxIntervalMs: number;
  private readonly socketConnectTimeoutMs: number;

  private cursor = 0;
  private started = false;
  private stopped = false;
  private status: DeliveryTrackingTransport = 'offline';
  private socket: DeliveryTrackingSocketLike | null = null;
  private sse: DeliveryTrackingEventSourceLike | null = null;
  private fallback: 'none' | 'sse' | 'polling' = 'none';
  private reconnectAttempts = 0;
  private reconnectTimer: any = null;
  private pollTimer: any = null;
  private pollDelayMs = 0;
  private gapFilling = false;
  private pendingGapEnvelopes: DeliveryRealtimeEnvelope[] = [];

  constructor(options: DeliveryTrackingRealtimeOptions) {
    this.options = options;
    this.timers = options.timers ?? {
      setTimeout: (handler, delayMs) => setTimeout(handler, delayMs),
      clearTimeout: (handle) => clearTimeout(handle),
    };
    this.random = options.random ?? Math.random;
    this.reconnectBaseMs = Math.max(10, options.reconnectBaseMs ?? 500);
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, options.reconnectMaxMs ?? 8_000);
    this.pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 1_500);
    this.pollMaxIntervalMs = Math.max(this.pollIntervalMs, options.pollMaxIntervalMs ?? 8_000);
    this.socketConnectTimeoutMs = Math.max(50, options.socketConnectTimeoutMs ?? 5_000);
  }

  getStatus(): DeliveryTrackingTransport {
    return this.status;
  }

  getCursor(): number {
    return this.cursor;
  }

  start(lastSeq = 0): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.cursor = Number.isInteger(lastSeq) && lastSeq >= 0 ? lastSeq : 0;
    this.setStatus('connecting');
    this.openSocket();
  }

  stop(): void {
    this.stopped = true;
    this.started = false;
    this.clearReconnectTimer();
    this.closeSocket();
    this.closeSse();
    this.stopPolling();
    this.fallback = 'none';
    this.clearPendingGap();
    this.setStatus('offline', false);
  }

  private setStatus(next: DeliveryTrackingTransport, emit = true): void {
    if (this.status === next) return;
    this.status = next;
    if (emit) this.options.onStatus?.(next);
  }

  private socketUrl(): string {
    const origin = (this.options.socketOrigin ?? resolveSocketOrigin()).replace(/\/+$/, '');
    return `${origin}/delivery`;
  }

  private streamUrl(): string {
    const base = String(this.options.apiUrl ?? '').replace(/\/+$/, '');
    return `${base}/public/marketplace/delivery/track/${encodeURIComponent(this.options.token)}/stream?lastSeq=${this.cursor}`;
  }

  private makeSocket(): DeliveryTrackingSocketLike {
    if (this.options.socketFactory) {
      return this.options.socketFactory(this.socketUrl(), {
        auth: { token: this.options.token, deliveryToken: this.options.token },
      });
    }
    return io(this.socketUrl(), {
      auth: { token: this.options.token, deliveryToken: this.options.token },
      withCredentials: true,
      autoConnect: true,
      reconnection: false,
      forceNew: true,
      timeout: this.socketConnectTimeoutMs,
      transports: ['websocket', 'polling'],
    }) as unknown as DeliveryTrackingSocketLike;
  }

  private makeEventSource(): DeliveryTrackingEventSourceLike {
    if (this.options.eventSourceFactory) return this.options.eventSourceFactory(this.streamUrl());
    return defaultEventSource(this.streamUrl());
  }

  private fetchEvents(token: string, lastSeq: number): Promise<DeliveryTrackEventsResult> {
    if (!this.options.fetchEvents) {
      return Promise.reject(new Error('Tracking events fetcher is not configured'));
    }
    return this.options.fetchEvents(token, lastSeq);
  }

  private openSocket(): void {
    if (this.stopped) return;
    this.closeSocket();
    let sock: DeliveryTrackingSocketLike;
    try {
      sock = this.makeSocket();
    } catch (error: any) {
      this.options.onError?.(String(error?.message || 'Unable to open realtime connection'));
      this.handleSocketLoss();
      return;
    }
    this.socket = sock;
    let subscribed = false;
    let watchdogTimer: any = null;
    const clearWatchdog = () => {
      if (watchdogTimer !== null && watchdogTimer !== undefined) {
        try {
          this.timers.clearTimeout(watchdogTimer);
        } catch {
          /* ignore */
        }
      }
      watchdogTimer = null;
    };
    const armWatchdog = (delayMs: number) => {
      clearWatchdog();
      watchdogTimer = this.timers.setTimeout(() => {
        watchdogTimer = null;
        if (this.socket !== sock || this.stopped) return;
        this.handleSocketLoss(sock);
      }, delayMs);
    };

    const onReady = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      if (payload?.ok === false) return;
      if (subscribed) return;
      subscribed = true;
      armWatchdog(this.socketConnectTimeoutMs);
      try {
        sock.emit('job:subscribe', {
          jobId: this.options.jobId,
          lastSeq: this.cursor,
          resume: true,
        });
      } catch {
        clearWatchdog();
        this.handleSocketLoss(sock);
      }
    };

    const onRoomJoined = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      if (payload?.ok !== true) return;
      if (payload.jobId !== this.options.jobId && payload.room !== `job:${this.options.jobId}`) return;
      clearWatchdog();
      this.onLive();
      if (payload.hasGap === true || payload.truncated === true) {
        try {
          this.options.onResumeTruncated?.({
            fromSeq: Number(payload.fromSeq ?? this.cursor) || this.cursor,
            latestSeq:
              payload.latestSeq !== undefined && Number.isFinite(Number(payload.latestSeq))
                ? Number(payload.latestSeq)
                : undefined,
          });
        } catch {
          /* snapshot refresh is additive */
        }
      }
    };

    const onRoomError = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      if (payload?.ok === false) {
        this.options.onError?.(String(payload?.message || payload?.code || 'Realtime room subscription failed'));
        this.handleSocketLoss(sock);
      }
    };

    const onRealtimeError = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      this.options.onError?.(String(payload?.message || payload?.code || 'Realtime authentication failed'));
      this.handleSocketLoss(sock);
    };

    const onAny = (event: string, ...args: any[]) => {
      if (this.socket !== sock || this.stopped) return;
      if (CONTROL_EVENTS.has(event)) return;
      const envelope = coerceEnvelope(args[0]);
      if (!envelope) return;
      this.handleEnvelope(envelope);
    };

    const onDisconnect = () => {
      if (this.socket !== sock || this.stopped) return;
      this.handleSocketLoss(sock);
    };

    const onConnectError = () => {
      if (this.socket !== sock || this.stopped) return;
      this.handleSocketLoss(sock);
    };

    sock.on('connect', () => {
      /* subscribe is sent on realtime:ready after server auth/handlers attach */
    });
    sock.on('realtime:ready', onReady);
    sock.on('room:joined', onRoomJoined);
    sock.on('room:error', onRoomError);
    sock.on('realtime:error', onRealtimeError);
    sock.on('disconnect', onDisconnect);
    sock.on('connect_error', onConnectError);
    if (sock.onAny) sock.onAny(onAny);

    this.detachSocket = () => {
      clearWatchdog();
      try {
        sock.off?.('connect');
      } catch {
        /* ignore */
      }
      for (const [event, handler] of [
        ['realtime:ready', onReady],
        ['room:joined', onRoomJoined],
        ['room:error', onRoomError],
        ['realtime:error', onRealtimeError],
        ['disconnect', onDisconnect],
        ['connect_error', onConnectError],
      ] as Array<[string, (...args: any[]) => void]>) {
        try {
          sock.off?.(event, handler);
        } catch {
          /* ignore */
        }
      }
      try {
        sock.offAny?.(onAny);
      } catch {
        /* ignore */
      }
      try {
        if (!sock.off) sock.removeAllListeners?.();
      } catch {
        /* ignore */
      }
      try {
        if (sock.disconnect) sock.disconnect();
        else sock.close?.();
      } catch {
        /* ignore */
      }
    };
    armWatchdog(this.socketConnectTimeoutMs);
  }

  private detachSocket: (() => void) | null = null;

  private closeSocket(): void {
    const detach = this.detachSocket;
    this.detachSocket = null;
    this.socket = null;
    try {
      detach?.();
    } catch {
      /* ignore */
    }
  }

  private onLive(): void {
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.closeSse();
    this.stopPolling();
    this.fallback = 'none';
    this.clearPendingGap();
    this.setStatus('live');
  }

  private handleSocketLoss(staleSocket?: DeliveryTrackingSocketLike): void {
    if (this.stopped) return;
    if (staleSocket && this.socket && this.socket !== staleSocket) return;
    this.closeSocket();
    if (this.fallback === 'none') {
      this.setStatus('reconnecting');
      this.startSseFallback();
    }
    this.scheduleSocketReconnect();
  }

  private startSseFallback(): void {
    if (this.stopped || this.fallback !== 'none') return;
    let source: DeliveryTrackingEventSourceLike;
    try {
      source = this.makeEventSource();
    } catch (error: any) {
      this.options.onError?.(String(error?.message || 'SSE fallback is unavailable'));
      this.startPollingFallback();
      return;
    }
    this.fallback = 'sse';
    this.sse = source;
    source.onopen = () => {
      if (this.sse !== source || this.stopped) return;
      this.setStatus('sse');
    };
    source.onmessage = (event) => {
      if (this.sse !== source || this.stopped) return;
      const parsed = parseEventData(event?.data);
      const envelope = coerceEnvelope(parsed);
      if (envelope) this.handleEnvelope(envelope);
    };
    source.addEventListener?.('realtime:ready', (event: any) => {
      if (this.sse !== source || this.stopped) return;
      this.setStatus('sse');
      const payload = parseEventData(event?.data);
      if (payload && (payload.hasGap === true || payload.truncated === true)) {
        try {
          this.options.onResumeTruncated?.({
            fromSeq: Number(payload.fromSeq ?? this.cursor) || this.cursor,
            latestSeq:
              payload.latestSeq !== undefined && Number.isFinite(Number(payload.latestSeq))
                ? Number(payload.latestSeq)
                : undefined,
          });
        } catch {
          /* snapshot refresh is additive */
        }
      }
    });
    source.onerror = () => {
      if (this.sse !== source || this.stopped) return;
      this.closeSse();
      this.fallback = 'none';
      this.startPollingFallback();
    };
  }

  private closeSse(): void {
    const source = this.sse;
    if (!source) return;
    this.sse = null;
    try {
      source.onopen = null;
      source.onmessage = null;
      source.onerror = null;
      source.close();
    } catch {
      /* ignore */
    }
  }

  private startPollingFallback(): void {
    if (this.stopped || this.fallback === 'polling') return;
    this.closeSse();
    this.fallback = 'polling';
    this.pollDelayMs = this.pollIntervalMs;
    this.setStatus('polling');
    void this.pollOnce();
  }

  private stopPolling(): void {
    if (this.pollTimer !== null && this.pollTimer !== undefined) {
      try {
        this.timers.clearTimeout(this.pollTimer);
      } catch {
        /* ignore */
      }
    }
    this.pollTimer = null;
    this.pollDelayMs = 0;
  }

  private schedulePoll(delayMs: number): void {
    if (this.stopped || this.fallback !== 'polling') return;
    if (this.pollTimer !== null && this.pollTimer !== undefined) {
      try {
        this.timers.clearTimeout(this.pollTimer);
      } catch {
        /* ignore */
      }
    }
    this.pollTimer = this.timers.setTimeout(() => {
      this.pollTimer = null;
      void this.pollOnce();
    }, delayMs);
  }

  private async pollOnce(): Promise<void> {
    if (this.stopped || this.fallback !== 'polling') return;
    let result: DeliveryTrackEventsResult;
    try {
      result = await this.fetchEvents(this.options.token, this.cursor);
    } catch (error: any) {
      if (this.stopped || this.fallback !== 'polling') return;
      const status = Number(error?.status);
      if ([400, 401, 403, 404, 410].includes(status)) {
        this.failStop(String(error?.message || 'Tracking fallback is not authorized'));
        return;
      }
      this.pollDelayMs = Math.min(
        this.pollMaxIntervalMs,
        Math.max(this.pollIntervalMs, this.pollDelayMs * 2),
      );
      this.schedulePoll(this.pollDelayMs);
      return;
    }
    if (this.stopped || this.fallback !== 'polling') return;
    const events = Array.isArray(result?.events) ? [...result.events] : [];
    events.sort((a, b) => Number(a.seq) - Number(b.seq));
    this.applyBatch(events);
    if ((result as any)?.truncated === true) {
      try {
        this.options.onResumeTruncated?.({
          fromSeq: Number(result.fromSeq ?? this.cursor) || this.cursor,
          latestSeq:
            result.latestSeq !== undefined && Number.isFinite(Number(result.latestSeq))
              ? Number(result.latestSeq)
              : undefined,
        });
      } catch {
        /* snapshot refresh is additive */
      }
    }
    this.pollDelayMs = this.pollIntervalMs;
    if (this.fallback === 'polling') this.setStatus('polling');
    this.schedulePoll(this.pollDelayMs);
  }

  private scheduleSocketReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    const attempt = this.reconnectAttempts;
    this.reconnectAttempts += 1;
    const base = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** Math.min(attempt, 6));
    const jitter = Math.floor(this.random() * Math.min(250, Math.max(1, base * 0.2)));
    const delay = base + jitter;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped || this.socket) return;
      this.openSocket();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null && this.reconnectTimer !== undefined) {
      try {
        this.timers.clearTimeout(this.reconnectTimer);
      } catch {
        /* ignore */
      }
    }
    this.reconnectTimer = null;
  }

  private clearPendingGap(): void {
    this.gapFilling = false;
    this.pendingGapEnvelopes = [];
  }

  private failStop(message: string): void {
    this.stopped = true;
    this.started = false;
    this.clearReconnectTimer();
    this.closeSocket();
    this.closeSse();
    this.stopPolling();
    this.fallback = 'none';
    this.clearPendingGap();
    this.setStatus('offline');
    this.options.onError?.(message);
  }

  private applyBatch(events: DeliveryRealtimeEnvelope[]): void {
    const sorted = [...events].sort((a, b) => Number(a.seq) - Number(b.seq));
    for (const raw of sorted) {
      const envelope = coerceEnvelope(raw);
      if (!envelope) continue;
      if (
        envelope.stream.type !== 'job' ||
        envelope.stream.id !== this.options.jobId ||
        envelope.room !== `job:${this.options.jobId}`
      ) {
        continue;
      }
      if (envelope.seq <= this.cursor) continue;
      this.cursor = envelope.seq;
      this.options.onEnvelope(envelope);
    }
  }

  private handleEnvelope(raw: DeliveryRealtimeEnvelope): boolean {
    const envelope = coerceEnvelope(raw);
    if (!envelope) return false;
    if (
      envelope.stream.type !== 'job' ||
      envelope.stream.id !== this.options.jobId ||
      envelope.room !== `job:${this.options.jobId}`
    ) {
      return false;
    }
    // Duplicate or out-of-order packet: ignored.
    if (envelope.seq <= this.cursor) return false;
    if (envelope.seq > this.cursor + 1 && this.cursor > 0) {
      this.queueGapFill(envelope);
      return false;
    }
    this.cursor = envelope.seq;
    this.options.onEnvelope(envelope);
    return true;
  }

  private queueGapFill(incoming: DeliveryRealtimeEnvelope): void {
    this.pendingGapEnvelopes.push(incoming);
    if (this.gapFilling) return;
    this.gapFilling = true;
    const from = this.cursor;
    this.fetchEvents(this.options.token, from)
      .then((result) => {
        this.gapFilling = false;
        if (this.stopped) {
          this.pendingGapEnvelopes = [];
          return;
        }
        const fetched = Array.isArray(result?.events) ? result.events : [];
        const combined = [...fetched, ...this.pendingGapEnvelopes];
        this.pendingGapEnvelopes = [];
        this.applyBatch(combined);
        if ((result as any)?.truncated === true) {
          try {
            this.options.onResumeTruncated?.({
              fromSeq: Number((result as any).fromSeq ?? from) || from,
              latestSeq:
                (result as any).latestSeq !== undefined &&
                Number.isFinite(Number((result as any).latestSeq))
                  ? Number((result as any).latestSeq)
                  : undefined,
            });
          } catch {
            /* snapshot refresh is additive */
          }
        }
      })
      .catch(() => {
        this.gapFilling = false;
        if (this.stopped) {
          this.pendingGapEnvelopes = [];
          return;
        }
        const pending = [...this.pendingGapEnvelopes];
        this.pendingGapEnvelopes = [];
        this.applyBatch(pending);
      });
  }
}
