import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RiderShiftPlanDocument = HydratedDocument<RiderShiftPlan>;

/**
 * Rider shift plan (P1.3, collection `rider_shift_plans`).
 * One plan per (companyId, riderId): recurring IST windows the captain
 * intends to stay online, with optional window-start reminders.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`rider_shift_plans`).
 */
@Schema({ timestamps: true, collection: 'rider_shift_plans' })
export class RiderShiftPlan {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ type: [Object], default: [] }) windows: Record<string, any>[];
  @Prop({ default: false }) remindersEnabled: boolean;
  @Prop() lastReminderKey?: string;
  @Prop({ type: Date }) lastReminderAt?: Date;
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RiderShiftPlanSchema = SchemaFactory.createForClass(RiderShiftPlan);

// Keep index names/keys in sync with rides-index-manifest.ts (`rider_shift_plans`).
RiderShiftPlanSchema.index(
  { companyId: 1, riderId: 1 },
  { unique: true, name: 'ux_rider_shift_plans_company_rider' },
);
RiderShiftPlanSchema.index(
  { remindersEnabled: 1, updatedAt: -1 },
  { name: 'ix_rider_shift_plans_reminders_updated' },
);
