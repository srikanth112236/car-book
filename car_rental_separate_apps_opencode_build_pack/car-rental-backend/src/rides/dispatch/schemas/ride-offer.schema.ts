import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_OFFER_STATUSES } from '../ride-offer-state';

export type RideOfferDocument = HydratedDocument<RideOffer>;

/**
 * Local Rides dispatch offer to a driver (Phase 2.2, collection `ride_offers`).
 *
 * Captures the wave, scoring breakdown and the upfront offer card snapshot.
 * Statuses/transitions live in `../ride-offer-state.ts`; atomic accept +
 * expiry timers land in Phases 2.3/2.4.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_offers`).
 */
@Schema({ timestamps: true, collection: 'ride_offers' })
export class RideOffer {
  @Prop({ required: true }) offerId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() vehicleId?: string;
  @Prop({ default: 0 }) score: number;
  @Prop({ type: Object, default: {} }) scoreBreakdown: Record<string, any>;
  @Prop({ required: true, min: 1, max: 10, default: 1 }) wave: number;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: Date, default: () => new Date() }) sentAt: Date;
  @Prop({ type: Date }) expiredAt?: Date;
  @Prop({ type: Date }) respondedAt?: Date;
  @Prop({ type: Date }) acceptedAt?: Date;
  @Prop({ type: Date }) declinedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ required: true, enum: RIDE_OFFER_STATUSES, default: 'sent' }) status: string;
  @Prop() declineReason?: string;
  @Prop() declineNote?: string;
  @Prop() cancelReason?: string;
  @Prop() deviceId?: string;
  /** Upfront driver offer card snapshot; never includes full customer address/phone. */
  @Prop({ type: Object, default: {} }) offerSnapshot: Record<string, any>;
  /** Optimistic concurrency counter (atomic accept claim uses version/status). */
  @Prop({ default: 0, min: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideOfferSchema = SchemaFactory.createForClass(RideOffer);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_offers`).
RideOfferSchema.index({ offerId: 1 }, { unique: true, name: 'ux_ride_offers_offer_id' });
RideOfferSchema.index({ rideId: 1, status: 1 }, { name: 'ix_ride_offers_ride_status' });
RideOfferSchema.index({ riderId: 1, status: 1 }, { name: 'ix_ride_offers_rider_status' });
RideOfferSchema.index({ expiresAt: 1 }, { name: 'ix_ride_offers_expires_at' });
