import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import { PushDevicesService } from '../../push/push-devices.service';
import {
  NotificationDispatchService,
  type NotificationDispatchResult,
} from '../../push/notification-dispatch.service';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { findOneLean } from '../rides/ride-store.utils';
import {
  buildNotificationId,
  buildRideDeepLink,
  enrichRideNotificationCopy,
  isStaleRideNotification,
  resolveRideNotification,
  resolveRideNotificationByEvent,
  type RideNotificationAudience,
  type RideNotificationDescriptor,
} from './ride-notification-matrix';
import { RidePushProvider } from './ride-push.providers';
import { RidePushDelivery } from './schemas/ride-push-delivery.schema';

export interface RideStateEventInput {
  companyId: string;
  rideId: string;
  seq: number;
  toStatus: string;
  audience?: RideNotificationAudience;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideTransitionEventInput {
  companyId: string;
  rideId: string;
  seq: number;
  toStatus: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideLifecycleCreatedInput {
  companyId: string;
  rideId: string;
  seq?: number;
  status?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RidePaymentFailedInput {
  companyId: string;
  rideId: string;
  seq?: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RidePaymentCollectedInput {
  companyId: string;
  rideId: string;
  paymentReference?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideOfferNotifyInput {
  companyId: string;
  rideId: string;
  offerId: string;
  riderId: string;
  expiresAt?: Date | string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RidePushDispatchSummary {
  notificationId: string | null;
  status: 'sent' | 'skipped_unknown' | 'skipped_stale' | 'skipped_no_devices' | 'skipped_disabled' | 'partial_or_failed';
  attempted: number;
  sent: number;
  deduped: number;
  pruned: number;
  failed: number;
}

export interface RidePushTransitionSummary {
  customer: RidePushDispatchSummary;
  captain?: RidePushDispatchSummary;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function sha24(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function skippedSummary(
  notificationId: string | null,
  status: RidePushDispatchSummary['status'],
): RidePushDispatchSummary {
  return {
    notificationId,
    status,
    attempted: 0,
    sent: 0,
    deduped: 0,
    pruned: 0,
    failed: 0,
  };
}

interface DispatchDescriptorInput {
  companyId: string;
  rideId: string;
  seq?: number;
  descriptor: RideNotificationDescriptor;
  staleStatus?: string;
  principalId?: string;
  deepLinkTargetId?: string;
  notificationId?: string;
  dedupeKey?: string;
  data?: Record<string, any>;
  preloadedRide?: any;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

/**
 * Ride lifecycle + captain offer notification dispatcher.
 *
 * Phase 2 routes every mobile ride notification through the unified
 * `NotificationDispatchService` (preferences + inbox row + FCM v1 + delivery
 * log) when injected (production DI via `RideNotificationsModule`). The
 * legacy direct-device path is preserved for harnesses that construct this
 * service with only the original five args.
 *
 * Guarantees:
 * - Freshness check drops stale state-transition alerts after queue lag.
 * - Deterministic notification ids + per-device delivery dedupe make
 *   replays (outbox worker + direct transition hooks) idempotent.
 * - Invalid FCM tokens are pruned via PushDevicesService.
 * - Never throws into ride business flows (callers may also wrap best-effort).
 */
@Injectable()
export class RidePushDispatcherService {
  private readonly logger = new Logger(RidePushDispatcherService.name);

  constructor(
    @InjectModel(Ride.name) private readonly rideModel: Model<RideDocument>,
    @InjectModel(RidePushDelivery.name) private readonly deliveryModel: Model<RidePushDelivery>,
    private readonly pushDevices: PushDevicesService,
    private readonly provider: RidePushProvider,
    @Optional() private readonly envOverride?: NodeJS.ProcessEnv,
    @Optional() private readonly dispatcher?: NotificationDispatchService,
  ) {}

  private async loadRide(companyId: string, rideId: string): Promise<any | null> {
    return findOneLean(this.rideModel, { companyId, rideId });
  }

  private summaryFromDispatch(
    notificationId: string,
    result: NotificationDispatchResult,
  ): RidePushDispatchSummary {
    const sent = Math.max(0, Math.trunc(Number(result.push?.sent ?? 0) || 0));
    const pruned = Math.max(0, Math.trunc(Number(result.push?.prunedTokens ?? 0) || 0));
    const failed = Math.max(
      0,
      Math.trunc(Number(result.push?.failed ?? 0) || 0) - pruned,
    );
    const deduped = Math.max(0, Math.trunc(Number(result.push?.deduped ?? 0) || 0));
    let status: RidePushDispatchSummary['status'];
    if (sent > 0 || deduped > 0 || result.inboxOk) {
      status = 'sent';
    } else if (result.push?.skipped === 'no_active_device') {
      status = 'skipped_no_devices';
    } else if (
      result.push?.skipped === 'push_disabled' ||
      result.push?.skipped === 'category_push_disabled' ||
      result.push?.skipped === 'quiet_hours' ||
      result.push?.skipped === 'topic_disabled'
    ) {
      status = 'skipped_disabled';
    } else {
      status = 'partial_or_failed';
    }
    return {
      notificationId: result.notificationId || notificationId,
      status,
      attempted: sent + failed + pruned,
      sent,
      deduped,
      pruned,
      failed,
    };
  }

  private async dispatchDescriptor(
    args: DispatchDescriptorInput,
  ): Promise<RidePushDispatchSummary> {
    const audience: RideNotificationAudience = args.descriptor.audience ?? 'customer';
    const now = args.now ?? new Date();
    const companyId = clean(args.companyId);
    const rideId = clean(args.rideId);
    if (!this.dispatcher) {
      return this.dispatchDescriptorLegacy({ ...args, companyId, rideId, now });
    }

    let ride = args.preloadedRide;
    if (!ride && !clean(args.principalId)) {
      ride = await this.loadRide(companyId, rideId);
    }
    const seq =
      Number.isFinite(Number(args.seq)) && Number(args.seq) > 0
        ? Math.trunc(Number(args.seq))
        : Math.max(1, Math.trunc(Number(ride?.eventSequence ?? 1) || 1));
    const notificationId =
      clean(args.notificationId) ||
      (clean(args.dedupeKey)
        ? `ntf_${sha24(clean(args.dedupeKey))}`
        : buildNotificationId(rideId, seq, args.descriptor.type, audience));
    if (!ride && !clean(args.principalId)) {
      return skippedSummary(notificationId, 'skipped_no_devices');
    }
    if (
      args.staleStatus &&
      ride &&
      isStaleRideNotification(args.staleStatus, String(ride.status || ''))
    ) {
      return skippedSummary(notificationId, 'skipped_stale');
    }
    const principalId =
      clean(args.principalId) ||
      (audience === 'captain'
        ? clean(ride?.assignment?.riderId ?? ride?.riderId)
        : clean(ride?.customerId));
    if (!principalId) {
      return skippedSummary(notificationId, 'skipped_no_devices');
    }

    const targetId = clean(args.deepLinkTargetId) || rideId;
    const deepLink = buildRideDeepLink(args.descriptor, targetId);
    const enriched = enrichRideNotificationCopy(args.descriptor, ride);
    const data: Record<string, any> = {
      rideId,
      ...(clean(args.deepLinkTargetId) ? { offerId: targetId } : {}),
      tier: args.descriptor.tier,
      channel: args.descriptor.channel,
      popup: args.descriptor.popup,
      ongoing: args.descriptor.ongoing,
      ...enriched.meta,
      ...(args.data ?? {}),
    };
    const result = await this.dispatcher.dispatch({
      companyId,
      audience,
      principalId,
      event: args.descriptor.type,
      title: enriched.title,
      body: enriched.body,
      deepLink,
      data,
      notificationId,
      dedupeKey: clean(args.dedupeKey) || notificationId,
      now,
      env: args.env,
    });
    return this.summaryFromDispatch(notificationId, result);
  }

  /** @deprecated direct provider path kept for unit harnesses without DI. */
  private async dispatchDescriptorLegacy(
    args: DispatchDescriptorInput & { companyId: string; rideId: string; now: Date },
  ): Promise<RidePushDispatchSummary> {
    const { descriptor, companyId, rideId, now } = args;
    const audience: RideNotificationAudience = descriptor.audience ?? 'customer';
    const env = args.env ?? this.envOverride ?? process.env;
    let ride = args.preloadedRide;
    if (!ride && !clean(args.principalId)) {
      ride = await this.loadRide(companyId, rideId);
    }
    const seq =
      Number.isFinite(Number(args.seq)) && Number(args.seq) > 0
        ? Math.trunc(Number(args.seq))
        : Math.max(1, Math.trunc(Number(ride?.eventSequence ?? 1) || 1));
    const notificationId =
      clean(args.notificationId) ||
      (clean(args.dedupeKey)
        ? `ntf_${sha24(clean(args.dedupeKey))}`
        : buildNotificationId(rideId, seq, descriptor.type, audience));

    if (!this.provider.isEnabled(env)) {
      return skippedSummary(notificationId, 'skipped_disabled');
    }
    const principalId =
      clean(args.principalId) ||
      (audience === 'captain'
        ? clean(ride?.assignment?.riderId ?? ride?.riderId)
        : clean(ride?.customerId));
    if ((!ride && !clean(args.principalId)) || !principalId) {
      return skippedSummary(notificationId, 'skipped_no_devices');
    }
    if (
      args.staleStatus &&
      ride &&
      isStaleRideNotification(args.staleStatus, String(ride.status || ''))
    ) {
      return skippedSummary(notificationId, 'skipped_stale');
    }

    const devices = await this.pushDevices.listActiveDevices(
      companyId,
      audience,
      principalId,
    );
    if (!devices.length) {
      return skippedSummary(notificationId, 'skipped_no_devices');
    }

    const deepLink = buildRideDeepLink(descriptor, clean(args.deepLinkTargetId) || rideId);
    const collapseKey = `ride:${rideId}:${descriptor.collapseSuffix}`;
    const expiresAt = new Date(now.getTime() + descriptor.ttlSec * 1000).toISOString();

    let attempted = 0;
    let sent = 0;
    let deduped = 0;
    let pruned = 0;
    let failed = 0;

    for (const device of devices as any[]) {
      const existing = await this.deliveryModel
        .findOne({ notificationId, deviceId: device.deviceId })
        .lean();
      if (existing && (existing as any).status === 'sent') {
        deduped += 1;
        continue;
      }

      attempted += 1;
      const enriched = enrichRideNotificationCopy(descriptor, ride);
      const result = await this.provider.send({
        token: device.pushToken,
        platform: device.platform,
        notificationId,
        eventSeq: seq,
        type: descriptor.type,
        rideId,
        tier: descriptor.tier,
        channel: descriptor.channel,
        popup: descriptor.popup,
        title: enriched.title,
        body: enriched.body,
        deepLink,
        collapseKey,
        expiresAt,
        ttlSec: descriptor.ttlSec,
        ongoing: descriptor.ongoing,
        silentUpdate: descriptor.silentUpdate,
        iosInterruptionLevel: descriptor.iosInterruptionLevel,
      });

      const nextStatus = result.ok
        ? 'sent'
        : result.skipped
          ? 'skipped'
          : result.invalidToken
            ? 'dead'
            : 'failed';

      await this.deliveryModel.updateOne(
        { notificationId, deviceId: device.deviceId },
        {
          $set: {
            rideId,
            companyId,
            principalType: audience,
            principalId,
            platform: device.platform,
            type: descriptor.type,
            tier: descriptor.tier,
            seq,
            channel: descriptor.channel,
            status: nextStatus,
            providerMessageId: result.messageId,
            lastErrorCode: result.errorCode,
            lastErrorAt: result.ok ? undefined : now,
            sentAt: result.ok ? now : undefined,
          },
          $inc: { attempts: 1 },
        },
        { upsert: true },
      );

      if (result.ok) {
        sent += 1;
      } else if (result.invalidToken) {
        pruned += 1;
        await this.pushDevices.markInvalid(String(device._id), result.errorCode || 'INVALID_TOKEN', now);
      } else {
        failed += 1;
      }
    }

    this.logger.log(
      `rides.push.dispatched id=${notificationId} audience=${audience} attempted=${attempted} sent=${sent} deduped=${deduped} pruned=${pruned} failed=${failed}`,
    );

    return {
      notificationId,
      status: sent > 0 || deduped > 0 ? 'sent' : 'partial_or_failed',
      attempted,
      sent,
      deduped,
      pruned,
      failed,
    };
  }

  /** Dispatch one state-machine transition for a specific audience. */
  async dispatchRideStateChange(event: RideStateEventInput): Promise<RidePushDispatchSummary> {
    const audience = event.audience ?? 'customer';
    const descriptor = resolveRideNotification(event.toStatus, audience);
    if (!descriptor) {
      return skippedSummary(null, 'skipped_unknown');
    }
    return this.dispatchDescriptor({
      companyId: event.companyId,
      rideId: event.rideId,
      seq: event.seq,
      descriptor,
      staleStatus: event.toStatus,
      now: event.now ?? new Date(),
      env: event.env,
    });
  }

  /**
   * Dispatch both customer and captain notifications for one ride transition.
   * Replays are idempotent because notification ids are deterministic.
   */
  async dispatchRideTransition(
    event: RideTransitionEventInput,
  ): Promise<RidePushTransitionSummary> {
    const now = event.now ?? new Date();
    const customer = await this.dispatchRideStateChange({
      ...event,
      audience: 'customer',
      now,
    });
    const captainDescriptor = resolveRideNotification(event.toStatus, 'captain');
    if (!captainDescriptor) return { customer };
    const captain = await this.dispatchRideStateChange({
      ...event,
      audience: 'captain',
      now,
    });
    return { customer, captain };
  }

  /** Dispatch the customer booking confirmation for a new ride. */
  async dispatchRideLifecycleCreated(
    event: RideLifecycleCreatedInput,
  ): Promise<RidePushDispatchSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const eventName =
      clean(event.status) === 'scheduled' ? 'ride.scheduled_confirmed' : 'ride.booked';
    const descriptor = resolveRideNotificationByEvent('customer', eventName);
    if (!descriptor) return skippedSummary(null, 'skipped_unknown');
    const seq =
      Number.isFinite(Number(event.seq)) && Number(event.seq) > 0
        ? Math.trunc(Number(event.seq))
        : 1;
    return this.dispatchDescriptor({
      companyId,
      rideId,
      seq,
      descriptor,
      notificationId: buildNotificationId(rideId, seq, descriptor.type, 'customer'),
      now: event.now ?? new Date(),
      env: event.env,
    });
  }

  /** Notify customer + assigned captain that an online payment attempt failed. */
  async dispatchPaymentFailed(
    event: RidePaymentFailedInput,
  ): Promise<RidePushTransitionSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const now = event.now ?? new Date();
    const ride = await this.loadRide(companyId, rideId);
    if (!ride) {
      return { customer: skippedSummary(null, 'skipped_no_devices') };
    }
    const seq =
      Number.isFinite(Number(event.seq)) && Number(event.seq) > 0
        ? Math.trunc(Number(event.seq))
        : Math.max(1, Math.trunc(Number(ride.eventSequence ?? 1) || 1));
    const customerDescriptor = resolveRideNotificationByEvent('customer', 'ride.payment_failed');
    const captainDescriptor = resolveRideNotificationByEvent('captain', 'ride.payment_failed');
    if (!customerDescriptor) {
      return { customer: skippedSummary(null, 'skipped_unknown') };
    }
    const customer = await this.dispatchDescriptor({
      companyId,
      rideId,
      seq,
      descriptor: customerDescriptor,
      preloadedRide: ride,
      now,
      env: event.env,
    });
    let captain: RidePushDispatchSummary | undefined;
    if (captainDescriptor && clean(ride?.assignment?.riderId ?? ride?.riderId)) {
      captain = await this.dispatchDescriptor({
        companyId,
        rideId,
        seq,
        descriptor: captainDescriptor,
        preloadedRide: ride,
        now,
        env: event.env,
      });
    }
    return { customer, ...(captain ? { captain } : {}) };
  }

  /** Notify a captain that an upcoming scheduled ride has been assigned to them. */
  async dispatchRideScheduledAssigned(event: {
    companyId: string;
    rideId: string;
    seq?: number;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<RidePushDispatchSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const descriptor = resolveRideNotificationByEvent('captain', 'ride.scheduled_assigned');
    if (!descriptor) return skippedSummary(null, 'skipped_unknown');
    const seq =
      Number.isFinite(Number(event.seq)) && Number(event.seq) > 0
        ? Math.trunc(Number(event.seq))
        : 1;
    return this.dispatchDescriptor({
      companyId,
      rideId,
      seq,
      descriptor,
      notificationId: buildNotificationId(rideId, seq, descriptor.type, 'captain'),
      now: event.now ?? new Date(),
      env: event.env,
    });
  }

  /** Notify the assigned captain that the customer payment is confirmed. */
  async dispatchPaymentCollected(
    event: RidePaymentCollectedInput,
  ): Promise<RidePushDispatchSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const descriptor = resolveRideNotificationByEvent('captain', 'payment.collected');
    if (!descriptor) return skippedSummary(null, 'skipped_unknown');
    const reference = clean(event.paymentReference) || 'recorded';
    const dedupeKey = `payment:${rideId}:collected:${reference}`;
    return this.dispatchDescriptor({
      companyId,
      rideId,
      descriptor,
      dedupeKey,
      now: event.now ?? new Date(),
      env: event.env,
    });
  }

  /** Push a new ride offer to one captain (critical + SMS fallback event). */
  async dispatchCaptainOffer(
    event: RideOfferNotifyInput,
  ): Promise<RidePushDispatchSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const offerId = clean(event.offerId);
    const riderId = clean(event.riderId);
    const descriptor = resolveRideNotificationByEvent('captain', 'offer.ride_offer');
    if (!descriptor) return skippedSummary(null, 'skipped_unknown');
    const notificationId = buildNotificationId(offerId, 1, descriptor.type, 'captain');
    const expiresAt = event.expiresAt
      ? event.expiresAt instanceof Date
        ? event.expiresAt.toISOString()
        : String(event.expiresAt)
      : undefined;
    return this.dispatchDescriptor({
      companyId,
      rideId,
      seq: 1,
      descriptor,
      principalId: riderId,
      deepLinkTargetId: offerId,
      notificationId,
      dedupeKey: `offer:${offerId}`,
      data: expiresAt ? { expiresAt } : {},
      now: event.now ?? new Date(),
      env: event.env,
    });
  }

  /** Inbox-only notice to a captain whose open offer is no longer available. */
  async dispatchOfferCancelled(
    event: RideOfferNotifyInput,
  ): Promise<RidePushDispatchSummary> {
    const companyId = clean(event.companyId);
    const rideId = clean(event.rideId);
    const offerId = clean(event.offerId);
    const riderId = clean(event.riderId);
    const descriptor = resolveRideNotificationByEvent('captain', 'offer.ride_offer_cancelled');
    if (!descriptor) return skippedSummary(null, 'skipped_unknown');
    const notificationId = buildNotificationId(offerId, 1, descriptor.type, 'captain');
    return this.dispatchDescriptor({
      companyId,
      rideId,
      seq: 1,
      descriptor,
      principalId: riderId,
      deepLinkTargetId: offerId,
      notificationId,
      dedupeKey: `offer:${offerId}:cancelled`,
      now: event.now ?? new Date(),
      env: event.env,
    });
  }
}
