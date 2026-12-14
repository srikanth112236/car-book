import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverRosterOverrideDocument = HydratedDocument<DriverRosterOverride>;

@Schema({ timestamps: true, collection: 'driverrosteroverrides' })
export class DriverRosterOverride {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) driverId: string;
  @Prop({ required: true, index: true }) date: Date;
  @Prop() shiftStart?: string;
  @Prop() shiftEnd?: string;
  @Prop() preferredShift?: string;
  @Prop({ default: 'swap' }) source: string;
  @Prop({ index: true }) requestId?: string;
}

export const DriverRosterOverrideSchema = SchemaFactory.createForClass(DriverRosterOverride);
DriverRosterOverrideSchema.index({ companyId: 1, driverId: 1, date: 1 }, { unique: true });
