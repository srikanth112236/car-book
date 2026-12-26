import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { WebPushService } from '../../push/web-push.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import type { RideSafetyEventUpdateDto } from '../contracts/admin-ride.dto';
import type { RideSosRequestDto } from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  RIDE_SOS_ACTIVE_STATUSES,
  buildRideSosLocationSnapshot,
  evaluateRideSosStatusUpdate,
  isRideSosStatus,
  normalizeRideSosRequest,
  resolveRideSosLocationShareMinutes,
} from './ride-safety.rules';
import {
  RideSafetyEvent,
  type RideSafetyEventDocument,
} from './schemas/ride-safety-event.schema';

export interface RideSafetyOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

type RideSosActorRole = 'customer' | 'rider';

function clean(value: unknown, label: string, max = 160): string {
  const text = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!text) throw new BadRequestException(`${label} is required`);
  if (text.length > max) throw new BadRequestException(`${label} is too long`);
  return text;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function toRideSafetyEventDto(row: any, message?: string): Record<string, any> {
  return {
    eventId: String(row?.eventId ?? ''),
    rideId: String(row?.rideId ?? ''),
    type: String(row?.type ?? 'sos'),
    status: String(row?.status ?? 'open'),
    priority: String(row?.priority ?? 'critical'),
    actorRole: String(row?.actorRole ?? 'customer'),
    ...(row?.rideStatus ? { rideStatus: String(row.rideStatus) } : {}),
    locationSnapshot:
      row?.locationSnapshot && typeof row.locationSnapshot === 'object'
        ? { ...row.locationSnapshot }
        : {},
    ...(row?.note ? { note: String(row.note) } : {}),
    ...(row?.resolutionNote ? { resolutionNote: String(row.resolutionNote) } : {}),
    ...(iso(row?.createdAt ?? row?.at) ? { createdAt: iso(row.createdAt ?? row.at) } : {}),
    ...(iso(row?.acknowledgedAt) ? { acknowledgedAt: iso(row.acknowledgedAt) } : {}),
    ...(row?.acknowledgedBy ? { acknowledgedBy: String(row.acknowledgedBy) } : {}),
    ...(iso(row?.resolvedAt) ? { resolvedAt: iso(row.resolvedAt) } : {}),
    ...(row?.resolvedBy ? { resolvedBy: String(row.resolvedBy) } : {}),
    ...(message ? { message: String(message).slice(0, 300) } : {}),
  };
}

/**
 * Local Rides one-tap SOS with honest location snapshot to ops (Phase 6.5).
 *
 * SOS is safety-first: an alert row is always created for an active ride even
 * when no location snapshot is available (labelled `available:false` with
 * reason), and ops can list/acknowledge/resolve tenant-scoped alerts. No raw
 * phone numbers or secrets are stored/audited.
 */
@Injectable()
export class RideSafetyService {
  constructor(
    @InjectModel(RideSafetyEvent.name)
    private readonly safetyEvents: Model<RideSafetyEventDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional()
    @InjectModel(RiderAvailability.name)
    private readonly availabilities?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly webPush?: WebPushService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort; SOS alert row remains authoritative */
    }
  }

  private customerScope(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private riderScope(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String((rider as any)?.companyId || '').trim();
    const riderId = String((rider as any)?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async loadRideForCustomer(companyId: string, rideId: string, customerId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride does not belong to this customer' });
    }
    return ride;
  }

  private async loadRideForRider(companyId: string, rideId: string, riderId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.assignment?.riderId || '').trim() !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    return ride;
  }

  private async availabilitySnapshot(
    companyId: string,
    riderId: string | undefined,
    source: string,
  ): Promise<Record<string, any> | null> {
    if (!riderId || !this.availabilities) return null;
    try {
      const row = await findOneLean(this.availabilities, { companyId, riderId });
      if (!row) return null;
      return {
        lat: row.lat,
        lng: row.lng,
        accuracyM: row.accuracyM,
        capturedAt: row.lastLocationAt ?? row.lastHeartbeatAt,
        stale: row.stale === true,
        mockLocationFlagged: row.mockLocationFlagged === true,
        source,
      };
    } catch {
      return null;
    }
  }

  private async raiseSosInternal(
    role: RideSosActorRole,
    scope: { companyId: string; actorId: string },
    ride: any,
    dto: RideSosRequestDto | Record<string, any>,
    options: RideSafetyOptions,
  ): Promise<Record<string, any>> {
    const rideId = String(ride.rideId);
    const status = String(ride.status ?? '');
    if (!(RIDE_SOS_ACTIVE_STATUSES as readonly string[]).includes(status)) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'SOS_REQUIRES_ACTIVE_RIDE',
        message: `SOS can only be raised for an active ride (status ${status})`,
        rideId,
        status,
      });
    }
    const normalized = normalizeRideSosRequest(dto as Record<string, any>);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const assignedRiderId = String(ride.assignment?.riderId || '').trim() || undefined;
    const availabilityRiderId = role === 'rider' ? scope.actorId : assignedRiderId;
    const serverLocation = await this.availabilitySnapshot(
      scope.companyId,
      availabilityRiderId,
      role === 'rider' ? 'actor_rider_availability' : 'assigned_rider_availability',
    );
    const locationSnapshot = buildRideSosLocationSnapshot({
      reported: normalized.reportedLocation ?? null,
      server: serverLocation,
      now,
    });
    const shareMinutes = resolveRideSosLocationShareMinutes(env);
    const locationShareUntil = new Date(now.getTime() + shareMinutes * 60_000);
    const eventId = `rsos_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const evidence = {
      source: role === 'customer' ? 'customer_sos_api' : 'rider_sos_api',
      actorRole: role,
      rideStatus: status,
      locationShareUntil: locationShareUntil.toISOString(),
      locationSource: locationSnapshot.source,
      locationAvailable: locationSnapshot.available,
      hasNote: Boolean(normalized.note),
    };
    const created = await createDoc(this.safetyEvents, {
      eventId,
      companyId: scope.companyId,
      rideId,
      ...(ride.customerId ? { customerId: String(ride.customerId) } : {}),
      ...(assignedRiderId ? { riderId: assignedRiderId } : {}),
      ...(ride.zoneId ? { zoneId: String(ride.zoneId) } : {}),
      type: 'sos',
      status: 'open',
      priority: 'critical',
      actorRole: role,
      actorId: scope.actorId,
      rideStatus: status,
      locationSnapshot,
      ...(normalized.note ? { note: normalized.note } : {}),
      evidence,
      at: now,
      createdAt: now,
      updatedAt: now,
    });
    const currentSafety =
      ride.safety && typeof ride.safety === 'object' && !Array.isArray(ride.safety) ? ride.safety : {};
    const latestSos = {
      eventId,
      status: 'open',
      priority: 'critical',
      actorRole: role,
      raisedAt: now.toISOString(),
      locationShareUntil: locationShareUntil.toISOString(),
      locationAvailable: locationSnapshot.available,
    };
    try {
      await updateOneModel(
        this.rides,
        { companyId: scope.companyId, rideId },
        {
          $set: {
            safety: {
              ...currentSafety,
              latestSos,
              lastSosAt: now,
            },
          },
        },
      );
    } catch {
      /* safety alert row is authoritative; ride snapshot mirror is best-effort */
    }
    await this.writeAudit({
      companyId: scope.companyId,
      actorId: scope.actorId,
      action: 'rides.safety.sos_raised',
      entity: 'rides.safety_event',
      entityId: eventId,
      after: {
        eventId,
        rideId,
        actorRole: role,
        rideStatus: status,
        locationAvailable: locationSnapshot.available,
        locationSource: locationSnapshot.source,
        locationShareUntil: locationShareUntil.toISOString(),
        hasNote: Boolean(normalized.note),
      },
    });
    if (this.webPush) {
      try {
        await this.webPush.sendToCompany(scope.companyId, {
          title: `SOS alert: ${role === 'customer' ? 'Customer' : 'Pilot'} needs help`,
          body: `Ride ${rideId} raised an emergency SOS. Open the SOS queue now.`,
          deepLink: '/admin/rides/sos',
          event: 'rides.safety.sos_raised',
          tag: `rides-sos-${eventId}`,
        });
      } catch {
        /* ops push is best-effort; alert row + audit remain authoritative */
      }
    }
    // Phase 3: customer SOS confirmation + captain alert (critical push + SMS fallback).
    const customerId = String(ride.customerId ?? (role === 'customer' ? scope.actorId : '')).trim();
    if (role === 'customer' && customerId) {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId: scope.companyId,
        audience: 'customer',
        principalId: customerId,
        event: 'safety.sos_acknowledged',
        data: {
          rideId,
          eventId,
          ...(normalized.note ? { note: normalized.note } : {}),
        },
        dedupeKey: `safety:${rideId}:sos_acknowledged`,
        now,
        env,
      });
    }
    const captainId = assignedRiderId ?? (role === 'rider' ? scope.actorId : '');
    if (captainId) {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId: scope.companyId,
        audience: 'captain',
        principalId: captainId,
        event: 'safety.sos_triggered',
        data: {
          rideId,
          eventId,
          actorRole: role,
          ...(normalized.note ? { note: normalized.note } : {}),
          locationAvailable: locationSnapshot.available,
        },
        dedupeKey: `safety:${rideId}:sos_triggered`,
        now,
        env,
      });
    }
    return toRideSafetyEventDto(
      created,
      'SOS raised; ops has been alerted with the available location snapshot',
    );
  }

  async raiseCustomerSos(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RideSosRequestDto | Record<string, any>,
    options: RideSafetyOptions = {},
  ): Promise<Record<string, any>> {
    const scope = this.customerScope(customer);
    const rideId = clean(rideIdInput, 'rideId', 120);
    const ride = await this.loadRideForCustomer(scope.companyId, rideId, scope.customerId);
    return this.raiseSosInternal(
      'customer',
      { companyId: scope.companyId, actorId: scope.customerId },
      ride,
      dto,
      options,
    );
  }

  async raiseRiderSos(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RideSosRequestDto | Record<string, any>,
    options: RideSafetyOptions = {},
  ): Promise<Record<string, any>> {
    const scope = this.riderScope(rider);
    const rideId = clean(rideIdInput, 'rideId', 120);
    const ride = await this.loadRideForRider(scope.companyId, rideId, scope.riderId);
    return this.raiseSosInternal(
      'rider',
      { companyId: scope.companyId, actorId: scope.riderId },
      ride,
      dto,
      options,
    );
  }

  async listSos(user: AuthUser, query: Record<string, any> = {}): Promise<Record<string, any>[]> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    const filter: Record<string, any> = { companyId, type: 'sos' };
    if (query?.status !== undefined && String(query.status).trim() !== '') {
      const status = String(query.status).trim().toLowerCase();
      if (!isRideSosStatus(status)) {
        throw new BadRequestException('status must be one of open, acknowledged, resolved');
      }
      filter.status = status;
    }
    if (query?.rideId !== undefined && String(query.rideId).trim() !== '') {
      filter.rideId = String(query.rideId).trim();
    }
    const rows = await findManyLean(this.safetyEvents, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => toRideSafetyEventDto(row));
  }

  async updateSos(
    user: AuthUser,
    eventIdInput: string,
    dto: RideSafetyEventUpdateDto | Record<string, any>,
    options: RideSafetyOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const eventId = clean(eventIdInput, 'eventId', 120);
    const actorId = String((user as any)?.sub || (user as any)?.email || 'ops').trim() || 'ops';
    const target = String((dto as any)?.status ?? '').trim().toLowerCase();
    if (target !== 'acknowledged' && target !== 'resolved') {
      throw new BadRequestException('status must be acknowledged or resolved');
    }
    let note: string | undefined;
    if ((dto as any)?.note !== undefined && (dto as any)?.note !== null) {
      const text = String((dto as any).note).trim();
      if (text.length > 500) throw new BadRequestException('note must be 500 characters or fewer');
      if (text) note = text;
    }
    const event = await findOneLean(this.safetyEvents, { companyId, eventId, type: 'sos' });
    if (!event) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', reasonCode: 'SOS_EVENT_NOT_FOUND', message: 'SOS event not found', eventId });
    }
    const transition = evaluateRideSosStatusUpdate(event.status, target);
    if (!transition.ok) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: transition.reason || 'SOS_INVALID_TRANSITION',
        message: `SOS event cannot be updated from ${String(event.status)} to ${target}`,
        eventId,
        status: String(event.status),
        requestedStatus: target,
      });
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    if (!transition.changed) {
      return toRideSafetyEventDto(event);
    }
    const set: Record<string, any> = {
      status: target,
      ...(note ? { resolutionNote: note } : {}),
    };
    if (target === 'acknowledged') {
      set.acknowledgedAt = now;
      set.acknowledgedBy = actorId;
    } else {
      set.resolvedAt = now;
      set.resolvedBy = actorId;
      if (!event.acknowledgedAt) {
        set.acknowledgedAt = now;
        set.acknowledgedBy = actorId;
      }
    }
    const updated = await findOneAndUpdateLean(
      this.safetyEvents,
      { companyId, eventId, type: 'sos', status: event.status },
      { $set: set },
      { new: true },
    );
    if (!updated) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'SOS_CHANGED',
        message: 'SOS event changed concurrently; refresh and retry',
        eventId,
      });
    }
    try {
      await updateOneModel(
        this.rides,
        { companyId, rideId: String(event.rideId), 'safety.latestSos.eventId': eventId },
        {
          $set: {
            'safety.latestSos.status': target,
            'safety.latestSos.updatedAt': now.toISOString(),
            ...(target === 'resolved' ? { 'safety.latestSos.resolvedAt': now.toISOString() } : {}),
          },
        },
      );
    } catch {
      /* ride safety mirror is best-effort */
    }
    await this.writeAudit({
      companyId,
      actorId,
      action: target === 'acknowledged' ? 'rides.safety_event.acknowledged' : 'rides.safety_event.resolved',
      entity: 'rides.safety_event',
      entityId: eventId,
      before: { status: String(event.status), rideId: String(event.rideId) },
      after: {
        status: target,
        rideId: String(event.rideId),
        notePresent: Boolean(note),
        ...(target === 'resolved' ? { resolvedAt: now.toISOString() } : { acknowledgedAt: now.toISOString() }),
      },
    });
    return toRideSafetyEventDto(updated);
  }
}
