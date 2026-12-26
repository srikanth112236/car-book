import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardNotificationLogDocument = HydratedDocument<RewardNotificationLog>;

/**
 * Dedupe log for rewards push notifications (progress nudges, expiry
 * reminders). Unique per tenant + audience + subject + eventType + dedupeKey.
 */
@Schema({ timestamps: true, collection: 'reward_notification_logs' })
export class RewardNotificationLog {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: ['captain', 'customer'] }) audience: string;
  @Prop({ required: true }) subjectId: string;
  @Prop({ required: true }) eventType: string;
  @Prop({ required: true }) dedupeKey: string;
  @Prop({ required: true }) notificationId: string;
  @Prop({ default: 'sent', enum: ['pending', 'sent', 'skipped', 'failed'] }) status: string;
  @Prop({ default: 0, min: 0 }) deviceCount: number;
  @Prop({ type: Date }) sentAt?: Date;
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
}

export const RewardNotificationLogSchema = SchemaFactory.createForClass(RewardNotificationLog);

RewardNotificationLogSchema.index(
  { companyId: 1, audience: 1, subjectId: 1, eventType: 1, dedupeKey: 1 },
  { unique: true, name: 'ux_reward_notification_logs_dedupe' },
);
RewardNotificationLogSchema.index(
  { companyId: 1, audience: 1, subjectId: 1, sentAt: -1 },
  { name: 'ix_reward_notification_logs_subject_sent' },
);
