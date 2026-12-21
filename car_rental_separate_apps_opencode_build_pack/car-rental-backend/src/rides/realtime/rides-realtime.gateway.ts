import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model } from 'mongoose';
import { Socket } from 'socket.io';
import { accessTokenFromCookie } from '../../auth/auth-cookies';
import { allowedCorsOrigins, isCorsOriginAllowed } from '../../common/security/cors-origin';
import { RideAssignment, RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { Ride, RideDocument } from '../rides/schemas/ride.schema';
import { findOneLean } from '../rides/ride-store.utils';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import { filterRideRealtimeEvents } from '../trip/ride-trip.rules';
import { RidesRealtimeAuthError, RidesRealtimeAuthService } from './rides-realtime-auth.service';
import {
  RIDE_REALTIME_EVENTS,
  RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET,
  RIDE_REALTIME_NAMESPACE,
  RIDE_REALTIME_REPLAY_LIMIT,
  parseRideRealtimeRoom,
  parseRidesRealtimeCursor,
  resolveRidesRealtimeTiming,
  rideRoom,
  toRideRealtimeEnvelope,
  type RideRealtimeEnvelope,
  type RideRealtimePrincipal,
  type RidesRealtimeTiming,
} from './rides-realtime.types';

function socketOriginAllowed(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  if (!origin) return callback(null, true);
  const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const allowed = allowedCorsOrigins({
    webUrl: process.env.WEB_URL || '',
    extraOrigins: process.env.CORS_EXTRA_ORIGINS || '',
    isProduction,
  });
  callback(null, isCorsOriginAllowed(origin, allowed, isProduction));
}

function stripBearer(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^bearer\s+/i.test(trimmed) ? trimmed.replace(/^bearer\s+/i, '').trim() : trimmed;
}

interface RideSubscription {
  room: string;
  rideId: string;
  companyId: string;
  lastSeq: number;
}

/**
 * Local Rides realtime WebSocket gateway (Phase 7.4).
 *
 * Namespace `/rides`; JWT handshake auth (rider/customer/staff) and
 * ride-scoped share tracking tokens. Clients subscribe to `ride:{rideId}` with
 * `lastSeq` for replay/resume from persisted `ride.events` (no separate replay
 * buffer required). Live updates are polled from the same persisted event log
 * per subscribed ride so any gateway instance can serve a reconnect without
 * sticky sessions; P8.3 replaces polling with Redis cluster pub/sub channels.
 */
@WebSocketGateway({
  cors: { origin: socketOriginAllowed, credentials: true },
  namespace: RIDE_REALTIME_NAMESPACE,
})
@Injectable()
export class RidesRealtimeGateway
  implements OnModuleInit, OnModuleDestroy, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server: any;
  private readonly logger = new Logger(RidesRealtimeGateway.name);
  private readonly localSockets = new Map<string, Socket>();
  private readonly subscriptions = new Map<string, Map<string, RideSubscription>>();
  private readonly timing: RidesRealtimeTiming;
  private pollTimer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(
    private readonly auth: RidesRealtimeAuthService,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @Optional() timing?: RidesRealtimeTiming,
  ) {
    this.timing = timing ?? resolveRidesRealtimeTiming(process.env);
  }

  onModuleInit(): void {
    this.ensurePolling();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    this.localSockets.clear();
    this.subscriptions.clear();
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollSubscriptions().catch(() => undefined);
    }, this.timing.pollIntervalMs);
    (this.pollTimer as any).unref?.();
  }

  private extractToken(client: any): string | undefined {
    const auth = client?.handshake?.auth ?? {};
    for (const key of ['token', 'accessToken', 'rideToken', 'trackingToken', 'authorization']) {
      const token = stripBearer(auth[key]);
      if (token) return token;
    }
    const headerToken = stripBearer(client?.handshake?.headers?.authorization);
    if (headerToken) return headerToken;
    const cookieToken = stripBearer(accessTokenFromCookie(client?.handshake as any));
    if (cookieToken) return cookieToken;
    return undefined;
  }

  private getPrincipal(client: any): RideRealtimePrincipal | null {
    return ((client?.data as any)?.rideRealtimePrincipal as RideRealtimePrincipal) ?? null;
  }

  private failConnection(client: any, code: string, message: string): void {
    try {
      client?.emit?.(RIDE_REALTIME_EVENTS.error, {
        ok: false,
        code,
        message,
        ts: new Date().toISOString(),
      });
    } catch {
      /* ignore */
    }
    try {
      client?.disconnect?.(true);
    } catch {
      /* ignore */
    }
  }

  async handleConnection(client: Socket): Promise<void> {
    if (!client) return;
    if (!(client as any).data || typeof (client as any).data !== 'object') (client as any).data = {};
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled)) {
      this.failConnection(client, 'RIDES_DISABLED', 'Local rides are disabled');
      return;
    }
    const token = this.extractToken(client);
    if (!token) {
      this.failConnection(client, 'AUTH_REQUIRED', 'Authentication token is required');
      return;
    }
    let principal: RideRealtimePrincipal;
    try {
      principal = await this.auth.authenticate(token);
    } catch (error: any) {
      const code = error instanceof RidesRealtimeAuthError ? error.code : 'AUTH_INVALID';
      this.failConnection(client, code, String(error?.message || 'Authentication failed'));
      return;
    }
    (client.data as any).rideRealtimePrincipal = principal;
    this.localSockets.set(client.id, client);
    this.subscriptions.set(client.id, new Map());
    this.attachEventHandlers(client);
    this.ensurePolling();
    try {
      client.emit(RIDE_REALTIME_EVENTS.ready, {
        ok: true,
        socketId: client.id,
        role: principal.role,
        companyId: principal.companyId,
        ...(principal.riderId ? { riderId: principal.riderId } : {}),
        ...(principal.customerId ? { customerId: principal.customerId } : {}),
        ...(principal.trackingRideId ? { trackingRideId: principal.trackingRideId } : {}),
        pollIntervalMs: this.timing.pollIntervalMs,
        serverTime: new Date().toISOString(),
      });
    } catch {
      /* ignore */
    }
  }

  private attachEventHandlers(client: any): void {
    if (typeof client?.on !== 'function') return;
    if ((client.data as any)?.rideRealtimeHandlersAttached) return;
    (client.data as any).rideRealtimeHandlersAttached = true;
    const guarded = (fn: (...args: any[]) => any) => (...args: any[]) => {
      try {
        const result = fn(...args);
        if (result && typeof result.then === 'function') {
          void result.catch((error: any) => {
            this.logger.warn(`rides realtime handler error: ${error?.message || error}`);
          });
        }
      } catch (error: any) {
        this.logger.warn(`rides realtime handler error: ${error?.message || error}`);
      }
    };
    client.on(
      RIDE_REALTIME_EVENTS.rideSubscribe,
      guarded((payload: any, ack: any) => this.handleRideSubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.rideUnsubscribe,
      guarded((payload: any, ack: any) => this.handleRideUnsubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.ridePing,
      guarded((payload: any, ack: any) => this.handleRidePing(client, payload, ack)),
    );
  }

  private respond(
    client: any,
    ack: any,
    event: string,
    payload: Record<string, any>,
  ): Record<string, any> {
    try {
      client?.emit?.(event, payload);
    } catch {
      /* ignore */
    }
    if (typeof ack === 'function') {
      try {
        ack(payload);
      } catch {
        /* ignore */
      }
    }
    return payload;
  }

  private deny(
    client: any,
    ack: any,
    code: string,
    message: string,
    extra: Record<string, any> = {},
  ): Record<string, any> {
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomError, {
      ok: false,
      code,
      message,
      ...extra,
    });
  }

  private async authorizeSubscribe(
    principal: RideRealtimePrincipal,
    ride: Record<string, any>,
    rideId: string,
    now: Date,
  ): Promise<boolean> {
    const companyId = String(ride.companyId ?? '');
    if (companyId !== principal.companyId) return false;
    if (principal.role === 'admin' || principal.role === 'support') return true;
    if (principal.role === 'customer') {
      if (principal.customerId && String(ride.customerId ?? '') === principal.customerId) return true;
      if (
        principal.userId &&
        (String(ride.customerUserId ?? '') === principal.userId ||
          String(ride.customerId ?? '') === principal.userId)
      ) {
        return true;
      }
      return false;
    }
    if (principal.role === 'rider') {
      if (String(ride.assignment?.riderId ?? '') === principal.riderId) return true;
      try {
        const active = await findOneLean(this.assignments, {
          companyId: principal.companyId,
          rideId,
          riderId: principal.riderId,
          isActive: true,
        });
        return Boolean(active);
      } catch {
        return false;
      }
    }
    if (principal.role === 'tracking') {
      if (!principal.trackingRideId || principal.trackingRideId !== rideId) return false;
      const share = ride.tracking?.share;
      if (!share || !share.tokenHash || share.revokedAt) return false;
      if (share.tokenHash !== principal.trackingTokenHash) return false;
      const expiry = share.expiresAt ? new Date(String(share.expiresAt)) : null;
      if (!expiry || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= now.getTime()) return false;
      return true;
    }
    return false;
  }

  async handleRideSubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled)) {
      return this.deny(client, ack, 'RIDES_DISABLED', 'Local rides are disabled');
    }
    const rideId = String((payload as any)?.rideId ?? '').trim();
    if (!rideId || rideId.length > 160) {
      return this.deny(client, ack, 'INVALID_RIDE_ID', 'rideId is required');
    }
    let cursor = 0;
    try {
      cursor = parseRidesRealtimeCursor((payload as any)?.lastSeq);
    } catch {
      return this.deny(client, ack, 'INVALID_LAST_SEQ', 'lastSeq must be a non-negative integer', {
        rideId,
      });
    }
    let ride: any;
    try {
      ride = await findOneLean(this.rides, { companyId: principal.companyId, rideId });
    } catch {
      return this.deny(client, ack, 'RIDE_LOOKUP_FAILED', 'Could not verify ride access', { rideId });
    }
    if (!ride) {
      return this.deny(client, ack, 'RIDE_NOT_FOUND', 'Ride not found', { rideId });
    }
    const allowed = await this.authorizeSubscribe(principal, ride, rideId, new Date());
    if (!allowed) {
      return this.deny(client, ack, 'RIDE_FORBIDDEN', 'Not authorized to subscribe to this ride', {
        rideId,
      });
    }
    const subs = this.subscriptions.get(client.id) ?? new Map<string, RideSubscription>();
    this.subscriptions.set(client.id, subs);
    const room = rideRoom(rideId);
    if (!subs.has(room) && subs.size >= RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET) {
      return this.deny(client, ack, 'TOO_MANY_SUBSCRIPTIONS', 'Too many ride subscriptions on this socket', {
        rideId,
      });
    }
    if (typeof (client as any).join === 'function') await (client as any).join(room);

    const filtered = filterRideRealtimeEvents({
      events: Array.isArray(ride.events) ? ride.events : [],
      lastSeq: cursor,
      limit: RIDE_REALTIME_REPLAY_LIMIT,
      maxSeq: Number(ride.eventSequence ?? 0) || 0,
    });
    const envelopes: RideRealtimeEnvelope[] = [];
    for (const event of filtered.events) {
      const envelope = toRideRealtimeEnvelope(rideId, event);
      if (envelope) envelopes.push(envelope);
    }
    envelopes.sort((a, b) => a.seq - b.seq);
    let deliveredSeq = cursor;
    for (const envelope of envelopes) {
      try {
        client.emit(RIDE_REALTIME_EVENTS.rideEvent, envelope);
        deliveredSeq = Math.max(deliveredSeq, envelope.seq);
      } catch {
        /* isolate emit failure */
      }
    }
    const latestSeq = Math.max(
      deliveredSeq,
      Number(filtered.nextSeq) || 0,
      Number(ride.eventSequence) || 0,
      envelopes.length ? envelopes[envelopes.length - 1].seq : 0,
    );
    subs.set(room, {
      room,
      rideId,
      companyId: principal.companyId,
      lastSeq: deliveredSeq,
    });
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomJoined, {
      ok: true,
      room,
      rideId,
      resume: true,
      fromSeq: cursor,
      replayed: envelopes.length,
      latestSeq,
      earliestSeq: envelopes.length ? envelopes[0].seq : null,
      hasGap: envelopes.length > 0 && envelopes[0].seq > cursor + 1,
      hasMore: filtered.hasMore === true,
      pollIntervalMs: this.timing.pollIntervalMs,
      serverTime: new Date().toISOString(),
    });
  }

  async handleRideUnsubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const rideId = String((payload as any)?.rideId ?? '').trim();
    if (!rideId || rideId.length > 160) {
      return this.deny(client, ack, 'INVALID_RIDE_ID', 'rideId is required');
    }
    const room = rideRoom(rideId);
    this.subscriptions.get(client.id)?.delete(room);
    if (typeof (client as any).leave === 'function') await (client as any).leave(room);
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomLeft, {
      ok: true,
      room,
      rideId,
    });
  }

  handleRidePing(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Record<string, any> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.ridePong, {
      ok: true,
      cursor: (() => {
        try {
          return parseRidesRealtimeCursor((payload as any)?.lastSeq);
        } catch {
          return null;
        }
      })(),
      serverTime: new Date().toISOString(),
    });
  }

  /** Poll persisted ride events for subscribed rooms and emit new envelopes. */
  async pollSubscriptions(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    let emitted = 0;
    try {
      for (const [socketId, subs] of [...this.subscriptions.entries()]) {
        const client = this.localSockets.get(socketId);
        if (!client || (client as any).connected === false) continue;
        for (const [room, sub] of [...subs.entries()]) {
          try {
            const ride = await findOneLean(this.rides, {
              companyId: sub.companyId,
              rideId: sub.rideId,
            });
            if (!ride) continue;
            const filtered = filterRideRealtimeEvents({
              events: Array.isArray(ride.events) ? ride.events : [],
              lastSeq: sub.lastSeq,
              limit: RIDE_REALTIME_REPLAY_LIMIT,
              maxSeq: Number(ride.eventSequence ?? 0) || 0,
            });
            for (const event of filtered.events) {
              const envelope = toRideRealtimeEnvelope(sub.rideId, event);
              if (!envelope || envelope.seq <= sub.lastSeq) continue;
              client.emit(RIDE_REALTIME_EVENTS.rideEvent, envelope);
              sub.lastSeq = envelope.seq;
              emitted += 1;
            }
            void room;
          } catch {
            /* one ride lookup failure must not stall other subscriptions */
          }
        }
      }
    } finally {
      this.polling = false;
    }
    return emitted;
  }

  handleDisconnect(client: Socket): void {
    const id = String(client?.id || '');
    if (!id) return;
    this.localSockets.delete(id);
    this.subscriptions.delete(id);
  }

  // ---- diagnostics / test seams -------------------------------------------

  getSocketCount(): number {
    return this.localSockets.size;
  }

  getSubscriptionSeq(socketId: string, rideId: string): number | null {
    const room = rideRoom(rideId);
    const sub = this.subscriptions.get(String(socketId))?.get(room);
    return sub ? sub.lastSeq : null;
  }

  parseRoom(room: unknown): { type: 'ride'; id: string } | null {
    return parseRideRealtimeRoom(room);
  }
}
