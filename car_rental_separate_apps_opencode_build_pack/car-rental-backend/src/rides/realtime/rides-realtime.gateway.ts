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
import { RealtimeMetricsService } from '../../common/metrics/realtime-metrics.service';
import { DeliveryMetricsService } from '../../delivery/observability/delivery-metrics.service';
import { RidesRealtimeAuthError, RidesRealtimeAuthService } from './rides-realtime-auth.service';
import { RidesRealtimePubSubService } from './rides-realtime-pubsub.service';
import {
  captainRealtimeChannel,
  customerRealtimeChannel,
  parseRideRealtimeRideMessage,
  parseRideRealtimeSubjectMessage,
  parseRideRealtimeZoneMessage,
  rideRealtimeChannel,
  rideZoneRoom,
  resolveRidesRealtimePubSubPolicy,
  subjectRealtimeRoom,
  zoneRealtimeChannel,
  type RideRealtimeRideMessage,
  type RideRealtimeSubjectMessage,
  type RideRealtimeZoneMessage,
  type RidesRealtimePubSubMessage,
} from './rides-realtime-pubsub.rules';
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

interface ZoneSubscription {
  room: string;
  zoneId: string;
  companyId: string;
}

interface SubjectSubscription {
  room: string;
  role: 'captain' | 'customer';
  subjectId: string;
  companyId: string;
}

interface RoomChannelState {
  channel: string;
  off: () => Promise<void>;
}

/**
 * Local Rides realtime WebSocket gateway (Phase 7.4, scaled in Phase 8.3).
 *
 * Namespace `/rides`; JWT handshake auth (rider/customer/staff) and
 * ride-scoped share tracking tokens. Clients subscribe to `ride:{rideId}` with
 * `lastSeq` for replay/resume from persisted `ride.events`. Once subscribed,
 * each gateway pod joins the ride's Redis Pub/Sub channel and delivers live
 * sequenced envelopes only to local sockets (each socket receives an event once
 * across pods). Persisted event polling remains the fallback when Pub/Sub is
 * disabled/unavailable and fills any sequence gap detected from a live event.
 * Ops/admin principals may also subscribe to tenant-scoped `zone:{zoneId}` for
 * live zone ride events.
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
  private readonly zoneSubscriptions = new Map<string, Map<string, ZoneSubscription>>();
  private readonly subjectSubscriptions = new Map<string, Map<string, SubjectSubscription>>();
  private readonly roomSockets = new Map<string, Set<string>>();
  private readonly rideRooms = new Set<string>();
  private readonly roomChannels = new Map<string, RoomChannelState>();
  private readonly roomChannelPending = new Map<string, Promise<void>>();
  private readonly pollingRooms = new Set<string>();
  private readonly timing: RidesRealtimeTiming;
  private readonly fallbackPollIntervalMs: number;
  private pollTimer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(
    private readonly auth: RidesRealtimeAuthService,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @Optional() timing?: RidesRealtimeTiming,
    @Optional() private readonly pubsub?: RidesRealtimePubSubService,
    @Optional() private readonly realtimeMetrics?: RealtimeMetricsService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {
    this.timing = timing ?? resolveRidesRealtimeTiming(process.env);
    this.fallbackPollIntervalMs = resolveRidesRealtimePubSubPolicy(
      process.env,
    ).fallbackPollIntervalMs;
  }

  onModuleInit(): void {
    this.ensurePolling();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    const offs = [...this.roomChannels.values()].map((entry) => entry.off());
    this.roomChannels.clear();
    this.roomChannelPending.clear();
    await Promise.allSettled(offs);
    this.localSockets.clear();
    this.subscriptions.clear();
    this.zoneSubscriptions.clear();
    this.subjectSubscriptions.clear();
    this.roomSockets.clear();
    this.rideRooms.clear();
    this.pollingRooms.clear();
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    // With Redis Pub/Sub ready the periodic sweep is only a safety net; when
    // Redis is absent it is the primary cross-instance live mechanism.
    const interval = this.pubsub?.isReady?.()
      ? this.fallbackPollIntervalMs
      : this.timing.pollIntervalMs;
    this.pollTimer = setInterval(() => {
      void this.pollSubscriptions().catch(() => undefined);
    }, interval);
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

  private indexRoom(socketId: string, room: string): void {
    if (!socketId || !room) return;
    let members = this.roomSockets.get(room);
    if (!members) {
      members = new Set<string>();
      this.roomSockets.set(room, members);
    }
    members.add(socketId);
  }

  private unindexRoom(socketId: string, room: string): void {
    const members = this.roomSockets.get(room);
    if (!members) return;
    members.delete(socketId);
    if (members.size === 0) this.roomSockets.delete(room);
  }

  private async subscribeRoomChannel(room: string, channel: string): Promise<void> {
    if (!this.pubsub) return;
    if (typeof this.pubsub.isEnabled === 'function' && !this.pubsub.isEnabled()) return;
    if (this.roomChannels.has(room)) return;
    const pending = this.roomChannelPending.get(room);
    if (pending) {
      await pending;
      return;
    }
    const job = (async () => {
      const pubsub = this.pubsub;
      if (!pubsub) return;
      let off: () => Promise<void>;
      try {
        off = await pubsub.subscribe(channel, (message) =>
          this.handlePubSubMessage(room, message),
        );
      } catch (error: any) {
        this.logger.warn(
          `rides realtime subscribe failed for ${room}: ${error?.message || error}; polling fallback remains active`,
        );
        return;
      }
      if (!this.roomSockets.has(room) || this.roomChannels.has(room)) {
        await off().catch(() => undefined);
        return;
      }
      this.roomChannels.set(room, { channel, off });
    })();
    this.roomChannelPending.set(room, job);
    try {
      await job;
    } finally {
      this.roomChannelPending.delete(room);
    }
  }

  private async releaseRoomIfEmpty(room: string): Promise<void> {
    if ((this.roomSockets.get(room)?.size ?? 0) > 0) return;
    this.rideRooms.delete(room);
    const entry = this.roomChannels.get(room);
    if (!entry) return;
    this.roomChannels.delete(room);
    await entry.off().catch(() => undefined);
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
    this.zoneSubscriptions.set(client.id, new Map());
    this.subjectSubscriptions.set(client.id, new Map());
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
        fallbackPollIntervalMs: this.fallbackPollIntervalMs,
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
      RIDE_REALTIME_EVENTS.zoneSubscribe,
      guarded((payload: any, ack: any) => this.handleZoneSubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.zoneUnsubscribe,
      guarded((payload: any, ack: any) => this.handleZoneUnsubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.ridePing,
      guarded((payload: any, ack: any) => this.handleRidePing(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.subjectSubscribe,
      guarded((payload: any, ack: any) => this.handleSubjectSubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.subjectUnsubscribe,
      guarded((payload: any, ack: any) => this.handleSubjectUnsubscribe(client, payload, ack)),
    );
    client.on(
      RIDE_REALTIME_EVENTS.realtimeAck,
      guarded((payload: any) => this.handleRealtimeAck(client, payload)),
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
    const zoneSubs = this.zoneSubscriptions.get(client.id) ?? new Map<string, ZoneSubscription>();
    this.zoneSubscriptions.set(client.id, zoneSubs);
    const room = rideRoom(rideId);
    let sub = subs.get(room);
    if (!sub) {
      if (subs.size + zoneSubs.size >= RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET) {
        return this.deny(client, ack, 'TOO_MANY_SUBSCRIPTIONS', 'Too many ride subscriptions on this socket', {
          rideId,
        });
      }
      if (typeof (client as any).join === 'function') await (client as any).join(room);
      sub = {
        room,
        rideId,
        companyId: principal.companyId,
        lastSeq: cursor,
      };
      subs.set(room, sub);
      this.indexRoom(client.id, room);
    } else if (typeof (client as any).join === 'function') {
      await (client as any).join(room);
    }
    if (sub !== undefined && subs.get(room) === sub) {
      // A repeated subscribe explicitly resumes from the supplied cursor.
      sub.lastSeq = cursor;
    }
    this.rideRooms.add(room);
    await this.subscribeRoomChannel(room, rideRealtimeChannel(principal.companyId, rideId));

    const filtered = filterRideRealtimeEvents({
      events: Array.isArray(ride.events) ? ride.events : [],
      lastSeq: sub.lastSeq,
      limit: RIDE_REALTIME_REPLAY_LIMIT,
      maxSeq: Number(ride.eventSequence ?? 0) || 0,
    });
    const envelopes: RideRealtimeEnvelope[] = [];
    for (const event of filtered.events) {
      const envelope = toRideRealtimeEnvelope(rideId, event);
      if (!envelope) continue;
      envelopes.push(envelope);
    }
    envelopes.sort((a, b) => a.seq - b.seq);
    let replayed = 0;
    for (const envelope of envelopes) {
      if (envelope.seq <= sub.lastSeq) continue;
      try {
        client.emit(RIDE_REALTIME_EVENTS.rideEvent, envelope);
        sub.lastSeq = Math.max(sub.lastSeq, envelope.seq);
        replayed += 1;
      } catch {
        /* isolate emit failure; next poll retries */
      }
    }
    const latestSeq = Math.max(
      sub.lastSeq,
      Number(filtered.nextSeq) || 0,
      Number(ride.eventSequence) || 0,
      envelopes.length ? envelopes[envelopes.length - 1].seq : 0,
    );
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomJoined, {
      ok: true,
      room,
      rideId,
      resume: true,
      fromSeq: cursor,
      replayed,
      latestSeq,
      earliestSeq: envelopes.length ? envelopes[0].seq : null,
      hasGap: replayed > 0 && envelopes[0].seq > cursor + 1,
      hasMore: filtered.hasMore === true,
      pollIntervalMs: this.timing.pollIntervalMs,
      fallbackPollIntervalMs: this.fallbackPollIntervalMs,
      transports: this.pubsub?.isReady?.() ? ['websocket', 'redis-pubsub', 'poll'] : ['websocket', 'poll'],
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
    this.unindexRoom(client.id, room);
    if (typeof (client as any).leave === 'function') await (client as any).leave(room);
    await this.releaseRoomIfEmpty(room);
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomLeft, {
      ok: true,
      room,
      rideId,
    });
  }

  async handleZoneSubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled)) {
      return this.deny(client, ack, 'RIDES_DISABLED', 'Local rides are disabled');
    }
    if (principal.role !== 'admin' && principal.role !== 'support') {
      return this.deny(client, ack, 'ZONE_FORBIDDEN', 'Zone subscriptions require ops access');
    }
    const zoneId = String((payload as any)?.zoneId ?? '').trim();
    let room: string;
    try {
      room = rideZoneRoom(zoneId);
    } catch {
      return this.deny(client, ack, 'INVALID_ZONE_ID', 'zoneId is required and must be valid');
    }
    const subs = this.subscriptions.get(client.id) ?? new Map<string, RideSubscription>();
    const zoneSubs = this.zoneSubscriptions.get(client.id) ?? new Map<string, ZoneSubscription>();
    this.zoneSubscriptions.set(client.id, zoneSubs);
    if (!zoneSubs.has(room) && subs.size + zoneSubs.size >= RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET) {
      return this.deny(client, ack, 'TOO_MANY_SUBSCRIPTIONS', 'Too many ride subscriptions on this socket', {
        zoneId,
      });
    }
    if (typeof (client as any).join === 'function') await (client as any).join(room);
    zoneSubs.set(room, { room, zoneId, companyId: principal.companyId });
    this.indexRoom(client.id, room);
    await this.subscribeRoomChannel(room, zoneRealtimeChannel(principal.companyId, zoneId));
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomJoined, {
      ok: true,
      kind: 'zone',
      room,
      zoneId,
      resume: false,
      liveOnly: true,
      latestSeq: 0,
      transports: this.pubsub?.isReady?.() ? ['websocket', 'redis-pubsub'] : ['websocket', 'poll'],
      serverTime: new Date().toISOString(),
    });
  }

  async handleZoneUnsubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const zoneId = String((payload as any)?.zoneId ?? '').trim();
    let room: string;
    try {
      room = rideZoneRoom(zoneId);
    } catch {
      return this.deny(client, ack, 'INVALID_ZONE_ID', 'zoneId is required and must be valid');
    }
    this.zoneSubscriptions.get(client.id)?.delete(room);
    this.unindexRoom(client.id, room);
    if (typeof (client as any).leave === 'function') await (client as any).leave(room);
    await this.releaseRoomIfEmpty(room);
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomLeft, {
      ok: true,
      kind: 'zone',
      room,
      zoneId,
    });
  }

  /**
   * Subscribe this authenticated socket to its own subject room
   * (`captain:{riderId}` or `customer:{customerId}`). Admins/staff are
   * rejected — subject rooms are strictly token-subject scoped.
   */
  async handleSubjectSubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled)) {
      return this.deny(client, ack, 'RIDES_DISABLED', 'Local rides are disabled');
    }
    let role: 'captain' | 'customer';
    let subjectId: string;
    let channel: string;
    if (principal.role === 'rider' && principal.riderId) {
      role = 'captain';
      subjectId = principal.riderId;
      channel = captainRealtimeChannel(principal.companyId, subjectId);
    } else if (principal.role === 'customer' && principal.customerId) {
      role = 'customer';
      subjectId = principal.customerId;
      channel = customerRealtimeChannel(principal.companyId, subjectId);
    } else {
      return this.deny(client, ack, 'SUBJECT_FORBIDDEN', 'Subject room requires a pilot or customer token');
    }
    const room = subjectRealtimeRoom(role, subjectId);
    const requestedRole = String((payload as any)?.role ?? '').trim().toLowerCase();
    const requestedRoom = String((payload as any)?.room ?? '').trim();
    if ((requestedRole && requestedRole !== role) || (requestedRoom && requestedRoom !== room)) {
      return this.deny(client, ack, 'SUBJECT_FORBIDDEN', 'Subject room is bound to the token subject');
    }
    const subs =
      this.subjectSubscriptions.get(client.id) ?? new Map<string, SubjectSubscription>();
    this.subjectSubscriptions.set(client.id, subs);
    if (typeof (client as any).join === 'function') await (client as any).join(room);
    subs.set(room, { room, role, subjectId, companyId: principal.companyId });
    this.indexRoom(client.id, room);
    await this.subscribeRoomChannel(room, channel);
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomJoined, {
      ok: true,
      kind: 'subject',
      role,
      room,
      liveOnly: true,
      latestSeq: 0,
      pollIntervalMs: this.timing.pollIntervalMs,
      transports: this.pubsub?.isReady?.() ? ['websocket', 'redis-pubsub'] : ['websocket'],
      serverTime: new Date().toISOString(),
    });
  }

  async handleSubjectUnsubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const subs = this.subjectSubscriptions.get(client.id);
    if (!subs || subs.size === 0) {
      return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomLeft, {
        ok: true,
        kind: 'subject',
        room: null,
      });
    }
    const requestedRoom = String((payload as any)?.room ?? '').trim();
    const rooms = requestedRoom ? [requestedRoom] : [...subs.keys()];
    for (const room of rooms) {
      if (!subs.has(room)) continue;
      subs.delete(room);
      this.unindexRoom(client.id, room);
      if (typeof (client as any).leave === 'function') await (client as any).leave(room);
      await this.releaseRoomIfEmpty(room);
    }
    return this.respond(client, ack, RIDE_REALTIME_EVENTS.roomLeft, {
      ok: true,
      kind: 'subject',
      ...(requestedRoom ? { room: requestedRoom } : {}),
    });
  }

  handleRealtimeAck(
    _client: Socket,
    payload: Record<string, any> = {},
  ): Record<string, any> {
    this.realtimeMetrics?.recordAck(payload || {});
    return { ok: true };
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

  private async handlePubSubMessage(
    room: string,
    message: RidesRealtimePubSubMessage,
  ): Promise<void> {
    if (message.kind === 'ride_event') {
      const rideMessage = parseRideRealtimeRideMessage(message);
      if (!rideMessage || rideMessage.room !== room) return;
      await this.handleRideChannelMessage(rideMessage);
      return;
    }
    if (message.kind === 'subject_event') {
      const subjectMessage = parseRideRealtimeSubjectMessage(message);
      if (!subjectMessage || subjectMessage.room !== room) return;
      this.handleSubjectChannelMessage(subjectMessage);
      return;
    }
    const zoneMessage = parseRideRealtimeZoneMessage(message);
    if (!zoneMessage || zoneMessage.room !== room) return;
    this.handleZoneChannelMessage(zoneMessage);
  }

  private async handleRideChannelMessage(message: RideRealtimeRideMessage): Promise<void> {
    const room = message.room;
    const members = [...(this.roomSockets.get(room) ?? [])];
    for (const socketId of members) {
      const sub = this.subscriptions.get(socketId)?.get(room);
      if (!sub || sub.companyId !== message.companyId || sub.rideId !== message.rideId) continue;
      const envelope = message.envelope;
      if (envelope.seq <= sub.lastSeq) continue;
      if (envelope.seq > sub.lastSeq + 1) {
        // Missing one or more sequences: persisted `ride.events` is
        // authoritative, so replay the room once in ascending seq order.
        await this.pollRoom(room);
        return;
      }
      const client = this.localSockets.get(socketId);
      if (!client || (client as any).connected === false) continue;
      try {
        client.emit(RIDE_REALTIME_EVENTS.rideEvent, envelope);
        sub.lastSeq = envelope.seq;
      } catch {
        /* next poll/replay recovers this socket */
      }
    }
  }

  private handleZoneChannelMessage(message: RideRealtimeZoneMessage): void {
    const payload = {
      v: 1,
      kind: 'zone_ride_event' as const,
      companyId: message.companyId,
      zoneId: message.zoneId,
      room: message.room,
      rideId: message.rideId,
      envelope: message.envelope,
      ts: message.envelope.ts,
    };
    for (const socketId of [...(this.roomSockets.get(message.room) ?? [])]) {
      const zoneSub = this.zoneSubscriptions.get(socketId)?.get(message.room);
      if (!zoneSub || zoneSub.companyId !== message.companyId || zoneSub.zoneId !== message.zoneId) {
        continue;
      }
      const client = this.localSockets.get(socketId);
      if (!client || (client as any).connected === false) continue;
      try {
        client.emit(RIDE_REALTIME_EVENTS.zoneEvent, payload);
      } catch {
        /* isolate emit failure */
      }
    }
  }

  private handleSubjectChannelMessage(message: RideRealtimeSubjectMessage): void {
    const emittedAt = Date.now();
    const publishedAt = new Date(message.ts).getTime();
    const latencyMs = Number.isFinite(publishedAt) ? Math.max(0, emittedAt - publishedAt) : 0;
    for (const socketId of [...(this.roomSockets.get(message.room) ?? [])]) {
      const sub = this.subjectSubscriptions.get(socketId)?.get(message.room);
      if (
        !sub ||
        sub.companyId !== message.companyId ||
        sub.role !== message.role ||
        sub.subjectId !== message.subjectId
      ) {
        continue;
      }
      const client = this.localSockets.get(socketId);
      if (!client || (client as any).connected === false) continue;
      try {
        client.emit(message.event, {
          ...message.data,
          v: 1,
          event: message.event,
          room: message.room,
          companyId: message.companyId,
          ts: message.ts,
        });
        this.realtimeMetrics?.recordEmit();
        this.deliveryMetrics?.inc('rewards_socket_events_total', {
          audience: message.role,
          event: message.event,
          result: 'emitted',
        });
        this.deliveryMetrics?.observe(
          'rewards_socket_delivery_latency_ms',
          latencyMs,
          { audience: message.role, event: message.event },
        );
      } catch {
        this.deliveryMetrics?.inc('rewards_socket_events_total', {
          audience: message.role,
          event: message.event,
          result: 'failed',
        });
      }
    }
  }

  /** Replay persisted events for one ride room from each subscriber's cursor. */
  async pollRoom(room: string): Promise<number> {
    if (this.pollingRooms.has(room)) return 0;
    this.pollingRooms.add(room);
    let emitted = 0;
    try {
      const members = [...(this.roomSockets.get(room) ?? [])];
      if (members.length === 0) return 0;
      let rideId = '';
      let companyId = '';
      for (const socketId of members) {
        const sub = this.subscriptions.get(socketId)?.get(room);
        if (sub) {
          rideId = sub.rideId;
          companyId = sub.companyId;
          break;
        }
      }
      if (!rideId || !companyId) return 0;
      const ride = await findOneLean(this.rides, { companyId, rideId });
      if (!ride) return 0;
      for (const socketId of members) {
        const sub = this.subscriptions.get(socketId)?.get(room);
        const client = this.localSockets.get(socketId);
        if (!sub || !client || (client as any).connected === false) continue;
        const filtered = filterRideRealtimeEvents({
          events: Array.isArray(ride.events) ? ride.events : [],
          lastSeq: sub.lastSeq,
          limit: RIDE_REALTIME_REPLAY_LIMIT,
          maxSeq: Number(ride.eventSequence ?? 0) || 0,
        });
        for (const event of filtered.events) {
          const envelope = toRideRealtimeEnvelope(sub.rideId, event);
          if (!envelope || envelope.seq <= sub.lastSeq) continue;
          try {
            client.emit(RIDE_REALTIME_EVENTS.rideEvent, envelope);
            sub.lastSeq = envelope.seq;
            emitted += 1;
          } catch {
            break;
          }
        }
      }
    } catch {
      /* one ride lookup failure must not stall other rooms/subscriptions */
    } finally {
      this.pollingRooms.delete(room);
    }
    return emitted;
  }

  /** Poll persisted ride events for subscribed ride rooms (fallback/safety net). */
  async pollSubscriptions(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    let emitted = 0;
    try {
      for (const room of [...this.rideRooms]) {
        emitted += await this.pollRoom(room);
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
    const rideSubs = this.subscriptions.get(id);
    const zoneSubs = this.zoneSubscriptions.get(id);
    const subjectSubs = this.subjectSubscriptions.get(id);
    const rooms = new Set<string>([
      ...(rideSubs ? rideSubs.keys() : []),
      ...(zoneSubs ? zoneSubs.keys() : []),
      ...(subjectSubs ? subjectSubs.keys() : []),
    ]);
    this.subscriptions.delete(id);
    this.zoneSubscriptions.delete(id);
    this.subjectSubscriptions.delete(id);
    for (const room of rooms) {
      this.unindexRoom(id, room);
      void this.releaseRoomIfEmpty(room);
    }
  }

  // ---- diagnostics / test seams -------------------------------------------

  getSocketCount(): number {
    return this.localSockets.size;
  }

  getRoomMemberCount(room: string): number {
    return this.roomSockets.get(room)?.size ?? 0;
  }

  getActiveChannelCount(): number {
    return this.roomChannels.size;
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
