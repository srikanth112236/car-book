import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RiderDeviceDocument = HydratedDocument<RiderDevice>;

export const RIDER_DEVICE_PLATFORMS = ['pwa', 'android', 'ios'] as const;
export const RIDER_DEVICE_STATUSES = ['active', 'revoked'] as const;
export const RIDER_PUSH_STATUSES = ['none', 'active', 'invalid'] as const;

/**
 * Rider device + push token store (Chunk 4.5, collection `riderdevices`).
 * Unique `(riderId, deviceId)`; invalid push tokens are pruned on provider
 * feedback while the session row remains for audit/device binding.
 */
@Schema({ timestamps: true, collection: 'riderdevices' })
export class RiderDevice {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) deviceId: string;
  @Prop({ required: true, enum: RIDER_DEVICE_PLATFORMS, default: 'pwa' }) platform: string;
  @Prop({ required: true, enum: RIDER_DEVICE_STATUSES, default: 'active' }) status: string;
  @Prop({ required: true, enum: RIDER_PUSH_STATUSES, default: 'none' }) pushStatus: string;
  @Prop() pushSubscription?: string;
  @Prop() appVersion?: string;
  @Prop({ type: Date }) lastSeenAt?: Date;
  @Prop({ type: Date }) pushInvalidatedAt?: Date;
  @Prop() invalidReason?: string;
  @Prop({ type: Date }) revokedAt?: Date;
  /** Rider auth device session fields (Chunk 5.1): refresh tokens are stored hash-only. */
  @Prop() refreshTokenHash?: string;
  @Prop({ type: Date }) refreshTokenExpiresAt?: Date;
  @Prop({ type: Date }) refreshTokenIssuedAt?: Date;
  @Prop({ type: Date }) refreshTokenRotatedAt?: Date;
  @Prop({ type: Date }) lastLoginAt?: Date;
  @Prop({ type: Date }) lastRefreshAt?: Date;
  @Prop() deviceInfo?: string;
  @Prop() revocationReason?: string;
}

export const RiderDeviceSchema = SchemaFactory.createForClass(RiderDevice);
// Keep index names/keys in sync with delivery-index-manifest.ts (`riderdevices`).
RiderDeviceSchema.index(
  { riderId: 1, deviceId: 1 },
  { unique: true, name: 'ux_riderdevices_rider_device' },
);
RiderDeviceSchema.index({ riderId: 1, status: 1 }, { name: 'ix_riderdevices_rider_status' });
