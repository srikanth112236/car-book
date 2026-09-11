import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardAccountDocument = HydratedDocument<RewardAccount>;

@Schema({ timestamps: true })
export class RewardAccount {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop({ default: 0 }) currentBalance: number;
  @Prop({ default: 0 }) lifetimeEarned: number;
  @Prop({ default: 0 }) lifetimeRedeemed: number;
}

export const RewardAccountSchema = SchemaFactory.createForClass(RewardAccount);
RewardAccountSchema.index({ companyId: 1, customerId: 1 }, { unique: true });
