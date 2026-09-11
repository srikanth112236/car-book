import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type LeadActivityDocument = HydratedDocument<LeadActivity>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class LeadActivity {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) leadId: string;
  @Prop({ required: true }) type: string;
  @Prop() message?: string;
  @Prop({ type: Object }) meta?: Record<string, any>;
  @Prop() createdBy?: string;
}

export const LeadActivitySchema = SchemaFactory.createForClass(LeadActivity);
