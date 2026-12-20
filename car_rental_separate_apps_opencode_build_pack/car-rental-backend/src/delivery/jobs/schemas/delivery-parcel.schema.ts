import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_PARCEL_CATEGORIES } from '../../contracts/common.dto';

export type DeliveryParcelDocument = HydratedDocument<DeliveryParcel>;

/**
 * Delivery parcel snapshot (Chunk 2.5, collection `deliveryparcels`).
 * D1/Phase 1: exactly one parcel record per job (unique jobId).
 */
@Schema({ timestamps: true, collection: 'deliveryparcels' })
export class DeliveryParcel {
  @Prop({ required: true }) parcelId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ enum: DELIVERY_PARCEL_CATEGORIES }) category?: string;
  @Prop() description?: string;
  @Prop({ required: true, min: 0.01, max: 2000 }) weightKg: number;
  @Prop({ type: Object, required: true, default: {} }) dimensions: Record<string, any>;
  @Prop({ min: 0 }) volumeCbm?: number;
  @Prop({ type: Number, default: null }) declaredValue?: number | null;
  @Prop({ default: false }) fragile: boolean;
  @Prop({ default: false }) coldChain: boolean;
  @Prop({ default: false }) loadingHelp: boolean;
  @Prop({ default: false }) prohibitedAttestation: boolean;
  @Prop({ type: [String], default: [] }) photos: string[];
}

export const DeliveryParcelSchema = SchemaFactory.createForClass(DeliveryParcel);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryparcels`).
DeliveryParcelSchema.index({ jobId: 1 }, { unique: true, name: 'ux_deliveryparcels_job' });
