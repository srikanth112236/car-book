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
  @Prop() assetClass?: string;
  @Prop({ index: true }) rentalModel?: string;
  @Prop() tripType?: string;
  @Prop() templateCode?: string;
  @Prop({ type: [Object], default: [] }) stops?: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) manifest?: Record<string, any>[];
  @Prop() projectSiteId?: string;
  @Prop({ type: Object }) loadDetails?: Record<string, any>;
  @Prop() rateCardId?: string;
  @Prop() packageId?: string;
  @Prop({ default: true }) withDriver: boolean;
  @Prop({ type: [Object], default: [] }) lineItems: any[];
  @Prop({ type: Object }) usageTerms?: Record<string, any>;
  @Prop({ default: 0 }) subtotal: number;
  @Prop({ default: 0 }) discount: number;
  @Prop() discountCode?: string;
  @Prop({ type: Object }) discountSnapshot?: Record<string, any>;
  @Prop({ default: 0 }) tax: number;
  @Prop({ default: 0 }) total: number;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop({ default: 'en-IN' }) locale?: string;
  @Prop({ default: false }) taxInclusive?: boolean;
  @Prop({ default: false }) isInterstate?: boolean;
  @Prop() placeOfSupplyStateCode?: string;
  @Prop() validityUntil?: Date;
  @Prop({ default: 'Draft', enum: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired', 'Converted'] })
  status: string;
}

export const QuoteSchema = SchemaFactory.createForClass(Quote);
QuoteSchema.index({ companyId: 1, quoteNumber: 1 }, { unique: true });
QuoteSchema.index({ companyId: 1, branchId: 1, createdAt: -1 });
