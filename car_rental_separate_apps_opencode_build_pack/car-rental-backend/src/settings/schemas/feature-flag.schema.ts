import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FeatureFlagDocument = HydratedDocument<FeatureFlag>;

export const KNOWN_FLAGS = [
  'multiBranch',
  'customerPortal',
  'rewards',
  'referrals',
  'onlinePayments',
  'advancedReports',
] as const;

export const DEFAULT_FLAGS: Record<string, boolean> = {
  multiBranch: true,
  customerPortal: true,
  rewards: true,
  referrals: true,
  onlinePayments: false,
  advancedReports: true,
};

@Schema({ timestamps: true })
export class FeatureFlag {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) enabled: boolean;
  @Prop() updatedBy?: string;
  @Prop() reason?: string;
}

export const FeatureFlagSchema = SchemaFactory.createForClass(FeatureFlag);
FeatureFlagSchema.index({ companyId: 1, key: 1 }, { unique: true });
