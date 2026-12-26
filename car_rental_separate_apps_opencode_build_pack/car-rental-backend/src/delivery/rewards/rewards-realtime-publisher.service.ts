import { Injectable, Optional } from '@nestjs/common';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { RidesRealtimePubSubService } from '../../rides/realtime/rides-realtime-pubsub.service';
import {
  isRideRewardsRealtimeEvent,
  type RideRewardsRealtimeEvent,
} from '../../rides/realtime/rides-realtime.types';

export interface RewardsRealtimePublishResult {
  published: boolean;
  channel?: string;
  room?: string;
  event?: string;
}

/**
 * Phase 5 reward realtime publisher.
 *
 * Publishes hint events to the `/rides` gateway subject rooms
 * (`captain:{riderId}` / `customer:{customerId}`) via Redis Pub/Sub. Events
 * are hints only: clients invalidate TanStack Query keys and refetch the
 * authoritative REST snapshot; no monetary state is trusted from the socket.
 */
@Injectable()
export class RewardsRealtimePublisherService {
  constructor(
    @Optional() private readonly pubsub?: RidesRealtimePubSubService,
    @Optional() private readonly metrics?: DeliveryMetricsService,
  ) {}

  async publishCaptain(
    companyId: string,
    riderId: string,
    event: RideRewardsRealtimeEvent,
    data: Record<string, any> = {},
    now?: Date,
  ): Promise<RewardsRealtimePublishResult> {
    return this.publish('captain', companyId, riderId, event, data, now);
  }

  async publishCustomer(
    companyId: string,
    customerId: string,
    event: RideRewardsRealtimeEvent,
    data: Record<string, any> = {},
    now?: Date,
  ): Promise<RewardsRealtimePublishResult> {
    return this.publish('customer', companyId, customerId, event, data, now);
  }

  private async publish(
    role: 'captain' | 'customer',
    companyId: string,
    subjectId: string,
    event: RideRewardsRealtimeEvent,
    data: Record<string, any>,
    now?: Date,
  ): Promise<RewardsRealtimePublishResult> {
    const safeCompanyId = String(companyId ?? '').trim();
    const safeSubjectId = String(subjectId ?? '').trim();
    if (!safeCompanyId || !safeSubjectId || !isRideRewardsRealtimeEvent(event)) {
      return { published: false };
    }
    if (!this.pubsub) {
      this.metrics?.inc('rewards_realtime_events_total', {
        audience: role,
        event,
        result: 'skipped',
      });
      return { published: false };
    }
    try {
      const result = await this.pubsub.publishSubjectEvent({
        companyId: safeCompanyId,
        role,
        subjectId: safeSubjectId,
        event,
        data: data && typeof data === 'object' ? data : {},
        now,
      });
      this.metrics?.inc('rewards_realtime_events_total', {
        audience: role,
        event,
        result: result.published ? 'published' : 'skipped',
      });
      return result;
    } catch {
      this.metrics?.inc('rewards_realtime_events_total', {
        audience: role,
        event,
        result: 'failed',
      });
      return { published: false };
    }
  }
}
