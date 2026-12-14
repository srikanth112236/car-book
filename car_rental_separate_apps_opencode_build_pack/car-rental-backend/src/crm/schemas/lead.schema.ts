import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type LeadDocument = HydratedDocument<Lead>;

@Schema({ timestamps: true })
export class Lead {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) leadNumber: string;
  @Prop({ required: true }) source: string;
  @Prop({ type: Object }) sourceDetails?: Record<string, any>;
  @Prop() customerId?: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) phone: string;
  @Prop() email?: string;
  @Prop() pickup?: string;
  @Prop() drop?: string;
  @Prop() travelDate?: Date;
  @Prop() pickupTime?: string;
  @Prop() passengers?: number;
  @Prop() vehicleCategory?: string;
  @Prop() vehicleModel?: string;
  @Prop() tripType?: string;
  @Prop({ default: 0 }) estimatedValue?: number;
  @Prop({ default: 'medium', enum: ['low', 'medium', 'high', 'urgent'] }) priority: string;
  @Prop({
    default: 'New',
    enum: ['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed', 'Lost', 'Cancelled'],
  })
  status: string;
  @Prop() assignedUserId?: string;
  @Prop({ type: [String], default: [] }) tags: string[];
  @Prop() notes?: string;
  @Prop() lastContactedAt?: Date;
  @Prop() nextFollowUpAt?: Date;
  @Prop() lostReason?: string;
  @Prop({ default: 0 }) score?: number;
  @Prop({ default: 'Cold', enum: ['Hot', 'Warm', 'Cold'] }) scoreGrade?: string;
  @Prop({ type: Object, default: {} }) scoreBreakdown?: Record<string, number>;
}

export const LeadSchema = SchemaFactory.createForClass(Lead);
LeadSchema.index({ companyId: 1, status: 1 });
LeadSchema.index({ companyId: 1, assignedUserId: 1 });
LeadSchema.index({ companyId: 1, phone: 1 });
LeadSchema.index({ companyId: 1, score: -1 });
LeadSchema.index({ companyId: 1, leadNumber: 1 }, { unique: true });
LeadSchema.index({ companyId: 1, branchId: 1, createdAt: -1 });
