import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type QuoteDocument = HydratedDocument<Quote>;

@Schema({ timestamps: true })
export class Quote {
  @Prop({ required: true }) quoteNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop() customerId?: string;
  @Prop() leadId?: string;
  @Prop({ type: Object, required: true }) trip: Record<string, any>;
  @Prop({ required: true }) vehicleCategory: string;
  @Prop() packageId?: string;
  @Prop({ default: true }) withDriver: boolean;
  @Prop({ type: [Object], default: [] }) lineItems: any[];
  @Prop({ default: 0 }) subtotal: number;
  @Prop({ default: 0 }) discount: number;
  @Prop({ default: 0 }) tax: number;
  @Prop({ default: 0 }) total: number;
  @Prop() validityUntil?: Date;
  @Prop({ default: 'Draft', enum: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired', 'Converted'] })
  status: string;
}

export const QuoteSchema = SchemaFactory.createForClass(Quote);
QuoteSchema.index({ companyId: 1, quoteNumber: 1 }, { unique: true });
