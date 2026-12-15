import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NotificationDocument = HydratedDocument<AppNotification>;

@Schema({ timestamps: true })
export class AppNotification {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop() userId?: string; // target staff user (in-app)
  @Prop() customerId?: string;
  @Prop() to?: string; // external channel recipient (email/phone/device token)
  @Prop({ required: true }) event: string;
  @Prop({ required: true }) channel: string; // in-app | email | sms | whatsapp | push
  @Prop({ required: true }) title: string;
  @Prop() body?: string;
  @Prop() htmlBody?: string;
  /** SMS DLT template identifier (India TRAI compliance) when configured. */
  @Prop() dltTemplateId?: string;
  /** WhatsApp Cloud API template metadata when configured. */
  @Prop() whatsappTemplateName?: string;
  @Prop() whatsappLanguage?: string;
  @Prop({ type: Object }) data?: Record<string, any>;
  @Prop({ default: 'pending', enum: ['pending', 'sent', 'delivered', 'failed', 'read'] })
  status: string;
  @Prop({ default: 0 }) attempts: number;
  @Prop() sentAt?: Date;
  @Prop() deliveredAt?: Date;
  @Prop() failedAt?: Date;
  @Prop() readAt?: Date;
  @Prop() lastError?: string;
  /** Provider message id/sid used to match asynchronous delivery receipts. */
  @Prop({ index: true }) providerReference?: string;
  /** Append-only (capped) provider receipt history. */
  @Prop({ type: [Object], default: [] }) receipts?: Record<string, any>[];
  @Prop({ index: true }) idempotencyKey?: string;
}

export const AppNotificationSchema = SchemaFactory.createForClass(AppNotification);
AppNotificationSchema.index({ companyId: 1, status: 1 });
AppNotificationSchema.index(
  { companyId: 1, channel: 1, status: 1, createdAt: -1 },
  { name: 'notification_ops_channel_status' },
);
AppNotificationSchema.index(
  { companyId: 1, event: 1, createdAt: -1 },
  { name: 'notification_ops_event' },
);
AppNotificationSchema.index({ createdAt: -1 }, { name: 'notification_ops_created' });
AppNotificationSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  {
    name: 'uniq_company_idempotency_key',
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
AppNotificationSchema.index({ readAt: 1 }, { expireAfterSeconds: 604800, sparse: true });
