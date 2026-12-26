import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MilestoneProgressDocument = HydratedDocument<MilestoneProgress>;

/**
 * Per-subject/period/rule progress counters (collection `milestone_progress`).
 * Populated by the Phase 3 milestone engine; created now so indexes exist
 * before the engine is enabled.
 */
@Schema({ timestamps: true, collection: 'milestone_progress' })
export class MilestoneProgress {
  @Prop({ required: true }) progressId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: ['captain', 'customer'] }) audience: string;
  @Prop({ required: true }) subjectId: string;
  @Prop({ required: true }) periodType: string;
  @Prop({ required: true }) periodKey: string;
  @Prop({ required: true }) ruleId: string;
  @Prop({ default: 0, min: 0 }) completedTrips: number;
  @Prop({ default: 0, min: 0 }) completedRides: number;
  @Prop({ default: 0, min: 0 }) qualifyingDeliveryJobs: number;
  @Prop({ default: 0, min: 0 }) ratedTrips: number;
  @Prop({ default: 0 }) ratingSum: number;
  @Prop({ default: 0, min: 0 }) activeDays: number;
  @Prop({ default: 0, min: 0 }) streakDays: number;
  @Prop({ default: 0, min: 0 }) valueRides: number;
  @Prop({ default: 10000, min: 0, max: 10000 }) acceptanceRateBps: number;
  @Prop({ default: 0, min: 0, max: 10000 }) cancelRateBps: number;
  @Prop({ default: 0 }) currentValue: number;
  @Prop({ default: 0, min: 0 }) target: number;
  @Prop({ default: false }) achieved: boolean;
  @Prop({ type: Date }) achievedAt?: Date;
  @Prop() rewardStatus?: string;
  @Prop({ default: 1, min: 1 }) ruleVersion: number;
  @Prop({ type: [String], default: [] }) appliedEventIds: string[];
  @Prop({ type: Date }) reconciledAt?: Date;
  @Prop({ default: 0, min: 0 }) version: number;
}

export const MilestoneProgressSchema = SchemaFactory.createForClass(MilestoneProgress);

MilestoneProgressSchema.index(
  { companyId: 1, audience: 1, subjectId: 1, periodType: 1, periodKey: 1, ruleId: 1 },
  { unique: true, name: 'ux_milestone_progress_key' },
);
MilestoneProgressSchema.index(
  { companyId: 1, audience: 1, subjectId: 1 },
  { name: 'ix_milestone_progress_subject' },
);
