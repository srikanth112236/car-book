import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PAYOUT_SCHEDULE_TYPES } from '../ride-payout-request.rules';

export type RidePayoutScheduleDocument = HydratedDocument<RidePayoutSchedule>;

/**
 * Rider payout schedule config (P1.1, collection `rider_payout_schedules`).
 *
 * One row per (companyId, riderId). `daily`/`weekly` schedules are executed
 * by the payout reconciler ticker when `nextRunAt` is due; the executed
 * payout uses a deterministic schedule-period idempotency key so a schedule
 * period can never pay twice. `manual` means no auto payout.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`rider_payout_schedules`).
 */
@Schema({ timestamps: true, collection: 'rider_payout_schedules' })
export class RidePayoutSchedule {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ required: true, enum: RIDE_PAYOUT_SCHEDULE_TYPES, default: 'manual' })
  schedule: string;
  @Prop({ default: false }) enabled: boolean;
  /** IST weekday for weekly schedules: 0=Sunday .. 6=Saturday. */
  @Prop({ min: 0, max: 6 }) weeklyDay?: number;
  @Prop({ default: 0, min: 0 }) minAmountPaise: number;

  @Prop({ type: Date }) nextRunAt?: Date;
  @Prop({ type: Date }) lastRunAt?: Date;
  @Prop() lastPayoutId?: string;
  @Prop() updatedBy?: string;
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RidePayoutScheduleSchema = SchemaFactory.createForClass(RidePayoutSchedule);

// Keep index names/keys in sync with rides-index-manifest.ts (`rider_payout_schedules`).
RidePayoutScheduleSchema.index(
  { companyId: 1, riderId: 1 },
  { unique: true, name: 'ux_rider_payout_schedules_company_rider' },
);
RidePayoutScheduleSchema.index(
  { enabled: 1, nextRunAt: 1 },
  { name: 'ix_rider_payout_schedules_enabled_next' },
);
RidePayoutScheduleSchema.index(
  { companyId: 1, enabled: 1, nextRunAt: 1 },
  { name: 'ix_rider_payout_schedules_company_enabled_next' },
);
