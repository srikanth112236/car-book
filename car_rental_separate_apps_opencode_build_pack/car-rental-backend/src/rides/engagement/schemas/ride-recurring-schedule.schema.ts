import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideRecurringScheduleDocument = HydratedDocument<RideRecurringSchedule>;

/**
 * Customer recurring weekday/custom repeat ride schedule (Phase 1, collection
 * `ride_recurring_schedules`). Stores the approved route + vehicle + IST
 * occurrence anchor/repeat days; the scheduler materializes scheduled rides
 * via the existing scheduled-ride flow idempotently.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_recurring_schedules`).
 */
@Schema({ timestamps: true, collection: 'ride_recurring_schedules' })
export class RideRecurringSchedule {
  @Prop({ required: true }) scheduleId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;

  @Prop({ required: true, type: Object }) pickup: Record<string, any>;
  @Prop({ required: true, type: Object }) drop: Record<string, any>;
  @Prop({ required: true }) vehicleType: string;

  @Prop({ required: true, type: Date }) scheduledAt: Date;
  @Prop({ type: [String], default: [] }) repeatDays: string[];

  @Prop({ default: true }) active: boolean;
  @Prop({ type: Date }) nextOccurrenceAt?: Date;
  @Prop({ type: Date }) lastMaterializedAt?: Date;
  @Prop() lastMaterializedIstDate?: string;
  @Prop({ default: 1, min: 1 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideRecurringScheduleSchema = SchemaFactory.createForClass(RideRecurringSchedule);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_recurring_schedules`).
RideRecurringScheduleSchema.index(
  { scheduleId: 1 },
  { unique: true, name: 'ux_ride_recurring_schedules_schedule_id' },
);
RideRecurringScheduleSchema.index(
  { companyId: 1, customerId: 1, createdAt: -1 },
  { name: 'ix_ride_recurring_schedules_company_customer_created' },
);
RideRecurringScheduleSchema.index(
  { active: 1, nextOccurrenceAt: 1 },
  { name: 'ix_ride_recurring_schedules_active_next' },
);
