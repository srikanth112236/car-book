import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CustomerReviewDocument = HydratedDocument<CustomerReview>;

@Schema({ timestamps: true })
export class CustomerReview {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop() driverId?: string;
  @Prop({ required: true, min: 1, max: 5 }) rating: number;
  @Prop({ maxlength: 2000 }) comment?: string;
  @Prop({ default: 'published', enum: ['pending', 'published', 'rejected'] }) status: string;
  @Prop() staffResponse?: string;
  // Marketplace linkage (Wave F). Direct bookings leave these unset.
  @Prop({ index: true }) sellerId?: string;
  @Prop() marketplaceListingId?: string;
  @Prop({ default: false }) marketplace?: boolean;
  @Prop() sellerReply?: string;
  @Prop() sellerRepliedAt?: Date;
  @Prop({ type: Object }) driverDispute?: {
    status?: string;
    reason?: string;
    raisedAt?: Date;
  };
}

export const CustomerReviewSchema = SchemaFactory.createForClass(CustomerReview);
CustomerReviewSchema.index({ companyId: 1, customerId: 1, bookingId: 1 }, { unique: true });
CustomerReviewSchema.index({ companyId: 1, driverId: 1, createdAt: -1 });
