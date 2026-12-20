import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDER_PLAN_DURATION_TYPES } from '../../contracts/common.dto';

export type RiderInvoiceDocument = HydratedDocument<RiderInvoice>;

export const RIDER_INVOICE_STATUSES = [
  'issued',
  'paid',
  'failed',
  'void',
  'refunded',
] as const;
export type RiderInvoiceStatus = (typeof RIDER_INVOICE_STATUSES)[number];

/**
 * Rider plan invoice (Chunk 5.5 schema; purchase/payment lifecycle in Chunk
 * 5.6, collection `riderinvoices`). Amounts are INR rupees rounded to paise.
 * Invoice history is retained 7 years (finance/tax); indexes match
 * `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderinvoices' })
export class RiderInvoice {
  @Prop({ required: true }) invoiceId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) invoiceNumber: string;
  @Prop() subscriptionId?: string;
  @Prop({ required: true }) planCode: string;
  @Prop() planName?: string;
  @Prop({ enum: RIDER_PLAN_DURATION_TYPES, default: 'daily' }) durationType: string;
  @Prop({ min: 1, max: 8760 }) durationHours?: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, min: 0, max: 1000000 }) baseAmount: number;
  @Prop({ required: true, min: 0, max: 100 }) gstPct: number;
  @Prop({ required: true, min: 0, max: 1000000 }) taxAmount: number;
  @Prop({ required: true, min: 0, max: 1000000 }) totalAmount: number;
  @Prop({ required: true, enum: RIDER_INVOICE_STATUSES, default: 'issued' }) status: string;
  @Prop() gateway?: string;
  @Prop() paymentReference?: string;
  /** Chunk 5.6 payment order / disclosure metadata. */
  @Prop() providerOrderId?: string;
  @Prop({ enum: ['purchase', 'renewal'], default: 'purchase' }) kind: string;
  @Prop() failureReason?: string;
  @Prop() paymentEventId?: string;
  @Prop() disclosure?: string;
  @Prop({ default: false }) devMode: boolean;
  @Prop({ default: false }) live: boolean;
  @Prop({ required: true, type: Date, default: () => new Date() }) issuedAt: Date;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) periodStart?: Date;
  @Prop({ type: Date }) periodEnd?: Date;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const RiderInvoiceSchema = SchemaFactory.createForClass(RiderInvoice);

RiderInvoiceSchema.index(
  { invoiceId: 1 },
  { unique: true, name: 'ux_riderinvoices_invoice_id' },
);
RiderInvoiceSchema.index(
  { companyId: 1, invoiceNumber: 1 },
  { unique: true, name: 'ux_riderinvoices_company_number' },
);
RiderInvoiceSchema.index(
  { companyId: 1, riderId: 1, issuedAt: -1 },
  { name: 'ix_riderinvoices_company_rider_issued' },
);
