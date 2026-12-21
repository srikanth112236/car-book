import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PAYMENT_MODES, RIDE_VEHICLE_CLASSES } from '../../contracts/ride-domain';
import { resolveRideQuoteRetentionDays } from '../../schemas/rides-index-manifest';

export type RideQuoteDocument = HydratedDocument<RideQuote>;

/**
 * Signed Local Rides quote snapshot (Phase 1.4, collection `ride_quotes`).
 * Stores only the SHA-256 hash of the signed quote token plus the immutable
 * fare/rate-card/zone snapshot; TTL index purges rows after expiry + retention.
 * Index names/keys MUST match rides-index-manifest.ts (`ride_quotes`).
 */
@Schema({ timestamps: true, collection: 'ride_quotes' })
export class RideQuote {
  @Prop({ required: true }) quoteId: string;
  @Prop({ required: true }) tokenHash: string;
  @Prop({ required: true }) companyId: string;
  /** Set when the quote is bound to a pass-entitled customer (Phase 6.2). */
  @Prop() customerId?: string;
  @Prop({ required: true }) zoneId: string;
  @Prop() cityTier?: string;
  @Prop({ required: true, enum: RIDE_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ enum: RIDE_PAYMENT_MODES }) paymentMode?: string;
  @Prop({ type: Object, required: true }) pickup: Record<string, any>;
  @Prop({ type: Object, required: true }) drop: Record<string, any>;
  @Prop({ required: true, min: 0 }) distanceKm: number;
  @Prop({ required: true, min: 0 }) durationMin: number;
  @Prop({ default: false }) approximate: boolean;
  @Prop({ default: 'unknown' }) distanceSource: string;
  @Prop({ required: true }) rateCardId: string;
  @Prop({ required: true, min: 1 }) rateCardVersion: number;
  @Prop({ type: Object, required: true }) rateCardSnapshot: Record<string, any>;
  @Prop({ type: Object, required: true }) fareSnapshot: Record<string, any>;
  @Prop({ required: true, min: 0 }) commissionBasePaise: number;
  @Prop({ type: Object, default: {} }) appliedSnapshot: Record<string, any>;
  @Prop({ default: false }) passApplied: boolean;
  @Prop({ default: false }) platformFeeWaived: boolean;
  @Prop({ type: [String], default: [] }) allowedPaymentModes: string[];
  @Prop({ type: Object, default: {} }) cancellationPolicy: Record<string, any>;
  @Prop() contractVersion?: string;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: Date }) usedAt?: Date;
  @Prop() rideId?: string;
  @Prop() createdBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideQuoteSchema = SchemaFactory.createForClass(RideQuote);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_quotes`).
RideQuoteSchema.index({ quoteId: 1 }, { unique: true, name: 'ux_ride_quotes_quote_id' });
RideQuoteSchema.index({ tokenHash: 1 }, { unique: true, name: 'ux_ride_quotes_token_hash' });
RideQuoteSchema.index({ companyId: 1, createdAt: -1 }, { name: 'ix_ride_quotes_company_created' });
RideQuoteSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: resolveRideQuoteRetentionDays(process.env) * 86400,
    name: 'ttl_ride_quotes_expires_at',
  },
);
