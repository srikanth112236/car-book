import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasPromoRedemptionDocument = HydratedDocument<SaasPromoRedemption>;

@Schema({ timestamps: true, collection: 'saas-promo-redemptions' })
export class SaasPromoRedemption {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) promoCode: string;
  @Prop() paymentId?: string;
  @Prop() razorpayOrderId?: string;
  @Prop({ default: 0 }) discountAmountINR: number;
  @Prop({ default: 'applied', enum: ['applied', 'rejected', 'released'] }) status: string;
}

export const SaasPromoRedemptionSchema = SchemaFactory.createForClass(SaasPromoRedemption);
SaasPromoRedemptionSchema.index({ promoCode: 1, companyId: 1 }, { unique: true });
SaasPromoRedemptionSchema.index({ companyId: 1, createdAt: -1 });
