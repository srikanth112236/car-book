import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantWebhookDocument = HydratedDocument<TenantWebhook>;

@Schema({ timestamps: true, collection: 'tenant-webhooks' })
export class TenantWebhook {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) url: string;
  @Prop({ type: [String], default: ['*'] }) events: string[];
  @Prop({ required: true }) secret: string;
  @Prop({ default: true }) active: boolean;
  @Prop() lastStatus?: string;
  @Prop() lastError?: string;
  @Prop() lastDeliveredAt?: Date;
  @Prop() createdBy?: string;
}

export const TenantWebhookSchema = SchemaFactory.createForClass(TenantWebhook);
TenantWebhookSchema.index({ companyId: 1, active: 1 });
