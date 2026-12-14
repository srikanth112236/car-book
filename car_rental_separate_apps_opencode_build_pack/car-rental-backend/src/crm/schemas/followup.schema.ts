import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FollowUpDocument = HydratedDocument<FollowUp>;

@Schema({ timestamps: true })
export class FollowUp {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) leadId: string;
  @Prop() customerId?: string;
  @Prop() assignedUserId?: string;
  @Prop({ required: true }) dueAt: Date;
  @Prop() reminderAt?: Date;
  @Prop({ default: 'pending', enum: ['pending', 'completed', 'cancelled', 'rescheduled'] })
  status: string;
  @Prop() note?: string;
  @Prop() completedAt?: Date;
  @Prop({
    enum: ['connected', 'no-answer', 'busy', 'call-back', 'quote-requested', 'negotiation', 'confirmed', 'lost', 'wrong-number', 'other'],
  })
  outcome?: string;
  @Prop() resultNote?: string;
  @Prop() completedBy?: string;
  @Prop() rescheduledFromId?: string;
}

export const FollowUpSchema = SchemaFactory.createForClass(FollowUp);
FollowUpSchema.index({ companyId: 1, status: 1, dueAt: 1 });
