import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ReferralConfigDocument = HydratedDocument<ReferralConfig>;

@Schema({ timestamps: true })
export class ReferralConfig {
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ default: 100 }) referrerPoints?: number;
  @Prop({ default: 50 }) referredPoints?: number;
  @Prop({ default: 0 }) minimumBooking?: number;
  @Prop({ default: 'RideCompleted' }) qualifyingStatus?: string;
  @Prop() campaignFrom?: Date;
  @Prop() campaignTo?: Date;
  @Prop() maxPerReferrer?: number;
}

export const ReferralConfigSchema = SchemaFactory.createForClass(ReferralConfig);
