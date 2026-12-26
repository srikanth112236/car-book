import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideCompanyRevenueEntryDocument = HydratedDocument<RideCompanyRevenueEntry>;

/**
 * Company/platform revenue ledger row for a completed booking with a split
 * payment structure (`split_70_30` or `online_100`).
 *
 * One immutable row per ride (unique `rideId`, deterministic `revenueId`):
 * the company retains commission + platform fee + tax out of its online
 * collection; the excess is credited to the pilot's Kwiqdo Wallet (mobility
 * ledger). Cash-rail completions record the same retained amounts with
 * `collectionStatus: 'dues_accrued'` (owed by the pilot from cash collected).
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_company_revenue_entries`).
 */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'ride_company_revenue_entries' })
export class RideCompanyRevenueEntry {
  @Prop({ required: true }) revenueId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ required: true, enum: ['split_70_30', 'online_100'] }) bookingPaymentMode: string;
  @Prop() paymentMode?: string;
  @Prop() paymentStatus?: string;
  /** `collected_online` for online/company_qr rails; `dues_accrued` for cash rails. */
  @Prop({ enum: ['collected_online', 'dues_accrued'], default: 'collected_online' })
  collectionStatus: string;
  @Prop({ enum: ['pending', 'confirmed'], default: 'confirmed' }) companyShareStatus: string;

  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, min: 0 }) totalChargePaise: number;
  @Prop({ default: 0, min: 0 }) commissionBasePaise: number;
  @Prop({ default: 0, min: 0 }) commissionPaise: number;
  @Prop({ default: 0, min: 0 }) platformFeePaise: number;
  @Prop({ default: 0, min: 0 }) taxPaise: number;
  @Prop({ required: true, min: 0 }) companyCollectPaise: number;
  @Prop({ required: true, min: 0 }) companyRetainedPaise: number;
  @Prop({ default: 0, min: 0 }) pilotDirectPaise: number;
  @Prop({ default: 0, min: 0 }) pilotWalletCreditPaise: number;

  @Prop({ required: true, type: Date }) recordedAt: Date;
  @Prop() createdBy?: string;
  createdAt?: Date;
}

export const RideCompanyRevenueEntrySchema = SchemaFactory.createForClass(
  RideCompanyRevenueEntry,
);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_company_revenue_entries`).
RideCompanyRevenueEntrySchema.index(
  { revenueId: 1 },
  { unique: true, name: 'ux_ride_company_revenue_entries_revenue_id' },
);
RideCompanyRevenueEntrySchema.index(
  { rideId: 1 },
  { unique: true, name: 'ux_ride_company_revenue_entries_ride_id' },
);
RideCompanyRevenueEntrySchema.index(
  { companyId: 1, recordedAt: -1 },
  { name: 'ix_ride_company_revenue_entries_company_recorded' },
);
RideCompanyRevenueEntrySchema.index(
  { companyId: 1, riderId: 1, recordedAt: -1 },
  { name: 'ix_ride_company_revenue_entries_company_rider_recorded' },
);
