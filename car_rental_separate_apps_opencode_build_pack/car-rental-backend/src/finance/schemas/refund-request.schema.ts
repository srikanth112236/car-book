import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RefundRequestDocument = HydratedDocument<RefundRequest>;

export const REFUND_REQUEST_STATUS = [
  'PendingApproval',
  'Approved',
  'Rejected',
  'Processing',
  'Completed',
  'Failed',
  'Cancelled',
] as const;

@Schema({ timestamps: true })
export class RefundRequest {
  @Prop({ required: true }) refundNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true, index: true }) paymentId: string;
  @Prop() bookingId?: string;
  @Prop() customerId?: string;
  @Prop({ required: true }) amount: number;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop() reason?: string;
  @Prop({
    default: 'PendingApproval',
    enum: REFUND_REQUEST_STATUS,
    index: true,
  })
  status: string;

  @Prop({ required: true }) requestedBy: string;
  @Prop({ default: Date.now }) requestedAt: Date;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() rejectedBy?: string;
  @Prop() rejectedAt?: Date;
  @Prop() rejectionReason?: string;
  @Prop() executedBy?: string;
  @Prop() executedAt?: Date;

  @Prop() provider?: string;
  @Prop() providerRefundId?: string;
  @Prop() providerStatus?: string;
  @Prop({ type: Object }) providerResponse?: Record<string, any>;
  @Prop() gatewayIdempotencyKey?: string;
  @Prop() ledgerPaymentId?: string;
  @Prop({ default: 0 }) attempts?: number;
  @Prop() lastError?: string;

  @Prop({ index: true }) idempotencyKey?: string;
  @Prop({ type: [Object], default: [] }) audit?: Record<string, any>[];
}

export const RefundRequestSchema = SchemaFactory.createForClass(RefundRequest);
RefundRequestSchema.set('strict', 'throw');
RefundRequestSchema.index({ companyId: 1, refundNumber: 1 }, { unique: true });
RefundRequestSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
RefundRequestSchema.index({ companyId: 1, paymentId: 1, requestedAt: -1 });
RefundRequestSchema.index(
  { companyId: 1, providerRefundId: 1 },
  { unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } },
);
