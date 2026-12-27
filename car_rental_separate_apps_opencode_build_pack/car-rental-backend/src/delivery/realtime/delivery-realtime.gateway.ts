import {
  BadRequestException,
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
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { Socket } from 'socket.io';
import { accessTokenFromCookie } from '../../auth/auth-cookies';
import { allowedCorsOrigins, isCorsOriginAllowed } from '../../common/security/cors-origin';
import { ServiceZone, ServiceZoneDocument } from '../admin/schemas/service-zone.schema';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryRealtimeAuthService } from './delivery-realtime-auth.service';
import { DeliveryRealtimeBufferService } from './delivery-realtime-buffer.service';
import { DeliveryPresenceService, type DeliveryPresenceRecord } from './delivery-presence.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryRealtimePubSubService } from './delivery-realtime-pubsub.service';
import { DeliveryRealtimeSequenceService } from './delivery-realtime-sequence.service';
import {
  DELIVERY_REALTIME_CHANNEL,
  DELIVERY_REALTIME_EVENTS,
  DELIVERY_REALTIME_NAMESPACE,
  canSubscribeToJob,
  canSubscribeToZone,
  jobRoom,
  parseDeliveryRealtimeCursor,
  parseDeliveryRoom,
  resolveDeliveryRealtimeTiming,
  riderRoom,
  zoneRoom,
  type DeliveryRealtimeEnvelope,
  type DeliveryRealtimePrincipal,
  type DeliveryRealtimeTiming,
} from './delivery-realtime.types';

function socketOriginAllowed(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  if (!origin) return callback(null, true);
  const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const allowed = allowedCorsOrigins({
    webUrl: process.env.WEB_URL || '',
    extraOrigins: process.env.CORS_EXTRA_ORIGINS || '',
    isProduction,
  });
  callback(null, isCorsOriginAllowed(origin, allowed, isProduction));
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function stripBearer(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^bearer\s+/i.test(trimmed) ? trimmed.replace(/^bearer\s+/i, '').trim() : trimmed;
}

/**
 * Delivery realtime WebSocket gateway foundation (Chunk 4.1, Plan 8.1-8.3).
 *
 * Namespace: /delivery
 * Auth: JWT handshake (handshake.auth.token/accessToken, Bearer header or
 * `wh_access` cookie); principals are rider / customer / admin / support.
 * Rooms: job:{jobId}, rider:{riderId}, zone:{zoneId}; room joins are authorized
 * against tenant-scoped delivery jobs / service zones and principal role.
 * Presence: 15s heartbeat expectation, 45s timeout sweep, disconnect detection.
 * Fan-out: events are sequenced per stream and published over the Redis
 * Pub/Sub adapter; each gateway instance delivers only to its local sockets so
 * a socket receives each event once across a multi-instance cluster.
 */
@WebSocketGateway({
  cors: { origin: socketOriginAllowed, credentials: true },
  namespace: DELIVERY_REALTIME_NAMESPACE,
})
export class DeliveryRealtimeGateway implements OnModuleInit, OnModuleDestroy, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: any;
  private readonly logger = new Logger(DeliveryRealtimeGateway.name);
  private readonly localSockets = new Map<string, Socket>();
  /** room -> local socket ids. Keeps fan-out O(room members), not O(all sockets). */
  private readonly roomSockets = new Map<string, Set<string>>();
  private readonly timing: DeliveryRealtimeTiming;
  private unsubscribePubSub?: () => Promise<void>;
  private heartbeatTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly auth: DeliveryRealtimeAuthService,
    private readonly sequences: DeliveryRealtimeSequenceService,
    private readonly pubsub: DeliveryRealtimePubSubService,
    private readonly presence: DeliveryPresenceService,
    private readonly buffer: DeliveryRealtimeBufferService,
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(ServiceZone.name) private readonly zonesModel: Model<ServiceZoneDocument>,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {
    this.timing = resolveDeliveryRealtimeTiming(process.env);
  }

  async onModuleInit(): Promise<void> {
    if (!this.unsubscribePubSub) {
      this.unsubscribePubSub = await this.pubsub.subscribe(
        DELIVERY_REALTIME_CHANNEL,
        (message) => this.handlePubSubMessage(message),
      );
    }
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        void this.sweepStalePresence().catch(() => undefined);
      }, this.timing.heartbeatIntervalMs);
      (this.heartbeatTimer as any).unref?.();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
    if (this.unsubscribePubSub) {
      try {
        await this.unsubscribePubSub();
      } catch {
        /* ignore */
      }
      this.unsubscribePubSub = undefined;
    }
  }

  private extractToken(client: any): string | undefined {
    const auth = client?.handshake?.auth ?? {};
    for (const key of ['token', 'accessToken', 'deliveryToken', 'authorization']) {
      const token = stripBearer(auth[key]);
      if (token) return token;
    }
    const headerToken = stripBearer(client?.handshake?.headers?.authorization);
    if (headerToken) return headerToken;
    const cookieToken = stripBearer(accessTokenFromCookie(client?.handshake as any));
    if (cookieToken) return cookieToken;
    return undefined;
  }

  private getPrincipal(client: any): DeliveryRealtimePrincipal | null {
    return ((client?.data as any)?.deliveryPrincipal as DeliveryRealtimePrincipal) ?? null;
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

  private unindexSocketRooms(socketId: string, rooms: Iterable<string>): void {
    for (const room of rooms) this.unindexRoom(socketId, room);
  }

  private failConnection(client: any, code: string, message: string): void {
    try {
      client?.emit?.(DELIVERY_REALTIME_EVENTS.error, {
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
    const token = this.extractToken(client);
    if (!token) {
      this.deliveryMetrics?.inc('delivery_ws_connections_total', { event: 'auth_failed' });
      this.failConnection(client, 'AUTH_REQUIRED', 'Authentication token is required');
      return;
    }
    let principal: DeliveryRealtimePrincipal;
    try {
      principal = await this.auth.authenticate(token);
    } catch (error: any) {
      this.deliveryMetrics?.inc('delivery_ws_connections_total', { event: 'auth_failed' });
      this.failConnection(
        client,
        String(error?.code || 'AUTH_INVALID'),
        String(error?.message || 'Authentication failed'),
      );
      return;
    }

    (client.data as any).deliveryPrincipal = principal;
    const autoRooms: string[] = [];
    if (principal.role === 'rider' && principal.riderId) {
      const room = riderRoom(principal.riderId);
      if (typeof (client as any).join === 'function') await (client as any).join(room);
      autoRooms.push(room);
    }
    this.localSockets.set(client.id, client);
    const now = new Date();
    this.presence.register({ socketId: client.id, principal, rooms: autoRooms, now });
    for (const room of autoRooms) this.indexRoom(client.id, room);
    this.attachEventHandlers(client);
    this.deliveryMetrics?.inc('delivery_ws_connections_total', { event: 'connected' });

    const ready = {
      ok: true,
      socketId: client.id,
      role: principal.role,
      companyId: principal.companyId,
      userId: principal.userId ?? null,
      riderId: principal.riderId ?? null,
      customerId: principal.customerId ?? null,
      trackingJobId: principal.trackingJobId ?? null,
      rooms: autoRooms,
      heartbeatIntervalMs: this.timing.heartbeatIntervalMs,
      presenceTimeoutMs: this.timing.presenceTimeoutMs,
      serverTime: now.toISOString(),
    };
    try {
      client.emit(DELIVERY_REALTIME_EVENTS.ready, ready);
    } catch {
      /* ignore */
    }
  }

  private attachEventHandlers(client: any): void {
    if (typeof client?.on !== 'function') return;
    if ((client.data as any)?.deliveryHandlersAttached) return;
    (client.data as any).deliveryHandlersAttached = true;
    const guarded = (fn: (...args: any[]) => any) => (...args: any[]) => {
      try {
        const result = fn(...args);
        if (result && typeof result.then === 'function') {
          void result.catch((error: any) => {
            this.logger.warn(`delivery realtime handler error: ${error?.message || error}`);
          });
        }
      } catch (error: any) {
        this.logger.warn(`delivery realtime handler error: ${error?.message || error}`);
      }
    };
    client.on(DELIVERY_REALTIME_EVENTS.jobSubscribe, guarded((payload: any, ack: any) => this.handleJobSubscribe(client, payload, ack)));
    client.on(DELIVERY_REALTIME_EVENTS.jobUnsubscribe, guarded((payload: any, ack: any) => this.handleJobUnsubscribe(client, payload, ack)));
    client.on(DELIVERY_REALTIME_EVENTS.zoneSubscribe, guarded((payload: any, ack: any) => this.handleZoneSubscribe(client, payload, ack)));
    client.on(DELIVERY_REALTIME_EVENTS.zoneUnsubscribe, guarded((payload: any, ack: any) => this.handleZoneUnsubscribe(client, payload, ack)));
    client.on(DELIVERY_REALTIME_EVENTS.presenceHeartbeat, guarded((payload: any, ack: any) => this.handlePresenceHeartbeat(client, payload, ack)));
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

  private deny(client: any, ack: any, code: string, message: string, extra: Record<string, any> = {}) {
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.roomError, {
      ok: false,
      code,
      message,
      ...extra,
    });
  }

  async handleJobSubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const jobId = String((payload as any)?.jobId ?? '').trim();
    if (!jobId || jobId.length > 120) {
      return this.deny(client, ack, 'INVALID_JOB_ID', 'jobId is required');
    }
    let job: any;
    try {
      job = plain(
        await this.jobsModel
          .findOne({ companyId: principal.companyId, jobId })
          .lean(),
      );
    } catch {
      return this.deny(client, ack, 'JOB_LOOKUP_FAILED', 'Could not verify job access', { jobId });
    }
    if (!job) {
      return this.deny(client, ack, 'JOB_NOT_FOUND', 'Delivery job not found', { jobId });
    }
    if (!job.assignment?.riderId) {
      try {
        const active: any = await this.assignments
          .findOne({ companyId: principal.companyId, jobId, isActive: true })
          .lean();
        if (active?.riderId) {
          job = { ...job, assignment: { ...(job.assignment ?? {}), riderId: String(active.riderId) } };
        }
      } catch {
        /* active-assignment fallback is additive; job snapshot remains source */
      }
    }
    if (!canSubscribeToJob(principal, job)) {
      return this.deny(client, ack, 'ROOM_FORBIDDEN', 'Not authorized to join this job room', { jobId });
    }
    const resumeRequested =
      Object.prototype.hasOwnProperty.call(payload ?? {}, 'lastSeq') ||
      (payload as any)?.resume === true;
    let resumeCursor = 0;
    if (resumeRequested) {
      try {
        resumeCursor = parseDeliveryRealtimeCursor((payload as any)?.lastSeq);
      } catch {
        return this.deny(client, ack, 'INVALID_LAST_SEQ', 'lastSeq must be a non-negative integer', {
          jobId,
        });
      }
    }
    const room = jobRoom(jobId);
    if (typeof (client as any).join === 'function') await (client as any).join(room);
    this.presence.addRoom(client.id, room);
    this.indexRoom(client.id, room);
    const ackPayload: Record<string, any> = { ok: true, room, jobId };
    if (resumeRequested) {
      const replay = await this.buffer.resume('job', jobId, resumeCursor);
      for (const envelope of replay.events) {
        try {
          client.emit(envelope.type, envelope);
        } catch {
          /* isolate emit failure */
        }
      }
      Object.assign(ackPayload, {
        resume: true,
        fromSeq: resumeCursor,
        replayed: replay.events.length,
        latestSeq: replay.latestSeq,
        earliestSeq: replay.earliestSeq,
        hasGap: replay.truncated,
      });
    }
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.roomJoined, ackPayload);
  }

  async handleJobUnsubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const jobId = String((payload as any)?.jobId ?? '').trim();
    if (!jobId) return this.deny(client, ack, 'INVALID_JOB_ID', 'jobId is required');
    const room = jobRoom(jobId);
    if (typeof (client as any).leave === 'function') await (client as any).leave(room);
    this.presence.removeRoom(client.id, room);
    this.unindexRoom(client.id, room);
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.roomLeft, { ok: true, room, jobId });
  }

  async handleZoneSubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    if (!canSubscribeToZone(principal)) {
      return this.deny(client, ack, 'ROOM_FORBIDDEN', 'Zone rooms are restricted to admin/support');
    }
    const zoneId = String((payload as any)?.zoneId ?? '').trim();
    if (!zoneId || zoneId.length > 120) {
      return this.deny(client, ack, 'INVALID_ZONE_ID', 'zoneId is required');
    }
    let zone: any;
    try {
      zone = plain(await this.zonesModel.findOne({ companyId: principal.companyId, zoneId }).lean());
    } catch {
      return this.deny(client, ack, 'ZONE_LOOKUP_FAILED', 'Could not verify zone access', { zoneId });
    }
    if (!zone) {
      return this.deny(client, ack, 'ZONE_NOT_FOUND', 'Service zone not found', { zoneId });
    }
    const room = zoneRoom(zoneId);
    if (typeof (client as any).join === 'function') await (client as any).join(room);
    this.presence.addRoom(client.id, room);
    this.indexRoom(client.id, room);
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.roomJoined, {
      ok: true,
      room,
      zoneId,
    });
  }

  async handleZoneUnsubscribe(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Promise<Record<string, any>> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    if (!canSubscribeToZone(principal)) {
      return this.deny(client, ack, 'ROOM_FORBIDDEN', 'Zone rooms are restricted to admin/support');
    }
    const zoneId = String((payload as any)?.zoneId ?? '').trim();
    if (!zoneId) return this.deny(client, ack, 'INVALID_ZONE_ID', 'zoneId is required');
    const room = zoneRoom(zoneId);
    if (typeof (client as any).leave === 'function') await (client as any).leave(room);
    this.presence.removeRoom(client.id, room);
    this.unindexRoom(client.id, room);
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.roomLeft, { ok: true, room, zoneId });
  }

  handlePresenceHeartbeat(
    client: Socket,
    payload: Record<string, any> = {},
    ack?: (result: any) => void,
  ): Record<string, any> {
    const principal = this.getPrincipal(client);
    if (!principal) return this.deny(client, ack, 'AUTH_REQUIRED', 'Socket is not authenticated');
    const now = new Date();
    const record = this.presence.heartbeat(client.id, now);
    if (!record) {
      return this.deny(client, ack, 'PRESENCE_NOT_REGISTERED', 'Socket presence is not registered');
    }
    let stalePacket = false;
    const seqRaw = Number((payload as any)?.seq);
    if (Number.isFinite(seqRaw)) {
      const previous = Number((client.data as any)?.deliveryPresenceSeq);
      if (Number.isFinite(previous) && seqRaw <= previous) {
        stalePacket = true;
      } else {
        (client.data as any).deliveryPresenceSeq = seqRaw;
      }
    }
    return this.respond(client, ack, DELIVERY_REALTIME_EVENTS.presenceAck, {
      ok: true,
      socketId: client.id,
      ts: now.toISOString(),
      lastHeartbeatAt: record.lastHeartbeatAt.toISOString(),
      nextHeartbeatMs: this.timing.heartbeatIntervalMs,
      presenceTimeoutMs: this.timing.presenceTimeoutMs,
      stalePacket,
      role: principal.role,
    });
  }

  private async notifyPresenceOffline(record: DeliveryPresenceRecord, reason: string): Promise<void> {
    const rooms = record.rooms.filter((room) => room.startsWith('job:') || room.startsWith('zone:'));
    if (rooms.length === 0) return;
    const principal = record.principal;
    if (principal.role !== 'rider') return;
    for (const room of rooms) {
      try {
        await this.publishToRoom(room, 'presence:offline', {
          socketId: record.socketId,
          riderId: principal.riderId ?? null,
          status: 'OFFLINE',
          reason,
          ts: new Date().toISOString(),
        });
      } catch {
        /* best-effort */
      }
    }
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const id = String(client?.id || '');
    if (!id) return;
    this.localSockets.delete(id);
    const record = this.presence.remove(id);
    if (record) this.unindexSocketRooms(id, record.rooms);
    if (!record) return;
    this.deliveryMetrics?.inc('delivery_ws_connections_total', { event: 'disconnected' });
    await this.notifyPresenceOffline(record, 'disconnect');
  }

  async sweepStalePresence(now: Date = new Date()): Promise<DeliveryPresenceRecord[]> {
    const stale = this.presence.sweepStale(now, this.timing.presenceTimeoutMs);
    for (const record of stale) {
      this.unindexSocketRooms(record.socketId, record.rooms);
      const socket = this.localSockets.get(record.socketId);
      if (socket) {
        try {
          socket.emit(DELIVERY_REALTIME_EVENTS.presenceTimeout, {
            ok: false,
            code: 'PRESENCE_TIMEOUT',
            socketId: record.socketId,
            lastHeartbeatAt: record.lastHeartbeatAt.toISOString(),
            ts: now.toISOString(),
          });
        } catch {
          /* ignore */
        }
        try {
          socket.disconnect(true);
        } catch {
          /* ignore */
        }
      }
      this.localSockets.delete(record.socketId);
      this.deliveryMetrics?.inc('delivery_ws_connections_total', { event: 'timeout' });
      await this.notifyPresenceOffline({ ...record, rooms: record.rooms }, 'heartbeat_timeout');
    }
    return stale;
  }

  private async handlePubSubMessage(message: any): Promise<void> {
    if (!message || typeof message !== 'object') return;
    const room = String(message.room || '').trim();
    const event = String(message.event || '').trim();
    const envelope = message.envelope;
    if (!room || !event || !envelope || typeof envelope !== 'object') return;
    if (envelope.room !== room || envelope.type !== event) return;
    this.deliverLocal(room, event, envelope);
  }

  private deliverLocal(room: string, event: string, envelope: DeliveryRealtimeEnvelope): void {
    const memberIds = this.roomSockets.get(room);
    if (memberIds) {
      for (const socketId of memberIds) {
        const socket = this.localSockets.get(socketId);
        if (!socket || (socket as any).connected === false) continue;
        try {
          socket.emit(event, envelope);
        } catch {
          /* isolate socket emit failures */
        }
      }
      return;
    }
    // Compatibility fallback for sockets joined outside gateway handlers
    // (custom transports/tests): membership is known only via socket.rooms
    // or presence, so scan local sockets once for this room.
    for (const socket of this.localSockets.values()) {
      if ((socket as any).connected === false) continue;
      let inRoom = false;
      const rooms = (socket as any).rooms;
      if (rooms && typeof rooms.has === 'function') inRoom = rooms.has(room);
      if (!inRoom) {
        const snapshot = this.presence.get(socket.id);
        inRoom = Boolean(snapshot?.rooms.includes(room));
      }
      if (!inRoom) continue;
      try {
        socket.emit(event, envelope);
      } catch {
        /* isolate socket emit failures */
      }
    }
  }

  /**
   * Publish a sequenced event to a room. Sequence is allocated per stream
   * (job/rider/zone) and the event travels through the Redis Pub/Sub adapter;
   * every gateway instance delivers once to its own local room members.
   */
  async publishToRoom(
    room: string,
    event: string,
    data: Record<string, any> = {},
  ): Promise<DeliveryRealtimeEnvelope> {
    const stream = parseDeliveryRoom(room);
    if (!stream) throw new BadRequestException(`Unknown delivery realtime room '${String(room)}'`);
    const type = String(event || '').trim();
    if (!type) throw new BadRequestException('realtime event name is required');
    const seq = await this.sequences.next(stream.type, stream.id);
    const envelope: DeliveryRealtimeEnvelope = {
      v: 1,
      id: `drt_${randomBytes(8).toString('hex')}`,
      type,
      room: `${stream.type}:${stream.id}`,
      stream,
      seq,
      ts: new Date().toISOString(),
      data: data ?? {},
    };
    try {
      await this.buffer.append(envelope);
    } catch (error: any) {
      this.logger.warn(`delivery realtime replay buffer append failed: ${error?.message || error}`);
    }
    await this.pubsub.publish(DELIVERY_REALTIME_CHANNEL, {
      room: envelope.room,
      event: type,
      envelope,
    });
    return envelope;
  }

  publishToJob(jobId: string, event: string, data: Record<string, any> = {}): Promise<DeliveryRealtimeEnvelope> {
    return this.publishToRoom(jobRoom(jobId), event, data);
  }

  publishToRider(riderId: string, event: string, data: Record<string, any> = {}): Promise<DeliveryRealtimeEnvelope> {
    return this.publishToRoom(riderRoom(riderId), event, data);
  }

  publishToZone(zoneId: string, event: string, data: Record<string, any> = {}): Promise<DeliveryRealtimeEnvelope> {
    return this.publishToRoom(zoneRoom(zoneId), event, data);
  }

  // ---- diagnostics / test seams -------------------------------------------

  getPresence(socketId: string): DeliveryPresenceRecord | null {
    return this.presence.get(socketId);
  }

  listPresence(): DeliveryPresenceRecord[] {
    return this.presence.list();
  }

  getLocalSocketIds(): string[] {
    return [...this.localSockets.keys()];
  }

  /** Diagnostics/test seam: local socket ids currently indexed in a room. */
  getRoomSocketIds(room: string): string[] {
    return [...(this.roomSockets.get(String(room || '').trim()) ?? [])].sort();
  }

  getRoomMemberCount(room: string): number {
    return this.roomSockets.get(String(room || '').trim())?.size ?? 0;
  }

  getRoomIndexSize(): number {
    return this.roomSockets.size;
  }

  getTiming(): DeliveryRealtimeTiming {
    return { ...this.timing };
  }
}
