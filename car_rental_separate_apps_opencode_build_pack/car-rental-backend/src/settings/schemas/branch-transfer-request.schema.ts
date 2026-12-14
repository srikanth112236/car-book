import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BranchTransferRequestDocument = HydratedDocument<BranchTransferRequest>;

export const BRANCH_TRANSFER_STATUSES = [
  'Pending',
  'Approved',
  'Rejected',
  'Cancelled',
  'Completed',
  'Failed',
] as const;

@Schema({ timestamps: true, collection: 'branchtransferrequests' })
export class BranchTransferRequest {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) requestNumber: string;
  @Prop({ required: true, index: true }) sourceBranchId: string;
  @Prop({ required: true, index: true }) targetBranchId: string;
  @Prop({ type: [String], default: [] }) entities: string[];
  @Prop({ default: false }) moveStaff: boolean;
  @Prop({ type: Object, default: {} }) counts: Record<string, number>;
  @Prop({ type: Object, default: {} }) countsAtExecution?: Record<string, number>;
  @Prop({ required: true, enum: BRANCH_TRANSFER_STATUSES, default: 'Pending', index: true })
  status: string;
  @Prop({ required: true }) requestedBy: string;
  @Prop() requestedByName?: string;
  @Prop({ default: Date.now }) requestedAt: Date;
  @Prop() decidedBy?: string;
  @Prop() decidedByName?: string;
  @Prop() decidedAt?: Date;
  @Prop({ default: false }) selfApproved?: boolean;
  @Prop() rejectionReason?: string;
  @Prop() cancelledBy?: string;
  @Prop() cancelledAt?: Date;
  @Prop() executedAt?: Date;
  @Prop() executionError?: string;
}

export const BranchTransferRequestSchema = SchemaFactory.createForClass(BranchTransferRequest);
BranchTransferRequestSchema.index({ companyId: 1, requestNumber: 1 }, { unique: true });
BranchTransferRequestSchema.index({ companyId: 1, status: 1, requestedAt: -1 });
BranchTransferRequestSchema.index({ companyId: 1, sourceBranchId: 1, targetBranchId: 1 });
