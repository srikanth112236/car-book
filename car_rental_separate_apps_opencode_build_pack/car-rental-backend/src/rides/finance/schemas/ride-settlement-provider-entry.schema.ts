import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PROVIDER_REPORT_STATUSES } from '../ride-settlement-daily-reconciliation.rules';

export type RideSettlementProviderEntryDocument =
  HydratedDocument<RideSettlementProviderEntry>;

/**
 * Daily provider settlement report row (Phase 5.5, collection
 * `settlement_provider_report_entries`).
 *
 * Normalized provider-reported settlement/transfer line for one IST report
 * date (`reportDate`). `grossPaise - feePaise === netPaise` is validated at
 * import/rule time (fee includes provider fee + tax); `utr` is the provider /
 * bank credit reference used to match imported bank credits. No raw bank
 * account/card data is stored.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'settlement_provider_report_entries' })
export class RideSettlementProviderEntry {
  @Prop({ required: true }) reportEntryId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, default: 'razorpay_route' }) provider: string;
  @Prop() statementId?: string;
  @Prop({ required: true }) reportDate: string;
  @Prop({ required: true }) providerEntryId: string;
  @Prop({ required: true }) providerReference: string;
  @Prop() transferId?: string;
  @Prop() rideId?: string;
  @Prop() riderId?: string;

  @Prop({ required: true, min: 0 }) grossPaise: number;
  @Prop({ default: 0, min: 0 }) feePaise: number;
  @Prop({ required: true, min: 0 }) netPaise: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, enum: RIDE_PROVIDER_REPORT_STATUSES, default: 'settled' }) status: string;
  @Prop() utr?: string;
  @Prop({ type: Date }) settledAt?: Date;

  @Prop({ default: 'import' }) source: string;
  @Prop() importedBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSettlementProviderEntrySchema = SchemaFactory.createForClass(
  RideSettlementProviderEntry,
);

// Keep index names/keys in sync with rides-index-manifest.ts.
RideSettlementProviderEntrySchema.index(
  { reportEntryId: 1 },
  { unique: true, name: 'ux_settlement_provider_report_entries_entry' },
);
RideSettlementProviderEntrySchema.index(
  { companyId: 1, provider: 1, providerEntryId: 1 },
  { unique: true, name: 'ux_settlement_provider_report_entries_provider_row' },
);
RideSettlementProviderEntrySchema.index(
  { companyId: 1, reportDate: 1, status: 1 },
  { name: 'ix_settlement_provider_report_entries_company_date' },
);
RideSettlementProviderEntrySchema.index(
  { companyId: 1, providerReference: 1 },
  { name: 'ix_settlement_provider_report_entries_company_reference' },
);
RideSettlementProviderEntrySchema.index(
  { companyId: 1, transferId: 1 },
  { name: 'ix_settlement_provider_report_entries_company_transfer' },
);
