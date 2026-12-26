import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_WEBHOOK_EVENT_KINDS,
  RIDE_WEBHOOK_EVENT_STATUSES,
} from '../ride-webhook.rules';

export type RideWebhookEventDocument = HydratedDocument<RideWebhookEvent>;

/**
 * Local Rides payment webhook event store / durable queue (Phase 4.3,
 * collection `ride_webhook_events`).
 *
 * One row per provider event (unique `dedupeKey = scheme:eventId`); raw body
 * signature is verified before insert and only the normalized safe payload +
 * raw body SHA-256 hash are stored (never signature secrets or raw card/bank
 * data). Status moves queued -> processing -> processed|ignored, with
 * failed/deferred retries and dead-lettering for DLQ replay.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_webhook_events`).
 */
@Schema({ timestamps: true, collection: 'ride_webhook_events' })
export class RideWebhookEvent {
  @Prop({ required: true }) dedupeKey: string;
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) signatureScheme: string;
  @Prop() provider?: string;
  @Prop({ required: true }) eventType: string;
  @Prop({ required: true, enum: RIDE_WEBHOOK_EVENT_KINDS }) eventKind: string;
  @Prop({ required: true, enum: RIDE_WEBHOOK_EVENT_STATUSES, default: 'queued' }) status: string;
  @Prop() companyId?: string;
  @Prop() rideId?: string;
  @Prop() passId?: string;
  @Prop() customerId?: string;
  @Prop() planId?: string;
  /** P1.5 autopay mandate/subscription correlation (unindexed additive). */
  @Prop() autopayId?: string;
  @Prop() providerSubscriptionId?: string;
  /** P2.1 split-fare correlation (unindexed additive). */
  @Prop() splitId?: string;
  @Prop() splitInviteId?: string;
  @Prop() providerOrderId?: string;
  @Prop() paymentId?: string;
  @Prop() providerPaymentId?: string;
  @Prop() qrId?: string;
  @Prop() refundId?: string;
  @Prop() transferId?: string;
  @Prop() providerReference?: string;
  @Prop() mode?: string;
  @Prop() providerPaymentStatus?: string;
  @Prop({ min: 0 }) amountPaise?: number;
  @Prop() currency?: string;
  @Prop({ maxlength: 300 }) failureReason?: string;
  @Prop({ required: true, maxlength: 128 }) rawBodyHash: string;
  @Prop({ type: Object, default: {} }) payload: Record<string, any>;
  @Prop({ default: 0, min: 0 }) attempts: number;
  @Prop({ default: 5, min: 1, max: 10 }) maxAttempts: number;
  @Prop({ type: Date }) nextAttemptAt?: Date;
  @Prop({ type: Date }) lockedAt?: Date;
  @Prop({ type: Date }) processedAt?: Date;
  @Prop({ type: Date }) deadLetteredAt?: Date;
  @Prop({ maxlength: 500 }) lastError?: string;
  @Prop({ type: Object, default: {} }) result: Record<string, any>;
  @Prop({ default: 0, min: 0 }) replayCount: number;
  @Prop({ required: true, type: Date, default: () => new Date() }) receivedAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideWebhookEventSchema = SchemaFactory.createForClass(RideWebhookEvent);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_webhook_events`).
RideWebhookEventSchema.index(
  { dedupeKey: 1 },
  { unique: true, name: 'ux_ride_webhook_events_dedupe_key' },
);
RideWebhookEventSchema.index({ eventId: 1 }, { name: 'ix_ride_webhook_events_event_id' });
RideWebhookEventSchema.index(
  { status: 1, nextAttemptAt: 1, createdAt: 1 },
  { name: 'ix_ride_webhook_events_status_next_attempt' },
);
RideWebhookEventSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_ride_webhook_events_company_status' },
);
RideWebhookEventSchema.index(
  { companyId: 1, rideId: 1, createdAt: -1 },
  { name: 'ix_ride_webhook_events_company_ride' },
);
RideWebhookEventSchema.index(
  { providerOrderId: 1 },
  { name: 'ix_ride_webhook_events_provider_order' },
);
RideWebhookEventSchema.index(
  { status: 1, deadLetteredAt: 1 },
  { name: 'ix_ride_webhook_events_status_dead' },
);
