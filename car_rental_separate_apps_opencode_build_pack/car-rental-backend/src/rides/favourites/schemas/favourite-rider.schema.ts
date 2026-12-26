import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FavouriteRiderDocument = HydratedDocument<FavouriteRider>;

@Schema({ collection: 'favourite_riders', timestamps: true })
export class FavouriteRider {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  customerId: string;

  @Prop({ required: true, index: true })
  riderId: string;

  @Prop({ default: '' })
  riderName: string;

  @Prop({ default: '' })
  vehicleClass: string;

  @Prop({ default: 1 })
  totalTripsWith: number;

  @Prop({ type: Date, default: () => new Date() })
  lastRideAt: Date;

  @Prop({ default: true })
  active: boolean;
}

export const FavouriteRiderSchema = SchemaFactory.createForClass(FavouriteRider);
FavouriteRiderSchema.index(
  { companyId: 1, customerId: 1, riderId: 1 },
  { unique: true },
);
FavouriteRiderSchema.index({ companyId: 1, riderId: 1, active: 1 });
