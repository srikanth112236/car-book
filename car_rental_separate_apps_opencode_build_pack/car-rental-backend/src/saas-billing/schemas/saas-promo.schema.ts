import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaaSPromoDocument = HydratedDocument<SaaSPromo>;

@Schema({ timestamps: true })
export class SaaSPromo {
  @Prop({ required: true, uppercase: true, trim: true, unique: true })
  code: string;

  @Prop({ required: true, enum: ['percentage', 'flat'] })
  discountType: string;

  @Prop({ required: true, min: 0 })
  discountValue: number; // e.g. 20 for 20% or 500 for ₹500 flat off

  @Prop()
  validUntil?: Date;

  @Prop({ default: 100 })
  maxUses: number;

  @Prop({ default: 0 })
  usedCount: number;

  @Prop({ default: true })
  active: boolean;

  @Prop()
  description?: string;
}

export const SaaSPromoSchema = SchemaFactory.createForClass(SaaSPromo);
