import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RateCardDocument = HydratedDocument<RateCard>;

@Schema({ timestamps: true, collection: 'ratecards' })
export class RateCard {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) assetClass: string;
  @Prop() customerId?: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: true }) active: boolean;
  @Prop({ default: false }) taxInclusive: boolean;
  @Prop({ type: [Object], default: [] }) rules: Record<string, any>[];
  @Prop() createdBy?: string;
}

export const RateCardSchema = SchemaFactory.createForClass(RateCard);
RateCardSchema.index({ companyId: 1, branchId: 1, assetClass: 1, name: 1 });
RateCardSchema.index({ companyId: 1, assetClass: 1, active: 1 });
