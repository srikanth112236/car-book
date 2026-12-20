import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceDisputeCaseDocument = HydratedDocument<MarketplaceDisputeCase>;

export const DISPUTE_STATUSES = [
  'open',
  'evidence',
  'response',
  'resolved',
  'appealed',
  'closed',
] as const;

/**
 * One case timeline shared by customer, seller and support for damage,
 * cleanliness, late return, no-show, payment and other marketplace issues.
 */
@Schema({ timestamps: true, collection: 'marketplace_dispute_cases' })
export class MarketplaceDisputeCase {
  @Prop({ required: true, index: true }) caseId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop() bookingId?: string;
  @Prop({ index: true }) customerId?: string;

  @Prop({ required: true, enum: ['customer', 'vendor', 'support', 'system'] }) raisedBy: string;
  @Prop({ required: true }) raisedById: string;
  @Prop({ default: 'other', enum: ['damage', 'cleanliness', 'late_return', 'no_show', 'payment', 'other'] })
  type: string;
  @Prop({ default: 'open', enum: DISPUTE_STATUSES, index: true }) status: string;
  @Prop({ default: 0, min: 0 }) claimedAmount: number;
  @Prop({ default: 0, min: 0 }) deductionAmount: number;
  @Prop({ default: 0, min: 0 }) refundAmount: number;

  @Prop() description?: string;
  @Prop({ type: [Object], default: [] }) evidence?: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) timeline?: Record<string, any>[];
  @Prop() resolution?: string;
  @Prop() resolvedBy?: string;
  @Prop() resolvedAt?: Date;
  @Prop() slaDueAt?: Date;
}

export const MarketplaceDisputeCaseSchema = SchemaFactory.createForClass(MarketplaceDisputeCase);
MarketplaceDisputeCaseSchema.index({ ownerCompanyId: 1, status: 1 });
MarketplaceDisputeCaseSchema.index({ sellerId: 1, createdAt: -1 });
MarketplaceDisputeCaseSchema.index({ bookingId: 1 });
