import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FxRateDocument = HydratedDocument<FxRate>;

@Schema({ timestamps: true })
export class FxRate {
  /** Quote units per 1 INR. INR is the platform pivot currency. */
  @Prop({ required: true, uppercase: true, trim: true, index: true })
  quoteCurrency: string;

  @Prop({ required: true, min: 0 })
  ratePerInr: number;

  /** UTC midnight for the publication day. */
  @Prop({ required: true, index: true })
  effectiveDate: Date;

  @Prop({ default: 'manual', enum: ['manual', 'seed', 'import'] })
  source: string;

  @Prop() createdBy?: string;
  @Prop() note?: string;
}

export const FxRateSchema = SchemaFactory.createForClass(FxRate);
FxRateSchema.index({ quoteCurrency: 1, effectiveDate: 1 }, { unique: true });
FxRateSchema.index({ effectiveDate: -1, quoteCurrency: 1 });
