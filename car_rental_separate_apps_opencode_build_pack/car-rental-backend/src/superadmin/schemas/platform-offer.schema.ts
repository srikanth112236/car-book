import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PlatformOfferDocument = HydratedDocument<PlatformOffer>;

@Schema({ timestamps: true })
export class PlatformOffer {
  @Prop({ required: true }) title: string;
  @Prop({ required: true, unique: true }) code: string;
  @Prop({ required: true, default: 10 }) discountPercent: number;
  @Prop({ required: true }) description: string;
  @Prop({ default: 'all' }) targetTier: string;
  @Prop({ default: 'active', enum: ['active', 'expired', 'disabled'] }) status: string;
  @Prop() validTill?: Date;
}

export const PlatformOfferSchema = SchemaFactory.createForClass(PlatformOffer);
