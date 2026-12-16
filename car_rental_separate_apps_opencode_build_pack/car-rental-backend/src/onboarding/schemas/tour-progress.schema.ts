import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TourProgressDocument = HydratedDocument<TourProgress>;

@Schema({ timestamps: true, collection: 'tour-progress' })
export class TourProgress {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) userId: string;
  @Prop({ required: true }) tourId: string;
  @Prop({ required: true, enum: ['completed', 'dismissed'], default: 'completed' })
  status: string;
  @Prop() completedAt?: Date;
  @Prop() dismissedAt?: Date;
}

export const TourProgressSchema = SchemaFactory.createForClass(TourProgress);
TourProgressSchema.index({ companyId: 1, userId: 1, tourId: 1 }, { unique: true });
