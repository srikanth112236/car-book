import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RiderNotificationDocument = HydratedDocument<RiderNotification>;

/**
 * Persisted rider in-app notification / inbox item (Chunk 5.10, collection
 * `ridernotifications`). Created by `DeliveryNotificationService.dispatch`
 * when a rider-audience route includes the `in_app` channel; deterministic
 * `notificationId` + unique index keep reminder jobs and retries idempotent
 * across restarts. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ridernotifications' })
export class RiderNotification {
  @Prop({ required: true }) notificationId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) type: string;
  @Prop({ required: true }) title: string;
  @Prop() body?: string;
  @Prop({ type: Object, default: {} }) data: Record<string, any>;
  @Prop({ default: 0, min: 0 }) eventSeq: number;
  @Prop({ default: false }) read: boolean;
  @Prop({ type: Date }) readAt?: Date;
  @Prop({ type: Date, default: () => new Date() }) deliveredAt: Date;
}

export const RiderNotificationSchema = SchemaFactory.createForClass(RiderNotification);

// Keep index names/keys in sync with delivery-index-manifest.ts (`ridernotifications`).
RiderNotificationSchema.index(
  { notificationId: 1 },
  { unique: true, name: 'ux_ridernotifications_notification_id' },
);
RiderNotificationSchema.index(
  { companyId: 1, riderId: 1, createdAt: -1 },
  { name: 'ix_ridernotifications_company_rider_created' },
);
RiderNotificationSchema.index(
  { companyId: 1, riderId: 1, read: 1 },
  { name: 'ix_ridernotifications_company_rider_read' },
);
