import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceSavedSearchDocument = HydratedDocument<MarketplaceSavedSearch>;

/**
 * A customer's saved marketplace search (Phase 7). `filters` stores the
 * canonical public search query keys; `query` preserves the shareable URL
 * suffix so "View results" restores the exact search mode and filters.
 */
@Schema({ timestamps: true, collection: 'marketplace_saved_searches' })
export class MarketplaceSavedSearch {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop() userId?: string;
  @Prop({ required: true, trim: true, maxlength: 80 }) name: string;
  @Prop({ type: Object, default: {} }) filters: Record<string, any>;
  @Prop({ default: '' }) query: string;
  @Prop({ default: true }) alertsEnabled: boolean;
  @Prop() lastAlertedAt?: Date;
}

export const MarketplaceSavedSearchSchema = SchemaFactory.createForClass(MarketplaceSavedSearch);
MarketplaceSavedSearchSchema.index({ companyId: 1, customerId: 1, createdAt: -1 });
MarketplaceSavedSearchSchema.index({ alertsEnabled: 1 });
