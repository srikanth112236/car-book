import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AssetClassRegistryDocument = HydratedDocument<AssetClassRegistry>;

/**
 * Metadata-driven asset class definition. The same schema drives backend
 * validation and the dynamic frontend form. companyId is null for platform
 * defaults; a tenant row can override a class later without a code change.
 */
@Schema({ timestamps: true, collection: 'assetclassregistry' })
export class AssetClassRegistry {
  @Prop({ index: true }) companyId?: string;
  @Prop({ required: true, index: true }) code: string;
  @Prop({ required: true }) label: string;
  @Prop({ type: Object, required: true }) attrSchema: Record<string, any>;
  @Prop({ type: [String], default: [] }) requiredCompliance: string[];
  @Prop({ type: [String], default: [] }) operatorQualification: string[];
  @Prop() bookingTemplate?: string;
  @Prop({ type: [String], default: [] }) defaultRateUnits: string[];
  @Prop({ default: 'km', enum: ['km', 'hours'] }) meterType: string;
  @Prop({ default: true }) active: boolean;
}

export const AssetClassRegistrySchema = SchemaFactory.createForClass(AssetClassRegistry);
AssetClassRegistrySchema.index({ companyId: 1, code: 1 }, { unique: true, sparse: true });
AssetClassRegistrySchema.index({ companyId: 1, active: 1 });
