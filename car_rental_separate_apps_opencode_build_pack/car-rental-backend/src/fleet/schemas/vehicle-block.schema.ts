import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleBlockDocument = HydratedDocument<VehicleBlock>;

@Schema({ timestamps: true, collection: 'vehicleblocks' })
export class VehicleBlock {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true }) startAt: Date;
  @Prop({ required: true }) endAt: Date;
  @Prop({ default: 'manual', enum: ['manual', 'maintenance', 'hold', 'breakdown'] }) type: string;
  @Prop() reason?: string;
  @Prop() createdBy?: string;
}

export const VehicleBlockSchema = SchemaFactory.createForClass(VehicleBlock);
VehicleBlockSchema.index({ companyId: 1, vehicleId: 1, startAt: 1 });
VehicleBlockSchema.index({ companyId: 1, branchId: 1, startAt: 1 });
