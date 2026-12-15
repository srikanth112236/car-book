import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasInvoiceDocument = HydratedDocument<SaasInvoice>;

@Schema({ timestamps: true, collection: 'saas-invoices' })
export class SaasInvoice {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true })
  invoiceNumber: string;

  @Prop()
  planId?: string;

  @Prop()
  planCode?: string;

  @Prop()
  planName?: string;

  @Prop()
  periodStart?: Date;

  @Prop()
  periodEnd?: Date;

  @Prop({ type: [Object], default: [] })
  lineItems: Record<string, any>[];

  @Prop({ default: 0 })
  subtotal: number;

  @Prop({ default: 0 })
  discount: number;

  @Prop({ default: 0 })
  cgst: number;

  @Prop({ default: 0 })
  sgst: number;

  @Prop({ default: 0 })
  igst: number;

  @Prop({ default: 0 })
  tax: number;

  @Prop({ default: 0 })
  total: number;

  @Prop({ default: 'issued', enum: ['issued', 'paid', 'void', 'refunded'] })
  status: string;

  @Prop()
  paymentId?: string;

  @Prop()
  razorpayOrderId?: string;

  @Prop()
  issuedAt?: Date;

  @Prop()
  dueAt?: Date;

  @Prop()
  paidAt?: Date;

  @Prop()
  gstin?: string;

  @Prop()
  placeOfSupplyStateCode?: string;

  @Prop({ default: '998313' })
  sacCode: string;

  @Prop({ default: false })
  isInterstate: boolean;

  @Prop()
  notes?: string;
}

export const SaasInvoiceSchema = SchemaFactory.createForClass(SaasInvoice);
SaasInvoiceSchema.index({ companyId: 1, invoiceNumber: 1 }, { unique: true });
SaasInvoiceSchema.index(
  { companyId: 1, paymentId: 1 },
  { unique: true, partialFilterExpression: { paymentId: { $type: 'string' } } },
);
SaasInvoiceSchema.index({ companyId: 1, issuedAt: -1 });
