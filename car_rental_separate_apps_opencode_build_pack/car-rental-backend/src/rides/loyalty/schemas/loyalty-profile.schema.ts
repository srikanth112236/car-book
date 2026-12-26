import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_LOYALTY_AUDIENCES } from '../ride-loyalty.rules';

export type LoyaltyProfileDocument = HydratedDocument<LoyaltyProfile>;

/**
 * Loyalty streak/tier profile (P2.5, collection `loyalty_profiles`).
 *
 * One row per (companyId, audience, subjectId): materialized tier/streak
 * snapshot plus deduped badge awards (each linked to an issued reward grant).
 * Recomputable from completed rides/delivery jobs; grants live in
 * `reward_grants` keyed lifetime so replay/backfill never duplicates.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`loyalty_profiles`).
 */
@Schema({ timestamps: true, collection: 'loyalty_profiles' })
export class LoyaltyProfile {
  @Prop({ required: true }) profileId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: RIDE_LOYALTY_AUDIENCES }) audience: string;
  @Prop({ required: true }) subjectId: string;

  @Prop({ required: true }) tierCode: string;
  @Prop({ required: true, min: 1 }) tierRank: number;
  @Prop({ default: 0, min: 0 }) completedTrips: number;

  @Prop({ default: 0, min: 0 }) weeklyCurrent: number;
  @Prop({ default: 0, min: 0 }) weeklyBest: number;
  @Prop({ default: 0, min: 0 }) monthlyCurrent: number;
  @Prop({ default: 0, min: 0 }) monthlyBest: number;
  @Prop({ default: 0, min: 0 }) dailyCurrent: number;
  @Prop({ default: 0, min: 0 }) dailyBest: number;

  @Prop() currentWeekKey?: string;
  @Prop() currentMonthKey?: string;
  @Prop() currentDayKey?: string;
  @Prop({ type: Date }) lastQualifiedAt?: Date;

  @Prop({ type: [Object], default: [] }) badges: Record<string, any>[];
  @Prop({ type: [String], default: [] }) grantIds: string[];
  @Prop({ required: true, type: Date }) evaluatedAt: Date;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const LoyaltyProfileSchema = SchemaFactory.createForClass(LoyaltyProfile);

// Keep index names/keys in sync with rides-index-manifest.ts (`loyalty_profiles`).
LoyaltyProfileSchema.index(
  { profileId: 1 },
  { unique: true, name: 'ux_loyalty_profiles_profile_id' },
);
LoyaltyProfileSchema.index(
  { companyId: 1, audience: 1, subjectId: 1 },
  { unique: true, name: 'ux_loyalty_profiles_company_audience_subject' },
);
LoyaltyProfileSchema.index(
  { companyId: 1, audience: 1, tierRank: 1, updatedAt: -1 },
  { name: 'ix_loyalty_profiles_company_audience_tier_updated' },
);
LoyaltyProfileSchema.index(
  { companyId: 1, audience: 1, evaluatedAt: -1 },
  { name: 'ix_loyalty_profiles_company_audience_evaluated' },
);
