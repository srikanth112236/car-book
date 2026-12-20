import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DeliveryOfferDocument = HydratedDocument<DeliveryOffer>;

export const OFFER_STATUSES = ['sent', 'accepted', 'declined', 'expired', 'cancelled'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const OFFER_DECLINE_REASONS = [
  'too_far',
  'vehicle_issue',
  'personal',
  'fare_too_low',
  'unsafe_item',
  'other',
] as const;
export type OfferDeclineReason = (typeof OFFER_DECLINE_REASONS)[number];

export function isOpenOfferStatus(status: string): boolean {
  return String(status) === 'sent';
}

/**
 * Dispatch offer to a rider (Chunk 3.1, collection `deliveryoffers`).
 * Captures the wave, matching score/breakdown and the upfront offer snapshot
 * (pickup/drop areas, road km, fare, earnings, weight, item type, prepaid
 * mode) the rider sees before accepting. Offers expire by server clock;
 * acceptance/cancellation semantics land in Chunks 3.4/3.5.
 */
@Schema({ timestamps: true, collection: 'deliveryoffers' })
export class DeliveryOffer {
  @Prop({ required: true }) offerId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ default: 0 }) score: number;
  @Prop({ type: Object, default: {} }) scoreBreakdown: Record<string, any>;
  @Prop({ required: true, min: 1, max: 10, default: 1 }) wave: number;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: Date, default: () => new Date() }) sentAt: Date;
  /** Server-clock expiry timestamp written when an offer TTL lapses. */
  @Prop({ type: Date }) expiredAt?: Date;
  @Prop({ type: Date }) respondedAt?: Date;
  @Prop({ type: Date }) acceptedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ required: true, enum: OFFER_STATUSES, default: 'sent' }) status: string;
  @Prop({ enum: OFFER_DECLINE_REASONS }) declineReason?: string;
  @Prop() declineNote?: string;
  @Prop() cancelReason?: string;
  @Prop() deviceId?: string;
  /** Upfront rider offer payload snapshot; never includes full customer address/phone. */
  @Prop({ type: Object, default: {} }) offerSnapshot: Record<string, any>;
  @Prop({ default: 0, min: 0 }) version: number;
}

export const DeliveryOfferSchema = SchemaFactory.createForClass(DeliveryOffer);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryoffers`).
DeliveryOfferSchema.index({ offerId: 1 }, { unique: true, name: 'ux_deliveryoffers_offer_id' });
DeliveryOfferSchema.index({ jobId: 1, status: 1 }, { name: 'ix_deliveryoffers_job_status' });
DeliveryOfferSchema.index(
  { riderId: 1, status: 1, expiresAt: 1 },
  { name: 'ix_deliveryoffers_rider_status_expiry' },
);
