import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { fieldEncryptionPlugin } from '../../common/security/field-encryption';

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
  Pending: ['Confirmed', 'Cancelled', 'No Show'],
  // Self-drive bookings skip driver steps: Confirmed can go straight to Ride Started
  Confirmed: ['Driver Assigned', 'Ride Started', 'Cancelled', 'No Show'],
  'Driver Assigned': ['Driver Accepted', 'Confirmed', 'Cancelled', 'No Show'],
  'Driver Accepted': ['Driver Arrived', 'Cancelled', 'No Show'],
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
  // Marketplace linkage. Absent for every direct booking, so existing flows
  // are unchanged. commissionSnapshot is frozen at quote time and never
  // recomputed after a commission rule changes.
  @Prop({ index: true }) marketplaceListingId?: string;
  @Prop({ index: true }) sellerId?: string;
  @Prop({ default: false }) marketplace?: boolean;
  @Prop({ type: Object }) commissionSnapshot?: Record<string, any>;
  /** One-way marketplace rental: different return location. */
  @Prop({ default: false }) oneWay?: boolean;
  @Prop({ type: Object }) dropOffLocation?: Record<string, any>;
  /** Instant-book marketplace booking: auto-confirmed at creation. */
  @Prop({ default: false }) instantBook?: boolean;
  // Marketplace booking lifecycle (Phase 5): request vs instant mode, the
  // owner's accept-by deadline and lifecycle timestamps for the shared detail.
  @Prop() marketplaceMode?: string;
  @Prop() marketplaceRequestedAt?: Date;
  @Prop() marketplaceAcceptBy?: Date;
  @Prop() marketplaceConfirmedAt?: Date;
  @Prop() marketplaceStartedAt?: Date;
  @Prop() marketplaceCompletedAt?: Date;
  @Prop() marketplaceRejectedAt?: Date;
  @Prop() marketplaceCancelledAt?: Date;
  @Prop() marketplaceRejectionReason?: string;
  @Prop() marketplaceCancelReason?: string;
  @Prop({ default: 0 }) marketplaceDeposit?: number;
  /** Authenticated customer portal user who owns this marketplace booking. */
  @Prop({ index: true }) marketplaceCustomerUserId?: string;
  @Prop({ required: true }) bookingType: string;
  @Prop() assetClass?: string;
  @Prop({ index: true }) rentalModel?: string;
  @Prop() tripType?: string;
  @Prop() templateCode?: string;
  @Prop({ type: Object, required: true }) trip: Record<string, any>;
  @Prop({ type: [Object], default: [] }) stops?: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) manifest?: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) manifestHistory?: Record<string, any>[];
  /** Wedding & events planning checklist (seeded for event bookings). */
  @Prop({ type: [Object], default: [] }) eventChecklist?: Record<string, any>[];
  @Prop() projectSiteId?: string;
  @Prop({ type: Object }) loadDetails?: Record<string, any>;
  @Prop() rateCardId?: string;
  @Prop() vehicleId?: string;
  @Prop() driverId?: string;
  @Prop({ default: true }) withDriver: boolean;
  @Prop() packageId?: string;
  @Prop({ type: Object, required: true }) pricingSnapshot: Record<string, any>;
  @Prop({ default: 'INR' }) currency?: string;
  @Prop({ default: 'en-IN' }) locale?: string;
  @Prop({ type: Object, default: {} }) discountSnapshot?: Record<string, any>;
  @Prop() couponCode?: string;
  @Prop() couponRedeemedAt?: Date;
  @Prop({ type: Object, default: { paid: 0, balance: 0 } }) paymentSummary?: Record<string, any>;
  @Prop({ default: 0 }) depositAmount?: number;
  @Prop({ default: 'none', enum: ['none', 'held', 'released', 'forfeited'] }) depositStatus?: string;
  @Prop({ type: Object }) noShowPenalty?: Record<string, any>;
  @Prop() depositHeldAt?: Date;
  @Prop() depositReleasedAt?: Date;
  @Prop() depositNotes?: string;
  @Prop({ type: [Object], default: [] }) pendingPaymentOrders?: Record<string, any>[];
  @Prop({ default: 'Draft' }) status: string;
  /** Multi-leg / relay journey parent flag. */
  @Prop({ default: false }) isRelay?: boolean;
  /** Relay journey metadata: hubs, totals, leg summary and completion state. */
  @Prop({ type: Object }) relay?: Record<string, any>;
  /** Optimistic concurrency counter for status changes. */
  @Prop({ default: 0 }) statusVersion?: number;
  /** Guest self-service booking (held Pending until payment). */
  @Prop({ default: false }) publicBooking?: boolean;
  /** Set once terminal-state cleanup has released slots/allocations/status. */
  @Prop() assetsReleasedAt?: Date;
  @Prop({ type: Object }) cancellation?: Record<string, any>;
  @Prop({ type: Object }) assignmentOverride?: Record<string, any>;
  @Prop({ type: Object }) kycDocuments?: Record<string, any>;
  @Prop({ type: Object }) pickupHandover?: Record<string, any>;
  @Prop({ type: Object }) returnHandover?: Record<string, any>;
  @Prop({ type: Object }) usageSettlement?: Record<string, any>;
  @Prop({ type: Object }) digitalContract?: Record<string, any>;
  @Prop({ type: Object, default: {} }) delivery?: Record<string, any>;
  @Prop({ type: Object }) damageWaiver?: Record<string, any>;
  @Prop({ type: Object }) damageCharges?: Record<string, any>;
  @Prop({ type: [Object], default: [] }) evidenceChain?: Record<string, any>[];
  /** Damage evidence linked to booking from self-drive 360 inspections (Chunk 6.3). */
  @Prop({ type: [Object], default: [] }) damageEvidence?: Record<string, any>[];
  @Prop() qrPassToken?: string;
  /** Purpose-bound handover tokens: pickup cannot be reused at return. */
  @Prop() qrPickupToken?: string;
  @Prop() qrReturnToken?: string;
  @Prop() qrPickupVerifiedAt?: Date;
  @Prop() qrReturnVerifiedAt?: Date;
  @Prop() notes?: string;
  @Prop() scheduledAt?: Date;
  @Prop({ default: 4 }) estimatedHours?: number;
  @Prop() completedAt?: Date;
  /** Last applied client action key (offline replay idempotency). */
  @Prop() lastClientActionId?: string;
}

export const BookingSchema = SchemaFactory.createForClass(Booking);
// Fail loudly on undeclared writes (e.g. the damageCharges regression) instead
// of silently dropping persistence fields in strict mode.
BookingSchema.set('strict', 'throw');
BookingSchema.plugin(fieldEncryptionPlugin, { objectFields: ['kycDocuments'] });
BookingSchema.index({ companyId: 1, bookingNumber: 1 }, { unique: true });
BookingSchema.index({ companyId: 1, status: 1 });
BookingSchema.index({ companyId: 1, status: 1, publicBooking: 1, createdAt: 1 });
BookingSchema.index({ companyId: 1, createdAt: 1 });
BookingSchema.index({ companyId: 1, branchId: 1, createdAt: -1 });
BookingSchema.index({ companyId: 1, branchId: 1, status: 1, scheduledAt: 1 });
BookingSchema.index({ companyId: 1, vehicleId: 1, scheduledAt: 1 });
BookingSchema.index({ companyId: 1, driverId: 1, scheduledAt: 1 });
