import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TyreDocument = HydratedDocument<Tyre>;

export const TYRE_POSITIONS = ['FL', 'FR', 'RL', 'RR', 'RL2', 'RR2', 'SPARE', 'OTHER'] as const;
export const TYRE_STATUSES = ['Fitted', 'Spare', 'Retired', 'Retread'] as const;

@Schema({ timestamps: true, collection: 'tyres' })
export class Tyre {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true }) serial: string;
  @Prop({ default: 'OTHER', enum: TYRE_POSITIONS }) position: string;
  @Prop() brand?: string;
  @Prop() size?: string;
  @Prop({ default: 0, min: 0 }) installOdometer: number;
  @Prop() installDate?: Date;
  @Prop({ default: 0, min: 0 }) treadMm: number;
  @Prop({ default: 'Fitted', enum: TYRE_STATUSES }) status: string;
  @Prop({ default: 0, min: 0 }) cost: number;
  @Prop() vendorName?: string;
  @Prop() removedAt?: Date;
  @Prop() expenseId?: string;
  @Prop({ type: [Object], default: [] }) history?: Record<string, any>[];
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const TyreSchema = SchemaFactory.createForClass(Tyre);
TyreSchema.index({ companyId: 1, vehicleId: 1, status: 1 });
TyreSchema.index({ companyId: 1, serial: 1 }, { unique: true });
