import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideDocument = HydratedDocument<Ride>;

export const FLEET_RIDE_MODEL = 'FleetRide';

@Schema({ timestamps: true, collection: 'rides' })
export class Ride {
  @Prop({ required: true }) rideNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) bookingId: string;
  @Prop() driverId?: string;
  @Prop() vehicleId?: string;
  @Prop() scheduledPickup?: Date;
  @Prop() actualArrival?: Date;
  @Prop() startedAt?: Date;
  @Prop() endedAt?: Date;
  @Prop() startKm?: number;
  @Prop() endKm?: number;
  @Prop({ default: 0 }) extraKm?: number;
  @Prop({ default: 0 }) extraHours?: number;
  @Prop({ default: 0 }) waitingMinutes?: number;
  @Prop({ default: 0 }) toll?: number;
  @Prop({ default: 0 }) parking?: number;
  @Prop({ default: 0 }) otherCharges?: number;
  @Prop() notes?: string;
  @Prop() otp?: string;
  @Prop({ default: 'Scheduled', enum: ['Scheduled', 'Accepted', 'Rejected', 'Arrived', 'Started', 'Completed', 'Cancelled'] })
  status: string;
  @Prop() rejectReason?: string;
  @Prop({ index: true }) lastClientActionId?: string;
  @Prop() lastClientActionAt?: Date;
}

export const RideSchema = SchemaFactory.createForClass(Ride);
RideSchema.index({ companyId: 1, rideNumber: 1 }, { unique: true });
RideSchema.index({ companyId: 1, bookingId: 1 });
RideSchema.index({ companyId: 1, status: 1 });
