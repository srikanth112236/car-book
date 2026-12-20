import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplacePoolDocument = HydratedDocument<MarketplacePool>;

export const POOL_STATUSES = ['open', 'full', 'departed', 'completed', 'cancelled'] as const;

/**
 * Carpool / shared-seat trip for cars and bikes. Seat capacity is enforced with
 * an atomic `$inc` guarded by `$expr: seatsTaken < seatsTotal`, so two joins
 * can never oversell the last seat.
 */
@Schema({ timestamps: true, collection: 'marketplace_pools' })
export class MarketplacePool {
  @Prop({ required: true, unique: true }) poolId: string;
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  @Prop({ required: true, index: true }) listingId: string;
  @Prop({ required: true }) assetClass: string;
  @Prop({ type: Object, default: {} }) route?: Record<string, any>;
  @Prop({ required: true }) departureAt: Date;
  @Prop({ default: 1, min: 1 }) seatsTotal: number;
  @Prop({ default: 0, min: 0 }) seatsTaken: number;
  @Prop({ default: 0, min: 0 }) pricePerSeat: number;
  @Prop({ default: 'open', enum: POOL_STATUSES, index: true }) status: string;
  @Prop({ type: [Object], default: [] }) seats: Record<string, any>[];
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const MarketplacePoolSchema = SchemaFactory.createForClass(MarketplacePool);
MarketplacePoolSchema.index({ listingId: 1, status: 1, departureAt: 1 });
MarketplacePoolSchema.index({ sellerId: 1, departureAt: -1 });
