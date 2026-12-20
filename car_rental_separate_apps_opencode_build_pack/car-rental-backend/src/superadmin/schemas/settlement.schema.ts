import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SettlementDocument = HydratedDocument<Settlement>;

@Schema({ timestamps: true })
export class Settlement {
  @Prop({ required: true, unique: true }) settlementId: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) partnerEmail?: string;
  @Prop({ required: true }) tenantName: string;
  @Prop({ required: true }) grossAmount: number;
  @Prop({ required: true }) platformFee: number;
  @Prop({ required: true }) netPayout: number;
  @Prop() razorpayRouteTransferId?: string;
  @Prop({ default: 'pending', enum: ['processed', 'pending', 'failed', 'rejected', 'approved'] }) status: string;
  @Prop() processedAt?: Date;
  // Marketplace settlement batch (Wave E). Existing partner settlements omit these.
  @Prop({ index: true }) sellerId?: string;
  @Prop() periodFrom?: Date;
  @Prop() periodTo?: Date;
  @Prop({ default: 0 }) entryCount?: number;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() notes?: string;
}

export const SettlementSchema = SchemaFactory.createForClass(Settlement);
SettlementSchema.index({ companyId: 1, status: 1, createdAt: -1 });
