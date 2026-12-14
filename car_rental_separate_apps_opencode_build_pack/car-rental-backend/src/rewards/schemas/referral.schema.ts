import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ReferralDocument = HydratedDocument<Referral>;

@Schema({ timestamps: true })
export class Referral {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) referrerCustomerId: string;
  @Prop({ required: true }) code: string;
  @Prop() referredCustomerId?: string;
  @Prop() qualifyingBookingId?: string;
  @Prop({
    default: 'Created',
    enum: ['Created', 'SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted', 'Rewarded', 'Expired', 'Rejected'],
  })
  status: string;
  @Prop() campaignId?: string;
  @Prop({ type: Object }) meta?: Record<string, any>;
}

export const ReferralSchema = SchemaFactory.createForClass(Referral);
ReferralSchema.index({ companyId: 1, code: 1 });
