import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideDailyCounterDocument = HydratedDocument<RideDailyCounter>;

/**
 * Per-driver per-IST-day atomic counter (Phase 3.1, collection
 * `ride_daily_counters`). `completedRides` is the slab position assigned to
 * the completing ride (Rewards v3: rides 1-10 -> 15%, 11-15 -> 12%,
 * 16+ -> 10%).
 * Online/cash counters and the recent payment-mode window support the 40%
 * rolling online rule in later Phase 3 chunks.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_daily_counters`).
 */
@Schema({ timestamps: true, collection: 'ride_daily_counters' })
export class RideDailyCounter {
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) istDayKey: string;
  @Prop({ default: 0, min: 0 }) completedRides: number;
  @Prop({ default: 0, min: 0 }) onlineRides: number;
  @Prop({ default: 0, min: 0 }) cashRides: number;
  @Prop() lastRideId?: string;
  @Prop({ type: Date }) lastCompletedAt?: Date;
  @Prop({ type: [String], default: [] }) recentPaymentModes: string[];
  @Prop({ default: 0, min: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideDailyCounterSchema = SchemaFactory.createForClass(RideDailyCounter);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_daily_counters`).
RideDailyCounterSchema.index(
  { riderId: 1, istDayKey: 1 },
  { unique: true, name: 'ux_ride_daily_counters_rider_day' },
);
RideDailyCounterSchema.index({ companyId: 1, istDayKey: 1 }, { name: 'ix_ride_daily_counters_company_day' });
