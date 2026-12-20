import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { FRAUD_IDENTIFIER_TYPES } from '../fraud.rules';

export type FraudBlacklistEntryDocument = HydratedDocument<FraudBlacklistEntry>;

/**
 * Tenant-scoped fraud blacklist (Chunk 7.4, collection
 * `deliveryfraudblacklist`).
 *
 * Only the HMAC-SHA256 `valueHash` + masked display value are stored; the raw
 * identifier (phone/email/customerId/riderId/deviceId) is never persisted or
 * returned. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'deliveryfraudblacklist' })
export class FraudBlacklistEntry {
  @Prop({ required: true }) entryId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: FRAUD_IDENTIFIER_TYPES }) type: string;
  @Prop({ required: true }) valueHash: string;
  @Prop({ required: true }) maskedValue: string;
  @Prop({ required: true }) reason: string;
  @Prop({ default: true }) active: boolean;
  @Prop({ type: Date }) expiresAt?: Date;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
  @Prop({ type: Date }) deactivatedAt?: Date;
  @Prop() deactivatedBy?: string;
  @Prop() deactivationReason?: string;
}

export const FraudBlacklistEntrySchema = SchemaFactory.createForClass(FraudBlacklistEntry);

// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryfraudblacklist`).
FraudBlacklistEntrySchema.index(
  { entryId: 1 },
  { unique: true, name: 'ux_deliveryfraudblacklist_entry_id' },
);
FraudBlacklistEntrySchema.index(
  { companyId: 1, type: 1, valueHash: 1 },
  { unique: true, name: 'ux_deliveryfraudblacklist_company_type_hash' },
);
FraudBlacklistEntrySchema.index(
  { companyId: 1, active: 1, type: 1 },
  { name: 'ix_deliveryfraudblacklist_company_active_type' },
);
FraudBlacklistEntrySchema.index(
  { companyId: 1, createdAt: -1 },
  { name: 'ix_deliveryfraudblacklist_company_created' },
);
