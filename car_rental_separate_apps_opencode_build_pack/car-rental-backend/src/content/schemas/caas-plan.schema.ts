import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CaasPlanDocument = HydratedDocument<CaasPlan>;

@Schema({ timestamps: true, collection: 'caasplans' })
export class CaasPlan {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, trim: true, lowercase: true })
  slug: string;

  @Prop({ required: true })
  description: string;

  @Prop({ required: true, min: 0 })
  monthlyPrice: number;

  @Prop({ default: 12 })
  termMonths: number;

  @Prop({ default: 1000 })
  kmPerMonth: number;

  @Prop({ default: 0 })
  deposit: number;

  @Prop({ type: [String], default: [] })
  features: string[];

  @Prop({ default: 'Car' })
  vehicleClass: string;

  @Prop()
  badge?: string;

  @Prop({ default: false })
  featured: boolean;

  @Prop({ default: true, index: true })
  active: boolean;

  @Prop({ default: 0 })
  order: number;
}

export const CaasPlanSchema = SchemaFactory.createForClass(CaasPlan);

CaasPlanSchema.index({ companyId: 1, slug: 1 }, { unique: true });
CaasPlanSchema.index({ companyId: 1, active: 1, order: 1 });
