import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BookingDocument = HydratedDocument<Booking>;

export const BOOKING_FLOW = [
  'Draft',
  'Pending',
  'Confirmed',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'Ride Started',
  'Ride In Progress',
  'Completed',
];
export const BOOKING_TERMINAL = ['Cancelled', 'No Show', 'Refunded'];

const TRANSITIONS: Record<string, string[]> = {
  Draft: ['Pending', 'Cancelled'],
  Pending: ['Confirmed', 'Cancelled'],
  // Self-drive bookings skip driver steps: Confirmed can go straight to Ride Started
  Confirmed: ['Driver Assigned', 'Ride Started', 'Cancelled'],
  'Driver Assigned': ['Driver Accepted', 'Confirmed', 'Cancelled'],
  'Driver Accepted': ['Driver Arrived', 'Cancelled'],
  'Driver Arrived': ['Ride Started', 'Cancelled', 'No Show'],
  'Ride Started': ['Ride In Progress', 'Cancelled'],
  'Ride In Progress': ['Completed', 'Cancelled'],
  Completed: ['Refunded'],
  Cancelled: [],
  'No Show': ['Refunded'],
  Refunded: [],
};

export function canTransition(from: string, to: string): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

@Schema({ timestamps: true })
export class Booking {
  @Prop({ required: true }) bookingNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop() customerId?: string;
  @Prop() leadId?: string;
  @Prop() quoteId?: string;
  @Prop({ required: true }) bookingType: string;
  @Prop({ type: Object, required: true }) trip: Record<string, any>;
  @Prop() vehicleId?: string;
  @Prop() driverId?: string;
  @Prop({ default: true }) withDriver: boolean;
  @Prop() packageId?: string;
  @Prop({ type: Object, required: true }) pricingSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) discountSnapshot?: Record<string, any>;
  @Prop({ type: Object, default: { paid: 0, balance: 0 } }) paymentSummary?: Record<string, any>;
  @Prop({ default: 'Draft' }) status: string;
  @Prop({ type: Object }) cancellation?: Record<string, any>;
  @Prop({ type: Object }) assignmentOverride?: Record<string, any>;
  @Prop({ type: Object }) kycDocuments?: Record<string, any>;
  @Prop({ type: Object }) pickupHandover?: Record<string, any>;
  @Prop({ type: Object }) returnHandover?: Record<string, any>;
  @Prop({ type: Object }) digitalContract?: Record<string, any>;
  @Prop() qrPassToken?: string;
  @Prop() notes?: string;
  @Prop() scheduledAt?: Date;
  @Prop({ default: 4 }) estimatedHours?: number;
  @Prop() completedAt?: Date;
}

export const BookingSchema = SchemaFactory.createForClass(Booking);
BookingSchema.index({ companyId: 1, bookingNumber: 1 }, { unique: true });
BookingSchema.index({ companyId: 1, status: 1 });
BookingSchema.index({ companyId: 1, vehicleId: 1, scheduledAt: 1 });
BookingSchema.index({ companyId: 1, driverId: 1, scheduledAt: 1 });
