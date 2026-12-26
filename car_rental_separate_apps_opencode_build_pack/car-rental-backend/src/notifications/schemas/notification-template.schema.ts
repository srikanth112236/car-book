import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NotificationTemplateDocument = HydratedDocument<NotificationTemplate>;

@Schema({ timestamps: true, collection: 'notificationtemplates' })
export class NotificationTemplate {
  @Prop({ required: true, enum: ['platform', 'tenant'], index: true })
  scope: string;
  /** null for platform defaults; tenant companyId for overrides. */
  @Prop({ type: String, default: null, index: true })
  companyId?: string | null;
  @Prop({ required: true, index: true })
  key: string;
  @Prop({ required: true, enum: ['in-app', 'email', 'sms', 'whatsapp', 'push'], index: true })
  channel: string;
  @Prop({ default: 'en-IN', index: true })
  locale: string;
  @Prop({ required: true })
  title: string;
  @Prop({ required: true })
  body: string;
  @Prop()
  htmlBody?: string;
  @Prop()
  deepLink?: string;
  /** SMS DLT template identifier for provider-side template mapping. */
  @Prop()
  dltTemplateId?: string;
  /** WhatsApp Cloud API template name/language for template messages. */
  @Prop()
  whatsappTemplateName?: string;
  @Prop()
  whatsappLanguage?: string;
  /** Optional Notifee rich push UI configuration (style, image, actions, per-platform overrides). */
  @Prop({ type: Object, default: undefined })
  pushConfig?: Record<string, any>;
  @Prop({ default: 'published', enum: ['draft', 'published', 'archived'], index: true })
  status: string;
  @Prop({ default: true, index: true })
  active: boolean;
  @Prop({ default: 1 })
  version: number;
  @Prop({ default: false })
  locked?: boolean;
  @Prop()
  createdBy?: string;
  @Prop()
  updatedBy?: string;
}

export const NotificationTemplateSchema = SchemaFactory.createForClass(NotificationTemplate);
NotificationTemplateSchema.index(
  { scope: 1, companyId: 1, key: 1, channel: 1, locale: 1, version: -1 },
  { name: 'notification_template_tuple_version' },
);
NotificationTemplateSchema.index(
  { scope: 1, companyId: 1, key: 1, channel: 1, locale: 1, active: 1 },
  { name: 'uniq_active_notification_template', unique: true, partialFilterExpression: { active: true } },
);
