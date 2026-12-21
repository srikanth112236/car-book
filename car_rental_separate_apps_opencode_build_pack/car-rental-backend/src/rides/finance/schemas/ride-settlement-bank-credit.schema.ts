import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideSettlementBankCreditDocument = HydratedDocument<RideSettlementBankCredit>;

/**
 * Imported bank credit statement line (Phase 5.5, collection
 * `settlement_bank_credits`).
 *
 * One row per `(companyId, bankReference)` (UTR/bank reference) with the
 * credited amount and IST credit date. Used to reconcile the provider's daily
 * settlement report net amounts against actual bank credits. Never stores raw
 * bank account numbers; only the bank reference, amount, date and safe
 * narration/statement ids.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'settlement_bank_credits' })
export class RideSettlementBankCredit {
  @Prop({ required: true }) bankCreditId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() statementId?: string;
  @Prop({ required: true }) creditDate: string;
  @Prop({ required: true }) bankReference: string;
  @Prop() providerReference?: string;
  @Prop({ required: true, min: 1 }) amountPaise: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop() narration?: string;
  @Prop({ type: Date }) creditedAt?: Date;
  @Prop({ default: 'import' }) source: string;
  @Prop() importedBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSettlementBankCreditSchema = SchemaFactory.createForClass(
  RideSettlementBankCredit,
);

// Keep index names/keys in sync with rides-index-manifest.ts.
RideSettlementBankCreditSchema.index(
  { bankCreditId: 1 },
  { unique: true, name: 'ux_settlement_bank_credits_credit_id' },
);
RideSettlementBankCreditSchema.index(
  { companyId: 1, bankReference: 1 },
  { unique: true, name: 'ux_settlement_bank_credits_company_reference' },
);
RideSettlementBankCreditSchema.index(
  { companyId: 1, creditDate: 1 },
  { name: 'ix_settlement_bank_credits_company_date' },
);
RideSettlementBankCreditSchema.index(
  { companyId: 1, providerReference: 1 },
  { name: 'ix_settlement_bank_credits_company_provider_reference' },
);
