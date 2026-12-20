import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OneWayRideDocument = HydratedDocument<OneWayRide>;

export const RIDE_STATUSES = ['draft', 'published', 'paused', 'cancelled'] as const;

export interface RideStop {
  place: string;
  arriveAt?: string;
  cost?: number;
  breakMinutes?: number;
  note?: string;
}

/**
 * One-way scheduled ride listed by a marketplace seller (rental company,
 * partner fleet, owner-operator or sub-vendor; moderators can create on a
 * seller's behalf). The total per-seat fare is basePrice + Σ stop costs.
 */
@Schema({ timestamps: true, collection: 'marketplace_oneway_rides' })
export class OneWayRide {
  @Prop({ required: true, index: true }) rideId: string;
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  /** Asset class of the vehicle operating the ride (car, tempo, bus, ...). */
  @Prop({ required: true, default: 'car' }) assetClass: string;
  /** Route endpoints (city / area text). */
  @Prop({ type: Object, required: true }) route: Record<string, any>;
  @Prop({ required: true, index: true }) departureAt: Date;
  @Prop({ required: true, min: 1 }) seats: number;
  @Prop({ default: 0, min: 0 }) seatsBooked?: number;
  /** Per-seat base fare from route.start to route.end. */
  @Prop({ required: true, min: 0 }) basePrice: number;
  /** Intermediate stops: place, arrival time, per-seat stop cost and break length. */
  @Prop({ type: [Object], default: [] }) stops: RideStop[];
  @Prop({ type: Object, default: {} }) luggage?: Record<string, any>;
  @Prop({ type: [Object], default: [] }) extras?: Record<string, any>[];
  @Prop({ type: Object, default: {} }) cancellationPolicy?: Record<string, any>;
  /** Σ of stop costs. */
  @Prop({ default: 0, min: 0 }) stopsTotal?: number;
  /** basePrice + stopsTotal (per seat). */
  @Prop({ default: 0, min: 0 }) totalPerSeat?: number;
  @Prop({ default: 'draft', enum: RIDE_STATUSES, index: true }) status: string;
  @Prop() publishedAt?: Date;
  @Prop() createdBy?: string;
  /** Set when a moderator created the ride on behalf of a seller. */
  @Prop() onBehalfOf?: string;
}

export const OneWayRideSchema = SchemaFactory.createForClass(OneWayRide);
OneWayRideSchema.index({ status: 1, departureAt: 1 });
OneWayRideSchema.index({ 'route.start': 1, 'route.end': 1 });
OneWayRideSchema.index({ sellerId: 1, status: 1 });
