import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DeliveryPaymentIntentDocument = HydratedDocument<DeliveryPaymentIntent>;

export const DELIVERY_PAYMENT_INTENT_STATUSES = ['pending', 'created', 'paid', 'failed', 'cancelled'] as const;

/**
 * Delivery booking payment intent stub (Chunk 2.7, collection
 * `deliverypaymentintents`). No card data is stored; the provider order id,
 * amount and explicit dev-mode/live disclosure are recorded. A dev adapter
 * intent is always `pending` (never `paid`) because no money is charged.
 */
@Schema({ timestamps: true, collection: 'deliverypaymentintents' })
export class DeliveryPaymentIntent {
  @Prop({ required: true }) intentId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) quoteId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) jobNumber: string;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerOrderId: string;
  @Prop({ required: true, min: 0 }) amountPaise: number;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ required: true, default: 'INR' }) currency: string;
  @Prop({ required: true, default: 'prepaid', enum: ['prepaid'] }) mode: string;
  @Prop({ required: true, enum: DELIVERY_PAYMENT_INTENT_STATUSES, default: 'pending' }) status: string;
  @Prop({ default: false }) devMode: boolean;
  @Prop({ default: false }) live: boolean;
  @Prop({ required: true, maxlength: 500 }) disclosure: string;
  @Prop() ledgerEntryId?: string;
  @Prop() idempotencyKeyHash?: string;
  /** Chunk 8.1: verified webhook capture/settlement metadata. */
  @Prop() paymentReference?: string;
  @Prop() paymentEventId?: string;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop({ maxlength: 300 }) failureReason?: string;
}

export const DeliveryPaymentIntentSchema = SchemaFactory.createForClass(DeliveryPaymentIntent);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliverypaymentintents`).
DeliveryPaymentIntentSchema.index({ intentId: 1 }, { unique: true, name: 'ux_deliverypaymentintents_intent_id' });
DeliveryPaymentIntentSchema.index(
  { companyId: 1, quoteId: 1 },
  { unique: true, name: 'ux_deliverypaymentintents_company_quote' },
);
DeliveryPaymentIntentSchema.index({ jobId: 1 }, { name: 'ix_deliverypaymentintents_job' });
