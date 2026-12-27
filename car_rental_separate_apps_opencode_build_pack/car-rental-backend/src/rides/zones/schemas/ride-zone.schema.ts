import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PAYMENT_MODES, RIDE_VEHICLE_CLASSES } from '../../contracts/ride-domain';

export type RideZoneDocument = HydratedDocument<RideZone>;

/**
 * Local Rides zone capability config (Phase 1.1).
 *
 * Collection + index names MUST match `src/rides/schemas/rides-index-manifest.ts`
 * (`ridezones`). Tenant scoped by `companyId`.
 */
@Schema({ timestamps: true, collection: 'ridezones' })
export class RideZone {
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) city: string;
  @Prop({ required: true, enum: ['tier_1', 'tier_2', 'tier_3'] }) tier: string;
  @Prop({ type: [String], default: [] }) pincodes: string[];
  @Prop({ type: Object }) polygonGeoJson?: Record<string, any>;
  @Prop({ type: Object }) bbox?: { minLng: number; minLat: number; maxLng: number; maxLat: number };
  @Prop({ default: 60, min: 1 }) maxRoadKm: number;
  @Prop({ type: [String], enum: RIDE_VEHICLE_CLASSES, default: ['BIKE', 'AUTO'] })
  enabledVehicleClasses: string[];
  @Prop({ type: [String], enum: RIDE_PAYMENT_MODES, default: ['online'] })
  paymentMethods: string[];
  @Prop({ type: Object, default: {} }) serviceHours: Record<string, any>;
  @Prop({ type: Object, default: {} }) supportCoverageWindow: Record<string, any>;
  @Prop({ default: false }) fallbackDistanceAllowed: boolean;
  @Prop({ type: Object, default: {} }) permitFlags: Record<string, boolean>;
  /**
   * Compliance-gated launch mode config (Phase 5.6). Optional: absent means
   * unconfigured (legacy non-prod dev behavior; fail-closed in production).
   * Normalized/validated by `normalizeRideZoneLaunchConfig`.
   */
  @Prop({ type: Object }) launchConfig?: Record<string, any>;
  @Prop({ type: Object, default: {} }) cancellationPolicy: Record<string, any>;
  @Prop({ default: 'marginal_15_12_10_v1' }) commissionRuleRef: string;
  @Prop({ type: Object, default: {} }) minimumSupply: Record<string, any>;
  @Prop({ default: true }) active: boolean;
  /** Incremented on every inactive -> active transition for versioned launch/reactivation alerts. */
  @Prop({ default: 0 }) activationVersion?: number;
  @Prop() lastDeactivatedAt?: Date;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideZoneSchema = SchemaFactory.createForClass(RideZone);

// Keep index names/keys in sync with rides-index-manifest.ts (`ridezones`).
RideZoneSchema.index({ companyId: 1, zoneId: 1 }, { unique: true, name: 'ux_ridezones_company_zone' });
RideZoneSchema.index({ companyId: 1, active: 1 }, { name: 'ix_ridezones_company_active' });
RideZoneSchema.index({ companyId: 1, pincodes: 1 }, { name: 'ix_ridezones_company_pincodes' });
RideZoneSchema.index({ companyId: 1, city: 1, tier: 1 }, { name: 'ix_ridezones_company_city_tier' });
