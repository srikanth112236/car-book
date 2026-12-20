import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceMessageDocument = HydratedDocument<MarketplaceMessage>;

/**
 * One message in a per-booking marketplace conversation (Phase 6). Kept in a
 * dedicated collection so booking documents stay lean and the existing
 * customer-driver bookingmessages collection stays untouched.
 */
@Schema({ timestamps: true, collection: 'marketplace_messages' })
export class MarketplaceMessage {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop({ required: true, index: true }) bookingNumber: string;
  @Prop({ index: true }) sellerId?: string;
  @Prop({ index: true }) customerId?: string;
  @Prop({ required: true, enum: ['customer', 'seller', 'admin', 'system'] }) senderRole: string;
  @Prop({ required: true }) senderId: string;
  @Prop() senderName?: string;
  @Prop({ required: true, maxlength: 2000 }) body: string;
  @Prop() readByCustomerAt?: Date;
  @Prop() readBySellerAt?: Date;
}

export const MarketplaceMessageSchema = SchemaFactory.createForClass(MarketplaceMessage);
MarketplaceMessageSchema.index({ companyId: 1, bookingId: 1, createdAt: 1 });
MarketplaceMessageSchema.index({ bookingNumber: 1, createdAt: 1 });
MarketplaceMessageSchema.index({ customerId: 1, readByCustomerAt: 1 });
MarketplaceMessageSchema.index({ sellerId: 1, readBySellerAt: 1 });
