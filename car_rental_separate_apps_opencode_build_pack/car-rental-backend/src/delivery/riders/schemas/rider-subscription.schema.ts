import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  DELIVERY_VEHICLE_CLASSES,
  RIDER_PLAN_DURATION_TYPES,
} from '../../contracts/common.dto';

export type RiderSubscriptionDocument = HydratedDocument<RiderSubscription>;

export const RIDER_SUBSCRIPTION_STATUSES = [
  'scheduled',
  'active',
  'renewal_due',
  'grace',
  'past_due',
  'expired',
  'cancelled_at_period_end',
  'admin_suspended',
] as const;
export type RiderSubscriptionStatus = (typeof RIDER_SUBSCRIPTION_STATUSES)[number];

/**
 * Rider plan subscription snapshot (Chunk 3.2 supporting model; collection
 * `ridersubscriptions`). The hard eligibility gate checks status/window,
 * company, zone/class coverage and fair-use quota. Purchase/renewal lifecycle
 * lands in Track 5.6. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ridersubscriptions' })
export class RiderSubscription {
  @Prop({ required: true }) subscriptionId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) planCode: string;
  @Prop({ enum: RIDER_PLAN_DURATION_TYPES, default: 'daily' }) durationType: string;
  @Prop({ min: 0, max: 8760 }) durationHours?: number;
  @Prop({ required: true, enum: RIDER_SUBSCRIPTION_STATUSES, default: 'scheduled' }) status: string;
  @Prop({ required: true, type: Date }) startsAt: Date;
  @Prop({ required: true, type: Date }) endsAt: Date;
  @Prop({ type: Date }) graceEndsAt?: Date;
  @Prop({ default: false }) autoRenew: boolean;
  @Prop({ default: 0, min: 0 }) jobsUsed: number;
  @Prop({ min: 0 }) jobQuotaFairUse?: number;
  @Prop({ type: [String], enum: DELIVERY_VEHICLE_CLASSES, default: [] }) vehicleClasses: string[];
  @Prop({ type: [String], default: [] }) zoneIds: string[];
  @Prop({ min: 0, max: 100 }) commissionRate?: number;
  @Prop({ min: 0, max: 10 }) priorityDispatchWeight?: number;
  @Prop({ min: 0 }) price?: number;
  @Prop({ min: 0, max: 100 }) gstPct?: number;

  /** Chunk 5.6 plan snapshot + payment/renewal lifecycle metadata. */
  @Prop() planId?: string;
  @Prop() planName?: string;
  @Prop({ min: 0 }) taxAmount?: number;
  @Prop({ min: 0 }) totalAmount?: number;
  @Prop({ min: 0, max: 720, default: 0 }) gracePeriodHours: number;
  @Prop({ default: false }) autoRenewAllowed: boolean;
  @Prop() refundPolicy?: string;
  @Prop() invoiceId?: string;
  @Prop() paymentOrderId?: string;
  @Prop() provider?: string;
  @Prop() gateway?: string;
  @Prop() paymentReference?: string;
  @Prop({ enum: ['pending', 'paid', 'failed'], default: 'pending' }) paymentStatus: string;
  @Prop() disclosure?: string;
  @Prop({ default: false }) devMode: boolean;
  @Prop({ default: false }) live: boolean;
  @Prop({ type: Date }) paymentPendingExpiresAt?: Date;
  @Prop({ type: Date }) activatedAt?: Date;
  @Prop({ default: 0, min: 0 }) renewalCount: number;
  @Prop({ type: Date }) lastPaymentAt?: Date;
  @Prop() lastPaymentEventId?: string;
  @Prop({ default: false }) cancelAtPeriodEnd: boolean;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop() cancelReason?: string;
  @Prop() failureReason?: string;
  @Prop({ type: [String], default: [] }) processedWebhookEvents: string[];

  /** Chunk 5.7 fair-use usage counters (idempotent per jobId). */
  @Prop({ type: [String], default: [] }) countedJobIds: string[];
  @Prop({ type: Date }) lastJobCompletedAt?: Date;
}

export const RiderSubscriptionSchema = SchemaFactory.createForClass(RiderSubscription);
// Keep index names/keys/partial filters in sync with delivery-index-manifest.ts.
RiderSubscriptionSchema.index(
  { subscriptionId: 1 },
  { unique: true, name: 'ux_ridersubscriptions_subscription_id' },
);
RiderSubscriptionSchema.index(
  { riderId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'active' },
    name: 'ux_ridersubscriptions_one_active_per_rider',
  },
);
RiderSubscriptionSchema.index({ riderId: 1, endsAt: -1 }, { name: 'ix_ridersubscriptions_rider_ends' });
RiderSubscriptionSchema.index(
  { companyId: 1, paymentOrderId: 1 },
  { name: 'ix_ridersubscriptions_company_payment_order' },
);
