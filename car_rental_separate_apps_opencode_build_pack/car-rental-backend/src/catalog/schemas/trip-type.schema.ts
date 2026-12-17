import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CatalogTripTypeDocument = HydratedDocument<CatalogTripType>;

/**
 * Tenant-defined trip type (P5). Built-in trip types live in the shared
 * taxonomy; this collection only stores custom rows. Codes are plain strings
 * so packages/quotes/bookings/rate-card rules can reference them.
 */
@Schema({ timestamps: true, collection: 'catalogtriptypes' })
export class CatalogTripType {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) code: string;
  @Prop({ required: true }) label: string;
  @Prop({ required: true }) shortLabel: string;
  @Prop({ default: true }) custom: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const CatalogTripTypeSchema = SchemaFactory.createForClass(CatalogTripType);
CatalogTripTypeSchema.index({ companyId: 1, code: 1 }, { unique: true });
