import { io, type Socket } from 'socket.io-client';

const EPHEMERAL_LOCATION_EVENTS = new Set<string>([
  'driver:location',
  'ride.driver_location',
  'ride.location_updated',
]);

export interface RideRealtimeEnvelope {
  v?: number;
  id?: string;
  type: string;
  rideId: string;
  seq?: number;
  ts?: string;
  data?: Record<string, any>;
}

export interface RidesRealtimeCallbacks {
  onLifecycleEvent: (event: RideRealtimeEnvelope) => void;
  onDriverLocation: (event: RideRealtimeEnvelope) => void;
  onGapDetected: (rideId: string) => void;
  onConnectionChange?: (status: 'live' | 'reconnecting' | 'offline') => void;
}

/**
 * Socket.IO `/rides` client for Kwiqdo.
 * - Subscribes to at most 1 active ride room (`ride:{rideId}`).
 * - Tracks `lastAppliedSeq` strictly for persisted lifecycle events.
 * - Treats `driver:location` as fire-and-forget ephemeral ticks (never triggers seq gap refetch).
 * - Falls back to jittered polling while socket is unavailable and foregrounded.
 */
export class RidesRealtimeClient {
  private socket: Socket | null = null;
  private activeRideId: string | null = null;
  private lastAppliedSeq = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollAttempts = 0;

  constructor(
    private readonly baseOrigin: string,
    private readonly getAccessToken: () => string | null,
    private readonly callbacks: RidesRealtimeCallbacks,
    private readonly pollSnapshot?: (rideId: string) => Promise<void>,
  ) {}

  getLastAppliedSeq(): number {
    return this.lastAppliedSeq;
  }

  /** Sync local sequence cursor from an authoritative server snapshot. */
  syncFromSnapshotSeq(seq: number | undefined): void {
    if (typeof seq === 'number' && Number.isFinite(seq) && seq > this.lastAppliedSeq) {
      this.lastAppliedSeq = seq;
    }
  }

  connectAndSubscribe(rideId: string, initialSeq = 0): void {
    if (this.activeRideId !== rideId) {
      this.lastAppliedSeq = initialSeq;
      this.activeRideId = rideId;
    } else if (initialSeq > this.lastAppliedSeq) {
      this.lastAppliedSeq = initialSeq;
    }

    const token = this.getAccessToken();
    if (!token) {
      this.startFallbackPolling();
      return;
    }

    if (!this.socket) {
      this.socket = io(`${this.baseOrigin}/rides`, {
        transports: ['websocket'],
        // Resolve the token at each handshake/reconnect so refreshed tokens work.
        auth: (cb: (data: Record<string, unknown>) => void) =>
          cb({ token: this.getAccessToken() ?? '' }),
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 15000,
      });

      this.socket.on('connect', () => {
        this.stopFallbackPolling();
        this.callbacks.onConnectionChange?.('live');
        if (this.activeRideId) {
          this.socket?.emit('ride:subscribe', {
            rideId: this.activeRideId,
            lastSeq: this.lastAppliedSeq,
          });
        }
      });

      this.socket.on('disconnect', () => {
        this.callbacks.onConnectionChange?.('reconnecting');
        this.startFallbackPolling();
      });

      this.socket.on('connect_error', () => {
        this.callbacks.onConnectionChange?.('reconnecting');
        this.startFallbackPolling();
      });

      this.socket.on('ride:event', (event: RideRealtimeEnvelope) => {
        this.handleEvent(event);
      });

      this.socket.on('driver:location', (event: RideRealtimeEnvelope) => {
        this.callbacks.onDriverLocation(event);
      });
    } else if (this.socket.connected) {
      this.socket.emit('ride:subscribe', {
        rideId,
        lastSeq: this.lastAppliedSeq,
      });
    }
  }

  private handleEvent(event: RideRealtimeEnvelope): void {
    if (!event?.type) return;
    if (EPHEMERAL_LOCATION_EVENTS.has(event.type)) {
      this.callbacks.onDriverLocation(event);
      return;
    }
    if (typeof event.seq === 'number' && Number.isFinite(event.seq)) {
      if (event.seq <= this.lastAppliedSeq) return;
      if (this.lastAppliedSeq > 0 && event.seq > this.lastAppliedSeq + 1) {
        this.callbacks.onGapDetected(event.rideId || this.activeRideId || '');
        return;
      }
      this.lastAppliedSeq = event.seq;
    }
    this.callbacks.onLifecycleEvent(event);
  }

  private startFallbackPolling(): void {
    if (!this.pollSnapshot || !this.activeRideId || this.pollTimer) return;
    const schedule = () => {
      const base = Math.min(15000, 3500 * Math.pow(1.4, this.pollAttempts));
      const jitter = base * (0.85 + Math.random() * 0.3);
      this.pollTimer = setTimeout(async () => {
        this.pollTimer = null;
        if (!this.activeRideId || this.socket?.connected) return;
        try {
          await this.pollSnapshot?.(this.activeRideId);
          this.pollAttempts = 0;
        } catch {
          this.pollAttempts = Math.min(6, this.pollAttempts + 1);
        }
        schedule();
      }, jitter);
    };
    schedule();
  }

  private stopFallbackPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.pollAttempts = 0;
  }

  disconnect(): void {
    this.stopFallbackPolling();
    if (this.socket && this.activeRideId) {
      this.socket.emit('ride:unsubscribe', { rideId: this.activeRideId });
    }
    this.socket?.disconnect();
    this.socket = null;
    this.activeRideId = null;
    this.lastAppliedSeq = 0;
  }
}
