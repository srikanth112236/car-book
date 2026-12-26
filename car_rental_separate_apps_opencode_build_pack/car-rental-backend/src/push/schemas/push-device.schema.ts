import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type PushDevicePrincipalType = 'customer' | 'captain';
export type PushDevicePlatform = 'android' | 'ios';
export type PushDeviceStatus = 'active' | 'revoked' | 'invalid';

export interface PushLiveActivityEntry {
  rideId: string;
  activityId: string;
  pushToken: string;
  updatedAt: Date;
}

/**
 * Native FCM / APNs device registry for Kwiqdo Customer & Captain apps (B0-1).
 *
 * Security rules:
 * - Never return or log raw `pushToken` values in API responses, audit entries, or logs.
 * - Reassigning a `deviceId` to a different principal within the same tenant clears
 *   previous `liveActivities` so tokens never leak across account switches.
 */
@Schema({ collection: 'pushdevices', timestamps: true })
export class PushDevice extends Document {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ type: String, required: true, enum: ['customer', 'captain'] })
  principalType: PushDevicePrincipalType;

  @Prop({ required: true, index: true })
  principalId: string;

  @Prop({ required: true })
  deviceId: string;

  @Prop({ type: String, required: true, enum: ['android', 'ios'] })
  platform: PushDevicePlatform;

  @Prop({ default: '' })
  pushToken: string;

  @Prop({ type: String, required: true, enum: ['active', 'revoked', 'invalid'], default: 'active' })
  status: PushDeviceStatus;

  @Prop()
  appVersion?: string;

  @Prop()
  buildNumber?: string;

  @Prop()
  locale?: string;

  @Prop()
  timezone?: string;

  @Prop({ type: String, enum: ['granted', 'denied', 'undetermined'] })
  notificationPermission?: 'granted' | 'denied' | 'undetermined';

  @Prop()
  oem?: string;

  @Prop()
  osVersion?: string;

  @Prop()
  deviceModel?: string;

  @Prop({ type: [Object], default: [] })
  liveActivities: PushLiveActivityEntry[];

  @Prop({ type: Date, default: () => new Date() })
  lastSeenAt: Date;

  @Prop({ type: Date, default: () => new Date() })
  lastRegisteredAt: Date;

  @Prop({ type: Date })
  invalidatedAt?: Date;

  @Prop()
  invalidReason?: string;

  @Prop({ type: Date })
  revokedAt?: Date;
}

export const PushDeviceSchema = SchemaFactory.createForClass(PushDevice);

PushDeviceSchema.index(
  { companyId: 1, principalType: 1, principalId: 1, deviceId: 1 },
  { unique: true },
);
PushDeviceSchema.index({ companyId: 1, deviceId: 1 });
PushDeviceSchema.index({ companyId: 1, principalType: 1, principalId: 1, status: 1 });
PushDeviceSchema.index({ 'liveActivities.rideId': 1 });
PushDeviceSchema.index({ revokedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600, sparse: true });
