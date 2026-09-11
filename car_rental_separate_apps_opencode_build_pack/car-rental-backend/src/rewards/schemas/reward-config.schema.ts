import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardConfigDocument = HydratedDocument<RewardConfig>;

@Schema({ timestamps: true })
export class RewardConfig {
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ default: 100 }) spendRequired?: number; // e.g. Rs 100
  @Prop({ default: 10 }) pointsEarned?: number; // points per spendRequired
  @Prop({ default: 0 }) minimumBooking?: number;
  @Prop({ default: 1 }) redemptionUnit?: number;
  @Prop({ default: 0.5 }) valuePerUnit?: number; // currency per point
  @Prop({ default: 30 }) maxRedemptionPct?: number;
  @Prop({ default: 365 }) expiryDays?: number;
  @Prop({ default: true }) reverseOnRefund?: boolean;
}

export const RewardConfigSchema = SchemaFactory.createForClass(RewardConfig);
