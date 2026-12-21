/**
 * Local Rides realtime client (Phase 7.4).
 *
 * Primary WebSocket transport for the `/rides` namespace. Connects with the
 * caller's rider JWT, customer JWT or ride-scoped share tracking token,
 * subscribes to `ride:{rideId}` with `{ lastSeq, resume: true }` and resumes
 * from the last confirmed sequence after disconnects/reconnects. Pages keep
 * their verified HTTP snapshot polling as the fallback when realtime is not
 * live; the client never fabricates events or state.
 */

import { io } from 'socket.io-client';
import { resolveSocketOrigin } from '@/lib/socket';

export type RidesRealtimeTransport = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface RidesRealtimeEnvelope {
  v: 1;
  id: string;
  type: string;
  rideId: string;
  room: string;
  stream: { type: 'ride'; id: string };
  seq: number;
  ts: string;
  data: Record<string, any>;
}

export interface RidesRealtimeSocketLike {
  connected?: boolean;
  on(event: string, handler: (...args: any[]) => void): unknown;
  off?(event: string, handler?: (...args: any[]) => void): unknown;
  emit(event: string, ...args: any[]): unknown;
  disconnect?(): unknown;
  close?(): unknown;
  removeAllListeners?(): unknown;
}

export interface RidesRealtimeTimers {
  setTimeout: (handler: () => void, delayMs: number) => any;
  clearTimeout: (handle: any) => void;
}

export interface RidesRealtimeResumeTruncatedInfo {
  fromSeq: number;
  latestSeq?: number;
  hasMore?: boolean;
}

export interface RidesRealtimeEventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface RidesRealtimeClientOptions {
  token: string;
  rideId: string;
  socketOrigin?: string;
  socketFactory?: (url: string, options: Record<string, unknown>) => RidesRealtimeSocketLike;
  timers?: RidesRealtimeTimers;
  random?: () => number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  connectTimeoutMs?: number;
  networkTarget?: RidesRealtimeEventTargetLike | null;
  onEnvelope: (envelope: RidesRealtimeEnvelope) => void;
  onStatus?: (status: RidesRealtimeTransport) => void;
  onError?: (message: string) => void;
  onResumeTruncated?: (info: RidesRealtimeResumeTruncatedInfo) => void;
}

const CONTROL_EVENTS = new Set([
  'realtime:ready',
  'realtime:error',
  'room:joined',
  'room:left',
  'room:error',
  'ride:ping',
  'ride:pong',
]);

const FATAL_CODES = new Set([
  'AUTH_REQUIRED',
  'AUTH_INVALID',
  'AUTH_TOKEN_EXPIRED',
  'RIDES_DISABLED',
  'RIDE_NOT_FOUND',
  'RIDE_FORBIDDEN',
  'RIDE_TRACKING_TOKEN_INVALID',
  'RIDE_TRACKING_TOKEN_EXPIRED',
  'RIDE_TRACKING_TOKEN_REVOKED',
  'INVALID_LAST_SEQ',
  'INVALID_RIDE_ID',
  'TOO_MANY_SUBSCRIPTIONS',
]);

export function normalizeRidesRealtimeEnvelope(
  raw: unknown,
  rideId?: string,
): RidesRealtimeEnvelope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, any>;
  const seq = Number(value.seq);
  const stream = value.stream;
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
    stream.type !== 'ride' ||
    typeof stream.id !== 'string' ||
    !stream.id ||
    !Number.isInteger(seq) ||
    seq < 1
  ) {
    return null;
  }
  const targetRideId = String(rideId ?? value.rideId ?? '').trim();
  if (!targetRideId || stream.id !== targetRideId) return null;
  if (value.rideId !== undefined && String(value.rideId) !== targetRideId) return null;
  if (value.room !== `ride:${targetRideId}`) return null;
  const tsRaw = value.ts instanceof Date ? value.ts : new Date(String(value.ts ?? ''));
  return {
    v: 1,
    id: value.id,
    type: value.type,
    rideId: targetRideId,
    room: value.room,
    stream: { type: 'ride', id: targetRideId },
    seq,
    ts: Number.isFinite(tsRaw.getTime()) ? tsRaw.toISOString() : new Date().toISOString(),
    data:
      value.data && typeof value.data === 'object' && !Array.isArray(value.data)
        ? { ...value.data }
        : {},
  };
}

function defaultNetworkTarget(): RidesRealtimeEventTargetLike | null {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return null;
  return window;
}

export class RidesRealtimeClient {
  private readonly options: RidesRealtimeClientOptions;
  private readonly timers: RidesRealtimeTimers;
  private readonly random: () => number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly connectTimeoutMs: number;
  private readonly networkTarget: RidesRealtimeEventTargetLike | null;

  private cursor = 0;
  private started = false;
  private stopped = false;
  private status: RidesRealtimeTransport = 'offline';
  private socket: RidesRealtimeSocketLike | null = null;
  private detachSocket: (() => void) | null = null;
  private reconnectTimer: any = null;
  private reconnectAttempts = 0;
  private networkAttached = false;

  constructor(options: RidesRealtimeClientOptions) {
    this.options = options;
    this.timers = options.timers ?? {
      setTimeout: (handler, delayMs) => setTimeout(handler, delayMs),
      clearTimeout: (handle) => clearTimeout(handle),
    };
    this.random = options.random ?? Math.random;
    this.reconnectBaseMs = Math.max(10, options.reconnectBaseMs ?? 500);
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, options.reconnectMaxMs ?? 8_000);
    this.connectTimeoutMs = Math.max(50, options.connectTimeoutMs ?? 5_000);
    this.networkTarget =
      options.networkTarget !== undefined ? options.networkTarget : defaultNetworkTarget();
  }

  getStatus(): RidesRealtimeTransport {
    return this.status;
  }

  getCursor(): number {
    return this.cursor;
  }

  start(lastSeq = 0): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.cursor = Number.isInteger(lastSeq) && lastSeq > 0 ? lastSeq : 0;
    this.attachNetworkListeners();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('connecting');
    this.openSocket();
  }

  stop(): void {
    this.stopped = true;
    this.started = false;
    this.clearReconnectTimer();
    this.closeSocket();
    this.detachNetworkListeners();
    this.setStatus('offline');
  }

  private setStatus(next: RidesRealtimeTransport): void {
    if (this.status === next) return;
    this.status = next;
    this.options.onStatus?.(next);
  }

  private attachNetworkListeners(): void {
    if (!this.networkTarget || this.networkAttached) return;
    this.networkAttached = true;
    this.networkTarget.addEventListener('offline', this.onBrowserOffline);
    this.networkTarget.addEventListener('online', this.onBrowserOnline);
  }

  private detachNetworkListeners(): void {
    if (!this.networkTarget || !this.networkAttached) return;
    this.networkAttached = false;
    this.networkTarget.removeEventListener('offline', this.onBrowserOffline);
    this.networkTarget.removeEventListener('online', this.onBrowserOnline);
  }

  private readonly onBrowserOffline = (): void => {
    if (this.stopped || !this.started) return;
    this.clearReconnectTimer();
    this.closeSocket();
    this.setStatus('offline');
  };

  private readonly onBrowserOnline = (): void => {
    if (this.stopped || !this.started || this.socket) return;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    this.setStatus('reconnecting');
    this.openSocket();
  };

  private socketUrl(): string {
    const configured = String(
      this.options.socketOrigin ??
        resolveSocketOrigin() ??
        (typeof window !== 'undefined' ? window.location.origin : ''),
    )
      .trim()
      .replace(/\/+$/, '');
    return `${configured}/rides`;
  }

  private makeSocket(): RidesRealtimeSocketLike {
    if (this.options.socketFactory) {
      return this.options.socketFactory(this.socketUrl(), {
        auth: { token: this.options.token },
        withCredentials: true,
      });
    }
    return io(this.socketUrl(), {
      auth: { token: this.options.token },
      withCredentials: true,
      autoConnect: true,
      reconnection: false,
      forceNew: true,
      timeout: this.connectTimeoutMs,
      transports: ['websocket', 'polling'],
    }) as unknown as RidesRealtimeSocketLike;
  }

  private openSocket(): void {
    if (this.stopped || this.socket) return;
    let sock: RidesRealtimeSocketLike;
    try {
      sock = this.makeSocket();
    } catch (error: any) {
      this.options.onError?.(String(error?.message || 'Unable to open rides realtime connection'));
      this.handleSocketLoss();
      return;
    }
    this.socket = sock;
    let subscribed = false;
    let watchdog: any = null;
    const clearWatchdog = () => {
      if (watchdog !== null && watchdog !== undefined) {
        try {
          this.timers.clearTimeout(watchdog);
        } catch {
          /* ignore */
        }
      }
      watchdog = null;
    };
    const armWatchdog = (message: string) => {
      clearWatchdog();
      watchdog = this.timers.setTimeout(() => {
        watchdog = null;
        if (this.socket !== sock || this.stopped) return;
        this.options.onError?.(message);
        this.handleSocketLoss(sock);
      }, this.connectTimeoutMs);
    };
    const onReady = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      if (payload?.ok === false) {
        this.handleFailure(sock, String(payload?.code || 'REALTIME_ERROR'), String(payload?.message || 'Realtime authentication failed'));
        return;
      }
      if (subscribed) return;
      subscribed = true;
      armWatchdog('Ride realtime subscription timed out; retrying.');
      try {
        sock.emit('ride:subscribe', {
          rideId: this.options.rideId,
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
      if (
        (payload.rideId !== undefined && String(payload.rideId) !== this.options.rideId) ||
        (payload.room !== undefined && payload.room !== `ride:${this.options.rideId}`)
      ) {
        return;
      }
      clearWatchdog();
      this.reconnectAttempts = 0;
      this.setStatus('live');
      if (payload.hasGap === true || payload.hasMore === true || payload.truncated === true) {
        try {
          this.options.onResumeTruncated?.({
            fromSeq: Number(payload.fromSeq ?? this.cursor) || this.cursor,
            latestSeq:
              payload.latestSeq !== undefined && Number.isFinite(Number(payload.latestSeq))
                ? Number(payload.latestSeq)
                : undefined,
            hasMore: payload.hasMore === true,
          });
        } catch {
          /* snapshot refresh is additive */
        }
      }
    };
    const onRoomError = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      if (payload?.ok === false) {
        this.handleFailure(
          sock,
          String(payload?.code || 'ROOM_ERROR'),
          String(payload?.message || 'Ride realtime subscription failed'),
        );
      }
    };
    const onRealtimeError = (payload: any) => {
      if (this.socket !== sock || this.stopped) return;
      this.handleFailure(
        sock,
        String(payload?.code || 'REALTIME_ERROR'),
        String(payload?.message || 'Ride realtime authentication failed'),
      );
    };
    const onRideEvent = (...args: any[]) => {
      if (this.socket !== sock || this.stopped) return;
      const envelope = normalizeRidesRealtimeEnvelope(args[0], this.options.rideId);
      if (!envelope) return;
      this.handleEnvelope(envelope);
    };
    const onAny = (event: string, ...args: any[]) => {
      if (this.socket !== sock || this.stopped) return;
      if (CONTROL_EVENTS.has(event) || event === 'ride:event') return;
      const envelope = normalizeRidesRealtimeEnvelope(args[0], this.options.rideId);
      if (envelope) this.handleEnvelope(envelope);
    };
    const onDisconnect = () => {
      if (this.socket !== sock || this.stopped) return;
      this.handleSocketLoss(sock);
    };
    const onConnectError = () => {
      if (this.socket !== sock || this.stopped) return;
      this.handleSocketLoss(sock);
    };
    sock.on('realtime:ready', onReady);
    sock.on('room:joined', onRoomJoined);
    sock.on('room:error', onRoomError);
    sock.on('realtime:error', onRealtimeError);
    sock.on('ride:event', onRideEvent);
    sock.on('disconnect', onDisconnect);
    sock.on('connect_error', onConnectError);
    (sock as any).onAny?.(onAny);
    this.detachSocket = () => {
      clearWatchdog();
      for (const [event, handler] of [
        ['realtime:ready', onReady],
        ['room:joined', onRoomJoined],
        ['room:error', onRoomError],
        ['realtime:error', onRealtimeError],
        ['ride:event', onRideEvent],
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
        (sock as any).offAny?.(onAny);
      } catch {
        /* ignore */
      }
    };
    armWatchdog('Ride realtime handshake timed out; retrying.');
  }

  private handleEnvelope(envelope: RidesRealtimeEnvelope): void {
    if (envelope.seq <= this.cursor) return;
    const gap = this.cursor > 0 ? envelope.seq > this.cursor + 1 : envelope.seq > 1;
    if (gap) {
      try {
        this.options.onResumeTruncated?.({
          fromSeq: this.cursor,
          latestSeq: envelope.seq,
        });
      } catch {
        /* snapshot refresh is additive */
      }
    }
    this.cursor = envelope.seq;
    try {
      this.options.onEnvelope(envelope);
    } catch {
      /* consumer errors must not break realtime transport */
    }
  }

  private closeSocket(): void {
    const detach = this.detachSocket;
    this.detachSocket = null;
    const sock = this.socket;
    this.socket = null;
    try {
      detach?.();
    } catch {
      /* ignore */
    }
    try {
      if (sock?.disconnect) sock.disconnect();
      else sock?.close?.();
    } catch {
      /* ignore */
    }
  }

  private handleSocketLoss(staleSocket?: RidesRealtimeSocketLike): void {
    if (this.stopped) return;
    if (staleSocket && this.socket && this.socket !== staleSocket) return;
    this.closeSocket();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('reconnecting');
    this.scheduleReconnect();
  }

  private handleFailure(socket: RidesRealtimeSocketLike, code: string, message: string): void {
    if (this.socket !== socket || this.stopped) return;
    try {
      this.options.onError?.(message);
    } catch {
      /* ignore */
    }
    if (FATAL_CODES.has(code)) {
      this.closeSocket();
      this.clearReconnectTimer();
      this.started = false;
      this.setStatus('offline');
      return;
    }
    this.handleSocketLoss(socket);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const attempt = this.reconnectAttempts;
    this.reconnectAttempts += 1;
    const base = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(attempt, 6),
    );
    const jitter = Math.floor(this.random() * Math.min(250, Math.max(1, base * 0.2)));
    const delay = base + jitter;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped || !this.started || this.socket) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.setStatus('offline');
        return;
      }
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
}
