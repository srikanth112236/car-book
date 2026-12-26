import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ENGAGEMENT_SUBJECT_TYPES } from '../engagement-push.rules';

export type InAppNotificationDocument = HydratedDocument<InAppNotification>;

/**
 * Unified customer/captain in-app inbox row (Phase 1, collection
 * `in_app_notifications`). Primary, free channel: written before any FCM/SMS
 * fallback, read state + deep links power the mobile inbox and socket
 * invalidation.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`in_app_notifications`).
 */
@Schema({ timestamps: true, collection: 'in_app_notifications' })
export class InAppNotification {
  @Prop({ required: true }) notificationId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: [...ENGAGEMENT_SUBJECT_TYPES] }) subjectType: string;
  @Prop({ required: true }) subjectId: string;

  @Prop() templateId?: string;
  @Prop() eventType?: string;
  @Prop() category?: string;
  @Prop({ required: true, maxlength: 200 }) title: string;
  @Prop({ maxlength: 2000 }) body?: string;
  @Prop() deepLink?: string;
  @Prop({ type: Object, default: {} }) data: Record<string, any>;

  @Prop({ default: false }) read: boolean;
  @Prop({ type: Date }) readAt?: Date | null;
  @Prop({ type: Date, default: () => new Date() }) deliveredAt: Date;
  @Prop({ type: Date }) expiresAt?: Date;
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
  createdAt?: Date;
  updatedAt?: Date;
}

export const InAppNotificationSchema = SchemaFactory.createForClass(InAppNotification);

// Keep index names/keys in sync with rides-index-manifest.ts (`in_app_notifications`).
InAppNotificationSchema.index(
  { notificationId: 1 },
  { unique: true, name: 'ux_in_app_notifications_notification_id' },
);
InAppNotificationSchema.index(
  { companyId: 1, subjectType: 1, subjectId: 1, createdAt: -1 },
  { name: 'ix_in_app_notifications_company_subject_created' },
);
InAppNotificationSchema.index(
  { companyId: 1, subjectType: 1, subjectId: 1, read: 1 },
  { name: 'ix_in_app_notifications_company_subject_read' },
);
