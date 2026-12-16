import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PaymentDocument = HydratedDocument<Payment>;

@Schema({ timestamps: true })
export class Payment {
  @Prop({ required: true }) paymentNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop({ index: true }) customerId?: string;
  @Prop({ required: true }) amount: number;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop({ required: true }) method: string;
  @Prop() provider?: string;
  @Prop() providerReference?: string;
  @Prop({
    default: 'Paid',
    enum: ['Pending', 'Processing', 'Paid', 'Failed', 'Partially Refunded', 'Refunded'],
  })
  status: string;
  @Prop() paidAt?: Date;
  @Prop() notes?: string;
  @Prop() proofUrl?: string;
  @Prop() receiptUrl?: string;
  @Prop() createdBy?: string;
  @Prop({ index: true }) idempotencyKey?: string;
  @Prop({ index: true }) couponCode?: string;
  @Prop({ default: 0 }) refundedAmount?: number;
  @Prop({ index: true }) refundOfPaymentId?: string;
  @Prop({ index: true }) refundRequestId?: string;
  @Prop({ type: [Object], default: [] }) audit?: Record<string, any>[];
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);
PaymentSchema.set('strict', 'throw');
PaymentSchema.index({ companyId: 1, paymentNumber: 1 }, { unique: true });
PaymentSchema.index({ companyId: 1, branchId: 1, createdAt: -1 });
// Compound unique indexes must use a partial filter instead of `sparse`.
// `companyId` is always present, so a sparse compound index would still index
// documents with a missing optional key as `null` and reject the second manual
// payment / refund for the tenant.
PaymentSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
PaymentSchema.index(
  { companyId: 1, providerReference: 1 },
  { unique: true, partialFilterExpression: { providerReference: { $type: 'string' } } },
);
PaymentSchema.index({ companyId: 1, refundOfPaymentId: 1 });
PaymentSchema.index(
  { companyId: 1, refundRequestId: 1 },
  { unique: true, partialFilterExpression: { refundRequestId: { $type: 'string' } } },
);
