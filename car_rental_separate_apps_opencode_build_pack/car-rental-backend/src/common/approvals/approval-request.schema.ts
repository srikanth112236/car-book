import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ApprovalRequestDocument = HydratedDocument<ApprovalRequest>;

@Schema({ timestamps: true, collection: 'approvalrequests' })
export class ApprovalRequest {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) entityType: string;
  @Prop({ required: true }) entityId: string;
  @Prop({ required: true }) action: string;
  @Prop({ default: 0 }) amount: number;
  @Prop() reason?: string;
  @Prop({ default: 'pending', enum: ['pending', 'approved', 'rejected', 'cancelled', 'executed', 'failed'], index: true })
  status: string;
  @Prop() requestedBy?: string;
  @Prop() decidedBy?: string;
  @Prop() decidedAt?: Date;
  @Prop() decisionNote?: string;
  @Prop() executedAt?: Date;
  @Prop() executionError?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const ApprovalRequestSchema = SchemaFactory.createForClass(ApprovalRequest);
ApprovalRequestSchema.set('strict', 'throw');
ApprovalRequestSchema.index({ companyId: 1, status: 1, createdAt: -1 });
