import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES } from '../contracts/common.dto';

export type DeliveryQuoteDocument = HydratedDocument<DeliveryQuote>;

/**
 * Signed delivery quote snapshot (Chunk 2.4, collection `deliveryquotes`).
 * Stores only the hash of the signed quote token, the full immutable pricing
 * snapshot/line items, expiry and one-use flags. Index names/keys mirror
 * delivery-index-manifest.ts.
 */
@Schema({ timestamps: true, collection: 'deliveryquotes' })
export class DeliveryQuote {
  @Prop({ required: true }) quoteId: string;
  @Prop({ required: true }) quoteTokenHash: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ type: Object, required: true }) pickup: Record<string, any>;
  @Prop({ type: Object, required: true }) drop: Record<string, any>;
  @Prop({ required: true, min: 0 }) distanceKm: number;
  @Prop({ required: true, min: 0 }) durationMin: number;
  @Prop({ default: false }) approximate: boolean;
  @Prop({ default: 'unknown' }) distanceSource: string;
  @Prop({ required: true, enum: DELIVERY_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ type: Object, required: true }) parcel: Record<string, any>;
  @Prop({ type: [Object], required: true, default: [] }) lineItems: Array<{ code: string; label: string; amount: number }>;
  @Prop({ required: true, min: 0 }) subtotal: number;
  @Prop({ required: true, min: 0, max: 100 }) taxPct: number;
  @Prop({ required: true, min: 0 }) tax: number;
  @Prop({ required: true, min: 0 }) total: number;
  @Prop({ default: 0, min: 0 }) payoutPreview: number;
  @Prop({ type: Object, required: true }) pricingRuleSnapshot: Record<string, any>;
  @Prop({ type: [Object], default: [] }) cancellationSchedule: Array<Record<string, any>>;
  @Prop({ type: Object, default: {} }) insurance: Record<string, any>;
  @Prop({ default: true }) capacityFitConfirmed: boolean;
  @Prop() pickupZoneId?: string;
  @Prop() dropZoneId?: string;
  @Prop({ type: Date }) pickupSlotAt?: Date;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: Date }) usedAt?: Date;
  @Prop() bookingId?: string;
  @Prop() createdBy?: string;
}

export const DeliveryQuoteSchema = SchemaFactory.createForClass(DeliveryQuote);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryquotes`).
DeliveryQuoteSchema.index({ quoteId: 1 }, { unique: true, name: 'ux_deliveryquotes_quote_id' });
DeliveryQuoteSchema.index({ companyId: 1, createdAt: -1 }, { name: 'ix_deliveryquotes_company_created' });
DeliveryQuoteSchema.index({ expiresAt: 1 }, { name: 'ix_deliveryquotes_expires_at' });
