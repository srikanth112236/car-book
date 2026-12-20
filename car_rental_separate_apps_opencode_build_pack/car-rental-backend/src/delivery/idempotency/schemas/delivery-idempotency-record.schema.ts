import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type DeliveryIdempotencyRecordDocument = HydratedDocument<DeliveryIdempotencyRecord>;

export const DELIVERY_IDEMPOTENCY_STATUSES = ['in_progress', 'completed'] as const;

/**
 * Idempotency replay record (Chunk 2.6, collection `deliveryidempotencykeys`).
 *
 * Only SHA-256 hashes are persisted: `keyHash` = sha256(`${scope}:${rawKey}`)
 * and `requestHash` = sha256(stable request payload). The raw Idempotency-Key
 * is never stored. `expiresAt` has a TTL index so expired rows are purged
 * automatically; the service also treats expired rows as absent immediately.
 */
@Schema({ timestamps: true, collection: 'deliveryidempotencykeys' })
export class DeliveryIdempotencyRecord {
  @Prop({ required: true }) keyHash: string;
  @Prop({ required: true }) scope: string;
  @Prop({ required: true }) requestHash: string;
  @Prop() method?: string;
  @Prop() path?: string;
  @Prop() companyId?: string;
  @Prop() actorId?: string;
  @Prop({ required: true, enum: DELIVERY_IDEMPOTENCY_STATUSES, default: 'in_progress' }) status: string;
  @Prop() statusCode?: number;
  @Prop({ type: MongooseSchema.Types.Mixed, default: null }) responseBody?: any;
  @Prop({ default: false }) isError: boolean;
  @Prop() leaseToken?: string;
  @Prop({ type: Date, required: true }) leaseExpiresAt: Date;
  @Prop({ type: Date, required: true }) expiresAt: Date;
  @Prop({ type: Date }) completedAt?: Date;
}

export const DeliveryIdempotencyRecordSchema = SchemaFactory.createForClass(DeliveryIdempotencyRecord);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryidempotencykeys`).
DeliveryIdempotencyRecordSchema.index(
  { keyHash: 1 },
  { unique: true, name: 'ux_deliveryidempotencykeys_key_hash' },
);
DeliveryIdempotencyRecordSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: 'ttl_deliveryidempotencykeys_expires_at' },
);
DeliveryIdempotencyRecordSchema.index(
  { scope: 1, createdAt: -1 },
  { name: 'ix_deliveryidempotencykeys_scope_created' },
);
