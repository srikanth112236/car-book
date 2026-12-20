import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PAYMENT_MODES } from '../../contracts/ride-domain';

export type RidePaymentIntentDocument = HydratedDocument<RidePaymentIntent>;

export const RIDE_PAYMENT_INTENT_PHASES = ['end_of_ride', 'prepaid'] as const;
export const RIDE_PAYMENT_INTENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'cancelled',
  'expired',
] as const;
export const RIDE_PAYMENT_INTENT_PROVIDER_STATES = ['creating', 'created', 'failed'] as const;

/**
 * Per-ride payment intent/order (Phase 4.1, collection `ride_payment_intents`).
 *
 * One intent per `(companyId, rideId, mode)` with a deterministic `intentId`,
 * `paymentId`, and provider order id. `amountPaise` is locked from the ride's
 * immutable fare/financial snapshot at creation and never repriced; no card or
 * bank data is stored. Dev intents remain pending (never paid) until a verified
 * confirmation/webhook changes status.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_payment_intents`).
 */
@Schema({ timestamps: true, collection: 'ride_payment_intents' })
export class RidePaymentIntent {
  @Prop({ required: true }) intentId: string;
  @Prop({ required: true }) paymentId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop() customerId?: string;
  @Prop() riderId?: string;
  @Prop({ required: true, enum: RIDE_PAYMENT_MODES }) mode: string;
  @Prop({ required: true, enum: RIDE_PAYMENT_INTENT_PHASES, default: 'end_of_ride' }) phase: string;
  @Prop({ required: true, enum: RIDE_PAYMENT_INTENT_STATUSES, default: 'pending' }) status: string;
  @Prop({ required: true, min: 1 }) amountPaise: number;
  @Prop({ required: true, min: 1 }) lockedAmountPaise: number;
  @Prop({ required: true }) lockedAmountSource: string;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ maxlength: 128 }) lockedFareSnapshotHash?: string;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerOrderId: string;
  @Prop({ enum: RIDE_PAYMENT_INTENT_PROVIDER_STATES, default: 'creating' }) providerState: string;
  @Prop() providerPaymentId?: string;
  @Prop() paymentReference?: string;
  @Prop({ default: false }) devMode: boolean;
  @Prop({ default: false }) live: boolean;
  @Prop({ enum: ['dev', 'test', 'live'], default: 'dev' }) gatewayMode: string;
  @Prop({ maxlength: 500 }) disclosure?: string;
  @Prop({ type: Object, default: {} }) checkout: Record<string, any>;
  @Prop({ maxlength: 128 }) idempotencyKeyHash?: string;
  @Prop({ maxlength: 300 }) failureReason?: string;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop() refundId?: string;
  @Prop({ min: 0 }) refundedPaise?: number;
  @Prop() refundStatus?: string;
  @Prop({ type: Date }) refundedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RidePaymentIntentSchema = SchemaFactory.createForClass(RidePaymentIntent);

const IMMUTABLE_FIELDS = [
  'intentId',
  'companyId',
  'rideId',
  'mode',
  'phase',
  'amountPaise',
  'lockedAmountPaise',
  'lockedAmountSource',
  'lockedFareSnapshotHash',
] as const;

function assertImmutableIntentUpdate(update: any): void {
  const set = update?.$set ?? update ?? {};
  for (const field of IMMUTABLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(set, field)) {
      throw new Error(`ride_payment_intents.${field} is locked once the payment intent is created`);
    }
  }
}

RidePaymentIntentSchema.pre('findOneAndUpdate', function () {
  assertImmutableIntentUpdate(this.getUpdate());
});
RidePaymentIntentSchema.pre('updateOne', function () {
  assertImmutableIntentUpdate(this.getUpdate());
});
RidePaymentIntentSchema.pre('updateMany', function () {
  assertImmutableIntentUpdate(this.getUpdate());
});
RidePaymentIntentSchema.pre('replaceOne', function () {
  throw new Error('ride_payment_intents cannot be replaced; update status fields only');
});

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_payment_intents`).
RidePaymentIntentSchema.index(
  { intentId: 1 },
  { unique: true, name: 'ux_ride_payment_intents_intent_id' },
);
RidePaymentIntentSchema.index(
  { companyId: 1, rideId: 1, mode: 1 },
  { unique: true, name: 'ux_ride_payment_intents_company_ride_mode' },
);
RidePaymentIntentSchema.index(
  { providerOrderId: 1 },
  { name: 'ix_ride_payment_intents_provider_order' },
);
RidePaymentIntentSchema.index(
  { companyId: 1, rideId: 1 },
  { name: 'ix_ride_payment_intents_company_ride' },
);
RidePaymentIntentSchema.index(
  { companyId: 1, status: 1 },
  { name: 'ix_ride_payment_intents_company_status' },
);
