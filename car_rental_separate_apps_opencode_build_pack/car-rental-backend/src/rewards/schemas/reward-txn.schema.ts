import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardTxnDocument = HydratedDocument<RewardTxn>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class RewardTxn {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop({
    required: true,
    enum: ['ride_earned', 'referral_earned', 'promotional', 'redeemed', 'expired', 'manual_adjustment', 'reversal'],
  })
  type: string;
  @Prop({ required: true }) points: number; // signed: earn +, redeem -
  @Prop({ required: true }) balanceAfter: number;
  @Prop() bookingId?: string;
  @Prop() referralId?: string;
  @Prop() expiresAt?: Date;
  @Prop() description?: string;
  @Prop() actor?: string;
  @Prop({ index: true }) idempotencyKey?: string;
}

export const RewardTxnSchema = SchemaFactory.createForClass(RewardTxn);
RewardTxnSchema.index({ companyId: 1, idempotencyKey: 1 }, { sparse: true });
