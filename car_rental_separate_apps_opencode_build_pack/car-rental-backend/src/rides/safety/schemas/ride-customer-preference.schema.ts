import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PREFERENCE_TAGS } from '../ride-preferences.rules';

export type RideCustomerPreferenceDocument = HydratedDocument<RideCustomerPreference>;

/**
 * Minimal passenger ride preference profile (Phase 6.5, collection
 * `ride_customer_preferences`). Stored for later; not consumed by quote,
 * dispatch, pricing or matching yet. Index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ride_customer_preferences' })
export class RideCustomerPreference {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ default: false }) quietRide: boolean;
  @Prop({ default: false }) acPreferred: boolean;
  @Prop({ default: false }) extraLuggage: boolean;
  @Prop({ type: [String], enum: RIDE_PREFERENCE_TAGS, default: [] }) tags: string[];
  @Prop() updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideCustomerPreferenceSchema = SchemaFactory.createForClass(RideCustomerPreference);

RideCustomerPreferenceSchema.index(
  { companyId: 1, customerId: 1 },
  { unique: true, name: 'ux_ride_customer_preferences_company_customer' },
);
