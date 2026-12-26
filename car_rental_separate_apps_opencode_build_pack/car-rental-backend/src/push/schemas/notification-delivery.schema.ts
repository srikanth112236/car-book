import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NotificationDeliveryDocument = HydratedDocument<NotificationDelivery>;

export type NotificationDeliveryChannel = 'push' | 'inbox' | 'sms';
export type NotificationDeliveryStatus = 'sent' | 'skipped' | 'failed' | 'dead';

/**
 * Per-channel notification delivery log (Phase 1, collection
 * `notification_deliveries`).
 *
 * One row per `notificationId + deviceId + channel` (unique): proves whether
 * an inbox row or device push was delivered/skipped/failed, dedupes retries
 * for the same notification/device, and records provider message ids or error
 * codes for ops/support. No secrets or push tokens are stored here.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`notification_deliveries`).
 */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'notification_deliveries' })
export class NotificationDelivery {
  @Prop({ required: true }) notificationId: string;
  @Prop({ required: true, enum: ['push', 'inbox', 'sms'] }) channel: string;
  @Prop({ required: true }) event: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: ['customer', 'captain'] }) audience: string;
  @Prop({ required: true }) principalId: string;
  /** Device token id for push rows; `inbox` for in-app rows. */
  @Prop({ required: true, default: 'inbox' }) deviceId: string;
  @Prop() platform?: string;
  @Prop({ required: true, enum: ['sent', 'skipped', 'failed', 'dead'] })
  status: string;
  @Prop() provider?: string;
  @Prop() providerMessageId?: string;
  @Prop() errorCode?: string;
  @Prop() reason?: string;
  @Prop({ default: 0, min: 0 }) attempts: number;
  @Prop({ type: Date }) lastAttemptAt?: Date;
  @Prop({ type: Date }) sentAt?: Date;
  createdAt?: Date;
}

export const NotificationDeliverySchema = SchemaFactory.createForClass(
  NotificationDelivery,
);

// Keep index names/keys in sync with rides-index-manifest.ts (`notification_deliveries`).
NotificationDeliverySchema.index(
  { notificationId: 1, deviceId: 1, channel: 1 },
  { unique: true, name: 'ux_notification_deliveries_notification_device_channel' },
);
NotificationDeliverySchema.index(
  { companyId: 1, createdAt: -1 },
  { name: 'ix_notification_deliveries_company_created' },
);
NotificationDeliverySchema.index(
  { event: 1, createdAt: -1 },
  { name: 'ix_notification_deliveries_event_created' },
);
NotificationDeliverySchema.index(
  { createdAt: -1 },
  { name: 'ix_notification_deliveries_created' },
);
