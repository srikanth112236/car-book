import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardProgramDocument = HydratedDocument<RewardProgram>;

/** Admin-configurable rewards program (collection `reward_programs`). */
@Schema({ timestamps: true, collection: 'reward_programs' })
export class RewardProgram {
  @Prop({ required: true }) programId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop({ required: true, enum: ['captain', 'customer', 'both'], default: 'both' }) audience: string;
  @Prop({
    required: true,
    enum: ['draft', 'active', 'paused', 'archived'],
    default: 'draft',
  })
  status: string;
  @Prop({ required: true, enum: ['INR'], default: 'INR' }) currency: string;
  @Prop({ type: Date }) effectiveFrom?: Date;
  @Prop({ type: Date }) effectiveTo?: Date;
  @Prop({ default: 0, min: 0 }) monthlyBudgetCapPaise: number;
  @Prop({ default: 0, min: 0 }) monthlyCashbackBudgetCapPaise: number;
  @Prop({ default: 10_000, min: 0 }) parcelMinValuePaise: number;
  @Prop({ default: false }) settleRemainderAtMonthEnd: boolean;
  @Prop({ default: 90, min: 0, max: 3650 }) creditExpiryDays: number;
  // v3 customer instant ride-discount configuration (platform-funded).
  @Prop({ default: 500, min: 0, max: 10000 }) customerDiscountNoPassBps: number;
  @Prop({ default: 1000, min: 0, max: 10000 }) customerDiscountPassBps: number;
  @Prop({ type: [Number], default: [1, 3, 5] }) customerDiscountNoPassRideOrdinals: number[];
  @Prop({ default: true }) customerDiscountPassAllRides: boolean;
  @Prop({ default: 3000, min: 0 }) customerDiscountNoPassPerRideCapPaise: number;
  @Prop({ default: 14900, min: 0 }) customerDiscountNoPassMonthlyCapPaise: number;
  @Prop({ default: 5000, min: 0 }) customerDiscountPassPerRideCapPaise: number;
  @Prop({ default: 34900, min: 0 }) customerDiscountPassMonthlyCapPaise: number;
  @Prop({ default: 6000, min: 0 }) customerDiscountMinTripFarePaise: number;
  @Prop({ default: 'platform', enum: ['platform'] }) customerDiscountFunding: string;
  @Prop({ default: 'fare_before_tax', enum: ['fare_before_tax'] }) customerDiscountBase: string;
  @Prop({ default: true }) active: boolean;
  @Prop({ default: 1, min: 1 }) version: number;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const RewardProgramSchema = SchemaFactory.createForClass(RewardProgram);

RewardProgramSchema.index(
  { companyId: 1, code: 1 },
  { unique: true, name: 'ux_reward_programs_company_code' },
);
RewardProgramSchema.index(
  { companyId: 1, status: 1 },
  { name: 'ix_reward_programs_company_status' },
);
