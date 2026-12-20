import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideIdempotencyRecordDocument = HydratedDocument<RideIdempotencyRecord>;

/**
 * Idempotency replay record for Local Rides mutations (Phase 1.1).
 * Collection/index names MUST match rides-index-manifest.ts
 * (`ride_idempotency_keys`: unique scope+keyHash, TTL on expiresAt).
 */
@Schema({ timestamps: true, collection: 'ride_idempotency_keys' })
export class RideIdempotencyRecord {
  @Prop({ required: true }) scope: string;
  @Prop({ required: true }) keyHash: string;
  @Prop({ required: true }) requestHash: string;
  @Prop() method?: string;
  @Prop() path?: string;
  @Prop() companyId?: string;
  @Prop() actorId?: string;
  @Prop({ required: true, enum: ['in_progress', 'completed'], default: 'in_progress' }) status: string;
  @Prop() leaseToken?: string;
  @Prop() leaseExpiresAt?: Date;
  @Prop() statusCode?: number;
  @Prop({ type: Object }) body?: any;
  @Prop({ default: false }) isError: boolean;
  @Prop({ required: true }) expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideIdempotencyRecordSchema = SchemaFactory.createForClass(RideIdempotencyRecord);

// Keep in sync with rides-index-manifest.ts (`ride_idempotency_keys`).
RideIdempotencyRecordSchema.index(
  { scope: 1, keyHash: 1 },
  { unique: true, name: 'ux_ride_idempotency_keys_scope_key' },
);
RideIdempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_ride_idempotency_keys_expires_at' });
RideIdempotencyRecordSchema.index({ createdAt: 1 }, { name: 'ix_ride_idempotency_keys_created_at' });
