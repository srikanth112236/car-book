import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FreeDayCreditDocument = HydratedDocument<FreeDayCredit>;

/**
 * Commission-free day credit wallet entry (collection `free_day_credits`).
 * Credits are not date-locked: a captain activates one on any IST day and the
 * whole day's qualifying trips are charged 0% commission.
 */
@Schema({ timestamps: true, collection: 'free_day_credits' })
export class FreeDayCredit {
  @Prop({ required: true }) creditId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() sourceRuleId?: string;
  @Prop() sourcePeriodKey?: string;
  @Prop({ required: true, enum: ['available', 'used', 'expired'], default: 'available' })
  status: string;
  @Prop() usedIstDate?: string;
  @Prop({ min: 0 }) commissionSavedPaise?: number;
  @Prop({ type: Date, default: () => new Date() }) grantedAt: Date;
  @Prop({ type: Date }) expiresAt?: Date;
  @Prop({ type: Date }) usedAt?: Date;
  @Prop({ default: 0, min: 0 }) version: number;
}

export const FreeDayCreditSchema = SchemaFactory.createForClass(FreeDayCredit);

FreeDayCreditSchema.index(
  { creditId: 1 },
  { unique: true, name: 'ux_free_day_credits_credit_id' },
);
FreeDayCreditSchema.index(
  { companyId: 1, riderId: 1, status: 1 },
  { name: 'ix_free_day_credits_rider_status' },
);
FreeDayCreditSchema.index(
  { companyId: 1, riderId: 1, usedIstDate: 1 },
  { name: 'ix_free_day_credits_rider_date' },
);
