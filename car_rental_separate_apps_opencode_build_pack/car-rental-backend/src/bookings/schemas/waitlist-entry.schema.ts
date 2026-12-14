import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type WaitlistEntryDocument = HydratedDocument<WaitlistEntry>;

@Schema({ timestamps: true, collection: 'waitlistentries' })
export class WaitlistEntry {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ index: true }) vehicleId?: string;
  @Prop() assetClass?: string;
  @Prop() customerId?: string;
  @Prop({ required: true }) customerName: string;
  @Prop() phone?: string;
  @Prop({ required: true }) fromAt: Date;
  @Prop({ required: true }) toAt: Date;
  @Prop({ default: 'waiting', enum: ['waiting', 'offered', 'converted', 'expired', 'cancelled'], index: true })
  status: string;
  @Prop() offeredAt?: Date;
  @Prop() offeredBookingId?: string;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const WaitlistEntrySchema = SchemaFactory.createForClass(WaitlistEntry);
WaitlistEntrySchema.index({ companyId: 1, vehicleId: 1, status: 1, fromAt: 1 });
WaitlistEntrySchema.index({ companyId: 1, branchId: 1, status: 1, createdAt: -1 });
