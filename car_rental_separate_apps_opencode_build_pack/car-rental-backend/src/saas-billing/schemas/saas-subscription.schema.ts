import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasSubscriptionDocument = HydratedDocument<SaasSubscription>;

@Schema({ timestamps: true, collection: 'saas-subscriptions' })
export class SaasSubscription {
  @Prop({ required: true, unique: true })
  companyId: string;

  @Prop()
  planId?: string;

  @Prop()
  planCode?: string;

  @Prop()
  planName?: string;

  @Prop({
    default: 'trialing',
    enum: ['trialing', 'active', 'past_due', 'frozen', 'cancelled', 'expired'],
  })
  status: string;

  @Prop({ default: 'monthly', enum: ['monthly', 'yearly'] })
  billingCycle: string;

  @Prop({ default: 0 })
  priceMonthlyINR: number;

  @Prop({ default: 0 })
  pricePaidINR: number;

  @Prop()
  currentPeriodStart?: Date;

  @Prop()
  currentPeriodEnd?: Date;

  @Prop()
  trialEndsAt?: Date;

  @Prop({ default: true })
  autoRenew: boolean;

  @Prop({ default: false })
  cancelAtPeriodEnd: boolean;

  @Prop()
  lastPaymentId?: string;

  @Prop()
  lastInvoiceId?: string;

  @Prop({ type: Object, default: {} })
  metadata?: Record<string, any>;
}

export const SaasSubscriptionSchema = SchemaFactory.createForClass(SaasSubscription);
SaasSubscriptionSchema.index({ companyId: 1, status: 1 });
