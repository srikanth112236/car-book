import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FraudEventDocument = HydratedDocument<FraudEvent>;

/**
 * Append-only fraud/abuse decision evidence (Chunk 7.4, collection
 * `deliveryfraudevents`).
 *
 * Rows contain risk flags, reason codes and masked identifiers only; raw
 * phone/email/device/address values must never be stored here. Indexes match
 * `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'deliveryfraudevents' })
export class FraudEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) eventType: string;
  @Prop({ required: true }) action: string;
  @Prop() riderId?: string;
  @Prop() jobId?: string;
  @Prop() offerId?: string;
  /** HMAC-SHA256 of a normalized identifier (phone/email/rider/device); never raw. */
  @Prop() identifierHash?: string;
  /** HMAC-SHA256 of a device id when applicable; never raw. */
  @Prop() deviceIdHash?: string;
  @Prop({ type: [String], default: [] }) riskFlags: string[];
  @Prop({ required: true }) severity: string;
  @Prop({ default: false }) blocked: boolean;
  @Prop() reasonCode?: string;
  @Prop({ type: [String], default: [] }) reasons: string[];
  /** Allow-listed, masked metadata only (no raw PII). */
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
  @Prop({ required: true, type: Date, default: () => new Date() }) createdAt: Date;
}

export const FraudEventSchema = SchemaFactory.createForClass(FraudEvent);

// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryfraudevents`).
FraudEventSchema.index({ eventId: 1 }, { unique: true, name: 'ux_deliveryfraudevents_event_id' });
FraudEventSchema.index(
  { companyId: 1, createdAt: -1 },
  { name: 'ix_deliveryfraudevents_company_created' },
);
FraudEventSchema.index(
  { companyId: 1, riderId: 1, action: 1, createdAt: -1 },
  { name: 'ix_deliveryfraudevents_company_rider_action_created' },
);
FraudEventSchema.index(
  { companyId: 1, identifierHash: 1, action: 1, createdAt: -1 },
  { name: 'ix_deliveryfraudevents_company_identifier_action_created' },
);
