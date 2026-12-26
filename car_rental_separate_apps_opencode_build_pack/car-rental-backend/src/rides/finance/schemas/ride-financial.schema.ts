import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  RIDE_VEHICLE_CLASSES,
} from '../../contracts/ride-domain';

export type RideFinancialDocument = HydratedDocument<RideFinancial>;

/**
 * Immutable per-ride financial record (Phase 3.1, collection `ride_financials`).
 *
 * Created exactly once per completed ride from the immutable ride fare
 * snapshot; the commission slab position/rate is locked at completion and
 * never recalculated. Corrections use reversing ledger entries (Phase 3.2),
 * never edits to this row.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_financials`).
 */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'ride_financials' })
export class RideFinancial {
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() customerId?: string;
  @Prop({ required: true }) riderId: string;
  @Prop() vehicleId?: string;
  @Prop() zoneId?: string;
  @Prop({ enum: RIDE_VEHICLE_CLASSES }) vehicleClass?: string;
  @Prop({ default: 'INR' }) currency: string;

  // Completion + locked commission slab
  @Prop({ required: true, type: Date }) completedAt: Date;
  @Prop({ required: true }) istDayKey: string;
  @Prop({ required: true, min: 1 }) rideNumberToday: number;
  @Prop({ required: true, min: 1, max: 3 }) slabNumber: number;
  @Prop({ required: true, min: 0, max: 10000 }) rateBps: number;
  @Prop({ min: 0, max: 100 }) ratePercent: number;
  @Prop({ default: true }) rateLocked: boolean;
  /** True when a rider compliance slab/abuse override locked the rate. */
  @Prop({ default: false }) slabOverrideApplied: boolean;
  @Prop({ min: 0, max: 10000 }) slabOverrideRateBps?: number;
  @Prop({ type: Object, default: {} }) commissionSlab: Record<string, any>;

  // Driver fare components (integer paise)
  @Prop({ default: 0, min: 0 }) baseFarePaise: number;
  @Prop({ default: 0, min: 0 }) distanceFarePaise: number;
  @Prop({ default: 0, min: 0 }) timeFarePaise: number;
  @Prop({ default: 0, min: 0 }) nightFarePaise: number;
  @Prop({ default: 0, min: 0 }) waitingFarePaise: number;
  @Prop({ default: 0, min: 0 }) pickupCompensationPaise: number;
  @Prop({ default: 0, min: 0 }) extraStopFarePaise: number;
  @Prop({ required: true, min: 0 }) fareSubtotalPaise: number;
  @Prop({ required: true, min: 0 }) commissionBasePaise: number;
  @Prop({ required: true, min: 0 }) commissionPaise: number;
  @Prop({ required: true, min: 0 }) riderFareNetPaise: number;

  // Customer charge lines (integer paise; fee/tax/pass-through excluded from commission base)
  @Prop({ default: 300, min: 0 }) platformFeePaise: number;
  @Prop({ required: true, min: 0 }) platformFeeChargePaise: number;
  @Prop({ default: 0, min: 0 }) taxPaise: number;
  @Prop({ default: 0, min: 0 }) passThroughPaise: number;
  @Prop({ required: true, min: 0 }) totalChargePaise: number;
  @Prop({ default: false }) passApplied: boolean;
  @Prop({ default: false }) platformFeeWaived: boolean;

  // Payment snapshot at completion
  @Prop({ required: true, enum: RIDE_PAYMENT_MODES }) paymentMode: string;
  @Prop({ required: true, enum: RIDE_PAYMENT_STATUSES, default: 'pending' }) paymentStatus: string;
  @Prop({ min: 0 }) amountDuePaise?: number;
  @Prop({ min: 0 }) amountPaidPaise?: number;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop() paymentReference?: string;

  // Immutable source snapshots for audit/reconciliation
  @Prop() rateCardId?: string;
  @Prop({ min: 1 }) rateCardVersion?: number;
  @Prop({ type: Object, default: {} }) rateCardSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) fareSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) appliedSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) waitingSnapshot: Record<string, any>;
  /** Tuned Kwiqdo vehicle category + payment mix/reserve metadata. */
  @Prop({ enum: ['bike', 'auto', 'cab'] }) vehicleCategory?: string;
  @Prop({ enum: ['online', 'cash_upi_direct'] }) paymentChannel?: string;
  @Prop({ type: Object, default: {} }) paymentMixTarget: Record<string, any>;
  @Prop({ type: Object, default: {} }) infraReserve: Record<string, any>;
  @Prop({ min: 0 }) discountAppliedPaise?: number;
  @Prop({ min: 0 }) discountMonthlyCapPaise?: number;
  @Prop({ min: 0 }) discountMonthlyUsedPaise?: number;
  @Prop({ min: 0 }) discountMonthlyRemainingPaise?: number;

  // Booking payment split (Kwiqdo 70/30 or 100% online); absent on legacy rides
  @Prop({ enum: ['split_70_30', 'online_100'] }) bookingPaymentMode?: string;
  @Prop({ min: 0 }) companyCollectPaise?: number;
  @Prop({ min: 0 }) pilotDirectPaise?: number;
  @Prop({ min: 0 }) pilotWalletCreditPaise?: number;
  @Prop({ min: 0 }) companyRetainedPaise?: number;
  @Prop({ enum: ['pending', 'confirmed'] }) companyShareStatus?: string;

  createdAt?: Date;
}

export const RideFinancialSchema = SchemaFactory.createForClass(RideFinancial);

// Financial rows are immutable: corrections happen via reversing ledger
// entries (Phase 3.2+), never by editing/deleting a completed ride's record.
const immutableError = () =>
  new Error('ride_financials records are immutable; create reversing ledger entries instead');
RideFinancialSchema.pre('save', function () {
  if (!this.isNew) throw immutableError();
});
for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  RideFinancialSchema.pre(hook as any, function () {
    throw immutableError();
  });
}

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_financials`).
RideFinancialSchema.index({ rideId: 1 }, { unique: true, name: 'ux_ride_financials_ride_id' });
RideFinancialSchema.index({ companyId: 1, completedAt: -1 }, { name: 'ix_ride_financials_company_completed' });
RideFinancialSchema.index(
  { companyId: 1, riderId: 1, completedAt: -1 },
  { name: 'ix_ride_financials_company_rider_completed' },
);
RideFinancialSchema.index(
  { companyId: 1, paymentMode: 1, paymentStatus: 1 },
  { name: 'ix_ride_financials_company_mode_status' },
);
RideFinancialSchema.index({ riderId: 1, istDayKey: 1 }, { name: 'ix_ride_financials_rider_istday' });
