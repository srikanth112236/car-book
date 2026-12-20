import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_VEHICLE_CLASSES } from '../../contracts/ride-domain';

export type RideRateCardDocument = HydratedDocument<RideRateCard>;

/**
 * Versioned Local Rides rate card (Phase 1.2).
 * Collection/index names MUST match rides-index-manifest.ts (`ride_ratecards`).
 * A rateCardId groups immutable versions; only lifecycle fields
 * (effectiveFrom/effectiveTo/active) may change on an existing version.
 */
@Schema({ timestamps: true, collection: 'ride_ratecards' })
export class RideRateCard {
  @Prop({ required: true }) rateCardId: string;
  @Prop({ required: true, min: 1 }) version: number;
  @Prop({ required: true }) companyId: string;
  @Prop({ default: 'INR' }) currency: string;
  @Prop() zoneId?: string;
  @Prop({ enum: ['tier_1', 'tier_2', 'tier_3'] }) cityTier?: string;
  @Prop({ required: true, enum: RIDE_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop() effectiveFrom?: Date;
  @Prop() effectiveTo?: Date;
  @Prop({ required: true, min: 0 }) baseFarePaise: number;
  @Prop({ default: 0, min: 0 }) includedKm: number;
  @Prop({ required: true, min: 0 }) perKmPaise: number;
  @Prop({ default: 0, min: 0 }) perMinPaise: number;
  @Prop({ required: true, min: 0 }) minFarePaise: number;
  @Prop({ type: Object, default: { start: '22:00', end: '05:00' } }) nightWindow: Record<string, any>;
  @Prop({ default: 10000, min: 10000 }) nightMultiplierBps: number;
  @Prop({ default: 5, min: 0 }) waitingFreeMinutes: number;
  @Prop({ default: 0, min: 0 }) waitingPerMinPaise: number;
  @Prop({ default: 2, min: 0 }) freePickupKm: number;
  @Prop({ default: 0, min: 0 }) pickupPerKmPaise: number;
  @Prop({ default: 300, min: 0 }) platformFeePaise: number;
  @Prop({ default: 0, min: 0 }) taxPct: number;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideRateCardSchema = SchemaFactory.createForClass(RideRateCard);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_ratecards`).
RideRateCardSchema.index(
  { companyId: 1, rateCardId: 1, version: 1 },
  { unique: true, name: 'ux_ride_ratecards_company_ratecard_version' },
);
RideRateCardSchema.index(
  { companyId: 1, zoneId: 1, vehicleClass: 1, active: 1, effectiveFrom: -1 },
  { name: 'ix_ride_ratecards_zone_class_active' },
);
RideRateCardSchema.index(
  { companyId: 1, cityTier: 1, vehicleClass: 1, active: 1 },
  { name: 'ix_ride_ratecards_tier_class_active' },
);
