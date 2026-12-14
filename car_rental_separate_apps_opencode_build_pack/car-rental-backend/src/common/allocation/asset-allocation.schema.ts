import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AssetAllocationDocument = HydratedDocument<AssetAllocation>;

@Schema({ timestamps: true, collection: 'asset_allocations' })
export class AssetAllocation {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, default: 'vehicle', index: true }) assetType: string;
  @Prop({ required: true, index: true }) assetId: string;
  @Prop({ required: true, index: true }) source: string;
  @Prop({ required: true, index: true }) sourceId: string;
  @Prop({ required: true, index: true }) startAt: Date;
  @Prop({ required: true, index: true }) endAt: Date;
  @Prop({ default: 'active', enum: ['active', 'released', 'expired'], index: true }) status: string;
  @Prop() releasedAt?: Date;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const AssetAllocationSchema = SchemaFactory.createForClass(AssetAllocation);
AssetAllocationSchema.index({ companyId: 1, assetId: 1, startAt: 1, endAt: 1 });
AssetAllocationSchema.index({ companyId: 1, source: 1, sourceId: 1 }, { unique: true });
AssetAllocationSchema.index({ companyId: 1, status: 1, endAt: 1 });
