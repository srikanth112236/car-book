import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { NOTIFICATION_CATEGORIES } from '../notification-preferences.rules';

export type NotificationPreferenceDocument = HydratedDocument<NotificationPreference>;

/**
 * Per-user notification preferences (P1.4, collection
 * `notification_preferences`): category × channel toggles plus IST quiet
 * hours, keyed by (companyId, audience, principalId).
 */
@Schema({ timestamps: true, collection: 'notification_preferences' })
export class NotificationPreference {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: ['captain', 'customer'] }) audience: string;
  @Prop({ required: true }) principalId: string;

  @Prop({ type: Object, default: {} }) categories: Record<string, any>;
  @Prop({ type: Object, default: {} }) quietHours: Record<string, any>;
  /** Engagement opt-in topics (Phase 1): default true unless user opts out. */
  @Prop({ default: true }) commuteReminders: boolean;
  @Prop({ default: true }) offersAndSavings: boolean;
  @Prop({ default: true }) milestoneAlerts: boolean;
  /** Per-purpose consent state written by privacy withdrawal/grant flows. */
  @Prop({ type: Object, default: {} }) purposeConsents: Record<string, any>;
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NotificationPreferenceSchema = SchemaFactory.createForClass(NotificationPreference);

NotificationPreferenceSchema.index(
  { companyId: 1, audience: 1, principalId: 1 },
  { unique: true, name: 'ux_notification_preferences_principal' },
);
NotificationPreferenceSchema.index(
  { companyId: 1, updatedAt: -1 },
  { name: 'ix_notification_preferences_company_updated' },
);

export { NOTIFICATION_CATEGORIES };
