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

export interface CaptainRealtimeCallbacks {
  onLifecycleEvent: (event: RideRealtimeEnvelope) => void;
  onGapDetected: (rideId: string) => void;
  onConnectionChange?: (status: 'live' | 'reconnecting' | 'offline') => void;
}

export class CaptainRealtimeClient {
  private socket: Socket | null = null;
  private activeRideId: string | null = null;
  private lastAppliedSeq = 0;
  private connectErrorCount = 0;

  constructor(
    private readonly baseOrigin: string,
    private readonly getAccessToken: () => string | null,
    private readonly callbacks: CaptainRealtimeCallbacks,
  ) {}

  syncFromSnapshotSeq(seq: number | undefined): void {
    if (typeof seq === 'number' && Number.isFinite(seq) && seq > this.lastAppliedSeq) {
      this.lastAppliedSeq = seq;
    }
  }

  connectAndSubscribe(rideId: string, initialSeq = 0): void {
    if (this.activeRideId !== rideId) {
      this.lastAppliedSeq = initialSeq;
      this.activeRideId = rideId;
    }
    const token = this.getAccessToken();
    if (!token) return;

    if (!this.socket) {
      this.socket = io(`${this.baseOrigin}/rides`, {
        transports: ['websocket'],
        auth: (cb: (data: Record<string, unknown>) => void) =>
          cb({ token: this.getAccessToken() ?? '' }),
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 15000,
      });

      this.socket.on('connect', () => {
        this.connectErrorCount = 0;
        this.callbacks.onConnectionChange?.('live');
        if (this.activeRideId) {
          this.socket?.emit('ride:subscribe', {
            rideId: this.activeRideId,
            lastSeq: this.lastAppliedSeq,
          });
        }
      });

      this.socket.on('connect_error', () => {
        this.connectErrorCount += 1;
        this.callbacks.onConnectionChange?.(this.connectErrorCount >= 3 ? 'offline' : 'reconnecting');
      });

      this.socket.on('disconnect', () => {
        this.callbacks.onConnectionChange?.('reconnecting');
      });

      this.socket.on('ride:event', (event: RideRealtimeEnvelope) => {
        if (!event?.type || EPHEMERAL_LOCATION_EVENTS.has(event.type)) return;
        if (typeof event.seq === 'number' && Number.isFinite(event.seq)) {
          if (event.seq <= this.lastAppliedSeq) return;
          if (this.lastAppliedSeq > 0 && event.seq > this.lastAppliedSeq + 1) {
            this.callbacks.onGapDetected(event.rideId || this.activeRideId || '');
            return;
          }
          this.lastAppliedSeq = event.seq;
        }
        this.callbacks.onLifecycleEvent(event);
      });
    } else if (this.socket.connected) {
      this.socket.emit('ride:subscribe', { rideId, lastSeq: this.lastAppliedSeq });
    }
  }

  disconnect(): void {
    if (this.socket && this.activeRideId) {
      this.socket.emit('ride:unsubscribe', { rideId: this.activeRideId });
    }
    this.socket?.disconnect();
    this.socket = null;
    this.activeRideId = null;
    this.lastAppliedSeq = 0;
  }
}
