import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasChangeOrderDocument = HydratedDocument<SaasChangeOrder>;

@Schema({ timestamps: true, collection: 'saas-change-orders' })
export class SaasChangeOrder {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() fromPlanId?: string;
  @Prop({ required: true }) toPlanId: string;
  @Prop({ default: 'monthly', enum: ['monthly', 'yearly'] }) billingCycle: string;
  @Prop() effectiveAt?: Date;
  @Prop({ default: 0 }) creditAmountINR: number;
  @Prop({ default: 0 }) chargeAmountINR: number;
  @Prop({ default: 0 }) amountDueINR: number;
  @Prop({ default: 'pending_payment', enum: ['draft', 'pending_payment', 'applied', 'cancelled'] }) status: string;
  @Prop() createdBy?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const SaasChangeOrderSchema = SchemaFactory.createForClass(SaasChangeOrder);
SaasChangeOrderSchema.index({ companyId: 1, createdAt: -1 });
