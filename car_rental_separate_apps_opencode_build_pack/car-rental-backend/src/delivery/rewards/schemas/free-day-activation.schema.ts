import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FreeDayActivationDocument = HydratedDocument<FreeDayActivation>;

/**
 * Per-rider per-IST-day commission-free activation (collection
 * `free_day_activations`). At most one row per rider per IST date; activating
 * a credit marks the whole day commission-free and triggers same-day retro
 * refunds for already completed qualifying trips.
 */
@Schema({ timestamps: true, collection: 'free_day_activations' })
export class FreeDayActivation {
  @Prop({ required: true }) activationId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) istDate: string;
  @Prop({ required: true }) creditId: string;
  @Prop({ required: true, enum: ['active', 'closed'], default: 'active' }) status: string;
  @Prop({ type: Date, required: true }) activatedAt: Date;
  @Prop({ type: Date }) closedAt?: Date;
  @Prop({ default: 0, min: 0 }) commissionSavedPaise: number;
  @Prop({ type: [String], default: [] }) coveredRideIds: string[];
  @Prop({ type: [String], default: [] }) coveredJobIds: string[];
  @Prop({ default: 0, min: 0 }) version: number;
}

export const FreeDayActivationSchema = SchemaFactory.createForClass(FreeDayActivation);

FreeDayActivationSchema.index(
  { companyId: 1, riderId: 1, istDate: 1 },
  { unique: true, name: 'ux_free_day_activations_rider_date' },
);
FreeDayActivationSchema.index(
  { companyId: 1, istDate: 1, status: 1 },
  { name: 'ix_free_day_activations_company_date_status' },
);
