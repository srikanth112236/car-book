import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PricingPlanDocument = HydratedDocument<PricingPlan>;

@Schema({ timestamps: true, collection: 'pricingplans' })
export class PricingPlan {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, trim: true, lowercase: true })
  slug: string;

  @Prop({ required: true })
  description: string;

  @Prop({ required: true, min: 0 })
  price: number;

  @Prop({ default: 'per day' })
  period: string;

  @Prop({ type: [String], default: [] })
  features: string[];

  @Prop({ default: 'Get a quote' })
  ctaLabel: string;

  @Prop({ default: '/contact' })
  ctaHref: string;

  @Prop({ default: false })
  featured: boolean;

  @Prop({ default: true, index: true })
  active: boolean;

  @Prop({ default: 0 })
  order: number;

  @Prop()
  badge?: string;
}

export const PricingPlanSchema = SchemaFactory.createForClass(PricingPlan);

PricingPlanSchema.index({ companyId: 1, slug: 1 }, { unique: true });
PricingPlanSchema.index({ companyId: 1, active: 1, order: 1 });
