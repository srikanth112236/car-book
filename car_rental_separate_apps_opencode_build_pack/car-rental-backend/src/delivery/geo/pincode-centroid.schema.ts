import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PincodeCentroidDocument = HydratedDocument<PincodeCentroid>;

/**
 * Seeded pincode centroid collection (Chunk 1.1). Collection name and all
 * indexes are declared in src/delivery/schemas/delivery-index-manifest.ts.
 */
@Schema({ collection: 'pincodecentroids', timestamps: true })
export class PincodeCentroid {
  @Prop({ required: true }) pincode: string;
  @Prop({ required: true }) lat: number;
  @Prop({ required: true }) lng: number;
  @Prop({ required: true, min: 0 }) accuracyKm: number;
  @Prop({ required: true }) precision: string;
  @Prop({ required: true }) source: string;
  @Prop({ required: true }) h3r8: string;
  @Prop({ required: true }) h3r9: string;
  /** GeoJSON Point [lng, lat] - backed by 2dsphere index on `geo`. */
  @Prop({ type: Object, required: true }) geo: { type: string; coordinates: [number, number] };
  @Prop() state?: string;
  @Prop() stateCode?: string;
  @Prop() district?: string;
  @Prop() city?: string;
  @Prop() cityId?: string;
  @Prop() areaType?: string;
  @Prop() datasetSource?: string;
  @Prop() datasetGeneratedAt?: string;
}

export const PincodeCentroidSchema = SchemaFactory.createForClass(PincodeCentroid);
