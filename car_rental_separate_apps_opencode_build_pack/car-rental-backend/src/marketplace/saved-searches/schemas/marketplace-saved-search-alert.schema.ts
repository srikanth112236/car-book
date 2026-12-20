import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceSavedSearchAlertDocument = HydratedDocument<MarketplaceSavedSearchAlert>;

/**
 * One alert per (saved search, listing). The unique index guarantees a
 * listing can never alert the same saved search twice, even when a listing is
 * suspended and reinstated or evaluated concurrently.
 */
@Schema({ timestamps: true, collection: 'marketplace_saved_search_alerts' })
export class MarketplaceSavedSearchAlert {
  @Prop({ required: true, index: true }) searchId: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop({ required: true }) listingId: string;
  @Prop() listingCode?: string;
  @Prop() listingTitle?: string;
  @Prop() alertedAt?: Date;
}

export const MarketplaceSavedSearchAlertSchema = SchemaFactory.createForClass(MarketplaceSavedSearchAlert);
MarketplaceSavedSearchAlertSchema.index({ searchId: 1, listingId: 1 }, { unique: true });
