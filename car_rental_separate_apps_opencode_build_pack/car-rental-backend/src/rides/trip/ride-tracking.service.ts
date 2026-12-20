import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { timingSafeEqual } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { findOneLean, normalizeNow, updateOneModel } from '../rides/ride-store.utils';
import { toRideDto } from '../rides/ride-view';
import { filterRideRealtimeEvents } from './ride-trip.rules';
import {
  buildRideTrackingUrl,
  hashRideTrackingToken,
  resolveRideShareTtlSeconds,
  signRideTrackingToken,
  verifyRideTrackingToken,
  type RideTrackingTokenPayload,
} from './ride-tracking.rules';

export interface ShareLinkOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  ttlSeconds?: number;
}

export interface SharedRideTracking {
  url: string;
  token: string;
  expiresAt: string;
}

function equalHex(a: string, b: string): boolean {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function safePoint(raw: any): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  return {
    lat,
    lng,
    ...(raw.pincode ? { pincode: String(raw.pincode) } : {}),
    ...(raw.addressLabel ? { addressLabel: String(raw.addressLabel) } : {}),
  };
}

/**
 * Local Rides customer share links + public tracking read model (Phase 2.5).
 * Share tokens are ride-scoped, signed and stored only as a SHA-256 hash on
 * `ride.tracking.share`; tracking responses expose safe summary data only.
 */
@Injectable()
export class RideTrackingService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  async createShareLink(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: ShareLinkOptions = {},
  ): Promise<SharedRideTracking> {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const rideId = String(rideIdInput || '').trim();
    if (!rideId) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Not allowed to share this ride' });
    }
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const ttlSeconds = resolveRideShareTtlSeconds(env, options.ttlSeconds);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const token = signRideTrackingToken(
      { rideId, companyId, issuedAt: now, expiresAt },
      env,
    );
    const tokenHash = hashRideTrackingToken(token);
    const url = buildRideTrackingUrl(token, env);
    const currentTracking = ride.tracking && typeof ride.tracking === 'object' ? ride.tracking : {};
    await updateOneModel(
      this.rides,
      { companyId, rideId },
      {
        $set: {
          tracking: {
            ...currentTracking,
            share: {
              tokenHash,
              issuedAt: now,
              expiresAt,
              createdBy: customerId,
            },
          },
        },
      },
    );
    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: customerId,
          action: 'rides.ride.share_link',
          entity: 'rides.ride',
          entityId: rideId,
          after: { expiresAt: expiresAt.toISOString() },
        });
      } catch {
        /* audit best-effort in unit harness */
      }
    }
    return { url, token, expiresAt: expiresAt.toISOString() };
  }

  async authorize(
    token: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<{ ride: any; payload: RideTrackingTokenPayload; share: Record<string, any> }> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const payload = verifyRideTrackingToken(token, { now, env });
    const ride = await findOneLean(this.rides, { companyId: payload.companyId, rideId: payload.rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Tracked ride not found' });
    }
    const share = ride.tracking?.share;
    if (!share || !share.tokenHash) {
      throw new BadRequestException({
        code: 'RIDE_TRACKING_TOKEN_INVALID',
        message: 'Tracking token is not active for this ride',
      });
    }
    if (share.revokedAt) {
      throw new BadRequestException({
        code: 'RIDE_TRACKING_TOKEN_REVOKED',
        message: 'Tracking token has been revoked',
      });
    }
    if (!equalHex(String(share.tokenHash), hashRideTrackingToken(token))) {
      throw new BadRequestException({
        code: 'RIDE_TRACKING_TOKEN_INVALID',
        message: 'Tracking token does not match this ride',
      });
    }
    const storedExpiry = share.expiresAt ? new Date(String(share.expiresAt)) : null;
    if (!storedExpiry || !Number.isFinite(storedExpiry.getTime()) || storedExpiry.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: 'RIDE_TRACKING_TOKEN_EXPIRED',
        message: 'Tracking token expired',
      });
    }
    return { ride, payload, share };
  }

  async getTracking(
    token: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const { ride } = await this.authorize(token, options);
    const dto = toRideDto(ride);
    const timeline = Array.isArray(ride.timeline)
      ? ride.timeline.map((entry: any) => ({
          status: entry.status,
          at: entry.at,
          ...(entry.reasonCode ? { reasonCode: entry.reasonCode } : {}),
          ...(entry.actor?.type ? { actor: { type: entry.actor.type } } : {}),
        }))
      : [];
    const etaRaw = ride.dispatch?.etaMin;
    const etaMin = Number.isFinite(Number(etaRaw)) && Number(etaRaw) >= 0 ? Number(etaRaw) : undefined;
    const approximate = ride.approximate === true || ride.dispatch?.etaApproximate === true;
    return {
      rideId: String(ride.rideId),
      status: String(ride.status),
      ...(etaMin !== undefined ? { etaMin } : {}),
      ...(approximate ? { approximate: true } : {}),
      ...(dto.driver ? { driver: dto.driver } : {}),
      ...(safePoint(ride.pickup) ? { pickup: safePoint(ride.pickup) } : {}),
      ...(safePoint(ride.drop) ? { drop: safePoint(ride.drop) } : {}),
      ...(timeline.length ? { timeline } : {}),
    };
  }

  async pollEvents(
    token: string,
    lastSeqInput?: number | string | null,
    options: { now?: Date; env?: NodeJS.ProcessEnv; limit?: number } = {},
  ): Promise<Record<string, any>> {
    const { ride } = await this.authorize(token, options);
    const parsedCursor = Number.parseInt(String(lastSeqInput ?? 0), 10);
    const lastSeq = Number.isFinite(parsedCursor) && parsedCursor > 0 ? Math.trunc(parsedCursor) : 0;
    const result = filterRideRealtimeEvents({
      events: Array.isArray(ride.events) ? ride.events : [],
      lastSeq,
      limit: options.limit ?? 500,
      maxSeq: Number(ride.eventSequence ?? 0) || 0,
    });
    return {
      events: result.events,
      nextSeq: result.nextSeq,
      hasMore: result.hasMore,
    };
  }

  /** Sanitized plain ride snapshot for stream metadata. */
  async authorizeRideSummary(token: string, options: { now?: Date; env?: NodeJS.ProcessEnv } = {}) {
    const auth = await this.authorize(token, options);
    return { rideId: String(auth.ride.rideId), companyId: String(auth.ride.companyId), status: String(auth.ride.status) };
  }
}
