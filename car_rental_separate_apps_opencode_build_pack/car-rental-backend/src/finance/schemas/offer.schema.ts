import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OfferDocument = HydratedDocument<Offer>;

@Schema({ timestamps: true })
export class Offer {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop({ type: Object, default: {} }) eligibility?: Record<string, any>;
  @Prop({ type: Object, default: {} }) discount?: Record<string, any>;
  @Prop() validFrom?: Date;
  @Prop() validTo?: Date;
  @Prop({ default: 'active', enum: ['active', 'inactive', 'expired'] }) status: string;
}

export const OfferSchema = SchemaFactory.createForClass(Offer);
