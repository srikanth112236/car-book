import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OfferClaimDocument = HydratedDocument<OfferClaim>;

@Schema({ timestamps: true })
export class OfferClaim {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop({ required: true, index: true }) offerId: string;
  @Prop({ required: true }) code: string;
  @Prop() couponCode?: string;
  @Prop({ default: 'claimed', enum: ['claimed', 'redeemed', 'expired'] }) status: string;
  @Prop() claimedAt: Date;
  @Prop() redeemedAt?: Date;
  @Prop() expiresAt?: Date;
}

export const OfferClaimSchema = SchemaFactory.createForClass(OfferClaim);
OfferClaimSchema.index({ companyId: 1, customerId: 1, offerId: 1 }, { unique: true });
