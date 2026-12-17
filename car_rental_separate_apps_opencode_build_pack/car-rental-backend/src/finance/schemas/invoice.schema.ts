import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type InvoiceDocument = HydratedDocument<Invoice>;

@Schema({ timestamps: true })
export class Invoice {
  @Prop({ required: true }) invoiceNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop({ index: true }) customerId?: string;
  /** `booking` = per-booking invoice; `corporate_monthly` = consolidated monthly statement. */
  @Prop({ default: 'booking', enum: ['booking', 'corporate_monthly'] }) invoiceKind?: string;
  /** Billing period (`YYYY-MM`) for corporate monthly invoices. */
  @Prop() billingPeriod?: string;
  /** Bookings consolidated into a corporate monthly invoice. */
  @Prop({ type: [String], default: [] }) bookingIds?: string[];
  @Prop() dueDate?: Date;
  @Prop({ type: [Object], default: [] }) lineItems: any[];
  @Prop({ default: 0 }) subtotal: number;
  @Prop({ default: 0 }) discount: number;
  @Prop({ default: 0 }) tax: number;
  @Prop({ default: 0 }) total: number;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop({ default: 'en-IN' }) locale?: string;
  @Prop({ default: 0 }) taxableValue: number;
  @Prop({ default: 0 }) damageTotal: number;
  @Prop({ default: 0 }) paid: number;
  @Prop({ default: 0 }) balance: number;
  @Prop({ default: 0 }) depositAmount: number;
  @Prop({ default: 'none' }) depositStatus: string;
  @Prop({ default: '9966' }) sacCode: string;
  @Prop({ default: 0 }) cgst: number;
  @Prop({ default: 0 }) sgst: number;
  @Prop({ default: 0 }) igst: number;
  @Prop({ default: false }) isInterstate: boolean;
  @Prop() gstin?: string;
  @Prop() placeOfSupply?: string;
  @Prop() placeOfSupplyStateCode?: string;
  @Prop({ default: false }) reverseCharge?: boolean;
  @Prop() eInvoiceIrn?: string;
  @Prop() eWayBillNo?: string;
  @Prop({ default: 'not_requested', enum: ['not_requested', 'queued', 'generated', 'failed', 'not_required'] })
  eInvoiceStatus?: string;
  @Prop({ default: 'not_requested', enum: ['not_requested', 'queued', 'generated', 'failed', 'not_required'] })
  eWayBillStatus?: string;
  @Prop() eInvoiceRequestedAt?: Date;
  @Prop() eInvoiceGeneratedAt?: Date;
  @Prop() eWayBillGeneratedAt?: Date;
  @Prop() eInvoiceLastError?: string;
  @Prop({ default: 'Issued', enum: ['Draft', 'Issued', 'Paid', 'Partially Paid', 'Cancelled'] })
  status: string;
  @Prop() issuedAt?: Date;
  @Prop() createdBy?: string;
}

export const InvoiceSchema = SchemaFactory.createForClass(Invoice);
InvoiceSchema.set('strict', 'throw');
InvoiceSchema.index(
  { companyId: 1, bookingId: 1 },
  { unique: true, partialFilterExpression: { bookingId: { $type: 'string' } } },
);
InvoiceSchema.index({ companyId: 1, invoiceNumber: 1 }, { unique: true });
