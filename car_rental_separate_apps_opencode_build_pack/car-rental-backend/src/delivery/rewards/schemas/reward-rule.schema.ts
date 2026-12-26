import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardRuleDocument = HydratedDocument<RewardRule>;

/** Versioned reward rule definition (collection `reward_rules`). */
@Schema({ timestamps: true, collection: 'reward_rules' })
export class RewardRule {
  @Prop({ required: true }) ruleId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) programId: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop({ required: true, enum: ['captain', 'customer'] }) audience: string;
  @Prop({
    required: true,
    enum: [
      'completed_trips',
      'rated_trips',
      'rating_avg',
      'active_days',
      'streak_days',
      'completed_rides',
      'value_rides',
    ],
  })
  metric: string;
  @Prop({ enum: ['all', 'rides', 'delivery'], default: 'all' }) serviceScope: string;
  @Prop({
    required: true,
    enum: ['day', 'week', 'month', 'quarter', 'half_year', 'year'],
  })
  periodType: string;
  @Prop({ required: true, min: 0 }) threshold: number;
  @Prop({ min: 0 }) minSample?: number;
  @Prop({ min: 0 }) minRideFarePaise?: number;
  @Prop({ enum: ['bike', 'auto', 'cab'] }) vehicleCategory?: string;
  @Prop({ min: 0 }) minTripsPerDay?: number;
  @Prop({ required: true, enum: ['bonus_paise', 'commission_free_day', 'cashback_paise'] })
  rewardType: string;
  @Prop({ min: 0 }) rewardValuePaise?: number;
  @Prop({ min: 0 }) rewardDays?: number;
  @Prop({ min: 0 }) maxRides?: number;
  @Prop() requiresPass?: boolean;
  @Prop({ min: 0, max: 10000 }) minAcceptanceRateBps?: number;
  @Prop({ min: 0, max: 10000 }) maxCancelRateBps?: number;
  @Prop({ min: 0, max: 3650 }) creditExpiryDays?: number;
  @Prop({ default: 1, min: 1 }) maxPerPeriod: number;
  @Prop({ default: true }) stackable: boolean;
  @Prop({ default: true }) active: boolean;
  @Prop({ type: Date }) effectiveFrom?: Date;
  @Prop({ type: Date }) effectiveTo?: Date;
  @Prop({ default: 100, min: 0 }) displayOrder: number;
  @Prop({ default: 1, min: 1 }) version: number;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const RewardRuleSchema = SchemaFactory.createForClass(RewardRule);

RewardRuleSchema.index(
  { companyId: 1, programId: 1, code: 1 },
  { unique: true, name: 'ux_reward_rules_program_code' },
);
RewardRuleSchema.index(
  { companyId: 1, audience: 1, active: 1 },
  { name: 'ix_reward_rules_company_audience_active' },
);
