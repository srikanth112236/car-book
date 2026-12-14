import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CatalogueItemDocument = HydratedDocument<CatalogueItem>;

@Schema({ timestamps: true, collection: 'catalogueitems' })
export class CatalogueItem {
  @Prop({ required: true, index: true }) kind: string;
  @Prop({ required: true, index: true }) sourceModel: string;
  @Prop({ required: true }) sourceId: string;
  /** `${sourceModel}:${sourceId}` unique key used to prune rows whose source was deleted. */
  @Prop({ index: true }) sourceKey?: string;
  @Prop({ index: true }) companyId?: string;
  @Prop({ required: true, index: true }) code: string;
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop({ default: 0 }) priceINR: number;
  @Prop({ default: 'month' }) billingPeriod: string;
  @Prop({ default: true, index: true }) active: boolean;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
  @Prop() projectedAt?: Date;
}

export const CatalogueItemSchema = SchemaFactory.createForClass(CatalogueItem);
CatalogueItemSchema.index({ sourceModel: 1, sourceId: 1 }, { unique: true });
CatalogueItemSchema.index({ kind: 1, companyId: 1, active: 1 });
CatalogueItemSchema.index({ code: 1, kind: 1 });
