import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasSubscriptionPaymentDocument = HydratedDocument<SaasSubscriptionPayment>;

@Schema({ timestamps: true })
export class SaasSubscriptionPayment {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) adminEmail: string;

  @Prop({ required: true, enum: ['trial_activation', 'plan_subscription'] })
  paymentType: string;

  @Prop()
  planId?: string;

  @Prop({ required: true, min: 0 })
  amountINR: number;

  @Prop({ required: true, min: 0, default: 0 })
  amountPaise: number;

  @Prop({ default: 'INR' })
  currency: string;

  @Prop({ required: true, unique: true })
  razorpayOrderId: string;

  @Prop()
  razorpayPaymentId?: string;

  @Prop()
  razorpaySignature?: string;

  @Prop({ default: 'created', enum: ['created', 'paid', 'failed'] })
  status: string;

  @Prop()
  paidAt?: Date;

  @Prop({ enum: ['monthly', 'yearly'] })
  billingCycle?: string;

  @Prop()
  appliedPromoCode?: string;

  @Prop()
  discountAmountINR?: number;
}

export const SaasSubscriptionPaymentSchema = SchemaFactory.createForClass(SaasSubscriptionPayment);
