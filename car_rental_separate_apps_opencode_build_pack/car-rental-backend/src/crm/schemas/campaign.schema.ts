import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CampaignDocument = HydratedDocument<Campaign>;

@Schema({ timestamps: true })
export class Campaign {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ index: true })
  branchId?: string;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true })
  subject: string;

  @Prop({ required: true })
  htmlContent: string;

  @Prop({ required: true, uppercase: true, trim: true })
  discountCode: string;

  @Prop({ default: 'percentage', enum: ['percentage', 'flat'] })
  discountType: 'percentage' | 'flat';

  @Prop({ required: true, min: 0 })
  discountValue: number;

  @Prop()
  validUntil?: Date;

  @Prop({ default: 'all', enum: ['all', 'specific', 'destination'] })
  targetType: 'all' | 'specific' | 'destination';

  @Prop({ type: Object, default: {} })
  targetCriteria?: {
    destinationCities?: string[];
    vehicleCategory?: string;
    customerIds?: string[];
  };

  @Prop({ default: 0 })
  recipientCount: number;

  @Prop({ type: [Object], default: [] })
  recipients: Array<{
    customerId?: string;
    name: string;
    email: string;
    phone?: string;
    status: string;
  }>;

  @Prop({ default: 'email', enum: ['email', 'whatsapp'] })
  channel: 'email' | 'whatsapp';

  @Prop({ default: 'sent', enum: ['sent', 'on_hold', 'draft'] })
  status: 'sent' | 'on_hold' | 'draft';

  @Prop({ default: () => new Date() })
  sentAt: Date;

  @Prop()
  createdBy?: string;
}

export const CampaignSchema = SchemaFactory.createForClass(Campaign);
CampaignSchema.index({ companyId: 1, createdAt: -1 });
