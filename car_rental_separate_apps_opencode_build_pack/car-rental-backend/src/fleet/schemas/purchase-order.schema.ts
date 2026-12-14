import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PurchaseOrderDocument = HydratedDocument<PurchaseOrder>;

@Schema({ timestamps: true, collection: 'purchaseorders' })
export class PurchaseOrder {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) poNumber: string;
  @Prop({ required: true, index: true }) vendorId: string;
  @Prop({ required: true }) vendorName: string;
  @Prop({
    type: [
      {
        partId: String,
        description: String,
        quantity: Number,
        unitCost: Number,
        taxRate: Number,
        receivedQty: Number,
      },
    ],
    default: [],
  })
  items: {
    partId?: string;
    description: string;
    quantity: number;
    unitCost: number;
    taxRate?: number;
    receivedQty?: number;
  }[];
  @Prop({ default: 0 }) subtotal: number;
  @Prop({ default: 0 }) taxAmount: number;
  @Prop({ default: 0 }) total: number;
  @Prop({ default: 'draft', enum: ['draft', 'submitted', 'approved', 'received', 'cancelled'] })
  status: string;
  @Prop() expectedAt?: Date;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() receivedBy?: string;
  @Prop() receivedAt?: Date;
  @Prop() vendorInvoiceNumber?: string;
  @Prop() vendorInvoiceDate?: Date;
  @Prop({ default: 0 }) vendorInvoiceAmount?: number;
  @Prop({ default: 'unmatched', enum: ['unmatched', 'matched', 'variance', 'disputed'] })
  invoiceMatchStatus?: string;
  @Prop() invoiceMatchNotes?: string;
  @Prop() invoiceMatchedBy?: string;
  @Prop() invoiceMatchedAt?: Date;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const PurchaseOrderSchema = SchemaFactory.createForClass(PurchaseOrder);
PurchaseOrderSchema.index({ companyId: 1, poNumber: 1 }, { unique: true });
PurchaseOrderSchema.index({ companyId: 1, vendorId: 1, createdAt: -1 });
PurchaseOrderSchema.index({ companyId: 1, status: 1, createdAt: -1 });
